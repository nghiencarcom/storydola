import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { dataPath, resolveStoredDataPath } from "../../../../../lib/data-directory";
import { isLocalRevealRequest, revealLocalPathResponse } from "../../../../../lib/local-file-reveal";
import { normalizeEntityName } from "../../../../../lib/entity-name";
import { resolveMaiVideoAuthToken } from "../../../../../lib/maivideo-api-keys";
import { isFlowImageModel, isMuseImageModel, resolveMediaGenerationSettings } from "../../../../../lib/media-generation-settings";
import { generateMaiVideoThumbnailImage } from "../../../../../lib/media-provider";
import {
  formatThumbnailTitleDisplay,
  normalizeThumbnailMovieTitle,
  resolveDefaultThumbnailMovieTitle,
  resolveThumbnailEpisodeNumber,
} from "../../../../../lib/project-publishing-package";
import type { MediaGenerationSettings, PublishingMediaPendingJob, StoryProject, ThumbnailImageAsset, VideoPublishingSet } from "../../../../../lib/project-types";
import {
  causeMessage,
  getActivePublishingRunner,
  hasProviderJobId,
  isResumablePendingCause,
  isTransientNetworkCause,
  MAX_PUBLISHING_RESUME_ATTEMPTS,
  newPublishingJobId,
  pendingProviderIdFromCause,
  PublishingJobStillPendingError,
  PublishingJobSupersededError,
  settlePublishingRunner,
  startPublishingRunner,
  thumbnailRunnerKey,
} from "../../../../../lib/publishing-media-jobs";
import { readProjectScenes } from "../../../../../lib/scene-store";
import { makeActivity, now, readData, readProjectForMedia, updateData } from "../../../../../lib/server-store";

export const runtime = "nodejs";

function safeSegment(value: string, fallback: string) {
  return value.trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || fallback;
}

function resolvePublishingSet(project: StoryProject, scope: string): VideoPublishingSet | undefined {
  return scope === "series"
    ? project.publishingPackage?.series
    : project.publishingPackage?.episodes?.[scope];
}

function safeThumbnailRoot(projectSlug: string) {
  return dataPath("media", safeSegment(projectSlug, "project"), "thumbnails");
}

const SUPPORTED_THUMBNAIL_ASPECT_RATIOS = new Set(["16:9", "9:16"]);

function resolveThumbnailImage(
  thumbnail: VideoPublishingSet["thumbnails"][number] | undefined,
  requestedAspectRatio: string,
  projectAspectRatio?: string,
): ThumbnailImageAsset | undefined {
  if (!thumbnail) return undefined;
  if (requestedAspectRatio) {
    const byRatio = thumbnail.imagesByAspectRatio?.[requestedAspectRatio];
    if (byRatio?.localPath) return byRatio;
    if (thumbnail.image?.localPath && (thumbnail.image.aspectRatio || projectAspectRatio || "16:9") === requestedAspectRatio) {
      return thumbnail.image;
    }
    return undefined;
  }
  return thumbnail.image;
}

function thumbnailUrl(slug: string, scope: string, index: number, variant: "final" | "base" = "final", aspectRatio?: string) {
  const params = new URLSearchParams({
    scope,
    index: String(index),
    variant,
    ...(aspectRatio ? { aspectRatio } : {}),
  });
  return `/api/projects/${encodeURIComponent(slug)}/publishing-package/thumbnail?${params.toString()}`;
}

async function computeCharacterImportanceScores(
  project: StoryProject,
  scope: string,
  scenes: Array<Record<string, unknown> & { id: string; chunkId: string }>,
): Promise<Record<string, number>> {
  const scores: Record<string, number> = {};
  const scopedScenes = scope === "series" ? scenes : scenes.filter((scene) => scene.chunkId === scope);

  for (const scene of scopedScenes) {
    const rawIds = scene.characterIds ?? scene.character_ids;
    if (Array.isArray(rawIds)) {
      for (const id of rawIds) {
        const cleanId = String(id || "").trim();
        if (cleanId) scores[cleanId] = (scores[cleanId] || 0) + 2;
      }
    }
    const rawDialogue = scene.dialogueSegments ?? scene.dialogue_segments;
    if (Array.isArray(rawDialogue)) {
      for (const seg of rawDialogue) {
        if (seg && typeof seg === "object" && !Array.isArray(seg)) {
          const speakerId = String((seg as Record<string, unknown>).speakerCharacterId || (seg as Record<string, unknown>).speaker_character_id || "").trim();
          if (speakerId) scores[speakerId] = (scores[speakerId] || 0) + 1;
        }
      }
    }
  }

  const headlineText = ` ${normalizeEntityName(`${project.title || ""} ${project.dramaPlan?.logline || ""}`)} `;
  for (const character of project.characters || []) {
    const normalizedName = normalizeEntityName(character.name);
    if (normalizedName && headlineText.includes(` ${normalizedName} `)) {
      scores[character.id] = (scores[character.id] || 0) + 3;
    }
  }
  return scores;
}

