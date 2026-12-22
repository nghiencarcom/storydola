import { unlink } from "node:fs/promises";
import path from "node:path";
import type { MediaGenerationSettings, SceneMediaAsset } from "./project-types";
import { DATA_DIR, resolveStoredDataPath } from "./data-directory";
import { HIGGSFIELD_HAPPY_WAN_MODEL_ID, HIGGSFIELD_MAGI_2_MODEL_ID, HIGGSFIELD_WAN_3_MODEL_ID, isMaxH3VideoModel, isNovAiVideoModel, isSeedvisVideoModel, KLING_VIDEO_MODEL_ID, MAXH3_MINIMAX_H3_MAX_MODEL_ID, NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID, PIXVERSE_SEEDANCE_2_FAST_MODEL_ID, SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID, videoModelDisplayName } from "./media-generation-settings";
import { readProjectScenes, sceneMediaPreviewUrl, sceneMediaVersionToken } from "./scene-store";
import { getProjectOrThrow, makeActivity, markRenderStale, now, readChunkOutput, saveChunkOutput, updateData, updateDataForUser } from "./server-store";

async function removeProjectMediaFileIfUnused(projectSlug: string, localPath?: string) {
  const candidate = typeof localPath === "string" ? localPath.trim() : "";
  if (!candidate) return;
  const resolved = resolveStoredDataPath(candidate);
  if (!resolved) return;
  const safeProjectSlug = projectSlug.trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "project";
  const projectMediaRoot = path.resolve(DATA_DIR, "media", safeProjectSlug);
  if (resolved !== projectMediaRoot && !resolved.startsWith(`${projectMediaRoot}${path.sep}`)) return;
  await unlink(resolved).catch(() => undefined);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function isReadySceneMedia(value: unknown, expectedKind?: "image" | "video") {
  const media = asRecord(value);
  return (media?.kind === "image" || media?.kind === "video") && (!expectedKind || media.kind === expectedKind) && media.status === "ready";
}

function isReadyVideoMedia(value: unknown): value is Record<string, unknown> {
  const media = asRecord(value);
  return Boolean(
    media
    && media.kind === "video"
    && media.status === "ready"
    && typeof media.localPath === "string"
    && media.localPath.trim().length > 0,
  );
}

export async function saveGeneratedSceneMedia({
  projectSlug,
  sceneId,
  media,
  mediaGeneration,
  userId,
  jobId,
  jobCreatedAt,
}: {
  projectSlug: string;
  sceneId: string;
  media: SceneMediaAsset;
  mediaGeneration: MediaGenerationSettings;
  userId?: string;
  jobId?: string;
  jobCreatedAt?: string;
}) {
  const mutate = async (data: import("./project-types").StoryAIData) => {
    const project = getProjectOrThrow(data, projectSlug);
    const scene = (await readProjectScenes(project)).find((item) => item.id === sceneId);
    if (!scene) throw new Error("SCENE_NOT_FOUND");
    const chunk = project.chunks.find((item) => item.id === scene.chunkId);
    if (!chunk?.outputPath) throw new Error("CHUNK_OUTPUT_NOT_FOUND");
    const sourceJob = jobId ? project.sceneMediaJobs?.find((job) => job.id === jobId) : undefined;
    const currentMedia = asRecord(scene.media);
    if (sourceJob?.status === "cancelled") {
      if (media.kind === "video" && media.localPath && media.localPath !== currentMedia?.localPath) {
        await removeProjectMediaFileIfUnused(projectSlug, media.localPath);
      }
      return { outputPath: chunk.outputPath, scene, superseded: true };
    }

    const jobCreatedAtMs = Date.parse(jobCreatedAt || "");
    const currentMediaGeneratedAtMs = Date.parse(String(currentMedia?.generatedAt || ""));
    const newerCompletedVideoJob = media.kind === "video" && jobId && Number.isFinite(jobCreatedAtMs)
      && project.sceneMediaJobs?.some((job) => job.id !== jobId
        && job.sceneId === sceneId
        && job.kind === "video"
        && job.status === "completed"
        && Date.parse(job.createdAt) > jobCreatedAtMs);
    const savedSourceJobId = typeof currentMedia?.generatedFromJobId === "string" ? currentMedia.generatedFromJobId.trim() : "";
    const savedSourceJob = savedSourceJobId ? project.sceneMediaJobs?.find((job) => job.id === savedSourceJobId) : undefined;
    const savedSourceCreatedAtMs = savedSourceJob ? Date.parse(savedSourceJob.createdAt) : NaN;
    const newerSavedVideo = media.kind === "video" && currentMedia?.kind === "video"
      && currentMedia.status === "ready"
      && currentMedia.stale !== true
      && Number.isFinite(jobCreatedAtMs)
      && currentMedia.generatedFromJobId !== jobId
      && (savedSourceJob
        ? Number.isFinite(savedSourceCreatedAtMs) && savedSourceCreatedAtMs > jobCreatedAtMs
        : Number.isFinite(currentMediaGeneratedAtMs) && currentMediaGeneratedAtMs > jobCreatedAtMs);
    if (newerCompletedVideoJob || newerSavedVideo) {
      if (media.localPath && media.localPath !== currentMedia?.localPath) {
        await removeProjectMediaFileIfUnused(projectSlug, media.localPath);
      }
      return { outputPath: chunk.outputPath, scene, superseded: true };
    }

    const savedMedia: SceneMediaAsset = {
      ...media,
      generatedAt: now(),
      ...(jobId ? { generatedFromJobId: jobId } : {}),
    };

    const payload = asRecord(await readChunkOutput(chunk));
    const rawScenes = payload && Array.isArray(payload.scenes) ? payload.scenes : [];
    const targetIndex = rawScenes.findIndex((value) => {
      const record = asRecord(value);
      return record && String(record.id || record.scene_id || "").trim() === sceneId;
    });
    if (targetIndex < 0) throw new Error("SCENE_OUTPUT_NOT_FOUND");

    const targetRecord = asRecord(rawScenes[targetIndex]) || {};
    const existingMedia = asRecord(targetRecord.media);
    const preserveExistingVideo = savedMedia.kind === "image" && isReadyVideoMedia(existingMedia);
    const existingAiReview = asRecord(targetRecord.ai_review || targetRecord.aiReview || scene.aiReview);

    const aiReview = {
      status: "pending",
      score: 0,
      summary: "Media đã thay đổi; cần chạy lại AI pre-check trước khi người dùng duyệt.",
      issues: ["Media mới chưa được AI đánh giá lại."],
      checks: {},
      createdAt: now(),
    };
    const updatedScenes = rawScenes.map((value, index) => {
      if (index !== targetIndex) return value;
      const nextScene: Record<string, unknown> = { ...targetRecord };
      if (savedMedia.kind === "image") delete nextScene.video_reference_image;
      if (preserveExistingVideo) {
        return {
          ...nextScene,
          media: existingMedia,
          videoReferenceImage: savedMedia,
          mediaGeneration,
        };
      }
      return {
        ...nextScene,
        media: savedMedia,
        mediaFallback: false,
        ...(savedMedia.kind === "image" ? { videoReferenceImage: savedMedia } : {}),
        mediaGeneration,
        review_status: "unreviewed",
        review_note: "",
        ai_review: aiReview,
      };
    });
    const expectedKind = project.presetId === "ai-drama" ? "video" : undefined;
    const ready = updatedScenes.filter((value) => isReadySceneMedia(asRecord(value)?.media, expectedKind)).length;
    const fallback = updatedScenes.filter((value) => asRecord(value)?.mediaFallback === true).length;
    const existingSummarySource = asRecord(payload?.media_summary)?.source;
    const outputPath = await saveChunkOutput(projectSlug, chunk.id, {
      ...(payload || {}),
      scenes: updatedScenes,
      media_summary: {
        ...asRecord(payload?.media_summary),
        source: preserveExistingVideo
          ? (typeof existingSummarySource === "string" && existingSummarySource ? existingSummarySource : existingMedia?.provider || savedMedia.provider)
          : savedMedia.provider,
        requested: updatedScenes.length,
        ready,
        failed: updatedScenes.length - ready,
        fallback,
      },
    });

    const scenes = await readProjectScenes(project);
    project.reviewCount = scenes.filter((item) => String(item.review_status || item.reviewStatus || "unreviewed") === "needs_changes").length;
    project.aiReviewCount = scenes.filter((item) => {
      const review = asRecord(item.ai_review) || {};
      return String(review.status || "pending") === "needs_changes";
    }).length;
    if (!preserveExistingVideo) {
      chunk.render = markRenderStale(chunk.render);
      project.render = markRenderStale(project.render);
    }

    if (savedMedia.kind === "video" && project.videoQueue) {
      const queuedJob = project.videoQueue.jobs.find((job) => job.sceneId === sceneId && ["queued", "running", "paused"].includes(job.status));
      if (queuedJob) {
        queuedJob.status = "completed";
        queuedJob.finishedAt = now();
        queuedJob.updatedAt = now();
        queuedJob.error = undefined;
      }
      project.videoQueue.updatedAt = now();
    }
    project.updatedAt = now();
    const providerName = media.provider?.includes("muse") ? "Muse.ai"
      : media.provider?.includes("seedvis") || isSeedvisVideoModel(media.model, media.provider) ? videoModelDisplayName(media.model || SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID, "seedvis")
      : media.provider?.includes("novai") || isNovAiVideoModel(media.model, media.provider) ? videoModelDisplayName(media.model || NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID, "novai")
      : media.provider?.includes("maxh3") || isMaxH3VideoModel(media.model, media.provider) ? videoModelDisplayName(media.model || MAXH3_MINIMAX_H3_MAX_MODEL_ID, "maxh3")
      : media.provider?.includes("higgsfield") || media.model === HIGGSFIELD_HAPPY_WAN_MODEL_ID || media.model === HIGGSFIELD_WAN_3_MODEL_ID || media.model === HIGGSFIELD_MAGI_2_MODEL_ID ? videoModelDisplayName(media.model || HIGGSFIELD_HAPPY_WAN_MODEL_ID, "higgsfield")
        : media.model === PIXVERSE_SEEDANCE_2_FAST_MODEL_ID ? videoModelDisplayName(media.model, "maivideo")
          : media.model?.toLowerCase() === KLING_VIDEO_MODEL_ID ? videoModelDisplayName(media.model, "maivideo")
          : media.provider?.includes("seedance") ? "Seedance" : "MaiVideo";
    data.activities.unshift(makeActivity({
      projectSlug,
      kind: "chunk",
      title: `${sceneId} đã tạo ${savedMedia.kind === "image" ? "ảnh" : "video"} AI ${providerName}`,
      detail: `${chunk.id} · ${savedMedia.model || providerName}${savedMedia.quality ? ` · ${savedMedia.quality}` : ""} · output ${outputPath}`,
      status: "success",
    }));

    const updatedSceneRecord = asRecord(updatedScenes[targetIndex]) || {};
    const effectiveMedia = preserveExistingVideo && existingMedia ? existingMedia : savedMedia;
    const effectiveMediaPath = typeof effectiveMedia.localPath === "string" ? effectiveMedia.localPath : "";
    const referenceImageRecord = asRecord(updatedSceneRecord.videoReferenceImage) || (savedMedia.kind === "image" ? savedMedia : null);
    const referenceImagePath = typeof referenceImageRecord?.localPath === "string"
      ? referenceImageRecord.localPath
      : (savedMedia.kind === "image" ? savedMedia.localPath : "");
    if (!preserveExistingVideo
      && savedMedia.kind === "video"
      && existingMedia?.kind === "video"
      && typeof existingMedia.localPath === "string"
      && existingMedia.localPath !== savedMedia.localPath
      && existingMedia.localPath !== referenceImagePath) {
      await removeProjectMediaFileIfUnused(projectSlug, existingMedia.localPath);
    }
    return {
      outputPath,
      scene: {
        ...scene,
        ...updatedSceneRecord,
        id: scene.id,
        chunkId: chunk.id,
        sceneIndex: scene.sceneIndex,
        media: effectiveMedia,
        mediaGeneration,
        reviewStatus: preserveExistingVideo ? String(targetRecord.review_status || targetRecord.reviewStatus || scene.reviewStatus || "unreviewed") : "unreviewed",
        reviewNote: preserveExistingVideo ? String(targetRecord.review_note || targetRecord.reviewNote || scene.reviewNote || "") : "",
        aiReview: preserveExistingVideo && existingAiReview ? existingAiReview : aiReview,
        previewUrl: effectiveMediaPath ? sceneMediaPreviewUrl(projectSlug, sceneId, effectiveMediaPath, undefined, sceneMediaVersionToken(effectiveMedia)) : "",
        referenceImagePreviewUrl: referenceImagePath
          ? sceneMediaPreviewUrl(projectSlug, sceneId, String(referenceImagePath), "reference", sceneMediaVersionToken(referenceImageRecord))
          : "",
      },
    };
  };
  return userId ? updateDataForUser(userId, mutate) : updateData(mutate);
}

export async function saveGeneratedSceneReferenceImage({
  projectSlug,
  sceneId,
  media,
  mediaGeneration,
}: {
  projectSlug: string;
  sceneId: string;
  media: SceneMediaAsset;
  mediaGeneration: MediaGenerationSettings;
}) {
  return updateData(async (data) => {
    const project = getProjectOrThrow(data, projectSlug);
    const scene = (await readProjectScenes(project)).find((item) => item.id === sceneId);
    if (!scene) throw new Error("SCENE_NOT_FOUND");
    const chunk = project.chunks.find((item) => item.id === scene.chunkId);
    if (!chunk?.outputPath) throw new Error("CHUNK_OUTPUT_NOT_FOUND");
    const payload = asRecord(await readChunkOutput(chunk));
    const rawScenes = payload && Array.isArray(payload.scenes) ? payload.scenes : [];
    const targetIndex = rawScenes.findIndex((value) => {
      const record = asRecord(value);
      return record && String(record.id || record.scene_id || "").trim() === sceneId;
    });
    if (targetIndex < 0) throw new Error("SCENE_OUTPUT_NOT_FOUND");
    const targetRecord = asRecord(rawScenes[targetIndex]) || {};
    const currentMedia = asRecord(targetRecord.media);
    const preserveExistingVideo = isReadyVideoMedia(currentMedia);
    const existingAiReview = asRecord(targetRecord.ai_review || targetRecord.aiReview || scene.aiReview);
    const aiReview = {
      status: "pending",
      score: 0,
      summary: "Ảnh tham chiếu đã thay đổi; cần chạy lại AI pre-check trước khi duyệt cảnh.",
      issues: ["Ảnh tham chiếu mới chưa được AI đánh giá lại."],
      checks: {},
      createdAt: now(),
    };
    const savedMedia: SceneMediaAsset = {
      ...media,
      generatedAt: media.generatedAt || now(),
    };
    const updatedScenes = rawScenes.map((value, index) => {
      if (index !== targetIndex) return value;
      const nextScene: Record<string, unknown> = { ...targetRecord };
      delete nextScene.video_reference_image;
      if (preserveExistingVideo) {
        return {
          ...nextScene,
          videoReferenceImage: savedMedia,
          media: currentMedia,
          mediaGeneration,
        };
      }
      return {
        ...nextScene,
        videoReferenceImage: savedMedia,
        media: savedMedia,
        mediaFallback: false,
        mediaGeneration,
        review_status: "unreviewed",
        review_note: "",
        ai_review: aiReview,
      };
    });
    const expectedKind = project.presetId === "ai-drama" ? "video" : undefined;
    const ready = updatedScenes.filter((value) => isReadySceneMedia(asRecord(value)?.media, expectedKind)).length;
    const fallback = updatedScenes.filter((value) => asRecord(value)?.mediaFallback === true).length;
    const outputPath = await saveChunkOutput(projectSlug, chunk.id, {
      ...(payload || {}),
      scenes: updatedScenes,
      media_summary: { ...asRecord(payload?.media_summary), requested: updatedScenes.length, ready, failed: updatedScenes.length - ready, fallback },
    });
    const scenes = await readProjectScenes(project);
    project.reviewCount = scenes.filter((item) => String(item.review_status || item.reviewStatus || "unreviewed") === "needs_changes").length;
    project.aiReviewCount = scenes.filter((item) => String(asRecord(item.ai_review)?.status || "pending") === "needs_changes").length;
    if (!preserveExistingVideo) {
      chunk.render = markRenderStale(chunk.render);
      project.render = markRenderStale(project.render);
    }
    project.updatedAt = now();
    data.activities.unshift(makeActivity({
      projectSlug,
      kind: "chunk",
      title: `${sceneId} đã tạo ảnh cảnh`,
      detail: `${chunk.id} · ${media.model || "MaiVideo"}${media.quality ? ` · ${media.quality}` : ""}`,
      status: "success",
    }));
    const updatedScene = asRecord(updatedScenes[targetIndex]) || {};
    const effectiveMedia = preserveExistingVideo && currentMedia ? currentMedia : savedMedia;
    const effectiveMediaPath = typeof effectiveMedia.localPath === "string" ? effectiveMedia.localPath : "";
    return {
      outputPath,
      scene: {
        ...scene,
        ...updatedScene,
        reviewStatus: preserveExistingVideo ? String(targetRecord.review_status || targetRecord.reviewStatus || scene.reviewStatus || "unreviewed") : "unreviewed",
        reviewNote: preserveExistingVideo ? String(targetRecord.review_note || targetRecord.reviewNote || scene.reviewNote || "") : "",
        aiReview: preserveExistingVideo && existingAiReview ? existingAiReview : aiReview,
        previewUrl: effectiveMediaPath ? sceneMediaPreviewUrl(projectSlug, sceneId, effectiveMediaPath, undefined, sceneMediaVersionToken(effectiveMedia)) : "",
        referenceImagePreviewUrl: savedMedia.localPath
          ? sceneMediaPreviewUrl(projectSlug, sceneId, savedMedia.localPath, "reference", sceneMediaVersionToken(savedMedia))
          : "",
      },
    };
  });
}
