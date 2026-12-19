import { LangfuseSpanProcessor } from '@langfuse/otel';
import {
  setLangfuseTracerProvider,
  startObservation,
  type LangfuseTool,
} from '@langfuse/tracing';
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base';
import { z } from 'zod';
import { DesktopError } from './errors';
import { langfuseSchema } from '../shared/validation';
import type {
  LangfuseConfig,
  PublishedEvent,
  RunDetail,
} from '../shared/contracts';

let provider: BasicTracerProvider | undefined;
let pendingFlush = Promise.resolve();

/** Diagnostics must never change a decision, trigger a retry or interrupt a browser action. */
function safely<T>(operation: () => T) {
  try {
    return operation();
  } catch {
    console.warn('Langfuse 追踪失败，继续运行');
  }
}

const projects = z.object({
  data: z.array(z.object({ name: z.string().trim().min(1) })).nonempty(),
});

/** Validate the draft without changing the active exporter or creating a trace. */
export async function testLangfuseConnection(value: unknown) {
  const parsed = langfuseSchema.safeParse(value);
  if (!parsed.success || !parsed.data.enabled)
    throw new DesktopError('LANGFUSE_CONFIG', '请检查 Langfuse 地址和项目密钥');
  const { baseUrl, publicKey, secretKey } = parsed.data;
  const signal = AbortSignal.timeout(5000);
  try {
    const response = await fetch(baseUrl + '/api/public/projects', {
      signal,
      redirect: 'error',
      headers: {
        Authorization:
          'Basic ' +
          Buffer.from(publicKey + ':' + secretKey).toString('base64'),
      },
    });
    if (response.status === 401 || response.status === 403)
      throw new DesktopError(
        'LANGFUSE_AUTH',
        '项目密钥无效，请检查 Public Key 和 Secret Key',
      );
    const result = projects.safeParse(
      response.ok ? await response.json().catch(() => null) : null,
    );
    if (!result.success)
      throw new DesktopError(
        'LANGFUSE_RESPONSE',
        '服务响应异常，请确认地址指向 Langfuse',
      );
    return { projectName: result.data.data[0].name };
  } catch (error) {
    if (signal.aborted) throw new DesktopError('LANGFUSE_TIMEOUT', '连接超时');
    if (error instanceof DesktopError) throw error;
    throw new DesktopError(
      'LANGFUSE_UNAVAILABLE',
      '无法连接 Langfuse，请检查服务地址及运行状态',
    );
  }
}

let current: LangfuseConfig | undefined;

/** Called only between serial jobs. An active run keeps its original provider. */
export async function configureTracing(config?: LangfuseConfig) {
  if (
    current &&
    config?.enabled &&
    current.baseUrl === config.baseUrl &&
    current.publicKey === config.publicKey &&
    current.secretKey === config.secretKey
  )
    return;
  if (provider) await shutdownTracing();
  if (!config?.enabled) return;
  safely(() => {
    const { baseUrl, publicKey, secretKey } = config;
    const next = new BasicTracerProvider({
      spanProcessors: [
        new LangfuseSpanProcessor({
          publicKey,
          secretKey,
          baseUrl,
          timeout: 5,
          mediaUploadEnabled: true,
        }),
      ],
    });
    setLangfuseTracerProvider(next);
    provider = next;
    current = { ...config };
  });
}

export async function shutdownTracing() {
  const active = provider;
  if (!active) return;
  provider = undefined;
  current = undefined;
  setLangfuseTracerProvider(null);
  const flush = pendingFlush;
  pendingFlush = Promise.resolve();
  const timeout = AbortSignal.timeout(5000);
  try {
    await Promise.race([
      flush.then(() => active.shutdown()),
      new Promise<void>((resolve) =>
        timeout.addEventListener('abort', () => resolve(), { once: true }),
      ),
    ]);
  } catch {
    console.warn('Langfuse 关闭失败');
  }
}

/** Cache hits and reasoning tokens are subsets of the provider totals. Keep details in metadata. */
export function usageDetails(value: unknown) {
  if (!value || typeof value !== 'object') return;
  const usage = value as Record<string, unknown>;
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries({
    input: usage.prompt_tokens ?? usage.input_tokens,
    output: usage.completion_tokens ?? usage.output_tokens,
    total: usage.total_tokens,
  })) {
    if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0)
      result[key] = count;
  }
  return Object.keys(result).length ? result : undefined;
}

