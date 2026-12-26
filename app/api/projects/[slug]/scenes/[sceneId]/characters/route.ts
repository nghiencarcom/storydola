import { NextResponse } from "next/server";
import type { MediaGenerationSettings } from "../../../../../../lib/project-types";
import { chunkForScene, findProjectScene } from "../../../../../../lib/scene-store";
import { isFlowImageModel, isMuseImageModel, isPixverseV7VideoModel, isRemakeProject, novAiVideoModelOption, resolveMediaGenerationSettings, SEEDANCE_DIRECT_MAX_REFERENCE_IMAGES, shouldUseVideoLocationReference, WAN_3_VIDEO_MODEL_ID } from "../../../../../../lib/media-generation-settings";
import { getProjectOrThrow, makeActivity, markRenderStale, now, readChunkOutput, readData, saveChunkOutput, updateData } from "../../../../../../lib/server-store";
import { resolveProjectSceneVoice } from "../../../../../../lib/project-tts-voice";
import { isFlowStoryOnlyPreset } from "../../../../../../lib/story-presets";
import { sceneReferenceCharacterIds, sceneReferenceLocationId, sceneReferenceLocationIds, sceneReferencePropIds, type SceneReferenceKind } from "../../../../../../lib/scene-reference-assignments";

export const runtime = "nodejs";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export async function POST(request: Request, context: { params: Promise<{ slug: string; sceneId: string }> }) {
  const { slug, sceneId } = await context.params;
  const data = await readData();
  const project = data.projects.find((item) => item.slug === slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });
  const { scene } = await findProjectScene(project, sceneId);
  if (!scene) return NextResponse.json({ message: "Không tìm thấy cảnh." }, { status: 404 });
  const chunk = chunkForScene(project, scene);
  if (!chunk?.outputPath) return NextResponse.json({ message: "Chunk của cảnh chưa có output." }, { status: 409 });

  const body = asRecord(await request.json().catch(() => ({}))) || {};
  const requestedIds = Array.isArray(body.characterIds) ? body.characterIds.map((value) => String(value).trim()).filter(Boolean) : [];
  const characterIds = [...new Set(requestedIds)];
  const rawLocationId = String(body.locationId || "").trim();
  const requestedLocationIds = Array.isArray(body.locationIds)
    ? body.locationIds.map((value) => String(value).trim()).filter(Boolean)
    : rawLocationId ? [rawLocationId] : [];
  const locationIds = [...new Set(requestedLocationIds)];
  const locationId = locationIds[0] || "";
  const hasPropIds = Object.prototype.hasOwnProperty.call(body, "propIds");
  const propIds = hasPropIds
    ? [...new Set((Array.isArray(body.propIds) ? body.propIds : []).map((value) => String(value).trim()).filter(Boolean))]
    : undefined;
  const referenceKind: SceneReferenceKind | undefined = body.referenceKind === "image" || body.referenceKind === "video" ? body.referenceKind : undefined;
  const hasSpeakerCharacter = Object.prototype.hasOwnProperty.call(body, "speakerCharacterId");
  const speakerCharacterId = hasSpeakerCharacter ? String(body.speakerCharacterId || "").trim() : undefined;
  const currentIdsRaw = scene.character_ids ?? scene.characterIds;
  const currentCharacterIds = Array.isArray(currentIdsRaw) ? [...new Set(currentIdsRaw.map((id) => String(id).trim()).filter(Boolean))] : [];
  const currentSceneLocationId = String(scene.location_id ?? scene.locationId ?? scene.environment_id ?? scene.environmentId ?? "");
  const currentSceneLocationIds = sceneReferenceLocationIds({
    location_id: currentSceneLocationId,
    location_ids: scene.location_ids ?? scene.locationIds,
  }, "video");
  const sceneAssignmentChanged = JSON.stringify([...currentCharacterIds].sort()) !== JSON.stringify([...characterIds].sort()) || JSON.stringify([...currentSceneLocationIds].sort()) !== JSON.stringify([...locationIds].sort());
  const currentReferenceIds = referenceKind ? sceneReferenceCharacterIds(scene, referenceKind) : currentCharacterIds;
  const currentReferenceLocationIds = referenceKind ? sceneReferenceLocationIds(scene, referenceKind) : currentSceneLocationIds;
  const currentPropIds = sceneReferencePropIds(scene, referenceKind || "video");
  const nextPropIds = propIds ?? currentPropIds;
  const propAssignmentChanged = hasPropIds && JSON.stringify([...currentPropIds].sort()) !== JSON.stringify([...nextPropIds].sort());
  const selectedReferencesChanged = JSON.stringify([...currentReferenceIds].sort()) !== JSON.stringify([...characterIds].sort()) || JSON.stringify([...currentReferenceLocationIds].sort()) !== JSON.stringify([...locationIds].sort()) || propAssignmentChanged;
  const referencesChanged = referenceKind ? selectedReferencesChanged : (sceneAssignmentChanged || propAssignmentChanged);
  const assignmentsForValidation = referenceKind
    ? { ...scene, [`${referenceKind}_reference_character_ids`]: characterIds, [`${referenceKind}_reference_location_id`]: locationId, [`${referenceKind}_reference_location_ids`]: locationIds, ...(hasPropIds ? { [`${referenceKind}_reference_prop_ids`]: nextPropIds } : {}) }
    : { ...scene, character_ids: characterIds, location_id: locationId, location_ids: locationIds, ...(hasPropIds ? { prop_ids: nextPropIds } : {}) };
  const imageReferenceIds = sceneReferenceCharacterIds(assignmentsForValidation, "image");
  const imageReferenceLocationId = sceneReferenceLocationId(assignmentsForValidation, "image");
  const imageReferencePropIds = sceneReferencePropIds(assignmentsForValidation, "image");
  const videoReferenceIds = sceneReferenceCharacterIds(assignmentsForValidation, "video");
  const videoReferenceLocationIds = sceneReferenceLocationIds(assignmentsForValidation, "video");
  const videoReferencePropIds = sceneReferencePropIds(assignmentsForValidation, "video");
  const sceneSettings = asRecord(scene.mediaGeneration || scene.media_generation) as Partial<MediaGenerationSettings> | null;
  const settings = resolveMediaGenerationSettings({
    ...project.mediaGeneration,
    ...sceneSettings,
    ...(isFlowStoryOnlyPreset(project.presetId) ? { flowReferenceMode: "ingredients" as const } : {}),
  }, { remake: isRemakeProject(project) });
  const model = settings.videoModel.toLowerCase();
  const configuredLimit = Number(process.env.MAIVIDEO_VIDEO_MAX_REFERENCE_IMAGES);
  const modelLimit = settings.videoProvider === "flow" ? 10 : settings.videoProvider === "maxh3" ? 9 : settings.videoProvider === "novai" ? novAiVideoModelOption(model).maxReferenceImages || 5 : settings.videoProvider === "seedvis" ? 3 : settings.videoProvider === "seedance" || settings.videoProvider === "muse" ? SEEDANCE_DIRECT_MAX_REFERENCE_IMAGES : settings.videoProvider === "higgsfield" ? 9 : model === WAN_3_VIDEO_MODEL_ID ? 10 : isPixverseV7VideoModel(model) ? 15 : 7;
  const referenceLimit = Number.isInteger(configuredLimit) && configuredLimit > 0
    ? Math.min(modelLimit, configuredLimit)
    : modelLimit;
  const videoReferenceCount = settings.videoProvider === "flow" && settings.flowReferenceMode === "frames"
    ? 2
    : Number(settings.videoUseSceneImageReference)
      + (settings.videoUseCharacterReferences ? videoReferenceIds.length : 0)
      + (shouldUseVideoLocationReference(settings, project.presetId === "ai-drama") ? videoReferenceLocationIds.length : 0)
      + (settings.videoUsePropReferences ? videoReferencePropIds.length : 0);
  if (referencesChanged && (referenceKind === "video" || !referenceKind) && videoReferenceCount > referenceLimit) {
    const message = settings.videoProvider === "novai"
      ? `${novAiVideoModelOption(model).label} nhận tối đa ${referenceLimit} ảnh tham chiếu mỗi cảnh. Hiện đang chọn ${videoReferenceCount} ảnh.`
      : `Model ${model} nhận tối đa ${referenceLimit} ảnh tham chiếu mỗi cảnh; hiện đang chọn ${videoReferenceCount} ảnh.`;
    return NextResponse.json({ message }, { status: 400 });
  }
  const configuredImageLimit = Number(process.env.MAIVIDEO_IMAGE_MAX_REFERENCE_IMAGES);
  const imageModelLimit = isFlowImageModel(settings.imageModel) || isMuseImageModel(settings.imageModel) ? 30 : 9;
  const imageReferenceLimit = Number.isInteger(configuredImageLimit) && configuredImageLimit > 0 ? Math.min(imageModelLimit, configuredImageLimit) : imageModelLimit;
  const imageReferenceCount = (settings.imageUseCharacterReferences ? imageReferenceIds.length : 0)
    + Number(Boolean(imageReferenceLocationId))
    + (settings.imageUsePropReferences ? imageReferencePropIds.length : 0);
  if (referencesChanged && (referenceKind === "image" || !referenceKind) && imageReferenceCount > imageReferenceLimit) {
    return NextResponse.json({ message: `Model ảnh nhận tối đa ${imageReferenceLimit} ảnh tham chiếu; cần chừa 1 ảnh nếu cảnh có bối cảnh/đạo cụ.` }, { status: 400 });
  }
  const knownIds = new Set((project.characters || []).map((character) => character.id));
  if (characterIds.some((id) => !knownIds.has(id))) return NextResponse.json({ message: "Danh sách có nhân vật không thuộc project này." }, { status: 400 });
  if (speakerCharacterId && !knownIds.has(speakerCharacterId)) return NextResponse.json({ message: "Nhân vật thoại không thuộc project này." }, { status: 400 });
  const knownLocationIds = new Set((project.locations || []).map((location) => location.id));
  if (locationIds.some((id) => !knownLocationIds.has(id))) return NextResponse.json({ message: "Bối cảnh không thuộc project này." }, { status: 400 });
  const knownPropIds = new Set((project.props || []).map((prop) => prop.id));
  if (propIds && propIds.some((id) => !knownPropIds.has(id))) return NextResponse.json({ message: "Danh sách có đạo cụ không thuộc project này." }, { status: 400 });

  const saved = await updateData(async (currentData) => {
    const currentProject = getProjectOrThrow(currentData, slug);
    const currentChunk = currentProject.chunks.find((item) => item.id === chunk.id);
    if (!currentChunk?.outputPath) throw new Error("CHUNK_OUTPUT_NOT_FOUND");
    const payload = asRecord(await readChunkOutput(currentChunk));
    const rawScenes = payload && Array.isArray(payload.scenes) ? payload.scenes : [];
    const targetIndex = rawScenes.findIndex((value) => {
      const record = asRecord(value);
      return record && String(record.id || record.scene_id || "").trim() === scene.id;
    });
    if (targetIndex < 0) throw new Error("SCENE_OUTPUT_NOT_FOUND");
    let speakerAssignmentChanged = false;
    const updatedScenes = rawScenes.map((value, index) => {
      if (index !== targetIndex) return value;
      const record = asRecord(value) || {};
      const currentIdsRaw = record.character_ids ?? record.characterIds;
      const currentIds = Array.isArray(currentIdsRaw) ? currentIdsRaw.map(String) : [];
      const currentLocationId = String(record.location_id ?? record.locationId ?? "");
      const currentLocationIds = sceneReferenceLocationIds({
        location_id: currentLocationId,
        location_ids: record.location_ids ?? record.locationIds,
      }, "video");
      const sceneAssignmentChanged = !referenceKind && (JSON.stringify([...currentIds].sort()) !== JSON.stringify([...characterIds].sort()) || JSON.stringify([...currentLocationIds].sort()) !== JSON.stringify([...locationIds].sort()));
      const currentReferenceIds = referenceKind ? sceneReferenceCharacterIds(record, referenceKind) : currentIds;
      const currentReferenceLocationIds = referenceKind ? sceneReferenceLocationIds(record, referenceKind) : currentLocationIds;
      const currentRecordPropIds = sceneReferencePropIds(record, referenceKind || "video");
      const recordNextPropIds = propIds ?? currentRecordPropIds;
      const selectedPropReferencesChanged = hasPropIds && JSON.stringify([...currentRecordPropIds].sort()) !== JSON.stringify([...recordNextPropIds].sort());
      const selectedCharacterReferencesChanged = JSON.stringify([...currentReferenceIds].sort()) !== JSON.stringify([...characterIds].sort());
      const selectedLocationReferenceChanged = JSON.stringify([...currentReferenceLocationIds].sort()) !== JSON.stringify([...locationIds].sort());
      const nextRecord = referenceKind
        ? { ...record, [`${referenceKind}_reference_character_ids`]: characterIds, [`${referenceKind}_reference_location_id`]: locationId, [`${referenceKind}_reference_location_ids`]: locationIds, ...(hasPropIds ? { [`${referenceKind}_reference_prop_ids`]: recordNextPropIds } : {}) }
        : { ...record, character_ids: characterIds, location_id: locationId, location_ids: locationIds, ...(hasPropIds ? { prop_ids: recordNextPropIds, image_reference_prop_ids: recordNextPropIds, video_reference_prop_ids: recordNextPropIds } : {}) };
      const imageReferenceInputsChanged = referenceKind === "image"
        && ((settings.imageUseCharacterReferences && selectedCharacterReferencesChanged) || selectedLocationReferenceChanged || (settings.imageUsePropReferences && selectedPropReferencesChanged));
      const videoReferenceInputsChanged = referenceKind === "video"
        && ((settings.videoUseCharacterReferences && selectedCharacterReferencesChanged) || (settings.videoUseLocationReferences && selectedLocationReferenceChanged) || (settings.videoUsePropReferences && selectedPropReferencesChanged));
      const imageInputsChanged = sceneAssignmentChanged || imageReferenceInputsChanged || (!referenceKind && selectedPropReferencesChanged && settings.imageUsePropReferences);
      const videoInputsChanged = sceneAssignmentChanged || videoReferenceInputsChanged || (!referenceKind && selectedPropReferencesChanged && settings.videoUsePropReferences) || (imageReferenceInputsChanged && settings.videoUseSceneImageReference);
      const previousSpeakerId = resolveProjectSceneVoice(record, currentProject).speakerCharacterId;
      const currentMedia = asRecord(record.media);
      const currentReference = asRecord(record.videoReferenceImage || record.video_reference_image) || (currentMedia?.kind === "image" ? currentMedia : null);
      const updated: Record<string, unknown> = {
        ...nextRecord,
        ...(hasSpeakerCharacter ? { speaker_character_id: speakerCharacterId || "" } : {}),
        ...((currentMedia?.kind === "image" && imageInputsChanged || currentMedia?.kind === "video" && videoInputsChanged) ? { media: { ...currentMedia, stale: true } } : {}),
        ...(imageInputsChanged && currentReference?.kind === "image" ? { videoReferenceImage: { ...currentReference, stale: true } } : {}),
        ...(imageInputsChanged ? {
          review_status: "unreviewed",
          review_note: "",
          ai_review: { status: "pending", score: 0, summary: "Ảnh tham chiếu cảnh đã đổi; cần kiểm tra lại media.", issues: ["Media hiện tại được tạo trước khi cập nhật hồ sơ nhân vật hoặc bối cảnh."], checks: {}, createdAt: now() },
        } : {}),
      };
      const speakerChanged = hasSpeakerCharacter && previousSpeakerId !== resolveProjectSceneVoice(updated, currentProject).speakerCharacterId;
      if (speakerChanged) {
        speakerAssignmentChanged = true;
        delete updated.audio;
        delete updated.ttsVoiceId;
        delete updated.ttsVoiceName;
        delete updated.ttsVoiceLanguage;
        delete updated.tts_voice_id;
        delete updated.tts_voice_name;
        delete updated.tts_voice_language;
      }
      return updated;
    });
    const outputPath = await saveChunkOutput(slug, currentChunk.id, { ...(payload || {}), scenes: updatedScenes });
    if (speakerAssignmentChanged) {
      currentChunk.tts = { status: "idle", completed: 0, total: currentChunk.generatedScenes, failed: 0, updatedAt: now() };
      currentChunk.render = markRenderStale(currentChunk.render);
      currentProject.render = markRenderStale(currentProject.render);
    }
    currentProject.updatedAt = now();
    currentData.activities.unshift(makeActivity({
      projectSlug: slug,
      kind: "chunk",
      title: hasSpeakerCharacter
        ? `Đã lưu người thoại cho ${scene.id}`
        : referenceKind ? `Đã lưu tham chiếu ${referenceKind} cho ${scene.id}` : `Đã lưu hồ sơ cảnh cho ${scene.id}`,
      detail: `${currentChunk.id} · ${characterIds.length} nhân vật${locationIds.length ? ` · ${locationIds.length} bối cảnh` : ""}${speakerCharacterId ? " · đã gán voice theo nhân vật" : ""}`,
      status: "success",
    }));
    const updatedSceneRecord = asRecord(updatedScenes[targetIndex]) || {};
    const responseScene = { ...scene, ...updatedSceneRecord };
    if (!referenceKind) Object.assign(responseScene, { characterIds, character_ids: characterIds, locationId, location_id: locationId, locationIds, location_ids: locationIds, ...(hasPropIds ? { propIds: nextPropIds, prop_ids: nextPropIds } : {}) });
    if (hasSpeakerCharacter) Object.assign(responseScene, { speakerCharacterId: String(updatedSceneRecord.speaker_character_id || "") });
    return { outputPath, scene: responseScene };
  });

  return NextResponse.json({ ok: true, ...saved });
}
