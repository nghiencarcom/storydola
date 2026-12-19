import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export type PollRecord = Record<string, unknown>;

export type PollCoordinatorOptions = {
  pollIntervalMs?: number;
  maxConcurrency?: number;
  minIntervalMs?: number;
  baseCooldownMs?: number;
  maxCooldownMs?: number;
  jitterMs?: number;
  batchWindowMs?: number;
  maxBatchSize?: number;
};

type SlotWaiter = {
  resolve: () => void;
  reject: (reason?: unknown) => void;
  cleanup: () => void;
};

type KeyPollState = {
  inFlight: number;
  waiters: SlotWaiter[];
  lastStartAt: number;
  cooldownUntilMs: number;
  consecutiveOverloads: number;
  gateTail: Promise<void>;
};

type BatchCaller = {
  url: string;
  headers: Record<string, string>;
  signal?: AbortSignal;
  resolve: (value: PollRecord) => void;
  reject: (reason?: unknown) => void;
  cleanup: () => void;
};

type PendingBatch = {
  key: string;
  origin: string;
  endpointPrefix: string;
  headers: Record<string, string>;
  options?: PollCoordinatorOptions;
  executeUrl: (targetUrl: string) => Promise<PollRecord>;
  callersById: Map<string, BatchCaller[]>;
  timer: ReturnType<typeof setTimeout>;
};

const DEFAULT_POLL_CONCURRENCY = 2;
const MAX_POLL_CONCURRENCY = 16;
const DEFAULT_POLL_MIN_INTERVAL_MS = 450;
const DEFAULT_MAX_COOLDOWN_MS = 60_000;
const DEFAULT_BATCH_WINDOW_MS = 120;
const VIDEO_BATCH_WINDOW_MS = 2_000;
const DEFAULT_MAX_BATCH_SIZE = 100;
const DEFAULT_SUBMIT_CONCURRENCY = 20;
const MAX_SUBMIT_CONCURRENCY = 100;

type KeySubmitState = {
  inFlight: number;
  waiters: SlotWaiter[];
};

const keyStates = new Map<string, KeyPollState>();
const submitStates = new Map<string, KeySubmitState>();
const pendingBatches = new Map<string, PendingBatch>();
const unsupportedBatchEndpoints = new Set<string>();

function readPositiveIntEnv(name: string, fallback: number, min: number, max: number) {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(raw)));
}

function configuredPollConcurrency(override?: number) {
  if (typeof override === "number" && Number.isFinite(override) && override >= 1) {
    return Math.min(MAX_POLL_CONCURRENCY, Math.max(1, Math.floor(override)));
  }
  return readPositiveIntEnv("STORYAI_POLL_CONCURRENCY", DEFAULT_POLL_CONCURRENCY, 1, MAX_POLL_CONCURRENCY);
}

function configuredPollMinIntervalMs(options?: PollCoordinatorOptions) {
  const base = typeof options?.minIntervalMs === "number" && Number.isFinite(options.minIntervalMs) && options.minIntervalMs >= 0
    ? options.minIntervalMs
    : readPositiveIntEnv("STORYAI_POLL_MIN_INTERVAL_MS", DEFAULT_POLL_MIN_INTERVAL_MS, 0, 10_000);
  if (typeof options?.pollIntervalMs === "number" && Number.isFinite(options.pollIntervalMs) && options.pollIntervalMs > 0 && options.pollIntervalMs < base) {
    return Math.max(1, options.pollIntervalMs);
  }
  return base;
}

function headerValue(headers: Record<string, string>, targetName: string) {
  const lower = targetName.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower && typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return "";
}

function pollKeyFor(url: string, headers: Record<string, string>) {
  let origin = "unknown";
  try {
    origin = new URL(url).origin;
  } catch {
    origin = url;
  }
  const secret = headerValue(headers, "authorization")
    || headerValue(headers, "x-api-key")
    || headerValue(headers, "x-auth-token");
  const authHash = secret
    ? createHash("sha256").update(secret).digest("hex").slice(0, 16)
    : "anonymous";
  return `${origin}:${authHash}`;
}

function stateFor(key: string): KeyPollState {
  let state = keyStates.get(key);
  if (!state) {
    state = {
      inFlight: 0,
      waiters: [],
      lastStartAt: 0,
      cooldownUntilMs: 0,
      consecutiveOverloads: 0,
      gateTail: Promise.resolve(),
    };
    keyStates.set(key, state);
  }
  return state;
}

