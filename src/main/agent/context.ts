import type { CreateRunRequest, ReportStep } from '../../shared/contracts';
import type { RuntimeObservation } from '../../shared/runtime';
import { visualActions } from '../../shared/runtime';
import { actions } from '../../shared/validation';
import { project, type Focus } from './observation';
import { repeated } from './feedback';

/** Keep the original placeholders when only one login is available. */
export function loginFields(index: number, count: number) {
  const key = count === 1 ? 'credential' : `credential.${index + 1}`;
  return { username: `{{${key}.username}}`, password: `{{${key}.password}}` };
}

export const instruction = `Perform the original task one action at a time without an upfront plan. Compare the latest observation with the previous expected_effect. Briefly summarize visible progress, why the next action helps, and state its expected_effect. Browser success alone does not prove task completion.
Use only refs in the CURRENT snapshot, never CSS, guessed indices or refs from history. Check context (row/card/form/dialog), role, name, text and state. Depth indicates hierarchy. Prefer a ref over coordinates. Only if enabled, use viewport CSS pixel points for custom content absent from the tree. Use select_option only on native selects. Use click for custom dropdowns. Use find to search all snapshot text including offscreen records, expand for subtree details, and use observe for the full page. When truncated, repeat find/expand/observe with offset=next_offset. Scroll for virtualized content; wait briefly for asynchronous changes. When a ref is stale, choose again from the new observation. On error or no effect, check whether the action actually took effect before trying an alternative. Never resubmit blindly. Navigate only to observed or user-provided URLs.
Finish only after performing required actions. An independent reviewer determines the verdict. Use blocked if unable to proceed. Return one JSON object only, no native tools or DSML/XML.`;

export function decisionContext(
  request: CreateRunRequest,
  page: RuntimeObservation,
  steps: ReportStep[],
  vision: boolean,
  focus?: Focus,
) {
  const refs =
    request.credential_refs ??
    (request.credential_ref ? [request.credential_ref] : []);
  const recent_steps = steps.slice(-3).map((step) => {
    const call = step.tool_calls[0];
    const result = call?.result;
    return {
      summary: step.summary,
      expected_effect: step.expected_effect,
      action: step.action?.kind,
      target: result?.target,
      success: call?.success,
      error_code: call?.error_code,
      error_message: String(result?.error_message ?? '').slice(0, 500),
      error_details: result?.error_details,
      changes: result?.changes,
    };
  });
  const observation = project(page, focus);
  const allowed_actions = [
    ...actions.filter(
      (kind) => vision || !visualActions.some((v) => v === kind),
    ),
    'observe',
    'screenshot',
    'find',
    'expand',
    'finish',
    'blocked',
  ];
  return {
    type: 'execution.decide',
    task: {
      mode: request.mode ?? 'verify',
      goal: request.goal,
      ...(refs.length
        ? {
            login: {
              credentials: refs.map((ref, index) => ({
                ref,
                ...loginFields(index, refs.length),
              })),
              instruction:
                'Use only accounts needed for the task. To switch accounts, sign out and sign in through the site UI. Use the exact matching placeholders as fill values only in the site login form. The browser substitutes saved values.',
            },
          }
        : {}),
      expected_behavior: request.expected_behavior,
    },
    observation,
    progress: steps.slice(0, -3).map((s) => ({
      action: s.action?.kind,
      summary: s.summary?.slice(0, 100),
      success: s.tool_calls[0]?.success,
    })),
    recent_steps,
    allowed_actions,
    ...(repeated(steps) >= 2
      ? {
          warning:
            'Repeated action without progress. Change strategy or report blocked.',
        }
      : {}),
  };
}
