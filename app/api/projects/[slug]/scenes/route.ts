import { stat } from "node:fs/promises";
import path from "node:path";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { DATA_DIR, resolveStoredDataPath } from "../../../../lib/data-directory";
import { readData, readDataForUser } from "../../../../lib/server-store";
import { hasRecoverableSceneMediaJob, isSceneMediaJobSupersededBySavedVideo, reconcileSceneMediaJobsWithSavedVideos, startSceneMediaQueue } from "../../../../lib/scene-media-queue";
import { readProjectScenes, sceneMediaLocalPath, sceneMediaPreviewUrl, sceneMediaVersionToken, sceneReferenceImage, sceneReferenceImageLocalPath } from "../../../../lib/scene-store";
import { resolveLastSubmittedSceneVideo } from "../../../../lib/scene-submitted-video";
import type { SceneAiReview } from "../../../../lib/project-types";

export const runtime = "nodejs";

function stripLargeMediaQuery(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const cloned = { ...(value as Record<string, unknown>) };
  delete cloned.query;
  return cloned;
}

function normalizeAiReview(value: unknown): SceneAiReview {
  const record = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const status = String(record.status || "pending");
  return {
    status: ["passed", "needs_changes", "error"].includes(status) ? status as SceneAiReview["status"] : "pending",
    score: Math.max(0, Math.min(100, Number(record.score) || 0)),
    summary: String(record.summary || "AI chưa đánh giá cảnh này."),
    issues: Array.isArray(record.issues) ? record.issues.map((issue) => String(issue)).filter(Boolean).slice(0, 8) : [],
    checks: record.checks && typeof record.checks === "object" && !Array.isArray(record.checks) ? record.checks as SceneAiReview["checks"] : {},
    model: record.model ? String(record.model) : undefined,
    createdAt: record.createdAt ? String(record.createdAt) : undefined,
    error: record.error ? String(record.error) : undefined,
  };
}

async function inspectProjectMediaFile(slug: string, localPath: string): Promise<{ exists: boolean; version: string; mtimeIso: string }> {
  const resolved = resolveStoredDataPath(localPath);
  if (!resolved) return { exists: false, version: "", mtimeIso: "" };
  const projectRoot = path.resolve(DATA_DIR, "media", slug);
  if (resolved !== projectRoot && !resolved.startsWith(`${projectRoot}${path.sep}`)) return { exists: false, version: "", mtimeIso: "" };
  try {
    const details = await stat(resolved);
    return details.isFile() && details.size > 0
      ? { exists: true, version: `${details.mtimeMs}:${details.size}`, mtimeIso: new Date(details.mtimeMs).toISOString() }
      : { exists: false, version: "", mtimeIso: "" };
  } catch {
    return { exists: false, version: "", mtimeIso: "" };
  }
}