function effectiveConcurrency(state: KeyPollState, options?: PollCoordinatorOptions) {
  if (state.consecutiveOverloads > 0) return 1;
  return configuredPollConcurrency(options?.maxConcurrency);
}

function wakeWaiters(state: KeyPollState, options?: PollCoordinatorOptions) {
  while (state.waiters.length > 0 && state.inFlight < effectiveConcurrency(state, options)) {
    const next = state.waiters.shift();
    if (!next) break;
    state.inFlight += 1;
    next.cleanup();
    next.resolve();
  }
}

async function acquireSlot(state: KeyPollState, signal: AbortSignal | undefined, options?: PollCoordinatorOptions) {
  signal?.throwIfAborted();
  if (state.inFlight < effectiveConcurrency(state, options)) {
    state.inFlight += 1;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const waiter: SlotWaiter = {
      resolve,
      reject,
      cleanup: () => {
        signal?.removeEventListener("abort", onAbort);
      },
    };
    const onAbort = () => {
      const idx = state.waiters.indexOf(waiter);
      if (idx >= 0) state.waiters.splice(idx, 1);
      waiter.cleanup();
      reject(signal?.reason || new Error("Operation aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    state.waiters.push(waiter);
  });
}

async function sleepWithSignal(ms: number, signal?: AbortSignal) {
  if (ms <= 0) {
    signal?.throwIfAborted();
    return;
  }
  await delay(ms, undefined, { signal });
}

function extractHttpStatusCode(error: unknown): number {
  if (!error || typeof error !== "object") return 0;
  const record = error as { statusCode?: unknown; status?: unknown; message?: unknown };
  const direct = Number(record.statusCode ?? record.status ?? 0);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const message = typeof record.message === "string" ? record.message : "";
  const prefixMatch = /^(\d{3}):/.exec(message) || /\bHTTP\s+(\d{3})\b/i.exec(message);
  return prefixMatch ? Number(prefixMatch[1]) : 0;
}

function isQuotaOrPermanent429(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String((error as { message?: unknown })?.message || "");
  return /daily|tomorrow|insufficient|credits?|lack points|hạn mức|ngày mai|hết.*(?:điểm|tiền)/i.test(message);
}

function extractRetryAfterMs(error: unknown): number {
  if (!error || typeof error !== "object") return 0;
  const record = error as { retryAfterMs?: unknown; message?: unknown };
  const direct = Number(record.retryAfterMs ?? 0);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const message = typeof record.message === "string" ? record.message : "";
  const match = message.match(/(?:sau|after)\s+(\d+)\s*(?:giây|seconds?|s\b)/i);
  return match ? Number(match[1]) * 1_000 : 0;
}

function computeCooldownMs(state: KeyPollState, error: unknown, options?: PollCoordinatorOptions) {
  const pollMs = options?.pollIntervalMs;
  const isFastTest = typeof pollMs === "number" && Number.isFinite(pollMs) && pollMs > 0 && pollMs < 1_000;
  const baseCooldownMs = typeof options?.baseCooldownMs === "number" && Number.isFinite(options.baseCooldownMs) && options.baseCooldownMs >= 0
    ? options.baseCooldownMs
    : isFastTest
      ? Math.max(5, pollMs)
      : 2_000;
  const maxCooldownMs = typeof options?.maxCooldownMs === "number" && Number.isFinite(options.maxCooldownMs) && options.maxCooldownMs > 0
    ? options.maxCooldownMs
    : DEFAULT_MAX_COOLDOWN_MS;
  const maxJitterMs = typeof options?.jitterMs === "number" && Number.isFinite(options.jitterMs) && options.jitterMs >= 0
    ? options.jitterMs
    : isFastTest
      ? 0
      : 400;
  const retryAfterMs = extractRetryAfterMs(error);
  const backoffMs = baseCooldownMs * 2 ** Math.min(Math.max(0, state.consecutiveOverloads - 1), 4);
  const rawCooldown = Math.min(maxCooldownMs, Math.max(retryAfterMs, backoffMs));
  const jitter = maxJitterMs > 0 ? Math.floor(Math.random() * (maxJitterMs + 1)) : 0;
  return rawCooldown + jitter;
}

async function waitForKeyGate(state: KeyPollState, signal: AbortSignal | undefined, options?: PollCoordinatorOptions) {
  const prevGate = state.gateTail;
  let releaseGate!: () => void;
  state.gateTail = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });

  try {
    await prevGate;
  } catch {
    // Previous waiter errors do not block subsequent waiters.
  }

  try {
    const baseSpacingMs = configuredPollMinIntervalMs(options);
    const spacingMs = state.consecutiveOverloads > 0
      ? Math.max(baseSpacingMs, Math.min(2_000, baseSpacingMs * 2))
      : baseSpacingMs;

    while (true) {
      signal?.throwIfAborted();
      const now = Date.now();
      // Guard against backward clock jumps (NTP adjustments or mocked Date.now resets in tests).
      if (state.lastStartAt > now) state.lastStartAt = now;
      const maxCooldownMs = typeof options?.maxCooldownMs === "number" && Number.isFinite(options.maxCooldownMs) && options.maxCooldownMs > 0
        ? options.maxCooldownMs
        : DEFAULT_MAX_COOLDOWN_MS;
      if (state.cooldownUntilMs - now > maxCooldownMs) {
        state.cooldownUntilMs = now + maxCooldownMs;
      }
      const targetUntil = Math.max(state.cooldownUntilMs, state.lastStartAt + spacingMs);
      const remaining = targetUntil - now;
      if (remaining <= 0) break;
      await sleepWithSignal(remaining, signal);
      const afterNow = Date.now();
      if (state.lastStartAt > afterNow) state.lastStartAt = afterNow;
      const nextTarget = Math.max(state.cooldownUntilMs, state.lastStartAt + spacingMs);
      // Exit if Date.now() is mocked/frozen in tests and no newer cooldown pushed targetUntil out.
      if (nextTarget <= targetUntil && afterNow < targetUntil) break;
    }
    state.lastStartAt = Date.now();
  } finally {
    releaseGate();
  }
}