function asMediaSettingsRecord(value: unknown): Partial<MediaGenerationSettings> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Partial<MediaGenerationSettings>
    : {};
}

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const { searchParams } = new URL(request.url);
  const scope = String(searchParams.get("scope") || "series").trim() || "series";
  const index = Number(searchParams.get("index"));
  const variant = searchParams.get("variant") === "base" ? "base" : "final";
  const download = searchParams.get("download") === "1";
  const requestedAspectRatio = String(searchParams.get("aspectRatio") || "").trim();

  if (!Number.isInteger(index) || index < 0) {
    return NextResponse.json({ message: "Chỉ số thumbnail không hợp lệ." }, { status: 400 });
  }

  const project = await readProjectForMedia(slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });

  const set = resolvePublishingSet(project, scope);
  const thumbnail = set?.thumbnails?.[index];
  const resolvedImage = resolveThumbnailImage(thumbnail, requestedAspectRatio, project.aspectRatio);
  const targetRelativePath = variant === "base"
    ? (resolvedImage?.baseLocalPath || resolvedImage?.localPath)
    : resolvedImage?.localPath;
  if (!targetRelativePath) {
    return NextResponse.json({ message: "Chưa có ảnh thumbnail cho mục này." }, { status: 404 });
  }

  const root = safeThumbnailRoot(project.slug);
  const resolvedPath = resolveStoredDataPath(targetRelativePath) || path.resolve(process.cwd(), targetRelativePath);
  if (!resolvedPath.startsWith(`${root}${path.sep}`)) {
    return NextResponse.json({ message: "Ảnh thumbnail không thuộc project này." }, { status: 403 });
  }

  const revealTarget = isLocalRevealRequest(request);
  if (revealTarget) {
    return revealLocalPathResponse(resolvedPath, revealTarget, "Không đọc được file ảnh thumbnail.");
  }

  try {
    const bytes = await readFile(resolvedPath);
    const ext = path.extname(resolvedPath).toLowerCase();
    const mimeType = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
    const downloadExt = ext === ".jpg" || ext === ".jpeg" ? ".jpg" : ext === ".webp" ? ".webp" : ".png";
    const safeSlug = safeSegment(project.slug, "project");
    const safeScope = safeSegment(scope, "series");
    const aspectTag = safeSegment((resolvedImage?.aspectRatio || requestedAspectRatio || project.aspectRatio || "16:9").replace(/:/g, "x"), "16x9");
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        ...(download
          ? {
              "Content-Disposition": `attachment; filename="${safeSlug}-${safeScope}-thumbnail-${index + 1}-${aspectTag}${variant === "base" ? "-clean" : ""}${downloadExt}"`,
            }
          : {}),
      },
    });
  } catch {
    return NextResponse.json({ message: "Không đọc được file ảnh thumbnail." }, { status: 404 });
  }
}

type ThumbnailJobRequest = {
  mediaGeneration: MediaGenerationSettings;
  includeOverlayText: boolean;
  movieTitle?: string;
  episodeNumber?: number;
  includeHookOverlay: boolean;
  renderedTitle?: string;
  rawMovieTitle?: string;
  referenceCharacterIds?: string[];
};

