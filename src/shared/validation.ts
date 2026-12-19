import { z } from 'zod';

export const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  }, '请输入不含用户名和密码的 HTTP(S) 地址');

const text = z.string().trim().min(1).max(8000);
export const applicationIdSchema = z.string().min(1).max(100);
export const actions = [
  'navigate',
  'back',
  'reload',
  'click',
  'dblclick',
  'fill',
  'select_option',
  'set_checked',
  'press',
  'drag',
  'scroll',
  'hover',
  'click_at',
  'hover_at',
  'drag_at',
  'wait',
] as const;

export const conversationTitleSchema = z.string().trim().min(1).max(200);

export const thinkingSchema = z.enum(['off', 'low', 'high', 'max']);

export const credentialRefSchema = z.string().trim().min(1).max(100);
const credentialSchema = z.strictObject({
  ref: credentialRefSchema,
  username: z.string().trim().min(1).max(4096),
  password: z.string().min(1).max(4096),
});

export const requestSchema = z
  .strictObject({
    title: conversationTitleSchema.optional(),
    mode: z.enum(['verify', 'explore']).default('verify'),
    thinking: thinkingSchema.optional(),
    application_id: applicationIdSchema.optional(),
    credential_refs: z
      .array(credentialRefSchema)
      .refine((refs) => new Set(refs).size === refs.length, '凭据不能重复')
      .optional(),
    credential_ref: credentialRefSchema.nullish(),
    model_id: z.string().min(1).max(100).optional(),
    target_url: httpUrl,
    goal: text,
    expected_behavior: text.optional(),
    options: z
      .strictObject({
        headless: z.boolean().optional(),
        max_steps_per_case: z.number().int().min(1).max(50).optional(),
      })
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.credential_refs && value.credential_ref)
      ctx.addIssue({ code: 'custom', message: '请只提供一种凭据引用格式' });
    if (value.mode === 'verify' && !value.expected_behavior)
      ctx.addIssue({
        code: 'custom',
        path: ['expected_behavior'],
        message: '请输入预期结果',
      });
    if (value.mode === 'explore' && value.expected_behavior)
      ctx.addIssue({
        code: 'custom',
        path: ['expected_behavior'],
        message: '探索模式无需预期结果',
      });
  });

export const chatRequestSchema = z.strictObject({
  run_id: z.uuid(),
  message: text,
  model_id: z.string().min(1).max(100).optional(),
  thinking: thinkingSchema.optional(),
});

export const modelConfigSchema = z.strictObject({
  outputMode: z
    .enum(['auto', 'prompt', 'json_object', 'json_schema'])
    .optional(),
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  baseUrl: z.union([
    z.literal(''),
    httpUrl.refine((value) => {
      const url = new URL(value);
      return !url.search && !url.hash;
    }),
  ]),
  model: z.string().trim().max(200),
  apiKey: z.string().max(4096).optional(),
  thinkingEnabled: z.boolean(),
  reasoningEffort: z.enum(['low', 'high', 'max']),
  visionEnabled: z.boolean(),
});

export const langfuseSchema = z
  .strictObject({
    enabled: z.boolean(),
    baseUrl: z.string().trim().max(2048),
    publicKey: z.string().trim().max(4096),
    secretKey: z.string().trim().max(4096),
  })
  .superRefine((config, ctx) => {
    if (!config.enabled) return;
    const url = URL.parse(config.baseUrl);
    if (
      !url ||
      !httpUrl.safeParse(config.baseUrl).success ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.href.includes('?') ||
      url.href.includes('#')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['baseUrl'],
        message:
          '请输入本机 Langfuse 的 HTTP(S) 地址，不含账号、查询参数或片段',
      });
    }
    if (!config.publicKey)
      ctx.addIssue({
        code: 'custom',
        path: ['publicKey'],
        message: '请填写 Langfuse Public Key',
      });
    if (!config.secretKey)
      ctx.addIssue({
        code: 'custom',
        path: ['secretKey'],
        message: '请填写 Langfuse Secret Key',
      });
  })
  .transform((config) => ({
    ...config,
    baseUrl: config.baseUrl.replace(/\/+$/, ''),
  }));

export const settingsSchema = z
  .strictObject({
    langfuse: langfuseSchema.optional(),
    logLevel: z.enum(['DEBUG', 'INFO', 'WARN', 'ERROR', 'OFF']).optional(),
    models: z
      .array(modelConfigSchema)
      .max(50)
      .refine(
        (models) =>
          new Set(models.map((model) => model.id)).size === models.length,
        '模型配置 ID 不能重复',
      ),
    defaultModelId: z.string().min(1).max(100).nullable(),
  })
  .refine(
    ({ models, defaultModelId }) =>
      models.length === 0
        ? defaultModelId === null
        : models.some((model) => model.id === defaultModelId),
    { message: '请选择有效的默认模型', path: ['defaultModelId'] },
  );

export const catalogSchema = z.strictObject({
  applications: z.array(
    z.strictObject({
      id: applicationIdSchema,
      name: text,
      base_url: httpUrl,
      credentials: z
        .array(credentialSchema)
        .refine(
          (entries) =>
            new Set(entries.map((entry) => entry.ref)).size === entries.length,
          '同一站点的凭据名称不能重复',
        )
        .optional(),
      version: z.string().max(200),
    }),
  ),
  scenarios: z.array(
    z.strictObject({
      id: z.string().min(1).max(100),
      name: text,
      application_id: z.string().min(1).max(100),
      goal: text,
      expected_behavior: text,
      credential_ref: credentialRefSchema.nullish(),
      source: z.string().max(200),
    }),
  ),
  maxSteps: z.number().int().min(1).max(50),
});
