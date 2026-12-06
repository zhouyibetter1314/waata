import { ApiError } from './errors';
import type { CreateRunRequest, Reply } from '../../shared/contracts';

export async function unwrap<T>(
  result: Promise<Reply<T>>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const reply = await result;
  signal?.throwIfAborted();
  if (!reply.ok) throw new ApiError(reply);
  return reply.value;
}

export const createRun = (value: CreateRunRequest, signal?: AbortSignal) =>
  unwrap(window.waata.createRun(value), signal);

export function listRuns({
  page = 1,
  pageSize = 20,
  applicationId,
  signal,
}: {
  page?: number;
  pageSize?: number;
  applicationId?: string;
  signal?: AbortSignal;
} = {}) {
  return unwrap(window.waata.listRuns(page, pageSize, applicationId), signal);
}

export const getRun = (id: string, signal?: AbortSignal) =>
  unwrap(window.waata.getRun(id), signal);
export const cancelRun = (id: string, signal?: AbortSignal) =>
  unwrap(window.waata.cancelRun(id), signal);
export const deleteRun = (id: string) => unwrap(window.waata.deleteRun(id));
export const getRunReport = (id: string, signal?: AbortSignal) =>
  unwrap(window.waata.report(id), signal);
export const getRunEvents = (id: string, after: number) =>
  unwrap(window.waata.events(id, after));

export async function getArtifact(
  id: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const artifact = await unwrap(window.waata.artifact(id), signal);
  return new Blob([new Uint8Array(artifact.bytes)], { type: artifact.mime });
}
