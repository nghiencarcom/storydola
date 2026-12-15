import { NextResponse } from "next/server";
import { readProjectScenes } from "../../../../../lib/scene-store";
import { normalizeEntityName } from "../../../../../lib/entity-name";
import type { MediaGenerationSettings, ProjectCharacter, ProjectLocation } from "../../../../../lib/project-types";
import { isHiggsfieldWanModel, isPixverseV7VideoModel, isRemakeProject, novAiVideoModelOption, resolveMediaGenerationSettings, SEEDANCE_DIRECT_MAX_REFERENCE_IMAGES, shouldUseVideoLocationReference, WAN_3_VIDEO_MODEL_ID } from "../../../../../lib/media-generation-settings";
import { isFlowStoryOnlyPreset, type StoryPresetId } from "../../../../../lib/story-presets";
import { sceneReferenceCharacterIds, sceneReferenceLocationId, sceneReferenceLocationIds } from "../../../../../lib/scene-reference-assignments";
import { getProjectOrThrow, makeActivity, markRenderStale, now, readChunkOutput, readData, saveChunkOutput, updateData } from "../../../../../lib/server-store";

export const runtime = "nodejs";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function normalizedPhrase(value: unknown) {
  return normalizeEntityName(value);
}

function sceneText(scene: Record<string, unknown>) {
  const fields = ["title", "scene_title", "purpose", "story_purpose", "beat_summary", "action", "visual_intent", "image_prompt", "imagePrompt", "video_prompt", "videoPrompt", "speaker", "speaker_name", "speakerName", "character_name", "characterName", "speaker_character", "speakerCharacter"];
  return fields.map((key) => typeof scene[key] === "string" ? scene[key] as string : "").join(" ");
}

function asNames(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return [item];
    const record = asRecord(item);
    return record ? [record.name, record.character_name, record.characterName, record.speaker].filter((name): name is string => typeof name === "string") : [];
  });
}

function sceneCharacterIds(scene: Record<string, unknown>) {
  const value = scene.character_ids ?? scene.characterIds;
  return Array.isArray(value) ? value.map(String) : [];
}

function sceneLocationId(scene: Record<string, unknown>) {
  const value = scene.location_id ?? scene.locationId ?? scene.environment_id ?? scene.environmentId;
  return typeof value === "string" ? value : "";
}

function sceneLocationIds(scene: Record<string, unknown>) {
  const raw = scene.location_ids ?? scene.locationIds;
  if (Array.isArray(raw)) {
    const ids = [...new Set(raw.map((item) => String(item).trim()).filter(Boolean))];
    if (ids.length) return ids;
  }
  const single = sceneLocationId(scene).trim();
  return single ? [single] : [];
}

function locationTokens(value: string) {
  return normalizedPhrase(value)
    .replace(/\blaboratories\b|\blaboratory\b|\blabs\b/g, "lab")
    .replace(/\bbioacoustics\b/g, "bioacoustic")
    .split(/\s+/)
    .filter((token) => token && !["the", "a", "an", "of", "in", "at", "on", "inside", "aboard", "near", "one", "cinematic", "frame", "shot", "image", "scene", "background", "location", "setting"].includes(token));
}

function hasPhrase(text: string, phrase: string) {
  return Boolean(phrase && ` ${text} `.includes(` ${phrase} `));
}

function phrasePosition(text: string, phrase: string) {
  if (!phrase) return -1;
  const idx = ` ${text} `.indexOf(` ${phrase} `);
  return idx >= 0 ? idx : -1;
}

function inferSceneCharacterIds(scene: Record<string, unknown>, characters: ProjectCharacter[]) {
  const text = normalizedPhrase(sceneText(scene));
  const paddedText = ` ${text} `;
  const dialogueCues = Array.isArray(scene.dialogue_segments)
    ? scene.dialogue_segments
    : Array.isArray(scene.dialogueSegments)
      ? scene.dialogueSegments
      : [];
  const cueSpeakers = dialogueCues
    .map((item) => asRecord(item))
    .flatMap((item) => item
      ? [item.speaker_character, item.speakerCharacter, item.speaker_name, item.speakerName, item.speaker].filter((name): name is string => typeof name === "string")
      : []);
  const explicitNames = asNames(scene.characters)
    .concat(asNames(scene.character_names), asNames(scene.characterNames), asNames(scene.present_characters), asNames(scene.presentCharacters), cueSpeakers);
  const explicit = new Set(explicitNames.map(normalizedPhrase).filter(Boolean));
  const knownIds = new Set(characters.map((character) => character.id));
  const existing = sceneCharacterIds(scene).filter((id) => knownIds.has(id));
  const matched = characters.filter((character) => {
    const aliases = Array.isArray((character as ProjectCharacter & { aliases?: unknown }).aliases) ? (character as ProjectCharacter & { aliases: unknown[] }).aliases : [];
    const names = [character.name, ...aliases].map(normalizedPhrase).filter(Boolean);
    return existing.includes(character.id) || names.some((name) => explicit.has(name) || (name.length >= 2 && paddedText.includes(` ${name} `)));
  }).map((character) => character.id);
  return [...new Set([...existing, ...matched])];
}

