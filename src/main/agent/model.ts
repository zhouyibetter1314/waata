import type { ZodType } from 'zod';
import { outputContract } from './output';
import { ZodError } from 'zod';
import type { ModelConfig } from '../../shared/contracts';
import { limits } from './budget';
import { DesktopError } from '../errors';

export interface ModelConversation {
  /** Runtime decisions supply their own bounded history. Images are PNG bytes. */
  generate<T>(
    instruction: string,
    input: string,
    schema: ZodType<T>,
    image?: Buffer,
  ): Promise<T>;
}

export interface Model {
  readonly visionEnabled: boolean;
  /** Create isolated history; execution may reserve shared requests/bytes for final review. */
  createConversation(reserve?: {
    requests: number;
    bytes: number;
  }): ModelConversation;
}

type Message =
  | { role: 'assistant'; content: string }
  | {
      role: 'user';
      content:
        | string
        | (
            | { type: 'text'; text: string }
            | { type: 'image_url'; image_url: { url: string } }
          )[];
    };

async function readResponse(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new DesktopError('MODEL_RESPONSE', '模型服务未返回正文');
  const buffers: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > maxBytes) {
      buffers.push(value.subarray(0, Math.max(0, maxBytes - size)));
      await reader.cancel();
      return { text: Buffer.concat(buffers).toString('utf8'), truncated: true };
    }
    buffers.push(value);
    size += value.byteLength;
  }
  return { text: Buffer.concat(buffers).toString('utf8'), truncated: false };
}

function failureKind(
  cause: unknown,
  stage: string,
  signal: AbortSignal,
  requestSignal?: AbortSignal,
) {
  if (signal.aborted) return 'run_aborted';
  if (
    requestSignal?.aborted ||
    (cause instanceof Error && cause.name === 'TimeoutError')
  )
    return 'request_timeout';
  if (cause instanceof DesktopError) {
    if (cause.code === 'MODEL_BUDGET') return 'budget';
    if (cause.code === 'MODEL_HTTP') return 'http';
    if (cause.code === 'MODEL_TRUNCATED') return 'truncated';
    if (cause.code === 'MODEL_IMAGE') return 'image';
    return 'response';
  }
  if (cause instanceof ZodError) return 'schema';
  if (stage === 'content_json' || stage === 'response_json')
    return 'invalid_json';
  return stage === 'request' || stage === 'response' ? 'network' : 'response';
}