function readThumbnailJobRequest(value: unknown): ThumbnailJobRequest | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (!record.mediaGeneration || typeof record.mediaGeneration !== "object") return undefined;
  const savedSettings = asMediaSettingsRecord(record.mediaGeneration);
  return {
    // Keep the exact saved settings (image model) so the resume polls the job on the provider it was created on.
    mediaGeneration: { ...resolveMediaGenerationSettings(savedSettings), ...savedSettings } as MediaGenerationSettings,
    includeOverlayText: record.includeOverlayText !== false,
    ...(typeof record.movieTitle === "string" && record.movieTitle ? { movieTitle: record.movieTitle } : {}),
    ...(typeof record.episodeNumber === "number" && Number.isInteger(record.episodeNumber) && record.episodeNumber > 0 ? { episodeNumber: record.episodeNumber } : {}),
    includeHookOverlay: record.includeHookOverlay === true,
    ...(typeof record.renderedTitle === "string" && record.renderedTitle ? { renderedTitle: record.renderedTitle } : {}),
    ...(typeof record.rawMovieTitle === "string" && record.rawMovieTitle ? { rawMovieTitle: record.rawMovieTitle } : {}),
    ...(Array.isArray(record.referenceCharacterIds)
      ? { referenceCharacterIds: record.referenceCharacterIds.map((id) => String(id || "").trim()).filter(Boolean) }
      : {}),
  };
}

function thumbnailImageProviderTag(imageModel: string) {
  return isMuseImageModel(imageModel) ? "muse" : isFlowImageModel(imageModel) ? "flow" : "maivideo";
}

type ThumbnailJobResult = {
  project: StoryProject;
  thumbnail: VideoPublishingSet["thumbnails"][number];
  imageAsset: ThumbnailImageAsset;
};

/** Mutates the pending entry of the target thumbnail only while it still belongs to this job. */
async function patchThumbnailPendingJob(
  slug: string,
  scope: string,
  index: number,
  aspectRatio: string,
  jobId: string,
  patch: (job: PublishingMediaPendingJob) => void,
) {
  await updateData((workspace) => {
    const current = workspace.projects.find((item) => item.slug === slug);
    const targetThumb = current ? resolvePublishingSet(current, scope)?.thumbnails?.[index] : undefined;
    const job = targetThumb?.pendingJobs?.[aspectRatio];
    if (!job || job.jobId !== jobId) return;
    patch(job);
    job.updatedAt = now();
  });
}