function inferSceneLocationIds(scene: Record<string, unknown>, locations: ProjectLocation[]): string[] {
  const knownIds = new Set(locations.map((location) => location.id));
  const existing = sceneLocationIds(scene).filter((id) => knownIds.has(id));
  const primaryValues = [scene.location_name, scene.locationName, scene.location, scene.scene_location, scene.sceneLocation, scene.setting, scene.environment, scene.background]
    .filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
  const extraLocationNames = [
    ...asNames(scene.location_names),
    ...asNames(scene.locationNames),
    ...asNames(scene.locations),
  ];
  const explicitText = normalizedPhrase(primaryValues.join(" "));
  const explicitArrayPhrases = extraLocationNames.map(normalizedPhrase).filter(Boolean);
  const videoPromptText = normalizedPhrase(typeof (scene.video_prompt ?? scene.videoPrompt) === "string" ? String(scene.video_prompt ?? scene.videoPrompt) : "");
  const allSceneText = normalizedPhrase(sceneText(scene));
  const timelineSearchText = videoPromptText || allSceneText;
  const sceneTokens = new Set(locationTokens(`${explicitText} ${explicitArrayPhrases.join(" ")} ${allSceneText}`));

  const matches = locations.map((location) => {
    const phrases = [location.name, ...(location.aliases || [])].map(normalizedPhrase).filter(Boolean);
    let score = 0;
    let earliestOffset = Number.POSITIVE_INFINITY;
    let isPrimaryExplicit = false;
    let explicitOrder = Number.POSITIVE_INFINITY;
    for (const phrase of phrases) {
      const phraseTokens = locationTokens(phrase);
      if (!phraseTokens.length) continue;
      if (explicitText === phrase || hasPhrase(explicitText, phrase)) {
        score = Math.max(score, 1400 + phraseTokens.length * 10 + phrase.length);
        isPrimaryExplicit = true;
      }
      const arrIdx = explicitArrayPhrases.findIndex((item) => item === phrase || hasPhrase(item, phrase));
      if (arrIdx >= 0) {
        score = Math.max(score, 1200 + phraseTokens.length * 10 + phrase.length);
        explicitOrder = Math.min(explicitOrder, arrIdx);
      }
      const pos = phrasePosition(timelineSearchText, phrase);
      if (pos >= 0) {
        score = Math.max(score, 1000 + phraseTokens.length * 10 + phrase.length);
        earliestOffset = Math.min(earliestOffset, pos);
      }
      const overlap = phraseTokens.filter((token) => sceneTokens.has(token)).length;
      const coverage = overlap / phraseTokens.length;
      if (overlap >= 2 && coverage >= 0.75) {
        score = Math.max(score, 650 + coverage * 100 + overlap * 5 + phrase.length / 100);
      } else if (phraseTokens.length === 1 && phraseTokens[0].length >= 8 && overlap === 1) {
        score = Math.max(score, 550 + phrase.length / 100);
      }
    }
    return { id: location.id, score, isPrimaryExplicit, explicitOrder, earliestOffset };
  }).filter((match) => match.score > 0);

  if (!matches.length) return existing;

  // Keep primary location first, then order multi-location matches by timeline appearance (or explicit array order).
  const strongMultiMatches = matches.filter((m) => m.isPrimaryExplicit || m.explicitOrder < Number.POSITIVE_INFINITY || m.score >= 1000);
  const selected = strongMultiMatches.length ? strongMultiMatches : [matches.sort((a, b) => b.score - a.score)[0]];
  selected.sort((a, b) => {
    if (a.isPrimaryExplicit !== b.isPrimaryExplicit) return a.isPrimaryExplicit ? -1 : 1;
    if (a.earliestOffset !== b.earliestOffset) return a.earliestOffset - b.earliestOffset;
    if (a.explicitOrder !== b.explicitOrder) return a.explicitOrder - b.explicitOrder;
    return b.score - a.score;
  });
  return [...new Set(selected.map((m) => m.id))];
}

