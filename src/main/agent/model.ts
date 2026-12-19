import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import type { ZodType } from 'zod';
import { outputContract } from './output';
import type { RunTrace } from '../tracing';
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
    decisionId?: string,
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

export type ModelNotice = (
  event:
    | 'model.request'
    | 'model.success'
    | 'model.retry'
    | 'model.failed'
    | 'model.recovered',
  message: string,
  context: Record<string, unknown>,
) => void;

function retryAfter(value: string | null) {
  if (!value) return 0;
  const ms = /^\d+$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now();
  return Number.isNaN(ms) ? 0 : Math.min(2147483647, Math.max(0, ms));
}

export function openAiModel(
  config: ModelConfig,
  signal: AbortSignal,
  allowance = { requests: 48, bytes: 200_000 },
  notice?: ModelNotice,
  trace?: RunTrace,
): Model & { readonly requestsUsed: number } {
  let requests = 0;
  let budget = allowance.bytes;

  return {
    visionEnabled: config.visionEnabled,
    get requestsUsed() {
      return requests;
    },
    createConversation(reserve = { requests: 0, bytes: 0 }) {
      const history: Message[] = [];
      let historyBytes = 0;
      return {
        async generate(instruction, input, schema, image, decisionId) {
          let runtime = false;
          let finalizing = false;
          let phase = 'unknown';
          try {
            const request = JSON.parse(input);
            const type = request?.type;
            finalizing =
              type === 'review.decide' &&
              request.review_budget?.finalization_required === true;
            phase = type ?? 'unknown';
            runtime = type === 'execution.decide' || type === 'review.decide';
          } catch {
            /* Plain text inputs have no runtime phase. */
          }
          const contract = outputContract(config, schema, phase, finalizing);
          let correction = '';
          const decision_id = decisionId ?? randomUUID();
          for (let attempt = 1; ; attempt++) {
            const start = Date.now();
            let status = 0,
              wait = 0,
              fragment = '';
            const context: Record<string, unknown> = {
              decision_id,
              phase,
              attempt,
              max_attempts: runtime ? limits.attempts : 1,
              output_mode: contract.mode,
              model: config.model,
            };
            let end: ReturnType<RunTrace['request']>;
            let usage: unknown;
            let action: unknown;
            const record = (
              event: Parameters<ModelNotice>[0],
              message: string,
            ) => {
              if (end) {
                end(
                  fragment,
                  usage,
                  event === 'model.retry' || event === 'model.failed'
                    ? message
                    : undefined,
                  action,
                );
                end = undefined;
              }
              notice?.(event, message, {
                ...context,
                duration_ms: Date.now() - start,
              });
            };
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
              Object.assign(context, {
                requests_remaining:
                  allowance.requests - reserve.requests - requests - 1,
                bytes_remaining: budget - reserve.bytes - estimate,
              });
              record('model.request', '发起模型请求');
              requests++;
              budget -= estimate;
              stage = 'request';
              requestSignal = AbortSignal.any([
                signal,
                AbortSignal.timeout(90_000),
              ]);
              end = trace?.request(payload, context);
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
              status = response.status;
              context.http_status = status;
              if (!response.ok) {
                wait = retryAfter(response.headers.get('retry-after'));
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
              context.response_bytes = Buffer.byteLength(raw.text);
              fragment = raw.text;
              const result = JSON.parse(raw.text);
              usage = result?.usage;
              const choice = result?.choices?.[0];
              const content = choice?.message?.content;
              fragment = typeof content === 'string' ? content : '';
              if (choice?.finish_reason === 'length') {
                context.finish_reason = 'length';
                throw new DesktopError(
                  'MODEL_TRUNCATED',
                  '模型输出被截断，请降低思考强度或简化测试目标',
                );
              }
              stage = 'empty_content';
              context.content_length = fragment.length;
              context.finish_reason = [
                'stop',
                'length',
                'tool_calls',
                'content_filter',
              ].includes(choice?.finish_reason)
                ? choice.finish_reason
                : 'other';
              if (typeof content !== 'string' || !content.trim())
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
              action = json?.action;
              if (runtime && typeof json?.action?.kind === 'string')
                context.action = json.action.kind;
              // Runtime prompts carry explicit context. Avoid resending stale refs and PNGs.
              if (!runtime) {
                history.push(user, { role: 'assistant', content });
                historyBytes += Buffer.byteLength(input + content);
              }
              record(
                attempt > 1 ? 'model.recovered' : 'model.success',
                attempt > 1 ? '模型重试成功' : '模型响应校验通过',
              );
              return parsed;
            } catch (cause) {
              if (signal.aborted) {
                end?.(fragment, usage, 'run_aborted');
                signal.throwIfAborted();
              }
              const kind = failureKind(cause, stage, signal, requestSignal);
              const message =
                kind === 'request_timeout'
                  ? '模型请求超过 90 秒时限'
                  : kind === 'schema'
                    ? '模型返回的 JSON 不符合动作协议'
                    : kind === 'invalid_json'
                      ? stage === 'response_json'
                        ? '模型服务 HTTP 响应体不是有效 JSON'
                        : '模型返回的内容不是有效 JSON'
                      : kind === 'network'
                        ? '无法连接模型服务或读取模型响应'
                        : '模型响应无效';
              const error =
                cause instanceof DesktopError
                  ? cause
                  : new DesktopError('MODEL_RESPONSE', message);
              const issues =
                cause instanceof ZodError
                  ? cause.issues
                      .slice(0, 5)
                      .map((i) => ({ path: i.path.join('.'), code: i.code }))
                  : undefined;
              const position =
                cause instanceof SyntaxError
                  ? cause.message.match(/position (\d+)/)?.[1]
                  : undefined;
              Object.assign(context, {
                failure_stage: stage,
                kind,
                issues,
                position,
              });
              // Retain only JSON punctuation and whitespace around a parse error.
              if (kind === 'invalid_json') {
                const offset = Math.max(0, Number(position ?? 0) - 60);
                context.excerpt = fragment
                  .slice(offset, offset + 200)
                  .replace(/[^{}[\],:"\s]+/gu, '…');
              }
              const retryable =
                [
                  'schema',
                  'invalid_json',
                  'network',
                  'request_timeout',
                ].includes(kind) ||
                stage === 'empty_content' ||
                (kind === 'http' &&
                  ([408, 429].includes(status) || status >= 500));
              const description = error.message;
              if (!runtime || !retryable || attempt >= limits.attempts) {
                record('model.failed', description);
                if (runtime && attempt > 1)
                  throw new DesktopError(
                    error.code,
                    description + '（已尝试 ' + attempt + ' 次）',
                    error.status,
                    error.details,
                  );
                throw error;
              }
              if (
                issues ||
                stage === 'content_json' ||
                stage === 'empty_content'
              ) {
                correction =
                  '\nYour previous response was rejected. No action ran. Correct the response for the SAME observation. ' +
                  (issues
                    ? JSON.stringify(issues).slice(0, 800)
                    : 'Expected one non-empty plain JSON object, no DSML, XML or tool calls.');
              }
              const retryDelay = Math.max(wait, 1000 * 2 ** (attempt - 1));
              context.retry_delay_ms = retryDelay;
              record(
                'model.retry',
                description +
                  '，正在重试（' +
                  attempt +
                  '/' +
                  (limits.attempts - 1) +
                  '）',
              );
              await delay(retryDelay, undefined, { signal });
            }
          }
        },
      };
    },
  };
}