/**
 * Pace status-poll requests per (origin, authKey) and enforce a shared 429
 * cooldown so hundreds of active jobs do not stampede the same API key.
 */
export async function runPacedPollRequest<T>(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal | undefined,
  execute: () => Promise<T>,
  options?: PollCoordinatorOptions,
): Promise<T> {
  const state = stateFor(pollKeyFor(url, headers));
  await acquireSlot(state, signal, options);
  try {
    await waitForKeyGate(state, signal, options);
    const result = await execute();
    state.consecutiveOverloads = 0;
    return result;
  } catch (error) {
    const status = extractHttpStatusCode(error);
    const maiVideoBusy = status === 503 && /\/api\/v1\/(image|video)-generation\//.test(url);
    if (maiVideoBusy || (status === 429 && !isQuotaOrPermanent429(error))) {
      state.consecutiveOverloads += 1;
      const cooldownMs = computeCooldownMs(state, error, options);
      state.cooldownUntilMs = Math.max(state.cooldownUntilMs, Date.now() + cooldownMs);
    }
    throw error;
  } finally {
    state.inFlight = Math.max(0, state.inFlight - 1);
    wakeWaiters(state, options);
  }
}

function parseMaiVideoSingleStatusUrl(rawUrl: string): { origin: string; endpointPrefix: string; jobId: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.search) return null;
    const match = /^(\/api\/v1\/(?:video|image)-generation)\/([^/?#]+)$/.exec(parsed.pathname);
    if (!match) return null;
    const jobId = decodeURIComponent(match[2]).trim();
    if (!jobId || jobId === "status" || jobId === "models") return null;
    return {
      origin: parsed.origin,
      endpointPrefix: match[1],
      jobId,
    };
  } catch {
    return null;
  }
}

function buildStatusError(statusCode: number, detail: string) {
  const error = new Error(`${statusCode}: ${detail}`) as Error & { statusCode: number };
  error.statusCode = statusCode;
  return error;
}

function batchJobId(entry: PollRecord): string {
  const nested = entry.job && typeof entry.job === "object" ? entry.job as PollRecord : undefined;
  return String(entry.job_id ?? nested?.id ?? entry.id ?? "").trim();
}