export function startRunTrace(run: RunDetail, passwords: string[] = []) {
  const active = provider;
  if (!active) return;
  return safely(() => {
    const {
      run_id,
      goal,
      expected_behavior,
      target_url,
      mode,
      model_name,
      thinking,
    } = run;
    // A page may echo a resolved credential back into the next model prompt.
    function redact<T>(value: T): T {
      if (!passwords.length || value == null) return value;
      return JSON.parse(
        JSON.stringify(value, (_, v) =>
          typeof v === 'string' && !v.startsWith('data:image/png;base64,')
            ? passwords.reduce(
                (text: string, password) =>
                  text.replaceAll(password, '[redacted]'),
                v,
              )
            : v,
        ),
      );
    }
    const root = startObservation(
      redact(run.title || goal).slice(0, 200),
      {
        input: redact({ goal, expected_behavior, target_url }),
        metadata: { run_id, mode, model_name, thinking },
      },
      { asType: 'agent' },
    );
    // Langfuse v4 indexes each observation independently, including its session.
    function inSession<T extends { otelSpan: typeof root.otelSpan }>(
      observation: T,
    ) {
      observation.otelSpan.setAttribute('session.id', run_id);
      return observation;
    }
    inSession(root);
    let phase = inSession(root.startObservation('Execution'));
    let tool: LangfuseTool | undefined;
    let decisionId: unknown;
    return {
      id: root.traceId,
      event({
        type,
        payload,
        step_id,
        case_id,
      }: Pick<PublishedEvent, 'type' | 'payload' | 'step_id' | 'case_id'>) {
        safely(() => {
          if (type === 'review.started') {
            phase.end();
            phase = inSession(
              root.startObservation('Review', { input: payload }),
            );
          } else if (
            type === 'review.completed' ||
            type === 'execution.stopped'
          ) {
            phase.update({ output: redact(payload) });
          } else if (type === 'tool.called') {
            tool = inSession(
              phase.startObservation(
                String(payload.tool),
                {
                  input: redact(payload.input),
                  metadata: {
                    decision_id: decisionId,
                    step_id,
                    case_id,
                    tool_call_id: payload.tool_call_id,
                  },
                },
                { asType: 'tool' },
              ),
            );
          } else if (type === 'tool.completed') {
            tool
              ?.update({
                output: redact(payload),
                level: payload.success ? 'DEFAULT' : 'ERROR',
              })
              .end();
            tool = undefined;
          }
        });
      },
      request(
        payload: { model: string; messages: unknown },
        context: Record<string, unknown>,
      ) {
        return safely(() => {
          decisionId = context.decision_id;
          const { messages, model, ...parameters } = payload;
          const generation = inSession(
            phase.startObservation(
              String(context.phase),
              {
                model,
                input: redact(messages),
                metadata: { ...context, parameters },
              },
              { asType: 'generation' },
            ),
          );
          return (
            content: unknown,
            usage: unknown,
            failure?: string,
            action?: unknown,
          ) =>
            safely(() => {
              generation
                .update({
                  output: redact(content),
                  usageDetails: usageDetails(usage),
                  metadata: {
                    ...context,
                    parameters,
                    parsed_action: redact(action),
                    usage,
                    usage_reported: !!usageDetails(usage),
                  },
                  level: failure ? 'ERROR' : 'DEFAULT',
                  statusMessage: failure,
                })
                .end();
            });
        });
      },
      finish() {
        safely(() => {
          tool?.end();
          phase.end();
          const { status, verdict, error, result_summary } = run;
          root
            .update({
              output: redact({ status, verdict, error, result_summary }),
              level: status === 'errored' ? 'ERROR' : 'DEFAULT',
            })
            .end();
          pendingFlush = pendingFlush
            .then(() => active.forceFlush())
            .catch(() => console.warn('Langfuse 上报失败'));
        });
      },
    };
  });
}

export type RunTrace = NonNullable<ReturnType<typeof startRunTrace>>;
