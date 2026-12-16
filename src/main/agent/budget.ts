import type { CreateRunRequest } from '../../shared/contracts';

export const limits = {
  steps: 16,
  actions: 35,
  cases: 1,
  reviewRequestBytes: 128 * 1024,
  attempts: 3,
};

export function reviewTurns(steps: number) {
  return Math.min(24, Math.max(8, Math.ceil(steps * 0.75) + 4));
}

/** Reserve the startup navigation in addition to the configured decisions. */
export function reviewReserve(request: CreateRunRequest) {
  const requests =
    request.mode === 'explore'
      ? 0
      : reviewTurns((request.options?.max_steps_per_case ?? limits.steps) + 1) *
        limits.attempts;
  return { requests, bytes: requests * limits.reviewRequestBytes };
}

/** Share a single per-run budget between the scheduler, model adapter and report. */
export function runBudget(request: CreateRunRequest) {
  const steps = request.options?.max_steps_per_case ?? limits.steps;
  const reserve = reviewReserve(request);
  return {
    seconds: Math.min(600, 90 + 10 * steps),
    requests: steps * limits.attempts + reserve.requests,
    bytes: steps * 32 * 1024 * limits.attempts + reserve.bytes,
  };
}