async function flushMaiVideoBatch(batch: PendingBatch) {
  if (pendingBatches.get(batch.key) === batch) {
    pendingBatches.delete(batch.key);
  }
  clearTimeout(batch.timer);

  const entries = [...batch.callersById.entries()].filter(([, callers]) => callers.length > 0);
  if (!entries.length) return;

  const endpointKey = `${batch.origin}${batch.endpointPrefix}`;
  if (entries.length === 1 || unsupportedBatchEndpoints.has(endpointKey)) {
    for (const [, callers] of entries) {
      for (const caller of callers) {
        caller.cleanup();
        void runPacedPollRequest(
          caller.url,
          caller.headers,
          caller.signal,
          () => batch.executeUrl(caller.url),
          batch.options,
        ).then(caller.resolve, caller.reject);
      }
    }
    return;
  }

  const params = new URLSearchParams();
  for (const [jobId] of entries) params.append("job_ids", jobId);
  const batchUrl = `${batch.origin}${batch.endpointPrefix}/status?${params.toString()}`;

  const controller = new AbortController();
  let activeCallers = entries.reduce((sum, [, list]) => sum + list.length, 0);
  const onCallerAbort = () => {
    activeCallers -= 1;
    if (activeCallers <= 0) controller.abort();
  };
  for (const [, callers] of entries) {
    for (const caller of callers) {
      caller.cleanup();
      if (caller.signal?.aborted) {
        onCallerAbort();
      } else {
        caller.signal?.addEventListener("abort", onCallerAbort, { once: true });
      }
    }
  }

  try {
    const payload = await runPacedPollRequest(
      batchUrl,
      batch.headers,
      controller.signal,
      () => batch.executeUrl(batchUrl),
      batch.options,
    );

    const jobsList = Array.isArray(payload.jobs) ? payload.jobs : [];
    const jobsById = new Map<string, PollRecord>();
    for (const item of jobsList) {
      if (!item || typeof item !== "object") continue;
      const record = item as PollRecord;
      const id = batchJobId(record);
      if (id) jobsById.set(id, record);
    }
    const missingIds = new Set(
      Array.isArray(payload.missing_job_ids)
        ? payload.missing_job_ids.map((id) => String(id || "").trim()).filter(Boolean)
        : [],
    );

    for (const [jobId, callers] of entries) {
      const matchedJob = jobsById.get(jobId);
      const missing = missingIds.has(jobId);
      for (const caller of callers) {
        caller.signal?.removeEventListener("abort", onCallerAbort);
        if (caller.signal?.aborted) {
          caller.reject(caller.signal.reason || new Error("Operation aborted"));
        } else if (missing) {
          caller.reject(buildStatusError(404, `Không tìm thấy job ${jobId}.`));
        } else {
          caller.resolve(matchedJob || { status: "queued" });
        }
      }
    }
  } catch (error) {
    const statusCode = extractHttpStatusCode(error);
    if ([404, 405, 501].includes(statusCode)) {
      unsupportedBatchEndpoints.add(endpointKey);
      for (const [, callers] of entries) {
        for (const caller of callers) {
          caller.signal?.removeEventListener("abort", onCallerAbort);
          if (caller.signal?.aborted) {
            caller.reject(caller.signal.reason || new Error("Operation aborted"));
            continue;
          }
          void runPacedPollRequest(
            caller.url,
            caller.headers,
            caller.signal,
            () => batch.executeUrl(caller.url),
            batch.options,
          ).then(caller.resolve, caller.reject);
        }
      }
      return;
    }

    for (const [, callers] of entries) {
      for (const caller of callers) {
        caller.signal?.removeEventListener("abort", onCallerAbort);
        caller.reject(caller.signal?.aborted ? (caller.signal.reason || error) : error);
      }
    }
  }
}

/**
 * Coalesce concurrent MaiVideo `/api/v1/{video|image}-generation/{jobId}` polls
 * into a single `/status?job_ids=...` request paced by the shared coordinator.
 * Falls back transparently to single-job paced polling when only one job is
 * active or if the target server does not support the batch endpoint.
 */
