import { normalizeEntityName } from "./entity-name";

export type SceneReferenceKind = "image" | "video";

type SceneReferenceRecord = Record<string, unknown>;

function sceneCharacterNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return item.trim() ? [item.trim()] : [];
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const record = item as SceneReferenceRecord;
      const name = String(record.name || record.character_name || record.characterName || "").trim();
      return name ? [name] : [];
    }
    return [];
  });
}

function sceneDialogueSpeakerNames(scene: SceneReferenceRecord): string[] {
  const names: string[] = [];
  for (const key of ["speaker_character", "speakerCharacter", "speaker_name", "speakerName", "speaker"]) {
    const val = scene[key];
    if (typeof val === "string" && val.trim()) names.push(val.trim());
  }
  const cues = Array.isArray(scene.dialogue_segments)
    ? scene.dialogue_segments
    : Array.isArray(scene.dialogueSegments)
      ? scene.dialogueSegments
      : [];
  for (const cue of cues) {
    if (!cue || typeof cue !== "object" || Array.isArray(cue)) continue;
    const record = cue as SceneReferenceRecord;
    const name = String(record.speaker_character || record.speakerCharacter || record.speaker_name || record.speakerName || record.speaker || "").trim();
    if (name) names.push(name);
  }
  return names;
}

export function filterImplicitOnScreenSceneCharacters<T extends { id: string; name: string; aliases?: unknown }>(
  scene: SceneReferenceRecord,
  candidateCharacters: T[],
  explicitOverride: boolean,
): T[] {
  if (explicitOverride || candidateCharacters.length <= 1) return candidateCharacters;
  const declaredNames = [
    ...sceneCharacterNames(scene.characters),
    ...sceneCharacterNames(scene.character_names),
    ...sceneCharacterNames(scene.characterNames),
    ...sceneCharacterNames(scene.present_characters),
    ...sceneCharacterNames(scene.presentCharacters),
  ];
  const speakerNames = sceneDialogueSpeakerNames(scene);
  const onScreenNormalized = new Set(
    [...declaredNames, ...speakerNames]
      .map((name) => normalizeEntityName(name))
      .filter((name) => Boolean(name) && !["narrator", "voiceover", "none", "n a"].includes(name)),
  );
  if (declaredNames.length > 0 && onScreenNormalized.size > 0) {
    const filtered = candidateCharacters.filter((character) => {
      const aliases = Array.isArray(character.aliases) ? character.aliases : [];
      return [character.name, ...aliases]
        .map((value) => normalizeEntityName(value))
        .some((name) => Boolean(name) && onScreenNormalized.has(name));
    });
    if (filtered.length > 0) return filtered;
  }
  const visualText = normalizeEntityName(
    ["title", "scene_title", "purpose", "story_purpose", "beat_summary", "action", "visual_intent", "image_prompt", "imagePrompt", "video_prompt", "videoPrompt"]
      .map((key) => typeof scene[key] === "string" ? scene[key] as string : "")
      .join(" "),
  );
  const paddedVisualText = ` ${visualText} `;
  const visualFiltered = candidateCharacters.filter((character) => {
    const aliases = Array.isArray(character.aliases) ? character.aliases : [];
    return [character.name, ...aliases]
      .map((value) => normalizeEntityName(value))
      .some((name) => Boolean(name) && (onScreenNormalized.has(name) || (name.length >= 2 && paddedVisualText.includes(` ${name} `))));
  });
  return visualFiltered.length > 0 ? visualFiltered : candidateCharacters;
}

// Older scene outputs have one shared cast/location assignment. Treat that as
// the initial selection until a user saves independent image/video references.

function uniqueIds(value: unknown) {
  return Array.isArray(value) ? [...new Set(value.map((item) => String(item).trim()).filter(Boolean))] : undefined;
}

function sceneCharacterIds(scene: SceneReferenceRecord) {
  return uniqueIds(scene.character_ids ?? scene.characterIds) || [];
}

function sceneLocationId(scene: SceneReferenceRecord) {
  const value = scene.location_id ?? scene.locationId ?? scene.environment_id ?? scene.environmentId;
  return typeof value === "string" ? value.trim() : "";
}

function sceneLocationIds(scene: SceneReferenceRecord) {
  const list = uniqueIds(scene.location_ids ?? scene.locationIds);
  if (list) return list;
  const single = sceneLocationId(scene);
  return single ? [single] : [];
}

export function hasExplicitSceneReferenceCharacterIds(scene: SceneReferenceRecord, kind: SceneReferenceKind) {
  const prefix = kind === "image" ? "image" : "video";
  return Array.isArray(scene[`${prefix}_reference_character_ids`]) || Array.isArray(scene[`${prefix}ReferenceCharacterIds`]);
}

export function sceneReferenceCharacterIds(scene: SceneReferenceRecord, kind: SceneReferenceKind) {
  const prefix = kind === "image" ? "image" : "video";
  const explicit = uniqueIds(scene[`${prefix}_reference_character_ids`] ?? scene[`${prefix}ReferenceCharacterIds`]);
  return explicit ?? sceneCharacterIds(scene);
}

