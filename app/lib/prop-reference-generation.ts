import { withProviderSubmissionCheckpoint } from "./provider-submission-checkpoint";
import type { MediaGenerationSettings } from "./project-types";
import { generateMaiVideoProfileImage } from "./media-provider";
import { makeActivity, now, readDataForUser, updateDataForUser } from "./server-store";

// Share one request per user/project/prop even when many scene workers need it.
const runtime = globalThis as typeof globalThis & { __propReferenceTasks?: Map<string, Promise<void>> };
const tasks = runtime.__propReferenceTasks ||= new Map<string, Promise<void>>();

export function ensurePropReference(userId: string, slug: string, propId: string, providerAuthToken = "", mediaGeneration?: Partial<MediaGenerationSettings>) {
  const key = `${userId}:${slug}:${propId}`;
  const active = tasks.get(key);
  if (active) return active;
  const task = generate(userId, slug, propId, providerAuthToken, mediaGeneration).finally(() => tasks.delete(key));
  tasks.set(key, task);
  return task;
}

async function generate(userId: string, slug: string, propId: string, providerAuthToken: string, mediaGeneration?: Partial<MediaGenerationSettings>) {
  const data = await readDataForUser(userId);
  const project = data.projects.find((p) => p.slug === slug);
  const prop = project?.props?.find((p) => p.id === propId);
  if (!project || !prop) throw new Error("PROP_NOT_FOUND");
  if (prop.referenceImagePath) return;
  const settings = prop.imageGeneration?.jobId && prop.imageGeneration.mediaGeneration
    ? prop.imageGeneration.mediaGeneration
    : { ...project.mediaGeneration, ...mediaGeneration };
  await updateDataForUser(userId, (data) => {
    const target = data.projects.find((p) => p.slug === slug)?.props?.find((p) => p.id === propId);
    if (target) target.imageGeneration = { status: "running", jobId: target.imageGeneration?.jobId, mediaGeneration: settings, updatedAt: now() };
  });
  try {
    const image = await withProviderSubmissionCheckpoint(async () => {}, () => generateMaiVideoProfileImage({
      userId,
      projectSlug: slug,
      profileKind: "props",
      profileId: propId,
      prompt: prop.imagePrompt || prop.description,
      propCategory: prop.category,
      propScaleNote: prop.scaleNote,
      aspectRatio: project.aspectRatio,
      mediaGeneration: settings,
      providerAuthToken,
      contentGenre: project.contentGenre,
      secondaryGenres: project.secondaryGenres,
      storySetting: project.storySetting,
      settingNotes: project.settingNotes,
      visualStyle: project.visualStyle,
      imageStyle: project.imageStyle,
      existingJobId: prop.imageGeneration?.jobId,
      onJobCreated: async (jobId) => {
        await updateDataForUser(userId, (data) => {
          const target = data.projects.find((p) => p.slug === slug)?.props?.find((p) => p.id === propId);
          if (target) target.imageGeneration = { status: "running", jobId, mediaGeneration: settings, updatedAt: now() };
        });
      },
    }));
    if (!image.localPath) throw new Error("Provider không trả về file ảnh đạo cụ.");
    await updateDataForUser(userId, (data) => {
      const target = data.projects.find((p) => p.slug === slug)?.props?.find((p) => p.id === propId);
      if (!target || target.referenceImagePath) return;
      target.referenceImagePath = image.localPath!;
      target.referenceImageName = `${target.name}-ai.png`;
      target.referenceImageMimeType = "image/png";
      target.imageGeneration = { status: "ready", updatedAt: now() };
      target.updatedAt = now();
    });
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : String(cause);
    await updateDataForUser(userId, (data) => {
      const target = data.projects.find((p) => p.slug === slug)?.props?.find((p) => p.id === propId);
      if (target && !target.referenceImagePath) target.imageGeneration = { status: "failed", jobId: target.imageGeneration?.jobId, mediaGeneration: settings, error, updatedAt: now() };
      data.activities.unshift(makeActivity({ projectSlug: slug, kind: "project", title: "Không tạo được ảnh đạo cụ", detail: `${prop.name}: ${error}`, status: "error" }));
    });
    throw cause;
  }
}
