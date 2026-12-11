import { randomUUID } from "node:crypto";
import type { PublishingMediaPendingJob } from "./project-types";

/**
 * In-process registry of running thumbnail / Outro 5s generations. A second
 * request for the same target (double click, browser reload, auto-resume poll)
 * joins the running promise instead of submitting a new paid provider job.
 * Stored on globalThis so dev-server module reloads keep the same registry.
 */
type RunnerRegistry = Map<string, Promise<unknown>>;

const REGISTRY_KEY = "__storyaiPublishingMediaRunners";

function runnerRegistry(): RunnerRegistry {
  const holder = globalThis as typeof globalThis & { [REGISTRY_KEY]?: RunnerRegistry };
  if (!holder[REGISTRY_KEY]) holder[REGISTRY_KEY] = new Map();
  return holder[REGISTRY_KEY];
}

export const MAX_PUBLISHING_RESUME_ATTEMPTS = 12;

export function thumbnailRunnerKey(slug: string, scope: string, index: number, aspectRatio: string) {
  return `thumbnail:${slug}:${scope}:${index}:${aspectRatio}`;
}

export function outroRunnerKey(slug: string, scope: string, index: number) {
  return `outro:${slug}:${scope}:${index}`;
}

export function getActivePublishingRunner<T>(key: string): Promise<T> | undefined {
  return runnerRegistry().get(key) as Promise<T> | undefined;
}

export function startPublishingRunner<T>(key: string, task: () => Promise<T>): Promise<T> {
  const registry = runnerRegistry();
  const existing = registry.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise: Promise<T> = Promise.resolve()
    .then(task)
    .finally(() => {
      if (registry.get(key) === promise) registry.delete(key);
    });
  registry.set(key, promise);
  return promise;
}

export async function settlePublishingRunner<T>(promise: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await promise };
  } catch (error) {
    return { ok: false, error };
  }
}

export function newPublishingJobId() {
  return randomUUID();
}

export function hasProviderJobId(job?: PublishingMediaPendingJob | null) {
  return Boolean(job?.providerJobId || job?.maiVideoJobId || job?.higgsfieldJobId || job?.seedanceTaskId);
}

/** Thrown when the provider job is still processing; the pending job stays "running" and will be polled again. */
export class PublishingJobStillPendingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublishingJobStillPendingError";
  }
}

/** Thrown when the publishing package was regenerated while the job ran, so the result no longer has a target. */
export class PublishingJobSupersededError extends Error {
  constructor(message = "Gói title/thumbnail đã được tạo lại trong lúc job đang chạy; kết quả của job cũ đã được bỏ qua.") {
    super(message);
    this.name = "PublishingJobSupersededError";
  }
}

type ErrorLike = {
  name?: unknown;
  message?: unknown;
  providerJobId?: unknown;
  taskId?: unknown;
  retryStrategy?: unknown;
  stage?: unknown;
};

/** Duck-typed so the route modules do not need to import the provider error classes. */
export function isResumablePendingCause(cause: unknown) {
  if (!cause || typeof cause !== "object") return false;
  const record = cause as ErrorLike;
  if (record.name === "MediaProviderJobPendingError" && typeof record.providerJobId === "string" && record.providerJobId) return true;
  return record.name === "SeedanceGenerationError"
    && record.retryStrategy === "same_task"
    && /_(?:poll|download)$/.test(String(record.stage || ""));
}

export function isTransientNetworkCause(cause: unknown) {
  const message = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  return /aborted due to timeout|operation was aborted|timed? ?out|fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|socket hang up|network/i.test(message);
}

export function pendingProviderIdFromCause(cause: unknown): string | undefined {
  if (!cause || typeof cause !== "object") return undefined;
  const record = cause as ErrorLike;
  if (typeof record.providerJobId === "string" && record.providerJobId.trim()) return record.providerJobId.trim();
  if (typeof record.taskId === "string" && record.taskId.trim()) return record.taskId.trim();
  return undefined;
}

export function causeMessage(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

/** Stores a video provider job id in the field the matching provider resumes from. */
export function assignVideoProviderJobId(
  job: PublishingMediaPendingJob,
  videoProvider: string | undefined,
  providerJobId: string,
  createdAt?: string,
) {
  if (!providerJobId) return;
  if (videoProvider === "higgsfield") {
    job.higgsfieldJobId = providerJobId;
  } else if (videoProvider === "seedance" || videoProvider === "muse") {
    job.seedanceTaskId = providerJobId;
    job.seedanceTaskCreatedAt = job.seedanceTaskCreatedAt || createdAt || job.startedAt;
  } else {
    job.maiVideoJobId = providerJobId;
  }
}
