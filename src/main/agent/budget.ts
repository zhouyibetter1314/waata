import type { CreateRunRequest } from '../../shared/contracts';

export const limits = {
  steps: 16,
  actions: 35,
  cases: 1,
  reviewTurns: 12,
  reviewBytes: 384 * 1024,
  attempts: 3,
};

/** Share a single per-run budget between the scheduler, model adapter and report. */
export function runBudget(request: CreateRunRequest) {
  const steps = request.options?.max_steps_per_case ?? limits.steps;
  const verify = request.mode !== 'explore';
  return {
    seconds: Math.min(600, 90 + 10 * steps),
    requests: (steps + (verify ? limits.reviewTurns : 0)) * limits.attempts,
    bytes:
      (steps * 32 * 1024 + (verify ? limits.reviewBytes : 0)) * limits.attempts,
  };
}
