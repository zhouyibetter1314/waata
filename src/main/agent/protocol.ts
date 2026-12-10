import { z } from 'zod';
import { httpUrl } from '../../shared/validation';

const shortText = z.string().trim().min(1).max(300);
const roles = z.enum([
  'button',
  'link',
  'textbox',
  'checkbox',
  'radio',
  'combobox',
  'option',
  'heading',
  'tab',
  'menuitem',
  'row',
  'cell',
  'listitem',
  'dialog',
  'alert',
  'status',
]);
const locator = z.discriminatedUnion('by', [
  z.object({ by: z.literal('role'), role: roles, name: shortText }),
  z.object({
    by: z.enum(['label', 'text', 'placeholder', 'test_id', 'css']),
    name: shortText,
  }),
]);

export const condition = z.discriminatedUnion('kind', [
  z.object({
    kind: z.enum(['title_equals', 'url_equals', 'url_path_starts_with']),
    expected: shortText,
  }),
  z.object({
    kind: z.enum(['exists', 'visible']),
    locator,
    expected: z.boolean(),
  }),
  z.object({ kind: z.literal('text_equals'), locator, expected: shortText }),
  z.object({
    kind: z.literal('count'),
    locator,
    expected: z.number().int().min(0).max(1000),
  }),
]);

export const planSchema = z.object({
  cases: z
    .array(
      z.object({
        name: shortText,
        preconditions: z.array(shortText).max(8),
        expected: shortText,
        checkpoints: z
          .array(
            z.object({
              when: z.enum(['during', 'final']),
              condition,
            }),
          )
          .min(1)
          .max(8),
      }),
    )
    .length(1),
});

export const explorationPlanSchema = z.object({
  cases: z
    .array(
      z.object({
        name: shortText,
        preconditions: z.array(shortText).max(8),
        expected: z.literal('').default(''),
        checkpoints: z.array(z.never()).length(0).default([]),
      }),
    )
    .length(1),
});

export const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('navigate'), url: httpUrl }),
  z.object({ kind: z.literal('click'), locator }),
  z.object({ kind: z.literal('fill'), locator, value: z.string().max(4096) }),
  z.object({ kind: z.literal('select_option'), locator, label: shortText }),
  z.object({ kind: z.enum(['observe', 'screenshot', 'finish', 'blocked']) }),
  z.object({
    kind: z.literal('inspect'),
    index: z.number().int().min(0).max(7),
  }),
]);

export const decisionSchema = z.object({
  summary: shortText,
  action: actionSchema,
});

export const explorationDecisionSchema = decisionSchema.refine(
  (decision) => decision.action.kind !== 'inspect',
  'Exploration does not inspect verification checkpoints',
);

export type LocatorSpec = z.infer<typeof locator>;
export type Condition = z.infer<typeof condition>;
export type Action = z.infer<typeof actionSchema>;
export type Plan = z.infer<typeof planSchema>;