async function runThumbnailJob(input: {
  slug: string;
  scope: string;
  index: number;
  aspectRatio: string;
  request: ThumbnailJobRequest;
  existing?: PublishingMediaPendingJob;
  userId?: string;
  providerAuthToken?: string;
}): Promise<ThumbnailJobResult> {
  const { slug, scope, index, aspectRatio, request } = input;
  const jobId = input.existing?.jobId || newPublishingJobId();
  const startedAt = input.existing?.startedAt || now();
  const resumeAttempts = input.existing ? (input.existing.resumeAttempts || 0) + 1 : 0;
  let providerJobId = input.existing?.providerJobId;

  await updateData((workspace) => {
    const current = workspace.projects.find((item) => item.slug === slug);
    if (!current) throw new Error("PROJECT_NOT_FOUND");
    const targetThumb = resolvePublishingSet(current, scope)?.thumbnails?.[index];
    if (!targetThumb) throw new Error("THUMBNAIL_NOT_FOUND");
    const previous = targetThumb.pendingJobs?.[aspectRatio];
    if (input.existing && previous?.jobId !== jobId) throw new PublishingJobSupersededError();
    targetThumb.pendingJobs = {
      ...(targetThumb.pendingJobs || {}),
      [aspectRatio]: {
        jobId,
        status: "running",
        provider: thumbnailImageProviderTag(request.mediaGeneration.imageModel),
        ...(providerJobId ? { providerJobId } : {}),
        startedAt,
        updatedAt: now(),
        ...(resumeAttempts ? { resumeAttempts } : {}),
        request: request as unknown as Record<string, unknown>,
      },
    };
  });

  try {
    const data = await readData();
    const project = data.projects.find((item) => item.slug === slug);
    const thumbnail = project ? resolvePublishingSet(project, scope)?.thumbnails?.[index] : undefined;
    if (!project || !thumbnail) throw new PublishingJobSupersededError();
    const projectScenes = await readProjectScenes(project).catch(() => []);
    const characterImportanceScores = await computeCharacterImportanceScores(project, scope, projectScenes);
    const generatedMedia = await generateMaiVideoThumbnailImage({
      projectSlug: slug,
      scope,
      index,
      concept: thumbnail.concept,
      prompt: thumbnail.prompt,
      layoutNote: thumbnail.layoutNote,
      overlayText: thumbnail.overlayText,
      includeOverlayText: request.includeOverlayText,
      movieTitle: request.movieTitle,
      episodeNumber: request.episodeNumber,
      includeHookOverlay: request.includeHookOverlay,
      language: project.language || "vi",
      aspectRatio,
      mediaGeneration: request.mediaGeneration,
      characters: project.characters || [],
      locations: project.locations || [],
      referenceCharacterIds: request.referenceCharacterIds,
      characterImportanceScores,
      contentGenre: project.contentGenre,
      secondaryGenres: project.secondaryGenres,
      storySetting: project.storySetting,
      settingNotes: project.settingNotes,
      visualStyle: project.visualStyle,
      imageStyle: project.imageStyle,
      userId: input.userId,
      providerAuthToken: input.providerAuthToken,
      existingJobId: providerJobId,
      onJobCreated: async (createdJobId) => {
        providerJobId = createdJobId;
        await patchThumbnailPendingJob(slug, scope, index, aspectRatio, jobId, (job) => {
          job.providerJobId = createdJobId;
        });
      },
    });

    if (!generatedMedia.localPath) {
      throw new Error("Provider không trả về file ảnh thumbnail.");
    }

    const mediaGeneration = request.mediaGeneration;
    const imageAsset: ThumbnailImageAsset = {
      localPath: generatedMedia.localPath,
      ...(request.includeOverlayText ? {} : { baseLocalPath: generatedMedia.localPath }),
      withOverlay: request.includeOverlayText,
      ...(request.renderedTitle ? { renderedTitle: request.renderedTitle } : {}),
      provider: generatedMedia.provider,
      model: generatedMedia.model || mediaGeneration.imageModel,
      quality: generatedMedia.quality || mediaGeneration.imageQuality,
      aspectRatio,
      ...(generatedMedia.referenceCharacterIds?.length ? { referenceCharacterIds: generatedMedia.referenceCharacterIds } : {}),
      ...(generatedMedia.referenceLocationId ? { referenceLocationId: generatedMedia.referenceLocationId } : {}),
      generatedAt: now(),
    };

    return await updateData((workspace) => {
      const current = workspace.projects.find((item) => item.slug === slug);
      if (!current) throw new Error("PROJECT_NOT_FOUND");
      const targetSet = resolvePublishingSet(current, scope);
      const targetThumb = targetSet?.thumbnails?.[index];
      if (!targetSet || !targetThumb) throw new PublishingJobSupersededError();
      if (targetThumb.pendingJobs?.[aspectRatio]?.jobId !== jobId) throw new PublishingJobSupersededError();
      if (request.rawMovieTitle) {
        current.publishingPackage = {
          ...(current.publishingPackage || {}),
          thumbnailMovieTitle: request.rawMovieTitle,
        };
      }
      const nextImagesByRatio: Partial<Record<string, ThumbnailImageAsset>> = {
        ...(targetThumb.imagesByAspectRatio || {}),
      };
      if (targetThumb.image?.localPath) {
        const existingRatio = targetThumb.image.aspectRatio || current.aspectRatio || "16:9";
        if (!nextImagesByRatio[existingRatio]) {
          nextImagesByRatio[existingRatio] = targetThumb.image;
        }
      }
      nextImagesByRatio[aspectRatio] = imageAsset;
      targetThumb.imagesByAspectRatio = nextImagesByRatio;
      targetThumb.image = imageAsset;
      const remainingPending = { ...(targetThumb.pendingJobs || {}) };
      delete remainingPending[aspectRatio];
      if (Object.keys(remainingPending).length) targetThumb.pendingJobs = remainingPending;
      else delete targetThumb.pendingJobs;
      targetSet.updatedAt = imageAsset.generatedAt;
      current.mediaGeneration = resolveMediaGenerationSettings({
        ...current.mediaGeneration,
        imageModel: mediaGeneration.imageModel,
        imageQuality: mediaGeneration.imageQuality,
        imageDetailLevel: mediaGeneration.imageDetailLevel,
        imageUseCharacterReferences: mediaGeneration.imageUseCharacterReferences,
        seedanceAccountId: mediaGeneration.seedanceAccountId,
      });
      current.updatedAt = imageAsset.generatedAt;
      const overlaySummary = [
        request.renderedTitle ? `"${request.renderedTitle}"` : "",
        request.includeHookOverlay && targetThumb.overlayText ? `hook "${targetThumb.overlayText}"` : "",
      ].filter(Boolean).join(" + ");
      workspace.activities.unshift(makeActivity({
        projectSlug: slug,
        kind: "project",
        title: input.existing ? "Đã poll lại và lưu ảnh thumbnail" : "Đã tạo ảnh thumbnail",
        detail: `${scope === "series" ? "Video toàn dự án" : scope} · concept #${index + 1} · ${imageAsset.aspectRatio}${imageAsset.withOverlay && overlaySummary ? ` · AI vẽ chữ ${overlaySummary}` : ""}`,
        status: "success",
      }));
      return { project: current, thumbnail: targetThumb, imageAsset };
    });
  } catch (cause) {
    if (cause instanceof PublishingJobSupersededError) throw cause;
    const pendingId = pendingProviderIdFromCause(cause) || providerJobId;
    const keepPolling = Boolean(pendingId)
      && (isResumablePendingCause(cause) || isTransientNetworkCause(cause))
      && resumeAttempts < MAX_PUBLISHING_RESUME_ATTEMPTS;
    const message = causeMessage(cause, "Không thể tạo ảnh thumbnail.");
    if (keepPolling && pendingId) {
      await patchThumbnailPendingJob(slug, scope, index, aspectRatio, jobId, (job) => {
        job.status = "running";
        job.providerJobId = pendingId;
        job.error = message;
      }).catch(() => undefined);
      throw new PublishingJobStillPendingError(`Thumbnail #${index + 1} vẫn đang được provider xử lý (job ${pendingId}); hệ thống sẽ tự poll lại, không tạo job mới.`);
    }
    await patchThumbnailPendingJob(slug, scope, index, aspectRatio, jobId, (job) => {
      job.status = "failed";
      job.error = thumbnailErrorMessage(message);
    }).catch(() => undefined);
    throw cause;
  }
}

