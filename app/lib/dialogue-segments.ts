import { normalizeEntityName } from "./entity-name";
import type { DialogueSegment, ProjectCharacter } from "./project-types";

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function firstText(record: JsonRecord, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function firstRawText(record: JsonRecord, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string") return value;
  }
  return "";
}

function numeric(record: JsonRecord, ...keys: string[]) {
  for (const key of keys) {
    if (record[key] === null || record[key] === "") continue;
    const value = Number(record[key]);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return undefined;
}

/** Keep pauses in spoken text while leaving names, timing and visual prompts alone. */
export function normalizeDialogueText(value: string) {
  if (isTemplateDialogueText(value)) return "";
  const TIME_COLON = "\uE001";
  const NUMBER_SEP = "\uE002";
  const INTERNAL_APOSTROPHE = "\uE000";
  const text = value
    .replace(/(\d{1,2})\s*:\s*(\d{2})\b/g, `$1${TIME_COLON}$2`)
    .replace(/\b(\d{1,3})((?:[.,]\d{3})+)\b/g, (match) => match.replace(/[.,]/g, NUMBER_SEP))
    .replace(/(\d)\.(\d)/g, `$1${NUMBER_SEP}$2`)
    .replace(/(\p{L})['’](?=\p{L})/gu, `$1${INTERNAL_APOSTROPHE}`)
    .replace(/[?!…。！？؟．]/gu, ".")
    .replace(/[:;，、،；：]/gu, ",")
    .replace(/[^\p{L}\p{M}\p{N}\s.,%$€£¥₫\uE000\uE001\uE002]/gu, " ")
    .replace(/\s*[.,](?:\s*[.,])*/gu, (run) => run.includes(".") ? "." : ",")
    .replace(/^[.,\s]+/u, "")
    .replace(/[^\S\n]+/gu, " ")
    .replaceAll(INTERNAL_APOSTROPHE, "'")
    .replaceAll(TIME_COLON, ":")
    .replaceAll(NUMBER_SEP, ".")
    .trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : "";
}

function textMap(value: unknown, preserveDraft = false) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .map(([language, text]) => [
      language.trim(),
      typeof text === "string" ? (preserveDraft ? text : normalizeDialogueText(text)) : "",
    ] as const)
    .filter(([language, text]) => language && (preserveDraft || text));
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function audioMap(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, audio]) => audio && typeof audio === "object" && !Array.isArray(audio))
    .map(([language, audio]) => [language.trim(), audio] as const)
    .filter(([language]) => language);
  return entries.length ? Object.fromEntries(entries) as DialogueSegment["translatedAudio"] : undefined;
}

function speakerCharacterId(record: JsonRecord, characters: ProjectCharacter[]) {
  const explicitId = firstText(record, "speakerCharacterId", "speaker_character_id");
  if (explicitId) return characters.find((character) => character.id === explicitId)?.id || "";
  const speakerName = firstText(record, "speakerName", "speaker_name", "speaker_character", "speakerCharacter", "speaker");
  const normalized = normalizeEntityName(speakerName);
  if (!normalized || ["narrator", "voiceover", "none", "n a"].includes(normalized)) return "";
  return characters.find((character) => normalizeEntityName(character.name) === normalized)?.id || "";
}

const ADDRESSEE_KEYS = ["addresseeName", "addressee_name", "addressee_character", "addresseeCharacter", "addressee", "recipient", "spoken_to", "speaking_to"] as const;
const NO_LISTENER_NAMES = new Set(["none", "n a", "nobody", "no one", "self", "myself", "himself", "herself", "monologue", "inner voice", "inner monologue", "alone", "khong ai", "doc thoai", "tu noi"]);
const CAMERA_NAMES = new Set(["camera", "the camera", "lens", "audience", "viewer", "viewers", "the audience", "khan gia", "nguoi xem", "ong kinh"]);
const GROUP_NAMES = new Set(["group", "everyone", "everybody", "all", "the group", "the crowd", "crowd", "the room", "moi nguoi", "ca nha", "tat ca", "ca nhom", "dam dong"]);
const ADDRESSEE_KINDS = new Set(["character", "none", "camera", "group", "other"]);

type AddresseeFields = Pick<DialogueSegment, "addresseeCharacterId" | "addresseeName" | "addresseeKind">;

