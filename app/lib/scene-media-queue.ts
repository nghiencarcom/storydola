import { ensureLocationReference } from "./location-reference-generation";
import { ensurePropReference } from "./prop-reference-generation";
import { withProviderSubmissionCheckpoint, canSafelyResumeUnsubmittedJob } from "./provider-submission-checkpoint";
import { randomUUID } from "node:crypto";
import type { MediaGenerationSettings, SceneMediaJob, SceneMediaJobStatus, SceneMediaAsset, StoryProject } from "./project-types";
import { cancelFlowJob, cancelMaiVideoJob, cancelNovAiJob, cancelSeedvisJob, generateMaiVideoImageForScene, generateMaiVideoVideoForScene, isSeedancePendingStatusMessage, MediaProviderJobPendingError, SeedanceGenerationError } from "./media-provider";
import { assertVideoJobTarget, isFlowImageModel, isMuseImageModel, isRemakeProject, resolveMediaGenerationSettings, shouldUseVideoLocationReference } from "./media-generation-settings";
import { isFlowStoryOnlyPreset } from "./story-presets";
import { deleteHiggsfieldSessionToken, getHiggsfieldSessionToken } from "./higgsfield-session-store";
import { deleteProviderSessionToken, getProviderSessionToken } from "./provider-session-store";
import { chunkForScene, previousSceneContinuityReference, readProjectScenes } from "./scene-store";
import { saveGeneratedSceneMedia } from "./scene-media-output";
import { makeActivity, now, readDataForUser, updateDataForUser } from "./server-store";
import { sceneReferenceLocationId, sceneReferenceLocationIds, sceneReferencePropIds } from "./scene-reference-assignments";

// Submit all queued scene jobs without an artificial cap unless explicitly configured via env.
function configuredSceneMediaConcurrency() {
  const raw = process.env.STORYAI_SCENE_MEDIA_CONCURRENCY?.trim();
  if (!raw) return Number.POSITIVE_INFINITY;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : Number.POSITIVE_INFINITY;
}
export const INTERRUPTED_PROVIDER_JOB_LEGACY_ERROR = "Máy chủ đã khởi động lại trước khi nhận được kết quả. Bấm tạo lại để chạy job mới.";
export const INTERRUPTED_PROVIDER_JOB_ERROR = "Máy chủ đã khởi động lại trước khi ứng dụng nhận được mã tác vụ từ provider; chưa thể tự kiểm tra trạng thái job này.";
type SceneMediaQueueEntry = {
  userId: string;
  slug: string;
  ready: boolean;
  lastClaimedAt: number;
  revision: number;
};
type SceneMediaQueueRuntime = {
  workerId: string;
  queues: Map<string, SceneMediaQueueEntry>;
  activeJobs: Map<string, { userId: string; promise: Promise<void>; controller: AbortController }>;
  pumpingUsers: Set<string>;
  pumpAgain: Set<string>;
  pendingRetryUntil: Map<string, number>;
  pendingRetryTimers: Map<string, ReturnType<typeof setTimeout>>;
};
const runtimeGlobal = globalThis as typeof globalThis & { __storyAiSceneMediaQueue?: SceneMediaQueueRuntime };
const queueRuntime = runtimeGlobal.__storyAiSceneMediaQueue ||= {
  workerId: randomUUID(),
  queues: new Map<string, SceneMediaQueueEntry>(),
  activeJobs: new Map<string, { userId: string; promise: Promise<void>; controller: AbortController }>(),
  pumpingUsers: new Set<string>(),
  pumpAgain: new Set<string>(),
  pendingRetryUntil: new Map<string, number>(),
  pendingRetryTimers: new Map<string, ReturnType<typeof setTimeout>>(),
};
const WORKER_ID = queueRuntime.workerId;

// Keep the runtime usable when Next.js replaces this module during development.
queueRuntime.queues ||= new Map<string, SceneMediaQueueEntry>();
queueRuntime.activeJobs ||= new Map<string, { userId: string; promise: Promise<void>; controller: AbortController }>();
queueRuntime.pumpingUsers ||= new Set<string>();
queueRuntime.pumpAgain ||= new Set<string>();
queueRuntime.pendingRetryUntil ||= new Map<string, number>();
queueRuntime.pendingRetryTimers ||= new Map<string, ReturnType<typeof setTimeout>>();

function clearPendingJobRetry(jobId: string) {
  queueRuntime.pendingRetryUntil?.delete(jobId);
  const existing = queueRuntime.pendingRetryTimers?.get(jobId);
  if (existing) {
    clearTimeout(existing);
    queueRuntime.pendingRetryTimers?.delete(jobId);
  }
}

function configuredPendingJobRetryDelayMs(retryAttempt = 1) {
  const raw = process.env.STORYAI_PENDING_JOB_RETRY_DELAY_MS;
  if (raw !== undefined && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.min(60_000, Math.floor(parsed));
  }
  return Math.min(60_000, 10_000 * Math.min(6, Math.max(1, Math.floor(retryAttempt))));
}

function configuredMaxAutoPollAttempts(job?: Pick<SceneMediaJob, "maxAttempts">, isStillProcessingPending = false) {
  const raw = process.env.STORYAI_MAX_AUTO_POLL_ATTEMPTS;
  if (raw !== undefined && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 1) return Math.floor(parsed);
  }
  const baseMax = Math.max(3, Number(job?.maxAttempts) || 3);
  return isStillProcessingPending ? Math.max(6, baseMax) : baseMax;
}

function isDownloadPendingError(cause: unknown) {
  if (cause instanceof SeedanceGenerationError && cause.stage.endsWith("_download")) return true;
  if (cause instanceof MediaProviderJobPendingError) {
    return /tải (?:video|ảnh|image)|sẽ tự tải lại từ job/i.test(cause.message);
  }
  return false;
}

function schedulePendingJobRetry(userId: string, slug: string, jobId: string, retryAttempt = 1) {
  clearPendingJobRetry(jobId);
  const delayMs = configuredPendingJobRetryDelayMs(retryAttempt);
  queueRuntime.pendingRetryUntil.set(jobId, Date.now() + delayMs);
  const timer = setTimeout(() => {
    queueRuntime.pendingRetryUntil.delete(jobId);
    queueRuntime.pendingRetryTimers.delete(jobId);
    startSceneMediaQueue(userId, slug);
  }, delayMs);
  timer.unref?.();
  queueRuntime.pendingRetryTimers.set(jobId, timer);
}

const CREATE_STAGES = new Set(["seedance_create", "flow_create", "maxh3_create", "novai_create", "seedvis_create", "higgsfield_create"]);

function savedProviderIdForJob(job: SceneMediaJob) {
  return job.maiVideoJobId?.trim() || job.higgsfieldJobId?.trim() || job.seedanceTaskId?.trim() || "";
}

function isLatestJobForSceneKind(job: SceneMediaJob, allJobs?: SceneMediaJob[]) {
  if (!allJobs?.length) return true;
  const targetCreatedAt = Date.parse(job.createdAt || "");
  return !allJobs.some((candidate) => {
    if (candidate.id === job.id || candidate.sceneId !== job.sceneId || candidate.kind !== job.kind) return false;
    if (candidate.status === "queued" || candidate.status === "running" || candidate.status === "completed") return true;
    const candidateCreatedAt = Date.parse(candidate.createdAt || "");
    if (Number.isFinite(targetCreatedAt) && Number.isFinite(candidateCreatedAt)) {
      return candidateCreatedAt > targetCreatedAt;
    }
    return String(candidate.createdAt || "") > String(job.createdAt || "");
  });
}

export function isTransientRecoverableErrorMessage(error?: string) {
  const message = String(error || "").trim();
  if (!message) return false;
  if (isSeedancePendingStatusMessage(message)) return true;
  if (
    /(?:job|task)\s+(?:failed|error|cancelled|canceled|partial)(?::|\b)/i.test(message)
    || /chưa xác nhận (?:job|task) ID/i.test(message)
    || /API_KEY_REQUIRED|SESSION_REQUIRED|Phiên đăng nhập|không đủ số dư|insufficient_balance|invalid_api_key|bị khóa|content policy/i.test(message)
    || /Locator\.|Page\.wait_for_timeout|Target page, context or browser has been closed|Reference image (?:upload|input) timeout|automatic Gmail relogin failed/i.test(message)
    || /theo dõi task thất bại:/i.test(message)
  ) {
    return false;
  }
  return /aborted due to timeout|TimeoutError/i.test(message)
    || /chưa trả trạng thái cuối; sẽ tiếp tục theo dõi job/i.test(message)
    || /sẽ tự tải lại từ job/i.test(message)
    || /tạm gián đoạn khi theo dõi\/tải kết quả/i.test(message)
    || /hết thời gian (?:tải|kết nối|đọc phản hồi)|quá thời gian chờ/i.test(message)
    || /kết nối bị gián đoạn khi tải|không kết nối được máy chủ/i.test(message)
    || /tải (?:video|image|ảnh) thất bại:\s*HTTP\s*(?:403|404|408|410|425|429|5\d\d)\b/i.test(message)
    || /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|UND_ERR_/i.test(message);
}