export function openAiModel(
  config: ModelConfig,
  signal: AbortSignal,
  allowance = { requests: 48, bytes: 200_000 },
): Model & { readonly requestsUsed: number } {
  let requests = 0;
  let budget = allowance.bytes;
  let corrections = 0;

  return {
    visionEnabled: config.visionEnabled,
    get requestsUsed() {
      return requests;
    },
    createConversation(reserve = { requests: 0, bytes: 0 }) {
      const history: Message[] = [];
      let historyBytes = 0;
      return {
        async generate(instruction, input, schema, image) {
          let runtime = false;
          let phase = 'chat';
          try {
            const type = JSON.parse(input)?.type;
            phase = type ?? 'chat';
            runtime = type === 'execution.decide' || type === 'review.decide';
          } catch {
            /* Chat also accepts plain text. */
          }
          const contract = outputContract(config, schema, phase);
          let correction = '';
          for (;;) {
            let stage = 'prepare';
            let requestSignal: AbortSignal | undefined;
            try {
              signal.throwIfAborted();
              if (image && !config.visionEnabled)
                throw new DesktopError('MODEL_IMAGE', '所选模型未开启图像理解');
              if (image && image.byteLength > 8 * 1024 * 1024)
                throw new DesktopError(
                  'MODEL_IMAGE',
                  '页面截图超过 8 MiB 限制',
                );
              const system = `${instruction}${correction}\n${contract.prompt}`;
              const user: Message = {
                role: 'user',
                content: image
                  ? [
                      { type: 'text', text: input },
                      {
                        type: 'image_url',
                        image_url: {
                          url: `data:image/png;base64,${image.toString('base64')}`,
                        },
                      },
                    ]
                  : input,
              };
              const estimate =
                Buffer.byteLength(system + input) + historyBytes + 4096;
              const messages = [
                { role: 'system', content: system },
                ...history,
                user,
              ];
              const payload = {
                model: config.model,
                response_format: contract.format,
                ...(new URL(config.baseUrl).hostname === 'api.openai.com'
                  ? { max_completion_tokens: 32768 }
                  : {
                      max_tokens: 32768,
                      thinking: {
                        type: config.thinkingEnabled ? 'enabled' : 'disabled',
                      },
                      ...(config.thinkingEnabled
                        ? { reasoning_effort: config.reasoningEffort }
                        : {}),
                    }),
                messages,
              };
              const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
              if (
                requests >= allowance.requests - reserve.requests ||
                estimate > budget - reserve.bytes
              )
                throw new DesktopError('MODEL_BUDGET', '已达到模型调用预算');
              const body = JSON.stringify(payload);
              if (Buffer.byteLength(body) > 48 * 1024 * 1024)
                throw new DesktopError(
                  'MODEL_IMAGE',
                  '模型请求超过 48 MiB 限制',
                );
              requests++;
              budget -= estimate;
              stage = 'request';
              requestSignal = AbortSignal.any([
                signal,
                AbortSignal.timeout(90_000),
              ]);
              const response = await fetch(url, {
                method: 'POST',
                redirect: 'error',
                signal: requestSignal,
                headers: {
                  'Content-Type': 'application/json',
                  ...(config.apiKey
                    ? { Authorization: `Bearer ${config.apiKey}` }
                    : {}),
                },
                body,
              });
              stage = 'response';
              if (!response.ok) {
                await response.body?.cancel().catch(() => {});
                throw new DesktopError(
                  'MODEL_HTTP',
                  `模型服务返回 HTTP ${response.status}${[400, 422].includes(response.status) ? '，请检查模型参数和输出模式 ' + contract.mode : ''}`,
                );
              }
              const raw = await readResponse(response, 2 * 1024 * 1024);
              if (raw.truncated)
                throw new DesktopError(
                  'MODEL_RESPONSE',
                  '模型响应超出大小限制',
                );
              stage = 'response_json';
              const result = JSON.parse(raw.text);
              const choice = result.choices?.[0];
              const content = choice?.message?.content;
              if (choice?.finish_reason === 'length')
                throw new DesktopError(
                  'MODEL_TRUNCATED',
                  '模型输出被截断，请降低思考强度或简化测试目标',
                );
              if (typeof content !== 'string')
                throw new DesktopError(
                  'MODEL_RESPONSE',
                  '模型没有返回有效的文本',
                );
              stage = 'content_json';
              const json = JSON.parse(
                content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''),
                contract.mode === 'json_schema'
                  ? (_key, value) => (value === null ? undefined : value)
                  : undefined,
              );
              stage = 'schema';
              const parsed = schema.parse(json);
              // Runtime prompts carry explicit context. Avoid resending stale refs and PNGs.
              if (!runtime) {
                history.push(user, { role: 'assistant', content });
                historyBytes += Buffer.byteLength(input + content);
              }
              return parsed;
            } catch (cause) {
              const kind = failureKind(cause, stage, signal, requestSignal);
              const message =
                kind === 'request_timeout'
                  ? '模型请求超过 90 秒时限'
                  : kind === 'schema'
                    ? '模型返回的 JSON 不符合动作协议'
                    : kind === 'invalid_json'
                      ? '模型返回的内容不是有效 JSON'
                      : kind === 'network'
                        ? '无法连接模型服务或读取模型响应'
                        : '模型响应无效';
              const error = signal.aborted
                ? cause
                : cause instanceof DesktopError
                  ? cause
                  : new DesktopError('MODEL_RESPONSE', message);
              if (
                runtime &&
                !correction &&
                corrections < limits.corrections &&
                (kind === 'schema' ||
                  (kind === 'invalid_json' && stage === 'content_json'))
              ) {
                corrections++;
                const issue =
                  cause instanceof ZodError
                    ? JSON.stringify(cause.issues).slice(0, 800)
                    : 'Expected plain JSON, no DSML, XML or tool calls.';
                correction =
                  '\nYour previous response was rejected. No action ran. Correct the response for the SAME observation. ' +
                  issue;
                continue;
              }
              throw error;
            }
          }
        },
      };
    },
  };
}