export function sceneReferenceLocationIds(scene: SceneReferenceRecord, kind: SceneReferenceKind) {
  const prefix = kind === "image" ? "image" : "video";
  const listExplicit = uniqueIds(scene[`${prefix}_reference_location_ids`] ?? scene[`${prefix}ReferenceLocationIds`]);
  if (listExplicit) return listExplicit;
  const snakeKey = `${prefix}_reference_location_id`;
  const camelKey = `${prefix}ReferenceLocationId`;
  if (Object.prototype.hasOwnProperty.call(scene, snakeKey) && typeof scene[snakeKey] === "string") {
    const value = (scene[snakeKey] as string).trim();
    return value ? [value] : [];
  }
  if (Object.prototype.hasOwnProperty.call(scene, camelKey) && typeof scene[camelKey] === "string") {
    const value = (scene[camelKey] as string).trim();
    return value ? [value] : [];
  }
  return sceneLocationIds(scene);
}

export function sceneReferenceLocationId(scene: SceneReferenceRecord, kind: SceneReferenceKind) {
  return sceneReferenceLocationIds(scene, kind)[0] || "";
}

export function effectiveSceneReferenceCharacterIds<T extends { id: string; name: string; aliases?: unknown }>(
  scene: SceneReferenceRecord,
  kind: SceneReferenceKind,
  characters: T[],
): string[] {
  const assignedIds = sceneReferenceCharacterIds(scene, kind);
  if (assignedIds.length <= 1 || hasExplicitSceneReferenceCharacterIds(scene, kind) || !characters.length) {
    return assignedIds;
  }
  const byId = new Map(characters.map((character) => [character.id, character]));
  const matched = assignedIds
    .map((id) => byId.get(id))
    .filter((character): character is T => Boolean(character));
  if (matched.length !== assignedIds.length) {
    return assignedIds;
  }
  return filterImplicitOnScreenSceneCharacters(scene, matched, false).map((character) => character.id);
}

function scenePropNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return item.trim() ? [item.trim()] : [];
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const record = item as SceneReferenceRecord;
      const name = String(record.name || record.prop_name || record.propName || "").trim();
      return name ? [name] : [];
    }
    return [];
  });
}

function scenePropIds(scene: SceneReferenceRecord) {
  return uniqueIds(scene.prop_ids ?? scene.propIds) || [];
}

export function hasExplicitSceneReferencePropIds(scene: SceneReferenceRecord, kind: SceneReferenceKind) {
  const prefix = kind === "image" ? "image" : "video";
  return Array.isArray(scene[`${prefix}_reference_prop_ids`]) || Array.isArray(scene[`${prefix}ReferencePropIds`]);
}

export function sceneReferencePropIds(scene: SceneReferenceRecord, kind: SceneReferenceKind) {
  const prefix = kind === "image" ? "image" : "video";
  const explicit = uniqueIds(scene[`${prefix}_reference_prop_ids`] ?? scene[`${prefix}ReferencePropIds`]);
  return explicit ?? scenePropIds(scene);
}

export function filterImplicitOnScreenSceneProps<T extends { id: string; name: string; aliases?: unknown }>(
  scene: SceneReferenceRecord,
  candidateProps: T[],
  explicitOverride: boolean,
): T[] {
  if (explicitOverride || candidateProps.length <= 1) return candidateProps;
  const declaredNames = [
    ...scenePropNames(scene.prop_names),
    ...scenePropNames(scene.propNames),
    ...scenePropNames(scene.important_props),
    ...scenePropNames(scene.importantProps),
    ...scenePropNames(scene.props),
  ];
  const declaredNormalized = new Set(declaredNames.map((name) => normalizeEntityName(name)).filter(Boolean));
  if (declaredNormalized.size > 0) {
    const filtered = candidateProps.filter((prop) => {
      const aliases = Array.isArray(prop.aliases) ? prop.aliases : [];
      return [prop.name, ...aliases]
        .map((value) => normalizeEntityName(value))
        .some((name) => Boolean(name) && declaredNormalized.has(name));
    });
    if (filtered.length > 0) return filtered;
  }
  const visualText = normalizeEntityName(
    ["title", "scene_title", "purpose", "story_purpose", "beat_summary", "action", "visual_intent", "image_prompt", "imagePrompt", "video_prompt", "videoPrompt", "blocking", "continuity_in", "continuity_out"]
      .map((key) => typeof scene[key] === "string" ? scene[key] as string : "")
      .join(" "),
  );
  const paddedVisualText = ` ${visualText} `;
  const visualFiltered = candidateProps.filter((prop) => {
    const aliases = Array.isArray(prop.aliases) ? prop.aliases : [];
    return [prop.name, ...aliases]
      .map((value) => normalizeEntityName(value))
      .some((name) => Boolean(name) && name.length >= 2 && paddedVisualText.includes(` ${name} `));
  });
  return visualFiltered.length > 0 ? visualFiltered : candidateProps;
}

export function effectiveSceneReferencePropIds<T extends { id: string; name: string; aliases?: unknown }>(
  scene: SceneReferenceRecord,
  kind: SceneReferenceKind,
  props: T[],
): string[] {
  const assignedIds = sceneReferencePropIds(scene, kind);
  if (assignedIds.length <= 1 || hasExplicitSceneReferencePropIds(scene, kind) || !props.length) {
    return assignedIds;
  }
  const byId = new Map(props.map((prop) => [prop.id, prop]));
  const matched = assignedIds.map((id) => byId.get(id)).filter((prop): prop is T => Boolean(prop));
  if (matched.length !== assignedIds.length) return assignedIds;
  return filterImplicitOnScreenSceneProps(scene, matched, false).map((prop) => prop.id);
}