function isTransientRecoverableCause(cause: unknown) {
  if (cause instanceof MediaProviderJobPendingError) return true;
  if (cause instanceof SeedanceGenerationError) {
    if (cause.retryStrategy === "same_task" && (cause.automaticRetry || cause.stage.endsWith("_download"))) return true;
    return false;
  }
  if (cause instanceof TypeError) {
    return /fetch failed|network|socket|ECONN|ETIMEDOUT|UND_ERR_/i.test(cause.message)
      || Boolean((cause as { cause?: unknown }).cause);
  }
  if (cause && typeof cause === "object") {
    const name = (cause as { name?: unknown }).name;
    if (name === "TimeoutError" || name === "AbortError") return true;
  }
  return isTransientRecoverableErrorMessage(cause instanceof Error ? cause.message : String(cause || ""));
}

export function sceneHasSavedReadyMedia(scene: Record<string, unknown> | undefined, kind: "image" | "video", jobCreatedAt: string) {
  if (!scene) return false;
  const candidates = kind === "video"
    ? [scene.media]
    : [scene.videoReferenceImage, scene.video_reference_image, scene.media];
  const jobTime = Date.parse(jobCreatedAt || "");
  return candidates.some((candidate) => {
    const media = record(candidate);
    if (media.kind !== kind || media.status !== "ready" || media.stale === true) return false;
    const localPath = typeof media.localPath === "string" ? media.localPath.trim() : "";
    if (!localPath) return false;
    const generatedAt = Date.parse(String(media.generatedAt || ""));
    if (Number.isFinite(jobTime) && Number.isFinite(generatedAt)) {
      return generatedAt >= jobTime;
    }
    return true;
  });
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function jobById(project: StoryProject, jobId: string) {
  return project.sceneMediaJobs?.find((job) => job.id === jobId);
}

export function isRecoverableSeedancePendingJob(job: SceneMediaJob) {
  return job.status === "failed"
    && job.kind === "video"
    && (job.provider === "seedance" || job.provider === "muse")
    && job.stage === "seedance_poll"
    && Boolean(job.seedanceTaskId)
    && (isSeedancePendingStatusMessage(job.error) || Boolean(job.error?.startsWith("Muse.ai chưa trả trạng thái cuối; sẽ tiếp tục theo dõi job ")));
}

export function isRecoverableHiggsfieldPendingJob(job: SceneMediaJob) {
  return job.status === "failed"
    && job.kind === "video"
    && job.provider === "higgsfield"
    && job.stage === "higgsfield_poll"
    && Boolean(job.higgsfieldJobId)
    && Boolean(job.error?.startsWith("Higgsfield chưa trả trạng thái cuối; sẽ tiếp tục theo dõi job "));
}

export function isRecoverableSceneMediaJob(job: SceneMediaJob, allJobs?: SceneMediaJob[]) {
  if (job.autoPollExhausted === true) return false;
  const isPendingStillRunning = isRecoverableSeedancePendingJob(job) || isRecoverableHiggsfieldPendingJob(job);
  const maxAttempts = configuredMaxAutoPollAttempts(job, isPendingStillRunning);
  if ((job.attempt || 0) >= maxAttempts) return false;
  if (!isLatestJobForSceneKind(job, allJobs)) return false;
  if (isPendingStillRunning) return true;
  if (job.status !== "failed") return false;
  if (!savedProviderIdForJob(job)) return false;
  if (job.stage && CREATE_STAGES.has(job.stage)) return false;
  return isTransientRecoverableErrorMessage(job.error);
}

export function hasRecoverableSceneMediaJob(jobs?: SceneMediaJob[]) {
  return Boolean(jobs?.some((job) => job.status === "queued" || job.status === "running" || isRecoverableSceneMediaJob(job, jobs)));
}

export function canReattachInterruptedProviderJob(job: SceneMediaJob) {
  return job.status === "failed"
    && (job.kind === "image" && (job.provider === "maivideo-image" || job.provider === "flow-image")
      || job.kind === "video" && (job.provider === "maivideo-video" || job.provider === "seedance" || job.provider === "muse" || job.provider === "higgsfield" || job.provider === "flow" || job.provider === "maxh3" || job.provider === "novai" || job.provider === "seedvis"))
    && !job.maiVideoJobId
    && !job.higgsfieldJobId
    && !job.seedanceTaskId
    && (job.error === INTERRUPTED_PROVIDER_JOB_ERROR
      || job.error === INTERRUPTED_PROVIDER_JOB_LEGACY_ERROR
      || job.provider === "seedance" && Boolean(job.error?.startsWith("Seedance chưa xác nhận task ID; yêu cầu có thể đã được nhận"))
      || job.provider === "muse" && Boolean(job.error?.startsWith("Muse.ai chưa xác nhận task ID; yêu cầu có thể đã được nhận"))
      || (job.provider === "flow" || job.provider === "flow-image") && Boolean(job.error?.startsWith("Flow chưa xác nhận job ID; yêu cầu có thể đã được nhận"))
      || job.provider === "higgsfield" && Boolean(job.error?.startsWith("Higgsfield chưa xác nhận job ID; yêu cầu có thể đã được nhận"))
      || job.provider === "maxh3" && Boolean(job.error?.startsWith("MaxH3 chưa xác nhận job ID; yêu cầu có thể đã được nhận"))
      || job.provider === "novai" && Boolean(job.error?.startsWith("Nov AI chưa xác nhận job ID; yêu cầu có thể đã được nhận"))
      || job.provider === "seedvis" && Boolean(job.error?.startsWith("Seedvis chưa xác nhận job ID; yêu cầu có thể đã được nhận"))
      || job.provider !== "seedance" && job.provider !== "muse" && job.provider !== "higgsfield" && job.provider !== "maxh3" && job.provider !== "novai" && job.provider !== "seedvis" && Boolean(job.error?.startsWith("MaiVideo chưa xác nhận job ID; yêu cầu có thể đã được nhận")));
}

export function isSceneMediaJobSupersededBySavedVideo(
  job: SceneMediaJob,
  mediaValue: unknown,
  jobs: SceneMediaJob[],
) {
  if (job.kind !== "video" || (job.status !== "queued" && job.status !== "running")) return false;
  const media = record(mediaValue);
  if (media.kind !== "video" || media.status !== "ready" || media.stale === true || typeof media.localPath !== "string" || !media.localPath) return false;

  const createdAt = Date.parse(job.createdAt);
  const newerCompletedJob = jobs.some((candidate) => candidate.id !== job.id
    && candidate.sceneId === job.sceneId
    && candidate.kind === "video"
    && candidate.status === "completed"
    && Date.parse(candidate.createdAt) > createdAt);
  const savedJobId = typeof media.generatedFromJobId === "string" ? media.generatedFromJobId.trim() : "";
  if (newerCompletedJob || savedJobId === job.id) return true;
  const savedSourceJob = savedJobId ? jobs.find((candidate) => candidate.id === savedJobId) : undefined;
  if (savedSourceJob) {
    const savedSourceCreatedAt = Date.parse(savedSourceJob.createdAt);
    return Number.isFinite(createdAt) && Number.isFinite(savedSourceCreatedAt) && savedSourceCreatedAt > createdAt;
  }
  const generatedAt = Date.parse(String(media.generatedAt || ""));
  return Number.isFinite(createdAt) && Number.isFinite(generatedAt) && generatedAt > createdAt;
}

export async function reconcileSceneMediaJobsWithSavedVideos(
  userId: string,
  slug: string,
  scenes: Array<{ id: string; media?: unknown }>,
) {
  const mediaByScene = new Map(scenes.map((scene) => [scene.id, scene.media]));
  const snapshot = await projectForUser(userId, slug);
  if (!snapshot?.sceneMediaJobs?.some((job) => isSceneMediaJobSupersededBySavedVideo(job, mediaByScene.get(job.sceneId), snapshot.sceneMediaJobs || []))) return false;
  const supersededIds = await updateDataForUser(userId, (data) => {
    const project = data.projects.find((item) => item.slug === slug);
    if (!project?.sceneMediaJobs?.length) return [] as string[];
    const jobs = project.sceneMediaJobs;
    const superseded: string[] = [];
    for (const job of jobs) {
      if (!isSceneMediaJobSupersededBySavedVideo(job, mediaByScene.get(job.sceneId), jobs)) continue;
      job.status = "completed";
      job.finishedAt = now();
      job.updatedAt = now();
      job.error = undefined;
      job.workerId = undefined;
      job.stage = undefined;
      superseded.push(job.id);
    }
    if (superseded.length) {
      project.updatedAt = now();
      data.activities.unshift(makeActivity({
        projectSlug: slug,
        kind: "chunk",
        title: "Đã đóng job video cũ cho cảnh đã có video",
        detail: `${superseded.length} job đã được đồng bộ theo video đã lưu; dừng poll cục bộ và giải phóng hàng đợi.`,
        status: "info",
      }));
    }
    return superseded;
  });
  for (const jobId of supersededIds) {
    clearPendingJobRetry(jobId);
    queueRuntime.activeJobs.get(jobId)?.controller?.abort(new Error("SCENE_MEDIA_JOB_SUPERSEDED"));
  }
  return supersededIds.length > 0;
}

async function projectForUser(userId: string, slug: string) {
  const data = await readDataForUser(userId);
  return data.projects.find((item) => item.slug === slug);
}

async function updateJob(
  userId: string,
  slug: string,
  jobId: string,
  update: (job: SceneMediaJob) => void,
  activity?: () => ReturnType<typeof makeActivity> | undefined,
) {
  return updateDataForUser(userId, (data) => {
    const project = data.projects.find((item) => item.slug === slug);
    const job = project && jobById(project, jobId);
    if (!project || !job || job.status !== "running" || job.workerId !== WORKER_ID) return false;
    update(job);
    job.updatedAt = now();
    project.updatedAt = now();
    const nextActivity = activity?.();
    if (nextActivity) data.activities.unshift(nextActivity);
    return true;
  }, { coalesce: true });
}

function isMaiVideoPublicApiJob(job: SceneMediaJob, projectMediaGeneration?: Partial<MediaGenerationSettings>) {
  if (!job.maiVideoJobId?.trim()) return false;
  if (job.kind === "image") {
    if (job.provider !== "maivideo-image") return false;
    const imageModel = job.mediaGeneration?.imageModel ?? projectMediaGeneration?.imageModel;
    return !isMuseImageModel(imageModel) && !isFlowImageModel(imageModel);
  }
  return job.provider === "maivideo-video" || job.provider === "maivideo" || !job.provider;
}

function isFlowPublicApiJob(job: SceneMediaJob, projectMediaGeneration?: Partial<MediaGenerationSettings>) {
  if (!job.maiVideoJobId?.trim()) return false;
  if (job.kind === "image") {
    if (job.provider === "flow-image") return true;
    const imageModel = job.mediaGeneration?.imageModel ?? projectMediaGeneration?.imageModel;
    return job.provider === "maivideo-image" && isFlowImageModel(imageModel);
  }
  return job.provider === "flow";
}

/** Persist provider IDs independently of the worker lease. A create response is the
 * only copy of the provider ID we may ever receive, so a lease change must not
 * silently discard it before the first status poll. */
async function checkpointProviderJobId(
  userId: string,
  slug: string,
  jobId: string,
  providerId: string,
  provider: "maivideo" | "higgsfield" | "seedance" | "muse" | "flow" | "maxh3" | "novai" | "seedvis",
  providerCreatedAt?: string,
) {
  const localWorkerStillActive = queueRuntime.activeJobs.has(jobId);
  const checkpointResult = await updateDataForUser(userId, (data) => {
    const project = data.projects.find((item) => item.slug === slug);
    const job = project && jobById(project, jobId);
    if (!project || !job || job.status === "completed") return "superseded" as const;
    if (job.status === "cancelled") {
      if ((provider === "maivideo" || provider === "flow" || provider === "maxh3" || provider === "novai" || provider === "seedvis") && !job.maiVideoJobId) {
        job.maiVideoJobId = providerId;
        job.updatedAt = now();
      }
      return "cancelled" as const;
    }

    const isMaiVideoJob = job.provider === "maivideo-image" || job.provider === "maivideo-video";
    if ((provider === "maivideo" && !isMaiVideoJob) || (provider === "higgsfield" && job.provider !== "higgsfield") || (provider === "seedance" && job.provider !== "seedance") || (provider === "muse" && job.provider !== "muse") || (provider === "flow" && job.provider !== "flow" && job.provider !== "flow-image") || (provider === "maxh3" && job.provider !== "maxh3") || (provider === "novai" && job.provider !== "novai") || (provider === "seedvis" && job.provider !== "seedvis")) return "superseded" as const;
    const savedId = provider === "maivideo" || provider === "flow" || provider === "maxh3" || provider === "novai" || provider === "seedvis" ? job.maiVideoJobId : provider === "higgsfield" ? job.higgsfieldJobId : job.seedanceTaskId;
    if (savedId && savedId !== providerId) return "superseded" as const;
    const interruptedWithoutProviderId = canReattachInterruptedProviderJob(job);

    if (provider === "maivideo" || provider === "flow" || provider === "maxh3" || provider === "novai" || provider === "seedvis") job.maiVideoJobId = providerId;
    if (provider === "flow") job.stage = "flow_poll";
    else if (provider === "maxh3") job.stage = "maxh3_poll";
    else if (provider === "novai") job.stage = "novai_poll";
    else if (provider === "seedvis") job.stage = "seedvis_poll";
    else if (provider === "higgsfield") {
      job.higgsfieldJobId = providerId;
      job.stage = "higgsfield_poll";
    } else if (provider === "seedance" || provider === "muse") {
      job.seedanceTaskId = providerId;
      job.seedanceTaskCreatedAt ||= providerCreatedAt || job.startedAt || job.createdAt;
      job.stage = "seedance_poll";
    }

    // A response can arrive after another worker recovered the interrupted local
    // job. Restore it to this worker so the same task keeps polling immediately.
    if (job.status === "failed" && interruptedWithoutProviderId) {
      job.status = localWorkerStillActive ? "running" : "queued";
      job.error = undefined;
      job.finishedAt = undefined;
      job.workerId = localWorkerStillActive ? WORKER_ID : undefined;
    } else if (localWorkerStillActive && (job.status === "running" || job.status === "queued")) {
      job.status = "running";
      job.workerId = WORKER_ID;
      job.error = undefined;
      job.finishedAt = undefined;
    }

    job.updatedAt = now();
    project.updatedAt = now();
    return "ok" as const;
  }, { coalesce: true });

  if (checkpointResult === "cancelled") throw new Error("SCENE_MEDIA_JOB_CANCELLED");
  if (checkpointResult !== "ok") throw new Error("SCENE_MEDIA_JOB_SUPERSEDED");
  if (!localWorkerStillActive) startSceneMediaQueue(userId, slug);
}

async function recoverInterruptedJobs(userId: string, slug: string) {
  const snapshot = await projectForUser(userId, slug);
  const jobsSnapshot = snapshot?.sceneMediaJobs || [];
  const recoverableFailedCandidates = jobsSnapshot.filter((job) => isRecoverableSceneMediaJob(job, jobsSnapshot));
  const needsRecovery = recoverableFailedCandidates.length > 0
    || jobsSnapshot.some((job) => job.status === "running" && job.workerId !== WORKER_ID);
  if (!needsRecovery) return;

  const eligibleFailedJobIds = new Set<string>();
  if (snapshot && recoverableFailedCandidates.length) {
    const scenes = await readProjectScenes(snapshot).catch(() => []);
    const sceneById = new Map(scenes.map((scene) => [scene.id, scene as Record<string, unknown>]));
    for (const candidate of recoverableFailedCandidates) {
      if (sceneHasSavedReadyMedia(sceneById.get(candidate.sceneId), candidate.kind, candidate.createdAt)) continue;
      if (candidate.provider === "higgsfield") {
        if (!await getHiggsfieldSessionToken(userId, candidate.id).catch(() => "")) continue;
      } else if (candidate.provider === "flow" || candidate.provider === "flow-image" || candidate.provider === "muse") {
        if (!await getProviderSessionToken(userId, candidate.id).catch(() => "")) continue;
      }
      eligibleFailedJobIds.add(candidate.id);
    }
  }

  const hasInterruptedRunningJobs = jobsSnapshot.some((job) => job.status === "running" && job.workerId !== WORKER_ID);
  if (!hasInterruptedRunningJobs && !eligibleFailedJobIds.size) return;

  await updateDataForUser(userId, (data) => {
    const project = data.projects.find((item) => item.slug === slug);
    if (!project) return;
    const allJobs = project.sceneMediaJobs || [];
    const resumedScenes: string[] = [];
    let resumedNonSeedance = false;
    let changed = false;
    for (const job of allJobs) {
      if (eligibleFailedJobIds.has(job.id) && isRecoverableSceneMediaJob(job, allJobs)) {
        if (!isRecoverableSeedancePendingJob(job) && !isRecoverableHiggsfieldPendingJob(job)) {
          resumedNonSeedance = true;
        }
        job.status = "queued";
        job.error = undefined;
        job.workerId = undefined;
        job.finishedAt = undefined;
        if ((job.provider === "flow" || job.provider === "flow-image") && job.maiVideoJobId) job.stage = "flow_poll";
        else if (job.provider === "maxh3" && job.maiVideoJobId) job.stage = "maxh3_poll";
        else if (job.provider === "novai" && job.maiVideoJobId) job.stage = "novai_poll";
        else if (job.provider === "seedvis" && job.maiVideoJobId) job.stage = "seedvis_poll";
        else if (job.provider === "higgsfield" && job.higgsfieldJobId) job.stage = "higgsfield_poll";
        else if ((job.provider === "seedance" || job.provider === "muse") && job.seedanceTaskId) job.stage = "seedance_poll";
        else job.stage = undefined;
        job.updatedAt = now();
        resumedScenes.push(job.sceneId);
        changed = true;
        continue;
      }
      if (job.status !== "running" || job.workerId === WORKER_ID) continue;
      if (canSafelyResumeUnsubmittedJob(job)) {
        job.status = "queued";
        job.workerId = undefined;
        job.error = undefined;
        job.finishedAt = undefined;
        job.stage = undefined;
        job.attempt = Math.max(0, job.attempt - 1);
        job.updatedAt = now();
        changed = true;
        continue;
      }
      const canResumeProviderPoll = job.kind === "video" && job.provider === "higgsfield" && Boolean(job.higgsfieldJobId) && job.stage !== "higgsfield_create"
        || job.kind === "video" && (job.provider === "seedance" || job.provider === "muse") && Boolean(job.seedanceTaskId) && job.stage !== "seedance_create"
        || Boolean(job.maiVideoJobId && (job.provider === "maivideo-image" || job.provider === "maivideo-video" || job.provider === "flow-image" || job.provider === "flow" || job.provider === "maxh3" || job.provider === "novai" || job.provider === "seedvis"));
      if (canResumeProviderPoll) {
        job.status = "queued";
        job.error = undefined;
        job.workerId = undefined;
        job.attempt = Math.max(0, (job.attempt || 0) - 1);
        if ((job.provider === "flow" || job.provider === "flow-image") && job.maiVideoJobId) job.stage = "flow_poll";
        if (job.provider === "maxh3" && job.maiVideoJobId) job.stage = "maxh3_poll";
        if (job.provider === "novai" && job.maiVideoJobId) job.stage = "novai_poll";
        if (job.provider === "seedvis" && job.maiVideoJobId) job.stage = "seedvis_poll";
        job.updatedAt = now();
        changed = true;
        continue;
      }
      job.status = "failed";
      job.error = INTERRUPTED_PROVIDER_JOB_ERROR;
      job.finishedAt = now();
      job.updatedAt = now();
      job.workerId = undefined;
      changed = true;
    }
    if (changed) project.updatedAt = now();
    if (resumedScenes.length) {
      data.activities.unshift(makeActivity({
        projectSlug: slug,
        kind: "chunk",
        title: resumedNonSeedance ? "Tự động poll lại job media bị timeout" : "Đã tiếp tục poll task Seedance còn đang tạo",
        detail: `${[...new Set(resumedScenes)].join(", ")} · dùng lại ID job hiện có, không gửi job tạo mới.`,
        status: "warning",
      }));
    }
  });
}

async function claimNextJobs(userId: string, slug: string, limit: number): Promise<{ claimed: Array<{ job: SceneMediaJob; project: StoryProject }>; hasMoreQueued: boolean }> {
  if (limit <= 0) return { claimed: [], hasMoreQueued: true };
  return updateDataForUser(userId, (data) => {
    const project = data.projects.find((item) => item.slug === slug);
    if (!project) return { claimed: [], hasMoreQueued: false };
    project.sceneMediaJobs ||= [];
    const maxConcurrency = configuredSceneMediaConcurrency();
    const runningCount = project.sceneMediaJobs.filter((job) => job.status === "running" && job.workerId === WORKER_ID).length;
    const slots = Number.isFinite(maxConcurrency)
      ? Math.max(0, Math.min(limit, maxConcurrency - runningCount))
      : limit;
    if (slots <= 0) {
      return {
        claimed: [],
        hasMoreQueued: project.sceneMediaJobs.some((job) => job.status === "queued"),
      };
    }
    const claimedJobs: SceneMediaJob[] = [];
    const currentTime = Date.now();
    for (const job of project.sceneMediaJobs) {
      if (job.status !== "queued") continue;
      const retryUntil = queueRuntime.pendingRetryUntil.get(job.id) || 0;
      if (retryUntil > currentTime) continue;
      queueRuntime.pendingRetryUntil.delete(job.id);
      job.submissionTracked = true;
      job.providerRequestStartedAt = undefined;
      job.status = "running";
      job.attempt += 1;
      job.startedAt = now();
      job.updatedAt = now();
      job.workerId = WORKER_ID;
      job.finishedAt = undefined;
      job.error = undefined;
      job.stage = job.maiVideoJobId && (job.provider === "flow" || job.provider === "flow-image")
        ? "flow_poll"
        : job.maiVideoJobId && job.provider === "maxh3"
          ? "maxh3_poll"
          : job.maiVideoJobId && job.provider === "novai"
            ? "novai_poll"
            : job.maiVideoJobId && job.provider === "seedvis"
              ? "seedvis_poll"
          : job.higgsfieldJobId
            ? "higgsfield_poll"
            : job.seedanceTaskId ? "seedance_poll" : undefined;
      claimedJobs.push(structuredClone(job));
      if (claimedJobs.length >= slots) break;
    }
    const hasMoreQueued = project.sceneMediaJobs.some((job) => job.status === "queued");
    if (!claimedJobs.length) return { claimed: [], hasMoreQueued };
    project.updatedAt = now();
    const projectSnapshot = structuredClone({ ...project, sceneMediaJobs: [] });
    return {
      claimed: claimedJobs.map((job) => ({ job, project: projectSnapshot })),
      hasMoreQueued,
    };
  });
}

function userFacingError(value: unknown) {
  const code = value instanceof Error ? value.message : String(value || "");
  if (code === "MAIVIDEO_IMAGE_API_KEY_REQUIRED") return "Hãy thêm API key tạo ảnh MaiVideo trong Cài đặt.";
  if (code === "MAIVIDEO_VIDEO_API_KEY_REQUIRED" || code === "MAIVIDEO_API_KEY_REQUIRED") return "Hãy thêm API key tạo video MaiVideo trong Cài đặt.";
  if (code === "MAXH3_API_KEY_REQUIRED") return "Hãy thêm API key MaxH3 trong Cài đặt hoặc biến môi trường MAXH3_API_KEY.";
  if (code === "NOVAI_GROK_PASS_API_KEY_REQUIRED") return "Hãy thêm API key Grok vô hạn (nov_...) trong Cài đặt.";
  if (code === "NOVAI_API_KEY_REQUIRED") return "Hãy thêm API key Nov AI trong Cài đặt hoặc biến môi trường NOVAI_API_KEY.";
  if (code === "SEEDVIS_API_KEY_REQUIRED") return "Hãy thêm API key Seedvis trong Cài đặt hoặc biến môi trường SEEDVIS_API_KEY.";
  if (code === "MAIVIDEO_CREDENTIALS_ENCRYPTION_KEY_REQUIRED") return "Máy chủ chưa cấu hình khóa mã hóa API key MaiVideo.";
  if (code === "SEEDANCE_ACCOUNT_REQUIRED") return "Chưa kết nối API key Seedance / MaiVideo. Hãy thêm tài khoản trong Cài đặt.";
  if (code === "SEEDANCE_ACCOUNT_NOT_FOUND") return "Tài khoản API đã chọn không còn tồn tại. Hãy chọn lại tài khoản.";
  if (code === "SEEDANCE_ENCRYPTION_KEY_REQUIRED") return "Máy chủ chưa cấu hình khóa mã hóa tài khoản API.";
  if (code === "HIGGSFIELD_SESSION_REQUIRED") return "Phiên đăng nhập MaiVideo đã hết hạn. Hãy đăng nhập lại trước khi tạo video Higgsfield.";
  if (code === "HIGGSFIELD_SESSION_ENCRYPTION_KEY_REQUIRED") return "Máy chủ chưa cấu hình khóa mã hóa để tiếp tục job Higgsfield sau khi khởi động lại.";
  if (code === "PROVIDER_SESSION_REQUIRED") return "Phiên đăng nhập MaiVideo đã hết hạn. Hãy đăng nhập lại trước khi tạo ảnh/video Muse.ai hoặc Flow.";
  if (code === "PROVIDER_SESSION_ENCRYPTION_KEY_REQUIRED") return "Máy chủ chưa cấu hình khóa mã hóa để tiếp tục job Muse.ai/Flow sau khi khởi động lại.";
  if (value instanceof SeedanceGenerationError && value.stage === "seedance_create" && (value.message.includes("Hết thời gian kết nối") || [502, 503, 504].includes(value.statusCode || 0))) {
    const idLabel = value.providerLabel === "Flow" || value.providerLabel === "MaxH3" || value.providerLabel === "Nov AI" || value.providerLabel === "Seedvis" || value.providerLabel === "Higgsfield" ? "job ID" : "task ID";
    return `${value.providerLabel} chưa xác nhận ${idLabel}; yêu cầu có thể đã được nhận. Hãy kiểm tra lịch sử ${value.providerLabel} trước khi gửi lại để tránh tạo trùng.`;
  }
  if (code === "AI_DRAMA_SCENE_DURATION_UNSUPPORTED") return "Model video này không hỗ trợ đúng thời lượng của cảnh Phim AI (5–15 giây tùy model). Hãy chọn model khác.";
  if (value instanceof SeedanceGenerationError) return value.message;
  if ((value instanceof Error && value.name === "TimeoutError") || /aborted due to timeout/i.test(code)) {
    return "Kết nối tới máy chủ tạo media quá thời gian chờ (timeout). Hãy kiểm tra lịch sử nhà cung cấp hoặc thử lại.";
  }
  return code || "Không tạo được media cho cảnh.";
}

type RunJobBatchContext = {
  initialProject?: StoryProject;
  initialScenesPromise?: Promise<Awaited<ReturnType<typeof readProjectScenes>>>;
};

async function runJob(userId: string, slug: string, job: SceneMediaJob, signal: AbortSignal, context?: RunJobBatchContext) {
  return withProviderSubmissionCheckpoint(async () => {
    signal.throwIfAborted();
    if (!await updateJob(userId, slug, job.id, (current) => {
      current.providerRequestStartedAt ||= now();
    })) throw new Error("SCENE_MEDIA_JOB_SUPERSEDED");
  }, () => runJobWithCheckpoint(userId, slug, job, signal, context));
}

async function runJobWithCheckpoint(userId: string, slug: string, job: SceneMediaJob, signal: AbortSignal, context?: RunJobBatchContext) {
  let checkpointedProviderId = savedProviderIdForJob(job);
  let checkpointedProviderKind: "maivideo" | "higgsfield" | "seedance" | "muse" | "flow" | "maxh3" | "novai" | "seedvis" =
    job.provider === "higgsfield" ? "higgsfield"
      : job.provider === "seedance" ? "seedance"
        : job.provider === "muse" ? "muse"
          : job.provider === "flow" || job.provider === "flow-image" ? "flow"
            : job.provider === "maxh3" ? "maxh3"
              : job.provider === "novai" ? "novai"
                : job.provider === "seedvis" ? "seedvis"
                  : "maivideo";
  try {
    if (signal.aborted) return;
    let project = context?.initialProject ?? await projectForUser(userId, slug);
    if (!project) throw new Error("Không tìm thấy project.");
    const scenes = context?.initialScenesPromise ? await context.initialScenesPromise : await readProjectScenes(project);
    const scene = scenes.find((item) => item.id === job.sceneId);
    if (!scene) throw new Error(`Không tìm thấy cảnh ${job.sceneId}.`);
    const chunk = chunkForScene(project, scene);
    if (!chunk?.outputPath) throw new Error(`Chunk của cảnh ${job.sceneId} chưa có output.`);
    const lockedVideoProvider: MediaGenerationSettings["videoProvider"] | undefined = job.kind === "video" && checkpointedProviderId
      ? job.provider === "higgsfield" ? "higgsfield"
        : job.provider === "maxh3" ? "maxh3"
          : job.provider === "novai" ? "novai"
            : job.provider === "seedvis" ? "seedvis"
          : job.provider === "flow" ? "flow"
            : job.provider === "muse" ? "muse"
              : job.provider === "seedance" ? "seedance"
                : job.provider === "maivideo-video" || job.provider === "maivideo" ? "maivideo"
                  : undefined
      : undefined;
    const settings = resolveMediaGenerationSettings({
      ...project.mediaGeneration,
      ...record(scene.mediaGeneration || scene.media_generation),
      ...job.mediaGeneration,
      ...(lockedVideoProvider ? { videoProvider: lockedVideoProvider } : {}),
      ...(isFlowStoryOnlyPreset(project.presetId) ? { flowReferenceMode: "ingredients" as const } : {}),
    }, { remake: isRemakeProject(project) });
    if (job.kind === "video") assertVideoJobTarget(job, settings);
    const higgsfieldAuthToken = job.kind === "video" && settings.videoProvider === "higgsfield"
      ? await getHiggsfieldSessionToken(userId, job.id)
      : "";
    const usesGateway = job.kind === "image"
      ? isMuseImageModel(settings.imageModel) || isFlowImageModel(settings.imageModel)
      : settings.videoProvider === "muse" || settings.videoProvider === "flow";
    const providerAuthToken = usesGateway ? await getProviderSessionToken(userId, job.id) : "";
    if (usesGateway && !providerAuthToken) throw new Error("PROVIDER_SESSION_REQUIRED");
    const locationIds = job.kind === "video"
      ? sceneReferenceLocationIds(scene, "video")
      : [sceneReferenceLocationId(scene, "image")].filter(Boolean);
    const needsLocation = job.kind === "image"
      || (!(settings.videoProvider === "flow" && settings.flowReferenceMode === "frames")
        && shouldUseVideoLocationReference(settings, project.presetId === "ai-drama"));
    for (const locationId of locationIds) {
      const existingLocation = project.locations?.find((item) => item.id === locationId);
      if (project.presetId === "ai-drama" && needsLocation && !existingLocation?.referenceImagePath) {
        if (signal.aborted) return;
        await ensureLocationReference(userId, slug, locationId, providerAuthToken);
        if (signal.aborted) return;
        project = (await projectForUser(userId, slug)) || project;
      }
    }
    const needsProp = job.kind === "image"
      ? settings.imageUsePropReferences
      : (!(settings.videoProvider === "flow" && settings.flowReferenceMode === "frames") && settings.videoUsePropReferences);
    const propIds = sceneReferencePropIds(scene, job.kind === "video" ? "video" : "image");
    for (const propId of propIds) {
      const existingProp = project.props?.find((item) => item.id === propId);
      if (project.presetId === "ai-drama" && needsProp && existingProp && !existingProp.referenceImagePath && (existingProp.imagePrompt?.trim() || existingProp.description.trim())) {
        if (signal.aborted) return;
        await ensurePropReference(userId, slug, propId, providerAuthToken).catch(() => undefined);
        if (signal.aborted) return;
        project = (await projectForUser(userId, slug)) || project;
      }
    }

    if (job.kind === "video" && settings.videoProvider === "higgsfield" && !higgsfieldAuthToken) throw new Error("HIGGSFIELD_SESSION_REQUIRED");
    const continuityReference = previousSceneContinuityReference(scenes, scene);
    let media: SceneMediaAsset;
    if (job.kind === "image") {
      const isFlowImage = isFlowImageModel(settings.imageModel);
      const isMaiVideoPublicImage = !isMuseImageModel(settings.imageModel) && !isFlowImage;
      media = await generateMaiVideoImageForScene({
        projectSlug: slug,
        chunkId: chunk.id,
        scene,
        characters: project.characters || [],
        locations: project.locations || [],
        props: project.props || [],
        sceneIndex: scene.sceneIndex,
        aspectRatio: project.aspectRatio,
        mediaGeneration: settings,
        providerAuthToken,
        signal,
        presetId: project.presetId,
        contentGenre: project.contentGenre,
        secondaryGenres: project.secondaryGenres,
        storySetting: project.storySetting,
        settingNotes: project.settingNotes,
        visualStyle: project.visualStyle,
        imageStyle: project.imageStyle,
        continuityReference,
        userId,
        maiVideoJobId: job.maiVideoJobId,
        onMaiVideoJobCreated: async (jobId) => {
          const cancelCreatedRemoteImage = () => (
            isMaiVideoPublicImage
              ? cancelMaiVideoJob({ kind: "image", jobId, userId })
              : isFlowImage
                ? cancelFlowJob({ jobId, userId })
                : Promise.resolve(undefined)
          ).catch(() => undefined);
          if (signal.aborted) {
            await cancelCreatedRemoteImage();
            throw new Error("SCENE_MEDIA_JOB_CANCELLED");
          }
          try {
            const targetProvider = isFlowImage ? "flow" : "maivideo";
            await checkpointProviderJobId(userId, slug, job.id, jobId, targetProvider);
            checkpointedProviderId = jobId;
            checkpointedProviderKind = targetProvider;
          } catch (cause) {
            if (cause instanceof Error && cause.message === "SCENE_MEDIA_JOB_CANCELLED") {
              await cancelCreatedRemoteImage();
            }
            throw cause;
          }
        },
      });
    } else {
      const isMaiVideoPublicVideo = settings.videoProvider === "maivideo" || !settings.videoProvider;
      media = await generateMaiVideoVideoForScene({
        projectSlug: slug,
        chunkId: chunk.id,
        scene,
        projectScenes: scenes,
        characters: project.characters || [],
        locations: project.locations || [],
        props: project.props || [],
        sceneIndex: scene.sceneIndex,
        aspectRatio: project.aspectRatio,
        mediaGeneration: settings,
        providerAuthToken,
        presetId: project.presetId,
        contentGenre: project.contentGenre,
        secondaryGenres: project.secondaryGenres,
        storySetting: project.storySetting,
        settingNotes: project.settingNotes,
        visualStyle: project.visualStyle,
        imageStyle: project.imageStyle,
        continuityReference,
        videoSpokenLanguage: project.language,
        projectVoiceId: project.voiceId,
        projectVoiceName: project.voiceName,
        projectVoiceLanguage: project.voiceLanguage,
        outputVersionTag: job.id,
        maiVideoJobId: job.maiVideoJobId,
        onMaiVideoJobCreated: async (jobId) => {
          const isSeedvisVideo = settings.videoProvider === "seedvis";
          const isNovAiVideo = settings.videoProvider === "novai";
          if (signal.aborted) {
            if (isMaiVideoPublicVideo) await cancelMaiVideoJob({ kind: "video", jobId, userId }).catch(() => undefined);
            if (isSeedvisVideo) await cancelSeedvisJob({ jobId, userId }).catch(() => undefined);
            if (isNovAiVideo) await cancelNovAiJob({ jobId, userId }).catch(() => undefined);
            throw new Error("SCENE_MEDIA_JOB_CANCELLED");
          }
          try {
            const targetProvider = settings.videoProvider === "flow" ? "flow" : settings.videoProvider === "maxh3" ? "maxh3" : settings.videoProvider === "novai" ? "novai" : isSeedvisVideo ? "seedvis" : "maivideo";
            await checkpointProviderJobId(userId, slug, job.id, jobId, targetProvider);
            checkpointedProviderId = jobId;
            checkpointedProviderKind = targetProvider;
          } catch (cause) {
            if (cause instanceof Error && cause.message === "SCENE_MEDIA_JOB_CANCELLED") {
              if (isMaiVideoPublicVideo) await cancelMaiVideoJob({ kind: "video", jobId, userId }).catch(() => undefined);
              if (isSeedvisVideo) await cancelSeedvisJob({ jobId, userId }).catch(() => undefined);
              if (isNovAiVideo) await cancelNovAiJob({ jobId, userId }).catch(() => undefined);
            }
            throw cause;
          }
        },
        higgsfieldAuthToken,
        higgsfieldJobId: job.higgsfieldJobId,
        onHiggsfieldCreateStarted: async () => {
          if (!await updateJob(userId, slug, job.id, (current) => { current.stage = "higgsfield_create"; })) throw new Error("SCENE_MEDIA_JOB_SUPERSEDED");
        },
        onHiggsfieldJobCreated: async (providerJobId) => {
          await checkpointProviderJobId(userId, slug, job.id, providerJobId, "higgsfield");
          checkpointedProviderId = providerJobId;
          checkpointedProviderKind = "higgsfield";
        },
        onPromptComposed: async (prompt) => {
          if (!await updateJob(userId, slug, job.id, (current) => { current.submittedPrompt = prompt; })) throw new Error("SCENE_MEDIA_JOB_SUPERSEDED");
        },
        seedanceTaskId: job.seedanceTaskId,
        seedanceTaskCreatedAt: job.seedanceTaskCreatedAt || job.startedAt || job.createdAt,
        signal,
        userId,
        onSeedanceCreateStarted: async () => {
          if (!await updateJob(userId, slug, job.id, (current) => {
            current.stage = settings.videoProvider === "flow"
              ? "flow_create"
              : settings.videoProvider === "maxh3"
                ? "maxh3_create"
                : settings.videoProvider === "novai"
                  ? "novai_create"
                  : settings.videoProvider === "seedvis"
                    ? "seedvis_create"
                    : "seedance_create";
          })) throw new Error("SCENE_MEDIA_JOB_SUPERSEDED");
        },
        onSeedanceTaskCreated: async (taskId, createdAt) => {
          const isFlowVideo = settings.videoProvider === "flow";
          if (signal.aborted) {
            if (isFlowVideo) await cancelFlowJob({ jobId: taskId, userId }).catch(() => undefined);
            throw new Error("SCENE_MEDIA_JOB_CANCELLED");
          }
          try {
            const targetProvider = settings.videoProvider === "muse" ? "muse" : isFlowVideo ? "flow" : "seedance";
            await checkpointProviderJobId(userId, slug, job.id, taskId, targetProvider, createdAt);
            checkpointedProviderId = taskId;
            checkpointedProviderKind = targetProvider;
          } catch (cause) {
            if (cause instanceof Error && cause.message === "SCENE_MEDIA_JOB_CANCELLED" && isFlowVideo) {
              await cancelFlowJob({ jobId: taskId, userId }).catch(() => undefined);
            }
            throw cause;
          }
        },
      });
    }
    if (signal.aborted) return;
    const saved = await saveGeneratedSceneMedia({ projectSlug: slug, sceneId: job.sceneId, media, mediaGeneration: settings, userId, jobId: job.id, jobCreatedAt: job.createdAt });
    if (signal.aborted) return;
    if (settings.videoProvider === "higgsfield") await deleteHiggsfieldSessionToken(userId, job.id).catch(() => undefined);
    if (usesGateway) await deleteProviderSessionToken(userId, job.id).catch(() => undefined);
    const completed = await updateJob(userId, slug, job.id, (current) => {
      current.status = "completed";
      current.finishedAt = now();
      current.error = undefined;
      current.workerId = undefined;
      current.stage = undefined;
    }, () => saved.superseded ? undefined : makeActivity({
      projectSlug: slug,
      kind: "chunk",
      title: `${job.sceneId} đã tạo ${job.kind === "image" ? "ảnh" : "video"} AI`,
      detail: `${job.chunkId} · ${media.model || media.provider}${media.quality ? ` · ${media.quality}` : ""}`,
      status: "success",
    }));
    if (!completed || saved.superseded) return;
  } catch (cause) {
    if (signal.aborted || (cause instanceof Error && (cause.message === "SCENE_MEDIA_JOB_SUPERSEDED" || cause.message === "SCENE_MEDIA_JOB_CANCELLED"))) return;
    if (!(cause instanceof MediaProviderJobPendingError) && !(cause instanceof SeedanceGenerationError)) {
      console.error("[scene-media-queue] unexpected job error:", job.id, job.sceneId, job.provider, cause instanceof Error ? cause.stack || cause.message : cause);
    }
    const message = userFacingError(cause);
    const pendingProviderId = cause instanceof MediaProviderJobPendingError
      ? cause.providerJobId
      : cause instanceof SeedanceGenerationError && (cause.stage === "seedance_poll" || cause.stage === "seedance_download" || cause.stage === "flow_poll" || cause.stage === "flow_download" || cause.stage === "maxh3_poll" || cause.stage === "maxh3_download" || cause.stage === "novai_poll" || cause.stage === "novai_download" || cause.stage === "seedvis_poll" || cause.stage === "seedvis_download") && cause.retryStrategy === "same_task"
        ? cause.taskId
        : undefined;
    const resumableProviderId = pendingProviderId
      || (checkpointedProviderId && isTransientRecoverableCause(cause) ? checkpointedProviderId : undefined);
    const isStillProcessingPending = cause instanceof MediaProviderJobPendingError && !isDownloadPendingError(cause);
    const maxAutoPollAttempts = configuredMaxAutoPollAttempts(job, isStillProcessingPending);
    const currentAttempt = Math.max(1, job.attempt || 1);
    const canAutoResume = Boolean(resumableProviderId) && currentAttempt < maxAutoPollAttempts;
    if (resumableProviderId && canAutoResume) {
      const providerDisplay = checkpointedProviderKind === "higgsfield" ? "Higgsfield"
        : checkpointedProviderKind === "seedance" ? "Seedance"
          : checkpointedProviderKind === "muse" ? "Muse.ai"
            : checkpointedProviderKind === "flow" ? "Flow"
              : checkpointedProviderKind === "maxh3" ? "MaxH3"
                : checkpointedProviderKind === "novai" ? "Nov AI"
                  : checkpointedProviderKind === "seedvis" ? "Seedvis"
                    : "MaiVideo";
      const resumeMessage = pendingProviderId
        ? message
        : `${providerDisplay}: tạm gián đoạn khi theo dõi/tải kết quả; giữ nguyên job ${resumableProviderId} để tự poll lại.`;
      const updated = await updateJob(userId, slug, job.id, (current) => {
        current.status = "queued";
        current.finishedAt = undefined;
        current.autoPollExhausted = undefined;
        current.error = `${resumeMessage} (lần ${currentAttempt}/${maxAutoPollAttempts})`;
        current.workerId = undefined;
        if (cause instanceof MediaProviderJobPendingError && (cause.provider === "maivideo" || cause.provider === "muse-image" || cause.provider === "flow-image" || cause.provider === "flow-video" || cause.provider === "maxh3" || cause.provider === "novai" || cause.provider === "seedvis")) {
          current.maiVideoJobId = resumableProviderId;
          if (cause.provider === "flow-image" || cause.provider === "flow-video") current.stage = "flow_poll";
          if (cause.provider === "maxh3") current.stage = "maxh3_poll";
          if (cause.provider === "novai") current.stage = "novai_poll";
          if (cause.provider === "seedvis") current.stage = "seedvis_poll";
        } else if (cause instanceof SeedanceGenerationError && (job.provider === "flow" || job.provider === "flow-image")) {
          current.maiVideoJobId = resumableProviderId;
          current.stage = "flow_poll";
        } else if (cause instanceof SeedanceGenerationError && job.provider === "maxh3") {
          current.maiVideoJobId = resumableProviderId;
          current.stage = "maxh3_poll";
        } else if (cause instanceof SeedanceGenerationError && job.provider === "novai") {
          current.maiVideoJobId = resumableProviderId;
          current.stage = "novai_poll";
        } else if (cause instanceof SeedanceGenerationError && job.provider === "seedvis") {
          current.maiVideoJobId = resumableProviderId;
          current.stage = "seedvis_poll";
        } else if (cause instanceof MediaProviderJobPendingError && cause.provider === "higgsfield") {
          current.higgsfieldJobId = resumableProviderId;
          current.stage = "higgsfield_poll";
        } else if (cause instanceof SeedanceGenerationError && (job.provider === "seedance" || job.provider === "muse") || cause instanceof MediaProviderJobPendingError && (cause.provider === "seedance" || cause.provider === "muse")) {
          current.seedanceTaskId = cause instanceof SeedanceGenerationError ? cause.taskId || current.seedanceTaskId : resumableProviderId;
          current.seedanceTaskCreatedAt ||= current.startedAt || current.createdAt;
          current.stage = "seedance_poll";
        } else if (checkpointedProviderKind === "higgsfield") {
          current.higgsfieldJobId ||= resumableProviderId;
          current.stage = "higgsfield_poll";
        } else if (checkpointedProviderKind === "seedance" || checkpointedProviderKind === "muse") {
          current.seedanceTaskId ||= resumableProviderId;
          current.seedanceTaskCreatedAt ||= current.startedAt || current.createdAt;
          current.stage = "seedance_poll";
        } else {
          current.maiVideoJobId ||= resumableProviderId;
          if (checkpointedProviderKind === "flow") current.stage = "flow_poll";
          else if (checkpointedProviderKind === "maxh3") current.stage = "maxh3_poll";
          else if (checkpointedProviderKind === "novai") current.stage = "novai_poll";
          else if (checkpointedProviderKind === "seedvis") current.stage = "seedvis_poll";
        }
      }, () => makeActivity({ projectSlug: slug, kind: "chunk", title: `${job.sceneId} vẫn đang chờ kết quả ${job.kind === "image" ? "ảnh" : "video"}`, detail: `Giữ nguyên ID job ${resumableProviderId} và sẽ tiếp tục poll (lần ${currentAttempt}/${maxAutoPollAttempts}); không gửi lại yêu cầu tạo.`, status: "warning" })).catch(() => undefined);
      if (!updated) return;
      schedulePendingJobRetry(userId, slug, job.id, currentAttempt);
      return;
    }
    clearPendingJobRetry(job.id);
    const kindLabel = job.kind === "image" ? "ảnh" : "video";
    const exhaustedAutoPoll = Boolean(resumableProviderId);
    const conciseCause = message.replace(/;\s*sẽ (?:tự tải lại từ|tiếp tục theo dõi) job\b[^.]*\.?/i, "").trim() || message;
    const finalFailureMessage = exhaustedAutoPoll
      ? `Không tạo/tải được ${kindLabel} sau ${currentAttempt} lần tự kiểm tra job ${resumableProviderId} (${conciseCause}). Bấm Tạo ${kindLabel} để tạo lại.`
      : message;
    const updated = await updateJob(userId, slug, job.id, (current) => {
      current.status = "failed";
      current.finishedAt = now();
      current.error = finalFailureMessage;
      current.workerId = undefined;
      if (exhaustedAutoPoll) {
        current.autoPollExhausted = true;
        if (checkpointedProviderKind === "higgsfield") {
          current.higgsfieldJobId ||= resumableProviderId;
          current.stage = "higgsfield_poll";
        } else if (checkpointedProviderKind === "seedance" || checkpointedProviderKind === "muse") {
          current.seedanceTaskId ||= resumableProviderId;
          current.seedanceTaskCreatedAt ||= current.startedAt || current.createdAt;
          current.stage = "seedance_poll";
        } else {
          current.maiVideoJobId ||= resumableProviderId;
          if (checkpointedProviderKind === "flow") current.stage = "flow_poll";
          else if (checkpointedProviderKind === "maxh3") current.stage = "maxh3_poll";
          else if (checkpointedProviderKind === "novai") current.stage = "novai_poll";
          else if (checkpointedProviderKind === "seedvis") current.stage = "seedvis_poll";
        }
      }
      if (cause instanceof SeedanceGenerationError) {
        const flowProvider = job.provider === "flow" || job.provider === "flow-image";
        const maxH3Provider = job.provider === "maxh3";
        const novAiProvider = job.provider === "novai";
        const seedvisProvider = job.provider === "seedvis";
        const maiVideoProvider = job.provider === "maivideo-video" || job.provider === "maivideo-image" || !job.provider;
        current.stage = flowProvider && cause.stage.startsWith("seedance_")
          ? cause.stage.replace("seedance_", "flow_") as SceneMediaJob["stage"]
          : maxH3Provider && cause.stage.startsWith("seedance_")
            ? cause.stage.replace("seedance_", "maxh3_") as SceneMediaJob["stage"]
            : novAiProvider && cause.stage.startsWith("seedance_")
              ? cause.stage.replace("seedance_", "novai_") as SceneMediaJob["stage"]
              : seedvisProvider && cause.stage.startsWith("seedance_")
                ? cause.stage.replace("seedance_", "seedvis_") as SceneMediaJob["stage"]
                : cause.stage;
        if (flowProvider || maxH3Provider || novAiProvider || seedvisProvider || maiVideoProvider) current.maiVideoJobId = cause.taskId || current.maiVideoJobId;
        else current.seedanceTaskId = cause.taskId || current.seedanceTaskId;
        if (current.seedanceTaskId) current.seedanceTaskCreatedAt ||= current.startedAt || current.createdAt;
      }
    }, () => makeActivity({ projectSlug: slug, kind: "chunk", title: `${job.sceneId} tạo ${kindLabel} thất bại`, detail: finalFailureMessage, status: "error" })).catch(() => undefined);
    if (!updated) return;
    if (job.provider === "higgsfield") await deleteHiggsfieldSessionToken(userId, job.id).catch(() => undefined);
    if (job.provider === "flow" || job.provider === "flow-image" || job.provider === "muse" || (job.kind === "image" && isMuseImageModel(job.mediaGeneration?.imageModel))) {
      await deleteProviderSessionToken(userId, job.id).catch(() => undefined);
    }
  }
}

function queueKey(userId: string, slug: string) {
  return `${userId}:${slug}`;
}

function activeJobCount(userId: string) {
  let count = 0;
  for (const active of queueRuntime.activeJobs.values()) if (active.userId === userId) count += 1;
  return count;
}

function requestUserQueuePump(userId: string) {
  if (queueRuntime.pumpingUsers.has(userId)) {
    queueRuntime.pumpAgain.add(userId);
    return;
  }
  void pumpUserQueue(userId).catch(() => undefined);
}

async function pumpUserQueue(userId: string) {
  if (queueRuntime.pumpingUsers.has(userId)) {
    queueRuntime.pumpAgain.add(userId);
    return;
  }
  queueRuntime.pumpingUsers.add(userId);
  try {
    while (activeJobCount(userId) < configuredSceneMediaConcurrency()) {
      const candidates = Array.from(queueRuntime.queues.entries())
        .filter(([, entry]) => entry.userId === userId && entry.ready)
        .sort((left, right) => left[1].lastClaimedAt - right[1].lastClaimedAt);
      if (!candidates.length) break;

      let claimedNext = false;
      for (const [key, entry] of candidates) {
        const maxConcurrency = configuredSceneMediaConcurrency();
        const availableSlots = Number.isFinite(maxConcurrency)
          ? maxConcurrency - activeJobCount(userId)
          : Number.POSITIVE_INFINITY;
        if (availableSlots <= 0) break;
        const revision = entry.revision;
        const { claimed: claimedBatch, hasMoreQueued } = await claimNextJobs(entry.userId, entry.slug, availableSlots);
        if (!claimedBatch.length) {
          if (!hasMoreQueued && queueRuntime.queues.get(key) === entry && entry.revision === revision) {
            queueRuntime.queues.delete(key);
          }
          continue;
        }

        entry.lastClaimedAt = Date.now();
        const batchScenesPromise = readProjectScenes(claimedBatch[0].project);
        batchScenesPromise.catch(() => undefined);
        for (const claimed of claimedBatch) {
          const controller = new AbortController();
          const task = runJob(entry.userId, entry.slug, claimed.job, controller.signal, {
            initialProject: claimed.project,
            initialScenesPromise: batchScenesPromise,
          });
          queueRuntime.activeJobs.set(claimed.job.id, { userId, promise: task, controller });
          void task.finally(() => {
            queueRuntime.activeJobs.delete(claimed.job.id);
            requestUserQueuePump(userId);
          }).catch(() => undefined);
        }
        claimedNext = true;
        break;
      }
      if (!claimedNext) break;
    }
  } finally {
    queueRuntime.pumpingUsers.delete(userId);
    if (queueRuntime.pumpAgain.delete(userId)) requestUserQueuePump(userId);
  }
}

export async function cancelSceneMediaJobs(
  userId: string,
  slug: string,
  options: { sceneIds?: string[]; jobIds?: string[]; kind?: "image" | "video" } = {},
) {
  const sceneIdSet = options.sceneIds?.length ? new Set(options.sceneIds.map((id) => id.trim()).filter(Boolean)) : null;
  const jobIdSet = options.jobIds?.length ? new Set(options.jobIds.map((id) => id.trim()).filter(Boolean)) : null;
  const { cancelled: cancelledJobs, projectMediaGeneration } = await updateDataForUser(userId, (data) => {
    const project = data.projects.find((item) => item.slug === slug);
    if (!project) throw new Error("PROJECT_NOT_FOUND");
    const cancelled: SceneMediaJob[] = [];
    const timestamp = now();
    for (const job of project.sceneMediaJobs || []) {
      if (job.status !== "queued" && job.status !== "running") continue;
      if (options.kind && job.kind !== options.kind) continue;
      if (sceneIdSet && !sceneIdSet.has(job.sceneId)) continue;
      if (jobIdSet && !jobIdSet.has(job.id)) continue;
      job.status = "cancelled";
      job.finishedAt = timestamp;
      job.updatedAt = timestamp;
      job.workerId = undefined;
      job.stage = undefined;
      job.error = undefined;
      cancelled.push(structuredClone(job));
    }
    if (cancelled.length) {
      const active = (project.sceneMediaJobs || []).filter((job) => job.status === "queued" || job.status === "running");
      const finished = (project.sceneMediaJobs || []).filter((job) => job.status === "completed" || job.status === "failed" || job.status === "cancelled").slice(-120);
      project.sceneMediaJobs = [...finished, ...active].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      project.updatedAt = timestamp;
      const allVideos = cancelled.every((job) => job.kind === "video");
      const allImages = cancelled.every((job) => job.kind === "image");
      const cancelledSceneIds = [...new Set(cancelled.map((job) => job.sceneId))];
      data.activities.unshift(makeActivity({
        projectSlug: slug,
        kind: "chunk",
        title: allVideos ? "Đã huỷ tạo video" : allImages ? "Đã huỷ tạo ảnh" : "Đã huỷ tạo media",
        detail: `${cancelled.length} job (${cancelledSceneIds.slice(0, 8).join(", ")}${cancelledSceneIds.length > 8 ? ` và ${cancelledSceneIds.length - 8} cảnh khác` : ""})`,
        status: "warning",
      }));
    }
    return { cancelled, projectMediaGeneration: project.mediaGeneration };
  });

  for (const job of cancelledJobs) {
    clearPendingJobRetry(job.id);
    queueRuntime.activeJobs.get(job.id)?.controller?.abort(new Error("SCENE_MEDIA_JOB_CANCELLED"));
  }
  for (const job of cancelledJobs) {
    if (job.provider === "higgsfield") await deleteHiggsfieldSessionToken(userId, job.id).catch(() => undefined);
    if (job.provider === "muse" || job.provider === "flow" || job.provider === "flow-image" || job.kind === "image") {
      await deleteProviderSessionToken(userId, job.id).catch(() => undefined);
    }
  }

  const remoteTargets = new Map<string, { targetProvider: "maivideo" | "flow" | "novai"; kind: "image" | "video"; jobId: string }>();
  for (const job of cancelledJobs) {
    const remoteJobId = job.maiVideoJobId?.trim();
    if (!remoteJobId) continue;
    if (isMaiVideoPublicApiJob(job, projectMediaGeneration)) {
      const key = `maivideo:${job.kind}:${remoteJobId}`;
      if (!remoteTargets.has(key)) remoteTargets.set(key, { targetProvider: "maivideo", kind: job.kind, jobId: remoteJobId });
    } else if (isFlowPublicApiJob(job, projectMediaGeneration)) {
      const key = `flow:${remoteJobId}`;
      if (!remoteTargets.has(key)) remoteTargets.set(key, { targetProvider: "flow", kind: job.kind, jobId: remoteJobId });
    } else if (job.kind === "video" && job.provider === "novai") {
      const key = `novai:${remoteJobId}`;
      if (!remoteTargets.has(key)) remoteTargets.set(key, { targetProvider: "novai", kind: "video", jobId: remoteJobId });
    }
  }

  let remoteCancelledCount = 0;
  let remoteFailedCount = 0;
  // Nov AI only cancels jobs still queued; a job already sent for processing answers 409 and keeps running.
  let remoteAlreadyRunningCount = 0;
  const targets = Array.from(remoteTargets.values());
  const cancelChunkSize = 10;
  for (let index = 0; index < targets.length; index += cancelChunkSize) {
    const chunk = targets.slice(index, index + cancelChunkSize);
    const results = await Promise.all(chunk.map((target) => (
      target.targetProvider === "flow"
        ? cancelFlowJob({ jobId: target.jobId, userId })
        : target.targetProvider === "novai"
          ? cancelNovAiJob({ jobId: target.jobId, userId })
          : cancelMaiVideoJob({ kind: target.kind, jobId: target.jobId, userId })
    )));
    results.forEach((res, position) => {
      if (res.cancelled) remoteCancelledCount += 1;
      else if (chunk[position].targetProvider === "novai" && res.statusCode === 409) remoteAlreadyRunningCount += 1;
      else if (!res.skipped) remoteFailedCount += 1;
    });
  }

  return {
    cancelledJobs,
    cancelledSceneIds: [...new Set(cancelledJobs.map((job) => job.sceneId))],
    remoteCancelledCount,
    remoteFailedCount,
    remoteAlreadyRunningCount,
  };
}

export function startSceneMediaQueue(userId: string, slug: string) {
  const key = queueKey(userId, slug);
  let entry = queueRuntime.queues.get(key);
  if (!entry) {
    entry = { userId, slug, ready: false, lastClaimedAt: 0, revision: 0 };
    queueRuntime.queues.set(key, entry);
    void recoverInterruptedJobs(userId, slug).catch(() => undefined).finally(() => {
      const current = queueRuntime.queues.get(key);
      if (current && current === entry) current.ready = true;
      requestUserQueuePump(userId);
    });
    entry.revision += 1;
    return;
  }
  entry.revision += 1;
  if (entry.ready) {
    void recoverInterruptedJobs(userId, slug).catch(() => undefined).finally(() => requestUserQueuePump(userId));
  }
}

export function createSceneMediaJob(input: {
  sceneId: string;
  chunkId: string;
  sceneIndex: number;
  kind: "image" | "video";
  settings: Partial<import("./project-types").MediaGenerationSettings>;
}): SceneMediaJob {
  return {
    id: `mjob-${randomUUID()}`,
    sceneId: input.sceneId,
    chunkId: input.chunkId,
    sceneIndex: input.sceneIndex,
    kind: input.kind,
    status: "queued" as SceneMediaJobStatus,
    attempt: 0,
    maxAttempts: 3,
    createdAt: now(),
    updatedAt: now(),
    provider: input.kind === "image"
      ? isFlowImageModel(input.settings.imageModel) ? "flow-image" : "maivideo-image"
      : input.settings.videoProvider === "higgsfield" || input.settings.videoProvider === "seedance" || input.settings.videoProvider === "muse" || input.settings.videoProvider === "flow" || input.settings.videoProvider === "maxh3" || input.settings.videoProvider === "novai" || input.settings.videoProvider === "seedvis"
        ? input.settings.videoProvider
        : "maivideo-video",
    mediaGeneration: input.settings,
  };
}