function thumbnailErrorMessage(code: string) {
  return code === "MAIVIDEO_IMAGE_API_KEY_REQUIRED"
    ? "Hãy thêm API key tạo ảnh MaiVideo trong Cài đặt."
    : code === "MAIVIDEO_CREDENTIALS_ENCRYPTION_KEY_REQUIRED"
      ? "Máy chủ chưa cấu hình khóa mã hóa API key MaiVideo."
      : code === "SEEDANCE_ACCOUNT_REQUIRED"
        ? "Chưa kết nối API key Seedance / MaiVideo. Hãy thêm tài khoản trong Cài đặt."
        : code;
}

function thumbnailOutcomeResponse(
  outcome: Awaited<ReturnType<typeof settlePublishingRunner<ThumbnailJobResult>>>,
  slug: string,
  scope: string,
  index: number,
  aspectRatio: string,
) {
  if (outcome.ok) {
    const { project, thumbnail, imageAsset } = outcome.value;
    return NextResponse.json({
      ok: true,
      project,
      thumbnail,
      aspectRatio,
      imageUrl: thumbnailUrl(slug, scope, index, "final", aspectRatio),
      baseImageUrl: imageAsset.baseLocalPath ? thumbnailUrl(slug, scope, index, "base", aspectRatio) : "",
    });
  }
  const cause = outcome.error;
  if (cause instanceof PublishingJobStillPendingError) {
    return NextResponse.json({ ok: true, pending: true, aspectRatio, message: cause.message }, { status: 202 });
  }
  if (cause instanceof PublishingJobSupersededError) {
    return NextResponse.json({ code: "THUMBNAIL_JOB_SUPERSEDED", message: cause.message }, { status: 409 });
  }
  const code = causeMessage(cause, "Không thể tạo ảnh thumbnail.");
  const needsApiKey = code === "MAIVIDEO_IMAGE_API_KEY_REQUIRED"
    || code === "MAIVIDEO_CREDENTIALS_ENCRYPTION_KEY_REQUIRED"
    || code === "SEEDANCE_ACCOUNT_REQUIRED"
    || code === "SEEDANCE_ACCOUNT_NOT_FOUND"
    || code === "SEEDANCE_ENCRYPTION_KEY_REQUIRED";
  return NextResponse.json({ code, message: thumbnailErrorMessage(code) }, { status: needsApiKey ? 503 : 502 });
}

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const body = await request.json().catch(() => ({})) as {
    scope?: unknown;
    index?: unknown;
    aspectRatio?: unknown;
    resume?: unknown;
    includeOverlayText?: unknown;
    movieTitle?: unknown;
    includeMovieTitle?: unknown;
    includeEpisodeNumber?: unknown;
    includeHookOverlay?: unknown;
    referenceCharacterIds?: unknown;
    mediaGeneration?: Partial<MediaGenerationSettings>;
  };

  const scope = typeof body.scope === "string" && body.scope.trim() ? body.scope.trim() : "series";
  const index = Number(body.index);
  const resumeOnly = body.resume === true;
  const rawAspectRatio = typeof body.aspectRatio === "string" ? body.aspectRatio.trim() : "";
  if (body.aspectRatio !== undefined && body.aspectRatio !== null && !SUPPORTED_THUMBNAIL_ASPECT_RATIOS.has(rawAspectRatio)) {
    return NextResponse.json({ message: "Tỷ lệ ảnh thumbnail chỉ hỗ trợ 16:9 hoặc 9:16." }, { status: 400 });
  }
  const includeOverlayText = body.includeOverlayText !== false;
  const explicitReferenceCharacterIds = Array.isArray(body.referenceCharacterIds)
    ? [...new Set(body.referenceCharacterIds.map((id) => String(id || "").trim()).filter(Boolean))]
    : undefined;
  if (!Number.isInteger(index) || index < 0) {
    return NextResponse.json({ message: "Chỉ số prompt thumbnail không hợp lệ." }, { status: 400 });
  }

  const data = await readData();
  const project = data.projects.find((item) => item.slug === slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });

  const set = resolvePublishingSet(project, scope);
  const thumbnail = set?.thumbnails?.[index];
  if (!set || !thumbnail) {
    return NextResponse.json({ message: "Không tìm thấy prompt thumbnail cho phạm vi đã chọn." }, { status: 404 });
  }
  if (!thumbnail.prompt?.trim()) {
    return NextResponse.json({ message: "Prompt thumbnail đang trống." }, { status: 400 });
  }

  const targetAspectRatio = rawAspectRatio || project.aspectRatio || "16:9";
  const runnerKey = thumbnailRunnerKey(slug, scope, index, targetAspectRatio);
  const userId = request.headers.get("x-storyai-user-id")?.trim() || undefined;

  // 1) The same thumbnail is already generating in this server process: join it instead of submitting a new job.
  const activeRunner = getActivePublishingRunner<ThumbnailJobResult>(runnerKey);
  if (activeRunner) {
    return thumbnailOutcomeResponse(await settlePublishingRunner(activeRunner), slug, scope, index, targetAspectRatio);
  }

  // 2) A job was persisted earlier (browser reload / server restart): resume polling the same provider job.
  const pendingJob = thumbnail.pendingJobs?.[targetAspectRatio];
  if (pendingJob?.status === "running") {
    const savedRequest = readThumbnailJobRequest(pendingJob.request);
    if (savedRequest && hasProviderJobId(pendingJob)) {
      const needsSession = isMuseImageModel(savedRequest.mediaGeneration.imageModel) || isFlowImageModel(savedRequest.mediaGeneration.imageModel);
      const sessionToken = needsSession ? await resolveMaiVideoAuthToken(request.headers.get("cookie")) : "";
      if (needsSession && !sessionToken) {
        return NextResponse.json({
          code: "PROVIDER_SESSION_REQUIRED",
          message: "Hãy đăng nhập MaiVideo để tiếp tục poll job ảnh Muse.ai hoặc Flow.",
        }, { status: 401 });
      }
      const runner = startPublishingRunner(runnerKey, () => runThumbnailJob({
        slug,
        scope,
        index,
        aspectRatio: targetAspectRatio,
        request: savedRequest,
        existing: pendingJob,
        userId,
        providerAuthToken: sessionToken,
      }));
      return thumbnailOutcomeResponse(await settlePublishingRunner(runner), slug, scope, index, targetAspectRatio);
    }
    // The server stopped before the provider returned a job id, so there is nothing to poll.
    const interruptedMessage = "Job tạo thumbnail bị gián đoạn trước khi provider trả mã job (server đã khởi động lại). Hãy bấm tạo lại.";
    await patchThumbnailPendingJob(slug, scope, index, targetAspectRatio, pendingJob.jobId, (job) => {
      job.status = "failed";
      job.error = interruptedMessage;
    });
    if (resumeOnly) {
      return NextResponse.json({ code: "THUMBNAIL_JOB_INTERRUPTED", message: interruptedMessage }, { status: 409 });
    }
  }

  if (resumeOnly) {
    return NextResponse.json({ ok: true, idle: true, aspectRatio: targetAspectRatio, thumbnail });
  }

  // 3) Start a new job.
  const projectScenes = await readProjectScenes(project).catch(() => []);
  const sceneWithSettings = projectScenes.find((scene) => {
    const raw = scene.mediaGeneration || scene.media_generation;
    return raw && typeof raw === "object" && !Array.isArray(raw);
  });
  const sceneFallbackMediaGen = asMediaSettingsRecord(sceneWithSettings?.mediaGeneration || sceneWithSettings?.media_generation);
  const mediaGeneration = resolveMediaGenerationSettings({
    ...sceneFallbackMediaGen,
    ...project.mediaGeneration,
    ...asMediaSettingsRecord(body.mediaGeneration),
  });
  const needsGatewaySession = isMuseImageModel(mediaGeneration.imageModel) || isFlowImageModel(mediaGeneration.imageModel);
  const providerAuthToken = needsGatewaySession ? await resolveMaiVideoAuthToken(request.headers.get("cookie")) : "";
  if (needsGatewaySession && !providerAuthToken) {
    return NextResponse.json({
      code: "PROVIDER_SESSION_REQUIRED",
      message: "Hãy đăng nhập MaiVideo để dùng API ảnh Muse.ai hoặc Flow.",
    }, { status: 401 });
  }
  const effectiveReferenceCharacterIds = explicitReferenceCharacterIds !== undefined
    ? explicitReferenceCharacterIds
    : mediaGeneration.imageUseCharacterReferences === false
      ? []
      : undefined;

  const rawMovieTitle = typeof body.movieTitle === "string" ? normalizeThumbnailMovieTitle(body.movieTitle, 6) : "";
  const wantsMovieTitle = body.includeMovieTitle === true || (body.includeMovieTitle !== false && Boolean(rawMovieTitle));
  const effectiveMovieTitle = includeOverlayText && wantsMovieTitle
    ? (rawMovieTitle || resolveDefaultThumbnailMovieTitle(project))
    : "";
  const isSeriesScope = scope === "series";
  const wantsEpisodeNumber = !isSeriesScope
    && (body.includeEpisodeNumber === true || (body.includeEpisodeNumber !== false && Boolean(effectiveMovieTitle)));
  const effectiveEpisodeNumber = includeOverlayText && wantsEpisodeNumber
    ? resolveThumbnailEpisodeNumber(project, scope)
    : undefined;
  const effectiveIncludeHookOverlay = typeof body.includeHookOverlay === "boolean"
    ? body.includeHookOverlay
    : !effectiveMovieTitle;
  const shouldRenderAiOverlay = includeOverlayText
    && Boolean(effectiveMovieTitle || effectiveEpisodeNumber || (effectiveIncludeHookOverlay && thumbnail.overlayText?.trim()));
  const renderedTitle = effectiveMovieTitle || effectiveEpisodeNumber
    ? formatThumbnailTitleDisplay(effectiveMovieTitle, effectiveEpisodeNumber)
    : "";

  const jobRequest: ThumbnailJobRequest = {
    mediaGeneration,
    includeOverlayText: shouldRenderAiOverlay,
    ...(effectiveMovieTitle ? { movieTitle: effectiveMovieTitle } : {}),
    ...(effectiveEpisodeNumber ? { episodeNumber: effectiveEpisodeNumber } : {}),
    includeHookOverlay: effectiveIncludeHookOverlay,
    ...(renderedTitle ? { renderedTitle } : {}),
    ...(rawMovieTitle ? { rawMovieTitle } : {}),
    ...(effectiveReferenceCharacterIds !== undefined ? { referenceCharacterIds: effectiveReferenceCharacterIds } : {}),
  };

  const runner = startPublishingRunner(runnerKey, () => runThumbnailJob({
    slug,
    scope,
    index,
    aspectRatio: targetAspectRatio,
    request: jobRequest,
    userId,
    providerAuthToken,
  }));
  return thumbnailOutcomeResponse(await settlePublishingRunner(runner), slug, scope, index, targetAspectRatio);
}