export async function runMaiVideoStatusPoll(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal | undefined,
  executeUrl: (targetUrl: string) => Promise<PollRecord>,
  options?: PollCoordinatorOptions,
): Promise<PollRecord> {
  signal?.throwIfAborted();
  const parsed = parseMaiVideoSingleStatusUrl(url);
  if (!parsed || unsupportedBatchEndpoints.has(`${parsed.origin}${parsed.endpointPrefix}`)) {
    return runPacedPollRequest(url, headers, signal, () => executeUrl(url), options);
  }

  const batchKey = `${pollKeyFor(url, headers)}:${parsed.endpointPrefix}`;
  const pollMs = options?.pollIntervalMs;
  const batchWindowMs = typeof options?.batchWindowMs === "number" && Number.isFinite(options.batchWindowMs) && options.batchWindowMs >= 0
    ? options.batchWindowMs
    : typeof pollMs === "number" && Number.isFinite(pollMs) && pollMs > 0 && pollMs <= 50
      ? 15
      : parsed.endpointPrefix === "/api/v1/video-generation" && (pollMs ?? 0) >= 60_000
        ? VIDEO_BATCH_WINDOW_MS
        : DEFAULT_BATCH_WINDOW_MS;
  const maxBatchSize = typeof options?.maxBatchSize === "number" && Number.isFinite(options.maxBatchSize) && options.maxBatchSize >= 1
    ? Math.min(200, Math.floor(options.maxBatchSize))
    : DEFAULT_MAX_BATCH_SIZE;

  return new Promise<PollRecord>((resolve, reject) => {
    let batch = pendingBatches.get(batchKey);
    if (!batch) {
      const nextBatch: PendingBatch = {
        key: batchKey,
        origin: parsed.origin,
        endpointPrefix: parsed.endpointPrefix,
        headers,
        options,
        executeUrl,
        callersById: new Map(),
        timer: setTimeout(() => {
          void flushMaiVideoBatch(nextBatch);
        }, batchWindowMs),
      };
      pendingBatches.set(batchKey, nextBatch);
      batch = nextBatch;
    }

    const activeBatch = batch;
    const caller: BatchCaller = {
      url,
      headers,
      signal,
      resolve,
      reject,
      cleanup: () => {
        signal?.removeEventListener("abort", onAbort);
      },
    };

    const onAbort = () => {
      caller.cleanup();
      const callers = activeBatch.callersById.get(parsed.jobId);
      if (callers) {
        const idx = callers.indexOf(caller);
        if (idx >= 0) callers.splice(idx, 1);
        if (!callers.length) activeBatch.callersById.delete(parsed.jobId);
      }
      if (!activeBatch.callersById.size && pendingBatches.get(activeBatch.key) === activeBatch) {
        clearTimeout(activeBatch.timer);
        pendingBatches.delete(activeBatch.key);
      }
      reject(signal?.reason || new Error("Operation aborted"));
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    const list = activeBatch.callersById.get(parsed.jobId) || [];
    list.push(caller);
    activeBatch.callersById.set(parsed.jobId, list);

    if (activeBatch.callersById.size >= maxBatchSize) {
      void flushMaiVideoBatch(activeBatch);
    }
  });
}

function configuredSubmitConcurrency(override?: number) {
  if (typeof override === "number" && Number.isFinite(override) && override >= 1) {
    return Math.min(MAX_SUBMIT_CONCURRENCY, Math.max(1, Math.floor(override)));
  }
  return readPositiveIntEnv("STORYAI_PROVIDER_SUBMIT_CONCURRENCY", DEFAULT_SUBMIT_CONCURRENCY, 1, MAX_SUBMIT_CONCURRENCY);
}

/**
 * Bound in-flight creation POSTs per (origin, authKey) so submitting 1,000+ scenes
 * streams in controlled waves without holding thousands of base64 buffers in RAM.
 */
export async function runPacedSubmitRequest<T>(input: {
  url: string;
  headers: Record<string, string>;
  signal?: AbortSignal;
  maxConcurrency?: number;
  execute: () => Promise<T>;
}): Promise<T> {
  input.signal?.throwIfAborted();
  const key = pollKeyFor(input.url, input.headers);
  const limit = configuredSubmitConcurrency(input.maxConcurrency);
  let state = submitStates.get(key);
  if (!state) {
    state = { inFlight: 0, waiters: [] };
    submitStates.set(key, state);
  }

  if (state.inFlight < limit) {
    state.inFlight += 1;
  } else {
    await new Promise<void>((resolve, reject) => {
      const waiter: SlotWaiter = {
        resolve,
        reject,
        cleanup: () => {
          input.signal?.removeEventListener("abort", onAbort);
        },
      };
      const onAbort = () => {
        const idx = state!.waiters.indexOf(waiter);
        if (idx >= 0) state!.waiters.splice(idx, 1);
        waiter.cleanup();
        if (state!.inFlight === 0 && state!.waiters.length === 0) {
          submitStates.delete(key);
        }
        reject(input.signal?.reason || new Error("Operation aborted"));
      };
      input.signal?.addEventListener("abort", onAbort, { once: true });
      state!.waiters.push(waiter);
    });
  }

  try {
    return await input.execute();
  } finally {
    state.inFlight = Math.max(0, state.inFlight - 1);
    while (state.waiters.length > 0 && state.inFlight < configuredSubmitConcurrency(input.maxConcurrency)) {
      const next = state.waiters.shift();
      if (!next) break;
      state.inFlight += 1;
      next.cleanup();
      next.resolve();
    }
    if (state.inFlight === 0 && state.waiters.length === 0) {
      submitStates.delete(key);
    }
  }
}

export function resetPollCoordinatorForTests() {
  for (const batch of pendingBatches.values()) {
    clearTimeout(batch.timer);
  }
  pendingBatches.clear();
  keyStates.clear();
  submitStates.clear();
  unsupportedBatchEndpoints.clear();
}
