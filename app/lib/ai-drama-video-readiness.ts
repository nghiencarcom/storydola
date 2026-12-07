import type { ProjectChunk, SceneMediaJob, StoryProject } from "./project-types";

export type AiDramaReadinessScene = Record<string, unknown> & {
  id?: string;
  scene_id?: string;
  chunkId?: string;
  sceneIndex?: number;
  media?: unknown;
  mediaJob?: unknown;
  mediaFileReady?: boolean;
};

export type AiDramaEpisodeReadiness = {
  ready: boolean;
  expectedCount: number;
  sceneCount: number;
  readyVideoCount: number;
  activeJobCount: number;
  issues: string[];
};

export type BatchRenderSelection = {
  readyChunks: ProjectChunk[];
  skippedIncompleteChunks: Array<{
    chunk: ProjectChunk;
    episodeNumber: number;
    readiness: AiDramaEpisodeReadiness;
  }>;
};

type SupersededJobInput = Pick<SceneMediaJob, "id" | "sceneId" | "kind" | "status" | "createdAt">;

const NON_VIDEO_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "svg"]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function textValue(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function resolveSceneId(scene: AiDramaReadinessScene) {
  return String(scene.id || scene.scene_id || `S${String((Number(scene.sceneIndex) || 0) + 1).padStart(3, "0")}`);
}

export function isAiDramaSceneMediaJobSuperseded(
  job: SupersededJobInput,
  mediaValue: unknown,
  jobs: SupersededJobInput[],
): boolean {
  if (job.kind !== "video" || (job.status !== "queued" && job.status !== "running")) return false;
  const media = asRecord(mediaValue);
  if (media.kind !== "video" || media.status !== "ready" || media.stale === true || typeof media.localPath !== "string" || !media.localPath.trim()) {
    return false;
  }

  const createdAt = Date.parse(job.createdAt);
  const newerCompletedJob = jobs.some((candidate) => candidate.id !== job.id
    && candidate.sceneId === job.sceneId
    && candidate.kind === "video"
    && candidate.status === "completed"
    && Date.parse(candidate.createdAt) > createdAt);
  if (newerCompletedJob || media.generatedFromJobId === job.id) return true;
  const generatedAt = Date.parse(String(media.generatedAt || ""));
  return Number.isFinite(createdAt) && Number.isFinite(generatedAt) && generatedAt > createdAt;
}

export function getActiveAiDramaVideoJobReason(
  sceneId: string,
  scene: AiDramaReadinessScene,
  project: Pick<StoryProject, "sceneMediaJobs" | "videoQueue">,
): string | null {
  const sceneMediaJobs = project.sceneMediaJobs || [];
  const previewJob = asRecord(scene.mediaJob);
  if (previewJob.kind === "video" && (previewJob.status === "queued" || previewJob.status === "running")) {
    const normalizedPreviewJob: SupersededJobInput = {
      id: typeof previewJob.id === "string" ? previewJob.id : "",
      sceneId: typeof previewJob.sceneId === "string" && previewJob.sceneId ? previewJob.sceneId : sceneId,
      kind: "video",
      status: previewJob.status,
      createdAt: typeof previewJob.createdAt === "string" ? previewJob.createdAt : "",
    };
    if (!isAiDramaSceneMediaJobSuperseded(normalizedPreviewJob, scene.media, sceneMediaJobs)) {
      return "video đang tạo chưa hoàn thành.";
    }
  }

  if (sceneMediaJobs.some((job) => job.sceneId === sceneId
    && job.kind === "video"
    && (job.status === "queued" || job.status === "running")
    && !isAiDramaSceneMediaJobSuperseded(job, scene.media, sceneMediaJobs))) {
    return "video đang tạo chưa hoàn thành.";
  }

  const queueJobs = project.videoQueue?.jobs || [];
  if (queueJobs.some((job) => job.sceneId === sceneId
    && (job.status === "queued" || job.status === "running" || job.status === "paused"))) {
    return "video trong hàng đợi chưa hoàn thành.";
  }

  return null;
}

export function isAiDramaFallbackOrStockMedia(scene: Record<string, unknown>, media: Record<string, unknown>): boolean {
  if (scene.mediaFallback === true || scene.media_fallback === true) return true;
  const provider = String(media.provider || "").trim().toLowerCase();
  return provider.startsWith("pexels") || provider.startsWith("stock");
}

export function hasNonVideoFileExtension(localPath: string): boolean {
  const match = localPath.trim().match(/\.([a-z0-9]+)(?:$|[?#])/i);
  return Boolean(match && NON_VIDEO_EXTENSIONS.has(match[1].toLowerCase()));
}

export function getAiDramaSceneVideoIssue(
  scene: AiDramaReadinessScene,
  project: Pick<StoryProject, "sceneMediaJobs" | "videoQueue">,
): string | null {
  const id = resolveSceneId(scene);
  const activeReason = getActiveAiDramaVideoJobReason(id, scene, project);
  if (activeReason) return `${id}: ${activeReason}`;

  const videoPrompt = textValue(scene, "video_prompt", "videoPrompt");
  if (!videoPrompt) return `${id}: chưa có prompt video để đối chiếu với media.`;

  const media = asRecord(scene.media);
  if (media.kind !== "video") {
    return `${id}: media hiện tại là ${String(media.kind || "chưa có")}, cần video.`;
  }
  if (media.status !== "ready") {
    return `${id}: video chưa sẵn sàng${media.error ? ` (${String(media.error).slice(0, 100)})` : ""}.`;
  }
  if (isAiDramaFallbackOrStockMedia(scene, media)) {
    return `${id}: đang dùng video dự phòng/stock, cần video Phim AI hoàn chỉnh.`;
  }
  const mediaPath = typeof media.localPath === "string" ? media.localPath.trim() : "";
  if (!mediaPath || hasNonVideoFileExtension(mediaPath)) {
    return `${id}: không tìm thấy file video hợp lệ trong thư mục project.`;
  }
  if (scene.mediaFileReady === false) {
    return `${id}: không tìm thấy file video hợp lệ trong thư mục project.`;
  }
  return null;
}

export function evaluateAiDramaEpisodeReadiness(
  project: Pick<StoryProject, "presetId" | "sceneMediaJobs" | "videoQueue">,
  chunk: ProjectChunk,
  episodeScenes: AiDramaReadinessScene[],
): AiDramaEpisodeReadiness {
  const expectedCount = Math.max(0, chunk.sceneEnd - chunk.sceneStart + 1);
  if (project.presetId !== "ai-drama") {
    return {
      ready: Boolean(chunk.outputPath) && chunk.status !== "processing",
      expectedCount,
      sceneCount: episodeScenes.length,
      readyVideoCount: episodeScenes.length,
      activeJobCount: 0,
      issues: [],
    };
  }

  const issues: string[] = [];
  if (!chunk.outputPath) {
    issues.push("Tập này chưa có kịch bản cảnh để ghép video.");
  }
  if (chunk.status === "processing") {
    issues.push("Kịch bản tập đang được xử lý.");
  }
  if (expectedCount <= 0 || episodeScenes.length !== expectedCount) {
    issues.push(`Thiếu cảnh trong kịch bản: có ${episodeScenes.length}/${expectedCount} cảnh.`);
  }

  const sceneIds = new Set<string>();
  let readyVideoCount = 0;
  let activeJobCount = 0;

  for (const scene of episodeScenes) {
    const id = resolveSceneId(scene);
    sceneIds.add(id);
    if (getActiveAiDramaVideoJobReason(id, scene, project)) {
      activeJobCount += 1;
    }
    const issue = getAiDramaSceneVideoIssue(scene, project);
    if (issue) {
      issues.push(issue);
    } else {
      readyVideoCount += 1;
    }
  }

  if (episodeScenes.length === expectedCount && sceneIds.size !== expectedCount) {
    issues.push("Danh sách cảnh trong tập bị trùng ID.");
  }

  const sceneMediaJobs = project.sceneMediaJobs || [];
  for (const job of sceneMediaJobs) {
    if (job.chunkId !== chunk.id || sceneIds.has(job.sceneId)) continue;
    if (job.kind === "video" && (job.status === "queued" || job.status === "running") && !isAiDramaSceneMediaJobSuperseded(job, undefined, sceneMediaJobs)) {
      activeJobCount += 1;
      issues.push(`${job.sceneId}: video đang tạo chưa hoàn thành.`);
    }
  }

  for (const job of project.videoQueue?.jobs || []) {
    if (job.chunkId !== chunk.id || sceneIds.has(job.sceneId)) continue;
    if (job.status === "queued" || job.status === "running" || job.status === "paused") {
      activeJobCount += 1;
      issues.push(`${job.sceneId}: video trong hàng đợi chưa hoàn thành.`);
    }
  }

  const ready = issues.length === 0
    && expectedCount > 0
    && episodeScenes.length === expectedCount
    && sceneIds.size === expectedCount
    && readyVideoCount === expectedCount
    && activeJobCount === 0;

  return {
    ready,
    expectedCount,
    sceneCount: episodeScenes.length,
    readyVideoCount,
    activeJobCount,
    issues,
  };
}

export function selectBatchRenderableEpisodes(
  project: Pick<StoryProject, "presetId" | "chunks" | "sceneMediaJobs" | "videoQueue">,
  scenes: AiDramaReadinessScene[],
): BatchRenderSelection {
  const readyChunks: ProjectChunk[] = [];
  const skippedIncompleteChunks: BatchRenderSelection["skippedIncompleteChunks"] = [];

  project.chunks.forEach((chunk, index) => {
    const isPending = Boolean(chunk.outputPath)
      && chunk.status !== "processing"
      && chunk.render?.status !== "running"
      && (chunk.render?.stale === true || chunk.render?.status !== "completed");
    if (!isPending) return;

    if (project.presetId !== "ai-drama") {
      readyChunks.push(chunk);
      return;
    }

    const readiness = evaluateAiDramaEpisodeReadiness(
      project,
      chunk,
      scenes.filter((scene) => scene.chunkId === chunk.id),
    );
    if (readiness.ready) {
      readyChunks.push(chunk);
    } else {
      skippedIncompleteChunks.push({
        chunk,
        episodeNumber: index + 1,
        readiness,
      });
    }
  });

  return { readyChunks, skippedIncompleteChunks };
}
