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
export const actions = ['navigate', 'click', 'fill', 'select_option'] as const;

export const requestSchema = z.strictObject({
  application_id: applicationIdSchema.optional(),
  target_url: httpUrl,
  goal: text,
  expected_behavior: text,
  credential_ref: z.string().trim().max(100).nullish(),
  options: z
    .strictObject({
      headless: z.boolean().optional(),
      max_steps_per_case: z.number().int().min(1).max(50).optional(),
    })
    .optional(),
});

export const settingsSchema = z.strictObject({
  baseUrl: z.union([
    z.literal(''),
    httpUrl.refine((value) => {
      const url = new URL(value);
      return !url.search && !url.hash;
    }),
  ]),
  model: z.string().trim().max(200),
  apiKey: z.string().max(4096).optional(),
  sites: z
    .array(
      z.strictObject({
        origin: httpUrl.transform((value) => new URL(value).origin),
        actions: z.array(z.enum(actions)).max(actions.length),
        screenshots: z.boolean(),
        masks: z.array(z.string().trim().min(1).max(500)).max(30),
        websocketPaths: z.array(z.string().max(500).startsWith('/')).max(30),
        credentials: z
          .array(
            z.strictObject({
              ref: z.string().trim().min(1).max(100),
              group: z.string().trim().min(1).max(100),
              label: z.string().trim().min(1).max(200),
              secret: z.string().max(4096).optional(),
            }),
          )
          .max(30)
          .refine(
            (rows) => new Set(rows.map((row) => row.ref)).size === rows.length,
          ),
      }),
    )
    .max(50)
    .refine(
      (rows) => new Set(rows.map((row) => row.origin)).size === rows.length,
    ),
});

export const catalogSchema = z.strictObject({
  applications: z.array(
    z.strictObject({
      id: applicationIdSchema,
      name: text,
      base_url: httpUrl,
      credential_ref: z.string().max(100).nullable(),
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
      source: z.string().max(200),
    }),
  ),
  maxSteps: z.number().int().min(1).max(50),
});