function sceneVideoReferenceLimit(project: { presetId?: string; remakeJobId?: string; slug?: string; mediaGeneration?: Partial<MediaGenerationSettings> }, scene: Record<string, unknown>) {
  const sceneSettings = asRecord(scene.mediaGeneration || scene.media_generation) as Partial<MediaGenerationSettings> | null;
  const settings = resolveMediaGenerationSettings({
    ...project.mediaGeneration,
    ...sceneSettings,
    ...(isFlowStoryOnlyPreset(project.presetId as StoryPresetId | undefined) ? { flowReferenceMode: "ingredients" as const } : {}),
  }, { remake: isRemakeProject(project) });
  const model = settings.videoModel.toLowerCase();
  const configuredLimit = Number(process.env.MAIVIDEO_VIDEO_MAX_REFERENCE_IMAGES);
  const modelLimit = settings.videoProvider === "flow"
    ? 10
    : settings.videoProvider === "maxh3"
      ? 9
      : settings.videoProvider === "novai"
        ? novAiVideoModelOption(model).maxReferenceImages || 5
        : settings.videoProvider === "seedvis"
          ? 3
          : settings.videoProvider === "seedance" || settings.videoProvider === "muse"
            ? SEEDANCE_DIRECT_MAX_REFERENCE_IMAGES
            : settings.videoProvider === "higgsfield"
              ? (isHiggsfieldWanModel(model) ? 10 : 9)
              : model === WAN_3_VIDEO_MODEL_ID
                ? 10
                : isPixverseV7VideoModel(model) ? 15 : 7;
  const limit = Number.isInteger(configuredLimit) && configuredLimit > 0 ? Math.min(modelLimit, configuredLimit) : modelLimit;
  return { settings, limit };
}

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const body = await request.json().catch(() => ({})) as { sceneIds?: unknown; forceImageReferences?: unknown };
  const forceImageReferences = body.forceImageReferences === true;
  const requestedIds = Array.isArray(body.sceneIds) ? [...new Set(body.sceneIds.map((id) => String(id).trim()).filter(Boolean))] : [];
  if (!requestedIds.length) return NextResponse.json({ ok: false, message: "Chọn ít nhất một cảnh để tự gán ảnh tham chiếu." }, { status: 400 });
  const snapshot = await readData();
  if (!snapshot.projects.some((project) => project.slug === slug)) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });

  const result = await updateData(async (data) => {
    const project = getProjectOrThrow(data, slug);
    const characters = project.characters || [];
    const locations = project.locations || [];
    if (!characters.length && !locations.length) return { matchedScenes: 0, changedScenes: 0, addedAssignments: 0, matchedLocations: 0, changedLocations: 0, addedLocationAssignments: 0, unmatchedScenes: requestedIds.length, unmatchedLocationScenes: requestedIds.length };
    const allScenes = await readProjectScenes(project);
    const targets = allScenes.filter((scene) => requestedIds.includes(scene.id));
    const locationNameById = new Map(locations.map((location) => [location.id, location.name]));
    const inferredCharacters = new Map(targets.map((scene) => [scene.id, inferSceneCharacterIds(scene, characters)]));
    const inferredLocations = new Map(targets.map((scene) => [scene.id, inferSceneLocationIds(scene, locations)]));
    const nextImageCharacterIds = new Map(targets.map((scene) => [scene.id, [...new Set([...sceneReferenceCharacterIds(scene, "image"), ...(inferredCharacters.get(scene.id) || [])])]]));
    const nextImageLocationIds = new Map(targets.map((scene) => [scene.id, (inferredLocations.get(scene.id)?.[0]) || sceneReferenceLocationId(scene, "image")]));
    const nextVideoLocationIdsMap = new Map(targets.map((scene) => {
      const { settings, limit } = sceneVideoReferenceLimit(project, scene);
      const videoChars = nextImageCharacterIds.get(scene.id) || sceneReferenceCharacterIds(scene, "video");
      const rawInferred = inferredLocations.get(scene.id) || [];
      const fallbackExisting = sceneReferenceLocationIds(scene, "video");
      const candidateLocs = rawInferred.length ? rawInferred : fallbackExisting;
      if (!shouldUseVideoLocationReference(settings, project.presetId === "ai-drama")) {
        return [scene.id, candidateLocs];
      }
      const charCount = settings.videoUseCharacterReferences ? videoChars.length : 0;
      const availableLocationSlots = Math.max(1, limit - Number(settings.videoUseSceneImageReference) - charCount);
      return [scene.id, candidateLocs.slice(0, availableLocationSlots)];
    }));
    let matchedScenes = 0;
    let changedScenes = 0;
    let addedAssignments = 0;
    let matchedLocations = 0;
    let changedLocations = 0;
    let addedLocationAssignments = 0;
    let changedReferenceScenes = 0;
    let unmatchedLocationScenes = 0;
    for (const scene of targets) {
      const beforeCharacters = sceneCharacterIds(scene);
      const afterCharacters = inferredCharacters.get(scene.id) || beforeCharacters;
      const beforeLocationIds = sceneLocationIds(scene);
      const beforeLocation = beforeLocationIds[0] || "";
      const afterLocationIds = nextVideoLocationIdsMap.get(scene.id) || [];
      const afterLocation = afterLocationIds[0] || "";
      const beforeImageCharacters = sceneReferenceCharacterIds(scene, "image");
      const afterImageCharacters = nextImageCharacterIds.get(scene.id) || beforeImageCharacters;
      const beforeImageLocation = sceneReferenceLocationId(scene, "image");
      const afterImageLocation = nextImageLocationIds.get(scene.id) || beforeImageLocation;
      const beforeVideoLocationIds = sceneReferenceLocationIds(scene, "video");
      const afterVideoLocationIds = nextVideoLocationIdsMap.get(scene.id) || beforeVideoLocationIds;
      const hadExplicitVideoLocation = Object.prototype.hasOwnProperty.call(scene, "video_reference_location_ids")
        || Object.prototype.hasOwnProperty.call(scene, "videoReferenceLocationIds")
        || Object.prototype.hasOwnProperty.call(scene, "video_reference_location_id")
        || Object.prototype.hasOwnProperty.call(scene, "videoReferenceLocationId");
      const canSetImageCharacters = forceImageReferences && (afterCharacters.length > 0 || Object.prototype.hasOwnProperty.call(scene, "image_reference_character_ids") || Object.prototype.hasOwnProperty.call(scene, "imageReferenceCharacterIds"));
      const canSetImageLocation = forceImageReferences && (Boolean(afterImageLocation) || Object.prototype.hasOwnProperty.call(scene, "image_reference_location_id") || Object.prototype.hasOwnProperty.call(scene, "imageReferenceLocationId"));
      const canSetVideoLocation = forceImageReferences && project.presetId === "ai-drama" && afterVideoLocationIds.length > 0;
      if (afterCharacters.length) matchedScenes += 1;
      if (afterLocationIds.length) matchedLocations += 1;
      else unmatchedLocationScenes += 1;
      addedAssignments += afterCharacters.filter((id) => !beforeCharacters.includes(id)).length;
      const addedVideoLocs = afterVideoLocationIds.filter((id) => !beforeVideoLocationIds.includes(id)).length;
      if (addedVideoLocs > 0 || (afterLocation && afterLocation !== beforeLocation) || (afterImageLocation && afterImageLocation !== beforeImageLocation)) {
        addedLocationAssignments += Math.max(1, addedVideoLocs);
      }
      const characterChanged = JSON.stringify(afterCharacters) !== JSON.stringify(beforeCharacters);
      const imageReferenceChanged = (canSetImageCharacters && JSON.stringify(afterImageCharacters) !== JSON.stringify(beforeImageCharacters))
        || (canSetImageLocation && afterImageLocation !== beforeImageLocation);
      const videoReferenceChanged = canSetVideoLocation && (JSON.stringify(afterVideoLocationIds) !== JSON.stringify(beforeVideoLocationIds) || !hadExplicitVideoLocation);
      const locationChanged = JSON.stringify(afterLocationIds) !== JSON.stringify(beforeLocationIds) || (canSetImageLocation && afterImageLocation !== beforeImageLocation);
      if (characterChanged) changedScenes += 1;
      if (locationChanged) changedLocations += 1;
      if (characterChanged || locationChanged || imageReferenceChanged || videoReferenceChanged) changedReferenceScenes += 1;
    }

    const byChunk = new Map<string, typeof targets>();
    for (const scene of targets) {
      const group = byChunk.get(scene.chunkId) || [];
      group.push(scene);
      byChunk.set(scene.chunkId, group);
    }
    for (const [chunkId, chunkScenes] of byChunk) {
      const chunk = project.chunks.find((item) => item.id === chunkId);
      if (!chunk?.outputPath) continue;
      const payload = asRecord(await readChunkOutput(chunk));
      const rawScenes = payload && Array.isArray(payload.scenes) ? payload.scenes : [];
      const targetSet = new Set(chunkScenes.map((scene) => scene.id));
      const updatedScenes = rawScenes.map((value) => {
        const record = asRecord(value);
        const id = String(record?.id || record?.scene_id || "").trim();
        if (!record || !targetSet.has(id)) return value;
        const currentIds = sceneCharacterIds(record);
        const nextIds = inferredCharacters.get(id) || currentIds;
        const currentLocationIds = sceneLocationIds(record);
        const nextLocationIds = nextVideoLocationIdsMap.get(id) || currentLocationIds;
        const nextLocationId = nextLocationIds[0] || "";
        const nextLocationNames = nextLocationIds.map((locId) => locationNameById.get(locId)).filter((name): name is string => Boolean(name));
        const currentImageCharacterIds = sceneReferenceCharacterIds(record, "image");
        const nextImageCharacters = nextImageCharacterIds.get(id) || currentImageCharacterIds;
        const currentImageLocationId = sceneReferenceLocationId(record, "image");
        const nextImageLocationId = nextImageLocationIds.get(id) || currentImageLocationId;
        const currentVideoLocationIds = sceneReferenceLocationIds(record, "video");
        const nextVideoLocationIds = nextVideoLocationIdsMap.get(id) || currentVideoLocationIds;
        const hadExplicitVideoLocation = Object.prototype.hasOwnProperty.call(record, "video_reference_location_ids")
          || Object.prototype.hasOwnProperty.call(record, "videoReferenceLocationIds")
          || Object.prototype.hasOwnProperty.call(record, "video_reference_location_id")
          || Object.prototype.hasOwnProperty.call(record, "videoReferenceLocationId");
        const canSetImageCharacters = forceImageReferences && (nextIds.length > 0 || Object.prototype.hasOwnProperty.call(record, "image_reference_character_ids") || Object.prototype.hasOwnProperty.call(record, "imageReferenceCharacterIds"));
        const canSetImageLocation = forceImageReferences && (Boolean(nextImageLocationId) || Object.prototype.hasOwnProperty.call(record, "image_reference_location_id") || Object.prototype.hasOwnProperty.call(record, "imageReferenceLocationId"));
        const canSetVideoLocation = forceImageReferences && project.presetId === "ai-drama" && nextVideoLocationIds.length > 0;
        const imageReferenceChanged = (canSetImageCharacters && JSON.stringify(nextImageCharacters) !== JSON.stringify(currentImageCharacterIds))
          || (canSetImageLocation && nextImageLocationId !== currentImageLocationId);
        const videoReferenceChanged = canSetVideoLocation && (JSON.stringify(nextVideoLocationIds) !== JSON.stringify(currentVideoLocationIds) || !hadExplicitVideoLocation);
        const changed = JSON.stringify(currentIds) !== JSON.stringify(nextIds) || JSON.stringify(currentLocationIds) !== JSON.stringify(nextLocationIds) || imageReferenceChanged || videoReferenceChanged;
        const currentMedia = asRecord(record.media);
        const currentReference = asRecord(record.videoReferenceImage || record.video_reference_image) || (currentMedia?.kind === "image" ? currentMedia : undefined);
        const updatedRecord: Record<string, unknown> = {
          ...record,
          character_ids: nextIds,
          location_id: nextLocationId,
          location_ids: nextLocationIds,
          ...(nextLocationNames.length ? { location_names: nextLocationNames } : {}),
          ...(canSetImageCharacters ? { image_reference_character_ids: nextImageCharacters } : {}),
          ...(canSetImageLocation ? { image_reference_location_id: nextImageLocationId } : {}),
          ...(canSetVideoLocation ? { video_reference_location_id: nextVideoLocationIds[0] || "", video_reference_location_ids: nextVideoLocationIds } : {}),
          ...(nextLocationId ? { location_name: locationNameById.get(nextLocationId) || record.location_name } : {}),
          ...(changed && (currentMedia?.kind === "image" || (currentMedia?.provider && String(currentMedia.provider).startsWith("maivideo-"))) ? { media: { ...currentMedia, stale: true } } : {}),
          ...(changed && currentReference?.kind === "image" ? { videoReferenceImage: { ...currentReference, stale: true } } : {}),
          ...(changed ? { review_status: "unreviewed", review_note: "", ai_review: { status: "pending", score: 0, summary: "Ảnh tham chiếu cảnh đã đổi; cần kiểm tra lại media.", issues: ["Media hiện tại được tạo trước khi cập nhật hồ sơ nhân vật hoặc bối cảnh."], checks: {}, createdAt: now() } } : {}),
        };
        if (canSetVideoLocation) {
          delete updatedRecord.videoReferenceLocationId;
          delete updatedRecord.videoReferenceLocationIds;
        }
        return updatedRecord;
      });
      const hasChanges = chunkScenes.some((scene) => {
        const nextIds = inferredCharacters.get(scene.id) || sceneCharacterIds(scene);
        const nextLocationIds = nextVideoLocationIdsMap.get(scene.id) || sceneLocationIds(scene);
        const nextImageCharacters = nextImageCharacterIds.get(scene.id) || sceneReferenceCharacterIds(scene, "image");
        const nextImageLocationId = nextImageLocationIds.get(scene.id) || sceneReferenceLocationId(scene, "image");
        const nextVideoLocationIds = nextVideoLocationIdsMap.get(scene.id) || sceneReferenceLocationIds(scene, "video");
        const hadExplicitVideoLocation = Object.prototype.hasOwnProperty.call(scene, "video_reference_location_ids")
          || Object.prototype.hasOwnProperty.call(scene, "videoReferenceLocationIds")
          || Object.prototype.hasOwnProperty.call(scene, "video_reference_location_id")
          || Object.prototype.hasOwnProperty.call(scene, "videoReferenceLocationId");
        const canSetImageCharacters = forceImageReferences && (nextIds.length > 0 || Object.prototype.hasOwnProperty.call(scene, "image_reference_character_ids") || Object.prototype.hasOwnProperty.call(scene, "imageReferenceCharacterIds"));
        const canSetImageLocation = forceImageReferences && (Boolean(nextImageLocationId) || Object.prototype.hasOwnProperty.call(scene, "image_reference_location_id") || Object.prototype.hasOwnProperty.call(scene, "imageReferenceLocationId"));
        const canSetVideoLocation = forceImageReferences && project.presetId === "ai-drama" && nextVideoLocationIds.length > 0;
        return JSON.stringify(nextIds) !== JSON.stringify(sceneCharacterIds(scene))
          || JSON.stringify(nextLocationIds) !== JSON.stringify(sceneLocationIds(scene))
          || (canSetImageCharacters && JSON.stringify(nextImageCharacters) !== JSON.stringify(sceneReferenceCharacterIds(scene, "image")))
          || (canSetImageLocation && nextImageLocationId !== sceneReferenceLocationId(scene, "image"))
          || (canSetVideoLocation && (JSON.stringify(nextVideoLocationIds) !== JSON.stringify(sceneReferenceLocationIds(scene, "video")) || !hadExplicitVideoLocation));
      });
      if (hasChanges) {
        chunk.outputPath = await saveChunkOutput(slug, chunkId, { ...(payload || {}), scenes: updatedScenes });
        chunk.render = markRenderStale(chunk.render);
        project.render = markRenderStale(project.render);
      }
    }
    if (changedReferenceScenes) {
      project.updatedAt = now();
      data.activities.unshift(makeActivity({ projectSlug: slug, kind: "chunk", title: "Đã tự gán hồ sơ tham chiếu cho cảnh", detail: `${changedReferenceScenes} cảnh · ${addedAssignments} lượt nhân vật · ${addedLocationAssignments} lượt bối cảnh`, status: "success" }));
    }
    return { matchedScenes, changedScenes, changedReferenceScenes, addedAssignments, matchedLocations, changedLocations, addedLocationAssignments, unmatchedScenes: Math.max(0, requestedIds.length - Math.max(matchedScenes, matchedLocations)), unmatchedLocationScenes };
  });
  return NextResponse.json({ ok: true, ...result });
}