function foldVietnamese(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Read who a line is spoken to. Distinguishes "not set" (returns {}), an on-screen character, nobody (self-talk),
 * the camera, a group, and someone/something that is not an on-screen character (phone, off-screen voice, object).
 * speakerId is used to turn "speaking to himself" into kind none.
 */
export function readAddresseeFields(record: JsonRecord, characters: ProjectCharacter[], speakerId = ""): AddresseeFields {
  const explicitKind = firstText(record, "addresseeKind", "addressee_kind").toLowerCase();
  const explicitId = firstText(record, "addresseeCharacterId", "addressee_character_id");
  const rawName = firstText(record, ...ADDRESSEE_KEYS);
  const folded = foldVietnamese(rawName);
  const normalized = normalizeEntityName(rawName);

  const byId = explicitId ? characters.find((character) => character.id === explicitId) : undefined;
  const byName = !byId && normalized ? characters.find((character) => normalizeEntityName(character.name) === normalized) : undefined;
  const matched = byId || byName;
  if (matched) {
    if (speakerId && matched.id === speakerId) return { addresseeKind: "none" };
    return { addresseeKind: "character", addresseeCharacterId: matched.id, addresseeName: matched.name };
  }
  if (explicitKind && ADDRESSEE_KINDS.has(explicitKind)) {
    if (explicitKind === "character") return rawName ? { addresseeKind: "other", addresseeName: rawName } : {};
    return { addresseeKind: explicitKind as AddresseeFields["addresseeKind"], ...(rawName && explicitKind === "other" ? { addresseeName: rawName } : {}) };
  }
  if (!rawName) return {};
  if (["narrator", "voiceover", "voice over"].includes(folded)) return {};
  if (NO_LISTENER_NAMES.has(folded)) return { addresseeKind: "none" };
  if (CAMERA_NAMES.has(folded)) return { addresseeKind: "camera" };
  if (GROUP_NAMES.has(folded)) return { addresseeKind: "group" };
  // A name that is not an on-screen character profile: off-screen person, phone, object or animal.
  return { addresseeKind: "other", addresseeName: rawName.replace(/^(?:off[- ]?screen|offscreen|phone)\s*:\s*/i, "").trim() || rawName };
}

export function hasExplicitDialogueSegments(scene: JsonRecord) {
  return Array.isArray(scene.dialogueSegments) || Array.isArray(scene.dialogue_segments);
}

/** Reject unedited sample instructions before they can be treated as spoken dialogue. */
export function isTemplateDialogueText(value: unknown) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return false;
  return /^\s*\[\s*(?:cảnh\s+\d+\s*s?\s*:|tên nhân vật\s*\]|lời thoại\b|canonical character name\b|replace with\b|placeholder\b)/i.test(text)
    || /^\s*\[[^\]]*\]\s*:\s*\[/i.test(text)
    || /^\s*\[[^\]]*(?:tối thiểu|mục tiêu|voiceover instruction|dialogue instruction|replace this)/i.test(text);
}

/** Read the new cue list, or expose a legacy scene-level line as one editable cue. */
export function readDialogueSegments(
  scene: JsonRecord,
  characters: ProjectCharacter[] = [],
  options?: { preserveDraft?: boolean },
): DialogueSegment[] {
  const preserveDraft = Boolean(options?.preserveDraft);
  const raw = Array.isArray(scene.dialogueSegments) ? scene.dialogueSegments : Array.isArray(scene.dialogue_segments) ? scene.dialogue_segments : undefined;
  if (raw) {
    return raw.map((value, index) => {
      const record = asRecord(value);
      const audio = asRecord(record.audio);
      const translations = textMap(record.translations, preserveDraft);
      const translatedAudio = audioMap(record.translatedAudio ?? record.translated_audio);
      const text = preserveDraft
        ? (typeof record.text === "string" ? record.text : firstRawText(record, "dialogue", "line", "dialogue_or_voiceover", "voiceover"))
        : normalizeDialogueText(firstText(record, "text", "dialogue", "line", "dialogue_or_voiceover", "voiceover"));
      const startMs = numeric(record, "startMs", "start_ms") ?? ((numeric(record, "start_sec", "startSec") ?? 0) * 1000);
      const endMs = numeric(record, "endMs", "end_ms") ?? ((numeric(record, "end_sec", "endSec") ?? -1) * 1000);
      const speakerId = speakerCharacterId(record, characters);
      const addressee = readAddresseeFields(record, characters, speakerId);
      const rawAddresseeName = preserveDraft && addressee.addresseeKind === "other" && typeof record.addresseeName === "string"
        ? { addresseeName: record.addresseeName }
        : {};
      return {
        id: firstText(record, "id", "segmentId", "segment_id") || `line-${index + 1}`,
        speakerCharacterId: speakerId,
        speakerName: firstText(record, "speakerName", "speaker_name", "speaker_character", "speakerCharacter", "speaker") || undefined,
        ...addressee,
        ...rawAddresseeName,
        text,
        startMs: Math.round(startMs),
        ...(endMs >= 0 ? { endMs: Math.round(endMs) } : {}),
        ...(Object.keys(audio).length ? { audio: audio as DialogueSegment["audio"] } : {}),
        ...(translations ? { translations } : {}),
        ...(translatedAudio ? { translatedAudio } : {}),
      };
    }).filter((segment) => (preserveDraft || Boolean(segment.text)) && !isTemplateDialogueText(segment.text));
  }

  const rawText = firstText(scene, "dialogue_or_voiceover", "dialogueOrVoiceover", "voiceText", "voiceover", "ttsVoice", "tts_voice");
  const text = preserveDraft ? rawText : normalizeDialogueText(rawText);
  if (!text || isTemplateDialogueText(text)) return [];
  const speakerId = speakerCharacterId(scene, characters);
  const speakerName = firstText(scene, "speaker_character", "speakerCharacter", "speaker_name", "speakerName", "speaker") || undefined;
  const audio = asRecord(scene.audio);
  return [{
    id: "line-1",
    speakerCharacterId: speakerId || undefined,
    speakerName,
    text,
    startMs: 0,
    ...(Object.keys(audio).length ? { audio: audio as DialogueSegment["audio"] } : {}),
  }];
}

export function dialogueSegmentsText(segments: DialogueSegment[]) {
  return segments.map((segment) => segment.text.trim()).filter(Boolean).join("\n");
}

export function estimateDialogueDurationMs(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(900, Math.min(14_000, Math.round(words * 360)));
}