export async function GET(_request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const userId = (await headers()).get("x-storyai-user-id")?.trim();
  let data = await readData();
  let project = data.projects.find((item) => item.slug === slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });

  const scenes = await readProjectScenes(project);
  if (userId && await reconcileSceneMediaJobsWithSavedVideos(userId, slug, scenes)) {
    data = await readDataForUser(userId);
    project = data.projects.find((item) => item.slug === slug);
    if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });
  }
  if (userId && hasRecoverableSceneMediaJob(project.sceneMediaJobs)) {
    startSceneMediaQueue(userId, slug);
  }

  const serializedScenes = await Promise.all(scenes.map(async (scene) => {
    const reviewStatus = String(scene.review_status || scene.reviewStatus || "unreviewed");
    const reviewNote = typeof (scene.review_note || scene.reviewNote) === "string" ? String(scene.review_note || scene.reviewNote) : "";
    const aiReview = normalizeAiReview(scene.ai_review || scene.aiReview);
    const rawCharacterIds = scene.character_ids ?? scene.characterIds;
    const characterIds = Array.isArray(rawCharacterIds) ? rawCharacterIds.map((id) => String(id)) : [];
    const rawLocationId = scene.location_id ?? scene.locationId ?? scene.environment_id ?? scene.environmentId;
    const locationId = typeof rawLocationId === "string" ? rawLocationId : "";
    const sceneMediaJobs = (project.sceneMediaJobs || []).filter((job) => job.sceneId === scene.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const activeMediaJob = sceneMediaJobs.find((job) => job.status === "queued" || job.status === "running");
    const storedMediaJob = activeMediaJob && !isSceneMediaJobSupersededBySavedVideo(activeMediaJob, scene.media, project.sceneMediaJobs || [])
      ? activeMediaJob
      : sceneMediaJobs.find((job) => job.status === "completed" || job.status === "failed" || job.status === "cancelled");
    const mediaJob = storedMediaJob ? {
      id: storedMediaJob.id,
      sceneId: storedMediaJob.sceneId,
      chunkId: storedMediaJob.chunkId,
      sceneIndex: storedMediaJob.sceneIndex,
      kind: storedMediaJob.kind,
      status: storedMediaJob.status,
      attempt: storedMediaJob.attempt,
      maxAttempts: storedMediaJob.maxAttempts,
      hasProviderJobId: Boolean(storedMediaJob.maiVideoJobId || storedMediaJob.higgsfieldJobId || storedMediaJob.seedanceTaskId),
      createdAt: storedMediaJob.createdAt,
      updatedAt: storedMediaJob.updatedAt,
      startedAt: storedMediaJob.startedAt,
      finishedAt: storedMediaJob.finishedAt,
      error: storedMediaJob.error,
      provider: storedMediaJob.provider,
      stage: storedMediaJob.stage,
      submittedPrompt: storedMediaJob.submittedPrompt,
      ...(storedMediaJob.mediaGeneration ? {
        mediaGeneration: {
          videoProvider: storedMediaJob.mediaGeneration.videoProvider,
          videoModel: storedMediaJob.mediaGeneration.videoModel,
          videoQuality: storedMediaJob.mediaGeneration.videoQuality,
        },
      } : {}),
    } : undefined;
    const lastSubmittedVideo = resolveLastSubmittedSceneVideo({
      media: scene.media as Record<string, unknown> | undefined,
      jobs: sceneMediaJobs as unknown as Array<Record<string, unknown>>,
      fallbackMediaGeneration: (scene.mediaGeneration || scene.media_generation) as Record<string, unknown> | undefined,
    });
    const mediaPath = sceneMediaLocalPath(scene);
    const mediaFile = mediaPath ? await inspectProjectMediaFile(slug, mediaPath) : { exists: false, version: "", mtimeIso: "" };
    const mediaFileReady = mediaFile.exists;
    const referenceImage = sceneReferenceImage(scene);
    const referenceImagePath = sceneReferenceImageLocalPath(scene);
    const referenceFile = !referenceImagePath
      ? { exists: false, version: "", mtimeIso: "" }
      : referenceImagePath === mediaPath
        ? mediaFile
        : await inspectProjectMediaFile(slug, referenceImagePath);
    const referenceImageGeneratedAt =
      (typeof referenceImage?.generatedAt === "string" && referenceImage.generatedAt.trim())
      || (referenceFile.exists ? referenceFile.mtimeIso : "");
    const sceneForClient = { ...scene };
    delete sceneForClient.videoStoryboardImage;
    delete sceneForClient.video_storyboard_image;
    if (sceneForClient.media) sceneForClient.media = stripLargeMediaQuery(sceneForClient.media);
    if (sceneForClient.videoReferenceImage) sceneForClient.videoReferenceImage = stripLargeMediaQuery(sceneForClient.videoReferenceImage);
    if (sceneForClient.video_reference_image) sceneForClient.video_reference_image = stripLargeMediaQuery(sceneForClient.video_reference_image);
    return {
      ...sceneForClient,
      ...(mediaJob ? { mediaJob } : {}),
      ...(lastSubmittedVideo ? { lastSubmittedVideo } : {}),
      mediaFileReady,
      characterIds,
      locationId,
      reviewStatus: ["approved", "needs_changes"].includes(reviewStatus) ? reviewStatus : "unreviewed",
      reviewNote,
      aiReview,
      previewUrl: mediaPath ? sceneMediaPreviewUrl(slug, scene.id, mediaPath, undefined, sceneMediaVersionToken(scene.media, mediaFile.version)) : "",
      referenceImagePreviewUrl: referenceImagePath ? sceneMediaPreviewUrl(slug, scene.id, referenceImagePath, "reference", sceneMediaVersionToken(referenceImage, referenceFile.version)) : "",
      ...(referenceImageGeneratedAt ? { referenceImageGeneratedAt } : {}),
    };
  }));

  return NextResponse.json({
    scenes: serializedScenes,
  }, { headers: { "Cache-Control": "no-store" } });
}
