import { access } from "node:fs/promises";
import path from "node:path";
import type { MediaGenerationSettings, SceneMediaAsset, StoryProject } from "./project-types";
import { isRemakeProject, resolveMediaGenerationSettings } from "./media-generation-settings";
import { generateMaiVideoImageForScene } from "./media-provider";
import { previousSceneContinuityReference, readProjectScenes, sceneReferenceImage, type StoredScene } from "./scene-store";
import { effectiveSceneReferenceCharacterIds, effectiveSceneReferencePropIds, sceneReferenceLocationId } from "./scene-reference-assignments";
import { saveGeneratedSceneReferenceImage } from "./scene-media-output";
import { dataPath } from "./data-directory";

type SceneRecord = StoredScene;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function referenceIsCurrent(
  reference: Record<string, unknown> | undefined,
  characterIds: string[],
  locationId: string,
  propIds: string[],
  imageModel: string,
  expectedLayout?: "single" | "storyboard",
) {
  if (!reference?.localPath || reference.stale === true) return false;
  const provider = String(reference.provider || "");
  if (provider === "prev-video-last-frame" || provider === "upload") return true;
  if (!(provider.startsWith("maivideo-image") || provider.startsWith("muse-image") || provider.startsWith("flow-image"))) return false;
  if (reference.model && reference.model !== imageModel) return false;
  const savedCharacterIds = Array.isArray(reference.referenceCharacterIds) ? reference.referenceCharacterIds.map((id) => String(id)) : [];
  const savedLocationId = typeof reference.referenceLocationId === "string" ? reference.referenceLocationId : "";
  const savedPropIds = Array.isArray(reference.referencePropIds) ? reference.referencePropIds.map((id) => String(id)) : [];
  const savedLayout = reference.sceneImageLayout === "single" ? "single" : "storyboard";
  if (expectedLayout && savedLayout !== expectedLayout) return false;
  return JSON.stringify([...savedCharacterIds].sort()) === JSON.stringify([...characterIds].sort())
    && savedLocationId === locationId
    && JSON.stringify([...savedPropIds].sort()) === JSON.stringify([...propIds].sort());
}

async function referenceFileIsAvailable(projectSlug: string, reference: Record<string, unknown>) {
  const localPath = typeof reference.localPath === "string" ? reference.localPath.trim() : "";
  if (!localPath) return false;
  const safeSlug = projectSlug.trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "project";
  const root = dataPath("media", safeSlug);
  const imagePath = path.resolve(process.cwd(), localPath);
  if (!imagePath.startsWith(`${root}${path.sep}`)) return false;
  try {
    await access(imagePath);
    return true;
  } catch {
    return false;
  }
}

export async function ensureSceneReferenceFrame({
  projectSlug,
  project,
  scene,
  mediaGeneration,
}: {
  projectSlug: string;
  project: StoryProject;
  scene: SceneRecord;
  mediaGeneration: MediaGenerationSettings;
}) {
  const settings = resolveMediaGenerationSettings(mediaGeneration, { remake: isRemakeProject(project) });
  const continuityReference = previousSceneContinuityReference(await readProjectScenes(project), scene);
  const ids = settings.imageUseCharacterReferences ? effectiveSceneReferenceCharacterIds(scene, "image", project.characters || []) : [];
  const locationId = sceneReferenceLocationId(scene, "image");
  const propIds = settings.imageUsePropReferences ? effectiveSceneReferencePropIds(scene, "image", project.props || []) : [];
  const expectedLayout: "single" | "storyboard" | undefined = project.presetId === "ai-drama"
    ? (settings.imageSingleFrame ? "single" : "storyboard")
    : undefined;
  const savedReference = asRecord(scene.videoReferenceImage || scene.video_reference_image);
  const currentImageMedia = asRecord(scene.media);
  const existing = sceneReferenceImage(scene);
  const reference = savedReference || existing || (currentImageMedia?.kind === "image" ? currentImageMedia : undefined);
  if (reference?.kind === "image" && reference.status === "ready" && referenceIsCurrent(reference, ids, locationId, propIds, settings.imageModel, expectedLayout) && await referenceFileIsAvailable(projectSlug, reference)) {
    const media = reference as unknown as SceneMediaAsset;
    if (!savedReference) {
      const saved = await saveGeneratedSceneReferenceImage({ projectSlug, sceneId: scene.id, media, mediaGeneration: settings });
      return { scene: { ...scene, ...(saved.scene as Record<string, unknown>), videoReferenceImage: media }, media, continuityReference, created: false };
    }
    return { scene: { ...scene, videoReferenceImage: media }, media, continuityReference, created: false };
  }

  const media = await generateMaiVideoImageForScene({
    projectSlug,
    chunkId: scene.chunkId,
    scene,
    characters: project.characters || [],
    locations: project.locations || [],
    props: project.props || [],
    sceneIndex: scene.sceneIndex,
    aspectRatio: project.aspectRatio,
    mediaGeneration: settings,
    presetId: project.presetId,
    contentGenre: project.contentGenre,
    secondaryGenres: project.secondaryGenres,
    storySetting: project.storySetting,
    settingNotes: project.settingNotes,
    visualStyle: project.visualStyle,
    imageStyle: project.imageStyle,
    continuityReference,
  });
  const saved = await saveGeneratedSceneReferenceImage({ projectSlug, sceneId: scene.id, media, mediaGeneration: settings });
  return {
    scene: { ...scene, ...(saved.scene as Record<string, unknown>), videoReferenceImage: media },
    media,
    continuityReference,
    created: true,
  };
}
