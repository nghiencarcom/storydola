"use client";

import type { VideoPromptCompactionReport } from "../lib/video-prompt-compaction";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isFlowStoryOnlyPreset, STORY_PRESETS } from "../lib/story-presets";
import { useProjects } from "../lib/project-store";
import { FALLBACK_VIDEO_LANGUAGES, voiceLanguageLabel, type OmniVoiceCatalog, type OmniVoiceOption } from "../lib/omnivoice";
import { DEFAULT_RENDER_SETTINGS, normalizeRenderSettings } from "../lib/render-effects";
import { DEFAULT_MEDIA_GENERATION_SETTINGS, IMAGE_DETAIL_LEVEL_LABELS, PROP_CATEGORY_LABELS, type DialogueSegment, type ImageGenerationModelOption, type MediaGenerationSettings, type MediaModelCatalog, type ProjectCharacter, type ProjectLocation, type ProjectProp, type PropCategory, type RenderSettings, type SceneAiReview, type SceneMediaJob, type ShortHighlightAudioMode, type ShortHighlightFramingMode, type StoryProject, type ThumbnailImageAsset, type VideoGenerationModelOption, type VideoPublishingSet } from "../lib/project-types";
import { availableImageModels as filterAvailableImageModels, DEFAULT_FLOW_VIDEO_DURATION_SEC, DEFAULT_FLOW_VIDEO_MODEL_ID, DEFAULT_MUSE_VIDEO_MODEL_ID, DEFAULT_SEEDANCE_VIDEO_MODEL_ID, HIGGSFIELD_HAPPY_WAN_MODEL_ID, imageDetailLevelsForModel, imageModelDisplayName, isFlowImageModel, isHiggsfieldMagi2Model, isMuseImageModel, isPixverseVideoSettings, isRemakeProject, isTemporarilyHiddenMaiVideoSeedance25, isVideoOffPeakRequired, MAXH3_MINIMAX_H3_MAX_MODEL_ID, normalizeVideoDuration, NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID, novAiVideoModelHelpText, preferredImageDetailLevel, preferredVideoQuality, resolveMediaGenerationSettings, resolveSceneMediaSettingsWithExplicitBatch, SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID, SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_LABEL, videoDurationBoundsForModel, videoDurationOptions, videoModelAvailabilityForQuality, videoModelAvailabilityWarning, videoModelDisplayName, videoModelOptionDisplayLabel, videoQualitiesForModel, videoQualityOptionDisplayLabel, visibleVideoModels } from "../lib/media-generation-settings";
import { estimateDialogueDurationMs, hasExplicitDialogueSegments, isTemplateDialogueText, readDialogueSegments } from "../lib/dialogue-segments";
import { evaluateDialogueSpeechRate } from "../lib/speech-rate";
import { useSeedanceAccounts } from "../lib/seedance-accounts-client";
import { isTemplateEntityName, normalizeEntityName } from "../lib/entity-name";
import { contentGenresLabel, storySettingLabel } from "../lib/content-genres";
import { characterReferencePrompt, locationReferencePrompt, propReferencePrompt, PROFILE_REFERENCE_ASPECT_RATIO } from "../lib/ai-drama-reference-prompts";
import { evaluateAiDramaEpisodeReadiness, selectBatchRenderableEpisodes, type AiDramaEpisodeReadiness } from "../lib/ai-drama-video-readiness";
import type { VideoPreflightReport } from "../lib/ai-drama-video-preflight";
import { effectiveSceneReferenceCharacterIds, effectiveSceneReferencePropIds, sceneReferenceCharacterIds, sceneReferenceLocationId, sceneReferenceLocationIds, sceneReferencePropIds, type SceneReferenceKind } from "../lib/scene-reference-assignments";
import { sanitizeDramaVisualPrompt } from "../lib/visual-prompt-safety";
import { formatSubmittedVideoCompletion, resolveLastSubmittedSceneVideo, submittedVideoModelDisplayName, type LastSubmittedSceneVideo } from "../lib/scene-submitted-video";
import { MAX_SCENE_MEDIA_UPLOAD_BYTES } from "../lib/scene-media-upload-config";
import { shouldChunkSceneMediaFile, uploadSceneMediaInChunks } from "../lib/scene-media-upload-client";
import { createEpisodeScriptTemplate } from "../lib/project-script-templates";
import {
  formatThumbnailTitleDisplay,
  normalizeThumbnailMovieTitle,
  resolveDefaultThumbnailMovieTitle,
  resolveThumbnailEpisodeNumber,
} from "../lib/project-publishing-package";
import { ShortDramaStudio } from "./short-drama-studio";
import { LocalFileButton } from "./local-file-button";
import { Icon } from "./ui-icon";

type SceneMediaPreview = {
  kind?: "image" | "video";
  provider?: string;
  status?: "ready" | "failed";
  stale?: boolean;
  model?: string;
  quality?: string;
  durationSec?: number;
  query?: string;
  sourceUrl?: string;
  localPath?: string;
  generatedAt?: string;
  referenceCharacterIds?: string[];
  referenceLocationId?: string;
  referencePropIds?: string[];
  sceneImageLayout?: "storyboard" | "single";
  error?: string;
};

type SceneMediaJobPreview = Pick<SceneMediaJob, "id" | "sceneId" | "chunkId" | "sceneIndex" | "kind" | "status" | "attempt" | "createdAt" | "updatedAt" | "startedAt" | "finishedAt" | "error" | "provider" | "stage" | "submittedPrompt"> & {
  maxAttempts?: number;
  hasProviderJobId?: boolean;
  mediaGeneration?: Pick<Partial<MediaGenerationSettings>, "videoProvider" | "videoModel" | "videoQuality">;
};

type SceneReviewStatus = "unreviewed" | "approved" | "needs_changes";
type SceneReviewFilter = "all" | SceneReviewStatus;
type SceneMediaFilter = "all" | "ready" | "missing" | "ai" | "stock";
type SceneAiReviewStatus = "pending" | "passed" | "needs_changes" | "error";
type SceneAiReviewFilter = "all" | SceneAiReviewStatus;

type ScenePreview = Record<string, unknown> & {
  id: string;
  chunkId: string;
  sceneIndex: number;
  characterIds?: string[];
  locationId?: string;
  previewUrl?: string;
  referenceImagePreviewUrl?: string;
  referenceImageGeneratedAt?: string;
  videoReferenceImage?: SceneMediaPreview;
  media?: SceneMediaPreview;
  mediaFileReady?: boolean;
  mediaJob?: SceneMediaJobPreview;
  lastSubmittedVideo?: LastSubmittedSceneVideo;
  flowFrameEndSceneId?: string;
  reviewStatus?: SceneReviewStatus;
  reviewNote?: string;
  aiReview?: SceneAiReview;
};

type SceneVideoPromptPreview = {
  compaction?: VideoPromptCompactionReport;
  preflight?: VideoPreflightReport;
  prompt: string;
  promptLength: number;
  provider: string;
  model: string;
  dialogueCueCount: number;
  dialogueIncluded: boolean;
};

type SceneVideoPromptPreviewState = {
  loading?: boolean;
  error?: string;
  result?: SceneVideoPromptPreview;
};

const sceneMediaPollFields = [
  "media",
  "mediaFileReady",
  "mediaFallback",
  "media_fallback",
  "mediaJob",
  "lastSubmittedVideo",
  "videoReferenceImage",
  "video_reference_image",
  "previewUrl",
  "referenceImagePreviewUrl",
  "referenceImageGeneratedAt",
  "reviewStatus",
  "reviewNote",
  "aiReview",
] as const;

/** Summary of provider-side cancellation shown after cancelling jobs, e.g. " (đã xoá 2 job trên server API, 3 job đã chạy, không huỷ được)". */
function remoteCancelNote(payload: { remoteCancelledCount?: unknown; remoteFailedCount?: unknown; remoteAlreadyRunningCount?: unknown }) {
  const cancelled = Number(payload.remoteCancelledCount) || 0;
  const failed = Number(payload.remoteFailedCount) || 0;
  const running = Number(payload.remoteAlreadyRunningCount) || 0;
  const parts = [
    cancelled > 0 ? `đã xoá ${cancelled} job trên server API` : "",
    running > 0 ? `${running} job đã chạy, không huỷ được` : "",
    failed > 0 ? `chưa xoá được ${failed} job trên server API` : "",
  ].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

function mergePolledSceneMedia(current: ScenePreview[], incoming: ScenePreview[]) {
  let changed = current.length !== incoming.length
    || current.some((scene, index) => scene.id !== incoming[index]?.id);
  const currentById = new Map(current.map((scene) => [scene.id, scene]));
  const merged = incoming.map((next) => {
    const previous = currentById.get(next.id);
    if (!previous) {
      changed = true;
      return next;
    }
    let sceneChanged = false;
    for (const field of sceneMediaPollFields) {
      if (JSON.stringify(previous[field]) !== JSON.stringify(next[field])) {
        sceneChanged = true;
        break;
      }
    }
    if (!sceneChanged) return previous;
    changed = true;
    const refreshedMediaState = Object.fromEntries(sceneMediaPollFields.map((field) => [field, next[field]]));
    return { ...previous, ...refreshedMediaState };
  });
  return changed ? merged : current;
}

type MaiVideoImagePreview = {
  id: string;
  name: string;
  fileName: string;
  previewUrl: string;
  source: string;
};

function LazySceneVideoPreview({
  src,
  durationSec,
  label,
  beforeToggle,
  afterToggle,
}: {
  src: string;
  durationSec: number;
  label: string;
  beforeToggle?: ReactNode;
  afterToggle?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="ai-drama-scene-video-links">
        {beforeToggle}
        <button
          type="button"
          className="ai-drama-scene-video-toggle"
          aria-expanded={open}
          onClick={(event) => {
            event.stopPropagation();
            setOpen((current) => !current);
          }}
        >
          <span className="ai-drama-scene-video-toggle-caret" aria-hidden="true">{open ? "▼" : "▶"}</span>
          <span>Xem trước tại đây · {durationSec}s</span>
        </button>
        {afterToggle}
      </div>
      {open ? (
        <video key={src} src={src} controls preload="metadata" aria-label={label}>
          Trình duyệt không hỗ trợ phát video.
        </video>
      ) : null}
    </>
  );
}

function previewWordsWithLimit(text: string, maxWords: number): { preview: string; totalWords: number; truncated: boolean } {
  const trimmed = text.trim();
  if (!trimmed) return { preview: "", totalWords: 0, truncated: false };
  let words = 0;
  let cutIndex = trimmed.length;
  const wordPattern = /\S+/g;
  for (let match = wordPattern.exec(trimmed); match; match = wordPattern.exec(trimmed)) {
    words += 1;
    if (words === maxWords) cutIndex = match.index + match[0].length;
  }
  if (words <= maxWords) return { preview: text, totalWords: words, truncated: false };
  return { preview: `${trimmed.slice(0, cutIndex)}…`, totalWords: words, truncated: true };
}

function ExpandableVideoPrompt({ text, maxWords = 250 }: { text: string; maxWords?: number }) {
  const [expanded, setExpanded] = useState(false);
  const { preview, totalWords, truncated } = useMemo(
    () => previewWordsWithLimit(text, maxWords),
    [text, maxWords],
  );
  if (!text.trim()) return <strong>Chưa có prompt video</strong>;
  if (!truncated) return <strong>{text}</strong>;
  const remainingWords = totalWords - maxWords;
  return (
    <>
      <strong>{expanded ? text : preview}</strong>
      <button
        type="button"
        className="secondary-button compact"
        style={{ alignSelf: "flex-start", marginTop: "0.25rem" }}
        aria-expanded={expanded}
        onClick={(event) => {
          event.stopPropagation();
          setExpanded((current) => !current);
        }}
      >
        {expanded
          ? "Thu gọn prompt"
          : `Mở rộng prompt (+${remainingWords.toLocaleString("vi-VN")} từ · ${text.length.toLocaleString("vi-VN")} ký tự)`}
      </button>
    </>
  );
}

function LazySubmittedVideoPromptDetails({
  prompt,
  modelLabel,
  completedAt,
  sceneVideoPrompt,
}: {
  prompt: string;
  modelLabel: string;
  completedAt?: string;
  sceneVideoPrompt: string;
}) {
  const [open, setOpen] = useState(false);
  const completionInfo = useMemo(
    () => formatSubmittedVideoCompletion(completedAt),
    [completedAt],
  );
  const apiPromptHasCurrentScenePrompt = useMemo(() => {
    if (!open) return true;
    const normalizedSceneVideoPrompt = normalizePromptForComparison(sanitizeDramaVisualPrompt(sceneVideoPrompt));
    return Boolean(normalizedSceneVideoPrompt && normalizePromptForComparison(prompt).includes(normalizedSceneVideoPrompt));
  }, [open, prompt, sceneVideoPrompt]);

  return (
    <details
      className="ai-drama-api-video-prompt ai-drama-submitted-video-prompt"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="ai-drama-submitted-video-prompt-summary">
        <span
          className="ai-drama-submitted-video-prompt-title"
          title={`Prompt của lần gửi gần nhất · ${prompt.length.toLocaleString("vi-VN")} ký tự`}
        >
          Prompt của lần gửi gần nhất · {prompt.length.toLocaleString("vi-VN")} ký tự
        </span>
        {(modelLabel || completionInfo) && (
          <span className="ai-drama-submitted-video-meta">
            {modelLabel && (
              <span className="ai-drama-submitted-video-model" title={`Model tạo video lần gửi gần nhất: ${modelLabel}`}>
                {modelLabel}
              </span>
            )}
            {completionInfo && (
              <span className="ai-drama-submitted-video-completed" title={completionInfo.title}>
                {completionInfo.label}
              </span>
            )}
          </span>
        )}
      </summary>
      {open ? (
        <>
          {!apiPromptHasCurrentScenePrompt && (
            <small className="scene-stale-reference-note" role="status">
              Prompt lần trước khác prompt cảnh đang hiển thị; hãy mở phần xem trước để kiểm tra payload hiện tại.
            </small>
          )}
          <pre>{prompt}</pre>
        </>
      ) : null}
    </details>
  );
}

function profileThumbnailUrl(slug: string, kind: "characters" | "locations" | "props", id: string, version?: string) {
  const base = `/api/projects/${encodeURIComponent(slug)}/${kind}/${encodeURIComponent(id)}/image?thumbnail=1`;
  return version ? `${base}&v=${encodeURIComponent(version)}` : base;
}

function LazyDetails({
  className,
  summary,
  children,
  onClick,
  onKeyDown,
}: {
  className?: string;
  summary: React.ReactNode;
  children: () => React.ReactNode;
  onClick?: React.MouseEventHandler<HTMLDetailsElement>;
  onKeyDown?: React.KeyboardEventHandler<HTMLDetailsElement>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className={className}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {summary}
      {open ? children() : null}
    </details>
  );
}

const BATCH_TTS_EPISODE_CONCURRENCY = 5;

async function forEachConcurrent<T>(items: T[], concurrency: number, task: (item: T, index: number) => Promise<void>) {
  let nextIndex = 0;
  const workerCount = Math.min(items.length, Math.max(1, Math.floor(concurrency)));
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      await task(items[index], index);
    }
  }));
}

function sceneText(scene: ScenePreview, ...keys: string[]) {
  for (const key of keys) {
    const value = scene[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function isUneditedLegacyEpisodeTemplateDraft(value: string, target: { id: string; sceneStart: number; sceneEnd: number }) {
  try {
    const payload = JSON.parse(value) as Record<string, unknown>;
    if (payload.schema !== "scene-script.v1" || String(payload.chunk_id || "").toUpperCase() !== target.id.toUpperCase()) return false;
    if (typeof payload.camera_combo_guidance !== "string" || !payload.camera_combo_guidance.includes("CAMERA COMBO LIBRARY")) return false;
    if (!isTemplateEntityName(payload.episode_title) || !isTemplateEntityName(payload.chunk_summary)) return false;

    const hooks = payload.episode_hooks && typeof payload.episode_hooks === "object" && !Array.isArray(payload.episode_hooks)
      ? payload.episode_hooks as Record<string, unknown>
      : {};
    if (![hooks.opening_hook, hooks.turning_point, hooks.end_hook].every(isTemplateEntityName)) return false;
    if (hooks.episode_payoff !== undefined && !isTemplateEntityName(hooks.episode_payoff)) return false;

    const biblesAreUnedited = (value: unknown) => Array.isArray(value) && value.every((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      const profile = item as Record<string, unknown>;
      return isTemplateEntityName(profile.name)
        && isTemplateEntityName(profile.description)
        && isTemplateEntityName(profile.image_prompt ?? profile.imagePrompt);
    });
    if (!biblesAreUnedited(payload.character_bible) || !biblesAreUnedited(payload.location_bible)) return false;

    const scenes = Array.isArray(payload.scenes) ? payload.scenes : [];
    const expectedCount = target.sceneEnd - target.sceneStart + 1;
    if (scenes.length !== expectedCount || expectedCount < 1) return false;
    return scenes.every((value, index) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      const scene = value as Record<string, unknown>;
      const expectedId = `S${String(target.sceneStart + index).padStart(3, "0")}`;
      const characters = Array.isArray(scene.characters) ? scene.characters : [];
      const dialogueSegments = Array.isArray(scene.dialogue_segments) ? scene.dialogue_segments : [];
      const dialogueSegmentsAreTemplate = dialogueSegments.every((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return false;
        const segment = item as Record<string, unknown>;
        return isTemplateEntityName(segment.speaker_character ?? segment.speakerName)
          && isTemplateDialogueText(segment.text);
      });
      return String(scene.id || "").toUpperCase() === expectedId
        && isTemplateEntityName(scene.purpose)
        && isTemplateEntityName(scene.beat_summary)
        && isTemplateDialogueText(scene.dialogue_or_voiceover)
        && isTemplateEntityName(scene.image_prompt)
        && isTemplateEntityName(scene.location_name)
        && isTemplateEntityName(scene.location_description)
        && characters.length > 0
        && characters.every(isTemplateEntityName)
        && dialogueSegmentsAreTemplate;
    });
  } catch {
    return false;
  }
}

function sceneLocationName(scene: ScenePreview) {
  const explicit = sceneText(scene, "location_name", "locationName", "location", "environment_name", "environmentName");
  if (explicit) return isTemplateEntityName(explicit) ? "" : explicit;
  const prompt = sceneText(scene, "image_prompt", "imagePrompt");
  const match = prompt.match(/^\s*(?:one|a|an)\s+(?:[\w-]+\s+){0,3}(?:frame|shot|image)\s+(?:in|at|on|inside|aboard)\s+([^:;!?]+)/i);
  if (!match) return "";
  const inferred = match[1]
    .replace(/\s+(?:as|while|where|when|during|before|after|at the moment)\b[\s\S]*$/i, "")
    .replace(/^(?:the|a|an)\s+/i, "")
    .replace(/[’']s(?=\s|$)/g, "")
    .trim()
    .replace(/[.,;:!?]+$/, "") || "";
  return /^\d+(?:\.\d+)?\s*(?:s|sec|secs|second|seconds)?$/i.test(inferred) ? "" : inferred;
}

function sceneCharacterIds(scene: ScenePreview) {
  const raw = scene.characterIds || scene.character_ids;
  return Array.isArray(raw) ? [...new Set(raw.map((id) => String(id)))] : [];
}

function sceneSpeakerCharacterId(scene: ScenePreview | undefined, characters: ProjectCharacter[]) {
  if (!scene) return "";
  const hasExplicitId = Object.prototype.hasOwnProperty.call(scene, "speakerCharacterId") || Object.prototype.hasOwnProperty.call(scene, "speaker_character_id");
  if (hasExplicitId) {
    const explicitId = String(scene.speakerCharacterId || scene.speaker_character_id || "").trim();
    return characters.some((character) => character.id === explicitId) ? explicitId : "";
  }
  const speaker = sceneText(scene, "speaker_character", "speakerCharacter", "speaker_name", "speakerName", "speaker");
  const normalizedSpeaker = normalizeEntityName(speaker);
  if (speaker && !["narrator", "voiceover", "none", "n a"].includes(normalizedSpeaker)) {
    const matched = normalizedSpeaker ? characters.find((character) => normalizeEntityName(character.name) === normalizedSpeaker) : undefined;
    if (matched) return matched.id;
  }
  const assigned = sceneCharacterIds(scene);
  return assigned.length === 1 && characters.some((character) => character.id === assigned[0]) ? assigned[0] : "";
}

function sceneLocationId(scene?: ScenePreview) {
  const value = scene?.locationId || scene?.location_id || scene?.environment_id || scene?.environmentId;
  return typeof value === "string" ? value : "";
}

function sceneReferenceMedia(scene?: ScenePreview) {
  const saved = scene?.videoReferenceImage || scene?.video_reference_image;
  const savedRecord = saved && typeof saved === "object" && !Array.isArray(saved) ? saved as SceneMediaPreview : undefined;
  const media = scene?.media?.kind === "image" ? scene.media : undefined;
  const candidates = [savedRecord, media].filter((candidate): candidate is SceneMediaPreview => Boolean(candidate && candidate.kind === "image" && candidate.status === "ready"));
  return candidates.find((candidate) => !candidate.stale) || candidates[0] || savedRecord || media;
}

function formatSceneImageCreatedAt(createdAt?: string): { label: string; title: string } | null {
  const trimmed = typeof createdAt === "string" ? createdAt.trim() : "";
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (!Number.isFinite(parsed.getTime())) return null;
  const hh = String(parsed.getHours()).padStart(2, "0");
  const mm = String(parsed.getMinutes()).padStart(2, "0");
  const dd = String(parsed.getDate()).padStart(2, "0");
  const mo = String(parsed.getMonth() + 1).padStart(2, "0");
  return {
    label: `${hh}:${mm} ${dd}/${mo}`,
    title: `Tạo ảnh lúc ${parsed.toLocaleString("vi-VN")}`,
  };
}

async function clipboardPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type.toLowerCase() === "image/png") return blob;
  if (typeof createImageBitmap !== "function") throw new Error("Trình duyệt không chuyển được ảnh tham chiếu sang PNG để copy.");
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Không thể chuẩn bị ảnh tham chiếu để copy.");
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((png) => png ? resolve(png) : reject(new Error("Không thể mã hóa ảnh tham chiếu thành PNG.")), "image/png");
    });
  } finally {
    bitmap.close();
  }
}

function sceneAudioRecord(scene?: ScenePreview) {
  return scene?.audio && typeof scene.audio === "object" && !Array.isArray(scene.audio)
    ? scene.audio as Record<string, unknown>
    : {};
}

function sceneDialogueSegments(scene: ScenePreview, characters: ProjectCharacter[], preserveDraft = true) {
  return readDialogueSegments(scene, characters, { preserveDraft });
}

type SceneTimelineRow = {
  kind: "dialogue" | "gap";
  startSec: number;
  endSec: number;
  segment?: DialogueSegment;
};

function sceneTimelineRows(scene: ScenePreview, segments: DialogueSegment[]): SceneTimelineRow[] {
  const durationSec = sceneDurationSeconds(scene);
  const rows: SceneTimelineRow[] = [];
  let cursor = 0;
  for (const segment of segments) {
    const startSec = Math.max(0, Math.min(durationSec, segment.startMs / 1000));
    const inferredEnd = (segment.endMs ?? segment.startMs + estimateDialogueDurationMs(segment.text)) / 1000;
    const endSec = Math.max(startSec, Math.min(durationSec, inferredEnd));
    if (startSec > cursor + 0.01) rows.push({ kind: "gap", startSec: cursor, endSec: startSec });
    if (endSec > startSec) rows.push({ kind: "dialogue", startSec, endSec, segment });
    cursor = Math.max(cursor, endSec);
  }
  if (cursor < durationSec - 0.01) rows.push({ kind: "gap", startSec: cursor, endSec: durationSec });
  if (!rows.length) rows.push({ kind: "gap", startSec: 0, endSec: durationSec });
  return rows;
}

function profileImagePrompt(
  profile: { name: string; imagePrompt?: string; description?: string; category?: PropCategory; scaleNote?: string },
  kind: "characters" | "locations" | "props",
  imageStyle?: string,
) {
  const prompt = profile.imagePrompt?.trim() || profile.description?.trim() || "";
  if (kind === "characters") return characterReferencePrompt(profile.name, prompt, PROFILE_REFERENCE_ASPECT_RATIO, { imageStyle });
  if (kind === "props") return propReferencePrompt(profile.name, prompt, PROFILE_REFERENCE_ASPECT_RATIO, { imageStyle, category: profile.category, scaleNote: profile.scaleNote });
  return locationReferencePrompt(profile.name, prompt);
}

function sceneNeedsDialogueExtraction(scene: ScenePreview) {
  return !hasExplicitDialogueSegments(scene) && Boolean(sceneText(scene, "dialogue_or_voiceover", "dialogueOrVoiceover", "voiceText", "voiceover", "ttsVoice", "tts_voice"));
}

function sceneScriptCharacterNames(scene: ScenePreview) {
  const raw = scene.characters || scene.character_names || scene.characterNames;
  const names = Array.isArray(raw) ? raw.map((value) => {
    if (typeof value === "string") return value.trim();
    if (!value || typeof value !== "object" || Array.isArray(value)) return "";
    const record = value as Record<string, unknown>;
    return String(record.name || record.character_name || record.characterName || "").trim();
  }) : [];
  const speaker = sceneText(scene, "speaker_character", "speakerCharacter", "speaker_name", "speakerName", "speaker");
  return [...new Set([...names, speaker].filter((name) => name && !isTemplateEntityName(name) && !["narrator", "voiceover", "none", "n a"].includes(normalizeEntityName(name))))];
}

function sceneFieldValue(scene: ScenePreview, ...keys: string[]) {
  for (const key of keys) {
    const value = scene[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
    if (Array.isArray(value) && value.length) return value.map((item) => typeof item === "string" ? item : JSON.stringify(item)).join(" · ");
  }
  return "";
}

function normalizePromptForComparison(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function dialogueTimecodeMs(value: string) {
  const match = value.trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})$/);
  if (!match) return undefined;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4].padEnd(3, "0"));
  return (((hours * 60 + minutes) * 60 + seconds) * 1000) + milliseconds;
}

function parseDialogueSrt(
  value: string,
  characters: ProjectCharacter[],
  maxDurationMs = 15_000,
  existingSegments: DialogueSegment[] = [],
): DialogueSegment[] {
  const blocks = value.replace(/\r/g, "").trim().split(/\n\s*\n/).filter(Boolean);
  const safeMaxMs = Math.max(1_000, Math.round(maxDurationMs));
  const rawParsed: Array<{
    speakerCharacterId?: string;
    speakerName?: string;
    hasExplicitSpeaker: boolean;
    text: string;
    startMs: number;
    endMs: number;
  }> = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    const timeIndex = lines.findIndex((line) => line.includes("-->"));
    if (timeIndex < 0) continue;
    const timing = lines[timeIndex].split("-->").map((part) => part.trim());
    const startMs = dialogueTimecodeMs(timing[0] || "");
    const rawEndMs = dialogueTimecodeMs(timing[1] || "");
    if (startMs === undefined || rawEndMs === undefined || startMs < 0 || startMs >= safeMaxMs - 100) continue;
    const endMs = rawEndMs > safeMaxMs && rawEndMs <= safeMaxMs + 1_500 ? safeMaxMs : rawEndMs;
    if (endMs <= startMs || endMs > safeMaxMs) continue;
    let text = lines.slice(timeIndex + 1).join(" ").trim();
    if (!text) continue;
    const prefix = text.match(/^\[([^\]]+)\]\s*(.*)$/) || text.match(/^([^:]{1,60}):\s*(.+)$/);
    const speakerName = prefix?.[1]?.trim();
    const normalized = normalizeEntityName(speakerName || "");
    const speaker = characters.find((character) => normalizeEntityName(character.name) === normalized);
    const hasExplicitSpeaker = Boolean((speaker || normalized === "narrator") && prefix?.[2]?.trim());
    if (hasExplicitSpeaker && prefix?.[2]?.trim()) text = prefix[2].trim();
    rawParsed.push({
      speakerCharacterId: speaker?.id || undefined,
      speakerName: speaker?.name || (normalized === "narrator" ? "NARRATOR" : undefined),
      hasExplicitSpeaker,
      text,
      startMs,
      endMs,
    });
  }
  const inheritSpeakers = existingSegments.length > 0 && existingSegments.length === rawParsed.length;
  return rawParsed.map((item, index) => {
    const fallback = inheritSpeakers && !item.hasExplicitSpeaker ? existingSegments[index] : undefined;
    const addresseeSource = inheritSpeakers ? existingSegments[index] : undefined;
    return {
      id: `line-${Date.now()}-${index + 1}`,
      speakerCharacterId: item.speakerCharacterId ?? fallback?.speakerCharacterId,
      speakerName: item.speakerName ?? fallback?.speakerName,
      ...(addresseeSource?.addresseeKind ? { addresseeKind: addresseeSource.addresseeKind } : {}),
      ...(addresseeSource?.addresseeCharacterId ? { addresseeCharacterId: addresseeSource.addresseeCharacterId } : {}),
      ...(addresseeSource?.addresseeName ? { addresseeName: addresseeSource.addresseeName } : {}),
      text: item.text,
      startMs: item.startMs,
      endMs: item.endMs,
    };
  });
}

function secondsInput(milliseconds: number | undefined) {
  return milliseconds === undefined ? "" : Number((milliseconds / 1000).toFixed(3)).toString();
}

function mediaSettingsForScene(scene: ScenePreview | undefined, project: StoryProject): MediaGenerationSettings {
  const sceneSettings = scene?.mediaGeneration || scene?.media_generation;
  const overrides = sceneSettings && typeof sceneSettings === "object" && !Array.isArray(sceneSettings)
    ? sceneSettings as Partial<MediaGenerationSettings>
    : {};
  return resolveMediaGenerationSettings({
    ...project.mediaGeneration,
    ...(project.presetId === "ai-drama" ? { videoDurationMode: "scene" as const } : {}),
    ...overrides,
    ...(isFlowStoryOnlyPreset(project.presetId) ? { flowReferenceMode: "ingredients" as const } : {}),
  }, { remake: isRemakeProject(project) });
}

function sceneVideoDurationLimit(model: VideoGenerationModelOption | undefined, quality: string) {
  return videoDurationBoundsForModel(model, quality).max;
}

function sceneDurationSeconds(scene: ScenePreview, fallback = 15) {
  const start = Number(scene.start_sec ?? scene.startSec);
  const end = Number(scene.end_sec ?? scene.endSec);
  const exact = Number.isFinite(start) && Number.isFinite(end) && end > start ? end - start : Number(scene.duration_sec ?? scene.durationSec ?? scene.voiceover_target_sec ?? scene.voiceoverTargetSec);
  return Number.isFinite(exact) && exact > 0 ? Math.min(60, Math.max(1, exact)) : Math.min(60, Math.max(1, fallback || 15));
}

function sceneTimeRange(scene: ScenePreview) {
  const start = Number(scene.start_sec ?? scene.startSec);
  const end = Number(scene.end_sec ?? scene.endSec);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "0–15s";
  return `${start.toFixed(0)}–${end.toFixed(0)}s`;
}

function videoFailureStageLabel(stage?: string, provider?: string) {
  const label = provider === "flow" ? "Flow" : provider === "muse" ? "Muse.ai" : provider === "maxh3" ? "MaxH3" : provider === "novai" ? "Nov AI" : provider === "seedvis" ? "Seedvis" : "Seedance";
  if (stage === "seedvis_create") return `Tạo job ${label}`;
  if (stage === "seedvis_poll") return `Theo dõi job ${label}`;
  if (stage === "seedvis_download") return `Tải video ${label}`;
  if (stage === "seedvis_checkpoint") return `Lưu job ${label}`;
  if (stage === "novai_create") return `Tạo job ${label}`;
  if (stage === "novai_poll") return `Theo dõi job ${label}`;
  if (stage === "novai_download") return `Tải video ${label}`;
  if (stage === "novai_checkpoint") return `Lưu job ${label}`;
  if (stage === "maxh3_create") return `Tạo job ${label}`;
  if (stage === "maxh3_poll") return `Theo dõi job ${label}`;
  if (stage === "maxh3_download") return `Tải video ${label}`;
  if (stage === "maxh3_checkpoint") return `Lưu job ${label}`;
  if (stage === "flow_create") return `Tạo job ${label}`;
  if (stage === "flow_poll") return `Theo dõi job ${label}`;
  if (stage === "flow_download") return `Tải video ${label}`;
  if (stage === "flow_checkpoint") return `Lưu job ${label}`;
  if (stage === "seedance_create") return `Tạo task ${label}`;
  if (stage === "seedance_poll") return `Theo dõi task ${label}`;
  if (stage === "seedance_download") return `Tải video ${label}`;
  if (stage === "seedance_checkpoint") return `Lưu task ${label}`;
  return "Lỗi xử lý video";
}

function videoProviderDisplayName(provider?: string) {
  return provider === "flow" ? "Flow" : provider === "muse" ? "Muse.ai" : provider === "maxh3" ? "MaxH3" : provider === "novai" ? "Nov AI" : provider === "seedvis" ? "Seedvis" : provider === "higgsfield" ? "Higgsfield" : provider === "seedance" ? "Seedance" : "MaiVideo";
}

function sceneNeedsImage(scene: ScenePreview, project: StoryProject) {
  const reference = sceneReferenceMedia(scene);
  if (reference?.status === "ready" && !reference.stale && reference.provider === "upload") return false;
  if (!(reference?.status === "ready" && !reference.stale && (String(reference.provider || "").startsWith("maivideo-image") || String(reference.provider || "").startsWith("muse-image") || String(reference.provider || "").startsWith("flow-image")))) return true;
  const settings = mediaSettingsForScene(scene, project);
  if (reference.model && reference.model !== settings.imageModel) return true;
  const expectedCharacters = settings.imageUseCharacterReferences ? effectiveSceneReferenceCharacterIds(scene, "image", project.characters || []) : [];
  const savedCharacters = Array.isArray(reference.referenceCharacterIds) ? reference.referenceCharacterIds.map(String) : [];
  return JSON.stringify([...expectedCharacters].sort()) !== JSON.stringify([...savedCharacters].sort()) || String(reference.referenceLocationId || "") !== sceneReferenceLocationId(scene, "image");
}

function sceneNeedsAiVideo(scene: ScenePreview) {
  return !(scene.media?.status === "ready" && scene.media.kind === "video" && ["maivideo-video", "seedance", "flow-video", "maxh3-video", "novai-video", "seedvis-video", "upload"].some((provider) => String(scene.media?.provider || "").startsWith(provider)));
}

function sceneHasExistingAiVideo(scene: ScenePreview) {
  const media = scene.media;
  const provider = String(media?.provider || "");
  return media?.status === "ready"
    && media.kind === "video"
    && (provider.startsWith("maivideo-video") || provider.startsWith("seedance") || provider.startsWith("flow-video") || provider.startsWith("maxh3-video") || provider.startsWith("novai-video") || provider.startsWith("seedvis-video"));
}

function sceneHasActiveMediaJob(scene: ScenePreview) {
  return scene.mediaJob?.status === "queued" || scene.mediaJob?.status === "running";
}

function formatSceneMediaJobLabel(mediaJob?: SceneMediaJobPreview): string {
  if (!mediaJob) return "";
  const jobKindLabel = mediaJob.kind === "image" ? "ảnh" : "video";
  const displayMaxAttempts = Math.max(mediaJob.attempt || 0, mediaJob.maxAttempts || 3);
  if (mediaJob.status === "queued") {
    if (mediaJob.hasProviderJobId) {
      const nextAttempt = Math.min(displayMaxAttempts, (mediaJob.attempt || 0) + 1);
      return `Đang chờ poll lại ${jobKindLabel} từ job cũ (không tạo mới${mediaJob.attempt ? ` · lần ${nextAttempt}/${displayMaxAttempts}` : ""})…`;
    }
    return `Đang chờ tạo ${jobKindLabel}…`;
  }
  if (mediaJob.status === "running") {
    if (mediaJob.hasProviderJobId && (mediaJob.attempt || 0) > 1) {
      return `Đang kiểm tra/tải lại ${jobKindLabel} từ job cũ (lần ${mediaJob.attempt}/${displayMaxAttempts}, không tạo mới)…`;
    }
    if (mediaJob.hasProviderJobId) {
      return `Đang chờ server hoàn tất & tải ${jobKindLabel}…`;
    }
    return `Đang tạo ${jobKindLabel}…`;
  }
  if (mediaJob.status === "failed") {
    return `${mediaJob.kind === "image" ? "Ảnh" : "Video"} lỗi: ${mediaJob.error || "Không tạo được, bấm nút để thử lại"}`;
  }
  return "";
}

function sceneNumberLabel(scene: ScenePreview) {
  const number = Number(scene.sceneNumber || String(scene.id).replace(/\D/g, ""));
  return Number.isFinite(number) && number > 0 ? `S${String(number).padStart(3, "0")}` : scene.id;
}

function compactSceneText(value: string, max = 130) {
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

function sceneReviewStatus(scene: ScenePreview): SceneReviewStatus {
  const value = String(scene.reviewStatus || scene.review_status || "unreviewed");
  return value === "approved" || value === "needs_changes" ? value : "unreviewed";
}

function sceneReviewLabel(status: SceneReviewStatus) {
  return status === "approved" ? "Đã duyệt" : status === "needs_changes" ? "Cần sửa" : "Chờ người dùng";
}

function sceneReviewTone(status: SceneReviewStatus) {
  return status === "approved" ? "approved" : status === "needs_changes" ? "needs-changes" : "unreviewed";
}

function sceneAiReview(scene: ScenePreview): SceneAiReview {
  const raw = scene.aiReview || (scene.ai_review as Partial<SceneAiReview> | undefined) || {};
  const status = String(raw.status || "pending");
  return {
    status: ["passed", "needs_changes", "error"].includes(status) ? status as SceneAiReviewStatus : "pending",
    score: Number.isFinite(Number(raw.score)) ? Math.max(0, Math.min(100, Number(raw.score))) : 0,
    summary: String(raw.summary || "AI chưa đánh giá cảnh này."),
    issues: Array.isArray(raw.issues) ? raw.issues.map((issue) => String(issue)).filter(Boolean) : [],
    checks: raw.checks && typeof raw.checks === "object" ? raw.checks : {},
    model: raw.model,
    createdAt: raw.createdAt,
    error: raw.error,
  };
}

function sceneAiReviewLabel(status: SceneAiReviewStatus) {
  return status === "passed" ? "AI đạt" : status === "needs_changes" ? "AI cần sửa" : status === "error" ? "AI lỗi" : "Chờ AI";
}

function sceneAiReviewTone(status: SceneAiReviewStatus) {
  return status === "passed" ? "ai-passed" : status === "needs_changes" ? "ai-needs-changes" : status === "error" ? "ai-error" : "ai-pending";
}

function sceneMatchesAiReviewFilter(scene: ScenePreview, filter: SceneAiReviewFilter) {
  return filter === "all" || sceneAiReview(scene).status === filter;
}

function sceneMediaReady(media?: SceneMediaPreview, aiDrama = false) {
  return Boolean(media && media.status === "ready" && (!aiDrama || media.kind === "video"));
}

function resolveThumbnailAssetForRatio(
  thumbnail: VideoPublishingSet["thumbnails"][number],
  ratio: "16:9" | "9:16",
  projectAspectRatio?: string,
): ThumbnailImageAsset | undefined {
  const byRatio = thumbnail.imagesByAspectRatio?.[ratio];
  if (byRatio?.localPath) return byRatio;
  if (thumbnail.image?.localPath && (thumbnail.image.aspectRatio || projectAspectRatio || "16:9") === ratio) {
    return thumbnail.image;
  }
  return undefined;
}

function sceneMediaKindLabel(media?: SceneMediaPreview, aiDrama = false) {
  if (!media || media.status !== "ready") return media?.stale ? "Cần tạo lại" : "Thiếu media";
  if (aiDrama && media.kind !== "video") return "Sai loại media";
  const label = media.provider?.includes("muse")
    ? "Muse.ai"
    : media.provider?.includes("seedvis")
      ? SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_LABEL
    : media.provider?.includes("novai")
      ? videoModelDisplayName(media.model || NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID, "novai")
    : media.provider?.includes("maxh3")
      ? "MiniMax H3 Max · MaxH3"
      : media.provider?.includes("higgsfield")
      ? (isHiggsfieldMagi2Model(media.model) ? "MAGI-2 · Higgsfield" : "HappyWan · Higgsfield")
      : media.model === "seedance-2.0-fast"
        ? "Seedance 2.0 · PixVerse"
        : media.provider?.includes("seedance")
          ? "Seedance AI"
          : media.provider?.startsWith("maivideo")
            ? "MaiVideo AI"
            : media.provider?.startsWith("pexels")
              ? "Stock"
              : "Có media";
  return media.stale ? `${label} · giữ bản trước` : label;
}

function sceneMatchesMediaFilter(scene: ScenePreview, filter: SceneMediaFilter, aiDrama = false) {
  const media = scene.media;
  if (filter === "all") return true;
  const ready = sceneMediaReady(media, aiDrama);
  if (filter === "missing") return !ready;
  if (filter === "ready") return ready;
  if (filter === "ai") return ready && media?.kind === "video" && Boolean(media.provider?.startsWith("maivideo") || media.provider?.startsWith("maxh3") || media.provider?.startsWith("novai") || media.provider?.startsWith("seedvis") || media.provider?.startsWith("flow-video") || media.provider?.startsWith("seedance"));
  return ready && Boolean(media?.provider?.startsWith("pexels"));
}

function StatusPill({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={`status-pill ${tone}`}><span className="status-dot" />{children}</span>;
}

function projectProgress(project: StoryProject) {
  return Math.min(100, Math.round((project.completedScenes / Math.max(1, project.totalScenes)) * 100));
}

function mediaSourceLabel(source: StoryProject["mediaSource"]) {
  return source === "stock-image" ? "Stock ảnh" : source === "stock-video" ? "Stock video" : source === "maivideo-image" ? "MaiVideo AI ảnh" : source === "maivideo-video" ? "AI video · hệ thống đã chọn" : "Stock mix · MaiVideo fallback";
}

function projectRenderSettings(project: StoryProject, savedSettings?: Partial<RenderSettings> | null): RenderSettings {
  const defaults = project.presetId === "ai-drama"
    ? { ...DEFAULT_RENDER_SETTINGS, enableRandomPanZoom: false }
    : DEFAULT_RENDER_SETTINGS;
  return normalizeRenderSettings({ ...defaults, ...savedSettings });
}

export function DashboardView({ projectSlug }: { projectSlug?: string }) {
  const { projects, ready } = useProjects();
  const project = projectSlug ? projects.find((item) => item.slug === projectSlug) : projects[0];

  if (!ready) return <div className="loading-state">Đang tải workspace…</div>;
  if (!project) return <div className="empty-page"><div className="empty-icon"><Icon name="folder" size={22} /></div><h1>Chưa có dự án</h1><p>Tạo dự án đầu tiên để bắt đầu pipeline kịch bản.</p><Link className="primary-button" href="/projects/new"><Icon name="plus" size={16} />Tạo dự án</Link></div>;

  return <DashboardProjectContent key={project.slug} project={project} />;
}

function DashboardProjectContent({ project }: { project: StoryProject }) {
  const { activities, updateProject, refresh } = useProjects();
  const { accounts: seedanceAccounts, defaultAccountId: defaultSeedanceAccountId } = useSeedanceAccounts();
  const [activeFilter, setActiveFilter] = useState("Tất cả");
  const [isRunning, setIsRunning] = useState(false);
  const [showExtendEpisodes, setShowExtendEpisodes] = useState(false);
  const [extendEpisodeCount, setExtendEpisodeCount] = useState(1);
  const [extendingEpisodes, setExtendingEpisodes] = useState(false);
  const [runningScriptChunkId, setRunningScriptChunkId] = useState("");
  const [viewingScriptChunkId, setViewingScriptChunkId] = useState("");
  const [sourceUrl, setSourceUrl] = useState(project?.sourceUrl || "");
  const [sourceText, setSourceText] = useState(project?.sourceText || "");
  const [runMessage, setRunMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [publishingScope, setPublishingScope] = useState("series");
  const publishingScopeTouchedRef = useRef(false);
  const [publishingBusyScopes, setPublishingBusyScopes] = useState<Record<string, boolean>>({});
  const publishingBusyScopesRef = useRef<Set<string>>(new Set());
  const publishingResumeInFlightRef = useRef<Set<string>>(new Set());
  const publishingResumeLastAttemptRef = useRef<Record<string, number>>({});
  const [publishingErrorsByScope, setPublishingErrorsByScope] = useState<Record<string, string>>({});
  const [publishingNoticesByScope, setPublishingNoticesByScope] = useState<Record<string, string>>({});
  const [scenes, setScenes] = useState<ScenePreview[]>([]);
  const [scenesLoading, setScenesLoading] = useState(false);
  const [sceneVideoPromptPreviews, setSceneVideoPromptPreviews] = useState<Record<string, SceneVideoPromptPreviewState>>({});
  const sceneVideoPromptPreviewRequestIds = useRef<Record<string, number>>({});
  const [copyingSceneVideoPromptId, setCopyingSceneVideoPromptId] = useState("");
  const [copiedSceneVideoPromptId, setCopiedSceneVideoPromptId] = useState("");
  const [copyingSceneVideoReferencesId, setCopyingSceneVideoReferencesId] = useState("");
  const [copiedSceneVideoReferencesId, setCopiedSceneVideoReferencesId] = useState("");
  const [preparedSceneVideoReferencesId, setPreparedSceneVideoReferencesId] = useState("");
  const [sceneVideoReferenceCopyProgress, setSceneVideoReferenceCopyProgress] = useState<Record<string, { cacheKey: string; nextIndex: number; lastCopiedIndex: number; total: number; complete: boolean }>>({});
  const [sceneVideoReferenceCopyNotice, setSceneVideoReferenceCopyNotice] = useState<{ sceneId: string; text: string } | null>(null);
  const sceneVideoReferenceClipboardCache = useRef<Record<string, Blob[]>>({});
  const sceneVideoReferenceClipboardPending = useRef<Record<string, Promise<Blob[]> | undefined>>({});
  const [sceneUploadProgress, setSceneUploadProgress] = useState<{ sceneId: string; text: string } | null>(null);
  const [sceneError, setSceneError] = useState("");
  const [scenePromptDrafts, setScenePromptDrafts] = useState<Record<string, { imagePrompt: string; videoPrompt: string }>>({});
  const [scenePromptSavingId, setScenePromptSavingId] = useState("");
  const dialogueDirtySceneIdsRef = useRef(new Set<string>());
  const [voiceCatalog, setVoiceCatalog] = useState<OmniVoiceCatalog | null>(null);
  const [mediaCatalog, setMediaCatalog] = useState<MediaModelCatalog | null>(null);
  const [mediaCatalogError, setMediaCatalogError] = useState("");
  const [voiceCatalogLoading, setVoiceCatalogLoading] = useState(false);
  const [sceneTtsSaving, setSceneTtsSaving] = useState(false);
  const [sceneMediaSettingsSaving, setSceneMediaSettingsSaving] = useState(false);
  const [batchMediaSettings, setBatchMediaSettings] = useState<MediaGenerationSettings>(() =>
    project
      ? resolveMediaGenerationSettings({
          ...project.mediaGeneration,
          ...(project.presetId === "ai-drama" ? { videoDurationMode: "scene" } : {}),
        }, { remake: isRemakeProject(project) })
      : DEFAULT_MEDIA_GENERATION_SETTINGS,
  );
  const [batchMediaBusy, setBatchMediaBusy] = useState(false);
  const [batchMediaProgress, setBatchMediaProgress] = useState("");
  const [batchRegenerateImages, setBatchRegenerateImages] = useState(false);
  const [batchRegenerateVideos, setBatchRegenerateVideos] = useState(false);
  const [selectedSceneId, setSelectedSceneId] = useState("");
  const [sceneDetailOpen, setSceneDetailOpen] = useState(false);
  const [dramaTab, setDramaTab] = useState<"scenes" | "characters" | "locations" | "props">("scenes");
  const [profileBusyId, setProfileBusyId] = useState("");
  const [profileImageBusyIds, setProfileImageBusyIds] = useState<Set<string>>(() => new Set());
  const [profileBatchKinds, setProfileBatchKinds] = useState<Set<"characters" | "locations" | "props">>(() => new Set());
  const [profileBatchProgress, setProfileBatchProgress] = useState<Record<"characters" | "locations" | "props", string>>({ characters: "", locations: "", props: "" });
  const [newDramaProfile, setNewDramaProfile] = useState({ name: "", description: "", imagePrompt: "" });
  const [newDramaProp, setNewDramaProp] = useState<{ name: string; category: PropCategory; scaleNote: string; aliases: string; description: string; imagePrompt: string }>({ name: "", category: "handheld", scaleNote: "", aliases: "", description: "", imagePrompt: "" });
  const [extractingLastFrameSceneId, setExtractingLastFrameSceneId] = useState("");
  const dramaReferenceSyncAttempted = useRef("");
  const dramaSceneAssignmentAttempted = useRef("");
  const [characterVoiceSavingId, setCharacterVoiceSavingId] = useState("");
  const [generatingSceneKinds, setGeneratingSceneKinds] = useState<Record<string, "image" | "video">>({});
  const generatingSceneLockRef = useRef(new Set<string>());
  const [batchGeneratingKind, setBatchGeneratingKind] = useState<"image" | "video" | "">("");
  const generatingSceneId = Object.keys(generatingSceneKinds).length > 0 ? "busy" : "";
  const generatingSceneMediaKind = batchGeneratingKind;
  const [sceneSearch, setSceneSearch] = useState("");
  const [sceneChunkFilter, setSceneChunkFilter] = useState("all");
  const [sceneReviewFilter, setSceneReviewFilter] = useState<SceneReviewFilter>("all");
  // Scene Workflow: approved scenes collapse to one line; the toggle hides them completely so only unreviewed scenes remain.
  const [hideApprovedScenes, setHideApprovedScenes] = useState(false);
  const [expandedApprovedSceneIds, setExpandedApprovedSceneIds] = useState<Set<string>>(() => new Set());
  const [approvingSceneIds, setApprovingSceneIds] = useState<Set<string>>(() => new Set());
  const [sceneAiReviewFilter, setSceneAiReviewFilter] = useState<SceneAiReviewFilter>("all");
  const [sceneMediaFilter, setSceneMediaFilter] = useState<SceneMediaFilter>("all");
  const [scenePage, setScenePage] = useState(1);
  const [scenePageSize, setScenePageSize] = useState(40);
  const lastScenesPayloadRef = useRef("");
  const [expandedDramaSceneId, setExpandedDramaSceneId] = useState("");
  const [sceneImagePreview, setSceneImagePreview] = useState<ScenePreview | null>(null);
  const [sceneReviewNote, setSceneReviewNote] = useState("");
  const [characterName, setCharacterName] = useState("");
  const [characterDescription, setCharacterDescription] = useState("");
  const [characterImageSource, setCharacterImageSource] = useState<"upload" | "project" | "maivideo">("upload");
  const [selectedCharacterMediaSceneId, setSelectedCharacterMediaSceneId] = useState("");
  const [selectedMaiVideoImageId, setSelectedMaiVideoImageId] = useState("");
  const [maiVideoLibraryImages, setMaiVideoLibraryImages] = useState<MaiVideoImagePreview[]>([]);
  const [maiVideoLibraryLoading, setMaiVideoLibraryLoading] = useState(false);
  const [maiVideoLibraryLoaded, setMaiVideoLibraryLoaded] = useState(false);
  const [maiVideoLibraryError, setMaiVideoLibraryError] = useState("");
  const [characterSaving, setCharacterSaving] = useState(false);
  const [characterError, setCharacterError] = useState("");
  const [locationName, setLocationName] = useState("");
  const [locationAliases, setLocationAliases] = useState("");
  const [locationDescription, setLocationDescription] = useState("");
  const [locationImageSource, setLocationImageSource] = useState<"upload" | "project" | "maivideo">("upload");
  const [selectedLocationMediaSceneId, setSelectedLocationMediaSceneId] = useState("");
  const [selectedLocationMaiVideoImageId, setSelectedLocationMaiVideoImageId] = useState("");
  const [locationSaving, setLocationSaving] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [sceneCharacterSaving, setSceneCharacterSaving] = useState(false);
  const [dialogueSavingSceneId, setDialogueSavingSceneId] = useState("");
  const [dialogueOptimizingSceneId, setDialogueOptimizingSceneId] = useState("");
  const [dialogueOptimizingSegmentKey, setDialogueOptimizingSegmentKey] = useState("");
  const [dialogueSyncingSceneId, setDialogueSyncingSceneId] = useState("");
  const [dialogueTranslationLanguage, setDialogueTranslationLanguage] = useState(() => (project.language || "vi").toLowerCase().startsWith("vi") ? "en" : "vi");
  const [dialogueTranslationSceneId, setDialogueTranslationSceneId] = useState("");
  const [dialogueTranslationBatchProgress, setDialogueTranslationBatchProgress] = useState("");
  const [dialogueTtsBatchProgress, setDialogueTtsBatchProgress] = useState("");
  const [dialogueExtractingSceneId, setDialogueExtractingSceneId] = useState("");
  const [dialogueExtractBatchProgress, setDialogueExtractBatchProgress] = useState("");
  const [characterSyncing, setCharacterSyncing] = useState(false);
  const [dialogueSrtDrafts, setDialogueSrtDrafts] = useState<Record<string, string>>({});
  const [autoAssignCharactersBusy, setAutoAssignCharactersBusy] = useState(false);
  const [reviewSaving, setReviewSaving] = useState(false);
  const [aiReviewRunning, setAiReviewRunning] = useState(false);
  const [aiReviewProgress, setAiReviewProgress] = useState("");
  const [continuityRunning, setContinuityRunning] = useState(false);
  const [projectRenderRunning, setProjectRenderRunning] = useState(false);
  const [batchRenderRunning, setBatchRenderRunning] = useState(false);
  const [renderingChunkKeys, setRenderingChunkKeys] = useState<Record<string, boolean>>({});
  const renderingChunkKeysRef = useRef<Set<string>>(new Set());
  const episodeRenderKey = (chunkId: string, language = "") => {
    const cleanLanguage = language.trim().toLowerCase();
    return cleanLanguage ? `${chunkId}:${cleanLanguage}` : chunkId;
  };
  const activeRenderingEpisodeCount = Object.keys(renderingChunkKeys).length;
  const renderRunning = projectRenderRunning || batchRenderRunning || activeRenderingEpisodeCount > 0;
  const [batchRenderProgress, setBatchRenderProgress] = useState("");
  const [ttsRunning, setTtsRunning] = useState(false);
  const [ttsChunkId, setTtsChunkId] = useState("");
  const [deletingTtsChunkId, setDeletingTtsChunkId] = useState("");
  const [ttsSceneId, setTtsSceneId] = useState("");
  const [batchTtsProgress, setBatchTtsProgress] = useState("");
  const [importingScripts, setImportingScripts] = useState(false);
  const [episodeScriptEditorOpen, setEpisodeScriptEditorOpen] = useState(false);
  const [episodeScriptChunkId, setEpisodeScriptChunkId] = useState("");
  const [episodeScriptDraft, setEpisodeScriptDraft] = useState("");
  const [episodeScriptDrafts, setEpisodeScriptDrafts] = useState<Record<string, string>>({});
  const [episodeScriptLoading, setEpisodeScriptLoading] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [renderSettings, setRenderSettings] = useState<RenderSettings>(() => projectRenderSettings(project, project.render?.settings));
  const [videoQueueRunning, setVideoQueueRunning] = useState(false);
  const [cancellingVideoSceneIds, setCancellingVideoSceneIds] = useState<Record<string, boolean>>({});
  const [batchCancellingVideos, setBatchCancellingVideos] = useState(false);
  const [cancellingImageSceneIds, setCancellingImageSceneIds] = useState<Record<string, boolean>>({});
  const [batchCancellingImages, setBatchCancellingImages] = useState(false);
  const [thumbnailOverlayEnabled, setThumbnailOverlayEnabled] = useState(true);
  const [thumbnailMovieTitle, setThumbnailMovieTitle] = useState<string>(() => resolveDefaultThumbnailMovieTitle(project));
  const [thumbnailIncludeMovieTitle, setThumbnailIncludeMovieTitle] = useState(true);
  const [thumbnailIncludeEpisodeNumber, setThumbnailIncludeEpisodeNumber] = useState(true);
  const [thumbnailIncludeHookText, setThumbnailIncludeHookText] = useState(false);
  const thumbnailMovieTitleDirtyRef = useRef(false);
  const [thumbnailAspectRatio, setThumbnailAspectRatio] = useState<"16:9" | "9:16">(() =>
    project?.aspectRatio === "9:16" ? "9:16" : "16:9",
  );
  useEffect(() => {
    setThumbnailAspectRatio(project?.aspectRatio === "9:16" ? "9:16" : "16:9");
  }, [project?.slug, project?.aspectRatio]);
  const [generatingThumbnailKeys, setGeneratingThumbnailKeys] = useState<Record<string, boolean>>({});
  const [generatingAllThumbnailScopes, setGeneratingAllThumbnailScopes] = useState<Record<string, boolean>>({});
  const [expandedThumbnailPrompts, setExpandedThumbnailPrompts] = useState<Record<string, boolean>>({});
  const [thumbnailCharacterOverrides, setThumbnailCharacterOverrides] = useState<Record<string, string[]>>({});
  const [thumbnailPreview, setThumbnailPreview] = useState<{ url: string; title: string; subtitle: string } | null>(null);
  const [shortLanguage, setShortLanguage] = useState<string>("project");
  const [shortVoiceId, setShortVoiceId] = useState<string>("");
  const [shortFramingMode, setShortFramingMode] = useState<ShortHighlightFramingMode>("blur-fit");
  const [shortAudioMode, setShortAudioMode] = useState<ShortHighlightAudioMode>("original");
  const [shortSelectedSceneIdsByKey, setShortSelectedSceneIdsByKey] = useState<Record<string, string[]>>({});
  const [shortVillainCharacterByKey, setShortVillainCharacterByKey] = useState<Record<string, string>>({});
  const [shortBusyKeys, setShortBusyKeys] = useState<Record<string, "tts" | "outro" | "render">>({});
  const [generatingAllShortOutrosScopes, setGeneratingAllShortOutrosScopes] = useState<Record<string, boolean>>({});
  const [renderingAllShortVideosScopes, setRenderingAllShortVideosScopes] = useState<Record<string, boolean>>({});
  const [expandedShortPrompts, setExpandedShortPrompts] = useState<Record<string, boolean>>({});
  const [expandedShortScenePickers, setExpandedShortScenePickers] = useState<Record<string, boolean>>({});
  const characterImageInputRef = useRef<HTMLInputElement>(null);
  const locationImageInputRef = useRef<HTMLInputElement>(null);
  const videoQueueStopRef = useRef(false);
  const autoResumeVideoQueueAtRef = useRef<Record<string, number>>({});
  const scenesLoadInFlightRef = useRef(false);
  const scenesMutationEpochRef = useRef(0);

  function markScenesMutatedLocally() {
    scenesMutationEpochRef.current += 1;
    lastScenesPayloadRef.current = "";
  }
  const episodeScriptLoadTokenRef = useRef(0);
  const batchMediaPersistTimerRef = useRef<number | undefined>(undefined);
  const pendingSceneRefPatchRef = useRef<Partial<MediaGenerationSettings>>({});
  const pendingOverriddenSceneIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    pendingSceneRefPatchRef.current = {};
    pendingOverriddenSceneIdsRef.current.clear();
  }, [project?.slug]);

  useEffect(() => () => {
    if (batchMediaPersistTimerRef.current !== undefined) {
      window.clearTimeout(batchMediaPersistTimerRef.current);
    }
  }, []);

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    if (search.get("setupCharacters") !== "1") return;
    if (project.presetId === "ai-drama") setDramaTab("characters");
    const timer = window.setTimeout(() => {
      if (project.presetId === "ai-drama") {
        const characterForm = document.getElementById("ai-drama-character-create");
        characterForm?.scrollIntoView({ behavior: "smooth", block: "center" });
        characterForm?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
      } else {
        const characterPanel = document.getElementById("character-reference-panel");
        if (characterPanel instanceof HTMLDetailsElement) characterPanel.open = true;
        const locationPanel = document.getElementById("location-reference-panel");
        if (locationPanel instanceof HTMLDetailsElement) locationPanel.open = true;
        characterPanel?.scrollIntoView({ behavior: "smooth", block: "center" });
        document.getElementById("character-name")?.focus({ preventScroll: true });
      }
      window.history.replaceState(window.history.state, "", window.location.pathname);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [project?.slug, project?.presetId]);

  useEffect(() => {
    if (project) {
      setSourceUrl(project.sourceUrl);
      setSourceText(project.sourceText);
      setRenderSettings(projectRenderSettings(project, project.render?.settings));
    }
  }, [project?.slug, project?.presetId, project?.render?.updatedAt]);

  useEffect(() => {
    if (project) setBatchMediaSettings(resolveMediaGenerationSettings({
      ...project.mediaGeneration,
      ...(project.presetId === "ai-drama" ? { videoDurationMode: "scene" } : {}),
    }, { remake: isRemakeProject(project) }));
  }, [project?.slug, project?.remakeJobId, project?.mediaGeneration?.imageModel, project?.mediaGeneration?.imageQuality, project?.mediaGeneration?.imageDetailLevel, project?.mediaGeneration?.seedanceAccountId, project?.mediaGeneration?.videoModel, project?.mediaGeneration?.videoQuality, project?.mediaGeneration?.videoDurationMode, project?.mediaGeneration?.videoDurationSec, project?.mediaGeneration?.seedanceChatMode, project?.mediaGeneration?.videoMultiShot, project?.mediaGeneration?.videoAudio, project?.mediaGeneration?.videoOffPeak, project?.mediaGeneration?.imageUseCharacterReferences, project?.mediaGeneration?.imageUsePropReferences, project?.mediaGeneration?.imageSingleFrame, project?.mediaGeneration?.videoUseCharacterReferences, project?.mediaGeneration?.videoUseLocationReferences, project?.mediaGeneration?.videoUsePropReferences, project?.mediaGeneration?.videoUseSceneImageReference, project?.mediaGeneration?.flowReferenceMode]);

  useEffect(() => {
    if (!project || publishingScopeTouchedRef.current || project.publishingPackage?.series) return;
    const firstPackagedEpisode = project.chunks.find((chunk) => chunk.outputPath && project.publishingPackage?.episodes?.[chunk.id]);
    if (firstPackagedEpisode) {
      publishingScopeTouchedRef.current = true;
      setPublishingScope(firstPackagedEpisode.id);
    }
  }, [project?.slug, project?.publishingPackage?.series, project?.publishingPackage?.episodes]);

  useEffect(() => {
    thumbnailMovieTitleDirtyRef.current = false;
    setThumbnailMovieTitle(resolveDefaultThumbnailMovieTitle(project));
    setShortVoiceId("");
    setShortSelectedSceneIdsByKey({});
    setShortVillainCharacterByKey({});
    setExpandedShortPrompts({});
    setExpandedShortScenePickers({});
  }, [project?.slug]);

  useEffect(() => {
    if (thumbnailMovieTitleDirtyRef.current) return;
    setThumbnailMovieTitle(resolveDefaultThumbnailMovieTitle(project));
  }, [
    project?.publishingPackage?.thumbnailMovieTitle,
    project?.publishingPackage?.series?.thumbnailMovieTitle,
    project?.publishingPackage?.episodes,
    project?.dramaPlan?.videoTitle,
    project?.title,
  ]);

  useEffect(() => {
    const savedLang = publishingScope === "series"
      ? project?.publishingPackage?.series?.shortLanguage
      : project?.publishingPackage?.episodes?.[publishingScope]?.shortLanguage;
    setShortLanguage(savedLang || "project");
  }, [project?.publishingPackage?.series?.shortLanguage, project?.publishingPackage?.episodes, publishingScope]);

  function updateRenderSetting<K extends keyof RenderSettings>(key: K, value: RenderSettings[K]) {
    setRenderSettings((current) => ({ ...current, [key]: value }));
  }

  async function uploadRenderLogo(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !project?.slug) return;
    setLogoUploading(true);
    setSceneError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/render/logo`, {
        method: "POST",
        body: formData,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể tải logo lên.");
      updateRenderSetting("logo", "custom");
      updateRenderSetting("logoPath", String(payload.path));
      setRunMessage({ tone: "success", text: `Đã tải logo ${payload.name || file.name}. Logo sẽ được dùng ở lần render kế tiếp.` });
    } catch (cause) {
      setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Không thể tải logo lên." });
    } finally {
      setLogoUploading(false);
    }
  }

  async function loadMaiVideoLibraryImages(force = false) {
    if (maiVideoLibraryLoading || (maiVideoLibraryLoaded && !force)) return;
    setMaiVideoLibraryLoading(true);
    setMaiVideoLibraryError("");
    try {
      const response = await fetch("/api/maivideo/media-library", { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không tải được thư viện ảnh MaiVideo.");
      setMaiVideoLibraryImages(Array.isArray(payload.images) ? payload.images as MaiVideoImagePreview[] : []);
      setMaiVideoLibraryLoaded(true);
    } catch (cause) {
      setMaiVideoLibraryError(cause instanceof Error ? cause.message : "Không tải được thư viện ảnh MaiVideo.");
    } finally {
      setMaiVideoLibraryLoading(false);
    }
  }

  async function createCharacter(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = characterImageInputRef.current?.files?.[0];
    const hasSelectedImage = characterImageSource === "upload" ? Boolean(file) : characterImageSource === "project" ? Boolean(selectedCharacterMediaSceneId) : Boolean(selectedMaiVideoImageId);
    if (!project?.slug || !characterName.trim() || !hasSelectedImage) {
      setCharacterError("Nhập tên nhân vật và chọn ảnh tham chiếu.");
      return;
    }
    setCharacterSaving(true);
    setCharacterError("");
    try {
      const formData = new FormData();
      formData.append("name", characterName.trim());
      formData.append("description", characterDescription.trim());
      if (characterImageSource === "upload" && file) formData.append("file", file);
      if (characterImageSource === "project") formData.append("sourceSceneId", selectedCharacterMediaSceneId);
      if (characterImageSource === "maivideo") formData.append("maivideoMediaId", selectedMaiVideoImageId);
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/characters`, { method: "POST", body: formData });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu hồ sơ nhân vật.");
      setCharacterName("");
      setCharacterDescription("");
      setSelectedCharacterMediaSceneId("");
      setSelectedMaiVideoImageId("");
      setCharacterImageSource("upload");
      if (characterImageInputRef.current) characterImageInputRef.current.value = "";
      await refresh();
      setRunMessage({ tone: "success", text: `Đã lưu ảnh nhận diện cho ${String((payload.character as ProjectCharacter)?.name || "nhân vật")}.` });
    } catch (cause) {
      setCharacterError(cause instanceof Error ? cause.message : "Không thể lưu hồ sơ nhân vật.");
    } finally {
      setCharacterSaving(false);
    }
  }

  async function syncScriptCharacters() {
    if (!project?.slug || characterSyncing || characterSaving) return;
    setCharacterSyncing(true);
    setCharacterError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/characters/sync`, { method: "POST" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể đồng bộ Character Bible từ kịch bản.");
      await refresh();
      await loadScenes();
      const created = Number(payload.created) || 0;
      const createdLocations = Number(payload.createdLocations) || 0;
      setRunMessage({ tone: "success", text: created || createdLocations ? `Đã đồng bộ ${created} nhân vật và ${createdLocations} bối cảnh từ kịch bản. Gán voice, prompt và ảnh tham chiếu trong các tab hồ sơ.` : "Hồ sơ nhân vật và bối cảnh đã khớp với kịch bản." });
    } catch (cause) {
      setCharacterError(cause instanceof Error ? cause.message : "Không thể đồng bộ Character Bible từ kịch bản.");
    } finally {
      setCharacterSyncing(false);
    }
  }

  async function saveCharacterVoice(character: ProjectCharacter, voiceId: string) {
    if (!project?.slug || characterVoiceSavingId) return;
    const voice = voiceCatalog?.voices.find((item) => item.id === voiceId);
    if (voiceId && !voice) return;
    setCharacterVoiceSavingId(character.id);
    setCharacterError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/characters`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: character.id,
          voiceId,
          voiceName: voice?.name || "",
          voiceLanguage: voice?.language || "",
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu voice cho nhân vật.");
      await refresh();
      await loadScenes();
      setRunMessage({ tone: "success", text: voice ? `Đã gán ${voice.name} cho ${character.name}.` : `Đã gỡ voice riêng của ${character.name}.` });
    } catch (cause) {
      setCharacterError(cause instanceof Error ? cause.message : "Không thể lưu voice cho nhân vật.");
    } finally {
      setCharacterVoiceSavingId("");
    }
  }

  async function saveSceneReferences(characterIds: string[], locationId = sceneLocationId(selectedScene), propIds?: string[]) {
    if (!project?.slug || !selectedScene || sceneCharacterSaving) return;
    setSceneCharacterSaving(true);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(selectedScene.id)}/characters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterIds, locationId, ...(propIds ? { propIds } : {}) }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu ảnh tham chiếu cho cảnh.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((current) => current.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      invalidateSceneVideoPromptPreview(updatedScene.id);
      setRunMessage({ tone: "success", text: `Đã lưu ảnh tham chiếu cho ${sceneNumberLabel(selectedScene)}.` });
      await refresh();
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể lưu ảnh tham chiếu cho cảnh.");
    } finally {
      setSceneCharacterSaving(false);
    }
  }

  async function saveSceneSpeaker(scene: ScenePreview, speakerCharacterId: string) {
    if (!project?.slug || sceneCharacterSaving) return;
    setSceneCharacterSaving(true);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/characters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterIds: sceneCharacterIds(scene),
          locationId: sceneLocationId(scene),
          speakerCharacterId,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu nhân vật thoại cho cảnh.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((current) => current.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      invalidateSceneVideoPromptPreview(updatedScene.id);
      await refresh();
      const speaker = project.characters?.find((character) => character.id === speakerCharacterId);
      setRunMessage({ tone: "success", text: speaker ? `${sceneNumberLabel(scene)} dùng voice của ${speaker.name}.` : `Đã gỡ nhân vật thoại khỏi ${sceneNumberLabel(scene)}.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể lưu nhân vật thoại cho cảnh.");
    } finally {
      setSceneCharacterSaving(false);
    }
  }

  async function saveDramaSceneReferences(scene: ScenePreview, characterIds: string[], locationIds: string[], referenceKind: SceneReferenceKind, propIds?: string[]) {
    if (!project || sceneCharacterSaving) return;
    setSceneCharacterSaving(true);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/characters`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterIds, locationId: locationIds[0] || "", locationIds, referenceKind, ...(propIds ? { propIds } : {}) }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không lưu được ảnh tham chiếu.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((current) => current.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      invalidateSceneVideoPromptPreview(updatedScene.id);
      await refresh();
    } catch (cause) { setSceneError(cause instanceof Error ? cause.message : "Không lưu được ảnh tham chiếu."); }
    finally { setSceneCharacterSaving(false); }
  }

  async function extractLastFrameFromPreviousScene(scene: ScenePreview, sourceSceneId?: string) {
    if (!project?.slug || extractingLastFrameSceneId) return;
    setExtractingLastFrameSceneId(scene.id);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/last-frame`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(sourceSceneId ? { sourceSceneId } : {}), enableSceneReference: true }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không trích được frame cuối video cảnh trước.");
      const updatedScene = payload.scene as ScenePreview | undefined;
      if (updatedScene) {
        markScenesMutatedLocally();
        setScenes((current) => current.map((item) => item.id === scene.id ? { ...item, ...updatedScene } : item));
      } else {
        await loadScenes();
      }
      invalidateSceneVideoPromptPreview(scene.id);
      setRunMessage({ tone: "success", text: `Đã lấy frame cuối của ${payload.sourceSceneId || "cảnh trước"} làm ảnh mở đầu cho ${sceneNumberLabel(scene)} và bật tham chiếu ảnh cảnh.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không trích được frame cuối video cảnh trước.");
    } finally {
      setExtractingLastFrameSceneId("");
    }
  }

  function updateDialogueDraft(sceneId: string, update: (segments: DialogueSegment[]) => DialogueSegment[]) {
    const target = scenes.find((scene) => scene.id === sceneId);
    if (!target) return;
    const current = sceneDialogueSegments(target, project?.characters || []);
    const next = update(current);
    setScenes((items) => items.map((scene) => scene.id === sceneId ? { ...scene, dialogueSegments: next } : scene));
    dialogueDirtySceneIdsRef.current.add(sceneId);
    invalidateSceneVideoPromptPreview(sceneId);
  }

  function addDialogueSegment(scene: ScenePreview) {
    const current = sceneDialogueSegments(scene, characterProfiles);
    const last = current[current.length - 1];
    const suggestedStart = last
      ? last.endMs ?? (last.startMs + Number(last.audio?.durationMs || estimateDialogueDurationMs(last.text)))
      : 0;
    const maxSceneMs = Math.round(sceneDurationSeconds(scene, project?.sceneDurationSec) * 1000);
    const startMs = Math.min(Math.max(0, maxSceneMs - 1_000), Math.max(0, suggestedStart));
    const next: DialogueSegment = {
      id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text: "",
      startMs,
      endMs: Math.min(maxSceneMs, startMs + 2_000),
    };
    updateDialogueDraft(scene.id, (segments) => [...segments, next]);
  }

  async function optimizeSceneDialogueTimeline(scene: ScenePreview) {
    if (!project?.slug || dialogueSavingSceneId || dialogueOptimizingSceneId) return;
    const current = sceneDialogueSegments(scene, characterProfiles);
    if (!current.length) return;
    setDialogueOptimizingSceneId(scene.id);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/dialogue/optimize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dialogueSegments: current }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không tối ưu được lời thoại.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((items) => items.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      dialogueDirtySceneIdsRef.current.delete(scene.id);
      invalidateSceneVideoPromptPreview(scene.id);
      const beforeCount = Number(payload.beforeCount) || current.length;
      const afterCount = Number(payload.afterCount) || beforeCount;
      setRunMessage({
        tone: "success",
        text: payload.mode === "ai"
          ? `AI đã viết lại & tối ưu thoại ${sceneNumberLabel(scene)}: ${beforeCount} → ${afterCount} lượt đúng ngưỡng đọc, chuyển số/giờ/ký hiệu theo ngôn ngữ project.`
          : `Đã tối ưu thoại ${sceneNumberLabel(scene)} (cục bộ): ${beforeCount} → ${afterCount} lượt (AI chưa sẵn sàng nên dùng bộ tách/cân tự động).`,
      });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không tối ưu được lời thoại.");
    } finally {
      setDialogueOptimizingSceneId("");
    }
  }

  async function optimizeSingleDialogueSegment(scene: ScenePreview, segment: DialogueSegment) {
    if (!project?.slug || dialogueSavingSceneId || dialogueOptimizingSceneId || dialogueOptimizingSegmentKey) return;
    const current = sceneDialogueSegments(scene, characterProfiles);
    if (!current.length) return;
    const key = `${scene.id}:${segment.id}`;
    setDialogueOptimizingSegmentKey(key);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/dialogue/optimize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dialogueSegments: current, segmentId: segment.id }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không tối ưu được đoạn thoại.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((items) => items.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      dialogueDirtySceneIdsRef.current.delete(scene.id);
      invalidateSceneVideoPromptPreview(scene.id);
      setRunMessage({
        tone: "success",
        text: payload.mode === "ai"
          ? `AI đã viết lại đoạn thoại của ${segment.speakerName || sceneNumberLabel(scene)} vừa ngưỡng từ/giây.`
          : `Đã chuẩn hóa nhanh đoạn thoại của ${segment.speakerName || sceneNumberLabel(scene)} (cục bộ).`,
      });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không tối ưu được đoạn thoại.");
    } finally {
      setDialogueOptimizingSegmentKey("");
    }
  }

  async function saveDialogueSegments(scene: ScenePreview, refreshProject = true, overrideSegments?: DialogueSegment[]) {
    if (!project?.slug || dialogueSavingSceneId) return undefined;
    const rawSegments = overrideSegments ?? sceneDialogueSegments(scene, characterProfiles, true);
    const segments = rawSegments
      .map((segment) => {
        const cleanedTranslations = segment.translations
          ? Object.fromEntries(
              Object.entries(segment.translations)
                .map(([lang, val]) => [lang.trim(), typeof val === "string" ? val.trim() : ""] as const)
                .filter(([lang, val]) => lang && val),
            )
          : undefined;
        return {
          ...segment,
          text: segment.text.trim(),
          ...(typeof segment.addresseeName === "string" ? { addresseeName: segment.addresseeName.trim() } : {}),
          ...(cleanedTranslations && Object.keys(cleanedTranslations).length ? { translations: cleanedTranslations } : { translations: undefined }),
        };
      })
      .filter((segment) => Boolean(segment.text));
    setDialogueSavingSceneId(scene.id);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/dialogue`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dialogueSegments: segments }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu timeline lời thoại.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((items) => items.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      dialogueDirtySceneIdsRef.current.delete(scene.id);
      if (refreshProject) await refresh();
      return { scene: updatedScene, segments: sceneDialogueSegments(updatedScene, characterProfiles) };
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể lưu timeline lời thoại.");
      return undefined;
    } finally {
      setDialogueSavingSceneId("");
    }
  }

  async function requestSceneDialogueTranslation(scene: ScenePreview, targetLanguage: string, missingOnly = false) {
    const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/translate-dialogue`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetLanguage, missingOnly }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw new Error(payload.message || `Không dịch được ${sceneNumberLabel(scene)}.`);
    const updatedScene = payload.scene as ScenePreview;
    setScenes((current) => current.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
    return updatedScene;
  }

  async function translateSceneDialogue(scene: ScenePreview) {
    if (!project?.slug || dialogueTranslationSceneId || dialogueTranslationBatchProgress || dialogueTtsBatchProgress || ttsRunning || renderRunning || dialogueSavingSceneId || isRunning || runningScriptChunkId || generatingSceneId || batchMediaBusy || videoQueueRunning) return;
    setDialogueTranslationSceneId(scene.id);
    setSceneError("");
    setRunMessage(null);
    try {
      const saved = await saveDialogueSegments(scene, false);
      if (!saved) throw new Error("Không thể lưu timeline lời thoại trước khi dịch.");
      await requestSceneDialogueTranslation(scene, dialogueTranslationLanguage);
      setRunMessage({ tone: "success", text: `${sceneNumberLabel(scene)} đã dịch thoại sang ${voiceLanguageLabel(dialogueTranslationLanguage)}.` });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Không dịch được lời thoại cảnh này.";
      setSceneError(message);
      setRunMessage({ tone: "error", text: message });
    } finally {
      setDialogueTranslationSceneId("");
    }
  }

  async function translateAllMissingDialogue() {
    if (!project?.slug || dialogueTranslationSceneId || dialogueTranslationBatchProgress || dialogueTtsBatchProgress || ttsRunning || renderRunning || dialogueSavingSceneId || isRunning || runningScriptChunkId || generatingSceneId || batchMediaBusy || videoQueueRunning) return;
    const targets = filteredScenes.filter((scene) => {
      const segments = sceneDialogueSegments(scene, project.characters || []);
      return segments.length > 0 && segments.some((segment) => !segment.translations?.[dialogueTranslationLanguage]?.trim());
    });
    if (!targets.length) return;
    setDialogueTranslationBatchProgress(`0/${targets.length}`);
    setSceneError("");
    setRunMessage(null);
    let completed = 0;
    const failures: string[] = [];
    try {
      for (const scene of targets) {
        try {
          const saved = await saveDialogueSegments(scene, false);
          if (!saved) throw new Error("Không thể lưu timeline thoại.");
          await requestSceneDialogueTranslation(scene, dialogueTranslationLanguage, true);
          completed += 1;
        } catch (cause) {
          failures.push(`${sceneNumberLabel(scene)}: ${cause instanceof Error ? cause.message : "lỗi dịch"}`);
        }
        setDialogueTranslationBatchProgress(`${completed}/${targets.length}`);
      }
      const message = failures.length
        ? `Đã dịch ${completed}/${targets.length} cảnh; ${failures.length} cảnh lỗi. ${failures.slice(0, 2).join(" · ")}`
        : `Đã dịch lời thoại ${completed} cảnh sang ${voiceLanguageLabel(dialogueTranslationLanguage)}.`;
      setRunMessage({ tone: failures.length ? "error" : "success", text: message });
      if (failures.length) setSceneError(failures.slice(0, 3).join("\n"));
    } finally {
      setDialogueTranslationBatchProgress("");
    }
  }

  function updateScenePromptDraft(scene: ScenePreview, field: "imagePrompt" | "videoPrompt", value: string) {
    if (field === "videoPrompt") invalidateSceneVideoPromptPreview(scene.id);
    setScenePromptDrafts((current) => {
      const existing = current[scene.id] || {
        imagePrompt: sceneFieldValue(scene, "image_prompt", "imagePrompt"),
        videoPrompt: sceneFieldValue(scene, "video_prompt", "videoPrompt"),
      };
      return { ...current, [scene.id]: { ...existing, [field]: value } };
    });
  }

  async function saveScenePrompts(scene: ScenePreview) {
    if (!project?.slug || scenePromptSavingId || renderRunning || videoQueueRunning || generatingSceneId) return;
    const prompts = scenePromptDrafts[scene.id] || {
      imagePrompt: sceneFieldValue(scene, "image_prompt", "imagePrompt"),
      videoPrompt: sceneFieldValue(scene, "video_prompt", "videoPrompt"),
    };
    if (!prompts.imagePrompt.trim() || !prompts.videoPrompt.trim()) {
      setSceneError("Hãy giữ cả prompt tạo ảnh và prompt tạo video cho cảnh.");
      return;
    }
    setScenePromptSavingId(scene.id);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/prompts`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prompts),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu prompt cho cảnh.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((items) => items.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      invalidateSceneVideoPromptPreview(updatedScene.id);
      setScenePromptDrafts((current) => ({ ...current, [scene.id]: { imagePrompt: prompts.imagePrompt.trim(), videoPrompt: prompts.videoPrompt.trim() } }));
      await refresh();
      setRunMessage({ tone: "success", text: `Đã lưu prompt ảnh và video cho ${sceneNumberLabel(scene)}. Media cũ được đánh dấu cần tạo lại.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể lưu prompt cho cảnh.");
    } finally {
      setScenePromptSavingId("");
    }
  }

  async function requestDialogueExtraction(scene: ScenePreview) {
    if (!project?.slug) throw new Error("Không tìm thấy project hiện tại.");
    const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/dialogue`, { method: "POST" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw new Error(payload.message || `Không thể hoàn thiện thoại cho ${sceneNumberLabel(scene)}.`);
    const updatedScene = payload.scene as ScenePreview;
    setScenes((current) => current.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
    return { scene: updatedScene, model: String(payload.model || "Code Agent CLI") };
  }

  async function extractSceneDialogue(scene: ScenePreview) {
    if (dialogueExtractingSceneId || dialogueExtractBatchProgress || ttsRunning || renderRunning || isRunning || runningScriptChunkId) return;
    setDialogueExtractingSceneId(scene.id);
    setSceneError("");
    try {
      const result = await requestDialogueExtraction(scene);
      await refresh();
      setRunMessage({ tone: "success", text: `Đã tạo timeline và bổ sung chi tiết cho ${sceneNumberLabel(scene)} · ${sceneDialogueSegments(result.scene, characterProfiles).length} lượt thoại · ${result.model}.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể hoàn thiện thoại cho cảnh.");
    } finally {
      setDialogueExtractingSceneId("");
    }
  }

  async function extractFilteredSceneDialogues() {
    const targets = filteredScenes.filter(sceneNeedsDialogueExtraction);
    if (!targets.length || dialogueExtractingSceneId || dialogueExtractBatchProgress || ttsRunning || renderRunning || isRunning || runningScriptChunkId) return;
    setSceneError("");
    let completed = 0;
    const failures: string[] = [];
    for (const [index, scene] of targets.entries()) {
      setDialogueExtractingSceneId(scene.id);
      setDialogueExtractBatchProgress(`${index + 1}/${targets.length} · ${sceneNumberLabel(scene)}`);
      try {
        await requestDialogueExtraction(scene);
        completed += 1;
      } catch (cause) {
        failures.push(`${sceneNumberLabel(scene)}: ${cause instanceof Error ? cause.message : "lỗi không xác định"}`);
      }
    }
    setDialogueExtractingSceneId("");
    setDialogueExtractBatchProgress("");
    await refresh();
    setRunMessage({
      tone: failures.length ? "error" : "success",
      text: failures.length
        ? `Đã hoàn thiện ${completed}/${targets.length} cảnh. ${failures.slice(0, 2).join(" · ")}${failures.length > 2 ? ` · và ${failures.length - 2} lỗi khác` : ""}`
        : `Đã tạo timeline thoại và bổ sung chi tiết cho ${completed} cảnh. Kiểm tra lại người nói và timecode trước khi tạo TTS.`,
    });
    if (failures.length) setSceneError(failures[0]);
  }

  async function importDialogueSrt(scene: ScenePreview) {
    const draft = dialogueSrtDrafts[scene.id] || "";
    const durationSec = sceneDurationSeconds(scene);
    const existing = sceneDialogueSegments(scene, characterProfiles);
    const segments = parseDialogueSrt(draft, characterProfiles, durationSec * 1000, existing);
    if (!segments.length) {
      setSceneError(`Không tìm thấy cue SRT hợp lệ trong khoảng 0–${durationSec} giây. Mỗi cue cần timecode và lời thoại; có thể ghi [Tên nhân vật] trước câu.`);
      return;
    }
    updateDialogueDraft(scene.id, () => segments);
    setDialogueSrtDrafts((current) => ({ ...current, [scene.id]: "" }));
    setSceneError("");
    const saved = await saveDialogueSegments(scene, true, segments);
    if (saved) {
      setRunMessage({ tone: "success", text: `Đã nạp và lưu ${segments.length} cue SRT cho ${sceneNumberLabel(scene)}.` });
    }
  }

  async function syncSceneDialogueFromVideo(scene: ScenePreview) {
    if (!project?.slug || dialogueSyncingSceneId || dialogueSavingSceneId || ttsRunning || renderRunning || dialogueTranslationSceneId || dialogueTranslationBatchProgress || dialogueTtsBatchProgress || isRunning || runningScriptChunkId || generatingSceneId || batchMediaBusy || videoQueueRunning) return;
    setDialogueSyncingSceneId(scene.id);
    setSceneError("");
    setRunMessage(null);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/dialogue/sync-video`, {
        method: "POST",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || `Không thể đồng bộ timecode từ video ${sceneNumberLabel(scene)}.`);
      const updatedScene = payload.scene as ScenePreview;
      setScenes((items) => items.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      dialogueDirtySceneIdsRef.current.delete(scene.id);
      invalidateSceneVideoPromptPreview(scene.id);
      await refresh();
      setRunMessage({
        tone: "success",
        text: `Đã tách SRT & đồng bộ ${payload.matchedCount ?? payload.totalCount ?? 0}/${payload.totalCount ?? 0} câu từ video AI của ${sceneNumberLabel(scene)} (${payload.backend || "Whisper"}).`,
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Không thể đồng bộ timecode từ video AI.";
      setSceneError(message);
      setRunMessage({ tone: "error", text: message });
    } finally {
      setDialogueSyncingSceneId("");
    }
  }

  async function createLocation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = locationImageInputRef.current?.files?.[0];
    const sourceId = locationImageSource === "upload" ? Boolean(file) : locationImageSource === "project" ? Boolean(selectedLocationMediaSceneId) : Boolean(selectedLocationMaiVideoImageId);
    if (!project?.slug || !locationName.trim() || !sourceId) {
      setLocationError("Nhập tên bối cảnh và chọn ảnh tham chiếu bối cảnh.");
      return;
    }
    setLocationSaving(true);
    setLocationError("");
    try {
      const formData = new FormData();
      formData.append("name", locationName.trim());
      formData.append("aliases", locationAliases);
      formData.append("description", locationDescription.trim());
      if (locationImageSource === "upload" && file) formData.append("file", file);
      if (locationImageSource === "project") formData.append("sourceSceneId", selectedLocationMediaSceneId);
      if (locationImageSource === "maivideo") formData.append("maivideoMediaId", selectedLocationMaiVideoImageId);
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/locations`, { method: "POST", body: formData });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu hồ sơ bối cảnh.");
      setLocationName("");
      setLocationAliases("");
      setLocationDescription("");
      setSelectedLocationMediaSceneId("");
      setSelectedLocationMaiVideoImageId("");
      setLocationImageSource("upload");
      if (locationImageInputRef.current) locationImageInputRef.current.value = "";
      await refresh();
      setRunMessage({ tone: "success", text: `Đã lưu ảnh tham chiếu bối cảnh ${String((payload.location as ProjectLocation)?.name || "")}.` });
    } catch (cause) {
      setLocationError(cause instanceof Error ? cause.message : "Không thể lưu hồ sơ bối cảnh.");
    } finally {
      setLocationSaving(false);
    }
  }

  async function autoAssignSceneReferences() {
    if (!project?.slug || !filteredScenes.length || autoAssignCharactersBusy || batchMediaBusy || videoQueueRunning || sceneCharacterSaving) return;
    setAutoAssignCharactersBusy(true);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/auto-assign-characters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sceneIds: filteredScenes.map((scene) => scene.id), forceImageReferences: true }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể tự gán hồ sơ cho cảnh.");
      await loadScenes();
      const changedScenes = Number(payload.changedScenes) || 0;
      const changedReferenceScenes = Number(payload.changedReferenceScenes) || changedScenes;
      const addedAssignments = Number(payload.addedAssignments) || 0;
      const addedLocationAssignments = Number(payload.addedLocationAssignments) || 0;
      const unmatchedScenes = Number(payload.unmatchedScenes) || 0;
      const unmatchedLocationScenes = Number(payload.unmatchedLocationScenes) || 0;
      const unmatchedLocationNote = unmatchedLocationScenes ? ` · ${unmatchedLocationScenes} cảnh chưa khớp hồ sơ bối cảnh` : "";
      setRunMessage({
        tone: "success",
        text: changedReferenceScenes
          ? `Đã tự gán ${addedAssignments} nhân vật và ${addedLocationAssignments} bối cảnh vào ${changedReferenceScenes} cảnh${unmatchedScenes ? ` · ${unmatchedScenes} cảnh chưa khớp hồ sơ` : ""}${unmatchedLocationNote}.`
          : `Không có hồ sơ mới để gán${unmatchedScenes ? ` · ${unmatchedScenes} cảnh chưa khớp hồ sơ` : ""}${unmatchedLocationNote}.`,
      });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể tự gán hồ sơ cho cảnh.");
    } finally {
      setAutoAssignCharactersBusy(false);
    }
  }

  async function autoAssignGeneratedSceneReferences(output: unknown, forceImageReferences = false) {
    if (!project?.slug || !output || typeof output !== "object" || Array.isArray(output)) return undefined;
    const outputRecord = output as Record<string, unknown>;
    const sceneIds = [...new Set((Array.isArray(outputRecord.scenes) ? outputRecord.scenes : [])
      .flatMap((value) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        const record = value as Record<string, unknown>;
        const id = String(record.id || record.scene_id || "").trim();
        return id ? [id] : [];
      }))];
    if (!sceneIds.length) return undefined;
    const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/auto-assign-characters`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sceneIds, forceImageReferences }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể tự gán hồ sơ cho cảnh vừa tạo.");
    return payload as { changedReferenceScenes?: number; addedAssignments?: number; addedLocationAssignments?: number; unmatchedScenes?: number; unmatchedLocationScenes?: number };
  }

  const loadScenes = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (!project?.slug) return;
    if (scenesLoadInFlightRef.current) return;
    scenesLoadInFlightRef.current = true;
    const startEpoch = scenesMutationEpochRef.current;
    if (!silent) {
      setScenesLoading(true);
      setSceneError("");
    }
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes`, { cache: "no-store" });
      const rawText = await response.text();
      if (!response.ok) {
        let message = "Không thể tải danh sách cảnh.";
        try {
          const parsedError = JSON.parse(rawText) as { message?: string };
          if (parsedError?.message) message = parsedError.message;
        } catch {
          // Keep default Vietnamese error message if body is not JSON.
        }
        throw new Error(message);
      }
      if (silent && scenesMutationEpochRef.current !== startEpoch) return;
      if (silent && rawText === lastScenesPayloadRef.current) return;
      const payload = (rawText ? JSON.parse(rawText) : {}) as { scenes?: unknown[] };
      lastScenesPayloadRef.current = rawText;
      const nextScenes = Array.isArray(payload.scenes) ? payload.scenes as ScenePreview[] : [];
      setScenes((current) => silent ? mergePolledSceneMedia(current, nextScenes) : nextScenes);
      setSelectedSceneId((current) => current && nextScenes.some((scene) => scene.id === current) ? current : nextScenes[0]?.id || "");
    } catch (cause) {
      if (!silent) setSceneError(cause instanceof Error ? cause.message : "Không thể tải danh sách cảnh.");
    } finally {
      scenesLoadInFlightRef.current = false;
      if (!silent) setScenesLoading(false);
    }
  }, [project?.slug]);

  useEffect(() => {
    lastScenesPayloadRef.current = "";
  }, [project?.slug]);

  useEffect(() => {
    setScenePage(1);
  }, [project?.slug, sceneChunkFilter, sceneSearch, sceneReviewFilter, sceneAiReviewFilter, sceneMediaFilter, scenePageSize]);

  useEffect(() => {
    void loadScenes();
  }, [loadScenes, project?.completedChunks]);

  const hasActiveLocationReferences = Boolean(project.locations?.some(location => location.imageGeneration?.status === "running" || location.imageGeneration?.status === "queued"));
  useEffect(() => {
    if (!hasActiveLocationReferences) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [hasActiveLocationReferences, refresh]);

  const hasActiveSceneMediaJobs = scenes.some(sceneHasActiveMediaJob) || Boolean(project.sceneMediaJobs?.some((job) => job.status === "queued" || job.status === "running"));

  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === "visible") void loadScenes({ silent: true });
    };
    const timer = window.setInterval(poll, hasActiveSceneMediaJobs ? 3_000 : 15_000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [loadScenes, hasActiveSceneMediaJobs]);

  useEffect(() => {
    let active = true;
    fetch("/api/media-models", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || "Không tải được danh sách model media.");
        return payload as MediaModelCatalog;
      })
      .then((catalog) => {
        if (!active) return;
        setMediaCatalog(catalog);
        setMediaCatalogError("");
      })
      .catch((cause) => {
        if (!active) return;
        setMediaCatalogError(cause instanceof Error ? cause.message : "Không tải được danh sách model media.");
      });
    return () => { active = false; };
  }, [project?.slug]);

  useEffect(() => {
    let active = true;
    setVoiceCatalogLoading(true);
    fetch("/api/omnivoice/voices", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || "Không tải được danh sách voice.");
        if (active) setVoiceCatalog(payload as OmniVoiceCatalog);
      })
      .catch(() => { if (active) setVoiceCatalog(null); })
      .finally(() => { if (active) setVoiceCatalogLoading(false); });
    return () => { active = false; };
  }, [project?.slug]);

  const pendingPublishingJobs = useMemo(() => {
    const list: Array<{ key: string; kind: "thumbnail" | "outro"; scope: string; index: number; aspectRatio?: string }> = [];
    const pkg = project?.publishingPackage;
    if (!pkg) return list;
    const scopedSets: Array<[string, VideoPublishingSet | undefined]> = [["series", pkg.series], ...Object.entries(pkg.episodes || {})];
    for (const [scope, set] of scopedSets) {
      if (!set) continue;
      (set.thumbnails || []).forEach((thumb, index) => {
        for (const [ratio, job] of Object.entries(thumb.pendingJobs || {})) {
          if (job?.status === "running") list.push({ key: `thumb:${scope}:${index}:${ratio}`, kind: "thumbnail", scope, index, aspectRatio: ratio });
        }
      });
      (set.shorts || []).forEach((short, index) => {
        if (short.outroPendingJob?.status === "running") list.push({ key: `outro:${scope}:${index}`, kind: "outro", scope, index });
      });
    }
    return list;
  }, [project?.publishingPackage]);
  const pendingPublishingJobsRef = useRef(pendingPublishingJobs);
  useEffect(() => {
    pendingPublishingJobsRef.current = pendingPublishingJobs;
  }, [pendingPublishingJobs]);
  const hasPendingPublishingJobs = pendingPublishingJobs.length > 0;

  // Thumbnail / Outro 5s jobs are persisted with their provider job id. After a reload (or a server restart)
  // keep asking the server to resume polling the same job until it finishes; the server joins any job that
  // is already running, so this never submits a new paid job.
  useEffect(() => {
    const slug = project?.slug;
    if (!slug || !hasPendingPublishingJobs) return;
    const tick = () => {
      for (const job of pendingPublishingJobsRef.current) {
        if (publishingResumeInFlightRef.current.has(job.key)) continue;
        const lastAttemptAt = publishingResumeLastAttemptRef.current[job.key] || 0;
        if (Date.now() - lastAttemptAt < 8_000) continue;
        publishingResumeLastAttemptRef.current[job.key] = Date.now();
        publishingResumeInFlightRef.current.add(job.key);
        const url = job.kind === "thumbnail"
          ? `/api/projects/${encodeURIComponent(slug)}/publishing-package/thumbnail`
          : `/api/projects/${encodeURIComponent(slug)}/publishing-package/short`;
        const payload = job.kind === "thumbnail"
          ? { scope: job.scope, index: job.index, aspectRatio: job.aspectRatio, resume: true }
          : { action: "generate-outro", scope: job.scope, index: job.index, resume: true };
        fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
          .then((response) => response.json().catch(() => ({})))
          .catch(() => undefined)
          .finally(() => {
            publishingResumeInFlightRef.current.delete(job.key);
            void refresh();
          });
      }
    };
    tick();
    const timer = window.setInterval(tick, 10_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [project?.slug, hasPendingPublishingJobs, refresh]);

  const characterProfiles = useMemo(() => project.characters || [], [project.characters]);
  const locationProfiles = useMemo(() => project.locations || [], [project.locations]);
  const propProfiles = useMemo(() => project.props || [], [project.props]);
  const scenesById = useMemo(() => new Map(scenes.map((scene) => [scene.id, scene])), [scenes]);
  const scenesByChunkId = useMemo(() => {
    const map = new Map<string, ScenePreview[]>();
    for (const scene of scenes) {
      const list = map.get(scene.chunkId);
      if (list) list.push(scene);
      else map.set(scene.chunkId, [scene]);
    }
    return map;
  }, [scenes]);
  const charactersById = useMemo(() => new Map(characterProfiles.map((character) => [character.id, character])), [characterProfiles]);
  const locationsById = useMemo(() => new Map(locationProfiles.map((location) => [location.id, location])), [locationProfiles]);
  const propsById = useMemo(() => new Map(propProfiles.map((prop) => [prop.id, prop])), [propProfiles]);
  const dialogueSegmentsBySceneId = useMemo(() => {
    const map = new Map<string, DialogueSegment[]>();
    if (project?.presetId !== "ai-drama") return map;
    for (const scene of scenes) {
      map.set(scene.id, sceneDialogueSegments(scene, characterProfiles));
    }
    return map;
  }, [project?.presetId, scenes, characterProfiles]);
  const getSceneDialogueSegments = useCallback(
    (scene: ScenePreview) => dialogueSegmentsBySceneId.get(scene.id) || sceneDialogueSegments(scene, characterProfiles),
    [dialogueSegmentsBySceneId, characterProfiles],
  );

  const sceneChunks = useMemo(() => Array.from(new Set(scenes.map((scene) => scene.chunkId))).sort(), [scenes]);
  const sceneStats = useMemo(() => scenes.reduce((summary, scene) => {
    const review = sceneReviewStatus(scene);
    const aiReview = sceneAiReview(scene);
    summary[review] += 1;
    summary[`ai_${aiReview.status}`] += 1;
    if (sceneMediaReady(scene.media, project?.presetId === "ai-drama")) summary.ready += 1;
    else summary.missing += 1;
    if (sceneMediaReady(scene.media) && scene.media?.kind === "video" && scene.media.provider?.startsWith("maivideo")) summary.ai += 1;
    return summary;
  }, { unreviewed: 0, approved: 0, needs_changes: 0, ai_pending: 0, ai_passed: 0, ai_needs_changes: 0, ai_error: 0, ready: 0, missing: 0, ai: 0 }), [project?.presetId, scenes]);

  const filteredScenes = useMemo(() => {
    const search = sceneSearch.trim().toLowerCase();
    return scenes.filter((scene) => {
      if (sceneChunkFilter !== "all" && scene.chunkId !== sceneChunkFilter) return false;
      if (sceneReviewFilter !== "all" && sceneReviewStatus(scene) !== sceneReviewFilter) return false;
      if (hideApprovedScenes && sceneReviewStatus(scene) === "approved") return false;
      if (!sceneMatchesAiReviewFilter(scene, sceneAiReviewFilter)) return false;
      if (!sceneMatchesMediaFilter(scene, sceneMediaFilter, project?.presetId === "ai-drama")) return false;
      if (!search) return true;
      const searchable = [
        scene.id,
        scene.chunkId,
        sceneText(scene, "purpose", "beat_summary"),
        sceneText(scene, "dialogue_or_voiceover", "voiceText", "voiceover"),
        sceneText(scene, "video_prompt", "videoPrompt", "image_prompt", "imagePrompt"),
        scene.media?.provider || "",
      ].join(" ").toLowerCase();
      return searchable.includes(search);
    });
  }, [hideApprovedScenes, project?.presetId, sceneAiReviewFilter, sceneChunkFilter, sceneMediaFilter, sceneReviewFilter, sceneSearch, scenes]);

  const totalScenePages = Math.max(1, Math.ceil(filteredScenes.length / scenePageSize));
  const safeScenePage = Math.min(scenePage, totalScenePages);
  const scenePageStart = (safeScenePage - 1) * scenePageSize;
  const visibleFilteredScenes = useMemo(
    () => filteredScenes.slice(scenePageStart, scenePageStart + scenePageSize),
    [filteredScenes, scenePageStart, scenePageSize],
  );

  useEffect(() => {
    setSelectedSceneId((current) => current && filteredScenes.some((scene) => scene.id === current) ? current : filteredScenes[0]?.id || "");
  }, [filteredScenes]);

  useEffect(() => {
    const currentScene = scenes.find((scene) => scene.id === selectedSceneId);
    setSceneReviewNote(currentScene ? sceneText(currentScene, "reviewNote", "review_note") : "");
  }, [scenes, selectedSceneId]);

  const preset = project ? STORY_PRESETS[project.presetId] : STORY_PRESETS["ai-story"];
  const progress = project ? projectProgress(project) : 0;

  const chunks = useMemo(() => {
    if (!project) return [];
    return project.chunks.map((storedChunk, index) => {
      const isDone = storedChunk.status === "completed";
      const isRunningChunk = storedChunk.status === "processing";
      const isFailed = storedChunk.status === "failed" || storedChunk.status === "needs_review";
      const completedInChunk = storedChunk.generatedScenes;
      return {
        id: storedChunk.id,
        episodeNumber: index + 1,
        range: `S${String(storedChunk.sceneStart).padStart(3, "0")}–S${String(storedChunk.sceneEnd).padStart(3, "0")}`,
        scenes: `${completedInChunk}/${storedChunk.sceneEnd - storedChunk.sceneStart + 1}`,
        status: isDone ? "done" : isRunningChunk ? "running" : isFailed ? "review" : "queued",
        label: isDone ? "Hoàn tất" : isRunningChunk ? "Đang tạo" : isFailed ? "Cần xử lý" : "Đang chờ",
        tone: isDone ? "green" : isRunningChunk ? "orange" : isFailed ? "red" : "gray",
        time: isDone ? "Đã lưu" : isRunningChunk ? "Đang chạy" : isFailed ? (storedChunk.error || "Có lỗi") : "Xếp hàng",
        render: storedChunk.render,
        tts: storedChunk.tts,
        hasScript: Boolean(storedChunk.outputPath),
      };
    });
  }, [project]);

  const episodeReadinessByChunkId = useMemo(() => {
    const map = new Map<string, AiDramaEpisodeReadiness>();
    if (!project) return map;
    for (const chunk of project.chunks) {
      map.set(chunk.id, evaluateAiDramaEpisodeReadiness(project, chunk, scenesByChunkId.get(chunk.id) || []));
    }
    return map;
  }, [project, scenesByChunkId]);

  const batchRenderSelection = useMemo(() => {
    if (!project) return { readyChunks: [], skippedIncompleteChunks: [] };
    return selectBatchRenderableEpisodes(project, scenes);
  }, [project, scenes]);

  const visibleChunks = chunks.filter((chunk) => activeFilter === "Tất cả" || (activeFilter === "Đang xử lý" && chunk.status === "running") || (activeFilter === "Cần review" && chunk.status === "review"));
  const basePendingEpisodeRenders = project?.chunks.filter((chunk) => Boolean(chunk.outputPath) && chunk.status !== "processing" && chunk.render?.status !== "running" && (chunk.render?.stale === true || chunk.render?.status !== "completed")) || [];
  const pendingEpisodeRenders = project?.presetId === "ai-drama"
    ? (scenesLoading ? [] : batchRenderSelection.readyChunks)
    : batchRenderSelection.readyChunks;
  const incompleteEpisodeRenders = project?.presetId === "ai-drama"
    ? (scenesLoading ? basePendingEpisodeRenders : batchRenderSelection.skippedIncompleteChunks.map((item) => item.chunk))
    : [];
  const allProjectEpisodesVideosReady = project?.presetId !== "ai-drama"
    ? true
    : !scenesLoading && Boolean(project.chunks.length) && project.chunks.every((chunk) => Boolean(chunk.outputPath) && episodeReadinessByChunkId.get(chunk.id)?.ready === true);
  const projectRenderBlockedByIncompleteVideos = project?.presetId === "ai-drama" && renderSettings.renderer !== "blender" && !allProjectEpisodesVideosReady;
  const pendingEpisodeTts = project?.chunks.filter((chunk) => Boolean(chunk.outputPath) && chunk.tts?.status !== "completed" && chunk.tts?.status !== "not_needed") || [];
  const scriptGenerationBusy = isRunning || Boolean(runningScriptChunkId);
  const scriptBlocksIndependentTasks = project?.presetId !== "ai-drama" && scriptGenerationBusy;
  const episodeExtensionBusy = isRunning || Boolean(runningScriptChunkId) || renderRunning || ttsRunning || videoQueueRunning || Boolean(generatingSceneId) || project?.render?.status === "running" || project?.videoQueue?.status === "running" || Boolean(project?.chunks.some((chunk) => chunk.status === "processing" || chunk.render?.status === "running" || chunk.tts?.status === "running"));
  const scriptActionBusy = () => {
    const sharedTaskBusy = isRunning || Boolean(runningScriptChunkId) || renderRunning || ttsRunning;
    if (project?.presetId === "ai-drama") return sharedTaskBusy;
    return sharedTaskBusy || batchMediaBusy || videoQueueRunning || Boolean(generatingSceneId) || Boolean(profileBusyId) || profileBatchKinds.size > 0;
  };

  async function saveSource() {
    if (!project) return;
    setRunMessage(null);
    try {
      const saved = await updateProject(project.slug, { sourceUrl, sourceText });
      if (sourceUrl.trim() && !saved?.sourceText?.trim()) {
        const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/ingest-source`, { method: "POST" });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || "Không lấy được transcript từ URL.");
        await refresh();
        setRunMessage({ tone: "success", text: "Đã lưu link và tự lấy transcript từ MaiVideo." });
      } else {
        setRunMessage({ tone: "success", text: "Đã lưu URL và transcript/brief vào dự án." });
      }
    } catch (error) {
      setRunMessage({ tone: "error", text: error instanceof Error ? error.message : "Không thể lưu nguồn." });
    }
  }

  async function generateAudioStoryChunkTts(chunkId: string): Promise<{ note: string; failed: boolean }> {
    if (!project?.slug || project.presetId === "ai-drama") return { note: "", failed: false };
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/chunks/${encodeURIComponent(chunkId)}/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: false }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không tạo được audio TTS.");
      if (payload.status === "not_needed") return { note: " · không có lời đọc cần TTS", failed: false };
      const failureCount = Number(payload.failed) || 0;
      return {
        note: ` · TTS ${Number(payload.completed) || 0}/${Number(payload.total) || 0}${failureCount ? ` · ${failureCount} lỗi` : ""}`,
        failed: payload.status !== "completed",
      };
    } catch (cause) {
      return {
        note: ` · TTS chưa hoàn tất: ${cause instanceof Error ? cause.message : "lỗi không xác định"}`,
        failed: true,
      };
    }
  }

  async function runNextChunk() {
    if (!project || scriptActionBusy()) return;
    setIsRunning(true);
    setRunMessage(null);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/run-chunk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.message || "Không thể chạy chunk.");
      const audioTts = result.chunk?.id ? await generateAudioStoryChunkTts(result.chunk.id) : { note: "", failed: false };
      let referenceAssignment: Awaited<ReturnType<typeof autoAssignGeneratedSceneReferences>> = undefined;
      let referenceAssignmentFailed = false;
      if (project.presetId === "ai-drama") {
        try {
          referenceAssignment = await autoAssignGeneratedSceneReferences(result.output, true);
        } catch {
          referenceAssignmentFailed = true;
        }
      }
      await refresh();
      await loadScenes();
      const mediaSummary = result.output?.media_summary && typeof result.output.media_summary === "object" ? result.output.media_summary : {};
      const mediaStatus = project.presetId === "ai-drama"
        ? "Kịch bản và prompt đã sẵn sàng để duyệt; ảnh cảnh, video và TTS dùng nút riêng."
        : `Media ${Number(mediaSummary.ready) || 0}/${Number(mediaSummary.requested) || 0} cảnh${audioTts.note}.`;
      const referenceStatus = referenceAssignment?.changedReferenceScenes
        ? ` Đã tự gán ${Number(referenceAssignment.addedAssignments) || 0} nhân vật và ${Number(referenceAssignment.addedLocationAssignments) || 0} bối cảnh vào ${referenceAssignment.changedReferenceScenes} cảnh.`
        : referenceAssignmentFailed ? " Chưa tự gán được hồ sơ cho các cảnh vừa tạo." : "";
      const createCharacterImages = project.presetId === "ai-drama" && characterProfilesMissingImage.length > 0;
      setRunMessage({ tone: audioTts.failed || Number(mediaSummary.failed) > 0 || referenceAssignmentFailed ? "error" : "success", text: `Đã lưu ${result.chunk?.generatedScenes || 0} cảnh vào ${result.chunk?.outputPath || "data/outputs"}. ${mediaStatus}${referenceStatus}${createCharacterImages ? " Đang tự tạo ảnh tham chiếu cho hồ sơ nhân vật còn thiếu." : ""}` });
      if (createCharacterImages) void generateDramaProfileImages("characters");
    } catch (error) {
      setRunMessage({ tone: "error", text: error instanceof Error ? error.message : "Tác vụ thất bại." });
    } finally {
      setIsRunning(false);
    }
  }

  async function appendEpisodes() {
    if (!project?.slug || extendingEpisodes || project.scriptMode === "manual") return;
    setExtendingEpisodes(true);
    setRunMessage(null);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/episodes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ episodeCount: extendEpisodeCount }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể thêm tập mới.");
      const firstEpisode = project.chunks.length + 1;
      const lastEpisode = firstEpisode + extendEpisodeCount - 1;
      await refresh();
      await loadScenes();
      setShowExtendEpisodes(false);
      setRunMessage({ tone: "success", text: `Đã thêm khung trống cho Tập ${String(firstEpisode).padStart(2, "0")}–${String(lastEpisode).padStart(2, "0")}. Nhập JSON riêng cho từng tập.` });
    } catch (error) {
      setRunMessage({ tone: "error", text: error instanceof Error ? error.message : "Không thể thêm tập mới." });
    } finally {
      setExtendingEpisodes(false);
    }
  }

  function episodeScriptTemplate(chunkId: string) {
    const target = project.chunks.find((chunk) => chunk.id === chunkId);
    if (!target) return "";
    const savedScenes = new Map(scenes.map((scene) => [scene.id, scene]));
    let timelineStartSec = 0;
    for (let sceneNumber = 1; sceneNumber < target.sceneStart; sceneNumber += 1) {
      const saved = savedScenes.get(`S${String(sceneNumber).padStart(3, "0")}`);
      const declaredDuration = Number(saved?.duration_sec ?? saved?.durationSec);
      const start = Number(saved?.start_sec ?? saved?.startSec);
      const end = Number(saved?.end_sec ?? saved?.endSec);
      const duration = Number.isFinite(declaredDuration) && declaredDuration > 0
        ? declaredDuration
        : Number.isFinite(end - start) && end > start ? end - start : Number(project.sceneDurationSec || 15);
      timelineStartSec += duration;
    }
    const chunkIndex = project.chunks.findIndex((chunk) => chunk.id === chunkId);
    return createEpisodeScriptTemplate(target.id, target.sceneStart, target.sceneEnd, timelineStartSec, {
      contentGenre: project.contentGenre,
      secondaryGenres: project.secondaryGenres,
      visualStyle: project.visualStyle,
      imageStyle: project.imageStyle,
      language: project.language,
      existing_locations: (project.locations || []).map(location => ({ name: location.name, description: location.description })),
      is_final_episode: chunkIndex >= 0 && chunkIndex === project.chunks.length - 1,
    });
  }

  function episodeScriptDraftFor(target: { id: string; sceneStart: number; sceneEnd: number }): string | undefined {
    const savedDraft = episodeScriptDrafts[target.id];
    return savedDraft !== undefined && !isUneditedLegacyEpisodeTemplateDraft(savedDraft, target)
      ? savedDraft
      : undefined;
  }

  async function importEpisodeBundle(bundle: unknown, preserveProjectStructure = false) {
    if (!project?.slug || importingScripts) return false;
    setImportingScripts(true);
    setRunMessage(null);
    try {
      const submitImport = async (replace: boolean) => {
        const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/import-scripts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bundle, replace, preserveProjectStructure }),
        });
        const payload = await response.json().catch(() => ({}));
        return { response, payload };
      };

      let { response, payload } = await submitImport(false);
      if (response.status === 409 && payload.code === "CHUNK_OUTPUT_EXISTS") {
        const conflictingChunks = Array.isArray(payload.conflictingChunks) ? payload.conflictingChunks.join(", ") : "các tập đã có kịch bản";
        const confirmed = window.confirm(`Các tập ${conflictingChunks} đã có kịch bản. Bạn muốn ghi đè nội dung các tập đó?`);
        if (!confirmed) {
          setRunMessage({ tone: "error", text: "Đã hủy nhập JSON; các tập hiện tại được giữ nguyên." });
          return false;
        }
        ({ response, payload } = await submitImport(true));
      }
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể nhập kịch bản JSON.");

      await refresh();
      await loadScenes();
      const imported = Array.isArray(payload.imported) ? payload.imported : [];
      if (imported[0]?.chunkId) setViewingScriptChunkId(String(imported[0].chunkId));
      const sceneCount = imported.reduce((total: number, episode: { sceneCount?: number }) => total + (Number(episode.sceneCount) || 0), 0);
      const replaced = Array.isArray(payload.replaced) && payload.replaced.length ? ` · ghi đè ${payload.replaced.join(", ")}` : "";
      const publishingImported = payload.publishingImported && typeof payload.publishingImported === "object" ? payload.publishingImported as { series?: boolean; episodes?: unknown[] } : undefined;
      const publishingEpisodeCount = Array.isArray(publishingImported?.episodes) ? publishingImported.episodes.length : 0;
      const publishingSummary = publishingImported
        ? publishingImported.series || publishingEpisodeCount
          ? ` · title/thumbnail: ${[
            publishingImported.series ? "toàn series" : "",
            publishingEpisodeCount ? `${publishingEpisodeCount} tập` : "",
          ].filter(Boolean).join(" + ")}`
          : " · JSON không có gói title/thumbnail"
        : "";
      const pacingWarnings = Array.isArray(payload.warnings) ? payload.warnings : [];
      setRunMessage({ tone: "success", text: `Đã nhập ${imported.length} tập · ${sceneCount} cảnh từ JSON${publishingSummary}${replaced}.${payload.locationReferences?.pending ? ` Còn ${payload.locationReferences.pending} bối cảnh chưa có ảnh tham chiếu.` : ""}${pacingWarnings.length ? ` Cảnh báo: ${pacingWarnings.join("; ")}` : ""}` });
      return true;
    } catch (cause) {
      setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Không thể nhập kịch bản JSON." });
      return false;
    } finally {
      setImportingScripts(false);
    }
  }

  async function loadEpisodeScriptChunk(chunkId: string) {
    const target = project?.chunks.find((chunk) => chunk.id === chunkId);
    if (!target) return;
    const loadToken = ++episodeScriptLoadTokenRef.current;
    const draft = episodeScriptDraftFor(target);
    setEpisodeScriptChunkId(chunkId);
    setEpisodeScriptDraft(draft ?? "");
    setEpisodeScriptLoading(false);
    if (draft !== undefined || !target.outputPath || !project?.slug) return;

    setEpisodeScriptLoading(true);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/chunks/${encodeURIComponent(chunkId)}/script`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.script) throw new Error(payload.message || "Không đọc được JSON đã lưu của tập này.");
      if (loadToken !== episodeScriptLoadTokenRef.current) return;
      const savedJson = JSON.stringify(payload.script, null, 2);
      setEpisodeScriptDraft(savedJson);
      setEpisodeScriptDrafts((current) => ({ ...current, [chunkId]: savedJson }));
    } catch (cause) {
      if (loadToken === episodeScriptLoadTokenRef.current) {
        setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Không đọc được JSON đã lưu của tập này." });
      }
    } finally {
      if (loadToken === episodeScriptLoadTokenRef.current) setEpisodeScriptLoading(false);
    }
  }

  function openEpisodeScriptEditor(chunkId?: string) {
    if (!project?.chunks.length) return;
    const target = (chunkId ? project.chunks.find((chunk) => chunk.id === chunkId) : undefined)
      || project.chunks.find((chunk) => !chunk.outputPath)
      || project.chunks[0];
    setRunMessage(null);
    setEpisodeScriptEditorOpen(true);
    void loadEpisodeScriptChunk(target.id);
  }

  function selectEpisodeScriptChunk(chunkId: string) {
    setRunMessage(null);
    void loadEpisodeScriptChunk(chunkId);
  }

  function updateEpisodeScriptDraft(value: string) {
    setEpisodeScriptDraft(value);
    if (episodeScriptChunkId) setEpisodeScriptDrafts((current) => ({ ...current, [episodeScriptChunkId]: value }));
  }

  async function importEpisodeScriptDraft() {
    try {
      const bundle = JSON.parse(episodeScriptDraft) as Record<string, unknown>;
      if (bundle.schema !== "scene-script.v1") throw new Error("Mẫu nhập từng tập cần schema scene-script.v1; hãy nhập đúng một tập mỗi lần.");
      const chunkId = String(bundle.chunk_id || "").trim().toUpperCase();
      if (chunkId !== episodeScriptChunkId) throw new Error(`Bạn đang chọn ${episodeScriptChunkId}, nhưng JSON có chunk_id ${chunkId || "trống"}. Hãy chọn đúng tập hoặc sửa chunk_id trong JSON.`);
      if (/\[[^\]]+\]/.test(episodeScriptDraft) && !window.confirm("JSON vẫn còn nội dung mẫu trong dấu [ ]. Bạn muốn nhập tiếp không?")) return;
      await importEpisodeBundle(bundle, true);
    } catch (cause) {
      setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Không thể đọc JSON kịch bản." });
    }
  }

  async function copyEpisodeScriptDraft() {
    const draft = episodeScriptDraft.trim();
    const target = project.chunks.find((chunk) => chunk.id === episodeScriptChunkId);
    const contentToCopy = draft || (target ? episodeScriptTemplate(target.id) : "");
    if (!contentToCopy) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Trình duyệt không hỗ trợ clipboard.");
      await navigator.clipboard.writeText(contentToCopy);
      setRunMessage({ tone: "success", text: draft ? `Đã sao chép JSON kịch bản ${episodeScriptChunkId}.` : `Đã sao chép JSON mẫu cho tập ${episodeScriptChunkId}.` });
    } catch {
      setRunMessage({ tone: "error", text: "Không thể sao chép. Hãy kiểm tra quyền clipboard của trình duyệt." });
    }
  }

  async function runScriptChunk(chunkId: string, episodeNumber: number) {
    if (!project?.slug || scriptActionBusy()) return;
    setRunningScriptChunkId(chunkId);
    setRunMessage(null);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/run-chunk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chunkId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || `Không chạy được kịch bản Tập ${episodeNumber}.`);
      const audioTts = payload.chunk?.id ? await generateAudioStoryChunkTts(payload.chunk.id) : { note: "", failed: false };
      let referenceAssignment: Awaited<ReturnType<typeof autoAssignGeneratedSceneReferences>> = undefined;
      let referenceAssignmentFailed = false;
      if (project.presetId === "ai-drama") {
        try {
          referenceAssignment = await autoAssignGeneratedSceneReferences(payload.output, true);
        } catch {
          referenceAssignmentFailed = true;
        }
      }
      await refresh();
      await loadScenes();
      setViewingScriptChunkId(chunkId);
      const mediaSummary = payload.output?.media_summary && typeof payload.output.media_summary === "object" ? payload.output.media_summary : {};
      const mediaStatus = project.presetId === "ai-drama"
        ? "Duyệt prompt rồi dùng nút riêng để tạo ảnh cảnh, video và TTS."
        : `Media ${Number(mediaSummary.ready) || 0}/${Number(mediaSummary.requested) || 0} cảnh${audioTts.note}.`;
      const referenceStatus = referenceAssignment?.changedReferenceScenes
        ? ` Đã tự gán ${Number(referenceAssignment.addedAssignments) || 0} nhân vật và ${Number(referenceAssignment.addedLocationAssignments) || 0} bối cảnh vào ${referenceAssignment.changedReferenceScenes} cảnh.`
        : referenceAssignmentFailed ? " Chưa tự gán được hồ sơ cho các cảnh vừa tạo." : "";
      const createCharacterImages = project.presetId === "ai-drama" && characterProfilesMissingImage.length > 0;
      setRunMessage({ tone: audioTts.failed || Number(mediaSummary.failed) > 0 || referenceAssignmentFailed ? "error" : "success", text: `Đã chạy và lưu kịch bản Tập ${String(episodeNumber).padStart(2, "0")} · ${payload.chunk?.generatedScenes || 0} cảnh. ${mediaStatus}${referenceStatus}${createCharacterImages ? " Đang tự tạo ảnh tham chiếu cho hồ sơ nhân vật còn thiếu." : ""}` });
      if (createCharacterImages) void generateDramaProfileImages("characters");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Không chạy được kịch bản tập.";
      await refresh().catch(() => undefined);
      setSceneError(message);
      setRunMessage({ tone: "error", text: message });
    } finally {
      setRunningScriptChunkId("");
    }
  }

  async function runAiPrecheck() {
    if (!project?.slug || aiReviewRunning) return;
    const chunksNeedingAi = new Set(scenes.filter((scene) => {
      const status = sceneAiReview(scene).status;
      return status === "pending" || status === "error";
    }).map((scene) => scene.chunkId));
    const targets = project.chunks.filter((chunk) => chunk.outputPath && chunksNeedingAi.has(chunk.id));
    if (!targets.length) {
      setRunMessage({ tone: "success", text: "Tất cả cảnh đã có kết quả AI pre-check. Có thể chuyển sang người dùng xác nhận." });
      return;
    }
    setAiReviewRunning(true);
    setSceneError("");
    setRunMessage(null);
    let latestScenes = scenes;
    try {
      for (let index = 0; index < targets.length; index += 1) {
        const chunk = targets[index];
        setAiReviewProgress(`Đang chấm ${chunk.id} · ${index + 1}/${targets.length}`);
        const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/ai-review`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chunkId: chunk.id }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) throw new Error(payload.message || `AI pre-check ${chunk.id} thất bại.`);
        const evaluated = Array.isArray(payload.scenes) ? payload.scenes as ScenePreview[] : [];
        const evaluatedById = new Map(evaluated.map((scene) => [scene.id, scene]));
        latestScenes = latestScenes.map((scene) => {
          const evaluatedScene = evaluatedById.get(scene.id);
          return evaluatedScene ? { ...scene, ...evaluatedScene } : scene;
        });
        setScenes(latestScenes);
      }
      await refresh();
      await loadScenes();
      setRunMessage({ tone: "success", text: `AI đã pre-check ${targets.length} chunk. Người dùng có thể bắt đầu duyệt các cảnh.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "AI pre-check thất bại.");
    } finally {
      setAiReviewProgress("");
      setAiReviewRunning(false);
    }
  }

  async function runContinuityQa() {
    if (!project?.slug || continuityRunning) return;
    setContinuityRunning(true);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/continuity-qa`, { method: "POST" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Continuity QA thất bại.");
      await refresh();
      setRunMessage({ tone: payload.report?.status === "passed" ? "success" : "error", text: `Continuity QA ${payload.report?.score || 0}/100 · ${payload.report?.issueCount || 0} điểm cần kiểm tra.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Continuity QA thất bại.");
    } finally {
      setContinuityRunning(false);
    }
  }

  async function queueVideoJobs(
    onlyMissing: boolean,
    targetScenes: ScenePreview[] = scenes,
    settings?: MediaGenerationSettings,
    runAfterQueue = false,
    regenerate = false,
  ) {
    if (!project?.slug || !targetScenes.length || scriptBlocksIndependentTasks || ttsRunning || generatingSceneId || videoQueueRunning) return;
    if ((settings || batchMediaSettings).videoProvider === "seedance") {
      setRunMessage({ tone: "error", text: "Seedance trực tiếp từ seedance.maivideo.top đang tạm ẩn. Chọn MaiVideo, Muse.ai hoặc Flow trước khi xếp job mới." });
      return;
    }
    setSceneError("");
    try {
      if (settings) await applyBatchSceneMediaSettings(targetScenes, settings);
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/video-queue`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onlyMissing: regenerate ? false : onlyMissing, regenerate, sceneIds: targetScenes.map((scene) => scene.id), concurrency: 0 }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể xếp hàng video AI.");
      await refresh();
      setRunMessage({ tone: "success", text: `Đã xếp ${payload.added || 0} job video AI${payload.retried ? ` · retry ${payload.retried}` : ""}.${runAfterQueue ? " Bắt đầu chạy queue…" : " Chưa gọi API trong bước này."}` });
      if (runAfterQueue) await runVideoQueue(Number(payload.added) || targetScenes.length);
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể xếp hàng video AI.");
    }
  }

  async function controlVideoQueue(action: "pause" | "resume" | "retry_failed" | "cancel") {
    if (!project?.slug) return;
    if (action !== "pause" && action !== "cancel" && (scriptBlocksIndependentTasks || ttsRunning || batchMediaBusy || generatingSceneId)) return;
    if (action === "pause" || action === "cancel") videoQueueStopRef.current = true;
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/video-queue/control`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể cập nhật queue.");
      await refresh();
      if (action === "cancel") await loadScenes({ silent: true });
      const remoteQueueCancelNote = remoteCancelNote(payload);
      setRunMessage({
        tone: "success",
        text: action === "cancel"
          ? `Đã huỷ tạo video trong queue${remoteQueueCancelNote}.`
          : action === "pause"
            ? "Đã yêu cầu dừng queue sau khi các job đang chạy hoàn tất."
            : action === "resume"
              ? "Đã tiếp tục queue video AI."
              : "Đã đưa các job lỗi về queue để retry.",
      });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể cập nhật queue.");
    }
  }

  async function runVideoQueue(queuedCount?: number) {
    if (!project?.slug || videoQueueRunning || scriptBlocksIndependentTasks || ttsRunning || generatingSceneId) return;
    videoQueueStopRef.current = false;
    setVideoQueueRunning(true);
    setSceneError("");
    let processed = 0;
    const failures: string[] = [];
    const workerCount = Math.max(1, queuedCount || (videoQueueSummary.queued + videoQueueSummary.running) || 1);
    try {
      const worker = async () => {
        try {
          while (!videoQueueStopRef.current) {
            const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/video-queue/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limit: 0 }) });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.message || "Video queue thất bại.");
            if (!payload.processed) break;
            if (!payload.ok && !payload.retryQueued) failures.push(payload.message || "Một job video AI thất bại.");
            processed += 1;
            setBatchMediaProgress(`Video queue · ${processed} job đã xử lý`);
            if (payload.retryQueued) {
              const retriedJob = payload.queue?.jobs?.find((job: { id: string }) => job.id === payload.jobId);
              const attempt = Math.max(1, Number(retriedJob?.attempt) || 1);
              await new Promise((resolve) => window.setTimeout(resolve, Math.min(1_000 * (2 ** (attempt - 1)), 8_000)));
            }
            if (!payload.summary?.queued) break;
          }
        } catch (cause) {
          failures.push(cause instanceof Error ? cause.message : "Video queue thất bại.");
          videoQueueStopRef.current = true;
        }
      };
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      if (processed) {
        await refresh();
        await loadScenes();
      }
      if (failures.length) setRunMessage({ tone: "error", text: `Queue đã xử lý ${processed} job; lỗi: ${failures.slice(0, 3).join("; ")}${failures.length > 3 ? `; và ${failures.length - 3} lỗi khác` : ""}` });
      else if (processed) setRunMessage({ tone: "success", text: `Queue đã xử lý ${processed} job video AI. Có thể tiếp tục bất cứ lúc nào nếu còn job.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Video queue thất bại.");
    } finally {
      setBatchMediaProgress("");
      setVideoQueueRunning(false);
    }
  }

  async function renderProjectVideo() {
    if (!project?.slug || renderRunning || ttsRunning || isRunning || runningScriptChunkId) return;
    if (project.presetId === "ai-drama" && renderSettings.renderer !== "blender" && !allProjectEpisodesVideosReady) {
      const incompleteLabels = scenesLoading
        ? ["đang tải danh sách cảnh"]
        : project.chunks
          .map((chunk, index) => ({ chunk, episodeNumber: index + 1, readiness: episodeReadinessByChunkId.get(chunk.id) }))
          .filter(({ chunk, readiness }) => !chunk.outputPath || !readiness?.ready)
          .map(({ chunk, episodeNumber, readiness }) => {
            const label = `Tập ${String(episodeNumber).padStart(2, "0")}`;
            if (!chunk.outputPath) return `${label} (chưa có kịch bản)`;
            if (!readiness) return label;
            return readiness.activeJobCount > 0 && readiness.readyVideoCount === readiness.expectedCount
              ? `${label} (còn video đang tạo)`
              : `${label} (${readiness.readyVideoCount}/${readiness.expectedCount} video)`;
          });
      const message = `Chưa thể render toàn dự án vì vẫn còn tập chưa hoàn thành đủ video: ${incompleteLabels.slice(0, 3).join(", ")}${incompleteLabels.length > 3 ? ` và ${incompleteLabels.length - 3} tập khác` : ""}.`;
      setSceneError(message);
      setRunMessage({ tone: "error", text: message });
      return;
    }
    setProjectRenderRunning(true);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/render`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "video", settings: renderSettings }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Render MP4 thất bại.");
      await refresh();
      const fallbackCount = Number(payload.render?.missingMedia) || 0;
      const audioReady = Boolean(payload.render?.audioReady);
      const stale = Boolean(payload.render?.stale);
      const usedBlender = renderSettings.renderer === "blender";
      setRunMessage({
        tone: !stale && (usedBlender || (audioReady && fallbackCount === 0)) ? "success" : "error",
        text: `Đã render MP4 bằng ${usedBlender ? "Blender local" : "FFmpeg"}${usedBlender ? " · lưu kèm file .blend" : audioReady ? " · đã có tiếng TTS hoặc tiếng gốc" : " · không có tiếng TTS hoặc tiếng gốc, đã tạo kèm SRT"}${fallbackCount ? ` · ${fallbackCount} cảnh dùng media dự phòng` : ""}${stale ? " · dữ liệu đổi trong lúc render, cần render lại" : ""}.`,
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Render MP4 thất bại.";
      setSceneError(message);
      setRunMessage({ tone: "error", text: message });
    } finally {
      setProjectRenderRunning(false);
    }
  }

  async function renderChunkVideo(chunkId: string, episodeNumber: number, language = "") {
    const renderKey = episodeRenderKey(chunkId, language);
    if (!project?.slug || projectRenderRunning || batchRenderRunning || renderingChunkKeysRef.current.has(renderKey) || ttsRunning || isRunning || runningScriptChunkId) return;
    if (project.presetId === "ai-drama") {
      const readiness = episodeReadinessByChunkId.get(chunkId);
      if (scenesLoading || !readiness?.ready) {
        const episodeLabel = `Tập ${String(episodeNumber).padStart(2, "0")}`;
        const detail = scenesLoading
          ? "đang tải danh sách cảnh"
          : readiness
            ? readiness.activeJobCount > 0 && readiness.readyVideoCount === readiness.expectedCount
              ? `còn ${readiness.activeJobCount} video đang tạo`
              : `${readiness.readyVideoCount}/${readiness.expectedCount} video sẵn sàng`
            : "chưa đủ video";
        const message = `Chưa thể ghép ${episodeLabel}: ${detail}. Hãy hoàn tất toàn bộ video trong tập trước khi ghép.`;
        setSceneError(message);
        setRunMessage({ tone: "error", text: message });
        return;
      }
    }
    renderingChunkKeysRef.current.add(renderKey);
    setRenderingChunkKeys((current) => ({ ...current, [renderKey]: true }));
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/chunks/${encodeURIComponent(chunkId)}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: renderSettings, ...(language ? { language } : {}) }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || `Không ghép được Tập ${episodeNumber}.`);
      await refresh();
      const render = payload.render as { audioReady?: boolean; missingMedia?: number; sceneCount?: number; stale?: boolean } | undefined;
      const warnings = [
        render?.audioReady ? "đã có tiếng TTS hoặc tiếng gốc" : "chưa có tiếng, đã tạo SRT riêng",
        render?.missingMedia ? `${render.missingMedia} cảnh dùng media dự phòng` : "",
        render?.stale ? "dữ liệu đổi trong lúc ghép, cần ghép lại" : "",
      ].filter(Boolean).join(" · ");
      setRunMessage({ tone: render?.audioReady && !render.missingMedia && !render.stale ? "success" : "error", text: `Đã ghép Tập ${String(episodeNumber).padStart(2, "0")}${language ? ` · voice ${voiceLanguageLabel(language)}` : ""} · ${render?.sceneCount || 0} cảnh · ${warnings}.` });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Ghép video tập thất bại.";
      await refresh().catch(() => undefined);
      setSceneError(message);
      setRunMessage({ tone: "error", text: message });
    } finally {
      renderingChunkKeysRef.current.delete(renderKey);
      setRenderingChunkKeys((current) => {
        if (!current[renderKey]) return current;
        const next = { ...current };
        delete next[renderKey];
        return next;
      });
    }
  }

  async function generatePublishingPackage(targetScope = publishingScope) {
    const scope = targetScope;
    const ratio = thumbnailAspectRatio;
    if (!project?.slug || publishingBusyScopesRef.current.has(scope)) return;
    publishingBusyScopesRef.current.add(scope);
    setPublishingBusyScopes((current) => ({ ...current, [scope]: true }));
    setPublishingErrorsByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });
    setPublishingNoticesByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/publishing-package`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope,
          thumbnailAspectRatio: ratio,
          shortLanguage,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không tạo được gợi ý title và thumbnail.");
      await refresh();
      const scopePrefix = `${scope}:`;
      setShortSelectedSceneIdsByKey((curr) => {
        const next: Record<string, string[]> = {};
        for (const [k, v] of Object.entries(curr)) {
          if (!k.startsWith(scopePrefix)) next[k] = v;
        }
        return next;
      });
      setShortVillainCharacterByKey((curr) => {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(curr)) {
          if (!k.startsWith(scopePrefix)) next[k] = v;
        }
        return next;
      });
      setPublishingNoticesByScope((current) => ({
        ...current,
        [scope]: payload.package?.shorts?.length
          ? `Đã lưu Title, Thumbnail ${ratio} & ${payload.package.shorts.length} kịch bản Short Highlight bằng ${payload.model || "AI"}.`
          : `Đã lưu gợi ý thumbnail ${ratio} bằng ${payload.model || "AI"}.`,
      }));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Không tạo được gợi ý title và thumbnail.";
      setPublishingErrorsByScope((current) => ({ ...current, [scope]: message }));
    } finally {
      publishingBusyScopesRef.current.delete(scope);
      setPublishingBusyScopes((current) => {
        if (!current[scope]) return current;
        const next = { ...current };
        delete next[scope];
        return next;
      });
    }
  }

  async function copyPublishingText(value: string, label: string, scope = publishingScope) {
    try {
      await navigator.clipboard.writeText(value);
      setPublishingNoticesByScope((current) => ({ ...current, [scope]: `Đã sao chép ${label}.` }));
      setPublishingErrorsByScope((current) => {
        if (!current[scope]) return current;
        const next = { ...current };
        delete next[scope];
        return next;
      });
    } catch {
      setPublishingErrorsByScope((current) => ({
        ...current,
        [scope]: "Trình duyệt không cấp quyền sao chép. Hãy chọn và sao chép nội dung trực tiếp.",
      }));
    }
  }

  async function cancelSceneVideoJobs(sceneIds: string[], isBatch = false) {
    const targets = [...new Set(sceneIds.map((id) => id.trim()).filter(Boolean))];
    if (!project?.slug || !targets.length) return;
    if (isBatch ? batchCancellingVideos : targets.some((id) => cancellingVideoSceneIds[id])) return;

    if (isBatch) setBatchCancellingVideos(true);
    setCancellingVideoSceneIds((current) => {
      const next = { ...current };
      for (const id of targets) next[id] = true;
      return next;
    });
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scene-media-jobs`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sceneIds: targets, kind: "video" }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể huỷ tạo video.");
      const cancelledJobs = Array.isArray(payload.jobs) ? payload.jobs as SceneMediaJobPreview[] : [];
      const cancelledByScene = new Map(cancelledJobs.map((job) => [job.sceneId, job]));
      markScenesMutatedLocally();
      setScenes((current) => current.map((scene) => {
        const cancelledJob = cancelledByScene.get(scene.id);
        if (cancelledJob) return { ...scene, mediaJob: cancelledJob };
        if (targets.includes(scene.id) && scene.mediaJob?.kind === "video" && (scene.mediaJob.status === "queued" || scene.mediaJob.status === "running")) {
          return { ...scene, mediaJob: { ...scene.mediaJob, status: "cancelled" } };
        }
        return scene;
      }));
      const cancelledCount = Number(payload.cancelledCount) || 0;
      if (cancelledCount === 0) {
        await loadScenes({ silent: true });
        setRunMessage({ tone: "success", text: "Không còn tác vụ tạo video nào đang chạy để huỷ." });
      } else {
        await refresh();
        const firstScene = scenes.find((item) => item.id === targets[0]);
        const targetLabel = cancelledCount === 1 && firstScene ? sceneNumberLabel(firstScene) : `${cancelledCount} cảnh`;
        const remoteNote = remoteCancelNote(payload);
        setRunMessage({
          tone: "success",
          text: `Đã huỷ tạo video cho ${targetLabel}${remoteNote}.`,
        });
      }
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể huỷ tạo video.");
    } finally {
      if (isBatch) setBatchCancellingVideos(false);
      setCancellingVideoSceneIds((current) => {
        const next = { ...current };
        for (const id of targets) delete next[id];
        return next;
      });
    }
  }

  async function cancelSceneImageJobs(sceneIds: string[], isBatch = false) {
    const targets = [...new Set(sceneIds.map((id) => id.trim()).filter(Boolean))];
    if (!project?.slug || !targets.length) return;
    if (isBatch ? batchCancellingImages : targets.some((id) => cancellingImageSceneIds[id])) return;

    if (isBatch) setBatchCancellingImages(true);
    setCancellingImageSceneIds((current) => {
      const next = { ...current };
      for (const id of targets) next[id] = true;
      return next;
    });
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scene-media-jobs`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sceneIds: targets, kind: "image" }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể huỷ tạo ảnh.");
      const cancelledJobs = Array.isArray(payload.jobs) ? payload.jobs as SceneMediaJobPreview[] : [];
      const cancelledByScene = new Map(cancelledJobs.map((job) => [job.sceneId, job]));
      markScenesMutatedLocally();
      setScenes((current) => current.map((scene) => {
        const cancelledJob = cancelledByScene.get(scene.id);
        if (cancelledJob) return { ...scene, mediaJob: cancelledJob };
        if (targets.includes(scene.id) && scene.mediaJob?.kind === "image" && (scene.mediaJob.status === "queued" || scene.mediaJob.status === "running")) {
          return { ...scene, mediaJob: { ...scene.mediaJob, status: "cancelled" } };
        }
        return scene;
      }));
      const cancelledCount = Number(payload.cancelledCount) || 0;
      if (cancelledCount === 0) {
        await loadScenes({ silent: true });
        setRunMessage({ tone: "success", text: "Không còn tác vụ tạo ảnh nào đang chạy để huỷ." });
      } else {
        await refresh();
        const firstScene = scenes.find((item) => item.id === targets[0]);
        const targetLabel = cancelledCount === 1 && firstScene ? sceneNumberLabel(firstScene) : `${cancelledCount} cảnh`;
        const remoteNote = remoteCancelNote(payload);
        setRunMessage({
          tone: "success",
          text: `Đã huỷ tạo ảnh cho ${targetLabel}${remoteNote}.`,
        });
      }
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể huỷ tạo ảnh.");
    } finally {
      if (isBatch) setBatchCancellingImages(false);
      setCancellingImageSceneIds((current) => {
        const next = { ...current };
        for (const id of targets) delete next[id];
        return next;
      });
    }
  }

  function thumbnailImageUrl(
    slug: string,
    scope: string,
    index: number,
    variant: "final" | "base" = "final",
    cacheKey = "",
    download = false,
    aspectRatio?: string,
  ) {
    const params = new URLSearchParams({
      scope,
      index: String(index),
      variant,
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(download ? { download: "1" } : {}),
      ...(cacheKey ? { v: cacheKey } : {}),
    });
    return `/api/projects/${encodeURIComponent(slug)}/publishing-package/thumbnail?${params.toString()}`;
  }

  function shortMediaUrl(
    slug: string,
    scope: string,
    index: number,
    kind: "final" | "outro" | "tts",
    cacheKey = "",
    download = false,
  ) {
    const params = new URLSearchParams({
      scope,
      index: String(index),
      kind,
      ...(download ? { download: "1" } : {}),
      ...(cacheKey ? { v: cacheKey } : {}),
    });
    return `/api/projects/${encodeURIComponent(slug)}/publishing-package/short?${params.toString()}`;
  }

  function selectedShortSceneIds(shortKey: string, shortOption: NonNullable<VideoPublishingSet["shorts"]>[number]): string[] {
    if (Object.prototype.hasOwnProperty.call(shortSelectedSceneIdsByKey, shortKey)) {
      return shortSelectedSceneIdsByKey[shortKey];
    }
    return shortOption.sceneIds || [];
  }

  function toggleShortSceneSelection(
    shortKey: string,
    shortOption: NonNullable<VideoPublishingSet["shorts"]>[number],
    sceneId: string,
  ) {
    const current = selectedShortSceneIds(shortKey, shortOption);
    const exists = current.some((id) => id.toUpperCase() === sceneId.toUpperCase());
    const nextRaw = exists
      ? current.filter((id) => id.toUpperCase() !== sceneId.toUpperCase())
      : [...current, sceneId];
    const orderIndex = new Map(publishingScopeScenes.map((scene, idx) => [scene.id.toUpperCase(), idx]));
    const nextSorted = [...nextRaw].sort((a, b) => (orderIndex.get(a.toUpperCase()) ?? 9999) - (orderIndex.get(b.toUpperCase()) ?? 9999));
    setShortSelectedSceneIdsByKey((prev) => ({ ...prev, [shortKey]: nextSorted }));
  }

  async function postShortAction(
    action: "generate-tts" | "generate-outro" | "render-short",
    index: number,
    scope: string,
  ) {
    const shortKey = `${scope}:${index}`;
    const targetPackage = scope === "series" ? project?.publishingPackage?.series : project?.publishingPackage?.episodes?.[scope];
    const targetShort = targetPackage?.shorts?.[index];
    if (!project?.slug || !targetShort) throw new Error("Không tìm thấy phương án Short Highlight đã chọn.");

    setShortBusyKeys((prev) => ({
      ...prev,
      [shortKey]: action === "generate-tts" ? "tts" : action === "generate-outro" ? "outro" : "render",
    }));
    const chosenSceneIds = selectedShortSceneIds(shortKey, targetShort);
    const chosenVillainId = Object.prototype.hasOwnProperty.call(shortVillainCharacterByKey, shortKey)
      ? shortVillainCharacterByKey[shortKey]
      : (targetShort.outroCharacterId || "");
    const chosenVoice = shortVoiceId ? voiceCatalog?.voices.find((item) => item.id === shortVoiceId) : undefined;
    const resumeKey = action === "generate-outro" ? `outro:${scope}:${index}` : "";
    if (resumeKey) publishingResumeInFlightRef.current.add(resumeKey);

    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/publishing-package/short`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          scope,
          index,
          ...(action === "generate-tts" && shortVoiceId
            ? { voiceId: shortVoiceId, ...(chosenVoice?.name ? { voiceName: chosenVoice.name } : {}) }
            : {}),
          ...(action === "generate-outro" ? { characterId: chosenVillainId, mediaGeneration: batchMediaSettings } : {}),
          ...(action === "render-short" ? { sceneIds: chosenSceneIds, framingMode: shortFramingMode, audioMode: shortAudioMode } : {}),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) {
        throw new Error(payload.message || "Thao tác Short Highlight thất bại.");
      }
      return payload as { short?: NonNullable<VideoPublishingSet["shorts"]>[number]; pending?: boolean; message?: string };
    } finally {
      if (resumeKey) publishingResumeInFlightRef.current.delete(resumeKey);
      setShortBusyKeys((prev) => {
        const next = { ...prev };
        delete next[shortKey];
        return next;
      });
    }
  }

  async function runShortAction(
    action: "generate-tts" | "generate-outro" | "render-short",
    index: number,
    scope = publishingScope,
  ) {
    const shortKey = `${scope}:${index}`;
    const targetPackage = scope === "series" ? project?.publishingPackage?.series : project?.publishingPackage?.episodes?.[scope];
    const targetShort = targetPackage?.shorts?.[index];
    if (!project?.slug || !targetShort || shortBusyKeys[shortKey] || generatingAllShortOutrosScopes[scope] || renderingAllShortVideosScopes[scope]) return;

    setPublishingErrorsByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });
    setPublishingNoticesByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });

    try {
      const payload = await postShortAction(action, index, scope);
      await refresh();
      const noticeText = action === "generate-tts"
        ? `Đã tạo Voice TTS cho Short #${index + 1}.`
        : action === "generate-outro"
          ? (payload.pending
            ? (payload.message || `Video Outro 5s của Short #${index + 1} vẫn đang được provider xử lý; hệ thống sẽ tự poll lại.`)
            : `Đã tạo Video Outro 5s (9:16) cho Short #${index + 1}.`)
          : `Đã ghép xong Video Short #${index + 1} (${payload.short?.renderedVideo?.durationSec || 35}s · 9:16).`;
      setPublishingNoticesByScope((current) => ({ ...current, [scope]: noticeText }));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Thao tác Short Highlight thất bại.";
      setPublishingErrorsByScope((current) => ({ ...current, [scope]: message }));
    }
  }

  async function generateAllShortOutroVideos(targetScope = publishingScope) {
    const scope = targetScope;
    const scopePackage = scope === "series" ? project?.publishingPackage?.series : project?.publishingPackage?.episodes?.[scope];
    const shorts = scopePackage?.shorts;
    if (!project?.slug || !shorts?.length || publishingBusyScopesRef.current.has(scope) || generatingAllShortOutrosScopes[scope] || renderingAllShortVideosScopes[scope]) return;

    setGeneratingAllShortOutrosScopes((current) => ({ ...current, [scope]: true }));
    setPublishingErrorsByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });
    setPublishingNoticesByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });

    let completed = 0;
    let stillPendingOutros = 0;
    const failures: string[] = [];
    try {
      for (let index = 0; index < shorts.length; index += 1) {
        try {
          const outroResult = await postShortAction("generate-outro", index, scope);
          if (outroResult.pending) stillPendingOutros += 1;
          else completed += 1;
          await refresh();
        } catch (cause) {
          failures.push(`#${index + 1}: ${cause instanceof Error ? cause.message : "lỗi tạo Outro 5s"}`);
        }
      }
      if (failures.length) {
        setPublishingErrorsByScope((current) => ({
          ...current,
          [scope]: `Đã tạo ${completed}/${shorts.length} Video Outro 5s.${stillPendingOutros ? ` ${stillPendingOutros} video vẫn đang được provider xử lý và sẽ tự poll lại.` : ""} ${failures.slice(0, 2).join(" · ")}`,
        }));
      } else {
        setPublishingNoticesByScope((current) => ({
          ...current,
          [scope]: stillPendingOutros
            ? `Đã tạo ${completed}/${shorts.length} Video Outro 5s (9:16); ${stillPendingOutros} video vẫn đang được provider xử lý và sẽ tự poll lại.`
            : `Đã tạo xong toàn bộ ${completed}/${shorts.length} Video Outro 5s (9:16).`,
        }));
      }
    } finally {
      setGeneratingAllShortOutrosScopes((current) => {
        if (!current[scope]) return current;
        const next = { ...current };
        delete next[scope];
        return next;
      });
    }
  }

  async function renderAllShortHighlightVideos(targetScope = publishingScope) {
    const scope = targetScope;
    const scopePackage = scope === "series" ? project?.publishingPackage?.series : project?.publishingPackage?.episodes?.[scope];
    const shorts = scopePackage?.shorts;
    if (!project?.slug || !shorts?.length || publishingBusyScopesRef.current.has(scope) || generatingAllShortOutrosScopes[scope] || renderingAllShortVideosScopes[scope]) return;

    setRenderingAllShortVideosScopes((current) => ({ ...current, [scope]: true }));
    setPublishingErrorsByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });
    setPublishingNoticesByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });

    let completed = 0;
    const failures: string[] = [];
    try {
      for (let index = 0; index < shorts.length; index += 1) {
        try {
          await postShortAction("render-short", index, scope);
          completed += 1;
          await refresh();
        } catch (cause) {
          failures.push(`#${index + 1}: ${cause instanceof Error ? cause.message : "lỗi ghép Short"}`);
          if (cause instanceof Error && cause.message.includes("Chỉ ghép được video Short Highlight khi đã tạo đủ")) {
            break;
          }
        }
      }
      if (failures.length) {
        setPublishingErrorsByScope((current) => ({
          ...current,
          [scope]: `Đã ghép ${completed}/${shorts.length} video Short Highlight. ${failures.slice(0, 2).join(" · ")}`,
        }));
      } else {
        setPublishingNoticesByScope((current) => ({
          ...current,
          [scope]: `Đã ghép xong toàn bộ ${completed}/${shorts.length} video Short Highlight (9:16).`,
        }));
      }
    } finally {
      setRenderingAllShortVideosScopes((current) => {
        if (!current[scope]) return current;
        const next = { ...current };
        delete next[scope];
        return next;
      });
    }
  }

  function configuredThumbnailImageSettings(): MediaGenerationSettings {
    const selectedImageModel = mediaCatalog?.imageModels.find((item) => item.id === batchMediaSettings.imageModel);
    const detailLevels = imageDetailLevelsForModel(selectedImageModel);
    return {
      ...batchMediaSettings,
      imageQuality: selectedImageModel?.qualities.length && !selectedImageModel.qualities.includes(batchMediaSettings.imageQuality)
        ? selectedImageModel.qualities[0]
        : batchMediaSettings.imageQuality,
      imageDetailLevel: detailLevels.length && !detailLevels.includes(batchMediaSettings.imageDetailLevel)
        ? preferredImageDetailLevel(batchMediaSettings.imageModel, batchMediaSettings.imageDetailLevel, detailLevels, selectedImageModel?.label)
        : batchMediaSettings.imageDetailLevel,
    };
  }

  async function requestThumbnailGeneration(
    index: number,
    scope = publishingScope,
    referenceCharacterIds?: string[],
    aspectRatio = thumbnailAspectRatio,
  ) {
    if (!project?.slug) throw new Error("Không tìm thấy project.");
    const key = `${scope}:${index}:${aspectRatio}`;
    const resumeKey = `thumb:${scope}:${index}:${aspectRatio}`;
    publishingResumeInFlightRef.current.add(resumeKey);
    setGeneratingThumbnailKeys((current) => ({ ...current, [key]: true }));
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/publishing-package/thumbnail`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope,
          index,
          aspectRatio,
          includeOverlayText: thumbnailOverlayEnabled,
          includeMovieTitle: thumbnailOverlayEnabled && thumbnailIncludeMovieTitle,
          movieTitle: thumbnailMovieTitle.trim(),
          includeEpisodeNumber: thumbnailOverlayEnabled && scope !== "series" && thumbnailIncludeEpisodeNumber,
          includeHookOverlay: thumbnailOverlayEnabled && thumbnailIncludeHookText,
          ...(referenceCharacterIds ? { referenceCharacterIds } : {}),
          mediaGeneration: configuredThumbnailImageSettings(),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || `Không thể tạo ảnh thumbnail #${index + 1}.`);
      return payload as { thumbnail?: VideoPublishingSet["thumbnails"][number]; pending?: boolean; message?: string };
    } finally {
      publishingResumeInFlightRef.current.delete(resumeKey);
      setGeneratingThumbnailKeys((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  }

  async function generateThumbnailImage(index: number, scope = publishingScope, aspectRatio = thumbnailAspectRatio) {
    const genKey = `${scope}:${index}:${aspectRatio}`;
    const charKey = `${scope}:${index}`;
    if (!project?.slug || publishingBusyScopesRef.current.has(scope) || generatingAllThumbnailScopes[scope] || generatingThumbnailKeys[genKey]) return;
    setPublishingErrorsByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });
    setPublishingNoticesByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });
    const thumb = (scope === "series" ? project.publishingPackage?.series : project.publishingPackage?.episodes?.[scope])?.thumbnails?.[index];
    const selectedIds = thumb && thumbnailEligibleCharacters.length
      ? selectedThumbnailCharacterIds(charKey, thumb)
      : undefined;
    try {
      const result = await requestThumbnailGeneration(index, scope, selectedIds, aspectRatio);
      await refresh();
      if (result.pending) {
        setPublishingNoticesByScope((current) => ({
          ...current,
          [scope]: result.message || `Thumbnail #${index + 1} vẫn đang được provider xử lý; hệ thống sẽ tự poll lại.`,
        }));
        return;
      }
      const createdImage = result.thumbnail
        ? resolveThumbnailAssetForRatio(result.thumbnail, aspectRatio, project.aspectRatio) || result.thumbnail.image
        : undefined;
      const refCount = (createdImage?.referenceCharacterIds?.length || 0) + (createdImage?.referenceLocationId ? 1 : 0);
      const modelLabel = imageModelDisplayName(createdImage?.model || batchMediaSettings.imageModel);
      setPublishingNoticesByScope((current) => ({
        ...current,
        [scope]: `Đã tạo ảnh thumbnail #${index + 1} (${createdImage?.aspectRatio || aspectRatio}) bằng ${modelLabel}${refCount ? ` · ${refCount} ảnh tham chiếu` : ""}${createdImage?.withOverlay ? " · AI vẽ chữ overlay" : " · ảnh sạch"}.`,
      }));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : `Không thể tạo ảnh thumbnail #${index + 1}.`;
      setPublishingErrorsByScope((current) => ({ ...current, [scope]: message }));
    }
  }

  async function generateAllThumbnailImages(targetScope = publishingScope, aspectRatio = thumbnailAspectRatio) {
    const scope = targetScope;
    const scopePackage = scope === "series" ? project?.publishingPackage?.series : project?.publishingPackage?.episodes?.[scope];
    if (!project?.slug || !scopePackage?.thumbnails?.length || publishingBusyScopesRef.current.has(scope) || generatingAllThumbnailScopes[scope]) return;
    setGeneratingAllThumbnailScopes((current) => ({ ...current, [scope]: true }));
    setPublishingErrorsByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });
    setPublishingNoticesByScope((current) => {
      if (!current[scope]) return current;
      const next = { ...current };
      delete next[scope];
      return next;
    });
    const thumbnails = scopePackage.thumbnails;
    const total = thumbnails.length;
    const failures: string[] = [];
    let completed = 0;
    let stillPendingThumbs = 0;
    try {
      for (let index = 0; index < total; index += 1) {
        const key = `${scope}:${index}`;
        const selectedIds = thumbnailEligibleCharacters.length
          ? selectedThumbnailCharacterIds(key, thumbnails[index])
          : undefined;
        try {
          const thumbResult = await requestThumbnailGeneration(index, scope, selectedIds, aspectRatio);
          if (thumbResult.pending) stillPendingThumbs += 1;
          else completed += 1;
          await refresh();
        } catch (cause) {
          failures.push(`#${index + 1}: ${cause instanceof Error ? cause.message : "lỗi tạo ảnh"}`);
        }
      }
      if (failures.length) {
        setPublishingErrorsByScope((current) => ({
          ...current,
          [scope]: `Đã tạo ${completed}/${total} ảnh thumbnail ${aspectRatio}.${stillPendingThumbs ? ` ${stillPendingThumbs} ảnh vẫn đang được provider xử lý và sẽ tự poll lại.` : ""} ${failures.slice(0, 2).join(" · ")}`,
        }));
      } else {
        setPublishingNoticesByScope((current) => ({
          ...current,
          [scope]: stillPendingThumbs
            ? `Đã tạo ${completed}/${total} ảnh thumbnail ${aspectRatio}; ${stillPendingThumbs} ảnh vẫn đang được provider xử lý và sẽ tự poll lại.`
            : `Đã tạo xong toàn bộ ${completed} ảnh thumbnail ${aspectRatio}.`,
        }));
      }
    } finally {
      setGeneratingAllThumbnailScopes((current) => {
        if (!current[scope]) return current;
        const next = { ...current };
        delete next[scope];
        return next;
      });
    }
  }

  async function renderAllEpisodes() {
    if (!project?.slug || renderRunning || ttsRunning || isRunning || runningScriptChunkId) return;
    if (project.presetId === "ai-drama" && scenesLoading) return;

    const formatIncompleteEpisode = (episodeNumber: number, readiness?: AiDramaEpisodeReadiness) => {
      const episodeLabel = `Tập ${String(episodeNumber).padStart(2, "0")}`;
      if (!readiness) return episodeLabel;
      return readiness.activeJobCount > 0 && readiness.readyVideoCount === readiness.expectedCount
        ? `${episodeLabel} (còn video đang tạo)`
        : `${episodeLabel} (${readiness.readyVideoCount}/${readiness.expectedCount} video)`;
    };

    setBatchRenderRunning(true);
    setSceneError("");
    try {
      let evaluationProject = project;
      let evaluationScenes = scenes;
      if (project.presetId === "ai-drama") {
        const [freshScenesRes, freshProjectsRes] = await Promise.all([
          fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes`, { cache: "no-store" }).catch(() => null),
          fetch("/api/projects", { cache: "no-store" }).catch(() => null),
        ]);
        if (freshScenesRes?.ok) {
          const freshScenesPayload = await freshScenesRes.json().catch(() => null);
          if (Array.isArray(freshScenesPayload?.scenes)) {
            evaluationScenes = freshScenesPayload.scenes as ScenePreview[];
            setScenes((current) => mergePolledSceneMedia(current, evaluationScenes));
          }
        }
        if (freshProjectsRes?.ok) {
          const freshProjectsPayload = await freshProjectsRes.json().catch(() => null);
          const matchedProject = Array.isArray(freshProjectsPayload?.projects)
            ? (freshProjectsPayload.projects as StoryProject[]).find((item) => item.slug === project.slug)
            : undefined;
          if (matchedProject) {
            evaluationProject = matchedProject;
          }
        }
      }

      const selection = selectBatchRenderableEpisodes(evaluationProject, evaluationScenes);
      const targets = selection.readyChunks;
      const skippedIncomplete = selection.skippedIncompleteChunks.map(({ episodeNumber, readiness }) =>
        formatIncompleteEpisode(episodeNumber, readiness),
      );
      if (!targets.length) {
        if (skippedIncomplete.length > 0) {
          const message = `Chưa có tập nào hoàn thành đủ video để ghép (${skippedIncomplete.slice(0, 3).join(", ")}${skippedIncomplete.length > 3 ? ` và ${skippedIncomplete.length - 3} tập khác` : ""}). Hãy hoàn tất toàn bộ video trong tập trước khi ghép.`;
          setSceneError(message);
          setRunMessage({ tone: "error", text: message });
          return;
        }
        setRunMessage({ tone: "success", text: "Tất cả tập đã có video. Dùng nút MP4 ở từng tập để tải lại." });
        return;
      }

      setBatchRenderProgress(`0/${targets.length}`);
      const rendered: string[] = [];
      const failed: string[] = [];
      for (let index = 0; index < targets.length; index += 1) {
        const chunk = targets[index];
        const episodeNumber = evaluationProject.chunks.findIndex((item) => item.id === chunk.id) + 1;
        const episodeLabel = `Tập ${String(episodeNumber).padStart(2, "0")}`;
        setBatchRenderProgress(`${index + 1}/${targets.length}`);
        const chunkKey = episodeRenderKey(chunk.id);
        renderingChunkKeysRef.current.add(chunkKey);
        setRenderingChunkKeys((current) => ({ ...current, [chunkKey]: true }));
        try {
          const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/chunks/${encodeURIComponent(chunk.id)}/render`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ settings: renderSettings }),
          });
          const payload = await response.json().catch(() => ({}));
          if (response.status === 409 && payload.code === "AI_DRAMA_VIDEO_MEDIA_INVALID") {
            skippedIncomplete.push(episodeLabel);
            await refresh().catch(() => undefined);
            continue;
          }
          if (!response.ok || !payload.ok) throw new Error(payload.message || `${episodeLabel} ghép thất bại.`);
          if (payload.render?.stale) throw new Error("Dữ liệu đổi trong lúc ghép; tập này cần được ghép lại.");
          rendered.push(episodeLabel);
          await refresh();
        } catch (cause) {
          failed.push(`${episodeLabel}: ${cause instanceof Error ? cause.message : "lỗi không xác định"}`);
          await refresh().catch(() => undefined);
        } finally {
          renderingChunkKeysRef.current.delete(chunkKey);
          setRenderingChunkKeys((current) => {
            if (!current[chunkKey]) return current;
            const next = { ...current };
            delete next[chunkKey];
            return next;
          });
        }
      }
      if (!rendered.length && !failed.length && skippedIncomplete.length > 0) {
        const message = `Chưa có tập nào hoàn thành đủ video để ghép (${skippedIncomplete.slice(0, 3).join(", ")}${skippedIncomplete.length > 3 ? ` và ${skippedIncomplete.length - 3} tập khác` : ""}). Hãy hoàn tất toàn bộ video trong tập trước khi ghép.`;
        setSceneError(message);
        setRunMessage({ tone: "error", text: message });
        return;
      }
      const skippedNote = skippedIncomplete.length
        ? ` Đã bỏ qua ${skippedIncomplete.length} tập chưa đủ video (${skippedIncomplete.slice(0, 3).join(", ")}${skippedIncomplete.length > 3 ? "…" : ""}).`
        : "";
      setRunMessage({
        tone: failed.length ? "error" : "success",
        text: failed.length
          ? `Đã ghép ${rendered.length}/${targets.length} tập. Lỗi: ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? `; và ${failed.length - 3} lỗi khác` : ""}${skippedNote}`
          : `Đã ghép xong ${rendered.length} tập. MP4 và SRT đã sẵn sàng ở từng dòng tập.${skippedNote}`,
      });
    } finally {
      setBatchRenderProgress("");
      setBatchRenderRunning(false);
    }
  }

  async function generateChunkTts(chunkId: string, episodeNumber: number, force = false) {
    if (!project?.slug || ttsRunning || renderRunning || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || generatingSceneId) return;
    setTtsRunning(true);
    setTtsChunkId(chunkId);
    setRunMessage(null);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/chunks/${encodeURIComponent(chunkId)}/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || `Không tạo được TTS cho Tập ${episodeNumber}.`);
      await refresh();
      await loadScenes();
      const episodeLabel = `Tập ${String(episodeNumber).padStart(2, "0")}`;
      const status = String(payload.status || "completed");
      setRunMessage({
        tone: status === "completed" || status === "not_needed" ? "success" : "error",
        text: status === "not_needed"
          ? `${episodeLabel} không có lời thoại/lời đọc để tạo TTS.`
          : status === "completed"
            ? `Đã tạo TTS cho ${episodeLabel} · ${payload.completed}/${payload.total} ${project.presetId === "ai-drama" ? "câu thoại" : "cảnh có lời đọc"}. Có thể ghép tập để xuất MP4 có tiếng.`
            : `TTS ${episodeLabel}: ${payload.completed}/${payload.total} ${project.presetId === "ai-drama" ? "câu thoại" : "cảnh"} thành công, ${payload.failed} lỗi.${payload.message ? ` ${payload.message}` : ""}`,
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Không tạo được TTS cho tập.";
      await refresh().catch(() => undefined);
      setSceneError(message);
      setRunMessage({ tone: "error", text: message });
    } finally {
      setTtsChunkId("");
      setTtsRunning(false);
    }
  }

  async function deleteChunkTts(chunkId: string, episodeNumber: number, sceneId?: string) {
    if (!project?.slug || deletingTtsChunkId || ttsRunning || renderRunning || isRunning || runningScriptChunkId || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || generatingSceneId || dialogueTranslationSceneId || dialogueTranslationBatchProgress || dialogueTtsBatchProgress || dialogueSavingSceneId) return;
    const episodeLabel = `Tập ${String(episodeNumber).padStart(2, "0")}`;
    const scopeLabel = sceneId ? `cảnh ${sceneId}` : `toàn bộ ${episodeLabel}`;
    if (!window.confirm(`Xoá TTS đã tạo cho ${scopeLabel}, gồm voice gốc và voice bản dịch? Có thể tạo lại sau. Tiếng gốc trong video sẽ được dùng khi ghép nếu cảnh không còn TTS.`)) return;
    setDeletingTtsChunkId(chunkId);
    setSceneError("");
    setRunMessage(null);
    try {
      const query = sceneId ? `?sceneId=${encodeURIComponent(sceneId)}` : "";
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/chunks/${encodeURIComponent(chunkId)}/tts${query}`, { method: "DELETE" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || `Không xoá được TTS của ${scopeLabel}.`);
      await refresh();
      await loadScenes();
      setRunMessage({ tone: "success", text: `Đã xoá TTS của ${scopeLabel}. Ghép lại để dùng tiếng gốc ở các cảnh có audio.` });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : `Không xoá được TTS của ${scopeLabel}.`;
      setSceneError(message);
      setRunMessage({ tone: "error", text: message });
      await refresh().catch(() => undefined);
    } finally {
      setDeletingTtsChunkId("");
    }
  }

  async function generateAllEpisodeTts() {
    if (!project?.slug || ttsRunning || renderRunning || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || generatingSceneId) return;
    const targets = project.chunks.filter((chunk) => Boolean(chunk.outputPath) && chunk.tts?.status !== "completed" && chunk.tts?.status !== "not_needed");
    if (!targets.length) {
      setRunMessage({ tone: "success", text: "Các tập đã có TTS hoặc không có lời đọc cần tổng hợp." });
      return;
    }

    setTtsRunning(true);
    setTtsChunkId("");
    setBatchTtsProgress(`0/${targets.length} · tối đa ${Math.min(targets.length, BATCH_TTS_EPISODE_CONCURRENCY)} luồng`);
    setSceneError("");
    const generated: string[] = [];
    const failed: string[] = [];
    let finishedCount = 0;
    await forEachConcurrent(targets, BATCH_TTS_EPISODE_CONCURRENCY, async (chunk) => {
      const episodeNumber = project.chunks.findIndex((item) => item.id === chunk.id) + 1;
      const episodeLabel = `Tập ${String(episodeNumber).padStart(2, "0")}`;
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/chunks/${encodeURIComponent(chunk.id)}/tts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ force: false }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) throw new Error(payload.message || `${episodeLabel} tạo TTS thất bại.`);
        if (payload.status === "failed" || payload.status === "partial") failed.push(`${episodeLabel}: ${payload.message || `${payload.failed} cảnh lỗi`}`);
        else generated.push(episodeLabel);
      } catch (cause) {
        failed.push(`${episodeLabel}: ${cause instanceof Error ? cause.message : "lỗi không xác định"}`);
      } finally {
        finishedCount += 1;
        setBatchTtsProgress(`${finishedCount}/${targets.length} · tối đa ${Math.min(targets.length, BATCH_TTS_EPISODE_CONCURRENCY)} luồng`);
      }
    });
    await refresh().catch(() => undefined);
    await loadScenes().catch(() => undefined);
    setTtsChunkId("");
    setBatchTtsProgress("");
    setTtsRunning(false);
    setRunMessage({
      tone: failed.length ? "error" : "success",
      text: failed.length
        ? `Đã xử lý TTS ${generated.length}/${targets.length} tập. Lỗi: ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? `; và ${failed.length - 3} lỗi khác` : ""}`
        : `Đã tạo TTS xong ${generated.length} tập. Có thể ghép hàng loạt để xuất MP4 có tiếng.`,
    });
  }

  async function saveSceneMediaSettings(scene: ScenePreview, settings: MediaGenerationSettings): Promise<boolean> {
    if (!project?.slug || sceneMediaSettingsSaving || sceneHasActiveMediaJob(scene)) return false;
    setSceneMediaSettingsSaving(true);
    setSceneError("");
    setScenes((current) => current.map((item) => item.id === scene.id ? { ...item, mediaGeneration: settings } : item));
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/media-settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaGeneration: settings }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu cấu hình media cho cảnh.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((current) => current.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      invalidateSceneVideoPromptPreview(updatedScene.id);
      return true;
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể lưu cấu hình media cho cảnh.");
      await loadScenes().catch(() => undefined);
      return false;
    } finally {
      setSceneMediaSettingsSaving(false);
    }
  }

  async function updateFlowFrameEndScene(scene: ScenePreview, endSceneId: string) {
    if (!project?.slug || sceneMediaSettingsSaving || generatingSceneId || batchMediaBusy || videoQueueRunning || sceneHasActiveMediaJob(scene)) return;
    setSceneMediaSettingsSaving(true);
    setSceneError("");
    setScenes((current) => current.map((item) => item.id === scene.id ? { ...item, flowFrameEndSceneId: endSceneId } : item));
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/flow-frames`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endSceneId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu khung cuối Flow.");
      setScenes((current) => current.map((item) => item.id === scene.id ? { ...item, flowFrameEndSceneId: String(payload.flowFrameEndSceneId || "") } : item));
      invalidateSceneVideoPromptPreview(scene.id);
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể lưu khung cuối Flow.");
      await loadScenes().catch(() => undefined);
    } finally {
      setSceneMediaSettingsSaving(false);
    }
  }

  function updateDramaSceneImageReference(scene: ScenePreview, enabled: boolean) {
    if (!project || sceneMediaSettingsSaving || generatingSceneId || batchMediaBusy || videoQueueRunning || sceneHasActiveMediaJob(scene)) return;
    void saveSceneMediaSettings(scene, {
      ...mediaSettingsForScene(scene, project),
      videoUseSceneImageReference: enabled,
    });
  }

  function updateDramaSceneCharacterReferences(scene: ScenePreview, enabled: boolean) {
    if (!project || sceneMediaSettingsSaving || generatingSceneId || batchMediaBusy || videoQueueRunning || sceneHasActiveMediaJob(scene)) return;
    void saveSceneMediaSettings(scene, {
      ...mediaSettingsForScene(scene, project),
      videoUseCharacterReferences: enabled,
    });
  }

  async function applyBatchSceneMediaSettings(targetScenes: ScenePreview[], settings: MediaGenerationSettings) {
    if (!project?.slug || !targetScenes.length) return;
    const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/media-settings-batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sceneIds: targetScenes.map((scene) => scene.id), mediaGeneration: settings }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể áp dụng cấu hình media cho các cảnh.");
    const targetIds = new Set(targetScenes.map((scene) => scene.id));
    setScenes((current) => current.map((scene) => targetIds.has(scene.id) ? { ...scene, mediaGeneration: settings } : scene));
  }

  function updateBatchMediaSettings(patch: Partial<MediaGenerationSettings>) {
    const wasFlowFrames = batchMediaSettings.videoProvider === "flow" && batchMediaSettings.flowReferenceMode === "frames";
    const next = { ...batchMediaSettings, ...patch };
    if (project?.presetId === "ai-drama") next.videoDurationMode = "scene";
    if (project && isFlowStoryOnlyPreset(project.presetId)) next.flowReferenceMode = "ingredients";
    if (next.videoProvider === "flow" && next.flowReferenceMode === "frames") {
      next.videoUseSceneImageReference = true;
      next.videoUseCharacterReferences = false;
    } else if (wasFlowFrames) {
      if (patch.videoUseSceneImageReference === undefined) next.videoUseSceneImageReference = false;
      if (patch.videoUseCharacterReferences === undefined) next.videoUseCharacterReferences = true;
    }
    const sceneImageRefChanged = patch.videoUseSceneImageReference !== undefined || next.videoUseSceneImageReference !== batchMediaSettings.videoUseSceneImageReference;
    if (patch.videoProvider && patch.videoProvider !== batchMediaSettings.videoProvider) {
      const providerModels = visibleVideoModels(mediaCatalog?.videoModels || [], patch.videoProvider);
      const defaultModelId = patch.videoProvider === "seedance" ? DEFAULT_SEEDANCE_VIDEO_MODEL_ID : patch.videoProvider === "higgsfield" ? HIGGSFIELD_HAPPY_WAN_MODEL_ID : patch.videoProvider === "muse" ? DEFAULT_MUSE_VIDEO_MODEL_ID : patch.videoProvider === "flow" ? DEFAULT_FLOW_VIDEO_MODEL_ID : patch.videoProvider === "maxh3" ? MAXH3_MINIMAX_H3_MAX_MODEL_ID : patch.videoProvider === "novai" ? NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID : patch.videoProvider === "seedvis" ? SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID : DEFAULT_MEDIA_GENERATION_SETTINGS.videoModel;
      const selected = providerModels.find((item) => item.id === patch.videoModel)
        || providerModels.find((item) => item.id === batchMediaSettings.videoModel)
        || providerModels.find((item) => item.id === defaultModelId)
        || providerModels[0];
      next.videoModel = selected?.id || defaultModelId;
      if (selected?.qualities.length && !selected.qualities.includes(next.videoQuality)) next.videoQuality = selected.qualities[0];
    }
    const imageModel = mediaCatalog?.imageModels.find((item) => item.id === next.imageModel);
    if (imageModel?.qualities.length && !imageModel.qualities.includes(next.imageQuality)) next.imageQuality = imageModel.qualities[0];
    const imageDetailLevels = imageDetailLevelsForModel(imageModel);
    const imageModelChanged = next.imageModel !== batchMediaSettings.imageModel;
    if (imageModelChanged && patch.imageDetailLevel === undefined) {
      next.imageDetailLevel = preferredImageDetailLevel(next.imageModel, next.imageDetailLevel, imageDetailLevels, imageModel?.label);
    } else if (imageDetailLevels.length && !imageDetailLevels.includes(next.imageDetailLevel)) {
      next.imageDetailLevel = preferredImageDetailLevel(next.imageModel, next.imageDetailLevel, imageDetailLevels, imageModel?.label);
    }
    const videoModel = mediaCatalog?.videoModels.find((item) => item.id === next.videoModel && (item.provider || "maivideo") === next.videoProvider);
    if (next.videoProvider === "flow" && batchMediaSettings.videoProvider !== "flow") next.videoDurationSec = DEFAULT_FLOW_VIDEO_DURATION_SEC;
    const availableVideoQualities = videoQualitiesForModel(videoModel, next.videoQuality);
    const videoModelChanged = next.videoProvider !== batchMediaSettings.videoProvider || next.videoModel !== batchMediaSettings.videoModel;
    if (videoModelChanged) next.videoQuality = preferredVideoQuality(next.videoModel, next.videoQuality, availableVideoQualities, videoModel?.label);
    else if (availableVideoQualities.length && !availableVideoQualities.includes(next.videoQuality)) next.videoQuality = availableVideoQualities[0];
    next.videoDurationSec = normalizeVideoDuration(next.videoDurationSec, videoModel, next.videoQuality);
    if (videoModelChanged && videoModel?.supportsAudio === true) next.videoAudio = true;
    const pixverse = isPixverseVideoSettings(next);
    if (pixverse) {
      next.videoMultiShot = true;
      next.videoAudio = true;
    } else {
      if (videoModel?.supportsMultiShot === false) next.videoMultiShot = false;
      if (videoModel?.supportsAudio === false) next.videoAudio = false;
    }
    if (isVideoOffPeakRequired(next.videoModel, videoModel?.label)) next.videoOffPeak = true;
    else if (videoModel?.supportsOffPeak === false) next.videoOffPeak = false;
    setBatchMediaSettings(next);
    const referenceFlagsChanged = patch.imageUseCharacterReferences !== undefined
      || patch.imageUsePropReferences !== undefined
      || patch.imageSingleFrame !== undefined
      || patch.videoUseCharacterReferences !== undefined
      || next.videoUseCharacterReferences !== batchMediaSettings.videoUseCharacterReferences
      || patch.videoUseLocationReferences !== undefined
      || next.videoUseLocationReferences !== batchMediaSettings.videoUseLocationReferences
      || patch.videoUsePropReferences !== undefined
      || next.videoUsePropReferences !== batchMediaSettings.videoUsePropReferences
      || sceneImageRefChanged;
    if (project && referenceFlagsChanged) {
      const refPatch: Partial<MediaGenerationSettings> = {
        ...(patch.imageUseCharacterReferences !== undefined ? { imageUseCharacterReferences: next.imageUseCharacterReferences } : {}),
        ...(patch.imageUsePropReferences !== undefined ? { imageUsePropReferences: next.imageUsePropReferences } : {}),
        ...(patch.imageSingleFrame !== undefined ? { imageSingleFrame: next.imageSingleFrame } : {}),
        ...(patch.videoUseCharacterReferences !== undefined || next.videoUseCharacterReferences !== batchMediaSettings.videoUseCharacterReferences ? { videoUseCharacterReferences: next.videoUseCharacterReferences } : {}),
        ...(patch.videoUseLocationReferences !== undefined || next.videoUseLocationReferences !== batchMediaSettings.videoUseLocationReferences ? { videoUseLocationReferences: next.videoUseLocationReferences } : {}),
        ...(patch.videoUsePropReferences !== undefined || next.videoUsePropReferences !== batchMediaSettings.videoUsePropReferences ? { videoUsePropReferences: next.videoUsePropReferences } : {}),
        ...(sceneImageRefChanged ? { videoUseSceneImageReference: next.videoUseSceneImageReference } : {}),
      };
      pendingSceneRefPatchRef.current = { ...pendingSceneRefPatchRef.current, ...refPatch };
      for (const scene of scenes) {
        if (scene.mediaGeneration || scene.media_generation) {
          pendingOverriddenSceneIdsRef.current.add(scene.id);
        }
      }
      setScenes((current) => current.map((scene) => (scene.mediaGeneration || scene.media_generation)
        ? { ...scene, mediaGeneration: { ...mediaSettingsForScene(scene, project), ...refPatch } }
        : scene));
      setSceneVideoPromptPreviews({});
    }
    if (project?.slug) {
      const targetSlug = project.slug;
      if (batchMediaPersistTimerRef.current !== undefined) {
        window.clearTimeout(batchMediaPersistTimerRef.current);
      }
      batchMediaPersistTimerRef.current = window.setTimeout(() => {
        batchMediaPersistTimerRef.current = undefined;
        const scenePatch = pendingSceneRefPatchRef.current;
        const overriddenIds = [...pendingOverriddenSceneIdsRef.current];
        pendingSceneRefPatchRef.current = {};
        pendingOverriddenSceneIdsRef.current.clear();
        void fetch(`/api/projects/${encodeURIComponent(targetSlug)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mediaGeneration: next, silent: true }),
        }).catch(() => undefined);
        if (overriddenIds.length && Object.keys(scenePatch).length) {
          void fetch(`/api/projects/${encodeURIComponent(targetSlug)}/scenes/media-settings-batch`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sceneIds: overriddenIds, mediaGeneration: scenePatch, patch: true, silent: true }),
          }).catch(() => undefined);
        }
      }, 400);
    }
  }

  function updateQuickImageModel(imageModel: string) {
    const selected = mediaCatalog?.imageModels.find((item) => item.id === imageModel);
    updateBatchMediaSettings({
      imageModel,
      ...(selected?.qualities.length && !selected.qualities.includes(batchMediaSettings.imageQuality)
        ? { imageQuality: selected.qualities[0] }
        : {}),
    });
  }

  function updateQuickVideoModel(videoModel: string) {
    const selected = batchVideoModelOptions.find((item) => item.id === videoModel);
    const qualities = videoQualitiesForModel(selected, batchMediaSettings.videoQuality);
    const videoQuality = qualities.length && !qualities.includes(batchMediaSettings.videoQuality)
      ? preferredVideoQuality(videoModel, batchMediaSettings.videoQuality, qualities, selected?.label)
      : batchMediaSettings.videoQuality;
    updateBatchMediaSettings({
      videoProvider: selected?.provider || batchMediaSettings.videoProvider,
      videoModel,
      videoQuality,
      videoDurationSec: normalizeVideoDuration(batchMediaSettings.videoDurationSec, selected, videoQuality),
      ...(selected?.supportsMultiShot === false ? { videoMultiShot: false } : {}),
      ...(selected?.supportsAudio === false ? { videoAudio: false } : {}),
      ...(selected?.supportsOffPeak === false ? { videoOffPeak: false } : {}),
    });
  }

  function batchMediaForScenePreservingRefOverrides(scene: ScenePreview, nextBatch: MediaGenerationSettings): MediaGenerationSettings {
    const rawOverride = scene.mediaGeneration || scene.media_generation;
    const sceneOverride = rawOverride && typeof rawOverride === "object" && !Array.isArray(rawOverride)
      ? rawOverride as Partial<MediaGenerationSettings>
      : undefined;
    return resolveSceneMediaSettingsWithExplicitBatch(project.mediaGeneration, sceneOverride, nextBatch, {
      preserveSceneReferenceOverrides: true,
      flowStoryOnly: isFlowStoryOnlyPreset(project.presetId),
      remake: isRemakeProject(project),
    });
  }

  async function generateFilteredSceneImages(targets = filteredImageTargets, overrides?: Partial<MediaGenerationSettings>) {
    if (!project?.slug || batchMediaBusy || videoQueueRunning || generatingSceneId || ttsRunning || dialogueTtsBatchProgress || scriptBlocksIndependentTasks || !filteredScenes.length) return;
    const requestSettings: MediaGenerationSettings = overrides ? { ...batchMediaSettings, ...overrides } : batchMediaSettings;
    if (!targets.length) {
      setRunMessage({ tone: "success", text: "Không có cảnh trong phạm vi hiện tại để tạo ảnh." });
      return;
    }
    setBatchMediaBusy(true);
    setBatchGeneratingKind("image");
    setSceneError("");
    setRunMessage(null);
    try {
      setBatchMediaProgress(`Đang xếp ${targets.length} job ảnh vào hàng đợi nền…`);
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scene-media-jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sceneIds: targets.map((scene) => scene.id), kind: "image", mediaGeneration: requestSettings, persistMediaGeneration: !overrides, preserveSceneReferenceOverrides: true }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể xếp ảnh vào hàng đợi nền.");
      const jobs = Array.isArray(payload.jobs) ? payload.jobs as SceneMediaJobPreview[] : [];
      const jobsByScene = new Map(jobs.map((job) => [job.sceneId, job]));
      const targetIds = new Set(targets.map((scene) => scene.id));
      markScenesMutatedLocally();
      setScenes((current) => current.map((scene) => targetIds.has(scene.id)
        ? { ...scene, mediaGeneration: batchMediaForScenePreservingRefOverrides(scene, requestSettings), ...(jobsByScene.has(scene.id) ? { mediaJob: jobsByScene.get(scene.id) } : {}) }
        : scene));
      setRunMessage({
        tone: "success",
        text: `Đã xếp ${jobs.length} job tạo ảnh${overrides?.imageSingleFrame ? " cảnh 1 ảnh (thay storyboard 4 ô)" : ""} vào hàng đợi chạy nền${batchRegenerateImages || overrides ? " (ghi đè ảnh cũ khi hoàn tất)" : ""}. Có thể tiếp tục dùng màn hình; trạng thái sẽ tự cập nhật.`,
      });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể tạo ảnh hàng loạt.");
    } finally {
      setBatchMediaProgress("");
      setBatchMediaBusy(false);
      setBatchGeneratingKind("");
    }
  }

  async function generateFilteredSceneVideos(targets = filteredVideoTargets, regenerate = false) {
    if (!targets.length || batchMediaBusy || videoQueueRunning || generatingSceneId || ttsRunning || dialogueTtsBatchProgress || scriptBlocksIndependentTasks) return;
    if (batchMediaSettings.videoProvider === "seedance") {
      setRunMessage({ tone: "error", text: "Dự án đang dùng Seedance trực tiếp từ seedance.maivideo.top, hiện tạm ẩn. Chọn MaiVideo, Muse.ai hoặc Flow để tạo video mới." });
      return;
    }
    setBatchMediaBusy(true);
    setBatchGeneratingKind("video");
    setBatchMediaProgress(`Đang xếp ${targets.length} job ${regenerate ? "tạo lại video" : "video"} vào hàng đợi nền…`);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scene-media-jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sceneIds: targets.map((scene) => scene.id), kind: "video", mediaGeneration: batchMediaSettings, persistMediaGeneration: true, preserveSceneReferenceOverrides: true }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể xếp video vào hàng đợi nền.");
      const jobs = Array.isArray(payload.jobs) ? payload.jobs as SceneMediaJobPreview[] : [];
      const jobsByScene = new Map(jobs.map((job) => [job.sceneId, job]));
      const targetIds = new Set(targets.map((scene) => scene.id));
      markScenesMutatedLocally();
      setScenes((current) => current.map((scene) => targetIds.has(scene.id)
        ? { ...scene, mediaGeneration: batchMediaForScenePreservingRefOverrides(scene, batchMediaSettings), ...(jobsByScene.has(scene.id) ? { mediaJob: jobsByScene.get(scene.id) } : {}) }
        : scene));
      const replacedLegacyJobs = Number(payload.replacedLegacyVideoJobs) || 0;
      setRunMessage({ tone: "success", text: `Đã xếp ${jobs.length} job ${regenerate ? "tạo lại video" : "video"} vào hàng đợi chạy nền.${replacedLegacyJobs ? ` Đã thay ${replacedLegacyJobs} job chờ ở queue cũ.` : ""} Có thể tiếp tục thao tác; trạng thái từng cảnh tự cập nhật.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể xếp video vào hàng đợi nền.");
    } finally {
      setBatchMediaProgress("");
      setBatchMediaBusy(false);
      setBatchGeneratingKind("");
    }
  }

  function updateSelectedSceneMediaSettings(patch: Partial<MediaGenerationSettings>) {
    if (!selectedScene || !project || sceneMediaSettingsSaving || sceneHasActiveMediaJob(selectedScene)) return;
    const currentSettings = mediaSettingsForScene(selectedScene, project);
    const wasFlowFrames = currentSettings.videoProvider === "flow" && currentSettings.flowReferenceMode === "frames";
    const next = { ...currentSettings, ...patch };
    if (isFlowStoryOnlyPreset(project.presetId)) next.flowReferenceMode = "ingredients";
    if (next.videoProvider === "flow" && next.flowReferenceMode === "frames") {
      next.videoUseSceneImageReference = true;
      next.videoUseCharacterReferences = false;
    } else if (wasFlowFrames) {
      if (patch.videoUseSceneImageReference === undefined) next.videoUseSceneImageReference = false;
      if (patch.videoUseCharacterReferences === undefined) next.videoUseCharacterReferences = true;
    }
    if (patch.videoModel) {
      const maiVideoProviders = currentSettings.videoProvider === "maivideo" || currentSettings.videoProvider === "higgsfield";
      const selectedModel = allVideoModels.find((item) => item.id === patch.videoModel && (
        currentSettings.videoProvider === "seedance"
          ? true
          : maiVideoProviders
          ? (item.provider || "maivideo") === "maivideo" || item.provider === "higgsfield"
          : (item.provider || "maivideo") === currentSettings.videoProvider
      ));
      if (selectedModel) next.videoProvider = selectedModel.provider || "maivideo";
    }
    if (patch.videoProvider && patch.videoProvider !== currentSettings.videoProvider) {
      const providerModels = visibleVideoModels(mediaCatalog?.videoModels || [], patch.videoProvider);
      const defaultModelId = patch.videoProvider === "seedance" ? DEFAULT_SEEDANCE_VIDEO_MODEL_ID : patch.videoProvider === "higgsfield" ? HIGGSFIELD_HAPPY_WAN_MODEL_ID : patch.videoProvider === "muse" ? DEFAULT_MUSE_VIDEO_MODEL_ID : patch.videoProvider === "flow" ? DEFAULT_FLOW_VIDEO_MODEL_ID : patch.videoProvider === "maxh3" ? MAXH3_MINIMAX_H3_MAX_MODEL_ID : patch.videoProvider === "novai" ? NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID : patch.videoProvider === "seedvis" ? SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID : DEFAULT_MEDIA_GENERATION_SETTINGS.videoModel;
      const selected = providerModels.find((item) => item.id === currentSettings.videoModel)
        || providerModels.find((item) => item.id === defaultModelId)
        || providerModels[0];
      next.videoModel = selected?.id || defaultModelId;
      if (selected?.qualities.length && !selected.qualities.includes(next.videoQuality)) next.videoQuality = selected.qualities[0];
    }
    const imageModel = mediaCatalog?.imageModels.find((item) => item.id === next.imageModel);
    if (imageModel?.qualities.length && !imageModel.qualities.includes(next.imageQuality)) {
      next.imageQuality = imageModel.qualities[0];
    }
    const imageDetailLevels = imageDetailLevelsForModel(imageModel);
    const imageModelChanged = next.imageModel !== currentSettings.imageModel;
    if (imageModelChanged && patch.imageDetailLevel === undefined) {
      next.imageDetailLevel = preferredImageDetailLevel(next.imageModel, next.imageDetailLevel, imageDetailLevels, imageModel?.label);
    } else if (imageDetailLevels.length && !imageDetailLevels.includes(next.imageDetailLevel)) {
      next.imageDetailLevel = preferredImageDetailLevel(next.imageModel, next.imageDetailLevel, imageDetailLevels, imageModel?.label);
    }
    const videoModel = allVideoModels.find((item) => item.id === next.videoModel && (item.provider || "maivideo") === next.videoProvider);
    if (next.videoProvider === "flow" && currentSettings.videoProvider !== "flow") next.videoDurationSec = DEFAULT_FLOW_VIDEO_DURATION_SEC;
    const availableVideoQualities = videoQualitiesForModel(videoModel, next.videoQuality);
    const videoModelChanged = next.videoProvider !== currentSettings.videoProvider || next.videoModel !== currentSettings.videoModel;
    if (videoModelChanged) next.videoQuality = preferredVideoQuality(next.videoModel, next.videoQuality, availableVideoQualities, videoModel?.label);
    else if (availableVideoQualities.length && !availableVideoQualities.includes(next.videoQuality)) next.videoQuality = availableVideoQualities[0];
    next.videoDurationSec = normalizeVideoDuration(next.videoDurationSec, videoModel, next.videoQuality);
    if (videoModelChanged && videoModel?.supportsAudio === true) next.videoAudio = true;
    const pixverse = isPixverseVideoSettings(next);
    if (pixverse) {
      next.videoMultiShot = true;
      next.videoAudio = true;
    } else {
      if (videoModel?.supportsMultiShot === false) next.videoMultiShot = false;
      if (videoModel?.supportsAudio === false) next.videoAudio = false;
    }
    if (isVideoOffPeakRequired(next.videoModel, videoModel?.label)) next.videoOffPeak = true;
    else if (videoModel?.supportsOffPeak === false) next.videoOffPeak = false;
    void saveSceneMediaSettings(selectedScene, next);
  }

  async function generateSceneMedia(scene: ScenePreview, kind: "image" | "video") {
    if (!project?.slug || sceneMediaSettingsSaving || generatingSceneLockRef.current.has(scene.id) || generatingSceneKinds[scene.id] || batchMediaBusy || videoQueueRunning || ttsRunning || scriptBlocksIndependentTasks || scene.mediaJob?.status === "queued" || scene.mediaJob?.status === "running") return;
    const currentSettings = mediaSettingsForScene(scene, project);
    const selectedImageModel = availableImageModels.find((item) => item.id === batchMediaSettings.imageModel);
    const nextSettings: MediaGenerationSettings = kind === "image"
      ? {
          ...currentSettings,
          imageModel: batchMediaSettings.imageModel,
          imageQuality: selectedImageModel?.qualities.length && !selectedImageModel.qualities.includes(batchMediaSettings.imageQuality)
            ? selectedImageModel.qualities[0]
            : batchMediaSettings.imageQuality,
          imageDetailLevel: batchMediaSettings.imageDetailLevel,
          seedanceAccountId: batchMediaSettings.seedanceAccountId || "",
          imageUseCharacterReferences: batchMediaSettings.imageUseCharacterReferences,
          imageUsePropReferences: batchMediaSettings.imageUsePropReferences,
          imageSingleFrame: batchMediaSettings.imageSingleFrame,
        }
      : videoGenerationSettingsForScene(scene);
    if (kind === "video" && nextSettings.videoProvider === "seedance") {
      setRunMessage({ tone: "error", text: "Dự án đang dùng Seedance trực tiếp từ seedance.maivideo.top, hiện tạm ẩn. Chọn MaiVideo, Muse.ai hoặc Flow để tạo video mới." });
      return;
    }
    generatingSceneLockRef.current.add(scene.id);
    setGeneratingSceneKinds((current) => ({ ...current, [scene.id]: kind }));
    setSceneError("");
    try {
      const settingsChanged = kind === "image"
        ? currentSettings.imageModel !== nextSettings.imageModel
          || currentSettings.imageQuality !== nextSettings.imageQuality
          || currentSettings.imageDetailLevel !== nextSettings.imageDetailLevel
          || currentSettings.seedanceAccountId !== nextSettings.seedanceAccountId
          || currentSettings.imageUseCharacterReferences !== nextSettings.imageUseCharacterReferences
          || currentSettings.imageUsePropReferences !== nextSettings.imageUsePropReferences
          || currentSettings.imageSingleFrame !== nextSettings.imageSingleFrame
        : currentSettings.videoProvider !== nextSettings.videoProvider
          || currentSettings.videoModel !== nextSettings.videoModel
          || currentSettings.seedanceChatMode !== nextSettings.seedanceChatMode
          || currentSettings.videoQuality !== nextSettings.videoQuality
          || currentSettings.seedanceAccountId !== nextSettings.seedanceAccountId
          || currentSettings.videoDurationMode !== nextSettings.videoDurationMode
          || currentSettings.videoDurationSec !== nextSettings.videoDurationSec
          || currentSettings.videoMultiShot !== nextSettings.videoMultiShot
          || currentSettings.videoAudio !== nextSettings.videoAudio
          || currentSettings.videoOffPeak !== nextSettings.videoOffPeak
          || currentSettings.videoUseCharacterReferences !== nextSettings.videoUseCharacterReferences
          || currentSettings.videoUseLocationReferences !== nextSettings.videoUseLocationReferences
          || currentSettings.videoUsePropReferences !== nextSettings.videoUsePropReferences
          || currentSettings.videoUseSceneImageReference !== nextSettings.videoUseSceneImageReference
          || currentSettings.flowReferenceMode !== nextSettings.flowReferenceMode;
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scene-media-jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sceneIds: [scene.id], kind, mediaGeneration: nextSettings, persistMediaGeneration: settingsChanged, persistProjectMediaGeneration: false }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || `Không thể xếp ${kind === "image" ? "ảnh" : "video"} vào hàng đợi.`);
      const job = (Array.isArray(payload.jobs) ? payload.jobs[0] : undefined) as SceneMediaJob | undefined;
      markScenesMutatedLocally();
      setScenes((current) => current.map((item) => item.id === scene.id
        ? {
            ...item,
            ...(settingsChanged ? { mediaGeneration: nextSettings } : {}),
            ...(job ? { mediaJob: job } : {}),
          }
        : item));
      if (settingsChanged) invalidateSceneVideoPromptPreview(scene.id);
      const replacedLegacyJobs = Number(payload.replacedLegacyVideoJobs) || 0;
      setRunMessage({ tone: "success", text: `${sceneNumberLabel(scene)} đã được xếp vào hàng đợi chạy nền để tạo ${kind === "image" ? "ảnh" : "video"}.${replacedLegacyJobs ? ` Đã thay ${replacedLegacyJobs} job video chờ ở queue cũ.` : ""} Trạng thái sẽ tự cập nhật.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : `Không tạo được ${kind === "image" ? "ảnh" : "video"} AI cho cảnh.`);
    } finally {
      generatingSceneLockRef.current.delete(scene.id);
      setGeneratingSceneKinds((current) => {
        if (!(scene.id in current)) return current;
        const next = { ...current };
        delete next[scene.id];
        return next;
      });
    }
  }

  async function generateSceneVideo(scene: ScenePreview) {
    await generateSceneMedia(scene, "video");
  }

  function invalidateSceneVideoPromptPreview(sceneId: string) {
    sceneVideoPromptPreviewRequestIds.current[sceneId] = (sceneVideoPromptPreviewRequestIds.current[sceneId] || 0) + 1;
    setSceneVideoPromptPreviews((current) => {
      if (!(sceneId in current)) return current;
      const next = { ...current };
      delete next[sceneId];
      return next;
    });
  }

  async function loadSceneVideoPromptPreview(scene: ScenePreview, mediaGeneration: MediaGenerationSettings): Promise<SceneVideoPromptPreview | null> {
    const currentPreview = sceneVideoPromptPreviews[scene.id];
    if (!project?.slug || currentPreview?.loading) return currentPreview?.result || null;
    if (currentPreview?.result) return currentPreview.result;
    const requestId = (sceneVideoPromptPreviewRequestIds.current[scene.id] || 0) + 1;
    sceneVideoPromptPreviewRequestIds.current[scene.id] = requestId;
    setSceneVideoPromptPreviews((current) => ({ ...current, [scene.id]: { loading: true } }));
    try {
      if (dialogueDirtySceneIdsRef.current.has(scene.id)) {
        const savedDialogue = await saveDialogueSegments(scene, false);
        if (!savedDialogue) throw new Error("Timeline thoại đang lưu hoặc chưa lưu được. Hãy chờ lưu xong rồi mở lại phần xem trước.");
      }
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/video-prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ mediaGeneration }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không tạo được bản xem trước prompt video.");
      const prompt = String(payload.prompt || "");
      if (!prompt) throw new Error("Prompt API hiện đang trống.");
      const result: SceneVideoPromptPreview = {
        prompt,
        promptLength: Number(payload.promptLength) || prompt.length,
        provider: String(payload.provider || ""),
        model: String(payload.model || ""),
        dialogueCueCount: Number(payload.dialogueCueCount) || 0,
        dialogueIncluded: Boolean(payload.dialogueIncluded),
        compaction: payload.compaction,
      };
      if (sceneVideoPromptPreviewRequestIds.current[scene.id] !== requestId) return null;
      setSceneVideoPromptPreviews((current) => ({ ...current, [scene.id]: { result } }));
      return result;
    } catch (cause) {
      if (sceneVideoPromptPreviewRequestIds.current[scene.id] !== requestId) return null;
      setSceneVideoPromptPreviews((current) => ({ ...current, [scene.id]: { error: cause instanceof Error ? cause.message : "Không tạo được bản xem trước prompt video." } }));
      return null;
    }
  }

  async function copySceneVideoPrompt(scene: ScenePreview, mediaGeneration: MediaGenerationSettings) {
    if (copyingSceneVideoPromptId === scene.id) return;
    setCopyingSceneVideoPromptId(scene.id);
    setCopiedSceneVideoPromptId("");
    try {
      const preview = sceneVideoPromptPreviews[scene.id]?.result
        ? sceneVideoPromptPreviews[scene.id].result
        : await loadSceneVideoPromptPreview(scene, mediaGeneration);
      if (!preview?.prompt) throw new Error(sceneVideoPromptPreviews[scene.id]?.error || "Không tạo được prompt để sao chép.");
      await navigator.clipboard.writeText(preview.prompt);
      setCopiedSceneVideoPromptId(scene.id);
      setSceneError("");
      window.setTimeout(() => setCopiedSceneVideoPromptId((current) => current === scene.id ? "" : current), 1800);
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể sao chép prompt. Hãy chọn và sao chép nội dung trực tiếp.");
    } finally {
      setCopyingSceneVideoPromptId("");
    }
  }

  async function prepareSceneVideoReferenceImages(scene: ScenePreview, mediaGeneration: MediaGenerationSettings) {
    const cacheKey = `${scene.id}:${JSON.stringify(mediaGeneration)}`;
    const cachedImages = sceneVideoReferenceClipboardCache.current[cacheKey];
    if (cachedImages) return cachedImages;
    const pendingImages = sceneVideoReferenceClipboardPending.current[cacheKey];
    if (pendingImages) return pendingImages;

    const preparation = (async () => {
      const referenceResponse = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/video-prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ mediaGeneration, referenceImagesOnly: true }),
      });
      const payload = await referenceResponse.json().catch(() => ({}));
      if (!referenceResponse.ok || !payload.ok) throw new Error(payload.message || "Không lấy được danh sách ảnh tham chiếu.");
      const references: Array<{ name: string; url: string }> = Array.isArray(payload.referenceImages)
        ? payload.referenceImages.flatMap((value: unknown): Array<{ name: string; url: string }> => {
          if (!value || typeof value !== "object" || Array.isArray(value)) return [];
          const reference = value as Record<string, unknown>;
          const name = String(reference.name || "").trim();
          const url = String(reference.url || "").trim();
          return name && url ? [{ name, url }] : [];
        })
        : [];
      if (!references.length) throw new Error("Cảnh này chưa có ảnh tham chiếu video đã tạo để copy.");
      const images = await Promise.all(references.map(async (reference) => {
        const response = await fetch(reference.url, { cache: "no-store", credentials: "same-origin" });
        if (!response.ok) throw new Error(`${reference.name}: không tải được ảnh tham chiếu.`);
        const blob = await response.blob();
        if (!blob.type.startsWith("image/")) throw new Error(`${reference.name}: dữ liệu tải về không phải ảnh.`);
        return clipboardPngBlob(blob);
      }));
      sceneVideoReferenceClipboardCache.current[cacheKey] = images;
      return images;
    })();
    sceneVideoReferenceClipboardPending.current[cacheKey] = preparation;
    try {
      return await preparation;
    } finally {
      if (sceneVideoReferenceClipboardPending.current[cacheKey] === preparation) delete sceneVideoReferenceClipboardPending.current[cacheKey];
    }
  }

  function warmSceneVideoReferenceImages(scene: ScenePreview, mediaGeneration: MediaGenerationSettings) {
    const cacheKey = `${scene.id}:${JSON.stringify(mediaGeneration)}`;
    if (sceneVideoReferenceClipboardCache.current[cacheKey]) return;
    void prepareSceneVideoReferenceImages(scene, mediaGeneration).catch(() => undefined);
  }

  async function copySceneVideoReferenceImages(scene: ScenePreview, mediaGeneration: MediaGenerationSettings) {
    if (copyingSceneVideoReferencesId === scene.id) return;
    setCopyingSceneVideoReferencesId(scene.id);
    setCopiedSceneVideoReferencesId("");
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
        throw new Error("Trình duyệt không hỗ trợ copy ảnh vào clipboard.");
      }
      if (typeof ClipboardItem.supports === "function" && !ClipboardItem.supports("image/png")) {
        throw new Error("Trình duyệt không hỗ trợ ghi ảnh PNG vào clipboard. Hãy dùng Chrome, Edge hoặc Safari mới nhất.");
      }

      const cacheKey = `${scene.id}:${JSON.stringify(mediaGeneration)}`;
      const imagesBeforeClick = sceneVideoReferenceClipboardCache.current[cacheKey];
      const preparedBeforeClick = Boolean(imagesBeforeClick);
      const images = imagesBeforeClick || await prepareSceneVideoReferenceImages(scene, mediaGeneration);
      if (!preparedBeforeClick) {
        // Fetching references takes time and loses the browser's transient user gesture.
        // Prepare on the first click, then write to the clipboard directly on the next click.
        setPreparedSceneVideoReferencesId(scene.id);
        setSceneVideoReferenceCopyProgress((current) => ({
          ...current,
          [scene.id]: { cacheKey, nextIndex: 0, lastCopiedIndex: 0, total: images.length, complete: false },
        }));
        setSceneVideoReferenceCopyNotice({ sceneId: scene.id, text: `Đã chuẩn bị ${images.length} ảnh. Bấm “Copy ảnh 1/${images.length}”, dán ở Seedance bằng ⌘V/Ctrl+V, rồi quay lại copy ảnh tiếp theo.` });
        return;
      }
      const priorProgress = sceneVideoReferenceCopyProgress[scene.id];
      const matchingProgress = priorProgress?.cacheKey === cacheKey && priorProgress.total === images.length ? priorProgress : null;
      const imageIndex = matchingProgress && !matchingProgress.complete ? matchingProgress.nextIndex : 0;
      try {
        // Chromium in this app does not implement multiple ClipboardItems in one write.
        // Copy one image per click so the target site's normal Cmd/Ctrl+V paste still works.
        let clipboardWriteTimer: number | undefined;
        try {
          await Promise.race([
            navigator.clipboard.write([new ClipboardItem({ "image/png": images[imageIndex] })]),
            new Promise<never>((_, reject) => {
              clipboardWriteTimer = window.setTimeout(() => reject(new Error("CLIPBOARD_WRITE_TIMEOUT")), 7000);
            }),
          ]);
        } finally {
          if (clipboardWriteTimer !== undefined) window.clearTimeout(clipboardWriteTimer);
        }
      } catch (cause) {
        const errorName = cause instanceof DOMException ? cause.name : "";
        if (errorName === "NotAllowedError" || errorName === "SecurityError") {
          setPreparedSceneVideoReferencesId(scene.id);
          if (!matchingProgress) {
            setSceneVideoReferenceCopyProgress((current) => ({
              ...current,
              [scene.id]: { cacheKey, nextIndex: imageIndex, lastCopiedIndex: 0, total: images.length, complete: false },
            }));
          }
          setSceneVideoReferenceCopyNotice({ sceneId: scene.id, text: `Trình duyệt chưa cho ghi clipboard. Bấm “Copy ảnh ${imageIndex + 1}/${images.length}” lần nữa rồi dán ở Seedance bằng ⌘V/Ctrl+V.` });
          return;
        }
        if (cause instanceof Error && cause.message === "CLIPBOARD_WRITE_TIMEOUT") {
          setSceneVideoReferenceCopyNotice({ sceneId: scene.id, text: "Clipboard của trình duyệt không phản hồi; ảnh chưa được copy nên ⌘V sẽ không dán được. Hãy mở StoryAI bằng Chrome/Edge chính và cho phép Clipboard, hoặc dùng Upload nhiều file trên Seedance." });
          return;
        }
        throw cause;
      }
      const nextIndex = imageIndex + 1;
      const complete = nextIndex >= images.length;
      setSceneVideoReferenceCopyProgress((current) => ({
        ...current,
        [scene.id]: { cacheKey, nextIndex: complete ? images.length : nextIndex, lastCopiedIndex: imageIndex + 1, total: images.length, complete },
      }));
      setPreparedSceneVideoReferencesId("");
      setCopiedSceneVideoReferencesId(scene.id);
      setSceneVideoReferenceCopyNotice({
        sceneId: scene.id,
        text: complete
          ? `Đã copy đủ ${images.length} ảnh, lần lượt. Dán ảnh ${imageIndex + 1}/${images.length} vào Seedance; nếu Seedance chưa nhận ảnh nào, hãy dán ngay rồi mới copy ảnh tiếp.`
          : `Đã copy ảnh ${imageIndex + 1}/${images.length}. Chuyển sang Seedance nhấn ⌘V/Ctrl+V, rồi quay lại bấm Copy ảnh tiếp theo (${nextIndex + 1}/${images.length}).`,
      });
      setSceneError("");
      window.setTimeout(() => setCopiedSceneVideoReferencesId((current) => current === scene.id ? "" : current), 2200);
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể copy ảnh tham chiếu.");
    } finally {
      setCopyingSceneVideoReferencesId("");
    }
  }

  async function generateSceneImage(scene: ScenePreview) {
    await generateSceneMedia(scene, "image");
  }

  async function updateDramaProfile(kind: "characters" | "locations" | "props", id: string, method: "PATCH" | "DELETE", values: Record<string, unknown> = {}) {
    if (!project || profileBusyId || profileBatchKinds.size > 0) return;
    setProfileBusyId(id);
    try {
      const idKey = kind === "characters" ? "characterId" : kind === "props" ? "propId" : "locationId";
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/${kind}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [idKey]: id, ...values }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không lưu được hồ sơ.");
      await refresh();
      if (method === "DELETE") await loadScenes();
      setRunMessage({ tone: "success", text: method === "DELETE" ? "Đã xóa hồ sơ." : "Đã lưu thay đổi hồ sơ." });
    } catch (cause) { setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Không lưu được hồ sơ." }); }
    finally { setProfileBusyId(""); }
  }

  async function createDramaProfile(kind: "characters" | "locations" | "props") {
    const body = kind === "props" ? newDramaProp : newDramaProfile;
    if (!project || !body.name.trim() || profileBusyId || profileBatchKinds.size > 0) return;
    setProfileBusyId("new");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/${kind}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không tạo được hồ sơ.");
      if (kind === "props") setNewDramaProp({ name: "", category: "handheld", scaleNote: "", aliases: "", description: "", imagePrompt: "" });
      else setNewDramaProfile({ name: "", description: "", imagePrompt: "" });
      await refresh(); setRunMessage({ tone: "success", text: kind === "props" ? "Đã tạo hồ sơ đạo cụ mới." : "Đã tạo hồ sơ mới." });
    } catch (cause) { setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Không tạo được hồ sơ." }); }
    finally { setProfileBusyId(""); }
  }

  async function generateDramaProfileImage(kind: "characters" | "locations" | "props", id: string) {
    const busyKey = `${kind}:${id}`;
    if (!project || profileBusyId || profileBatchKinds.has(kind) || profileImageBusyIds.has(busyKey)) return;
    setProfileImageBusyIds((current) => new Set(current).add(busyKey));
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/${kind}/${encodeURIComponent(id)}/image`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaGeneration: batchMediaSettings }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không tạo được ảnh.");
      await refresh();
      const profileName = kind === "characters"
        ? project.characters?.find((profile) => profile.id === id)?.name
        : kind === "props"
          ? project.props?.find((profile) => profile.id === id)?.name
          : project.locations?.find((profile) => profile.id === id)?.name;
      setRunMessage({ tone: "success", text: `Đã tạo ảnh tham chiếu${profileName ? ` cho ${profileName}` : ""} và lưu trong project.` });
    } catch (cause) { setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Không tạo được ảnh." }); }
    finally { setProfileImageBusyIds((current) => { const next = new Set(current); next.delete(busyKey); return next; }); }
  }

  async function generateDramaProfileImages(kind: "characters" | "locations" | "props", onlyProfileIds?: string[]) {
    if (!project || profileBusyId || profileBatchKinds.has(kind)) return;
    const profiles = kind === "characters" ? project.characters || [] : kind === "props" ? project.props || [] : project.locations || [];
    if (profiles.some((profile) => profileImageBusyIds.has(`${kind}:${profile.id}`))) return;
    const allowedIds = onlyProfileIds ? new Set(onlyProfileIds) : undefined;
    const targets = profiles.filter((profile) => !profile.referenceImagePath && (!allowedIds || allowedIds.has(profile.id)));
    if (!targets.length) return;

    setProfileBatchKinds((current) => new Set(current).add(kind));
    let createdCount = 0;
    const failures: string[] = [];
    try {
      let finishedCount = 0;
      setProfileBatchProgress((current) => ({ ...current, [kind]: `0/${targets.length} · ${targets.length} luồng` }));
      await Promise.all(targets.map(async (profile) => {
        try {
          const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/${kind}/${encodeURIComponent(profile.id)}/image`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mediaGeneration: batchMediaSettings }),
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok || !payload.ok) throw new Error(payload.message || "Không tạo được ảnh.");
          createdCount += 1;
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message : "Không tạo được ảnh.";
          failures.push(`${profile.name}: ${reason}`);
        } finally {
          finishedCount += 1;
          setProfileBatchProgress((current) => ({ ...current, [kind]: `${finishedCount}/${targets.length} · ${targets.length} luồng` }));
        }
      }));
      await refresh();
      const label = kind === "characters" ? "nhân vật" : kind === "props" ? "đạo cụ" : "bối cảnh";
      setRunMessage(failures.length
        ? { tone: "error", text: `Đã tạo ${createdCount}/${targets.length} ảnh ${label}. ${failures.join(" · ")}` }
        : { tone: "success", text: `Đã tạo ${createdCount} ảnh ${label} còn thiếu.` });
    } catch (cause) {
      setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Không hoàn tất được lượt tạo ảnh hàng loạt." });
    } finally {
      setProfileBatchKinds((current) => {
        const next = new Set(current);
        next.delete(kind);
        return next;
      });
      setProfileBatchProgress((current) => ({ ...current, [kind]: "" }));
    }
  }

  function chooseDramaUpload(kind: "characters" | "locations" | "props", name: string, imagePrompt: string, description: string, extra?: { category?: PropCategory; scaleNote?: string }) {
    if (!project || profileBusyId || profileBatchKinds.size > 0) return;
    const input = document.createElement("input"); input.type = "file"; input.accept = "image/png,image/jpeg,image/webp";
    input.onchange = async () => {
      const file = input.files?.[0]; if (!file) return;
      setProfileBusyId(name);
      try {
        const form = new FormData(); form.set("name", name); form.set("description", description); form.set("imagePrompt", imagePrompt); form.set("file", file);
        if (extra?.category) form.set("category", extra.category);
        if (extra?.scaleNote) form.set("scaleNote", extra.scaleNote);
        const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/${kind}`, { method: "POST", body: form });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) throw new Error(payload.message || "Không tải được ảnh lên.");
        await refresh(); setRunMessage({ tone: "success", text: "Đã lưu ảnh tham chiếu vào project." });
      } catch (cause) { setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Không tải được ảnh lên." }); }
      finally { setProfileBusyId(""); }
    };
    input.click();
  }

  function chooseDramaSceneUpload(scene: ScenePreview, videoOnly = false) {
    if (!project) return;
    const input = document.createElement("input"); input.type = "file"; input.accept = videoOnly ? "video/mp4,.mp4" : "image/png,image/jpeg,image/webp,video/mp4";
    input.onchange = async () => {
      const file = input.files?.[0]; if (!file) return;
      if (videoOnly && !/\.mp4$/i.test(file.name) && file.type !== "video/mp4") {
        setRunMessage({ tone: "error", text: "Chọn tệp video MP4 để tải lên cảnh." });
        return;
      }
      if (file.size > MAX_SCENE_MEDIA_UPLOAD_BYTES) {
        setRunMessage({ tone: "error", text: videoOnly ? "Video tải lên không được vượt quá 250 MB." : "Ảnh hoặc video tải lên không được vượt quá 250 MB." });
        return;
      }
      setGeneratingSceneKinds((current) => ({ ...current, [scene.id]: videoOnly ? "video" : "image" }));
      try {
        const endpoint = `/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/media`;
        if (shouldChunkSceneMediaFile(file)) {
          setSceneUploadProgress({ sceneId: scene.id, text: "Đang chuẩn bị upload…" });
          await uploadSceneMediaInChunks({
            endpoint: `${endpoint}/upload`,
            file,
            onProgress: ({ stage, uploadedBytes, totalBytes, chunkIndex, chunkCount }) => {
              setSceneUploadProgress({
                sceneId: scene.id,
                text: stage === "assembling"
                  ? "Đang ghép file…"
                  : `Upload ${chunkIndex}/${chunkCount} · ${Math.round((uploadedBytes / Math.max(1, totalBytes)) * 100)}%`,
              });
            },
          });
        } else {
          const form = new FormData(); form.set("file", file);
          const response = await fetch(endpoint, { method: "POST", body: form });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok || !payload.ok) throw new Error(payload.message || (videoOnly ? "Không tải được video lên." : "Không tải được media lên."));
        }
        await loadScenes(); setRunMessage({ tone: "success", text: videoOnly ? `Đã tải video cho ${sceneNumberLabel(scene)}.` : `Đã tải media cho ${sceneNumberLabel(scene)}.` });
      } catch (cause) { setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : videoOnly ? "Không tải được video lên." : "Không tải được media lên." }); }
      finally {
        setGeneratingSceneKinds((current) => {
          if (!(scene.id in current)) return current;
          const next = { ...current };
          delete next[scene.id];
          return next;
        });
        setSceneUploadProgress(null);
      }
    };
    input.click();
  }

  async function saveSceneReview(status: SceneReviewStatus = selectedScene ? sceneReviewStatus(selectedScene) : "unreviewed") {
    if (!project?.slug || !selectedScene) return;
    if (selectedAiReview.status === "pending") {
      setRunMessage({ tone: "error", text: "Cảnh này chưa được AI pre-check. Hãy chạy AI pre-check trước khi duyệt." });
      return;
    }
    setReviewSaving(true);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(selectedScene.id)}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, note: sceneReviewNote }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu đánh giá cảnh.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((current) => current.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      await refresh();
      setRunMessage({ tone: "success", text: `${sceneNumberLabel(selectedScene)} · ${sceneReviewLabel(status)} đã được lưu.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể lưu đánh giá cảnh.");
    } finally {
      setReviewSaving(false);
    }
  }

  async function setSceneApproved(scene: ScenePreview, approved: boolean) {
    if (!project?.slug || approvingSceneIds.has(scene.id)) return;
    setApprovingSceneIds((current) => new Set(current).add(scene.id));
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: approved ? "approved" : "unreviewed", note: scene.reviewNote ?? "" }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu trạng thái duyệt cảnh.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((current) => current.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      setExpandedApprovedSceneIds((current) => {
        const next = new Set(current);
        next.delete(scene.id);
        return next;
      });
      if (approved) setExpandedDramaSceneId((current) => current === scene.id ? "" : current);
      void refresh();
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể lưu trạng thái duyệt cảnh.");
    } finally {
      setApprovingSceneIds((current) => {
        const next = new Set(current);
        next.delete(scene.id);
        return next;
      });
    }
  }

  async function saveSceneTtsVoice(voiceId: string) {
    if (!project?.slug || !selectedScene || ttsRunning) return;
    const voice = voiceCatalog?.voices.find((item) => item.id === voiceId);
    if (!voice) return;
    setSceneTtsSaving(true);
    setSceneError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(selectedScene.id)}/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voiceId: voice.id, voiceName: voice.name, voiceLanguage: voice.language }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể lưu voice cho cảnh.");
      const updatedScene = payload.scene as ScenePreview;
      setScenes((current) => current.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      await refresh();
      setRunMessage({ tone: "success", text: `${sceneNumberLabel(selectedScene)} · đã chọn voice ${voice.name}.` });
    } catch (cause) {
      setSceneError(cause instanceof Error ? cause.message : "Không thể lưu voice cho cảnh.");
    } finally {
      setSceneTtsSaving(false);
    }
  }

  async function generateSceneTts(scene: ScenePreview, force = false, targetLanguage = "", batchMode = false): Promise<{ ok: boolean; failed: number; message: string }> {
    if (!project?.slug || ttsRunning || renderRunning || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || generatingSceneId || dialogueTranslationSceneId || dialogueTranslationBatchProgress || (dialogueTtsBatchProgress && !batchMode)) return { ok: false, failed: 0, message: "Đang có tác vụ voice khác chạy." };
    const usesDialogueTimeline = project.presetId === "ai-drama";
    const dialogueSegments = usesDialogueTimeline ? sceneDialogueSegments(scene, project.characters || []) : [];
    const speaker = !usesDialogueTimeline
      ? undefined
      : project.characters?.find((character) => character.id === sceneSpeakerCharacterId(scene, project.characters || []));
    const voiceId = String(speaker?.voiceId || scene.ttsVoiceId || scene.tts_voice_id || project.voiceId || "");
    const voice = voiceCatalog?.voices.find((item) => item.id === voiceId) || (voiceId ? {
      id: voiceId,
      name: String(speaker?.voiceName || scene.ttsVoiceName || scene.tts_voice_name || project.voiceName || voiceId),
      language: String(speaker?.voiceLanguage || scene.ttsVoiceLanguage || scene.tts_voice_language || project.voiceLanguage || project.language),
    } : undefined);
    if (!usesDialogueTimeline && !voice) {
      setSceneError("Chọn một voice khả dụng cho cảnh này trước khi tạo TTS.");
      return { ok: false, failed: 0, message: "Chọn một voice khả dụng cho cảnh này trước khi tạo TTS." };
    }
    if (usesDialogueTimeline) {
      if (!dialogueSegments.length) {
        setSceneError("Cảnh này chưa có câu thoại. Thêm câu hoặc nạp SRT vào timeline trước.");
        return { ok: false, failed: 0, message: "Cảnh này chưa có câu thoại." };
      }
      if (targetLanguage && dialogueSegments.some((segment) => !segment.translations?.[targetLanguage]?.trim())) {
        const message = `Dịch lời thoại của ${sceneNumberLabel(scene)} sang ${voiceLanguageLabel(targetLanguage)} trước khi tạo voice.`;
        setSceneError(message);
        return { ok: false, failed: 0, message };
      }
      const missingVoice = dialogueSegments.find((segment) => {
        const lineSpeaker = project.characters?.find((character) => character.id === segment.speakerCharacterId);
        return !(lineSpeaker?.voiceId || scene.ttsVoiceId || scene.tts_voice_id || project.voiceId);
      });
      if (missingVoice) {
        const message = "Chọn voice cho từng nhân vật hoặc đặt voice mặc định của project trước khi tạo TTS.";
        setSceneError(message);
        return { ok: false, failed: 0, message };
      }
    } else if (!sceneText(scene, "dialogue_or_voiceover", "voiceText", "voiceover")) {
      setSceneError("Cảnh này chưa có lời thoại/lời đọc để tạo TTS.");
      return { ok: false, failed: 0, message: "Cảnh này chưa có lời thoại/lời đọc để tạo TTS." };
    }
    setTtsRunning(true);
    setTtsChunkId(scene.chunkId);
    setTtsSceneId(scene.id);
    setSceneError("");
    setRunMessage(null);
    try {
      if (usesDialogueTimeline) {
        const saved = await saveDialogueSegments(scene, !batchMode);
        if (!saved) throw new Error("Không thể lưu timeline lời thoại.");
      }
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(usesDialogueTimeline
          ? { generate: true, force, ...(targetLanguage ? { targetLanguage } : {}) }
          : { voiceId: voice?.id, voiceName: voice?.name, voiceLanguage: voice?.language, generate: true, force }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(payload.message || `Không tạo được TTS cho ${sceneNumberLabel(scene)}.`);
      if (batchMode) {
        const updatedScene = payload.scene as ScenePreview;
        setScenes((current) => current.map((item) => item.id === updatedScene.id ? { ...item, ...updatedScene } : item));
      } else {
        await refresh();
        await loadScenes();
      }
      const failedSegments = Number(payload.failed) || 0;
      const message = failedSegments
        ? `TTS ${sceneNumberLabel(scene)}: ${payload.completed || 0}/${payload.total || dialogueSegments.length} câu sẵn sàng, ${failedSegments} câu lỗi.${payload.message ? ` ${payload.message}` : ""}`
        : payload.unchanged
          ? `${sceneNumberLabel(scene)} đã có đủ voice${targetLanguage ? ` ${voiceLanguageLabel(targetLanguage)}` : ""} cho các câu thoại.`
          : usesDialogueTimeline
            ? `Đã tạo ${payload.completed || 0}/${payload.total || dialogueSegments.length} voice${targetLanguage ? ` ${voiceLanguageLabel(targetLanguage)}` : ""} cho ${sceneNumberLabel(scene)}.`
            : `Đã tạo voice cho ${sceneNumberLabel(scene)} bằng ${voice?.name || "OmniVoice"}.`;
      setRunMessage({ tone: failedSegments ? "error" : "success", text: message });
      return { ok: failedSegments === 0, failed: failedSegments, message };
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Không tạo được TTS cho cảnh.";
      setSceneError(message);
      setRunMessage({ tone: "error", text: message });
      if (!batchMode) await refresh().catch(() => undefined);
      return { ok: false, failed: 1, message };
    } finally {
      setTtsChunkId("");
      setTtsSceneId("");
      setTtsRunning(false);
    }
  }

  const dialogueTtsVoiceTargetsForScenes = useCallback((candidateScenes: ScenePreview[], targetLanguage: string) => {
    if (!project || project.presetId !== "ai-drama") return [] as ScenePreview[];
    return candidateScenes.filter((scene) => {
      const segments = getSceneDialogueSegments(scene);
      if (!segments.length || segments.some((segment) => !segment.translations?.[targetLanguage]?.trim())) return false;
      let hasMissingVoice = false;
      let hasMissingAudio = false;
      for (const segment of segments) {
        const speaker = segment.speakerCharacterId ? charactersById.get(segment.speakerCharacterId) : undefined;
        const voiceId = String(speaker?.voiceId || scene.ttsVoiceId || scene.tts_voice_id || project.voiceId || "");
        if (!voiceId) {
          hasMissingVoice = true;
          continue;
        }
        const audio = segment.translatedAudio?.[targetLanguage];
        if (!audio?.localPath || audio.voiceId !== voiceId || audio.language !== targetLanguage) hasMissingAudio = true;
      }
      return !hasMissingVoice && hasMissingAudio;
    });
  }, [project, getSceneDialogueSegments, charactersById]);

  async function generateFilteredDialogueTts(chunkId?: string, episodeNumber?: number) {
    if (!project?.slug || project.presetId !== "ai-drama" || dialogueTtsBatchProgress || ttsRunning || renderRunning || dialogueTranslationSceneId || dialogueTranslationBatchProgress || dialogueSavingSceneId || isRunning || runningScriptChunkId || generatingSceneId || batchMediaBusy || videoQueueRunning) return;
    const candidateScenes = chunkId ? (scenesByChunkId.get(chunkId) || []) : filteredScenes;
    const targets = chunkId ? dialogueTtsVoiceTargetsForScenes(candidateScenes, dialogueTranslationLanguage) : filteredDialogueTtsVoiceTargets;
    if (!targets.length) {
      const needsTranslation = candidateScenes.some((scene) => {
        const segments = getSceneDialogueSegments(scene);
        return segments.length > 0 && segments.some((segment) => !segment.translations?.[dialogueTranslationLanguage]?.trim());
      });
      const missingVoice = candidateScenes.some((scene) => {
        const segments = getSceneDialogueSegments(scene);
        if (!segments.length || segments.some((segment) => !segment.translations?.[dialogueTranslationLanguage]?.trim())) return false;
        return segments.some((segment) => {
          const speaker = segment.speakerCharacterId ? charactersById.get(segment.speakerCharacterId) : undefined;
          return !(speaker?.voiceId || scene.ttsVoiceId || scene.tts_voice_id || project.voiceId);
        });
      });
      const message = needsTranslation
        ? `Dịch thoại sang ${voiceLanguageLabel(dialogueTranslationLanguage)} trước khi tạo voice.`
        : missingVoice
          ? "Gán voice cho nhân vật đang thoại trước khi tạo voice hàng loạt."
          : `Các cảnh${episodeNumber ? ` trong Tập ${String(episodeNumber).padStart(2, "0")}` : " trong phạm vi hiện tại"} đã có voice ${voiceLanguageLabel(dialogueTranslationLanguage)} hoặc chưa có lời thoại.`;
      setRunMessage({ tone: "error", text: message });
      return;
    }

    setDialogueTtsBatchProgress(`0/${targets.length}`);
    setSceneError("");
    setRunMessage(null);
    const completed: string[] = [];
    const failed: string[] = [];
    try {
      for (let index = 0; index < targets.length; index += 1) {
        const scene = targets[index];
        setDialogueTtsBatchProgress(`${index + 1}/${targets.length}${episodeNumber ? ` · Tập ${String(episodeNumber).padStart(2, "0")}` : ""} · ${sceneNumberLabel(scene)}`);
        const result = await generateSceneTts(scene, false, dialogueTranslationLanguage, true);
        if (result.ok) completed.push(sceneNumberLabel(scene));
        else failed.push(`${sceneNumberLabel(scene)}: ${result.message || "không tạo được voice"}`);
      }
      await refresh().catch(() => undefined);
      await loadScenes().catch(() => undefined);
      setRunMessage({
        tone: failed.length ? "error" : "success",
        text: failed.length
          ? `Đã tạo voice ${voiceLanguageLabel(dialogueTranslationLanguage)} cho ${completed.length}/${targets.length} cảnh${episodeNumber ? ` của Tập ${String(episodeNumber).padStart(2, "0")}` : ""}. Lỗi: ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? `; và ${failed.length - 3} lỗi khác` : ""}`
          : `Đã tạo voice ${voiceLanguageLabel(dialogueTranslationLanguage)} cho ${completed.length} cảnh${episodeNumber ? ` của Tập ${String(episodeNumber).padStart(2, "0")}` : ""}.`,
      });
    } catch (cause) {
      setRunMessage({ tone: "error", text: cause instanceof Error ? cause.message : "Không thể tạo voice hàng loạt." });
    } finally {
      setDialogueTtsBatchProgress("");
      setTtsChunkId("");
      setTtsSceneId("");
      setTtsRunning(false);
    }
  }

  async function generateSelectedSceneTts(force = false) {
    if (!selectedScene) return;
    await generateSceneTts(selectedScene, force);
  }

  const projectActivities = activities.filter((activity) => activity.projectSlug === project.slug).slice(0, 4);
  const selectedScene = filteredScenes.find((scene) => scene.id === selectedSceneId) || filteredScenes[0];
  const sceneImagePreviewUrl = sceneImagePreview?.referenceImagePreviewUrl
    || (sceneImagePreview?.media?.kind === "image" ? sceneImagePreview.previewUrl : "");
  const selectedMedia = selectedScene?.media;
  const selectedReferenceImage = sceneReferenceMedia(selectedScene);
  const selectedSceneLocationId = sceneLocationId(selectedScene);
  const selectedSceneLocation = project.locations?.find((location) => location.id === selectedSceneLocationId);
  const selectedReferenceImageUrl = selectedScene?.referenceImagePreviewUrl
    || (selectedScene?.media?.kind === "image" ? selectedScene.previewUrl : "");
  const selectedSceneMediaSettings = mediaSettingsForScene(selectedScene, project);
  const hasSceneMediaOverride = Boolean(selectedScene?.mediaGeneration || selectedScene?.media_generation);
  const availableImageModels = filterAvailableImageModels(mediaCatalog?.imageModels || []);
  const imageModelOptions: ImageGenerationModelOption[] = availableImageModels.some((item) => item.id === selectedSceneMediaSettings.imageModel)
    ? availableImageModels
    : [{ id: selectedSceneMediaSettings.imageModel, label: `${selectedSceneMediaSettings.imageModel} · đang dùng`, qualities: [selectedSceneMediaSettings.imageQuality] }, ...availableImageModels];
  const selectedImageModel = imageModelOptions.find((item) => item.id === selectedSceneMediaSettings.imageModel);
  const sceneMuseImageSelected = isMuseImageModel(selectedSceneMediaSettings.imageModel);
  const sceneFlowImageSelected = isFlowImageModel(selectedSceneMediaSettings.imageModel);
  const imageQualities = selectedImageModel?.qualities.length ? selectedImageModel.qualities : [selectedSceneMediaSettings.imageQuality];
  const selectedImageDetailLevels = imageDetailLevelsForModel(selectedImageModel);
  const allVideoModels = visibleVideoModels(mediaCatalog?.videoModels || []);
  function videoGenerationSettingsForScene(scene: ScenePreview): MediaGenerationSettings {
    const currentSettings = mediaSettingsForScene(scene, project);
    const rawOverride = scene.mediaGeneration || scene.media_generation;
    const sceneOverride = rawOverride && typeof rawOverride === "object" && !Array.isArray(rawOverride)
      ? rawOverride as Partial<MediaGenerationSettings>
      : undefined;
    const fixedSceneDuration = project.presetId === "ai-drama" && sceneOverride?.videoDurationMode === "fixed";
    const selectedVideoModel = allVideoModels.find((item) => item.id === batchMediaSettings.videoModel && (item.provider || "maivideo") === batchMediaSettings.videoProvider);
    const videoQuality = selectedVideoModel?.qualities.length && !selectedVideoModel.qualities.includes(batchMediaSettings.videoQuality)
      ? selectedVideoModel.qualities[0]
      : batchMediaSettings.videoQuality;
    const flowReferenceMode = isFlowStoryOnlyPreset(project.presetId) ? "ingredients" : currentSettings.flowReferenceMode;
    const flowFramesMode = batchMediaSettings.videoProvider === "flow" && flowReferenceMode === "frames";
    return {
      ...currentSettings,
      videoProvider: batchMediaSettings.videoProvider,
      seedanceAccountId: batchMediaSettings.seedanceAccountId || "",
      seedanceChatMode: batchMediaSettings.seedanceChatMode,
      videoModel: batchMediaSettings.videoModel,
      videoQuality,
      videoDurationMode: fixedSceneDuration ? "fixed" : batchMediaSettings.videoDurationMode,
      videoDurationSec: normalizeVideoDuration(
        fixedSceneDuration ? currentSettings.videoDurationSec
        : batchMediaSettings.videoDurationMode === "scene" ? Math.ceil(sceneDurationSeconds(scene, project.sceneDurationSec)) : batchMediaSettings.videoDurationSec,
        selectedVideoModel,
        videoQuality,
      ),
      videoMultiShot: isPixverseVideoSettings(batchMediaSettings) ? true : selectedVideoModel?.supportsMultiShot === false ? false : batchMediaSettings.videoMultiShot,
      videoAudio: isPixverseVideoSettings(batchMediaSettings) ? true : selectedVideoModel?.supportsAudio === false ? false : batchMediaSettings.videoAudio,
      videoOffPeak: isVideoOffPeakRequired(batchMediaSettings.videoModel, selectedVideoModel?.label) ? true : selectedVideoModel?.supportsOffPeak === false ? false : batchMediaSettings.videoOffPeak,
      videoUseCharacterReferences: flowFramesMode
        ? false
        : sceneOverride?.videoUseCharacterReferences !== undefined
          ? currentSettings.videoUseCharacterReferences
          : batchMediaSettings.videoUseCharacterReferences,
      videoUseLocationReferences: sceneOverride?.videoUseLocationReferences !== undefined
        ? currentSettings.videoUseLocationReferences
        : batchMediaSettings.videoUseLocationReferences,
      videoUsePropReferences: flowFramesMode
        ? false
        : sceneOverride?.videoUsePropReferences !== undefined
          ? currentSettings.videoUsePropReferences
          : batchMediaSettings.videoUsePropReferences,
      videoUseSceneImageReference: flowFramesMode
        ? true
        : sceneOverride?.videoUseSceneImageReference !== undefined
          ? currentSettings.videoUseSceneImageReference
          : batchMediaSettings.videoUseSceneImageReference,
      flowReferenceMode,
    };
  }
  const sceneSeedanceHiddenSelected = selectedSceneMediaSettings.videoProvider === "seedance";
  const batchSeedanceHiddenSelected = batchMediaSettings.videoProvider === "seedance";
  const sceneMaxH3HiddenSelected = selectedSceneMediaSettings.videoProvider === "maxh3" || selectedSceneMediaSettings.videoProvider === "seedvis";
  const sceneHiddenProviderLabel = selectedSceneMediaSettings.videoProvider === "seedvis" ? "Seedvis" : "MaxH3";
  const batchMaxH3HiddenSelected = batchMediaSettings.videoProvider === "maxh3" || batchMediaSettings.videoProvider === "seedvis";
  const batchHiddenProviderLabel = batchMediaSettings.videoProvider === "seedvis" ? "Seedvis" : "MaxH3";
  const availableVideoModels = allVideoModels.filter((item) => {
    if (sceneSeedanceHiddenSelected) return true;
    const provider = item.provider || "maivideo";
    const currentProvider = selectedSceneMediaSettings.videoProvider;
    return provider === currentProvider || (currentProvider === "maivideo" || currentProvider === "higgsfield") && (provider === "maivideo" || provider === "higgsfield");
  });
  const videoModelOptions: VideoGenerationModelOption[] = sceneSeedanceHiddenSelected || sceneMaxH3HiddenSelected
    ? availableVideoModels
    : availableVideoModels.some((item) => item.id === selectedSceneMediaSettings.videoModel)
      ? availableVideoModels
      : [{ id: selectedSceneMediaSettings.videoModel, label: isTemporarilyHiddenMaiVideoSeedance25({ id: selectedSceneMediaSettings.videoModel, provider: selectedSceneMediaSettings.videoProvider }) ? "Model tạm ẩn" : `${selectedSceneMediaSettings.videoModel} · đang dùng`, provider: selectedSceneMediaSettings.videoProvider, qualities: [selectedSceneMediaSettings.videoQuality], minDurationSec: 1, maxDurationSec: 15 }, ...availableVideoModels];
  const selectedVideoModel = videoModelOptions.find((item) => item.id === selectedSceneMediaSettings.videoModel);
  const videoQualities = videoQualitiesForModel(selectedVideoModel, selectedSceneMediaSettings.videoQuality);
  const sceneVideoMaxDuration = sceneVideoDurationLimit(selectedVideoModel, selectedSceneMediaSettings.videoQuality);
  const batchImageModelOptions: ImageGenerationModelOption[] = availableImageModels.some((item) => item.id === batchMediaSettings.imageModel)
    ? availableImageModels
    : [{ id: batchMediaSettings.imageModel, label: `${batchMediaSettings.imageModel} · đang dùng`, qualities: [batchMediaSettings.imageQuality] }, ...availableImageModels];
  const selectedBatchImageModel = batchImageModelOptions.find((item) => item.id === batchMediaSettings.imageModel);
  const batchMuseImageSelected = isMuseImageModel(batchMediaSettings.imageModel);
  const batchFlowImageSelected = isFlowImageModel(batchMediaSettings.imageModel);
  const batchImageQualities = selectedBatchImageModel?.qualities.length ? selectedBatchImageModel.qualities : [batchMediaSettings.imageQuality];
  const batchImageDetailLevels = imageDetailLevelsForModel(selectedBatchImageModel);
  const batchAvailableVideoModels = allVideoModels.filter((item) => {
    if (batchSeedanceHiddenSelected) return true;
    const provider = item.provider || "maivideo";
    const currentProvider = batchMediaSettings.videoProvider;
    return provider === currentProvider || (currentProvider === "maivideo" || currentProvider === "higgsfield") && (provider === "maivideo" || provider === "higgsfield");
  });
  const batchVideoModelOptions: VideoGenerationModelOption[] = batchSeedanceHiddenSelected || batchMaxH3HiddenSelected
    ? batchAvailableVideoModels
    : batchAvailableVideoModels.some((item) => item.id === batchMediaSettings.videoModel)
      ? batchAvailableVideoModels
      : [{ id: batchMediaSettings.videoModel, label: isTemporarilyHiddenMaiVideoSeedance25({ id: batchMediaSettings.videoModel, provider: batchMediaSettings.videoProvider }) ? "Model tạm ẩn" : `${batchMediaSettings.videoModel} · đang dùng`, provider: batchMediaSettings.videoProvider, qualities: [batchMediaSettings.videoQuality], minDurationSec: 1, maxDurationSec: 15 }, ...batchAvailableVideoModels];
  const selectedBatchVideoModel = batchVideoModelOptions.find((item) => item.id === batchMediaSettings.videoModel);
  const batchVideoQualities = videoQualitiesForModel(selectedBatchVideoModel, batchMediaSettings.videoQuality);
  const batchVideoMaxDuration = sceneVideoDurationLimit(selectedBatchVideoModel, batchMediaSettings.videoQuality);
  const sceneVideoDurationChoices = videoDurationOptions(selectedVideoModel, selectedSceneMediaSettings.videoQuality)
    .filter(seconds => project.presetId !== "ai-drama" || (seconds >= 5 && seconds <= 15));
  const batchVideoDurationChoices = videoDurationOptions(selectedBatchVideoModel, batchMediaSettings.videoQuality);
  const sceneSeedanceSelected = selectedSceneMediaSettings.videoProvider === "seedance" && !sceneSeedanceHiddenSelected;
  const batchSeedanceSelected = batchMediaSettings.videoProvider === "seedance" && !batchSeedanceHiddenSelected;
  const sceneMuseSelected = selectedSceneMediaSettings.videoProvider === "muse";
  const batchMuseSelected = batchMediaSettings.videoProvider === "muse";
  const sceneFlowSelected = selectedSceneMediaSettings.videoProvider === "flow";
  const batchFlowSelected = batchMediaSettings.videoProvider === "flow";
  const sceneFlowFramesSelected = sceneFlowSelected && selectedSceneMediaSettings.flowReferenceMode === "frames";
  const batchFlowFramesSelected = batchFlowSelected && batchMediaSettings.flowReferenceMode === "frames";
  const sceneProviderAccountSelected = sceneSeedanceSelected || sceneMuseSelected || sceneFlowSelected;
  const batchProviderAccountSelected = batchSeedanceSelected || batchMuseSelected || batchFlowSelected;
  // Gateway-backed Flow/Muse always use the default API key paired with the
  // signed-in MaiVideo session; only direct Seedance can select a separate key.
  const sceneMediaAccountSelected = sceneSeedanceSelected;
  const batchMediaAccountSelected = batchSeedanceSelected;
  const sceneVideoOffPeakRequired = selectedSceneMediaSettings.videoProvider === "maivideo" && isVideoOffPeakRequired(selectedVideoModel?.id, selectedVideoModel?.label);
  const batchVideoOffPeakRequired = batchMediaSettings.videoProvider === "maivideo" && isVideoOffPeakRequired(selectedBatchVideoModel?.id, selectedBatchVideoModel?.label);
  const scenePixverseSelected = isPixverseVideoSettings(selectedSceneMediaSettings);
  const batchPixverseSelected = isPixverseVideoSettings(batchMediaSettings);
  const batchVideoModelAvailability = videoModelAvailabilityForQuality(selectedBatchVideoModel, batchMediaSettings.videoQuality);
  const batchVideoModelAvailabilityWarning = videoModelAvailabilityWarning(selectedBatchVideoModel, batchMediaSettings.videoQuality);
  const sceneVideoModelAvailability = videoModelAvailabilityForQuality(selectedVideoModel, selectedSceneMediaSettings.videoQuality);
  const sceneVideoModelAvailabilityWarning = videoModelAvailabilityWarning(selectedVideoModel, selectedSceneMediaSettings.videoQuality);
  const filteredImageTargets = useMemo(
    () => (batchRegenerateImages ? filteredScenes : filteredScenes.filter((scene) => sceneNeedsImage(scene, project))).filter((scene) => !sceneHasActiveMediaJob(scene)),
    [batchRegenerateImages, filteredScenes, project],
  );
  // Scenes that have no image yet, or whose image is still a 2×2 storyboard: convert to ONE full-frame image.
  const filteredSingleFrameImageTargets = useMemo(
    () => filteredScenes
      .filter((scene) => sceneNeedsImage(scene, project) || scene.media?.sceneImageLayout !== "single")
      .filter((scene) => !sceneHasActiveMediaJob(scene)),
    [filteredScenes, project],
  );
  const filteredVideoTargets = useMemo(
    () => (batchRegenerateVideos ? filteredScenes : filteredScenes.filter(sceneNeedsAiVideo)).filter((scene) => !sceneHasActiveMediaJob(scene)),
    [batchRegenerateVideos, filteredScenes],
  );
  const filteredVideoRegenerationTargets = useMemo(
    () => filteredScenes.filter(sceneHasExistingAiVideo).filter((scene) => !sceneHasActiveMediaJob(scene)),
    [filteredScenes],
  );
  const filteredActiveImageJobs = useMemo(
    () => filteredScenes.filter((scene) => scene.mediaJob?.kind === "image" && (scene.mediaJob.status === "queued" || scene.mediaJob.status === "running")),
    [filteredScenes],
  );
  const filteredActiveVideoJobs = useMemo(
    () => filteredScenes.filter((scene) => scene.mediaJob?.kind === "video" && (scene.mediaJob.status === "queued" || scene.mediaJob.status === "running")),
    [filteredScenes],
  );
  const activeSceneMediaJobCount = useMemo(() => scenes.filter(sceneHasActiveMediaJob).length, [scenes]);
  const batchOverLimitCount = useMemo(
    () => (batchMediaSettings.videoDurationMode === "scene"
      ? filteredScenes.filter((scene) => Math.ceil(sceneDurationSeconds(scene, project.sceneDurationSec)) > batchVideoMaxDuration).length
      : 0),
    [batchMediaSettings.videoDurationMode, batchVideoMaxDuration, filteredScenes, project.sceneDurationSec],
  );
  const selectedSceneDuration = selectedScene ? sceneDurationSeconds(selectedScene, project.sceneDurationSec) : 0;
  const selectedSceneMediaJobActive = Boolean(selectedScene && sceneHasActiveMediaJob(selectedScene));
  const scriptClipDuration = normalizeVideoDuration(Math.ceil(selectedSceneDuration), selectedVideoModel, selectedSceneMediaSettings.videoQuality);
  const selectedSceneRequestedVideoDuration = selectedSceneMediaSettings.videoDurationMode === "scene"
    ? scriptClipDuration
    : normalizeVideoDuration(selectedSceneMediaSettings.videoDurationSec, selectedVideoModel, selectedSceneMediaSettings.videoQuality);
  const selectedVoice = selectedScene ? sceneText(selectedScene, "dialogue_or_voiceover", "voiceText", "voiceover") : "";
  const selectedPrompt = selectedScene ? sceneText(selectedScene, "video_prompt", "videoPrompt", "image_prompt", "imagePrompt") : "";
  const selectedReviewStatus = selectedScene ? sceneReviewStatus(selectedScene) : "unreviewed";
  const selectedAiReview = selectedScene ? sceneAiReview(selectedScene) : {
    status: "pending" as SceneAiReviewStatus,
    score: 0,
    summary: "AI chưa đánh giá cảnh này.",
    issues: [],
    checks: {},
  };
  const selectedFilteredIndex = selectedScene ? filteredScenes.findIndex((scene) => scene.id === selectedScene.id) : -1;
  const selectedCharacterIds = selectedScene ? sceneCharacterIds(selectedScene) : [];
  const characterProfilesMissingImage = useMemo(
    () => characterProfiles.filter((character) => !character.referenceImagePath),
    [characterProfiles],
  );
  const characterProfileImageBusy = characterProfiles.some((character) => profileImageBusyIds.has(`characters:${character.id}`));
  const locationNamesInScript = useMemo(() => [...new Set(scenes.map(sceneLocationName).filter(Boolean))], [scenes]);
  const registeredLocationNames = useMemo(
    () => new Set(locationProfiles.flatMap((location) => [location.name, ...(location.aliases || [])]).map(normalizeEntityName)),
    [locationProfiles],
  );
  const missingScriptLocationCount = useMemo(
    () => locationNamesInScript.filter((name) => !registeredLocationNames.has(normalizeEntityName(name))).length,
    [locationNamesInScript, registeredLocationNames],
  );
  const scriptCharacterNames = useMemo(() => [...new Set(scenes.flatMap(sceneScriptCharacterNames))], [scenes]);
  const registeredCharacterNames = useMemo(
    () => new Set(characterProfiles.map((character) => normalizeEntityName(character.name))),
    [characterProfiles],
  );
  const missingScriptCharacterCount = useMemo(
    () => scriptCharacterNames.filter((name) => !registeredCharacterNames.has(normalizeEntityName(name))).length,
    [scriptCharacterNames, registeredCharacterNames],
  );
  const filteredScenesNeedingDialogueTimeline = useMemo(
    () => (project.presetId === "ai-drama" ? filteredScenes.filter(sceneNeedsDialogueExtraction) : []),
    [filteredScenes, project.presetId],
  );
  const dialogueScenesWithoutTimeline = filteredScenesNeedingDialogueTimeline;
  const dialogueScenesNeedingTranslation = useMemo(
    () => (project.presetId === "ai-drama"
      ? filteredScenes.filter((scene) => {
          const segments = getSceneDialogueSegments(scene);
          return segments.length > 0 && segments.some((segment) => !segment.translations?.[dialogueTranslationLanguage]?.trim());
        })
      : []),
    [dialogueTranslationLanguage, filteredScenes, getSceneDialogueSegments, project.presetId],
  );
  const filteredDialogueScenesNeedingTranslation = dialogueScenesNeedingTranslation;
  const filteredDialogueScenesMissingVoice = useMemo(
    () => (project.presetId === "ai-drama"
      ? filteredScenes.filter((scene) => {
          const segments = getSceneDialogueSegments(scene);
          if (!segments.length || segments.some((segment) => !segment.translations?.[dialogueTranslationLanguage]?.trim())) return false;
          return segments.some((segment) => {
            const speaker = segment.speakerCharacterId ? charactersById.get(segment.speakerCharacterId) : undefined;
            return !(speaker?.voiceId || scene.ttsVoiceId || scene.tts_voice_id || project.voiceId);
          });
        })
      : []),
    [charactersById, dialogueTranslationLanguage, filteredScenes, getSceneDialogueSegments, project.presetId, project.voiceId],
  );
  const filteredDialogueTtsVoiceTargets = useMemo(
    () => dialogueTtsVoiceTargetsForScenes(filteredScenes, dialogueTranslationLanguage),
    [dialogueTranslationLanguage, dialogueTtsVoiceTargetsForScenes, filteredScenes],
  );
  const filteredTotalDialogueCount = useMemo(
    () => (project.presetId === "ai-drama"
      ? filteredScenes.reduce((sum, scene) => sum + getSceneDialogueSegments(scene).length, 0)
      : 0),
    [filteredScenes, getSceneDialogueSegments, project.presetId],
  );
  const filteredWithCharactersCount = useMemo(
    () => filteredScenes.filter((scene) => sceneCharacterIds(scene).length > 0).length,
    [filteredScenes],
  );
  const filteredWithLocationCount = useMemo(
    () => filteredScenes.filter((scene) => Boolean(sceneLocationId(scene))).length,
    [filteredScenes],
  );
  const selectedSceneDialogueSegments = selectedScene && project.presetId === "ai-drama" ? getSceneDialogueSegments(selectedScene) : [];
  const selectedSceneDialogueReadyCount = selectedSceneDialogueSegments.filter((segment) => Boolean(segment.audio?.localPath)).length;
  const selectedSceneDialogueMissingVoice = selectedSceneDialogueSegments.some((segment) => {
    const speaker = segment.speakerCharacterId ? charactersById.get(segment.speakerCharacterId) : undefined;
    return !(speaker?.voiceId || selectedScene?.ttsVoiceId || selectedScene?.tts_voice_id || project.voiceId);
  });
  const selectedSceneSpeakerId = sceneSpeakerCharacterId(selectedScene, characterProfiles);
  const selectedSceneSpeaker = selectedSceneSpeakerId ? charactersById.get(selectedSceneSpeakerId) : undefined;
  const selectedSceneAudio = sceneAudioRecord(selectedScene);
  const selectedSceneVoiceId = String((project.presetId === "ai-drama" ? selectedSceneSpeaker?.voiceId : "") || selectedScene?.ttsVoiceId || selectedScene?.tts_voice_id || project.voiceId || "");
  const allProjectVoices = voiceCatalog?.voices || [];
  const selectedSceneVoice: OmniVoiceOption | undefined = voiceCatalog?.voices.find((voice) => voice.id === selectedSceneVoiceId) || (selectedSceneVoiceId ? {
    id: selectedSceneVoiceId,
    name: String((project.presetId === "ai-drama" ? selectedSceneSpeaker?.voiceName : "") || selectedScene?.ttsVoiceName || selectedScene?.tts_voice_name || project.voiceName || selectedSceneVoiceId),
    language: String((project.presetId === "ai-drama" ? selectedSceneSpeaker?.voiceLanguage : "") || selectedScene?.ttsVoiceLanguage || selectedScene?.tts_voice_language || project.voiceLanguage || project.language),
  } : undefined);
  const visibleSceneVoices = selectedSceneVoice && !allProjectVoices.some((voice) => voice.id === selectedSceneVoice.id)
    ? [selectedSceneVoice, ...allProjectVoices]
    : allProjectVoices;
  const selectedSceneAudioUrl = selectedSceneAudio.localPath && selectedScene
    ? `/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(selectedScene.id)}/tts`
    : "";
  const hasTemplateDramaProfileNames = [...characterProfiles, ...locationProfiles]
    .some((profile) => isTemplateEntityName(profile.name));
  const locationProfilesMissingImage = locationProfiles.filter((location) => !location.referenceImagePath);
  const locationProfileImageBusy = locationProfiles.some((location) => profileImageBusyIds.has(`locations:${location.id}`));
  const propProfilesMissingImage = propProfiles.filter((prop) => !prop.referenceImagePath);
  const propProfileImageBusy = propProfiles.some((prop) => profileImageBusyIds.has(`props:${prop.id}`));
  useEffect(() => {
    if (!project?.slug || project.presetId !== "ai-drama" || !scenes.length) return;
    if (dramaSceneAssignmentAttempted.current === project.slug) return;
    dramaSceneAssignmentAttempted.current = project.slug;
    void autoAssignGeneratedSceneReferences({ scenes })
      .then(async (result) => {
        if (result?.changedReferenceScenes) await loadScenes();
      })
      .catch(() => undefined);
  }, [project?.slug, project?.presetId, scenes.length, loadScenes]);
  useEffect(() => {
    if (!project?.slug || project.presetId !== "ai-drama" || !project.chunks.some((chunk) => chunk.outputPath)) return;
    const outputSignature = project.chunks
      .filter((chunk) => chunk.outputPath)
      .map((chunk) => `${chunk.id}:${chunk.updatedAt}:${chunk.outputPath}`)
      .join("|");
    const attemptKey = `${project.slug}:${outputSignature}`;
    if (dramaReferenceSyncAttempted.current === attemptKey) return;
    if (!hasTemplateDramaProfileNames && locationProfiles.length > 0 && missingScriptCharacterCount === 0 && missingScriptLocationCount === 0 && characterProfiles.every((character) => character.imagePrompt)) return;
    dramaReferenceSyncAttempted.current = attemptKey;
    void fetch(`/api/projects/${encodeURIComponent(project.slug)}/characters/sync`, { method: "POST" })
      .then(async (response) => {
        if (!response.ok) return;
        await refresh();
        await loadScenes();
      })
      .catch(() => undefined);
  }, [project?.slug, project?.presetId, project?.chunks, locationProfiles.length, missingScriptCharacterCount, missingScriptLocationCount, hasTemplateDramaProfileNames, characterProfiles, refresh, loadScenes]);
  const characterMediaImages = scenes.filter((scene) => scene.media?.kind === "image" && scene.media.status === "ready" && scene.previewUrl);
  const flowFrameImageScenes = scenes.filter((scene) => {
    const image = sceneReferenceMedia(scene);
    return image?.kind === "image" && image.status === "ready" && !image.stale && Boolean(image.localPath);
  });
  const selectedCharacterMediaScene = characterMediaImages.find((scene) => scene.id === selectedCharacterMediaSceneId);
  const selectedMaiVideoImage = maiVideoLibraryImages.find((image) => image.id === selectedMaiVideoImageId);
  const selectedLocationMaiVideoImage = maiVideoLibraryImages.find((image) => image.id === selectedLocationMaiVideoImageId);
  const videoQueue = project.videoQueue;
  const videoQueueSummary = videoQueue?.jobs.reduce((summary, job) => {
    summary[job.status] = (summary[job.status] || 0) + 1;
    return summary;
  }, { queued: 0, running: 0, completed: 0, failed: 0, paused: 0, cancelled: 0 } as Record<"queued" | "running" | "completed" | "failed" | "paused" | "cancelled", number>) || { queued: 0, running: 0, completed: 0, failed: 0, paused: 0, cancelled: 0 };
  const failedVideoJobs = videoQueue?.jobs.filter((job) => job.status === "failed") || [];
  const videoQueueCanRun = videoQueueSummary.queued > 0 || (videoQueue?.status === "running" && !videoQueueRunning);

  useEffect(() => {
    const resumeInterruptedQueue = () => {
      if (!project?.slug || videoQueue?.status !== "running" || !videoQueueSummary.queued || videoQueueRunning
        || scriptBlocksIndependentTasks || ttsRunning || batchMediaBusy || generatingSceneId) return;
      const lastAttempt = autoResumeVideoQueueAtRef.current[project.slug] || 0;
      if (Date.now() - lastAttempt < 15_000) return;
      autoResumeVideoQueueAtRef.current[project.slug] = Date.now();
      void runVideoQueue();
    };
    resumeInterruptedQueue();
    const timer = window.setInterval(resumeInterruptedQueue, 15_000);
    return () => window.clearInterval(timer);
  }, [project?.slug, videoQueue?.status, videoQueueSummary.queued, videoQueueRunning, scriptBlocksIndependentTasks, ttsRunning, batchMediaBusy, generatingSceneId]);

  const continuityQa = project.continuityQa;
  const mediaGeneration = resolveMediaGenerationSettings(project.mediaGeneration, { remake: isRemakeProject(project) });
  const projectMuseImageSelected = isMuseImageModel(mediaGeneration.imageModel);
  const projectFlowImageSelected = isFlowImageModel(mediaGeneration.imageModel);
  const projectImageDetailLevels = imageDetailLevelsForModel(mediaCatalog?.imageModels.find((item) => item.id === mediaGeneration.imageModel));
  const hasEpisodeScripts = project.chunks.some((chunk) => Boolean(chunk.outputPath));
  const scriptedEpisodeCount = project.chunks.filter((chunk) => Boolean(chunk.outputPath)).length;
  const allEpisodeScriptsReady = project.chunks.length > 0 && scriptedEpisodeCount === project.chunks.length;
  const selectedPublishingPackage: VideoPublishingSet | undefined = publishingScope === "series"
    ? project.publishingPackage?.series
    : project.publishingPackage?.episodes?.[publishingScope];
  const publishingTargetReady = publishingScope === "series"
    ? hasEpisodeScripts
    : Boolean(project.chunks.find((chunk) => chunk.id === publishingScope)?.outputPath);
  const currentPublishingBusy = Boolean(publishingBusyScopes[publishingScope]);
  const currentGeneratingAllThumbnails = Boolean(generatingAllThumbnailScopes[publishingScope]);
  const currentScopeHasGeneratingThumbnails = Object.keys(generatingThumbnailKeys).some((key) => key.startsWith(`${publishingScope}:`))
    || ((publishingScope === "series" ? project?.publishingPackage?.series : project?.publishingPackage?.episodes?.[publishingScope])?.thumbnails || [])
      .some((thumb) => Object.values(thumb.pendingJobs || {}).some((job) => job?.status === "running"));
  const publishingError = publishingErrorsByScope[publishingScope] || "";
  const publishingNotice = publishingNoticesByScope[publishingScope] || "";
  const otherBusyPublishingScopes = Object.keys(publishingBusyScopes).filter((scope) => scope !== publishingScope);

  const publishingScopeScenes = useMemo(
    () => publishingScope === "series" ? scenes : scenes.filter((scene) => scene.chunkId === publishingScope),
    [publishingScope, scenes],
  );
  const publishingEpisodeChunk = useMemo(
    () => publishingScope === "series" ? undefined : project.chunks.find((chunk) => chunk.id === publishingScope),
    [project.chunks, publishingScope],
  );
  const publishingEpisodeReadiness = useMemo((): AiDramaEpisodeReadiness | undefined => {
    const targetChunks = publishingScope === "series"
      ? project.chunks
      : (publishingEpisodeChunk ? [publishingEpisodeChunk] : []);
    if (!targetChunks.length) return undefined;

    let expectedCount = 0;
    let sceneCount = 0;
    let readyVideoCount = 0;
    let activeJobCount = 0;
    let allReady = true;
    const issues: string[] = [];

    for (const chunk of targetChunks) {
      const chunkScenes = scenes.filter((scene) => scene.chunkId === chunk.id);
      sceneCount += chunkScenes.length;
      if (project.presetId === "ai-drama") {
        const readiness = evaluateAiDramaEpisodeReadiness(project, chunk, chunkScenes);
        expectedCount += readiness.expectedCount;
        readyVideoCount += readiness.readyVideoCount;
        activeJobCount += readiness.activeJobCount;
        if (!readiness.ready) allReady = false;
        if (issues.length < 6) issues.push(...readiness.issues.slice(0, 6 - issues.length));
      } else {
        const chunkExpected = Math.max(0, chunk.sceneEnd - chunk.sceneStart + 1) || chunkScenes.length;
        expectedCount += chunkExpected;
        let chunkReady = 0;
        for (const scene of chunkScenes) {
          const media = scene.media as SceneMediaPreview | undefined;
          if (media?.kind === "video" && media?.status === "ready" && scene.mediaFileReady !== false) {
            chunkReady += 1;
            readyVideoCount += 1;
          } else if (issues.length < 6) {
            issues.push(`${scene.id}: chưa có video hoàn thành.`);
          }
        }
        if (!chunk.outputPath || chunkExpected <= 0 || chunkScenes.length !== chunkExpected || chunkReady !== chunkExpected) {
          allReady = false;
        }
      }
    }

    return {
      ready: allReady && expectedCount > 0 && sceneCount === expectedCount && readyVideoCount === expectedCount,
      expectedCount,
      sceneCount,
      readyVideoCount,
      activeJobCount,
      issues,
    };
  }, [project, publishingEpisodeChunk, publishingScope, scenes]);
  const episodeReadyForShortRender = !scenesLoading && Boolean(publishingEpisodeReadiness?.ready);
  const currentGeneratingAllShortOutros = Boolean(generatingAllShortOutrosScopes[publishingScope]);
  const currentRenderingAllShorts = Boolean(renderingAllShortVideosScopes[publishingScope]);

  const thumbnailEligibleCharacters = useMemo(() => {
    const eligible = characterProfiles.filter((character) => Boolean(character.referenceImagePath));
    const scores: Record<string, number> = {};
    for (const scene of publishingScopeScenes) {
      for (const id of sceneCharacterIds(scene)) {
        scores[id] = (scores[id] || 0) + 2;
      }
      for (const segment of sceneDialogueSegments(scene, characterProfiles)) {
        if (segment.speakerCharacterId) {
          scores[segment.speakerCharacterId] = (scores[segment.speakerCharacterId] || 0) + 1;
        }
      }
    }
    const headline = ` ${normalizeEntityName(`${project.title || ""} ${project.dramaPlan?.logline || ""}`)} `;
    for (const character of eligible) {
      const normalized = normalizeEntityName(character.name);
      if (normalized && headline.includes(` ${normalized} `)) {
        scores[character.id] = (scores[character.id] || 0) + 3;
      }
    }
    const orderIndex = new Map(eligible.map((character, index) => [character.id, index]));
    return [...eligible].sort((left, right) => {
      const diff = (scores[right.id] || 0) - (scores[left.id] || 0);
      if (diff !== 0) return diff;
      return (orderIndex.get(left.id) ?? 0) - (orderIndex.get(right.id) ?? 0);
    });
  }, [characterProfiles, project.dramaPlan?.logline, project.title, publishingScopeScenes]);

  function defaultThumbnailCharacterIds(thumbnail: VideoPublishingSet["thumbnails"][number]) {
    if (!batchMediaSettings.imageUseCharacterReferences) return [];
    const text = ` ${normalizeEntityName([thumbnail.concept, thumbnail.prompt, thumbnail.layoutNote].filter(Boolean).join(" "))} `;
    const matched: Array<{ id: string; position: number }> = [];
    for (const character of thumbnailEligibleCharacters) {
      const normalizedName = normalizeEntityName(character.name);
      if (!normalizedName) continue;
      const position = text.indexOf(` ${normalizedName} `);
      if (position >= 0) matched.push({ id: character.id, position });
    }
    matched.sort((a, b) => a.position - b.position);
    const ids = matched.map((item) => item.id);
    const minBackfillThreshold = Math.min(2, thumbnailEligibleCharacters.length);
    const targetImportant = Math.min(3, thumbnailEligibleCharacters.length);
    if (ids.length < minBackfillThreshold && ids.length < targetImportant) {
      for (const character of thumbnailEligibleCharacters) {
        if (ids.length >= targetImportant) break;
        if (!ids.includes(character.id)) ids.push(character.id);
      }
    }
    return ids.slice(0, 6);
  }

  function focusConfiguredImageModelSettings() {
    if (project?.presetId === "ai-drama") setDramaTab("scenes");
    window.setTimeout(() => {
      const target = document.getElementById("project-image-model-settings");
      if (!target) return;
      if (target instanceof HTMLDetailsElement) target.open = true;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.querySelector<HTMLSelectElement>("select")?.focus({ preventScroll: true });
    }, 60);
  }

  function selectedThumbnailCharacterIds(thumbKey: string, thumbnail: VideoPublishingSet["thumbnails"][number]) {
    const eligibleSet = new Set(thumbnailEligibleCharacters.map((character) => character.id));
    if (Object.prototype.hasOwnProperty.call(thumbnailCharacterOverrides, thumbKey)) {
      return thumbnailCharacterOverrides[thumbKey].filter((id) => eligibleSet.has(id));
    }
    const activeImage = resolveThumbnailAssetForRatio(thumbnail, thumbnailAspectRatio, project?.aspectRatio);
    const referenceIds = activeImage?.referenceCharacterIds ?? thumbnail.image?.referenceCharacterIds;
    if (referenceIds?.length) {
      const saved = referenceIds.filter((id) => eligibleSet.has(id));
      if (saved.length) return saved;
    }
    return defaultThumbnailCharacterIds(thumbnail);
  }

  function toggleThumbnailReferenceCharacter(thumbKey: string, thumbnail: VideoPublishingSet["thumbnails"][number], characterId: string) {
    const current = selectedThumbnailCharacterIds(thumbKey, thumbnail);
    const next = current.includes(characterId)
      ? current.filter((id) => id !== characterId)
      : [...current, characterId];
    setThumbnailCharacterOverrides((prev) => ({ ...prev, [thumbKey]: next }));
  }

  function moveSelectedScene(direction: -1 | 1) {
    const nextScene = filteredScenes[selectedFilteredIndex + direction];
    if (nextScene) setSelectedSceneId(nextScene.id);
  }

  function usesAiDramaWorkflow() {
    return project.presetId === "ai-drama";
  }

  function openProjectSection(sectionId: string) {
    window.setTimeout(() => {
      const target = document.getElementById(sectionId);
      if (target instanceof HTMLDetailsElement) target.open = true;
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  }

  function renderDramaSceneReferencePicker(scene: ScenePreview, mediaLabel: "ảnh" | "video") {
    const referenceKind: SceneReferenceKind = mediaLabel === "ảnh" ? "image" : "video";
    const selectedIds = sceneReferenceCharacterIds(scene, referenceKind);
    const selectedLocationId = sceneReferenceLocationId(scene, referenceKind);
    const selectedLocationIds = sceneReferenceLocationIds(scene, referenceKind);
    const selectedPropIds = sceneReferencePropIds(scene, referenceKind);
    const sceneMediaSettings = mediaSettingsForScene(scene, project);
    const flowFramesMode = mediaLabel === "video" && sceneMediaSettings.videoProvider === "flow" && sceneMediaSettings.flowReferenceMode === "frames";
    const sceneImage = sceneReferenceMedia(scene);
    const flowFrameEndScene = scene.flowFrameEndSceneId ? scenesById.get(scene.flowFrameEndSceneId) : undefined;
    const flowFrameEndImage = flowFrameEndScene ? sceneReferenceMedia(flowFrameEndScene) : undefined;
    const sceneImageSelected = mediaLabel === "video" && sceneMediaSettings.videoUseSceneImageReference;
    const expectedImageCharacterIds = sceneMediaSettings.imageUseCharacterReferences ? effectiveSceneReferenceCharacterIds(scene, "image", characterProfiles) : [];
    const expectedImagePropIds = sceneMediaSettings.imageUsePropReferences ? effectiveSceneReferencePropIds(scene, "image", propProfiles) : [];
    const savedImageCharacterIds = sceneImage?.referenceCharacterIds || [];
    const savedImagePropIds = sceneImage?.referencePropIds || [];
    const sceneImageIsCurrent = sceneImage?.status === "ready"
      && !sceneImage.stale
      && (sceneImage.provider === "upload" || sceneImage.provider === "prev-video-last-frame" || (
        (String(sceneImage.provider || "").startsWith("maivideo-image") || String(sceneImage.provider || "").startsWith("muse-image") || String(sceneImage.provider || "").startsWith("flow-image"))
        && (!sceneImage.model || sceneImage.model === sceneMediaSettings.imageModel)
        && [...savedImageCharacterIds].sort().join("|") === [...expectedImageCharacterIds].sort().join("|")
        && [...savedImagePropIds].sort().join("|") === [...expectedImagePropIds].sort().join("|")
        && String(sceneImage.referenceLocationId || "") === sceneReferenceLocationId(scene, "image")
      ));
    const activeCharacterIds = mediaLabel === "ảnh"
      ? (sceneMediaSettings.imageUseCharacterReferences ? selectedIds : [])
      : (sceneMediaSettings.videoUseCharacterReferences ? selectedIds : []);
    const activePropIds = mediaLabel === "ảnh"
      ? (sceneMediaSettings.imageUsePropReferences ? selectedPropIds : [])
      : (sceneMediaSettings.videoUsePropReferences ? selectedPropIds : []);
    const matchedLocationNames = (mediaLabel === "video" ? selectedLocationIds : [selectedLocationId].filter(Boolean))
      .map((id) => locationsById.get(id)?.name)
      .filter((name): name is string => Boolean(name));
    const locationSummaries = !matchedLocationNames.length
      ? []
      : mediaLabel === "video" && !sceneMediaSettings.videoUseLocationReferences
        ? []
        : mediaLabel === "video" && sceneImageSelected
          ? matchedLocationNames.map((name) => `${name} · chỉ mô tả chữ`)
          : matchedLocationNames;
    const selectedNames = flowFramesMode ? [
      sceneImage?.status === "ready" && !sceneImage.stale ? "Khung đầu · sẵn sàng" : "Khung đầu · cần ảnh mới",
      flowFrameEndScene && flowFrameEndImage?.status === "ready" && !flowFrameEndImage.stale
        ? `Khung cuối · ${sceneNumberLabel(flowFrameEndScene)}`
        : "Khung cuối · chưa chọn ảnh sẵn sàng",
    ] : [
      ...(sceneImageSelected
        ? [sceneImageIsCurrent ? "Ảnh cảnh chính" : sceneImage?.status === "ready" ? "Ảnh cảnh chính · ảnh cũ" : "Ảnh cảnh chính · chưa có ảnh"]
        : mediaLabel === "video" && sceneImage?.status === "ready" ? ["Ảnh cảnh · không gửi video"] : []),
      ...activeCharacterIds.map((id) => charactersById.get(id)?.name).filter(Boolean),
      ...locationSummaries,
      ...activePropIds.map((id) => propsById.get(id)?.name).filter(Boolean),
    ].filter(Boolean);
    return <LazyDetails
      className="ai-drama-row-reference-picker"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      summary={
        <summary aria-label={`Chọn ảnh tham chiếu cho tạo ${mediaLabel} ${sceneNumberLabel(scene)}`}>
          <span>Ảnh tham chiếu · {mediaLabel}</span>
          <strong title={selectedNames.join(", ")}>{selectedNames.join(", ") || "Chọn tên nhân vật / bối cảnh"}</strong>
        </summary>
      }
    >
      {() => <div className="ai-drama-row-reference-options">
        {flowFramesMode ? <fieldset className="ai-drama-scene-reference-option">
          <legend>Hai ảnh Frames gửi cho Flow</legend>
          <small>{sceneImage?.status === "ready" && !sceneImage.stale ? `Khung đầu: ${sceneNumberLabel(scene)}` : `Khung đầu: ${sceneNumberLabel(scene)} chưa có ảnh sẵn sàng`}</small>
          <small>{flowFrameEndScene && flowFrameEndImage?.status === "ready" && !flowFrameEndImage.stale ? `Khung cuối: ${sceneNumberLabel(flowFrameEndScene)}` : "Chưa chọn ảnh cảnh sẵn sàng làm khung cuối"}</small>
          <small>Flow gửi đúng hai ảnh theo thứ tự này. Hồ sơ nhân vật và bối cảnh chỉ được gửi ở Ingredients/References.</small>
        </fieldset> : <>
        {mediaLabel === "video" && <fieldset className="ai-drama-scene-reference-option">
          <legend>Ảnh chính cho video</legend>
          <label>
            <input type="checkbox" aria-label={`Dùng ảnh cảnh làm tham chiếu video ${sceneNumberLabel(scene)}`} checked={sceneMediaSettings.videoUseSceneImageReference} disabled={flowFramesMode || sceneMediaSettingsSaving || Boolean(generatingSceneId) || sceneHasActiveMediaJob(scene) || batchMediaBusy || videoQueueRunning} onChange={(event) => updateDramaSceneImageReference(scene, event.target.checked)} />
            <span>{flowFramesMode ? "Ảnh cảnh làm khung đầu Flow · bắt buộc" : "Dùng ảnh cảnh làm tham chiếu video"}</span>
            <small>{sceneMediaSettings.videoUseSceneImageReference
              ? sceneImageIsCurrent
                ? "Ảnh AI sẵn sàng · sẽ gửi kèm video"
                : sceneImage?.status === "ready"
                  ? sceneImage.stale ? "Ảnh đã cũ · video vẫn dùng ảnh này" : "Ảnh khác hồ sơ hiện tại · video vẫn dùng ảnh này"
                  : "Chưa có ảnh cảnh · tạo ảnh để bật tham chiếu video"
              : sceneImage?.status === "ready" ? "Ảnh vẫn được lưu · hiện không gửi video" : "Chưa gửi ảnh cảnh cho video"}</small>
          </label>
          <small className="ai-drama-row-reference-note">Mặc định tắt để video dùng ảnh nhân vật + bối cảnh ổn định hơn. Khi bật ảnh cảnh, hệ thống vẫn giữ ảnh nhân vật nếu đang bật (bỏ ảnh cảnh trước &amp; ảnh bối cảnh); ảnh đã lưu vẫn giữ nguyên.</small>
          <label>
            <input type="checkbox" aria-label={`Gửi kèm ảnh nhân vật cho video ${sceneNumberLabel(scene)}`} checked={sceneMediaSettings.videoUseCharacterReferences} disabled={flowFramesMode || sceneMediaSettingsSaving || Boolean(generatingSceneId) || sceneHasActiveMediaJob(scene) || batchMediaBusy || videoQueueRunning} onChange={(event) => updateDramaSceneCharacterReferences(scene, event.target.checked)} />
            <span>Gửi kèm ảnh nhân vật cho video cảnh này</span>
            <small>{sceneMediaSettings.videoUseCharacterReferences
              ? sceneMediaSettings.videoUseSceneImageReference
                ? "Đang gửi ảnh nhân vật đã chọn kèm ảnh cảnh cho video"
                : "Đang gửi ảnh hồ sơ nhân vật đã chọn cho video"
              : "Hiện không gửi ảnh nhân vật cho video cảnh này"}</small>
          </label>
        </fieldset>}
        <fieldset>
          <legend>Nhân vật</legend>
          {characterProfiles.map((character) => <label key={character.id}>
            <input type="checkbox" checked={selectedIds.includes(character.id)} disabled={sceneCharacterSaving} onChange={(event) => void saveDramaSceneReferences(scene, event.target.checked ? [...selectedIds, character.id] : selectedIds.filter((id) => id !== character.id), mediaLabel === "video" ? selectedLocationIds : [selectedLocationId].filter(Boolean), referenceKind)} />
            <span>{character.name}</span><small>{character.referenceImagePath ? (mediaLabel === "video" && !sceneMediaSettings.videoUseCharacterReferences ? "Chỉ mô tả chữ" : "Có ảnh") : "Chưa có ảnh"}</small>
          </label>)}
          {!characterProfiles.length && <small>Chưa có hồ sơ nhân vật.</small>}
        </fieldset>
        {mediaLabel === "video" ? <fieldset>
          <legend>Bối cảnh (chọn nhiều cho cảnh dài)</legend>
          {locationProfiles.map((location) => <label key={location.id}>
            <input type="checkbox" checked={selectedLocationIds.includes(location.id)} disabled={sceneCharacterSaving} onChange={(event) => void saveDramaSceneReferences(scene, selectedIds, event.target.checked ? [...selectedLocationIds, location.id] : selectedLocationIds.filter((id) => id !== location.id), referenceKind, selectedPropIds)} />
            <span>{location.name}</span><small>{location.referenceImagePath ? (!sceneMediaSettings.videoUseLocationReferences ? "Chỉ mô tả chữ" : "Có ảnh") : "Chưa có ảnh"}</small>
          </label>)}
          {!locationProfiles.length && <small>Chưa có hồ sơ bối cảnh.</small>}
        </fieldset> : <label className="ai-drama-row-location-select">Bối cảnh
          <select value={selectedLocationId} disabled={sceneCharacterSaving || !locationProfiles.length} onChange={(event) => void saveDramaSceneReferences(scene, selectedIds, event.target.value ? [event.target.value] : [], referenceKind, selectedPropIds)}>
            <option value="">Không chọn</option>
            {locationProfiles.map((location) => <option key={location.id} value={location.id}>{location.name}{location.referenceImagePath ? " · có ảnh" : " · chưa có ảnh"}</option>)}
          </select>
        </label>}
        {propProfiles.length > 0 && <fieldset>
          <legend>Đạo cụ (Hero Props)</legend>
          {propProfiles.map((prop) => <label key={prop.id}>
            <input type="checkbox" checked={selectedPropIds.includes(prop.id)} disabled={sceneCharacterSaving} onChange={(event) => void saveDramaSceneReferences(scene, selectedIds, mediaLabel === "video" ? selectedLocationIds : [selectedLocationId].filter(Boolean), referenceKind, event.target.checked ? [...selectedPropIds, prop.id] : selectedPropIds.filter((id) => id !== prop.id))} />
            <span>{prop.name}</span><small>{prop.referenceImagePath ? ((mediaLabel === "video" ? !sceneMediaSettings.videoUsePropReferences : !sceneMediaSettings.imageUsePropReferences) ? "Chỉ mô tả chữ" : "Có ảnh") : "Chưa có ảnh"}</small>
          </label>)}
        </fieldset>}
        <small className="ai-drama-row-reference-note">{mediaLabel === "video"
          ? "Mặc định video dùng ảnh nhân vật + ảnh bối cảnh (tắt ảnh cảnh). Khi bật ảnh cảnh, hệ thống gửi ảnh cảnh kèm ảnh nhân vật nếu đang bật (bỏ ảnh cảnh trước & ảnh bối cảnh)."
          : "Ban đầu lấy hồ sơ đã gán cho cảnh. Mô tả bối cảnh sẽ được thêm vào prompt; nếu hồ sơ có ảnh tải lên sẵn, ảnh đó cũng được gửi làm tham chiếu."}</small>
        </>}
      </div>}
    </LazyDetails>;
  }

  const scenePaginationBar = filteredScenes.length > 20 ? (
    <div className="scene-pagination" role="navigation" aria-label="Phân trang danh sách cảnh">
      <span>
        Hiển thị {scenePageStart + 1}–{Math.min(scenePageStart + scenePageSize, filteredScenes.length)} / {filteredScenes.length} cảnh
      </span>
      <div className="scene-pagination-controls">
        <label className="scene-pagination-size">
          <span>Mỗi trang</span>
          <select
            aria-label="Số cảnh mỗi trang"
            value={scenePageSize}
            onChange={(event) => setScenePageSize(Number(event.target.value) || 40)}
          >
            <option value={20}>20</option>
            <option value={40}>40</option>
            <option value={60}>60</option>
          </select>
        </label>
        <button
          type="button"
          className="secondary-button compact"
          disabled={safeScenePage <= 1}
          onClick={() => setScenePage(Math.max(1, safeScenePage - 1))}
        >
          ← Trước
        </button>
        <span className="scene-pagination-page">Trang {safeScenePage} / {totalScenePages}</span>
        <button
          type="button"
          className="secondary-button compact"
          disabled={safeScenePage >= totalScenePages}
          onClick={() => setScenePage(Math.min(totalScenePages, safeScenePage + 1))}
        >
          Sau →
        </button>
      </div>
    </div>
  ) : null;
  const aiDramaWorkspace = project.presetId === "ai-drama" ? (
<section id="scenes" className="ai-drama-workspace" aria-label="Phim AI">
        <header className="ai-drama-workspace-heading">
          <div><div className="section-kicker">PHIM AI</div><h2>Prompt ảnh, video theo cảnh và timeline thoại</h2><p>Kịch bản và prompt tạo trước; duyệt/chỉnh xong mới bấm tạo ảnh, video hàng loạt. TTS chạy bằng nút riêng.</p></div>
        </header>

        <nav className="ai-drama-subtabs" aria-label="Mục Phim AI">
          <button type="button" className={dramaTab === "scenes" ? "active" : ""} onClick={() => setDramaTab("scenes")}>Cảnh · prompt & thoại</button>
          <button type="button" className={dramaTab === "characters" ? "active" : ""} onClick={() => setDramaTab("characters")}>Prompt nhân vật · {characterProfiles.length}</button>
          <button type="button" className={dramaTab === "locations" ? "active" : ""} onClick={() => setDramaTab("locations")}>Prompt bối cảnh · {locationProfiles.length}</button>
          <button type="button" className={dramaTab === "props" ? "active" : ""} onClick={() => setDramaTab("props")}>Prompt đạo cụ · {propProfiles.length}</button>
        </nav>
        {runMessage && <div className={`run-message ${runMessage.tone}`}><span><Icon name={runMessage.tone === "success" ? "check" : "alert"} size={13} /></span>{runMessage.text}</div>}
        {characterError && <div className="run-message error" role="alert">{characterError}</div>}
        {sceneError && <div className="run-message error" role="alert">{sceneError}</div>}

        {dramaTab === "characters" && <section className="ai-drama-panel" aria-labelledby="ai-drama-cast-title">
          <div className="ai-drama-panel-heading"><div><div className="section-kicker">CHARACTER REFERENCES</div><h3 id="ai-drama-cast-title">Prompt ảnh nhân vật</h3><span>{characterProfiles.length} nhân vật{missingScriptCharacterCount ? ` · ${missingScriptCharacterCount} tên thiếu hồ sơ` : ""}</span></div><div className="ai-drama-batch-actions">
            <button className="secondary-button compact" type="button" onClick={() => void generateDramaProfileImages("characters")} disabled={!characterProfilesMissingImage.length || Boolean(profileBusyId) || characterProfileImageBusy || profileBatchKinds.has("characters")} title="Chỉ tạo ảnh cho nhân vật chưa có ảnh tham chiếu; ảnh hiện có được giữ nguyên">{profileBatchKinds.has("characters") ? `Đang tạo ${profileBatchProgress.characters}…` : `Tạo ảnh hàng loạt · ${characterProfilesMissingImage.length}`}</button>
            {missingScriptCharacterCount > 0 && <button className="secondary-button compact" type="button" onClick={() => void syncScriptCharacters()} disabled={characterSyncing || characterSaving || Boolean(profileBusyId) || profileBatchKinds.size > 0}>{characterSyncing ? "Đang đồng bộ…" : "Tạo hồ sơ từ kịch bản"}</button>}
          </div></div>
          <form id="ai-drama-character-create" className="ai-drama-profile-create" onSubmit={(event) => { event.preventDefault(); void createDramaProfile("characters"); }}>
            <input aria-label="Tên nhân vật" placeholder="Tên nhân vật" value={newDramaProfile.name} onChange={(event) => setNewDramaProfile((current) => ({ ...current, name: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <input aria-label="Mô tả hồ sơ" placeholder="Mô tả nhận diện" value={newDramaProfile.description} onChange={(event) => setNewDramaProfile((current) => ({ ...current, description: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <textarea aria-label="Prompt ảnh nhân vật" rows={2} placeholder="Ngoại hình, tóc, trang phục, màu sắc…" value={newDramaProfile.imagePrompt} onChange={(event) => setNewDramaProfile((current) => ({ ...current, imagePrompt: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <button type="submit" className="secondary-button compact" disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0 || !newDramaProfile.name.trim()}><Icon name="plus" size={14} /> Thêm nhân vật</button>
          </form>
          {characterProfiles.length ? <div className="ai-drama-character-grid">
            {characterProfiles.map((character) => {
              const assignedCount = scenes.reduce((count, scene) => count + getSceneDialogueSegments(scene).filter((segment) => segment.speakerCharacterId === character.id).length, 0);
              const selectedVoice = voiceCatalog?.voices.find((voice) => voice.id === character.voiceId);
              return <article className="ai-drama-character-card" key={character.id}>
                {character.referenceImagePath ? <img src={profileThumbnailUrl(project.slug, "characters", character.id, character.updatedAt || character.referenceImagePath)} alt={`Ảnh tham chiếu ${character.name}`} loading="lazy" decoding="async" /> : <div className="ai-drama-character-image-empty"><Icon name="users" size={20} /><span>Chưa có ảnh</span></div>}
                <div className="ai-drama-character-content">
                  <strong>{character.name}</strong>
                  <label>Prompt tạo ảnh<textarea key={`${character.id}-${character.imagePrompt || character.description}-${PROFILE_REFERENCE_ASPECT_RATIO}-${project.imageStyle || ""}`} defaultValue={profileImagePrompt(character, "characters", project.imageStyle)} rows={7} onBlur={(event) => { if (event.target.value.trim() !== profileImagePrompt(character, "characters", project.imageStyle).trim()) void updateDramaProfile("characters", character.id, "PATCH", { imagePrompt: event.target.value }); }} disabled={Boolean(profileBusyId) || profileBatchKinds.has("characters") || profileImageBusyIds.has(`characters:${character.id}`)} /><small className="ai-drama-prompt-guidance">Bắt buộc: cận đầu-vai chính diện (trái) · bán thân góc 3/4 (giữa) · toàn thân chính diện đủ tay chân &amp; giày (phải) · nền xám nhạt · khung hình {PROFILE_REFERENCE_ASPECT_RATIO}.</small></label>
                  <div className="ai-drama-icon-actions">
                    <button type="button" title="Tạo ảnh nhân vật" onClick={() => void generateDramaProfileImage("characters", character.id)} disabled={Boolean(profileBusyId) || profileBatchKinds.has("characters") || profileImageBusyIds.has(`characters:${character.id}`)}><Icon name={profileImageBusyIds.has(`characters:${character.id}`) ? "clock" : "spark"} size={15} /> {profileImageBusyIds.has(`characters:${character.id}`) ? "Đang tạo…" : "Tạo ảnh"}</button>
                    <button type="button" title="Upload ảnh tham chiếu" onClick={() => chooseDramaUpload("characters", character.name, character.imagePrompt || "", character.description || "")} disabled={Boolean(profileBusyId) || profileBatchKinds.has("characters") || profileImageBusyIds.has(`characters:${character.id}`)}><Icon name="upload" size={15} /> Upload</button>
                    <button type="button" title="Xóa nhân vật" onClick={() => void updateDramaProfile("characters", character.id, "DELETE")} disabled={Boolean(profileBusyId) || profileBatchKinds.has("characters") || profileImageBusyIds.has(`characters:${character.id}`)}><Icon name="trash" size={15} /></button>
                  </div>
                  <details className="ai-drama-character-voice" open>
                    <summary>Voice & TTS tùy chọn<span>{characterVoiceSavingId === character.id ? "Đang lưu…" : character.voiceId ? `${selectedVoice?.name || character.voiceName || character.voiceId} · ${assignedCount} lượt` : `${assignedCount} lượt · mặc định`}</span></summary>
                    <label>Voice nhân vật
                      <select value={character.voiceId || ""} onChange={(event) => void saveCharacterVoice(character, event.target.value)} disabled={voiceCatalogLoading || Boolean(characterVoiceSavingId) || ttsRunning || !voiceCatalog?.voices.length}>
                        <option value="">Dùng voice mặc định của project</option>
                        {character.voiceId && !voiceCatalog?.voices.some((voice) => voice.id === character.voiceId) && <option value={character.voiceId}>{character.voiceName || character.voiceId} · voice đã lưu</option>}
                        {(voiceCatalog?.voices || []).map((voice) => <option key={voice.id} value={voice.id}>{voice.name} · {voiceLanguageLabel(voice.language)}{voice.gender ? ` · ${voice.gender}` : ""}</option>)}
                      </select>
                      <small>Ngôn ngữ trong hồ sơ voice chỉ mô tả giọng; lời thoại sẽ được đọc theo ngôn ngữ video của project.</small>
                      {voiceCatalogLoading && <small>Đang tải thư viện voice…</small>}
                      {!voiceCatalogLoading && !voiceCatalog?.voices.length && <small>Không tải được thư viện voice MaiVideo. Kiểm tra API key trong Cài đặt.</small>}
                    </label>
                  </details>
                </div>
              </article>;
            })}
          </div> : <div className="ai-drama-empty"><strong>Chưa có hồ sơ nhân vật</strong><span>{missingScriptCharacterCount ? `Kịch bản có ${missingScriptCharacterCount} nhân vật; đồng bộ hồ sơ để gán voice riêng.` : "Tạo hồ sơ để gán ảnh và voice cho dàn diễn viên."}</span>{missingScriptCharacterCount ? <button type="button" className="secondary-button compact" onClick={() => void syncScriptCharacters()} disabled={characterSyncing}>{characterSyncing ? "Đang đồng bộ…" : "Tạo hồ sơ từ kịch bản"}</button> : <button type="button" className="secondary-button compact" onClick={() => openProjectSection("ai-drama-character-create")}>Mở form hồ sơ</button>}</div>}
        </section>}

        {dramaTab === "locations" && <section className="ai-drama-panel" aria-labelledby="ai-drama-locations-title">
          <div className="ai-drama-panel-heading"><div><div className="section-kicker">LOCATION REFERENCES</div><h3 id="ai-drama-locations-title">Prompt ảnh bối cảnh</h3><span>{locationProfiles.length} bối cảnh{missingScriptLocationCount ? ` · ${missingScriptLocationCount} tên thiếu hồ sơ` : ""}</span></div><div className="ai-drama-batch-actions">
            <button className="secondary-button compact" type="button" onClick={() => void generateDramaProfileImages("locations")} disabled={!locationProfilesMissingImage.length || Boolean(profileBusyId) || locationProfileImageBusy || profileBatchKinds.has("locations")} title="Chỉ tạo ảnh cho bối cảnh chưa có ảnh tham chiếu; ảnh hiện có được giữ nguyên">{profileBatchKinds.has("locations") ? `Đang tạo ${profileBatchProgress.locations}…` : `Tạo ảnh hàng loạt · ${locationProfilesMissingImage.length}`}</button>
            {missingScriptLocationCount > 0 && <button className="secondary-button compact" type="button" onClick={() => void syncScriptCharacters()} disabled={characterSyncing || characterSaving || Boolean(profileBusyId) || profileBatchKinds.size > 0}>{characterSyncing ? "Đang đồng bộ…" : "Tạo hồ sơ từ kịch bản"}</button>}
          </div></div>
          <form className="ai-drama-profile-create" onSubmit={(event) => { event.preventDefault(); void createDramaProfile("locations"); }}>
            <input aria-label="Tên bối cảnh" placeholder="Tên bối cảnh" value={newDramaProfile.name} onChange={(event) => setNewDramaProfile((current) => ({ ...current, name: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <input aria-label="Mô tả hồ sơ" placeholder="Mô tả nhận diện" value={newDramaProfile.description} onChange={(event) => setNewDramaProfile((current) => ({ ...current, description: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <textarea aria-label="Prompt ảnh bối cảnh" rows={2} placeholder="Kiến trúc, mặt bằng, vật liệu, điểm nhận diện…" value={newDramaProfile.imagePrompt} onChange={(event) => setNewDramaProfile((current) => ({ ...current, imagePrompt: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <button type="submit" className="secondary-button compact" disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0 || !newDramaProfile.name.trim()}><Icon name="plus" size={14} /> Thêm bối cảnh</button>
          </form>
          <div className="ai-drama-character-grid">{locationProfiles.map((location) => <article className="ai-drama-character-card" key={location.id}>
            {location.referenceImagePath ? <img src={profileThumbnailUrl(project.slug, "locations", location.id, location.updatedAt || location.referenceImagePath)} alt={`Ảnh ${location.name}`} loading="lazy" decoding="async" /> : <div className="ai-drama-character-image-empty"><Icon name="scene" size={20} /><span>Chưa có ảnh</span></div>}
            <div className="ai-drama-character-content"><strong>{location.name}</strong>
              <label>Prompt tạo ảnh<textarea key={`${location.id}-${location.imagePrompt || location.description}-${project.aspectRatio}`} defaultValue={profileImagePrompt(location, "locations")} rows={7} onBlur={(event) => { if (event.target.value.trim() !== profileImagePrompt(location, "locations").trim()) void updateDramaProfile("locations", location.id, "PATCH", { imagePrompt: event.target.value }); }} disabled={Boolean(profileBusyId) || profileBatchKinds.has("locations") || profileImageBusyIds.has(`locations:${location.id}`)} /><small className="ai-drama-prompt-guidance">Mô tả bối cảnh linh hoạt (một góc hoặc nhiều góc tùy prompt) · khung hình {project.aspectRatio}.</small></label>
              <div className="ai-drama-icon-actions">
                {location.imageGeneration && <small role="status">{location.imageGeneration.status === "running" || location.imageGeneration.status === "queued" ? "Đang tự tạo ảnh bối cảnh…" : location.imageGeneration.status === "failed" ? `Lỗi tạo ảnh: ${location.imageGeneration.error || "Thử lại bằng nút Tạo ảnh"}` : "Ảnh bối cảnh đã sẵn sàng"}</small>}
                <button type="button" onClick={() => void generateDramaProfileImage("locations", location.id)} disabled={Boolean(profileBusyId) || profileBatchKinds.has("locations") || profileImageBusyIds.has(`locations:${location.id}`)}><Icon name={profileImageBusyIds.has(`locations:${location.id}`) ? "clock" : "spark"} size={15} /> {profileImageBusyIds.has(`locations:${location.id}`) ? "Đang tạo…" : "Tạo ảnh"}</button>
                <button type="button" onClick={() => chooseDramaUpload("locations", location.name, location.imagePrompt || "", location.description || "")} disabled={Boolean(profileBusyId) || profileBatchKinds.has("locations") || profileImageBusyIds.has(`locations:${location.id}`)}><Icon name="upload" size={15} /> Upload</button>
                <button type="button" title="Xóa bối cảnh" onClick={() => void updateDramaProfile("locations", location.id, "DELETE")} disabled={Boolean(profileBusyId) || profileBatchKinds.has("locations") || profileImageBusyIds.has(`locations:${location.id}`)}><Icon name="trash" size={15} /></button>
              </div>
            </div>
          </article>)}</div>
        </section>}

        {dramaTab === "props" && <section className="ai-drama-panel" aria-labelledby="ai-drama-props-title">
          <div className="ai-drama-panel-heading"><div><div className="section-kicker">PROP REFERENCES</div><h3 id="ai-drama-props-title">Prompt ảnh đạo cụ (Hero Props)</h3><span>{propProfiles.length} đạo cụ · sheet 3 góc nhìn trên nền xám nhạt (không tay cầm, không chữ)</span></div><div className="ai-drama-batch-actions">
            <button className="secondary-button compact" type="button" onClick={() => void generateDramaProfileImages("props")} disabled={!propProfilesMissingImage.length || Boolean(profileBusyId) || propProfileImageBusy || profileBatchKinds.has("props")} title="Chỉ tạo ảnh cho đạo cụ chưa có ảnh tham chiếu; ảnh hiện có được giữ nguyên">{profileBatchKinds.has("props") ? `Đang tạo ${profileBatchProgress.props}…` : `Tạo ảnh hàng loạt · ${propProfilesMissingImage.length}`}</button>
          </div></div>
          <form className="ai-drama-profile-create" onSubmit={(event) => { event.preventDefault(); void createDramaProfile("props"); }}>
            <input aria-label="Tên đạo cụ" placeholder="Tên đạo cụ (vd: Dây chuyền ngọc bích)" value={newDramaProp.name} onChange={(event) => setNewDramaProp((current) => ({ ...current, name: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <select aria-label="Loại đạo cụ" value={newDramaProp.category} onChange={(event) => setNewDramaProp((current) => ({ ...current, category: event.target.value as PropCategory }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0}>
              {(Object.entries(PROP_CATEGORY_LABELS) as Array<[PropCategory, string]>).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <input aria-label="Tỉ lệ thực tế" placeholder="Tỉ lệ (vd: vừa lòng bàn tay, dài ~1m)" value={newDramaProp.scaleNote} onChange={(event) => setNewDramaProp((current) => ({ ...current, scaleNote: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <input aria-label="Tên gọi khác" placeholder="Tên khác / aliases (phân cách bằng dấu phẩy)" value={newDramaProp.aliases} onChange={(event) => setNewDramaProp((current) => ({ ...current, aliases: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <input aria-label="Mô tả đạo cụ" placeholder="Mô tả nhận diện, chất liệu, màu sắc…" value={newDramaProp.description} onChange={(event) => setNewDramaProp((current) => ({ ...current, description: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <textarea aria-label="Prompt ảnh đạo cụ" rows={2} placeholder="Hình dáng, vật liệu, vết trầy, chi tiết đặc trưng (không mô tả tay người cầm)…" value={newDramaProp.imagePrompt} onChange={(event) => setNewDramaProp((current) => ({ ...current, imagePrompt: event.target.value }))} disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0} />
            <button type="submit" className="secondary-button compact" disabled={Boolean(profileBusyId) || profileBatchKinds.size > 0 || !newDramaProp.name.trim()}><Icon name="plus" size={14} /> Thêm đạo cụ</button>
          </form>
          {propProfiles.length ? <div className="ai-drama-character-grid">{propProfiles.map((prop) => {
            const assignedCount = scenes.filter((scene) => sceneReferencePropIds(scene, "video").includes(prop.id)).length;
            return <article className="ai-drama-character-card" key={prop.id}>
              {prop.referenceImagePath ? <img src={profileThumbnailUrl(project.slug, "props", prop.id, prop.updatedAt || prop.referenceImagePath)} alt={`Ảnh ${prop.name}`} loading="lazy" decoding="async" /> : <div className="ai-drama-character-image-empty"><Icon name="image" size={20} /><span>Chưa có ảnh</span></div>}
              <div className="ai-drama-character-content">
                <strong>{prop.name}{prop.category ? ` · ${PROP_CATEGORY_LABELS[prop.category]}` : ""}</strong>
                {prop.scaleNote && <small className="ai-drama-prompt-guidance">Tỉ lệ: {prop.scaleNote}</small>}
                {prop.aliases?.length ? <small className="ai-drama-prompt-guidance">Tên khác: {prop.aliases.join(", ")}</small> : null}
                <small className="ai-drama-prompt-guidance">Đang gắn {assignedCount} cảnh</small>
                <label>Prompt tạo ảnh<textarea key={`${prop.id}-${prop.imagePrompt || prop.description}-${prop.scaleNote || ""}`} defaultValue={profileImagePrompt(prop, "props", project.imageStyle)} rows={7} onBlur={(event) => { if (event.target.value.trim() !== profileImagePrompt(prop, "props", project.imageStyle).trim()) void updateDramaProfile("props", prop.id, "PATCH", { imagePrompt: event.target.value }); }} disabled={Boolean(profileBusyId) || profileBatchKinds.has("props") || profileImageBusyIds.has(`props:${prop.id}`)} /><small className="ai-drama-prompt-guidance">Bắt buộc: chính diện (trái) · góc 3/4 (giữa) · mặt sau/chi tiết (phải) · nền xám nhạt · khung hình {PROFILE_REFERENCE_ASPECT_RATIO}.</small></label>
                <div className="ai-drama-icon-actions">
                  {prop.imageGeneration && <small role="status">{prop.imageGeneration.status === "running" || prop.imageGeneration.status === "queued" ? "Đang tự tạo ảnh đạo cụ…" : prop.imageGeneration.status === "failed" ? `Lỗi tạo ảnh: ${prop.imageGeneration.error || "Thử lại bằng nút Tạo ảnh"}` : "Ảnh đạo cụ đã sẵn sàng"}</small>}
                  <button type="button" onClick={() => void generateDramaProfileImage("props", prop.id)} disabled={Boolean(profileBusyId) || profileBatchKinds.has("props") || profileImageBusyIds.has(`props:${prop.id}`)}><Icon name={profileImageBusyIds.has(`props:${prop.id}`) ? "clock" : "spark"} size={15} /> {profileImageBusyIds.has(`props:${prop.id}`) ? "Đang tạo…" : "Tạo ảnh"}</button>
                  <button type="button" onClick={() => chooseDramaUpload("props", prop.name, prop.imagePrompt || "", prop.description || "", { category: prop.category, scaleNote: prop.scaleNote })} disabled={Boolean(profileBusyId) || profileBatchKinds.has("props") || profileImageBusyIds.has(`props:${prop.id}`)}><Icon name="upload" size={15} /> Upload</button>
                  <button type="button" title="Xóa đạo cụ" onClick={() => void updateDramaProfile("props", prop.id, "DELETE")} disabled={Boolean(profileBusyId) || profileBatchKinds.has("props") || profileImageBusyIds.has(`props:${prop.id}`)}><Icon name="trash" size={15} /></button>
                </div>
              </div>
            </article>;
          })}</div> : <div className="ai-drama-empty"><strong>Chưa có hồ sơ đạo cụ</strong><span>Thêm các đạo cụ quan trọng (xuất hiện ≥ 2 cảnh hoặc trung tâm cốt truyện) để giữ nguyên hình dáng, màu sắc và tỉ lệ xuyên suốt phim.</span></div>}
        </section>}

        {dramaTab === "scenes" && <section className="ai-drama-panel" aria-labelledby="ai-drama-scenes-title">
          <div id="project-image-model-settings" className="ai-drama-model-quick-settings" aria-label="Cấu hình hệ thống và model tạo media">
            <div className="ai-drama-model-quick-system" aria-label="Hệ thống tạo ảnh"><span>Hệ thống ảnh</span><strong>{batchMuseImageSelected ? "Muse.ai" : batchFlowImageSelected ? "Flow" : "MaiVideo"}</strong></div>
            <label><span>Model ảnh</span><select aria-label="Model ảnh Phim AI" value={batchMediaSettings.imageModel} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || Boolean(generatingSceneId)} onChange={(event) => updateQuickImageModel(event.target.value)}>{batchImageModelOptions.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}</select></label>
            {!batchMuseImageSelected && !batchFlowImageSelected && <label><span>Độ phân giải ảnh</span><select aria-label="Độ phân giải ảnh Phim AI" value={batchMediaSettings.imageQuality} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || Boolean(generatingSceneId)} onChange={(event) => updateBatchMediaSettings({ imageQuality: event.target.value })}>{batchImageQualities.map((quality) => <option key={quality} value={quality}>{quality}</option>)}</select></label>}
            {batchImageDetailLevels.length > 0 && <label><span>Detail level</span><select aria-label="Detail level ảnh Phim AI" value={batchMediaSettings.imageDetailLevel} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || Boolean(generatingSceneId)} onChange={(event) => updateBatchMediaSettings({ imageDetailLevel: event.target.value as MediaGenerationSettings["imageDetailLevel"] })}>{batchImageDetailLevels.map((level) => <option key={level} value={level}>{IMAGE_DETAIL_LEVEL_LABELS[level]}</option>)}</select></label>}
            <label><span>Hệ thống video</span><select aria-label="Hệ thống video Phim AI" value={batchSeedanceHiddenSelected ? "__hidden_seedance__" : batchMaxH3HiddenSelected ? "__hidden_maxh3__" : batchMediaSettings.videoProvider === "higgsfield" ? "maivideo" : batchMediaSettings.videoProvider} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || Boolean(generatingSceneId)} onChange={(event) => updateBatchMediaSettings({ videoProvider: event.target.value as MediaGenerationSettings["videoProvider"] })}>{batchSeedanceHiddenSelected && <option value="__hidden_seedance__" disabled>Seedance trực tiếp · tạm ẩn</option>}{batchMaxH3HiddenSelected && <option value="__hidden_maxh3__" disabled>{batchHiddenProviderLabel} · tạm ẩn</option>}<option value="maivideo">MaiVideo</option><option value="muse">Muse.ai · Seedance Gateway</option><option value="flow">Flow · Seedance Gateway</option><option value="novai">Nov AI</option></select></label>
            <label><span>Model video</span><select aria-label="Model video Phim AI" value={batchSeedanceHiddenSelected ? "__hidden_seedance__" : batchMaxH3HiddenSelected ? "__hidden_maxh3__" : batchMediaSettings.videoModel} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || Boolean(generatingSceneId)} onChange={(event) => updateQuickVideoModel(event.target.value)}>{batchSeedanceHiddenSelected && <option value="__hidden_seedance__" disabled>Model Seedance trực tiếp · tạm ẩn</option>}{batchMaxH3HiddenSelected && <option value="__hidden_maxh3__" disabled>Model {batchHiddenProviderLabel} · tạm ẩn</option>}{batchVideoModelOptions.map((model) => <option key={model.id} value={model.id}>{videoModelOptionDisplayLabel(model)}</option>)}</select></label>
            {batchSeedanceHiddenSelected && <small className="field-help">Dự án đang dùng Seedance trực tiếp từ seedance.maivideo.top, hiện tạm ẩn. Chọn MaiVideo, Muse.ai hoặc Flow để tạo video mới.</small>}
            {batchMaxH3HiddenSelected && <small className="field-help">{batchHiddenProviderLabel} hiện đang tạm ẩn trong Phim AI. Chọn hệ thống video khác để tạo video mới.</small>}
            {batchMediaAccountSelected && <label><span>{batchFlowSelected || batchFlowImageSelected ? "API key Seedance · Flow" : batchMuseSelected || batchMuseImageSelected ? "API key Seedance · Muse.ai" : "Tài khoản Seedance"}</span><select aria-label="Tài khoản API ảnh và video Phim AI" value={batchMediaSettings.seedanceAccountId === defaultSeedanceAccountId ? "" : batchMediaSettings.seedanceAccountId || ""} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || Boolean(generatingSceneId)} onChange={(event) => updateBatchMediaSettings({ seedanceAccountId: event.target.value })}><option value="">Mặc định{seedanceAccounts.find((account) => account.id === defaultSeedanceAccountId) ? ` · ${seedanceAccounts.find((account) => account.id === defaultSeedanceAccountId)?.name}` : " · chưa kết nối"}</option>{seedanceAccounts.filter((account) => account.id !== defaultSeedanceAccountId).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>}
            {batchSeedanceSelected && <label><span>Chế độ chat</span><select aria-label="Chế độ chat Seedance Phim AI" value={batchMediaSettings.seedanceChatMode} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || Boolean(generatingSceneId)} onChange={(event) => updateBatchMediaSettings({ seedanceChatMode: event.target.value === "Pro" ? "Pro" : "Fast" })}><option value="Fast">Fast · mặc định</option><option value="Pro">Pro</option></select></label>}
            <label><span>Chất lượng video</span>{batchProviderAccountSelected ? <select aria-label="Chất lượng video Phim AI" value="profile" disabled><option value="profile">{batchFlowSelected ? "720p · 1080p nếu có" : batchMuseSelected ? "Theo profile Muse.ai" : "Theo profile Seedance"}</option></select> : <select aria-label="Chất lượng video Phim AI" value={batchMediaSettings.videoQuality} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || Boolean(generatingSceneId)} onChange={(event) => updateBatchMediaSettings({ videoQuality: event.target.value })}>{batchVideoQualities.map((quality) => <option key={quality} value={quality}>{videoQualityOptionDisplayLabel(selectedBatchVideoModel, quality)}</option>)}</select>}</label>
            <label><span>Thời lượng clip</span><select aria-label="Chế độ thời lượng video Phim AI" value="scene" disabled><option value="scene">Theo độ dài từng cảnh</option></select></label>
            {batchFlowSelected && <label><span>Tham chiếu Flow</span>{isFlowStoryOnlyPreset(project.presetId)
              ? <select aria-label="Tham chiếu video Flow" value="ingredients" disabled><option value="ingredients">Ingredients / References · Story</option></select>
              : <select aria-label="Tham chiếu video Flow" value={batchMediaSettings.flowReferenceMode} disabled={batchMediaBusy || videoQueueRunning} onChange={(event) => updateBatchMediaSettings({ flowReferenceMode: event.target.value === "frames" ? "frames" : "ingredients" })}><option value="ingredients">Ingredients / References</option><option value="frames">Frames · khung đầu và cuối</option></select>}</label>}
            {batchFlowSelected && batchMediaSettings.flowReferenceMode === "frames" && <small className="field-help">Mỗi cảnh cần ảnh cảnh hiện tại làm khung đầu và chọn ảnh khung cuối trong cấu hình từng cảnh.</small>}
            <small className="field-help">{batchMuseSelected ? "Muse.ai nhận clip 5, 10 hoặc 15 giây theo đúng độ dài cảnh." : batchFlowSelected ? "Flow nhận clip 5–15 giây; thời lượng cảnh được làm tròn lên giây phù hợp." : batchMediaSettings.videoProvider === "novai" ? `Nov AI ${novAiVideoModelHelpText(batchMediaSettings.videoModel)}.` : batchMediaSettings.videoProvider === "seedvis" ? "Seedvis Omni Flash 1.2 Basic nhận clip 4, 6, 8, 10 hoặc 15 giây · Upscale 1080p · tỉ lệ 16:9 / 9:16 · tối đa 3 ảnh tham chiếu." : "Phim AI dùng thời lượng từng cảnh từ 5 đến 15 giây, tùy model hỗ trợ."}</small>
            {batchVideoModelAvailabilityWarning && <div className={`video-model-availability-alert ${batchVideoModelAvailability.status || "disabled"}`} role="alert">{batchVideoModelAvailabilityWarning}</div>}
          </div>
          <div className="ai-drama-model-quick-toggles" aria-label="Tuỳ chọn media Phim AI">
            <label><input type="checkbox" checked={batchMediaSettings.imageUseCharacterReferences} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ imageUseCharacterReferences: event.target.checked })} /><span>Hồ sơ nhân vật cho ảnh cảnh</span></label>
            <label><input type="checkbox" checked={batchMediaSettings.imageUsePropReferences} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ imageUsePropReferences: event.target.checked })} /><span>Ảnh đạo cụ cho ảnh cảnh</span></label>
            <label title="Bật: tạo ảnh cảnh là 1 ảnh khung đầu (thay vì storyboard 2×2 gồm 4 ô)."><input type="checkbox" checked={batchMediaSettings.imageSingleFrame} disabled={batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ imageSingleFrame: event.target.checked })} /><span>Ảnh cảnh 1 ảnh (thay storyboard 4 ô)</span></label>
            {!batchProviderAccountSelected && <>
              <label><input type="checkbox" checked={batchPixverseSelected ? true : selectedBatchVideoModel?.supportsMultiShot === false ? false : batchMediaSettings.videoMultiShot} disabled={batchMediaBusy || videoQueueRunning || batchPixverseSelected || selectedBatchVideoModel?.supportsMultiShot === false} onChange={(event) => updateBatchMediaSettings({ videoMultiShot: event.target.checked })} /><span>Multi-shot{batchPixverseSelected ? " · luôn bật với PixVerse" : selectedBatchVideoModel?.supportsMultiShot === false ? " · không hỗ trợ" : ""}</span></label>
              <label><input type="checkbox" checked={batchPixverseSelected ? true : selectedBatchVideoModel?.supportsAudio === false ? false : batchMediaSettings.videoAudio} disabled={batchMediaBusy || videoQueueRunning || batchPixverseSelected || selectedBatchVideoModel?.supportsAudio === false} onChange={(event) => updateBatchMediaSettings({ videoAudio: event.target.checked })} /><span>Âm thanh từ model{batchPixverseSelected ? " · luôn bật với PixVerse" : selectedBatchVideoModel?.supportsAudio === false ? " · không hỗ trợ" : ""}</span></label>
              <label><input type="checkbox" checked={batchVideoOffPeakRequired || (selectedBatchVideoModel?.supportsOffPeak === false ? false : batchMediaSettings.videoOffPeak)} disabled={batchMediaBusy || videoQueueRunning || batchVideoOffPeakRequired || selectedBatchVideoModel?.supportsOffPeak === false} onChange={(event) => updateBatchMediaSettings({ videoOffPeak: event.target.checked })} /><span>{batchVideoOffPeakRequired ? "Off-peak · bắt buộc với PixVerse" : selectedBatchVideoModel?.supportsOffPeak === false ? "Off-peak · không hỗ trợ" : "Off-peak"}</span></label>
            </>}
            <label><input type="checkbox" checked={batchMediaSettings.videoUseCharacterReferences} disabled={batchFlowFramesSelected || batchMediaBusy || videoQueueRunning} onChange={(event) => updateBatchMediaSettings({ videoUseCharacterReferences: event.target.checked })} /><span>{batchFlowFramesSelected ? "Ảnh nhân vật · chỉ Ingredients" : "Ảnh nhân vật cho video"}</span></label>
            <label><input type="checkbox" checked={batchMediaSettings.videoUseLocationReferences} disabled={batchFlowFramesSelected || batchMediaBusy || videoQueueRunning} onChange={(event) => updateBatchMediaSettings({ videoUseLocationReferences: event.target.checked })} /><span>{batchFlowFramesSelected ? "Ảnh bối cảnh · chỉ Ingredients" : "Ảnh bối cảnh (chỉ gửi ảnh khi tắt ảnh cảnh)"}</span></label>
            <label><input type="checkbox" checked={batchMediaSettings.videoUsePropReferences} disabled={batchFlowFramesSelected || batchMediaBusy || videoQueueRunning} onChange={(event) => updateBatchMediaSettings({ videoUsePropReferences: event.target.checked })} /><span>{batchFlowFramesSelected ? "Ảnh đạo cụ · chỉ Ingredients" : "Ảnh đạo cụ cho video"}</span></label>
            <label><input type="checkbox" checked={batchMediaSettings.videoUseSceneImageReference} disabled={batchFlowFramesSelected || batchMediaBusy || videoQueueRunning} onChange={(event) => updateBatchMediaSettings({ videoUseSceneImageReference: event.target.checked })} /><span>{batchFlowFramesSelected ? "Ảnh cảnh làm khung đầu Flow · bắt buộc" : "Ảnh cảnh làm tham chiếu"}</span></label>
          </div>
          <div className="ai-drama-panel-heading ai-drama-scenes-heading"><div><div className="section-kicker">SCENE WORKFLOW</div><h3 id="ai-drama-scenes-title">Cảnh thoại & tạo media</h3><span>{filteredScenes.length} cảnh · {filteredTotalDialogueCount} lượt thoại{filteredScenesNeedingDialogueTimeline.length ? ` · ${filteredScenesNeedingDialogueTimeline.length} cảnh chưa có timeline tách` : ""}</span></div>
            <div className="ai-drama-batch-actions">
              {filteredScenesNeedingDialogueTimeline.length > 0 && <button className="secondary-button compact" type="button" onClick={() => void extractFilteredSceneDialogues()} disabled={Boolean(dialogueExtractingSceneId) || Boolean(dialogueExtractBatchProgress) || ttsRunning || renderRunning || isRunning || Boolean(runningScriptChunkId)}>{dialogueExtractBatchProgress ? `Đang hoàn thiện ${dialogueExtractBatchProgress}` : `AI hoàn thiện thoại & chi tiết · ${filteredScenesNeedingDialogueTimeline.length}`}</button>}
              <button className="secondary-button compact" type="button" title="Tự gán hồ sơ nhân vật và bối cảnh theo nội dung cảnh. Hồ sơ bối cảnh được thêm vào prompt ảnh và video theo cài đặt tham chiếu." onClick={() => void autoAssignSceneReferences()} disabled={(!characterProfiles.length && !locationProfiles.length) || autoAssignCharactersBusy || batchMediaBusy || videoQueueRunning || sceneCharacterSaving}>{autoAssignCharactersBusy ? "Đang gán…" : "Tự gán hồ sơ"}</button>
              <button className="secondary-button compact" type="button" onClick={() => void generateFilteredSceneImages()} disabled={!filteredImageTargets.length || batchMediaBusy || sceneMediaSettingsSaving || videoQueueRunning || scriptBlocksIndependentTasks || ttsRunning || Boolean(dialogueTtsBatchProgress) || Boolean(generatingSceneId)}>{batchMediaBusy && generatingSceneMediaKind === "image" ? batchMediaProgress || "Đang tạo ảnh…" : `Tạo ảnh · ${filteredImageTargets.length}`}</button>
              <button className="secondary-button compact" type="button" title="Tạo ảnh cảnh dạng 1 ảnh khung đầu (thay storyboard 2×2 gồm 4 ô) cho các cảnh chưa có ảnh hoặc đang là storyboard. Không đổi cài đặt dự án." onClick={() => void generateFilteredSceneImages(filteredSingleFrameImageTargets, { imageSingleFrame: true })} disabled={!filteredSingleFrameImageTargets.length || batchMediaBusy || sceneMediaSettingsSaving || videoQueueRunning || scriptBlocksIndependentTasks || ttsRunning || Boolean(dialogueTtsBatchProgress) || Boolean(generatingSceneId)}>{`Tạo ảnh 1 ảnh · ${filteredSingleFrameImageTargets.length}`}</button>
              {filteredActiveImageJobs.length > 0 && <button className="secondary-button compact cancel-action-button" type="button" onClick={() => void cancelSceneImageJobs(filteredActiveImageJobs.map((scene) => scene.id), true)} disabled={batchCancellingImages}><Icon name="close" size={13} />{batchCancellingImages ? "Đang huỷ…" : `Huỷ tạo ảnh · ${filteredActiveImageJobs.length}`}</button>}
              <button className="primary-button compact" type="button" onClick={() => void generateFilteredSceneVideos()} disabled={!filteredVideoTargets.length || batchSeedanceHiddenSelected || batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || scriptBlocksIndependentTasks || ttsRunning || Boolean(dialogueTtsBatchProgress) || Boolean(generatingSceneId)}>{batchMediaBusy && generatingSceneMediaKind === "video" ? batchMediaProgress || "Đang tạo video…" : `Tạo video · ${filteredVideoTargets.length}`}</button>
              <button className="secondary-button compact" type="button" title="Tạo lại video AI đã có trong phạm vi cảnh hiện tại; video cũ được thay khi job mới hoàn tất." onClick={() => void generateFilteredSceneVideos(filteredVideoRegenerationTargets, true)} disabled={!filteredVideoRegenerationTargets.length || batchSeedanceHiddenSelected || batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || scriptBlocksIndependentTasks || ttsRunning || Boolean(dialogueTtsBatchProgress) || Boolean(generatingSceneId)}>{batchMediaBusy && generatingSceneMediaKind === "video" ? batchMediaProgress || "Đang tạo lại video…" : `Tạo lại video · ${filteredVideoRegenerationTargets.length}`}</button>
              {filteredActiveVideoJobs.length > 0 && <button className="secondary-button compact cancel-action-button" type="button" onClick={() => void cancelSceneVideoJobs(filteredActiveVideoJobs.map((scene) => scene.id), true)} disabled={batchCancellingVideos}><Icon name="close" size={13} />{batchCancellingVideos ? "Đang huỷ…" : `Huỷ tạo video · ${filteredActiveVideoJobs.length}`}</button>}
              {project.presetId === "ai-drama" && <button className="secondary-button compact" type="button" onClick={() => void generateFilteredDialogueTts()} disabled={!filteredDialogueTtsVoiceTargets.length || Boolean(dialogueTtsBatchProgress) || Boolean(dialogueTranslationSceneId) || Boolean(dialogueTranslationBatchProgress) || ttsRunning || renderRunning || dialogueSavingSceneId !== "" || isRunning || Boolean(runningScriptChunkId) || Boolean(generatingSceneId) || batchMediaBusy || videoQueueRunning} title={filteredDialogueTtsVoiceTargets.length ? `Tạo voice ${voiceLanguageLabel(dialogueTranslationLanguage)} cho ${filteredDialogueTtsVoiceTargets.length} cảnh đã dịch` : filteredDialogueScenesNeedingTranslation.length ? `Dịch thoại sang ${voiceLanguageLabel(dialogueTranslationLanguage)} trước` : filteredDialogueScenesMissingVoice.length ? "Gán voice cho nhân vật trước" : "Các cảnh trong phạm vi hiện tại đã có voice hoặc chưa có lời thoại"}>{dialogueTtsBatchProgress ? `Đang tạo voice ${voiceLanguageLabel(dialogueTranslationLanguage)} ${dialogueTtsBatchProgress}…` : `Tạo voice ${voiceLanguageLabel(dialogueTranslationLanguage)} · ${filteredDialogueTtsVoiceTargets.length}`}</button>}
              <button className="text-button" type="button" onClick={() => { setSceneSearch(""); setSceneChunkFilter("all"); setSceneReviewFilter("all"); setSceneAiReviewFilter("all"); setSceneMediaFilter("all"); setHideApprovedScenes(false); }}>Xóa lọc</button>
            </div>
          </div>
          <div className="ai-drama-scene-filters">
            <label><span>Tập</span><select value={sceneChunkFilter} onChange={(event) => setSceneChunkFilter(event.target.value)}><option value="all">Tất cả tập</option>{sceneChunks.map((chunkId) => <option key={chunkId} value={chunkId}>{chunkId}</option>)}</select></label>
            <label className="ai-drama-scene-search"><span>Tìm cảnh</span><input value={sceneSearch} onChange={(event) => setSceneSearch(event.target.value)} placeholder="Mã cảnh, thoại, nội dung…" /></label>
            <label className="ai-drama-hide-approved" title="Chỉ hiện các cảnh chưa duyệt để kiểm tra. Các nút tạo hàng loạt chỉ áp dụng cho cảnh đang hiển thị."><input type="checkbox" checked={hideApprovedScenes} onChange={(event) => { setHideApprovedScenes(event.target.checked); setScenePage(1); }} /><span>Ẩn cảnh đã duyệt · {sceneStats.approved}</span></label>
            <div className="ai-drama-translation-tools">
              <label><span>Ngôn ngữ dịch & voice</span><select value={dialogueTranslationLanguage} onChange={(event) => setDialogueTranslationLanguage(event.target.value)} disabled={Boolean(dialogueTranslationSceneId) || Boolean(dialogueTranslationBatchProgress) || Boolean(dialogueTtsBatchProgress) || ttsRunning || isRunning || Boolean(runningScriptChunkId)}>
                {FALLBACK_VIDEO_LANGUAGES.map((language) => <option key={language} value={language}>{voiceLanguageLabel(language)}{language === project.language ? " · ngôn ngữ gốc" : ""}</option>)}
              </select></label>
              <button type="button" className="secondary-button compact" onClick={() => void translateAllMissingDialogue()} disabled={!dialogueScenesNeedingTranslation.length || Boolean(dialogueTranslationSceneId) || Boolean(dialogueTranslationBatchProgress) || Boolean(dialogueTtsBatchProgress) || ttsRunning || renderRunning || dialogueSavingSceneId !== "" || isRunning || Boolean(runningScriptChunkId) || Boolean(generatingSceneId) || batchMediaBusy || videoQueueRunning}>
                {dialogueTranslationBatchProgress ? `Đang dịch ${dialogueTranslationBatchProgress}…` : `Dịch thoại còn thiếu · ${dialogueScenesNeedingTranslation.length} cảnh`}
              </button>
              <small title={dialogueScenesNeedingTranslation.length ? `Áp dụng cho ${dialogueScenesNeedingTranslation.length} cảnh có lời thoại trong phạm vi đang chọn.` : dialogueScenesWithoutTimeline.length ? `Hoàn thiện timeline thoại cho ${dialogueScenesWithoutTimeline.length} cảnh trước.` : `Đã có bản dịch ${voiceLanguageLabel(dialogueTranslationLanguage)} cho mọi cảnh trong phạm vi đang chọn.`}>{dialogueScenesNeedingTranslation.length ? `Còn ${dialogueScenesNeedingTranslation.length} cảnh cần dịch` : dialogueScenesWithoutTimeline.length ? `Thiếu timeline · ${dialogueScenesWithoutTimeline.length}` : `Đã dịch ${voiceLanguageLabel(dialogueTranslationLanguage)}`}</small>
            </div>
          </div>
          {scenesLoading ? <div className="ai-drama-empty">Đang tải cảnh…</div> : !filteredScenes.length ? <div className="ai-drama-empty"><strong>Chưa có cảnh trong phạm vi này</strong><span>Nhập JSON riêng cho từng tập ở Tổng quan project, sau đó quay lại gán nhân vật thoại.</span><button type="button" className="secondary-button compact" onClick={() => openProjectSection("episodes")}>Mở nhập tập</button></div> : <>{scenePaginationBar}<div className="ai-drama-scene-table" role="table" aria-label="Danh sách cảnh Phim AI">
            <div className="ai-drama-scene-table-head" role="rowgroup"><div className="ai-drama-scene-table-row" role="row"><span role="columnheader">STT cảnh</span><span role="columnheader">Timeline · lời thoại từng nhân vật</span><span role="columnheader">Prompt tạo ảnh · ảnh tham chiếu</span><span role="columnheader">Prompt tạo video · ảnh tham chiếu</span></div></div>
            <div className="ai-drama-scene-table-body" role="rowgroup">
            {visibleFilteredScenes.map((scene) => {
              const dialogueSegments = getSceneDialogueSegments(scene);
              const missingLineVoice = dialogueSegments.some((segment) => {
                const lineSpeaker = segment.speakerCharacterId ? charactersById.get(segment.speakerCharacterId) : undefined;
                return !(lineSpeaker?.voiceId || scene.ttsVoiceId || scene.tts_voice_id || project.voiceId);
              });
              const readyLineCount = dialogueSegments.filter((segment) => Boolean(segment.audio?.localPath)).length;
              const readyTranslatedLineCount = dialogueSegments.filter((segment) => Boolean(segment.translatedAudio?.[dialogueTranslationLanguage]?.localPath)).length;
              const sceneHasTts = readyLineCount > 0 || readyTranslatedLineCount > 0
                || dialogueSegments.some((segment) => Object.values(segment.translatedAudio || {}).some((audio) => audio?.localPath))
                || Boolean(sceneAudioRecord(scene).localPath);
              const missingTranslation = dialogueSegments.some((segment) => !segment.translations?.[dialogueTranslationLanguage]?.trim());
              const mediaKind = scene.media?.kind === "video" ? "Có video" : scene.media?.kind === "image" ? "Có ảnh" : "Thiếu media";
              const hasReadyVideo = scene.media?.kind === "video" && scene.media.status === "ready";
              const sceneGeneratingKind = generatingSceneKinds[scene.id];
              const mediaJobActive = scene.mediaJob?.status === "queued" || scene.mediaJob?.status === "running";
              const mediaBusy = Boolean(sceneGeneratingKind) || mediaJobActive;
              const canRecoverProviderJob = scene.mediaJob?.status === "failed"
                && (scene.mediaJob.kind === "image" && (scene.mediaJob.provider === "maivideo-image" || scene.mediaJob.provider === "flow-image")
                  || scene.mediaJob.kind === "video" && (scene.mediaJob.provider === "maivideo-video" || scene.mediaJob.provider === "seedance" || scene.mediaJob.provider === "muse" || scene.mediaJob.provider === "higgsfield" || scene.mediaJob.provider === "flow" || scene.mediaJob.provider === "maxh3"))
                && (/Máy chủ đã khởi động lại trước khi (?:nhận được kết quả|lưu job_id|nhận được job_id|nhận được mã tác vụ)/i.test(scene.mediaJob.error || "")
                  || scene.mediaJob.provider === "seedance" && /Seedance chưa xác nhận (?:job|task) ID; yêu cầu có thể đã được nhận/i.test(scene.mediaJob.error || "")
                  || scene.mediaJob.provider === "muse" && /Muse\.ai chưa xác nhận (?:job|task) ID; yêu cầu có thể đã được nhận/i.test(scene.mediaJob.error || "")
                  || (scene.mediaJob.provider === "flow" || scene.mediaJob.provider === "flow-image") && /Flow chưa xác nhận (?:job|task) ID; yêu cầu có thể đã được nhận/i.test(scene.mediaJob.error || "")
                  || scene.mediaJob.provider === "higgsfield" && /Higgsfield chưa xác nhận (?:job|task) ID; yêu cầu có thể đã được nhận/i.test(scene.mediaJob.error || "")
                  || scene.mediaJob.provider === "maxh3" && /MaxH3 chưa xác nhận (?:job|task) ID; yêu cầu có thể đã được nhận/i.test(scene.mediaJob.error || "")
                  || scene.mediaJob.provider !== "seedance" && scene.mediaJob.provider !== "muse" && scene.mediaJob.provider !== "flow" && scene.mediaJob.provider !== "flow-image" && scene.mediaJob.provider !== "higgsfield" && scene.mediaJob.provider !== "maxh3" && /MaiVideo chưa xác nhận (?:job|task) ID; yêu cầu có thể đã được nhận/i.test(scene.mediaJob.error || ""));
              const providerJobRecoveryMessage = "Ứng dụng chưa nhận được mã tác vụ từ MaiVideo, Higgsfield, Seedance, Muse.ai, Flow hoặc MaxH3 nên chưa thể tự kiểm tra tiến độ. Không gửi lại để tránh tạo job trùng; các tác vụ có mã đã lưu sẽ tự tiếp tục sau khi khởi động lại.";
              const mediaJobLabel = formatSceneMediaJobLabel(scene.mediaJob);
              const expanded = expandedDramaSceneId === scene.id;
              const needsDialogueExtraction = sceneNeedsDialogueExtraction(scene);
              const sceneImagePrompt = sceneFieldValue(scene, "image_prompt", "imagePrompt");
              const sceneVideoPrompt = sceneFieldValue(scene, "video_prompt", "videoPrompt");
              const sceneDuration = sceneDurationSeconds(scene);
              const sceneReferenceImage = sceneReferenceMedia(scene);
              const sceneReferenceImageUrl = sceneReferenceImage?.kind === "image" && sceneReferenceImage.status === "ready"
                ? scene.referenceImagePreviewUrl || (scene.media?.kind === "image" ? scene.previewUrl : "")
                : "";
              const sceneImageCreatedInfo = sceneReferenceImageUrl
                ? formatSceneImageCreatedAt(sceneReferenceImage?.generatedAt || scene.referenceImageGeneratedAt)
                : null;
              const scenePromptDraft = scenePromptDrafts[scene.id] || { imagePrompt: sceneImagePrompt, videoPrompt: sceneVideoPrompt };
              const scenePromptsChanged = scenePromptDraft.imagePrompt !== sceneImagePrompt || scenePromptDraft.videoPrompt !== sceneVideoPrompt;
              const candidateVideoJobs: Array<Record<string, unknown>> = [
                ...(scene.mediaJob ? [scene.mediaJob as Record<string, unknown>] : []),
                ...(scene.lastSubmittedVideo
                  ? [{
                      id: scene.lastSubmittedVideo.jobId,
                      kind: "video",
                      ...(scene.lastSubmittedVideo.completedAt ? {
                        status: "completed",
                        finishedAt: scene.lastSubmittedVideo.completedAt,
                      } : {}),
                      provider: scene.lastSubmittedVideo.provider,
                      submittedPrompt: scene.lastSubmittedVideo.prompt,
                      createdAt: scene.lastSubmittedVideo.submittedAt,
                      updatedAt: scene.lastSubmittedVideo.submittedAt,
                      mediaGeneration: {
                        videoProvider: scene.lastSubmittedVideo.provider,
                        videoModel: scene.lastSubmittedVideo.model,
                        videoQuality: scene.lastSubmittedVideo.quality,
                      },
                    }]
                  : []),
              ];
              const resolvedSubmittedVideo = scene.lastSubmittedVideo && (!scene.mediaJob?.submittedPrompt || scene.mediaJob.submittedPrompt === scene.lastSubmittedVideo.prompt)
                ? scene.lastSubmittedVideo
                : resolveLastSubmittedSceneVideo({
                    media: scene.media as Record<string, unknown> | undefined,
                    jobs: candidateVideoJobs,
                    fallbackMediaGeneration: (scene.mediaGeneration || scene.media_generation) as Record<string, unknown> | undefined,
                  });
              const submittedVideoPrompt = resolvedSubmittedVideo?.prompt || "";
              const submittedVideoModelLabel = resolvedSubmittedVideo
                ? submittedVideoModelDisplayName({
                    model: resolvedSubmittedVideo.model,
                    provider: resolvedSubmittedVideo.provider,
                    catalogModels: mediaCatalog?.videoModels,
                  })
                : "";
              const videoPromptPreview = sceneVideoPromptPreviews[scene.id];
              const sceneApproved = sceneReviewStatus(scene) === "approved";
              const approvingScene = approvingSceneIds.has(scene.id);
              if (sceneApproved && !expandedApprovedSceneIds.has(scene.id)) {
                return <Fragment key={`${scene.chunkId}-${scene.id}`}>
                  <div role="row" className="ai-drama-scene-table-row ai-drama-scene-table-item ai-drama-scene-approved-row">
                    <span className="ai-drama-scene-table-cell" role="cell"><strong>{sceneNumberLabel(scene)}</strong></span>
                    <span className="ai-drama-scene-table-cell ai-drama-scene-approved-badge" role="cell">✓ Đã duyệt</span>
                    <span className="ai-drama-scene-table-cell ai-drama-scene-approved-meta" role="cell">{sceneDuration}s · {dialogueSegments.length} thoại{scene.media?.kind === "video" && scene.media.status === "ready" ? " · có video" : ""}</span>
                    <span className="ai-drama-scene-table-cell ai-drama-scene-approved-actions" role="cell">
                      <button type="button" className="secondary-button compact" onClick={() => setExpandedApprovedSceneIds((current) => new Set(current).add(scene.id))}>Mở rộng</button>
                      <button type="button" className="text-button" onClick={() => void setSceneApproved(scene, false)} disabled={approvingScene} title="Bỏ duyệt để kiểm tra lại cảnh này">Bỏ duyệt</button>
                    </span>
                  </div>
                </Fragment>;
              }
              return <Fragment key={`${scene.chunkId}-${scene.id}`}>
                  <div role="row" className={`ai-drama-scene-table-row ai-drama-scene-table-item ${expanded ? "active" : ""}`}>
                  <span className="ai-drama-scene-table-cell ai-drama-scene-table-ident" role="cell"><strong>{sceneNumberLabel(scene)}</strong></span>
                  <span className="ai-drama-scene-table-cell ai-drama-timeline-cell" role="cell">
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                      <strong>{sceneTimeRange(scene)} · {Math.round((Number(scene.end_sec ?? scene.endSec) - Number(scene.start_sec ?? scene.startSec)) || 15)}s</strong>
                      {dialogueSegments.length > 0 && (
                        <button
                          type="button"
                          className="secondary-button compact"
                          style={{ padding: "2px 8px", minHeight: "24px", fontSize: "11px" }}
                          disabled={ttsRunning || Boolean(dialogueSavingSceneId) || Boolean(dialogueOptimizingSceneId) || Boolean(dialogueOptimizingSegmentKey) || Boolean(dialogueSyncingSceneId)}
                          title="AI tối ưu toàn bộ lời thoại & timecode của cảnh này"
                          onClick={(event) => {
                            event.stopPropagation();
                            void optimizeSceneDialogueTimeline(scene);
                          }}
                        >
                          <Icon name={dialogueOptimizingSceneId === scene.id ? "clock" : "spark"} size={12} /> {dialogueOptimizingSceneId === scene.id ? "Đang tối ưu…" : "Tối ưu cảnh"}
                        </button>
                      )}
                    </div>
                    {sceneTimelineRows(scene, dialogueSegments).map((row, index) => {
                      if (row.kind !== "dialogue" || !row.segment) {
                        return <span className="ai-drama-timeline-gap" key={`gap-${scene.id}-${index}`}><b>{row.startSec.toFixed(1)}–{row.endSec.toFixed(1)}s · Không thoại</b></span>;
                      }
                      const segment = row.segment;
                      const cueDurationSec = Math.max(0.01, row.endSec - row.startSec);
                      const originalRate = evaluateDialogueSpeechRate(segment.text, cueDurationSec, project.language);
                      const translatedText = segment.translations?.[dialogueTranslationLanguage] || "";
                      const translatedRate = evaluateDialogueSpeechRate(translatedText, cueDurationSec, dialogueTranslationLanguage);
                      const rateWarning = originalRate.isOverLimit || translatedRate.isOverLimit;
                      const renderRateBadge = (evalResult: typeof originalRate) => {
                        if (!evalResult.isOverLimit) return null;
                        const rateLabel = evalResult.rate.toFixed(1) === evalResult.maxRate.toFixed(1)
                          ? evalResult.rate.toFixed(2)
                          : evalResult.rate.toFixed(1);
                        return <em className="ai-drama-rate-warning-badge" role="status" title={`${evalResult.units} ${evalResult.unitLabel} trong ${cueDurationSec.toFixed(1)}s (ngưỡng đọc thành tiếng tối đa <= ${evalResult.maxRate} ${evalResult.unitLabel}/s)`}>Vượt ngưỡng · {rateLabel}/{evalResult.maxRate} {evalResult.unitLabel}/s</em>;
                      };
                      return <span className={`ai-drama-timeline-cue${rateWarning ? " is-rate-warning" : ""}`} key={segment.id}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                          <b>{row.startSec.toFixed(1)}–{row.endSec.toFixed(1)}s · {segment.speakerName || (segment.speakerCharacterId ? charactersById.get(segment.speakerCharacterId)?.name : undefined) || "Narrator"}</b>
                          <button
                            type="button"
                            className="secondary-button compact"
                            style={{ padding: "2px 6px", minHeight: "24px", lineHeight: 1 }}
                            aria-label={`AI tối ưu đoạn thoại ${sceneNumberLabel(scene)} câu ${index + 1}`}
                            title="AI tối ưu riêng đoạn thoại này cho vừa ngưỡng từ/giây & chuẩn phát âm"
                            disabled={ttsRunning || Boolean(dialogueSavingSceneId) || Boolean(dialogueOptimizingSceneId) || Boolean(dialogueOptimizingSegmentKey) || Boolean(dialogueSyncingSceneId)}
                            onClick={(event) => {
                              event.stopPropagation();
                              void optimizeSingleDialogueSegment(scene, segment);
                            }}
                          >
                            <Icon name={dialogueOptimizingSegmentKey === `${scene.id}:${segment.id}` ? "clock" : "spark"} size={13} />
                          </button>
                        </div>
                        <label className={`ai-drama-timeline-edit${originalRate.isOverLimit ? " is-rate-warning" : ""}`}>
                          <span className="ai-drama-timeline-edit-head">
                            <span>Lời thoại · tự lưu khi rời ô</span>
                            {renderRateBadge(originalRate)}
                          </span>
                          <textarea rows={1} maxLength={2000} aria-label={`Sửa lời thoại ${sceneNumberLabel(scene)} câu ${index + 1}`} value={segment.text} disabled={ttsRunning || dialogueSavingSceneId !== ""} onChange={(event) => updateDialogueDraft(scene.id, (items) => items.map((item) => item.id === segment.id ? { ...item, text: event.target.value, audio: undefined, translations: undefined, translatedAudio: undefined } : item))} onBlur={(event) => { if (event.relatedTarget && event.currentTarget.closest(".ai-drama-timeline-cue")?.contains(event.relatedTarget as Node)) return; void saveDialogueSegments(scene, false); }} />
                        </label>
                        <label className={`ai-drama-timeline-edit${translatedRate.isOverLimit ? " is-rate-warning" : ""}`}>
                          <span className="ai-drama-timeline-edit-head">
                            <span>{voiceLanguageLabel(dialogueTranslationLanguage)} · tự lưu khi rời ô</span>
                            {renderRateBadge(translatedRate)}
                          </span>
                          <textarea rows={1} maxLength={2000} aria-label={`Sửa bản dịch ${voiceLanguageLabel(dialogueTranslationLanguage)} ${sceneNumberLabel(scene)} câu ${index + 1}`} placeholder="Nhập hoặc dịch lời thoại…" value={translatedText} disabled={ttsRunning || dialogueSavingSceneId !== ""} onChange={(event) => updateDialogueDraft(scene.id, (items) => items.map((item) => {
                            if (item.id !== segment.id) return item;
                            const translations = { ...(item.translations || {}), [dialogueTranslationLanguage]: event.target.value };
                            const translatedAudio = { ...(item.translatedAudio || {}) };
                            delete translatedAudio[dialogueTranslationLanguage];
                            return { ...item, translations, translatedAudio };
                          }))} onBlur={(event) => { if (event.relatedTarget && event.currentTarget.closest(".ai-drama-timeline-cue")?.contains(event.relatedTarget as Node)) return; void saveDialogueSegments(scene, false); }} />
                        </label>
                      </span>;
                    })}
                  </span>
                  <div className="ai-drama-scene-table-cell ai-drama-image-cell" role="cell">
                    {sceneReferenceImageUrl ? <button className="ai-drama-scene-image-preview" type="button" onClick={() => setSceneImagePreview(scene)} aria-label={`Xem ảnh ${sceneNumberLabel(scene)}`} title={`Xem ảnh ${sceneNumberLabel(scene)}`}><img src={`${sceneReferenceImageUrl}${sceneReferenceImageUrl.includes("?") ? "&" : "?"}thumbnail=1`} alt={`Ảnh ${sceneNumberLabel(scene)}`} loading="lazy" decoding="async" /></button> : <span className="ai-drama-scene-thumb ai-drama-scene-thumb-empty"><Icon name="scene" size={16} /></span>}
                    {sceneReferenceImage?.status === "ready" && sceneReferenceImage.stale === true && <small className="scene-stale-reference-note" role="status">Ảnh đã cũ · video vẫn dùng ảnh này</small>}
                    <small className="ai-drama-scene-image-prompt">{sceneImagePrompt || "Chưa có prompt tạo ảnh"}</small>
                    {mediaJobActive && scene.mediaJob?.kind === "image" && <small className="scene-media-job-status" role="status">{mediaJobLabel}</small>}
                    {scene.mediaJob?.status === "failed" && scene.mediaJob.kind === "image" && <small className="scene-media-job-status error" role="status">{canRecoverProviderJob ? providerJobRecoveryMessage : mediaJobLabel}</small>}
                    {renderDramaSceneReferencePicker(scene, "ảnh")}
                    <div className="ai-drama-icon-actions" onClick={(event) => event.stopPropagation()}>
                      <button type="button" title="Tạo ảnh cảnh" onClick={() => void generateSceneImage(scene)} disabled={mediaBusy || batchMediaBusy || videoQueueRunning || scriptBlocksIndependentTasks || ttsRunning}><Icon name="spark" size={14} /></button>
                      {scene.sceneIndex > 0 && (() => {
                        const prevScene = scenes.find((item) => item.sceneIndex === scene.sceneIndex - 1);
                        const prevHasVideo = prevScene?.media?.kind === "video" && prevScene.media.status === "ready";
                        return prevHasVideo ? <button type="button" title={`Lấy frame cuối video ${prevScene ? sceneNumberLabel(prevScene) : "cảnh trước"} làm ảnh mở đầu (1 ảnh)`} onClick={() => void extractLastFrameFromPreviousScene(scene, prevScene?.id)} disabled={mediaBusy || Boolean(extractingLastFrameSceneId)}><Icon name={extractingLastFrameSceneId === scene.id ? "clock" : "link"} size={14} /></button> : null;
                      })()}
                      <button type="button" title="Upload ảnh hoặc video" onClick={() => chooseDramaSceneUpload(scene)} disabled={mediaBusy}><Icon name="upload" size={14} /></button>
                      <button type="button" title={expanded ? "Thu gọn thông tin cảnh" : "Chỉnh ảnh tham chiếu"} onClick={() => { setSelectedSceneId(scene.id); setExpandedDramaSceneId((current) => current === scene.id ? "" : scene.id); }}><Icon name="image" size={14} /></button>
                      {scene.media?.status === "ready" && <button type="button" title="Xóa media cảnh" onClick={async () => { await fetch(`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/media`, { method: "DELETE" }); await loadScenes(); }}><Icon name="trash" size={14} /></button>}
                      {sceneImageCreatedInfo && (
                        <span className="ai-drama-scene-image-date" title={sceneImageCreatedInfo.title}>
                          {sceneImageCreatedInfo.label}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="ai-drama-scene-table-cell ai-drama-video-prompt-cell" role="cell">
                    <ExpandableVideoPrompt text={sceneVideoPrompt} />
                    {mediaJobActive && scene.mediaJob?.kind === "video" && <small className="scene-media-job-status" role="status">{mediaJobLabel}</small>}
                    {scene.mediaJob?.status === "failed" && scene.mediaJob.kind === "video" && <small className="scene-media-job-status error" role="status">{canRecoverProviderJob ? providerJobRecoveryMessage : mediaJobLabel}</small>}
                    <div className="ai-drama-video-dialogue-summary">
                      <b>Lời thoại gửi kèm API · {dialogueSegments.length} lượt</b>
                      {dialogueSegments.length ? dialogueSegments.map((segment) => {
                        const speaker = segment.speakerName || (segment.speakerCharacterId ? charactersById.get(segment.speakerCharacterId)?.name : undefined) || "Narrator";
                        const startSec = Math.max(0, segment.startMs / 1000);
                        const endSec = Math.min(sceneDuration, Math.max(startSec + 0.1, (segment.endMs ?? (segment.startMs + estimateDialogueDurationMs(segment.text))) / 1000));
                        return <span key={segment.id}><strong>{startSec.toFixed(1)}–{endSec.toFixed(1)}s · {speaker}:</strong> {segment.text}</span>;
                      }) : <span>Không có lượt thoại trong timeline; prompt API sẽ chỉ hướng dẫn không phát sinh lời thoại.</span>}
                    </div>
                    <div className="ai-drama-api-video-prompt">
                      <div className="ai-drama-api-video-prompt-head">
                        <details className="ai-drama-api-video-prompt-details" onToggle={(event) => {
                          if (!event.currentTarget.open) return;
                          if (scenePromptsChanged) {
                            sceneVideoPromptPreviewRequestIds.current[scene.id] = (sceneVideoPromptPreviewRequestIds.current[scene.id] || 0) + 1;
                            setSceneVideoPromptPreviews((current) => ({ ...current, [scene.id]: { error: "Prompt cảnh đang có thay đổi chưa lưu. Hãy bấm ‘Lưu prompt cảnh’ rồi mở lại phần xem trước." } }));
                            return;
                          }
                          void loadSceneVideoPromptPreview(scene, videoGenerationSettingsForScene(scene));
                        }}>
                          <summary>Xem prompt gửi API{videoPromptPreview?.result ? ` · ${videoPromptPreview.result.promptLength.toLocaleString("vi-VN")} ký tự` : ""}</summary>
                          {videoPromptPreview?.loading && <small role="status">Đang dựng prompt theo cấu hình và nội dung đã lưu… không gửi job tạo video.</small>}
                          {videoPromptPreview?.error && <small className="scene-media-job-status error" role="alert">{videoPromptPreview.error}</small>}
                          {videoPromptPreview?.result && <>
                            <small className="ai-drama-video-preview-meta">Bản xem trước · {videoPromptPreview.result.provider} · {videoPromptPreview.result.model} · {videoPromptPreview.result.promptLength.toLocaleString("vi-VN")} ký tự · {videoPromptPreview.result.dialogueCueCount} lượt thoại{videoPromptPreview.result.preflight ? ` · ${videoPromptPreview.result.preflight.referenceCount}/${videoPromptPreview.result.preflight.referenceLimit} ảnh tham chiếu` : ""}{videoPromptPreview.result.dialogueCueCount > 0 && !videoPromptPreview.result.dialogueIncluded ? " · cảnh báo: cue thoại chưa nằm trong payload do giới hạn prompt" : ""}</small>
                            {videoPromptPreview.result.preflight?.errors.map((issue) => <small key={issue.code} className="scene-media-job-status error" role="alert">⛔ {issue.message}</small>)}
                            {videoPromptPreview.result.preflight?.warnings.map((issue) => <small key={issue.code} className="scene-stale-reference-note" role="status">⚠️ {issue.message}</small>)}
                            <pre>{videoPromptPreview.result.prompt}</pre>
                            {videoPromptPreview.result.compaction && <details className="video-prompt-compaction">
                              <summary>Từ/câu đã rút gọn và đề xuất xoá · áp dụng mọi dự án</summary>
                              <p>Tự động áp dụng khi dựng prompt gửi API theo giới hạn của model đang chọn: {videoPromptPreview.result.compaction.limit.toLocaleString("vi-VN")} ký tự. Nếu vượt giới hạn, hệ thống cắt phần cuối prompt; prompt cảnh đã lưu không bị sửa.</p>
                              <strong>Đã xoá/thay trong mẫu chung</strong>
                              <ul>{videoPromptPreview.result.compaction.templateEdits.map((edit, index) => <li key={index}><del>{edit.before}</del><br /><span>Thay bằng: {edit.after}</span><br /><small>{edit.reason}</small></li>)}</ul>
                              <strong>Thay đổi thực tế trong prompt cảnh này</strong>
                              {videoPromptPreview.result.compaction.sceneEdits?.length ? videoPromptPreview.result.compaction.sceneEdits.map((edit, index) => <details key={index}><summary>{edit.reason}</summary><p>Trước:</p><pre>{edit.before}</pre><p>Sau:</p><pre>{edit.after}</pre></details>) : <p>Không xoá/sửa mô tả cảnh; chỉ ghép hướng dẫn chung.</p>}
                              <strong>Nguyên tắc đang áp dụng</strong>
                              <ul>{videoPromptPreview.result.compaction.recommendations.map((note) => <li key={note}>{note}</li>)}</ul>
                              <strong>Bảo toàn nội dung</strong>
                              {videoPromptPreview.result.compaction.omittedSections.length ? <>{<p role="status">Các phần dưới không có trong payload; hãy kiểm tra vì có thể thiếu hướng dẫn phong cách/bối cảnh.</p>}<ul>{videoPromptPreview.result.compaction.omittedSections.map((text, index) => <li key={index}><del>{text}</del></li>)}</ul></> : <p>Không có phần nào bị bỏ ngoài việc cắt ký tự cuối nếu prompt vượt giới hạn của model.</p>}
                            </details>}

                          </>}
                        </details>
                        <div className="ai-drama-api-video-copy-actions">
                          <button type="button" className="secondary-button compact ai-drama-api-video-copy" title={scenePromptsChanged ? "Lưu prompt cảnh trước khi sao chép" : "Sao chép prompt gửi API"} aria-label={`Copy prompt gửi API ${sceneNumberLabel(scene)}`} disabled={scenePromptsChanged || videoPromptPreview?.loading || copyingSceneVideoPromptId === scene.id || copyingSceneVideoReferencesId === scene.id} onClick={() => void copySceneVideoPrompt(scene, videoGenerationSettingsForScene(scene))}>
                            <Icon name="copy" size={12} />{copyingSceneVideoPromptId === scene.id ? "Đang copy…" : copiedSceneVideoPromptId === scene.id ? "Đã copy" : "Copy prompt"}
                          </button>
                          <button type="button" className="secondary-button compact ai-drama-api-video-copy" title="Copy từng ảnh: chuyển sang Seedance nhấn ⌘V/Ctrl+V, rồi quay lại bấm nút để copy ảnh tiếp theo." aria-label={`Copy ảnh tham chiếu video ${sceneNumberLabel(scene)}`} disabled={videoPromptPreview?.loading || copyingSceneVideoPromptId === scene.id || copyingSceneVideoReferencesId === scene.id} onPointerEnter={() => warmSceneVideoReferenceImages(scene, videoGenerationSettingsForScene(scene))} onFocus={() => warmSceneVideoReferenceImages(scene, videoGenerationSettingsForScene(scene))} onClick={() => void copySceneVideoReferenceImages(scene, videoGenerationSettingsForScene(scene))}>
                            <Icon name="image" size={12} />{copyingSceneVideoReferencesId === scene.id ? "Đang copy…" : copiedSceneVideoReferencesId === scene.id ? `Đã copy ${sceneVideoReferenceCopyProgress[scene.id]?.lastCopiedIndex || 1}/${sceneVideoReferenceCopyProgress[scene.id]?.total || "ảnh"}` : preparedSceneVideoReferencesId === scene.id ? `Copy ảnh 1/${sceneVideoReferenceCopyProgress[scene.id]?.total || "…"}` : sceneVideoReferenceCopyProgress[scene.id]?.complete ? `Copy lại ${sceneVideoReferenceCopyProgress[scene.id].total} ảnh` : sceneVideoReferenceCopyProgress[scene.id] ? `Copy ảnh ${sceneVideoReferenceCopyProgress[scene.id].nextIndex + 1}/${sceneVideoReferenceCopyProgress[scene.id].total}` : "Copy ảnh"}
                          </button>
                        </div>
                      </div>
                      {sceneVideoReferenceCopyNotice?.sceneId === scene.id && <small className="scene-media-job-status" role="status">{sceneVideoReferenceCopyNotice.text}</small>}
                    </div>
                    {submittedVideoPrompt && (
                      <LazySubmittedVideoPromptDetails
                        prompt={submittedVideoPrompt}
                        modelLabel={submittedVideoModelLabel}
                        completedAt={resolvedSubmittedVideo?.completedAt}
                        sceneVideoPrompt={sceneVideoPrompt}
                      />
                    )}
                    {scene.media?.kind === "video" && scene.media.status === "ready" && scene.previewUrl && <div className="ai-drama-scene-video-preview">
                      {scene.media.stale === true && <small className="scene-stale-reference-note" role="status">Đang giữ video trước đó · có thể ghép ngay hoặc bấm Tạo lại nếu muốn cập nhật</small>}
                      <LazySceneVideoPreview
                        src={scene.previewUrl}
                        durationSec={Number(scene.media?.durationSec) > 0 ? Math.round(Number(scene.media?.durationSec)) : sceneDuration}
                        label={`Video ${sceneNumberLabel(scene)}`}
                        beforeToggle={(
                          <>
                            <a href={scene.previewUrl} target="_blank" rel="noreferrer">Mở video ↗</a>
                            <LocalFileButton url={scene.previewUrl} title="Hiển thị file video trên máy">Mở file</LocalFileButton>
                          </>
                        )}
                        afterToggle={(
                          <button
                            type="button"
                            className={`ai-drama-scene-approve-button${sceneApproved ? " approved" : ""}`}
                            aria-pressed={sceneApproved}
                            aria-label={sceneApproved ? `Thu gọn cảnh ${sceneNumberLabel(scene)} đã duyệt` : `Duyệt cảnh ${sceneNumberLabel(scene)} và ẩn khỏi danh sách cần kiểm tra`}
                            title={sceneApproved ? "Cảnh đã duyệt — bấm để thu gọn lại" : "Duyệt cảnh này: cảnh được thu gọn (hoặc ẩn nếu bật “Ẩn cảnh đã duyệt”)"}
                            disabled={approvingScene}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (sceneApproved) setExpandedApprovedSceneIds((current) => { const next = new Set(current); next.delete(scene.id); return next; });
                              else void setSceneApproved(scene, true);
                            }}
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></svg>
                            <span>{sceneApproved ? "Đã duyệt" : "Duyệt"}</span>
                          </button>
                        )}
                      />
                    </div>}
                    <div className="ai-drama-video-reference-row" onClick={(event) => event.stopPropagation()}>
                      {renderDramaSceneReferencePicker(scene, "video")}
                      <div className="ai-drama-scene-media-actions">
                        {mediaJobActive && scene.mediaJob?.kind === "video" && sceneGeneratingKind !== "video"
                          ? <button type="button" className="secondary-button compact cancel-action-button" title="Huỷ tác vụ tạo video đang chạy cho cảnh này" onClick={() => void cancelSceneVideoJobs([scene.id])} disabled={Boolean(cancellingVideoSceneIds[scene.id]) || batchCancellingVideos}><Icon name="close" size={13} />{cancellingVideoSceneIds[scene.id] ? " Đang huỷ…" : " Huỷ tạo video"}</button>
                          : <button type="button" className="primary-button compact" title={sceneGeneratingKind === "video" ? "Đang xếp job tạo video…" : mediaJobActive && scene.mediaJob?.kind === "video" ? mediaJobLabel : hasReadyVideo ? "Tạo lại video đã hoàn thành" : "Tạo video"} onClick={() => void generateSceneVideo(scene)} disabled={batchSeedanceHiddenSelected || mediaBusy || batchMediaBusy || videoQueueRunning || scriptBlocksIndependentTasks || ttsRunning || Boolean(dialogueTtsBatchProgress) || Boolean(dialogueTranslationSceneId) || Boolean(dialogueTranslationBatchProgress)}><Icon name="play" size={13} />{sceneGeneratingKind === "video" ? " Đang xếp…" : mediaJobActive && scene.mediaJob?.kind === "video" ? scene.mediaJob.status === "queued" ? " Đang chờ…" : "Đang tạo…" : hasReadyVideo ? " Tạo lại" : " Tạo video"}</button>}
                        <button type="button" className="secondary-button compact" title={missingTranslation ? `Dịch thoại sang ${voiceLanguageLabel(dialogueTranslationLanguage)} trước` : `Tạo voice ${voiceLanguageLabel(dialogueTranslationLanguage)} cho cảnh`} onClick={() => void generateSceneTts(scene, Boolean(dialogueSegments.length && readyTranslatedLineCount === dialogueSegments.length), dialogueTranslationLanguage)} disabled={!dialogueSegments.length || missingTranslation || missingLineVoice || ttsRunning || renderRunning || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || Boolean(generatingSceneId) || Boolean(dialogueTtsBatchProgress) || dialogueSavingSceneId === scene.id || Boolean(dialogueTranslationSceneId) || Boolean(dialogueTranslationBatchProgress)}>
                          {ttsRunning && ttsSceneId === scene.id ? "Đang tạo voice…" : readyTranslatedLineCount === dialogueSegments.length && dialogueSegments.length ? "Tạo lại voice" : "Tạo voice"}
                        </button>
                        <button type="button" className="secondary-button compact" title="Upload video MP4 cho cảnh; file từ 50 MiB sẽ tự chia thành các phần 50 MiB" onClick={() => chooseDramaSceneUpload(scene, true)} disabled={mediaBusy || batchMediaBusy || videoQueueRunning || renderRunning || Boolean(generatingSceneId)}><Icon name="upload" size={13} /> {sceneUploadProgress?.sceneId === scene.id ? sceneUploadProgress.text : "Upload video"}</button>
                      </div>
                    </div>
                  </div>
                </div>
                {expanded && <div className="ai-drama-scene-expanded-row" role="row"><div className="ai-drama-scene-expanded" role="cell" aria-colspan={4}>
                  <div className="ai-drama-scene-expanded-heading"><div><span>{sceneNumberLabel(scene)} · {scene.chunkId} · {sceneDuration}s</span><h4>Prompt và timeline cảnh</h4></div><span className="ai-drama-media-state">{mediaBusy ? mediaJobLabel || `Đang xếp ${sceneGeneratingKind === "image" ? "ảnh" : "video"}…` : mediaKind}</span></div>
                  <div className="ai-drama-scene-actions ai-drama-scene-expanded-actions">
                    {needsDialogueExtraction && <button className="secondary-button compact" type="button" onClick={() => void extractSceneDialogue(scene)} disabled={Boolean(dialogueExtractingSceneId) || Boolean(dialogueExtractBatchProgress) || ttsRunning || renderRunning || isRunning || Boolean(runningScriptChunkId)}>{dialogueExtractingSceneId === scene.id ? "AI đang hoàn thiện…" : "AI tách thoại & bổ sung chi tiết"}</button>}
                    <button className="secondary-button compact" type="button" onClick={() => void generateSceneImage(scene)} disabled={mediaBusy || batchMediaBusy || sceneMediaSettingsSaving || videoQueueRunning || scriptBlocksIndependentTasks || ttsRunning}>{mediaBusy && scene.mediaJob?.kind === "image" ? scene.mediaJob.status === "queued" ? "Đang chờ ảnh…" : "Đang tạo ảnh…" : sceneGeneratingKind === "image" ? "Đang xếp ảnh…" : "Tạo ảnh"}</button>
                    {mediaJobActive && scene.mediaJob?.kind === "image" && <button className="secondary-button compact cancel-action-button" type="button" onClick={() => void cancelSceneImageJobs([scene.id])} disabled={Boolean(cancellingImageSceneIds[scene.id]) || batchCancellingImages}><Icon name="close" size={13} />{cancellingImageSceneIds[scene.id] ? "Đang huỷ…" : "Huỷ tạo ảnh"}</button>}
                    <button className="primary-button compact" type="button" onClick={() => void generateSceneVideo(scene)} disabled={batchSeedanceHiddenSelected || mediaBusy || batchMediaBusy || sceneMediaSettingsSaving || videoQueueRunning || scriptBlocksIndependentTasks || ttsRunning}>{mediaBusy && scene.mediaJob?.kind === "video" ? scene.mediaJob.status === "queued" ? "Đang chờ video…" : "Đang tạo video…" : sceneGeneratingKind === "video" ? "Đang xếp video…" : hasReadyVideo ? "Tạo lại video" : "Tạo video"}</button>
                    {mediaJobActive && scene.mediaJob?.kind === "video" && <button className="secondary-button compact cancel-action-button" type="button" onClick={() => void cancelSceneVideoJobs([scene.id])} disabled={Boolean(cancellingVideoSceneIds[scene.id]) || batchCancellingVideos}><Icon name="close" size={13} />{cancellingVideoSceneIds[scene.id] ? "Đang huỷ…" : "Huỷ tạo video"}</button>}
                  </div>
                  <section className="ai-drama-prompt-editor" aria-label={`Prompt tạo media cho ${sceneNumberLabel(scene)}`}>
                    <div className="ai-drama-prompt-editor-heading"><strong>Prompt chi tiết cho cảnh</strong><span>Ảnh · video · {sceneDuration} giây</span></div>
                    <label><span>Prompt tạo ảnh</span><textarea value={scenePromptDraft.imagePrompt} maxLength={9000} rows={6} onChange={(event) => updateScenePromptDraft(scene, "imagePrompt", event.target.value)} aria-label={`Prompt tạo ảnh ${sceneNumberLabel(scene)}`} placeholder="Chủ thể, hành động, cảm xúc, bố cục, góc máy, ánh sáng, mood và style…" /></label>
                    <label><span>Prompt tạo video theo timeline</span><textarea value={scenePromptDraft.videoPrompt} maxLength={4500} rows={9} onChange={(event) => updateScenePromptDraft(scene, "videoPrompt", event.target.value)} aria-label={`Prompt tạo video ${sceneNumberLabel(scene)}`} placeholder="Chia timecode từ 0 đến hết cảnh; mô tả camera, blocking, acting và gắn nguyên văn thoại đúng nhân vật…" /></label>
                    <div className="ai-drama-prompt-editor-footer"><small>{scenePromptDraft.videoPrompt.length.toLocaleString("vi-VN")} / 4.500 ký tự</small><button className="secondary-button compact" type="button" onClick={() => void saveScenePrompts(scene)} disabled={!scenePromptsChanged || Boolean(scenePromptSavingId) || renderRunning || videoQueueRunning || batchMediaBusy || Boolean(generatingSceneId) || !scenePromptDraft.imagePrompt.trim() || !scenePromptDraft.videoPrompt.trim()}>{scenePromptSavingId === scene.id ? "Đang lưu…" : "Lưu prompt cảnh"}</button></div>
                  </section>
                  <details className="ai-drama-dialogue-editor" open>
                    <summary><strong>Timeline thoại · {dialogueSegments.length} lượt</strong><span>{needsDialogueExtraction ? "Chưa tách từ kịch bản cũ" : "Theo timeline cảnh"} · 0–{sceneDurationSeconds(scene)} giây</span></summary>
                    <div className="ai-drama-dialogue-content">
                      <div className="ai-drama-timeline-overview" aria-label="Phân bổ thời gian cảnh">
                        {sceneTimelineRows(scene, dialogueSegments).map((row, index) => row.kind === "dialogue" && row.segment
                          ? <span className="dialogue" key={`overview-${row.segment.id}`} style={{ flexGrow: Math.max(1, row.endSec - row.startSec) }}><b>{row.startSec.toFixed(1)}–{row.endSec.toFixed(1)}s</b><small>{row.segment.speakerName || characterProfiles.find((item) => item.id === row.segment?.speakerCharacterId)?.name || "Narrator"}</small></span>
                          : <span className="gap" key={`overview-gap-${scene.id}-${index}`} style={{ flexGrow: Math.max(1, row.endSec - row.startSec) }}><b>{row.startSec.toFixed(1)}–{row.endSec.toFixed(1)}s</b><small>Không thoại</small></span>)}
                      </div>
                      {dialogueSegments.length ? <div className="ai-drama-dialogue-list">
                        {dialogueSegments.map((segment, index) => {
                          const durationMs = Number(segment.audio?.durationMs) || 0;
                          const targetDurationMs = segment.endMs === undefined ? undefined : segment.endMs - segment.startMs;
                          const overrunMs = targetDurationMs === undefined || !durationMs ? 0 : Math.max(0, durationMs - targetDurationMs - 150);
                          return <article className="ai-drama-dialogue-line" key={segment.id}>
                            <div className="ai-drama-dialogue-line-heading"><strong>Câu {index + 1}</strong><span>{secondsInput(segment.startMs)}–{secondsInput(segment.endMs ?? segment.startMs + estimateDialogueDurationMs(segment.text))} giây</span><button type="button" className="text-button" onClick={() => updateDialogueDraft(scene.id, (items) => items.filter((item) => item.id !== segment.id))} disabled={ttsRunning || dialogueSavingSceneId === scene.id}>Xóa</button></div>
                            <div className="ai-drama-dialogue-line-fields">
                              <label>Nhân vật<select value={segment.speakerCharacterId || ""} onChange={(event) => {
                                const selected = characterProfiles.find((character) => character.id === event.target.value);
                                updateDialogueDraft(scene.id, (items) => items.map((item) => item.id === segment.id ? { ...item, speakerCharacterId: selected?.id || undefined, speakerName: selected?.name || "NARRATOR", audio: undefined, translatedAudio: undefined, ...(selected?.id && item.addresseeCharacterId === selected.id ? { addresseeKind: "" as DialogueSegment["addresseeKind"], addresseeCharacterId: "", addresseeName: "" } : {}) } : item));
                              }} disabled={ttsRunning || dialogueSavingSceneId === scene.id}>
                                <option value="">Narrator / voice mặc định</option>
                                {characterProfiles.map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}
                              </select></label>
                              <label title="Người mà câu thoại hướng tới. Dùng để khoá ánh nhìn của người nói trong video.">Nói với<select value={segment.addresseeKind === "character" && segment.addresseeCharacterId ? `char:${segment.addresseeCharacterId}` : segment.addresseeKind || ""} onChange={(event) => {
                                const value = event.target.value;
                                const cleared = { addresseeKind: "" as DialogueSegment["addresseeKind"], addresseeCharacterId: "", addresseeName: "" };
                                const patch = value === "" ? cleared
                                  : value === "none" || value === "camera" || value === "group" ? { ...cleared, addresseeKind: value as DialogueSegment["addresseeKind"] }
                                    : value === "other" ? { ...cleared, addresseeKind: "other" as DialogueSegment["addresseeKind"], addresseeName: segment.addresseeKind === "other" ? segment.addresseeName || "" : "" }
                                      : { addresseeKind: "character" as DialogueSegment["addresseeKind"], addresseeCharacterId: value.slice(5), addresseeName: characterProfiles.find((character) => character.id === value.slice(5))?.name || "" };
                                updateDialogueDraft(scene.id, (items) => items.map((item) => item.id === segment.id ? { ...item, ...patch } : item));
                              }} disabled={ttsRunning || dialogueSavingSceneId === scene.id}>
                                <option value="">Tự động</option>
                                {characterProfiles.filter((character) => character.id !== segment.speakerCharacterId).map((character) => <option key={character.id} value={`char:${character.id}`}>{character.name}</option>)}
                                <option value="group">Cả nhóm</option>
                                <option value="camera">Nhìn camera</option>
                                <option value="none">Không ai (độc thoại / nội tâm)</option>
                                <option value="other">Ngoài khung / vật / điện thoại…</option>
                              </select></label>
                              {segment.addresseeKind === "other" && <label>Tên người/vật<input type="text" maxLength={120} placeholder="VD: mẹ (trong điện thoại), con mèo" value={segment.addresseeName || ""} onChange={(event) => updateDialogueDraft(scene.id, (items) => items.map((item) => item.id === segment.id ? { ...item, addresseeName: event.target.value } : item))} disabled={ttsRunning || dialogueSavingSceneId === scene.id} /></label>}
                              <label>Bắt đầu (giây)<input type="number" min="0" max={Math.max(0, sceneDurationSeconds(scene) - 0.1)} step="0.05" value={secondsInput(segment.startMs)} onChange={(event) => updateDialogueDraft(scene.id, (items) => items.map((item) => item.id === segment.id ? { ...item, startMs: Math.round(Math.max(0, Math.min(sceneDurationSeconds(scene) * 1000 - 100, (Number(event.target.value) || 0) * 1000))) } : item))} disabled={ttsRunning || dialogueSavingSceneId === scene.id} /></label>
                              <label>Kết thúc (giây)<input type="number" min={secondsInput(segment.startMs + 100)} max={sceneDurationSeconds(scene)} step="0.05" placeholder="Theo audio" value={secondsInput(segment.endMs)} onChange={(event) => updateDialogueDraft(scene.id, (items) => items.map((item) => {
                                if (item.id !== segment.id) return item;
                                const endMs = event.target.value === "" ? undefined : Math.round(Math.max(item.startMs + 100, Math.min(sceneDurationSeconds(scene) * 1000, Number(event.target.value) * 1000)));
                                if (endMs === undefined) {
                                  const rest = { ...item };
                                  delete rest.endMs;
                                  return rest;
                                }
                                return { ...item, endMs };
                              }))} disabled={ttsRunning || dialogueSavingSceneId === scene.id} /></label>
                            </div>
                            <textarea value={segment.text} rows={2} maxLength={2000} aria-label={`Lời thoại câu ${index + 1}`} onChange={(event) => updateDialogueDraft(scene.id, (items) => items.map((item) => {
                              if (item.id !== segment.id) return item;
                              return { ...item, text: event.target.value, audio: undefined, translations: undefined, translatedAudio: undefined };
                            }))} disabled={ttsRunning || dialogueSavingSceneId === scene.id} />
                            <div className="ai-drama-dialogue-translation">
                              <label><span>{voiceLanguageLabel(dialogueTranslationLanguage)}</span><textarea value={segment.translations?.[dialogueTranslationLanguage] || ""} rows={2} maxLength={2000} aria-label={`Bản dịch ${voiceLanguageLabel(dialogueTranslationLanguage)} câu ${index + 1}`} placeholder="Bản dịch lời thoại sẽ hiện ở đây" onChange={(event) => updateDialogueDraft(scene.id, (items) => items.map((item) => {
                                if (item.id !== segment.id) return item;
                                const translations = { ...(item.translations || {}), [dialogueTranslationLanguage]: event.target.value };
                                const translatedAudio = { ...(item.translatedAudio || {}) };
                                delete translatedAudio[dialogueTranslationLanguage];
                                return { ...item, translations, translatedAudio };
                              }))} disabled={ttsRunning || dialogueSavingSceneId === scene.id} /></label>
                              {segment.translatedAudio?.[dialogueTranslationLanguage]?.localPath && <audio controls preload="none" src={`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/tts?segmentId=${encodeURIComponent(segment.id)}&language=${encodeURIComponent(dialogueTranslationLanguage)}`}>Trình duyệt không hỗ trợ phát audio.</audio>}
                            </div>
                            {overrunMs > 0 && <small className="ai-drama-dialogue-overrun">Audio dài hơn khoảng timecode {(overrunMs / 1000).toFixed(1)} giây; hãy nới cue hoặc dời câu sau.</small>}
                          </article>;
                        })}
                      </div> : <div className="ai-drama-empty compact"><strong>Cảnh chưa có câu thoại</strong><span>Thêm câu thủ công hoặc dán SRT theo timecode của riêng cảnh này.</span></div>}
                      <div className="ai-drama-dialogue-actions">
                        <button type="button" className="secondary-button compact" onClick={() => void syncSceneDialogueFromVideo(scene)} disabled={scene.media?.kind !== "video" || scene.media?.status !== "ready" || Boolean(dialogueSyncingSceneId) || Boolean(dialogueTranslationSceneId) || Boolean(dialogueTranslationBatchProgress) || Boolean(dialogueTtsBatchProgress) || ttsRunning || renderRunning || Boolean(dialogueSavingSceneId)} title={scene.media?.kind === "video" && scene.media?.status === "ready" ? "Dùng Whisper tách speech timestamps từ chính video AI của cảnh để căn lại timeline" : "Cần video AI sẵn sàng của cảnh này"}>{dialogueSyncingSceneId === scene.id ? "Đang tách SRT từ video…" : "Đồng bộ từ video AI"}</button>
                        <button type="button" className="secondary-button compact" onClick={() => void translateSceneDialogue(scene)} disabled={!dialogueSegments.length || Boolean(dialogueSyncingSceneId) || Boolean(dialogueTranslationSceneId) || Boolean(dialogueTranslationBatchProgress) || Boolean(dialogueTtsBatchProgress) || ttsRunning || renderRunning || dialogueSavingSceneId === scene.id}>{dialogueTranslationSceneId === scene.id ? "Đang dịch cảnh…" : `Dịch cảnh sang ${voiceLanguageLabel(dialogueTranslationLanguage)}`}</button>
                        <button type="button" className="secondary-button compact" onClick={() => void optimizeSceneDialogueTimeline(scene)} disabled={!dialogueSegments.length || ttsRunning || Boolean(dialogueSavingSceneId) || Boolean(dialogueOptimizingSceneId) || Boolean(dialogueSyncingSceneId)} title="AI viết lại lời thoại vừa ngưỡng từ/giây, chuyển số/giờ/% sang cách đọc đúng ngôn ngữ project, tách câu dài và giữ nhịp chống lặp">{dialogueOptimizingSceneId === scene.id ? "Đang tối ưu…" : "Tối ưu thoại"}</button>
                        <button type="button" className="secondary-button compact" onClick={() => addDialogueSegment(scene)} disabled={ttsRunning || dialogueSavingSceneId === scene.id || dialogueSyncingSceneId === scene.id}>Thêm câu</button>
                        <button type="button" className="secondary-button compact" onClick={() => void saveDialogueSegments(scene)} disabled={ttsRunning || dialogueSavingSceneId === scene.id || dialogueSyncingSceneId === scene.id}>{dialogueSavingSceneId === scene.id ? "Đang lưu…" : "Lưu timeline"}</button>
                      </div>
                      <details className="ai-drama-timeline-optional">
                        <summary>Voice & TTS tùy chọn<span>{readyLineCount}/{dialogueSegments.length} câu có audio</span></summary>
                        <div>
                          <button type="button" className="primary-button compact" onClick={() => void generateSceneTts(scene, dialogueSegments.length > 0 && readyLineCount === dialogueSegments.length)} disabled={!dialogueSegments.length || missingLineVoice || ttsRunning || renderRunning || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || Boolean(dialogueTtsBatchProgress) || Boolean(generatingSceneId) || dialogueSavingSceneId === scene.id || dialogueSyncingSceneId === scene.id}>{ttsRunning && ttsSceneId === scene.id ? "Đang tạo audio…" : readyLineCount === dialogueSegments.length && dialogueSegments.length ? "Tạo lại audio" : `Tạo TTS · ${dialogueSegments.length - readyLineCount} câu`}</button>
                          {sceneHasTts && <button type="button" className="secondary-button compact episode-delete-tts-button" onClick={() => void deleteChunkTts(scene.chunkId, project.chunks.findIndex((chunk) => chunk.id === scene.chunkId) + 1, scene.id)} disabled={Boolean(deletingTtsChunkId) || ttsRunning || renderRunning || isRunning || Boolean(runningScriptChunkId) || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || Boolean(generatingSceneId) || Boolean(dialogueTranslationSceneId) || Boolean(dialogueTranslationBatchProgress) || Boolean(dialogueTtsBatchProgress) || Boolean(dialogueSavingSceneId) || Boolean(dialogueSyncingSceneId)}>{deletingTtsChunkId === scene.chunkId ? "Đang xoá…" : "Xoá TTS cảnh"}</button>}
                          {missingLineVoice && <small>Gán voice trong hồ sơ nhân vật hoặc dùng voice mặc định của project.</small>}
                          {dialogueSegments.filter((segment) => segment.audio?.localPath).map((segment) => <label key={`audio-${segment.id}`}><span>{segment.speakerName || characterProfiles.find((character) => character.id === segment.speakerCharacterId)?.name || "Narrator"} · {segment.text}</span><audio controls preload="none" src={`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(scene.id)}/tts?segmentId=${encodeURIComponent(segment.id)}`}>Trình duyệt không hỗ trợ phát audio.</audio></label>)}
                        </div>
                      </details>
                      <details className="ai-drama-srt-import">
                        <summary>Dán SRT cho cảnh này</summary>
                        <textarea value={dialogueSrtDrafts[scene.id] || ""} onChange={(event) => setDialogueSrtDrafts((current) => ({ ...current, [scene.id]: event.target.value }))} rows={5} placeholder={"1\n00:00:02,400 --> 00:00:04,100\n[An] Đừng đi!\n\n2\n00:00:05,100 --> 00:00:07,300\n[Bình] Anh phải nói thật."} aria-label={`Dán SRT cho ${scene.id}`} />
                        <small>Timecode tính từ đầu cảnh, trong 0–{sceneDurationSeconds(scene)} giây. Có thể ghi [Tên nhân vật] trước lời thoại.</small>
                        <button type="button" className="secondary-button compact" onClick={() => void importDialogueSrt(scene)} disabled={ttsRunning || dialogueSavingSceneId === scene.id || dialogueSyncingSceneId === scene.id}>Nạp cue SRT vào timeline</button>
                      </details>
                    </div>
                  </details>
                </div></div>
                }
              </Fragment>;
            })}
            </div>
          </div>{scenePaginationBar}</>}
        </section>}
      </section>
  ) : null;

  return (
    <div className="project-dashboard">
      <section className="page-heading">
        <div><div className="eyebrow"><span className="eyebrow-dot" />PROJECT / {preset.shortLabel.toUpperCase()}</div><h1>{project.title}</h1></div>
        <div className="heading-actions">
          <StatusPill tone={project.status === "draft" ? "gray" : project.status === "needs_review" ? "red" : "orange"}>{project.status === "draft" ? "Bản nháp" : project.status === "needs_review" ? "Cần review" : "Đang xử lý"}</StatusPill>
          <Link className="secondary-button" href={`/projects/${project.slug}/settings`}><Icon name="sliders" size={15} />Tùy chỉnh</Link>
          <button className="secondary-button" type="button" onClick={() => setShowExtendEpisodes(true)} disabled={episodeExtensionBusy || project.scriptMode === "manual"} title={project.scriptMode === "manual" ? "Chưa hỗ trợ thêm khung tập cho project kịch bản thủ công." : episodeExtensionBusy ? "Đợi tác vụ hiện tại hoàn tất rồi thêm tập." : "Thêm khung tập trống để nhập JSON"}><Icon name="plus" size={15} />Thêm tập trống</button>
        </div>
      </section>

      <>

      <div className={`project-step-nav-bar${project.presetId === "ai-drama" ? " has-scene-ref-toggle" : ""}`}>
        <nav className="project-step-nav" aria-label="Các bước trong dự án">
          <a href="#source"><span>01</span>Nguồn</a>
          <a href="#episodes"><span>02</span>Tập & kịch bản</a>
          <a href="#scenes"><span>03</span>{project.presetId === "ai-drama" ? "Phim AI" : "Cảnh & media"}</a>
          {hasEpisodeScripts && <a href="#publishing-package"><span>04</span>Title & thumbnail</a>}
          <a href="#export"><span>{hasEpisodeScripts ? "05" : "04"}</span>QA & xuất</a>
        </nav>
        {project.presetId === "ai-drama" && (
          <>
            <label
              className={`project-step-nav-toggle${batchMediaSettings.videoUseSceneImageReference ? " active" : ""}${batchFlowFramesSelected || batchMediaBusy || videoQueueRunning ? " disabled" : ""}`}
              title={batchFlowFramesSelected ? "Chế độ Flow Frames bắt buộc dùng ảnh cảnh làm khung đầu." : "Bật/tắt dùng ảnh cảnh làm tham chiếu khi tạo video"}
            >
              <input
                type="checkbox"
                aria-label="Ảnh cảnh làm tham chiếu"
                checked={batchMediaSettings.videoUseSceneImageReference}
                disabled={batchFlowFramesSelected || batchMediaBusy || videoQueueRunning}
                onChange={(event) => updateBatchMediaSettings({ videoUseSceneImageReference: event.target.checked })}
              />
              <span>{batchFlowFramesSelected ? "Ảnh cảnh · bắt buộc (Frames)" : "Ảnh cảnh làm tham chiếu"}</span>
            </label>
            <label
              className={`project-step-nav-filter${sceneChunkFilter !== "all" ? " active" : ""}`}
              title="Lọc danh sách cảnh theo tập"
            >
              <span>Tập</span>
              <select
                aria-label="Chọn tập trên thanh điều hướng"
                value={sceneChunkFilter}
                onChange={(event) => setSceneChunkFilter(event.target.value)}
              >
                <option value="all">Tất cả tập</option>
                {sceneChunks.map((chunkId) => <option key={chunkId} value={chunkId}>{chunkId}</option>)}
              </select>
            </label>
          </>
        )}
      </div>
      <section className="project-meta-row">
        <div className="meta-chip"><Icon name="clock" size={16} /><span>{project.durationMinutes} phút</span></div>
        <div className="meta-chip"><Icon name="stack" size={16} /><span>{project.totalChunks} tập</span></div>
        <div className="meta-chip"><Icon name="play" size={16} /><span>Ngôn ngữ video · {voiceLanguageLabel(project.language)}</span></div>
        <div className="meta-chip"><Icon name="users" size={16} /><span>{project.voiceName || "OmniVoice mặc định"} · hồ sơ {voiceLanguageLabel(project.voiceLanguage || project.language)}</span></div>
      </section>

      <section className="hero-grid" id="source"><div className="progress-card panel-card"><div className="card-heading"><div><div className="section-kicker">TIẾN ĐỘ</div><h2>Tiến độ sản xuất</h2></div><StatusPill tone={project.completedScenes >= project.totalScenes ? "green" : "orange"}>{progress}%</StatusPill></div><div className="progress-main"><div className="progress-ring" style={{ background: `conic-gradient(#766ce8 0 ${progress}%, #efeff8 ${progress}% 100%)` }}><div className="ring-inner"><strong>{progress}<span>%</span></strong><small>hoàn tất</small></div></div><div className="progress-copy"><div className="progress-title">{project.completedScenes} <span>/ {project.totalScenes} cảnh</span></div><div className="progress-bar large"><span style={{ width: `${progress}%` }} /></div><div className="progress-foot"><span><span className="green-check"><Icon name="check" size={13} /></span>{project.completedChunks} / {project.totalChunks} gói đã xong</span><span>AI cần sửa: {project.aiReviewCount || sceneStats.ai_needs_changes} · Người dùng cần xử lý: {project.reviewCount}</span></div></div></div></div><div className="source-card panel-card"><div className="card-heading"><div><div className="section-kicker">NGUỒN</div><h2>{project.scriptMode === "manual" ? "Kịch bản đầu vào" : "Nguồn đầu vào"}</h2></div><span className="source-badge">{project.language.toUpperCase()}</span></div><label className="input-label">Video URL</label><div className="url-input-wrap"><Icon name="link" size={16} /><input value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} aria-label="Video URL" /><button onClick={saveSource}><Icon name="save" size={15} /></button></div><label className="input-label compact-label">{project.scriptMode === "manual" ? "Kịch bản thủ công" : "Transcript / brief"}</label><textarea className="source-textarea" value={sourceText} onChange={(event) => setSourceText(event.target.value)} placeholder={project.scriptMode === "manual" ? "Nhập kịch bản…" : "Nhập transcript hoặc brief…"} /><div className="source-foot"><span><span className="source-status-dot" />{project.sourceStatus === "ready" ? project.scriptMode === "manual" ? "Kịch bản đã lưu" : "Transcript đã sẵn sàng" : project.continuityContext ? `Continuity đã khóa đến ${project.continuityContext.chunkId}` : "Continuity sẽ được tạo sau chunk đầu tiên"}</span><button onClick={saveSource}>{sourceUrl.trim() && !sourceText.trim() && project.scriptMode !== "manual" ? "Lưu & lấy transcript" : project.scriptMode === "manual" ? "Lưu kịch bản" : "Lưu nguồn"} <Icon name="arrow" size={13} /></button></div><div className="provider-note"><span className="provider-mark">C</span><span>{project.scriptMode === "manual" ? "Script Studio · phân tích tùy chọn" : "Code Agent ·"} <strong>{project.scriptMode === "manual" ? (project.scriptModel === "gpt-6-luna" ? "Code Agent CLI" : project.scriptModel) : !project.scriptProvider || project.scriptProvider === "OpenAI Responses API" ? "Code Agent CLI" : project.scriptProvider}</strong></span></div></div></section>

      {project.presetId !== "ai-drama" && runMessage && <div className={`run-message ${runMessage.tone}`}><span><Icon name={runMessage.tone === "success" ? "check" : "alert"} size={13} /></span>{runMessage.text}</div>}

      <details className="config-overview panel-card">
        <summary>
          <span><strong>Cấu hình dự án</strong><small>Ảnh {imageModelDisplayName(mediaGeneration.imageModel)}{!projectMuseImageSelected && !projectFlowImageSelected ? ` · ${mediaGeneration.imageQuality}` : ""} · Video {mediaGeneration.videoProvider === "seedance" ? "Cấu hình tạm ẩn" : videoModelDisplayName(mediaGeneration.videoModel, mediaGeneration.videoProvider)} · {mediaGeneration.videoDurationMode === "scene" ? "thời lượng theo cảnh" : `${mediaGeneration.videoDurationSec}s cố định`}</small></span>
          <span className="config-overview-action">Xem / sửa</span>
        </summary>
        <div className="config-items">
          <div><small>Model ảnh</small><strong>{imageModelDisplayName(mediaGeneration.imageModel)}{!projectMuseImageSelected && !projectFlowImageSelected ? ` · ${mediaGeneration.imageQuality}${projectImageDetailLevels.length ? ` · ${IMAGE_DETAIL_LEVEL_LABELS[mediaGeneration.imageDetailLevel]}` : ""}` : ""}</strong></div>
          <div><small>Model video</small><strong>{videoModelDisplayName(mediaGeneration.videoModel, mediaGeneration.videoProvider)} · {mediaGeneration.videoQuality}</strong></div>
          <div><small>Thời lượng video</small><strong>{mediaGeneration.videoDurationMode === "scene" ? "Theo cảnh" : `${mediaGeneration.videoDurationSec}s cố định`}</strong></div>
          <div><small>Khung hình</small><strong>{project.aspectRatio}</strong></div>
          <div><small>Thể loại câu chuyện</small><strong>{contentGenresLabel(project.contentGenre, project.secondaryGenres)}</strong></div>
          <div><small>Bối cảnh thời đại</small><strong>{storySettingLabel(project.storySetting)}{project.settingNotes ? ` · ${project.settingNotes}` : ""}</strong></div>
          <div><small>Phong cách hình ảnh</small><strong>{project.imageStyle}</strong></div>
          <div><small>Nguồn media</small><strong>{mediaSourceLabel(project.mediaSource)}</strong></div>
          <div><small>Kịch bản</small><strong>{project.scriptMode === "manual" ? "Thủ công" : project.scriptModel === "gpt-6-luna" ? "Code Agent CLI" : `Code Agent · ${project.scriptModel}`}</strong></div>
        </div>
        <Link href={`/projects/${project.slug}/settings`} className="config-edit"><Icon name="sliders" size={14} />Mở cài đặt</Link>
      </details>

      <ShortDramaStudio project={project} sourceDirty={sourceText.trim() !== project.sourceText.trim()} />

      <section className="chunks-card panel-card" id="episodes">
        <div className="chunks-heading">
          <div><div className="section-kicker">TẬP</div><h2>Tập & kịch bản</h2></div>
          <div className="episode-heading-actions">
            <button className="primary-button compact" type="button" onClick={() => openEpisodeScriptEditor()} disabled={importingScripts || episodeExtensionBusy || !project.chunks.length} title="Nhập JSON scene-script.v1 riêng cho từng tập">
              <Icon name="file" size={14} />Nhập JSON từng tập
            </button>
            <button className="secondary-button compact" type="button" onClick={() => void generateAllEpisodeTts()} disabled={ttsRunning || renderRunning || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || Boolean(generatingSceneId) || pendingEpisodeTts.length === 0}>
              <Icon name="spark" size={14} />{batchTtsProgress ? `Đang tạo TTS ${batchTtsProgress}` : pendingEpisodeTts.length ? `Tạo TTS hàng loạt · ${pendingEpisodeTts.length}` : project.chunks.some((chunk) => chunk.outputPath) ? "Đã xử lý TTS" : "Chưa có kịch bản"}
            </button>
            <button className="primary-button compact" type="button" onClick={() => void renderAllEpisodes()} disabled={renderRunning || ttsRunning || isRunning || Boolean(runningScriptChunkId) || (project.presetId === "ai-drama" && scenesLoading) || pendingEpisodeRenders.length === 0} title={incompleteEpisodeRenders.length ? `Bỏ qua ${incompleteEpisodeRenders.length} tập chưa đủ video. Chỉ ghép các tập đã hoàn thành 100% video cảnh.` : undefined}>
              <Icon name="play" size={14} />{batchRenderProgress ? `Đang ghép ${batchRenderProgress}` : pendingEpisodeRenders.length ? `Ghép hàng loạt · ${pendingEpisodeRenders.length}` : incompleteEpisodeRenders.length ? "Chưa đủ video để ghép" : project.chunks.some((chunk) => chunk.outputPath) ? "Đã ghép hết" : "Chưa có kịch bản"}
            </button>
            <Link className="secondary-button compact" href={`/projects/${project.slug}/settings`}><Icon name="sliders" size={15} />Cấu hình chunk</Link>
          </div>
        </div>
        <div className="tabs-row"><div className="tabs">{["Tất cả", "Đang xử lý", "Cần review"].map((filter) => <button key={filter} className={`tab ${activeFilter === filter ? "active" : ""}`} onClick={() => setActiveFilter(filter)}>{filter}{filter === "Cần review" && <span className="tab-count">{project.reviewCount}</span>}</button>)}</div><span className="sort-button">{project.totalChunks} tập</span></div>
        <div className="chunk-table">
          <div className="chunk-table-head"><span>TẬP</span><span>PHẠM VI</span><span>TIẾN ĐỘ CẢNH</span><span>KỊCH BẢN</span><span>XUẤT VIDEO / SRT</span><span>CẬP NHẬT</span></div>
          {visibleChunks.map((chunk) => {
            const renderFileBase = `/api/projects/${encodeURIComponent(project.slug)}/chunks/${encodeURIComponent(chunk.id)}/render/file`;
            const episodeScenes = scenesByChunkId.get(chunk.id) || [];
            const episodeHasTts = Number(chunk.tts?.completed) > 0 || episodeScenes.some((scene) => {
              const sceneAudio = [scene.audio, scene.voice, scene.tts].some((value) => {
                if (!value || typeof value !== "object" || Array.isArray(value)) return false;
                const record = value as Record<string, unknown>;
                return Boolean(record.localPath || record.path || record.filePath || record.file_path);
              });
              return sceneAudio || getSceneDialogueSegments(scene).some((segment) => Boolean(
                segment.audio?.localPath || Object.values(segment.translatedAudio || {}).some((audio) => audio?.localPath),
              ));
            });
            const translatedRender = chunk.render?.localizedRenders?.[dialogueTranslationLanguage];
            const localizedDialogue = episodeScenes.flatMap((scene) => getSceneDialogueSegments(scene));
            const episodeVoiceTargets = dialogueTtsVoiceTargetsForScenes(episodeScenes, dialogueTranslationLanguage);
            const episodeNeedsTranslation = localizedDialogue.some((segment) => !segment.translations?.[dialogueTranslationLanguage]?.trim());
            const episodeMissingVoice = episodeScenes.some((scene) => {
              const segments = getSceneDialogueSegments(scene);
              if (!segments.length || segments.some((segment) => !segment.translations?.[dialogueTranslationLanguage]?.trim())) return false;
              return segments.some((segment) => {
                const speaker = segment.speakerCharacterId ? charactersById.get(segment.speakerCharacterId) : undefined;
                return !(speaker?.voiceId || scene.ttsVoiceId || scene.tts_voice_id || project.voiceId);
              });
            });
            const hasNarrationWithoutTimeline = episodeScenes.some((scene) => {
              const hasNarration = Boolean(sceneText(scene, "dialogue_or_voiceover", "voiceText", "voiceover"));
              return hasNarration && !getSceneDialogueSegments(scene).length;
            });
            const translatedVoiceReady = project.presetId === "ai-drama"
              && dialogueTranslationLanguage.toLowerCase() !== String(project.language || "vi").toLowerCase()
              && localizedDialogue.length > 0
              && !hasNarrationWithoutTimeline
              && localizedDialogue.every((segment) => {
                const translatedAudio = segment.translatedAudio?.[dialogueTranslationLanguage];
                return Boolean(segment.translations?.[dialogueTranslationLanguage]?.trim()
                  && translatedAudio?.localPath
                  && (translatedAudio.language || "").toLowerCase() === dialogueTranslationLanguage.toLowerCase());
              });
            const episodeReadiness = episodeReadinessByChunkId.get(chunk.id);
            const episodeVideosReady = project.presetId !== "ai-drama" || (!scenesLoading && Boolean(episodeReadiness?.ready));
            const episodeVideoNotReadyTitle = !episodeVideosReady
              ? scenesLoading
                ? "Đang tải trạng thái video các cảnh…"
                : episodeReadiness
                  ? `Cần đủ ${episodeReadiness.expectedCount} video hoàn chỉnh (hiện có ${episodeReadiness.readyVideoCount}/${episodeReadiness.expectedCount}${episodeReadiness.activeJobCount ? `, ${episodeReadiness.activeJobCount} đang tạo` : ""}).`
                  : "Chưa đủ video cảnh để ghép tập."
              : undefined;
            const localizedRenderTitle = !episodeVideosReady
              ? episodeVideoNotReadyTitle
              : !translatedVoiceReady
                ? dialogueTranslationLanguage.toLowerCase() === String(project.language || "vi").toLowerCase()
                  ? "Chọn ngôn ngữ khác ngôn ngữ gốc của project."
                  : hasNarrationWithoutTimeline
                    ? "Hoàn thiện timeline thoại của các cảnh trước."
                    : "Dịch lời thoại và tạo voice cho mọi câu trong tập trước."
                : `Ghép hình/video hiện có với voice ${voiceLanguageLabel(dialogueTranslationLanguage)}.`;
            const isRenderingThisChunk = Boolean(renderingChunkKeys[episodeRenderKey(chunk.id)]);
            const isRenderingLocalizedThisChunk = Boolean(renderingChunkKeys[episodeRenderKey(chunk.id, dialogueTranslationLanguage)]);
            const isViewingScript = viewingScriptChunkId === chunk.id;
            const isGeneratingThisTts = ttsRunning && ttsChunkId === chunk.id;
            const isDeletingThisTts = deletingTtsChunkId === chunk.id;
            return <Fragment key={chunk.id}>
              <div className="chunk-row">
                <div className="chunk-id chunk-episode"><span className={`chunk-icon ${chunk.tone}`}><Icon name="scene" size={15} /></span><span><strong>Tập {String(chunk.episodeNumber).padStart(2, "0")}</strong><small>{chunk.id}</small></span></div>
                <span className="chunk-range">{chunk.range}</span>
                <div className="chunk-progress"><div className="mini-progress"><span style={{ width: `${(Number(chunk.scenes.split("/")[0]) / Number(chunk.scenes.split("/")[1])) * 100}%` }} /></div><span>{chunk.scenes}</span></div>
                <div className="episode-script-actions">
                  <StatusPill tone={chunk.tone}>{chunk.label}</StatusPill>
                  <div className="episode-script-controls">
                    {chunk.hasScript && <button className="text-button episode-script-view" type="button" aria-expanded={isViewingScript} onClick={() => setViewingScriptChunkId(isViewingScript ? "" : chunk.id)}><Icon name="file" size={13} />{isViewingScript ? "Ẩn" : "Xem kịch bản"}</button>}
                    <button className="text-button episode-script-view" type="button" onClick={() => openEpisodeScriptEditor(chunk.id)} disabled={importingScripts || episodeExtensionBusy} title={`Nhập JSON cho tập ${chunk.id}`}>
                      <Icon name="file" size={13} />Nhập JSON
                    </button>
                  </div>
                </div>
                <div className="chunk-export-actions">
                  {isGeneratingThisTts
                    ? <StatusPill tone="orange">TTS {chunk.tts?.completed || 0}/{chunk.tts?.total || 0}</StatusPill>
                    : chunk.tts?.status !== "not_needed" && <button className="secondary-button compact episode-render-button" type="button" onClick={() => void generateChunkTts(chunk.id, chunk.episodeNumber, chunk.tts?.status === "completed")} disabled={!chunk.hasScript || ttsRunning || renderRunning || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || Boolean(generatingSceneId)} title={chunk.tts?.status === "completed" ? "Tạo lại TTS cho tập này" : "Tạo TTS cho tập này"}>
                      <Icon name="spark" size={13} />{chunk.tts?.status === "completed" ? "Tạo lại TTS" : chunk.tts?.status === "partial" || chunk.tts?.status === "failed" || chunk.tts?.status === "running" ? "Thử lại TTS" : "Tạo TTS"}
                    </button>}
                  {chunk.tts && chunk.tts.status !== "not_needed" && (chunk.tts.completed > 0 || chunk.tts.failed > 0) && <small className={chunk.tts.failed ? "episode-render-error" : "episode-render-note"} title={chunk.tts.error}>{chunk.tts.status === "completed" ? `TTS sẵn sàng · ${chunk.tts.completed}/${chunk.tts.total} ${project.presetId === "ai-drama" ? "câu" : "cảnh"}` : `TTS ${chunk.tts.completed}/${chunk.tts.total}${chunk.tts.failed ? ` · ${chunk.tts.failed} lỗi` : ""}`}</small>}
                  {episodeHasTts && <button className="secondary-button compact episode-render-button episode-delete-tts-button" type="button" onClick={() => void deleteChunkTts(chunk.id, chunk.episodeNumber)} disabled={Boolean(deletingTtsChunkId) || ttsRunning || renderRunning || isRunning || Boolean(runningScriptChunkId) || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || Boolean(generatingSceneId) || Boolean(dialogueTranslationSceneId) || Boolean(dialogueTranslationBatchProgress) || Boolean(dialogueTtsBatchProgress) || Boolean(dialogueSavingSceneId)} title={`Xoá tất cả TTS gốc và voice bản dịch của Tập ${String(chunk.episodeNumber).padStart(2, "0")} để ghép bằng tiếng gốc video`}>{isDeletingThisTts ? "Đang xoá TTS…" : "Xoá TTS"}</button>}
                  {project.presetId === "ai-drama" && <button className="secondary-button compact episode-render-button" type="button" onClick={() => void generateFilteredDialogueTts(chunk.id, chunk.episodeNumber)} disabled={!episodeVoiceTargets.length || Boolean(dialogueTtsBatchProgress) || Boolean(dialogueTranslationSceneId) || Boolean(dialogueTranslationBatchProgress) || ttsRunning || renderRunning || dialogueSavingSceneId !== "" || isRunning || Boolean(runningScriptChunkId) || Boolean(generatingSceneId) || batchMediaBusy || videoQueueRunning} title={episodeVoiceTargets.length ? `Tạo voice ${voiceLanguageLabel(dialogueTranslationLanguage)} cho ${episodeVoiceTargets.length} cảnh trong Tập ${String(chunk.episodeNumber).padStart(2, "0")}` : episodeNeedsTranslation ? `Dịch thoại sang ${voiceLanguageLabel(dialogueTranslationLanguage)} trước khi tạo voice.` : episodeMissingVoice ? "Gán voice cho nhân vật đang thoại trước." : `Tập này đã có voice ${voiceLanguageLabel(dialogueTranslationLanguage)} hoặc chưa có thoại.`}>{dialogueTtsBatchProgress ? `Đang tạo voice ${voiceLanguageLabel(dialogueTranslationLanguage)}…` : episodeVoiceTargets.length ? `Tạo voice ${voiceLanguageLabel(dialogueTranslationLanguage)} · ${episodeVoiceTargets.length}` : episodeNeedsTranslation ? `Dịch ${voiceLanguageLabel(dialogueTranslationLanguage)} trước` : episodeMissingVoice ? "Gán voice nhân vật trước" : localizedDialogue.length ? `Đủ voice ${voiceLanguageLabel(dialogueTranslationLanguage)}` : "Không có thoại"}</button>}
                  {isRenderingThisChunk || (!renderingChunkKeys[episodeRenderKey(chunk.id)] && chunk.render?.status === "running")
                    ? <StatusPill tone="orange">{batchRenderRunning && batchRenderProgress ? `Ghép ${batchRenderProgress}` : "Đang ghép"}</StatusPill>
                    : <button className="secondary-button compact episode-render-button" type="button" onClick={() => void renderChunkVideo(chunk.id, chunk.episodeNumber)} disabled={projectRenderRunning || batchRenderRunning || isRenderingThisChunk || ttsRunning || isRunning || Boolean(runningScriptChunkId) || !project.chunks.find((item) => item.id === chunk.id)?.outputPath || !episodeVideosReady} title={episodeVideoNotReadyTitle}><Icon name="play" size={13} />{chunk.render?.outputPath ? "Xuất lại" : chunk.render?.status === "failed" ? "Thử lại" : "Ghép tập"}</button>}
                  {project.presetId === "ai-drama" && <button className="secondary-button compact episode-render-button" type="button" title={localizedRenderTitle} onClick={() => void renderChunkVideo(chunk.id, chunk.episodeNumber, dialogueTranslationLanguage)} disabled={!episodeVideosReady || !translatedVoiceReady || projectRenderRunning || batchRenderRunning || isRenderingLocalizedThisChunk || translatedRender?.status === "running" || ttsRunning || isRunning || Boolean(runningScriptChunkId) || !chunk.hasScript}>{isRenderingLocalizedThisChunk || translatedRender?.status === "running" ? `Đang ghép ${voiceLanguageLabel(dialogueTranslationLanguage)}…` : translatedRender?.outputPath ? `Xuất lại · ${voiceLanguageLabel(dialogueTranslationLanguage)}` : `Ghép tập · ${voiceLanguageLabel(dialogueTranslationLanguage)}`}</button>}
                  {project.presetId === "ai-drama" && chunk.hasScript && !scenesLoading && episodeReadiness && !episodeReadiness.ready && <small className="episode-render-note" title={episodeReadiness.issues.slice(0, 3).join(" · ")}>Chưa đủ video · {episodeReadiness.readyVideoCount}/{episodeReadiness.expectedCount}{episodeReadiness.activeJobCount ? ` · ${episodeReadiness.activeJobCount} đang tạo` : ""}</small>}
                  {chunk.render?.outputPath && (chunk.render.status === "completed" || chunk.render.stale) && <div className="episode-download-links"><LocalFileButton url={`${renderFileBase}?kind=video`} title="Hiển thị file MP4 trên máy"><Icon name="folder" size={12} />{chunk.render.stale ? "MP4 bản cũ" : "MP4"}</LocalFileButton><LocalFileButton url={`${renderFileBase}?kind=subtitle`} title="Hiển thị file SRT trên máy">{chunk.render.stale ? "SRT bản cũ" : "SRT"}</LocalFileButton></div>}
                  {translatedRender?.outputPath && (translatedRender.status === "completed" || translatedRender.stale) && <div className="episode-download-links"><LocalFileButton url={`${renderFileBase}?kind=video&language=${encodeURIComponent(dialogueTranslationLanguage)}`} title={`Hiển thị file MP4 ${voiceLanguageLabel(dialogueTranslationLanguage)} trên máy`}><Icon name="folder" size={12} />MP4 {voiceLanguageLabel(dialogueTranslationLanguage)}</LocalFileButton><LocalFileButton url={`${renderFileBase}?kind=subtitle&language=${encodeURIComponent(dialogueTranslationLanguage)}`} title={`Hiển thị file SRT ${voiceLanguageLabel(dialogueTranslationLanguage)} trên máy`}>SRT {voiceLanguageLabel(dialogueTranslationLanguage)}</LocalFileButton></div>}
                  {chunk.render?.outputPath && (chunk.render.status === "idle" || chunk.render.stale) && <small className="episode-render-note">Media/kịch bản đã đổi · cần ghép lại</small>}
                  {chunk.render?.status === "completed" && (!chunk.render.audioReady || Boolean(chunk.render.missingMedia)) && <small className="episode-render-note">{[!chunk.render.audioReady ? "Không có tiếng TTS hoặc tiếng gốc" : "", chunk.render.missingMedia ? `${chunk.render.missingMedia} cảnh dùng media dự phòng` : ""].filter(Boolean).join(" · ")}</small>}
                  {chunk.render?.status === "failed" && chunk.render.error && <small className="episode-render-error" title={chunk.render.error}>Lần xuất gần nhất lỗi</small>}
                </div>
                <span className="chunk-time">{chunk.time}</span>
              </div>
              {isViewingScript && <div className="episode-script-preview">
                <div className="episode-script-preview-heading"><div><strong>Kịch bản Tập {String(chunk.episodeNumber).padStart(2, "0")}</strong><span>{episodeScenes.length} cảnh đã lưu</span></div><button className="text-button" type="button" onClick={() => setViewingScriptChunkId("")}>Đóng</button></div>
                {scenesLoading ? <p className="episode-script-empty">Đang tải kịch bản…</p> : episodeScenes.length ? <div className="episode-script-scene-list">{episodeScenes.map((scene) => {
                  const purpose = sceneText(scene, "purpose", "beat_summary", "description");
                  const voiceover = sceneText(scene, "dialogue_or_voiceover", "voiceText", "voiceover");
                  const prompt = sceneText(scene, "video_prompt", "videoPrompt", "image_prompt", "imagePrompt");
                  return <article className="episode-script-scene" key={`${scene.chunkId}-${scene.id}`}><span className="episode-script-scene-number">{sceneNumberLabel(scene)}</span><div><strong>{purpose || "Mô tả cảnh"}</strong>{voiceover && <p><b>Lời thoại:</b> {voiceover}</p>}{prompt && <p><b>Prompt:</b> {prompt}</p>}</div></article>;
                })}</div> : <p className="episode-script-empty">Chưa có cảnh. Hãy nhập JSON riêng cho tập này.</p>}
              </div>}
            </Fragment>;
          })}
        </div>
        <div className="table-footer"><span>Hiển thị {visibleChunks.length} / {project.totalChunks} tập</span><Link className="text-button" href={`/projects/${project.slug}/settings`}>Quản lý project <Icon name="arrow" size={13} /></Link></div>
      </section>
      {usesAiDramaWorkflow() ? aiDramaWorkspace : <section className="scene-review-card panel-card" id="scenes">
        <div className="chunks-heading scene-review-heading">
          <div>
            <div className="section-kicker">CẢNH & MEDIA</div>
            <h2>Kiểm tra từng cảnh & tạo video AI</h2>
          </div>
          <div className="scene-review-heading-actions">
            <button className="secondary-button compact" type="button" onClick={() => void runAiPrecheck()} disabled={aiReviewRunning || scenesLoading || !scenes.length}>
              <Icon name="spark" size={14} />{aiReviewRunning ? aiReviewProgress || "AI đang chấm…" : "Chạy AI pre-check"}
            </button>
            <span className="scene-output-badge"><span className="scene-output-icon"><Icon name="scene" size={14} /></span>{scenes.length}/{project.totalScenes} cảnh có output</span>
          </div>
        </div>
        <details id="character-reference-panel" className="character-reference-panel">
          <summary className="character-reference-heading">
                <div><div className="section-kicker">CHARACTER REFERENCES</div><h3>Hồ sơ nhân vật</h3></div>
            <span className="character-reference-count">{characterProfiles.length} nhân vật · Quản lý</span>
          </summary>
          {characterProfiles.length > 0 && <div className="character-reference-list">
            {characterProfiles.map((character) => {
              const assignedCount = scenes.filter((scene) => sceneCharacterIds(scene).includes(character.id)).length;
              return <article className="character-reference-item" key={character.id}>
                {character.referenceImagePath ? <img src={profileThumbnailUrl(project.slug, "characters", character.id, character.updatedAt || character.referenceImagePath)} alt={`Ảnh tham chiếu ${character.name}`} loading="lazy" decoding="async" /> : <div className="character-reference-image-empty"><Icon name="users" size={18} /><span>Chưa có ảnh</span></div>}
                <div><strong>{character.name}</strong><p>{character.description || "Chưa có mô tả nhận diện"}</p><small>Đã gán {assignedCount} cảnh</small></div>
              </article>;
            })}
          </div>}
          <form className="character-reference-form" onSubmit={(event) => void createCharacter(event)}>
            <label htmlFor="character-name"><span>Tên nhân vật</span><input id="character-name" value={characterName} onChange={(event) => setCharacterName(event.target.value)} maxLength={80} placeholder="Ví dụ: Maya Chen" required /></label>
            <label className="character-reference-description"><span>Mô tả nhận diện</span><input value={characterDescription} onChange={(event) => setCharacterDescription(event.target.value)} maxLength={300} placeholder="Tóc đen ngang vai, nốt ruồi dưới mắt trái, áo khoác xanh…" /></label>
            <div className="character-reference-image-picker">
              <div className="character-reference-image-tabs" role="group" aria-label="Nguồn ảnh nhân vật">
                <button className={characterImageSource === "upload" ? "active" : ""} type="button" aria-pressed={characterImageSource === "upload"} onClick={() => { setCharacterImageSource("upload"); setSelectedCharacterMediaSceneId(""); setSelectedMaiVideoImageId(""); }}>Tải ảnh lên</button>
                <button className={characterImageSource === "project" ? "active" : ""} type="button" aria-pressed={characterImageSource === "project"} onClick={() => { setCharacterImageSource("project"); setSelectedMaiVideoImageId(""); if (characterImageInputRef.current) characterImageInputRef.current.value = ""; }}>{`Ảnh project · ${characterMediaImages.length}`}</button>
                <button className={characterImageSource === "maivideo" ? "active" : ""} type="button" aria-pressed={characterImageSource === "maivideo"} onClick={() => { setCharacterImageSource("maivideo"); setSelectedCharacterMediaSceneId(""); if (characterImageInputRef.current) characterImageInputRef.current.value = ""; void loadMaiVideoLibraryImages(); }}>{`Thư viện MaiVideo${maiVideoLibraryLoaded ? ` · ${maiVideoLibraryImages.length}` : ""}`}</button>
              </div>
              {characterImageSource === "upload" ? <label className="character-reference-file"><span>Ảnh hồ sơ nhân vật</span><input ref={characterImageInputRef} type="file" accept="image/png,image/jpeg,image/webp" /><small>Nên dùng bảng trước/sau và chân dung trên nền trắng · tối đa 8 MB</small></label> : characterImageSource === "project" ? characterMediaImages.length ? <>
                <div className="character-media-image-grid" aria-label="Chọn ảnh từ media của project">
                  {characterMediaImages.map((scene) => <button className={`character-media-image-option ${selectedCharacterMediaSceneId === scene.id ? "selected" : ""}`} type="button" key={`${scene.chunkId}-${scene.id}`} aria-pressed={selectedCharacterMediaSceneId === scene.id} onClick={() => setSelectedCharacterMediaSceneId(scene.id)}>
                    <img src={scene.previewUrl} alt={`Ảnh ${sceneNumberLabel(scene)}`} />
                    <span>{sceneNumberLabel(scene)}</span>
                  </button>)}
                </div>
                {selectedCharacterMediaScene && <p className="character-media-image-selected">Đã chọn ảnh {sceneNumberLabel(selectedCharacterMediaScene)}</p>}
              </> : <p className="character-media-image-empty">Project chưa có ảnh cảnh để chọn.</p> : maiVideoLibraryLoading ? <p className="character-media-image-empty">Đang tải thư viện MaiVideo…</p> : maiVideoLibraryError ? <div className="character-media-image-error" role="alert"><span>{maiVideoLibraryError}</span><button type="button" className="text-button" onClick={() => void loadMaiVideoLibraryImages(true)}>Thử lại</button></div> : maiVideoLibraryImages.length ? <>
                <div className="character-media-image-grid" aria-label="Chọn ảnh từ thư viện MaiVideo">
                  {maiVideoLibraryImages.map((image) => <button className={`character-media-image-option ${selectedMaiVideoImageId === image.id ? "selected" : ""}`} type="button" key={image.id} aria-pressed={selectedMaiVideoImageId === image.id} onClick={() => setSelectedMaiVideoImageId(image.id)}>
                    <img src={image.previewUrl} alt={image.name} />
                    <span title={image.fileName}>{image.name}</span>
                  </button>)}
                </div>
                {selectedMaiVideoImage && <p className="character-media-image-selected">Đã chọn {selectedMaiVideoImage.name}</p>}
              </> : <p className="character-media-image-empty">Thư viện MaiVideo chưa có ảnh phù hợp.</p>}
            </div>
            <button className="secondary-button compact character-reference-submit" type="submit" disabled={characterSaving}>{characterSaving ? "Đang lưu…" : "＋ Thêm nhân vật"}</button>
          </form>
          {characterError && <p className="character-reference-error" role="alert">{characterError}</p>}
        </details>
        <details id="location-reference-panel" className="character-reference-panel">
          <summary className="character-reference-heading">
            <div><div className="section-kicker">LOCATIONS</div><h3>Hồ sơ bối cảnh</h3></div>
            <span className="character-reference-count">{locationProfiles.length} bối cảnh · Quản lý</span>
          </summary>
          {locationProfiles.length > 0 && <div className="character-reference-list">
            {locationProfiles.map((location) => {
              const assignedCount = scenes.filter((scene) => sceneLocationId(scene) === location.id).length;
              return <article className="character-reference-item" key={location.id}>
                <img src={profileThumbnailUrl(project.slug, "locations", location.id, location.updatedAt || location.referenceImagePath)} alt={`Ảnh tham chiếu ${location.name}`} loading="lazy" decoding="async" />
                <div><strong>{location.name}</strong><p>{location.aliases?.length ? `Tên khác: ${location.aliases.join(", ")}` : location.description || "Ảnh tham chiếu bối cảnh"}</p><small>Đã gán {assignedCount} cảnh</small></div>
              </article>;
            })}
          </div>}
          <form className="character-reference-form" onSubmit={(event) => void createLocation(event)}>
            <label><span>Tên bối cảnh</span><input value={locationName} onChange={(event) => setLocationName(event.target.value)} maxLength={100} placeholder="Ví dụ: Thư viện ven sông" required /></label>
            <label><span>Tên khác để tự gán</span><input value={locationAliases} onChange={(event) => setLocationAliases(event.target.value)} maxLength={500} placeholder="Thư viện cũ, phòng lưu trữ" /></label>
            <label><span>Mô tả nhận diện</span><input value={locationDescription} onChange={(event) => setLocationDescription(event.target.value)} maxLength={500} placeholder="Kiến trúc, vật liệu, màu sắc cố định…" /></label>
            <div className="character-reference-image-picker">
              <div className="character-reference-image-tabs" role="group" aria-label="Nguồn ảnh bối cảnh">
                <button className={locationImageSource === "upload" ? "active" : ""} type="button" aria-pressed={locationImageSource === "upload"} onClick={() => { setLocationImageSource("upload"); setSelectedLocationMediaSceneId(""); setSelectedLocationMaiVideoImageId(""); }}>Tải ảnh bối cảnh lên</button>
                <button className={locationImageSource === "project" ? "active" : ""} type="button" aria-pressed={locationImageSource === "project"} onClick={() => { setLocationImageSource("project"); setSelectedLocationMaiVideoImageId(""); if (locationImageInputRef.current) locationImageInputRef.current.value = ""; }}>{`Ảnh project · ${characterMediaImages.length}`}</button>
                <button className={locationImageSource === "maivideo" ? "active" : ""} type="button" aria-pressed={locationImageSource === "maivideo"} onClick={() => { setLocationImageSource("maivideo"); setSelectedLocationMediaSceneId(""); if (locationImageInputRef.current) locationImageInputRef.current.value = ""; void loadMaiVideoLibraryImages(); }}>{`Thư viện MaiVideo${maiVideoLibraryLoaded ? ` · ${maiVideoLibraryImages.length}` : ""}`}</button>
              </div>
              {locationImageSource === "upload" ? <label className="character-reference-file"><span>Ảnh tham chiếu bối cảnh</span><input ref={locationImageInputRef} type="file" accept="image/png,image/jpeg,image/webp" /><small>Ảnh sẽ dùng để tái hiện cùng một bối cảnh trong cảnh đơn.</small></label> : locationImageSource === "project" ? characterMediaImages.length ? <div className="character-media-image-grid" aria-label="Chọn ảnh bối cảnh từ media project">
                {characterMediaImages.map((scene) => <button className={`character-media-image-option ${selectedLocationMediaSceneId === scene.id ? "selected" : ""}`} type="button" key={`${scene.chunkId}-${scene.id}`} aria-pressed={selectedLocationMediaSceneId === scene.id} onClick={() => setSelectedLocationMediaSceneId(scene.id)}><img src={scene.previewUrl} alt={`Ảnh ${sceneNumberLabel(scene)}`} /><span>{sceneNumberLabel(scene)}</span></button>)}
              </div> : <p className="character-media-image-empty">Project chưa có ảnh để chọn.</p> : maiVideoLibraryLoading ? <p className="character-media-image-empty">Đang tải thư viện MaiVideo…</p> : maiVideoLibraryError ? <div className="character-media-image-error" role="alert"><span>{maiVideoLibraryError}</span><button type="button" className="text-button" onClick={() => void loadMaiVideoLibraryImages(true)}>Thử lại</button></div> : maiVideoLibraryImages.length ? <div className="character-media-image-grid" aria-label="Chọn ảnh bối cảnh từ thư viện MaiVideo">
                {maiVideoLibraryImages.map((image) => <button className={`character-media-image-option ${selectedLocationMaiVideoImageId === image.id ? "selected" : ""}`} type="button" key={image.id} aria-pressed={selectedLocationMaiVideoImageId === image.id} onClick={() => setSelectedLocationMaiVideoImageId(image.id)}><img src={image.previewUrl} alt={image.name} /><span title={image.fileName}>{image.name}</span></button>)}
              </div> : <p className="character-media-image-empty">Thư viện MaiVideo chưa có ảnh phù hợp.</p>}
            </div>
            <button className="secondary-button compact character-reference-submit" type="submit" disabled={locationSaving}>{locationSaving ? "Đang lưu…" : "＋ Thêm bối cảnh"}</button>
          </form>
          {locationError && <p className="character-reference-error" role="alert">{locationError}</p>}
        </details>
        {scenesLoading && <div className="scene-review-empty">Đang tải danh sách cảnh…</div>}
        {!scenesLoading && sceneError && <div className="run-message error scene-review-message"><span><Icon name="alert" size={13} /></span>{sceneError}<button className="text-button" onClick={() => void loadScenes()}>Thử lại</button></div>}
        {!scenesLoading && !sceneError && !scenes.length && <div className="scene-review-empty">Chưa có cảnh. Hãy nhập JSON cho từng tập để tạo và kiểm tra cảnh.</div>}
        {!scenesLoading && !sceneError && scenes.length > 0 && (
          <>
            <div className="scene-review-toolbar">
              <label className="scene-review-search"><Icon name="search" size={16} /><input value={sceneSearch} onChange={(event) => setSceneSearch(event.target.value)} placeholder="Tìm S001, nội dung, voiceover…" aria-label="Tìm cảnh" /></label>
              <label className="scene-filter-control"><span>Chunk</span><select value={sceneChunkFilter} onChange={(event) => setSceneChunkFilter(event.target.value)} aria-label="Lọc theo chunk"><option value="all">Tất cả chunk</option>{sceneChunks.map((chunkId) => <option key={chunkId} value={chunkId}>{chunkId}</option>)}</select></label>
              <label className="scene-filter-control"><span>Review</span><select value={sceneReviewFilter} onChange={(event) => setSceneReviewFilter(event.target.value as SceneReviewFilter)} aria-label="Lọc theo trạng thái review"><option value="all">Tất cả</option><option value="unreviewed">Chưa review</option><option value="approved">Đã đạt</option><option value="needs_changes">Cần sửa</option></select></label>
              <label className="scene-filter-control"><span>AI</span><select value={sceneAiReviewFilter} onChange={(event) => setSceneAiReviewFilter(event.target.value as SceneAiReviewFilter)} aria-label="Lọc theo trạng thái AI pre-check"><option value="all">Tất cả AI</option><option value="pending">Chờ AI</option><option value="passed">AI đạt</option><option value="needs_changes">AI cần sửa</option><option value="error">AI lỗi</option></select></label>
              <label className="scene-filter-control"><span>Media</span><select value={sceneMediaFilter} onChange={(event) => setSceneMediaFilter(event.target.value as SceneMediaFilter)} aria-label="Lọc theo media"><option value="all">Tất cả media</option><option value="ready">Có media</option><option value="missing">Thiếu media</option><option value="ai">AI video</option><option value="stock">Stock</option></select></label>
            </div>
            <div className="scene-review-summary">
              <span className="scene-summary-total">Hiển thị <strong>{filteredScenes.length}</strong> / {scenes.length} cảnh</span>
              <span className="scene-summary-item ai-pending"><strong>{sceneStats.ai_pending}</strong> chờ AI</span>
              <span className="scene-summary-item ai"><strong>{sceneStats.ai_passed}</strong> AI đạt</span>
              <span className="scene-summary-item needs-changes"><strong>{sceneStats.ai_needs_changes}</strong> AI cần sửa</span>
              <span className="scene-summary-item unreviewed"><strong>{sceneStats.unreviewed}</strong> chờ người dùng</span>
              <span className="scene-summary-item approved"><strong>{sceneStats.approved}</strong> đạt</span>
              <span className="scene-summary-item ai"><strong>{sceneStats.ai}</strong> AI video</span>
              <button className="text-button scene-reset-button" type="button" onClick={() => { setSceneSearch(""); setSceneChunkFilter("all"); setSceneReviewFilter("all"); setSceneAiReviewFilter("all"); setSceneMediaFilter("all"); }} disabled={!sceneSearch && sceneChunkFilter === "all" && sceneReviewFilter === "all" && sceneAiReviewFilter === "all" && sceneMediaFilter === "all"}>Xóa lọc</button>
            </div>
            <div className="batch-media-action-panel">
              <div><strong>Tạo ảnh / video hàng loạt</strong><small>{filteredScenes.length} cảnh · {filteredImageTargets.length} ảnh · {filteredVideoTargets.length} video · {activeSceneMediaJobCount ? `${activeSceneMediaJobCount} job đang chạy nền · ` : ""}khung hình {project.aspectRatio} · {filteredWithCharactersCount} có nhân vật · {filteredWithLocationCount} có bối cảnh</small></div>
              <div className="batch-media-actions">
                <button className="secondary-button compact" type="button" title={`Tự gán hồ sơ nhân vật và bối cảnh theo nội dung ${filteredScenes.length} cảnh. Hồ sơ bối cảnh được thêm vào prompt ảnh và video theo cài đặt tham chiếu.`} onClick={() => void autoAssignSceneReferences()} disabled={(!characterProfiles.length && !locationProfiles.length) || autoAssignCharactersBusy || batchMediaBusy || videoQueueRunning || sceneCharacterSaving}>
                  <Icon name="users" size={13} />{autoAssignCharactersBusy ? "Đang gán…" : "Tự gán hồ sơ"}
                </button>
                <button className="secondary-button compact" type="button" onClick={() => void generateFilteredSceneImages()} disabled={!filteredImageTargets.length || batchMediaBusy || sceneMediaSettingsSaving || videoQueueRunning || scriptBlocksIndependentTasks || ttsRunning || Boolean(generatingSceneId)}>
                  <Icon name="spark" size={13} />{batchMediaBusy && generatingSceneMediaKind === "image" ? batchMediaProgress || "Đang xếp ảnh…" : `Tạo ảnh cảnh · ${filteredImageTargets.length}`}
                </button>
                {filteredActiveImageJobs.length > 0 && <button className="secondary-button compact cancel-action-button" type="button" onClick={() => void cancelSceneImageJobs(filteredActiveImageJobs.map((scene) => scene.id), true)} disabled={batchCancellingImages}>
                  <Icon name="close" size={13} />{batchCancellingImages ? "Đang huỷ…" : `Huỷ tạo ảnh · ${filteredActiveImageJobs.length}`}
                </button>}
                <button className="primary-button compact" type="button" onClick={() => void generateFilteredSceneVideos()} disabled={!filteredVideoTargets.length || batchSeedanceHiddenSelected || batchMediaBusy || videoQueueRunning || sceneMediaSettingsSaving || scriptBlocksIndependentTasks || ttsRunning || Boolean(generatingSceneId)}>
                  <Icon name="play" size={13} />{batchMediaBusy && generatingSceneMediaKind === "video" ? batchMediaProgress || "Đang xếp video…" : `Tạo video hàng loạt · ${filteredVideoTargets.length}`}
                </button>
                {filteredActiveVideoJobs.length > 0 && <button className="secondary-button compact cancel-action-button" type="button" onClick={() => void cancelSceneVideoJobs(filteredActiveVideoJobs.map((scene) => scene.id), true)} disabled={batchCancellingVideos}>
                  <Icon name="close" size={13} />{batchCancellingVideos ? "Đang huỷ…" : `Huỷ tạo video · ${filteredActiveVideoJobs.length}`}
                </button>}
                {batchMediaBusy && batchMediaProgress && <span className="batch-media-progress" role="status">{batchMediaProgress}</span>}
              </div>
            </div>
            <details id="project-image-model-settings" className="batch-media-panel panel-card">
              <summary><span><strong>Model & tuỳ chỉnh</strong><small>{imageModelDisplayName(batchMediaSettings.imageModel)}{!batchMuseImageSelected && !batchFlowImageSelected ? ` · ${batchMediaSettings.imageQuality}${batchImageDetailLevels.length ? ` · ${IMAGE_DETAIL_LEVEL_LABELS[batchMediaSettings.imageDetailLevel]}` : ""}` : ""} / {batchSeedanceHiddenSelected ? "Seedance trực tiếp · tạm ẩn" : batchMaxH3HiddenSelected ? `${batchHiddenProviderLabel} · tạm ẩn` : `${videoProviderDisplayName(batchMediaSettings.videoProvider)} · ${videoModelDisplayName(batchMediaSettings.videoModel, batchMediaSettings.videoProvider)}`}{batchMuseSelected ? " · profile mặc định" : !batchSeedanceHiddenSelected && !batchMaxH3HiddenSelected ? ` · ${batchMediaSettings.videoQuality}` : ""} · {batchMediaSettings.videoDurationMode === "scene" ? "theo cảnh" : `${batchMediaSettings.videoDurationSec}s`} · khung hình {project.aspectRatio}</small></span><span className="batch-media-summary-count">Mở cài đặt</span></summary>
              
              <div className="batch-media-frame-note" role="note"><span>Khung hình dự án</span><strong>{project.aspectRatio}</strong><small>Tự áp dụng cho ảnh và video; đổi tại Cài đặt dự án.</small></div>
              <div className="batch-media-settings-grid">
                <label className="scene-media-field"><span>Model ảnh</span><select aria-label="Model ảnh áp dụng hàng loạt" value={batchMediaSettings.imageModel} disabled={batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => {
                  const selected = mediaCatalog?.imageModels.find((item) => item.id === event.target.value);
                  updateBatchMediaSettings({ imageModel: event.target.value, ...(selected?.qualities.length && !selected.qualities.includes(batchMediaSettings.imageQuality) ? { imageQuality: selected.qualities[0] } : {}) });
                }}>{batchImageModelOptions.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}</select></label>
                {!batchMuseImageSelected && !batchFlowImageSelected && <label className="scene-media-field"><span>Độ phân giải ảnh</span><select aria-label="Độ phân giải ảnh áp dụng hàng loạt" value={batchMediaSettings.imageQuality} disabled={batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ imageQuality: event.target.value })}>{batchImageQualities.map((quality) => <option key={quality} value={quality}>{quality}</option>)}</select></label>}
                {batchImageDetailLevels.length > 0 && <label className="scene-media-field"><span>Detail level</span><select aria-label="Detail level ảnh áp dụng hàng loạt" value={batchMediaSettings.imageDetailLevel} disabled={batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ imageDetailLevel: event.target.value as MediaGenerationSettings["imageDetailLevel"] })}>{batchImageDetailLevels.map((level) => <option key={level} value={level}>{IMAGE_DETAIL_LEVEL_LABELS[level]}</option>)}</select></label>}
                <label className="scene-media-field"><span>Hệ thống tạo video</span><select aria-label="Hệ thống tạo video áp dụng hàng loạt" value={batchSeedanceHiddenSelected ? "__hidden_seedance__" : batchMaxH3HiddenSelected ? "__hidden_maxh3__" : batchMediaSettings.videoProvider === "higgsfield" ? "maivideo" : batchMediaSettings.videoProvider} disabled={batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ videoProvider: event.target.value as MediaGenerationSettings["videoProvider"] })}>
                  {batchSeedanceHiddenSelected && <option value="__hidden_seedance__" disabled>Seedance trực tiếp · tạm ẩn</option>}{batchMaxH3HiddenSelected && <option value="__hidden_maxh3__" disabled>{batchHiddenProviderLabel} · tạm ẩn</option>}<option value="maivideo">MaiVideo</option><option value="muse">Muse.ai · Seedance Gateway</option><option value="flow">Flow · Seedance Gateway</option><option value="novai">Nov AI</option>
                </select></label>
                {batchSeedanceHiddenSelected && <small className="scene-media-settings-help">Dự án đang dùng Seedance trực tiếp từ seedance.maivideo.top, hiện tạm ẩn. Chọn MaiVideo, Muse.ai, Flow hoặc MaxH3 để tạo video mới.</small>}
                {batchMediaAccountSelected && <label className="scene-media-field"><span>{batchFlowSelected || batchFlowImageSelected ? "API key Seedance · Flow" : batchMuseSelected || batchMuseImageSelected ? "API key Seedance · Muse.ai" : "Tài khoản Seedance"}</span><select aria-label="Tài khoản API ảnh và video áp dụng hàng loạt" value={batchMediaSettings.seedanceAccountId === defaultSeedanceAccountId ? "" : batchMediaSettings.seedanceAccountId || ""} disabled={batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ seedanceAccountId: event.target.value })}>
                  <option value="">Mặc định{seedanceAccounts.find((account) => account.id === defaultSeedanceAccountId) ? ` · ${seedanceAccounts.find((account) => account.id === defaultSeedanceAccountId)?.name}` : " · chưa kết nối"}</option>
                  {seedanceAccounts.filter((account) => account.id !== defaultSeedanceAccountId).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                </select><small className="scene-media-settings-help"><Link href="/settings#seedance-login">{seedanceAccounts.length ? "Quản lý tài khoản" : "Kết nối API key Seedance"}</Link></small></label>}
                {batchSeedanceSelected && <label className="scene-media-field"><span>Chế độ chat Seedance</span><select aria-label="Chế độ chat Seedance áp dụng hàng loạt" value={batchMediaSettings.seedanceChatMode} disabled={batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ seedanceChatMode: event.target.value === "Pro" ? "Pro" : "Fast" })}><option value="Fast">Fast · mặc định</option><option value="Pro">Pro</option></select></label>}
                <label className="scene-media-field"><span>Model video</span><select aria-label="Model video áp dụng hàng loạt" value={batchSeedanceHiddenSelected ? "__hidden_seedance__" : batchMaxH3HiddenSelected ? "__hidden_maxh3__" : batchMediaSettings.videoModel} disabled={batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => {
                  const selected = batchVideoModelOptions.find((item) => item.id === event.target.value);
                  const videoQuality = selected?.qualities.length && !selected.qualities.includes(batchMediaSettings.videoQuality) ? selected.qualities[0] : batchMediaSettings.videoQuality;
                  updateBatchMediaSettings({ videoProvider: selected?.provider || batchMediaSettings.videoProvider, videoModel: event.target.value, videoQuality, videoDurationSec: normalizeVideoDuration(batchMediaSettings.videoDurationSec, selected, videoQuality), ...(selected?.supportsMultiShot === false ? { videoMultiShot: false } : {}), ...(selected?.supportsAudio === false ? { videoAudio: false } : {}), ...(selected?.supportsOffPeak === false ? { videoOffPeak: false } : {}) });
                }}>{batchSeedanceHiddenSelected && <option value="__hidden_seedance__" disabled>Model Seedance trực tiếp · tạm ẩn</option>}{batchMaxH3HiddenSelected && <option value="__hidden_maxh3__" disabled>Model {batchHiddenProviderLabel} · tạm ẩn</option>}{batchVideoModelOptions.map((model) => <option key={model.id} value={model.id}>{videoModelOptionDisplayLabel(model)}</option>)}</select></label>
                {batchMaxH3HiddenSelected && <small className="scene-media-settings-help">{batchHiddenProviderLabel} hiện đang tạm ẩn trong Phim AI. Chọn hệ thống video khác để tạo video mới.</small>}
                <label className="scene-media-field"><span>Chất lượng video</span>{batchProviderAccountSelected ? <select aria-label="Chất lượng video áp dụng hàng loạt" value="profile" disabled><option value="profile">{batchFlowSelected ? "720p · 1080p nếu có" : batchMuseSelected ? "Theo profile Muse.ai" : "Theo profile Seedance"}</option></select> : <select aria-label="Chất lượng video áp dụng hàng loạt" value={batchMediaSettings.videoQuality} disabled={batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ videoQuality: event.target.value })}>{batchVideoQualities.map((quality) => <option key={quality} value={quality}>{videoQualityOptionDisplayLabel(selectedBatchVideoModel, quality)}</option>)}</select>}</label>
                <label className="scene-media-field"><span>Thời lượng clip</span><select aria-label="Thời lượng clip áp dụng hàng loạt" value={batchMediaSettings.videoDurationMode} disabled={project.presetId === "ai-drama" || batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ videoDurationMode: event.target.value === "fixed" ? "fixed" : "scene" })}>
                  <option value="scene">Theo thời lượng từng cảnh</option>{project.presetId !== "ai-drama" && <option value="fixed">Cố định theo giây</option>}
                </select>{project.presetId !== "ai-drama" && batchMediaSettings.videoDurationMode === "fixed" && <select aria-label="Số giây clip cố định áp dụng hàng loạt" value={batchMediaSettings.videoDurationSec} disabled={batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ videoDurationSec: Number(event.target.value) })}>{batchVideoDurationChoices.map((seconds) => <option key={seconds} value={seconds}>{seconds} giây</option>)}</select>}{project.presetId === "ai-drama" && <small className="scene-media-settings-help">{batchMuseSelected ? "Muse.ai nhận clip 5, 10 hoặc 15 giây khớp từng cảnh." : batchFlowSelected ? "Flow nhận clip 5–15 giây; thời lượng cảnh được làm tròn lên giây phù hợp." : "Phim AI dùng thời lượng từng cảnh từ 5 đến 15 giây, tùy model hỗ trợ."}</small>}</label>
                {batchFlowSelected && <label className="scene-media-field"><span>Tham chiếu Flow</span>{isFlowStoryOnlyPreset(project.presetId)
                  ? <select aria-label="Tham chiếu Flow áp dụng hàng loạt" value="ingredients" disabled><option value="ingredients">Ingredients / References · Story</option></select>
                  : <select aria-label="Tham chiếu Flow áp dụng hàng loạt" value={batchMediaSettings.flowReferenceMode} disabled={batchMediaBusy || sceneMediaSettingsSaving} onChange={(event) => updateBatchMediaSettings({ flowReferenceMode: event.target.value === "frames" ? "frames" : "ingredients" })}><option value="ingredients">Ingredients / References</option><option value="frames">Frames · khung đầu và cuối</option></select>}</label>}
                {batchVideoModelAvailabilityWarning && <div className={`video-model-availability-alert ${batchVideoModelAvailability.status || "disabled"}`} role="alert">{batchVideoModelAvailabilityWarning}</div>}
              </div>
              <div className="scene-media-toggles batch-media-toggles">
                <label><input type="checkbox" checked={batchMediaSettings.imageUseCharacterReferences} disabled={batchMediaBusy} onChange={(event) => updateBatchMediaSettings({ imageUseCharacterReferences: event.target.checked })} /><span>Hồ sơ nhân vật cho ảnh cảnh</span></label>
                <label><input type="checkbox" checked={batchMediaSettings.imageUsePropReferences} disabled={batchMediaBusy} onChange={(event) => updateBatchMediaSettings({ imageUsePropReferences: event.target.checked })} /><span>Ảnh đạo cụ cho ảnh cảnh</span></label>
                {!batchProviderAccountSelected && <>
                  <label><input type="checkbox" checked={batchPixverseSelected ? true : batchMediaSettings.videoMultiShot} disabled={batchMediaBusy || batchPixverseSelected || selectedBatchVideoModel?.supportsMultiShot === false} onChange={(event) => updateBatchMediaSettings({ videoMultiShot: event.target.checked })} /><span>Multi-shot{batchPixverseSelected ? " · luôn bật với PixVerse" : ""}</span></label>
                  <label><input type="checkbox" checked={batchPixverseSelected ? true : batchMediaSettings.videoAudio} disabled={batchMediaBusy || batchPixverseSelected || selectedBatchVideoModel?.supportsAudio === false} onChange={(event) => updateBatchMediaSettings({ videoAudio: event.target.checked })} /><span>Âm thanh model{batchPixverseSelected ? " · luôn bật với PixVerse" : ""}</span></label>
                  <label><input type="checkbox" checked={batchVideoOffPeakRequired || (selectedBatchVideoModel?.supportsOffPeak === false ? false : batchMediaSettings.videoOffPeak)} disabled={batchMediaBusy || batchVideoOffPeakRequired || selectedBatchVideoModel?.supportsOffPeak === false} onChange={(event) => updateBatchMediaSettings({ videoOffPeak: event.target.checked })} /><span>{batchVideoOffPeakRequired ? "Off-peak · bắt buộc với PixVerse" : selectedBatchVideoModel?.supportsOffPeak === false ? "Off-peak · không hỗ trợ" : "Off-peak"}</span></label>
                </>}
                <label><input type="checkbox" checked={batchMediaSettings.videoUseCharacterReferences} disabled={batchFlowFramesSelected || batchMediaBusy} onChange={(event) => updateBatchMediaSettings({ videoUseCharacterReferences: event.target.checked })} /><span>{batchFlowFramesSelected ? "Ảnh nhân vật · chỉ Ingredients" : "Ảnh nhân vật cho video"}</span></label>
                <label><input type="checkbox" checked={batchMediaSettings.videoUseLocationReferences} disabled={batchFlowFramesSelected || batchMediaBusy} onChange={(event) => updateBatchMediaSettings({ videoUseLocationReferences: event.target.checked })} /><span>{batchFlowFramesSelected ? "Ảnh bối cảnh · chỉ Ingredients" : project.presetId === "ai-drama" ? "Ảnh & mô tả bối cảnh cho video" : "Ảnh bối cảnh (chỉ dùng khi tắt ảnh cảnh)"}</span></label>
                <label><input type="checkbox" checked={batchMediaSettings.videoUsePropReferences} disabled={batchFlowFramesSelected || batchMediaBusy} onChange={(event) => updateBatchMediaSettings({ videoUsePropReferences: event.target.checked })} /><span>{batchFlowFramesSelected ? "Ảnh đạo cụ · chỉ Ingredients" : "Ảnh đạo cụ cho video"}</span></label>
                <label><input type="checkbox" checked={batchMediaSettings.videoUseSceneImageReference} disabled={batchFlowFramesSelected || batchMediaBusy} onChange={(event) => updateBatchMediaSettings({ videoUseSceneImageReference: event.target.checked })} /><span>{batchFlowFramesSelected ? "Ảnh cảnh làm khung đầu Flow · bắt buộc" : "Ảnh cảnh làm tham chiếu"}</span></label>
              </div>
              <div className="batch-media-regenerate">
                <span>Tuỳ chọn ghi đè media đã có</span>
                <div className="scene-media-toggles">
                  <label><input type="checkbox" checked={batchRegenerateImages} disabled={batchMediaBusy} onChange={(event) => setBatchRegenerateImages(event.target.checked)} /><span>Tạo lại ảnh đã có</span></label>
                  <label><input type="checkbox" checked={batchRegenerateVideos} disabled={batchMediaBusy || videoQueueRunning} onChange={(event) => setBatchRegenerateVideos(event.target.checked)} /><span>Tạo lại video AI đã có</span></label>
                </div>
              </div>
              {batchMediaSettings.videoDurationMode === "scene" && <small className={`batch-media-duration-note ${batchOverLimitCount ? "warning" : ""}`}>
                {batchOverLimitCount
                  ? `${batchOverLimitCount} cảnh dài hơn giới hạn ${batchVideoMaxDuration}s của model/chất lượng đã chọn; clip sẽ được tạo tối đa ${batchVideoMaxDuration}s và lặp phần còn lại khi ghép. Hãy chọn model hỗ trợ clip dài hơn nếu cần chuyển động xuyên suốt.`
                  : batchSeedanceSelected ? `Seedance chỉ nhận clip 5, 10 hoặc 15 giây; mỗi cảnh được làm tròn lên mốc kế tiếp.`  : batchMuseSelected ? `Muse.ai nhận clip 5, 10 hoặc 15 giây; mỗi cảnh được làm tròn lên mốc kế tiếp.` : batchFlowSelected ? `Flow nhận 5–15 giây; mỗi cảnh được làm tròn lên giây phù hợp.` : `Theo timecode cảnh · tối đa ${batchVideoMaxDuration}s/model · nhóm này tối đa ${Math.max(0, ...filteredScenes.map((scene) => Math.ceil(sceneDurationSeconds(scene, project.sceneDurationSec))))}s.`}
              </small>}
              {(mediaCatalogError || mediaCatalog?.videoError) && batchMediaSettings.videoProvider === "maivideo" && <small className="batch-media-duration-note warning">Không tải được model catalog MaiVideo; đang giữ lựa chọn đã lưu. Kiểm tra API key MaiVideo để chọn model khác.</small>}
            </details>
          </>
        )}
        {!scenesLoading && !sceneError && scenes.length > 0 && filteredScenes.length > 0 && (
          <>
          {scenePaginationBar}
          <div className="scene-table-scroll">
            <div className="scene-table" role="table" aria-label="Danh sách cảnh">
              <div className="scene-table-head" role="rowgroup"><div className="scene-table-row" role="row"><span role="columnheader">Cảnh</span><span role="columnheader">Mô tả / thoại</span><span role="columnheader">Hồ sơ</span><span role="columnheader">AI pre-check</span><span role="columnheader">Duyệt</span><span role="columnheader">Media</span><span role="columnheader">TTS</span></div></div>
              <div className="scene-table-body" role="rowgroup">
                {visibleFilteredScenes.map((scene) => {
                  const media = scene.media;
                  const voice = sceneText(scene, "dialogue_or_voiceover", "voiceText", "voiceover");
                  const audio = sceneAudioRecord(scene);
                  const dialogueSegments = project.presetId === "ai-drama" ? getSceneDialogueSegments(scene) : [];
                  const readyDialogueSegments = dialogueSegments.filter((segment) => Boolean(segment.audio?.localPath)).length;
                  const ttsReady = project.presetId === "ai-drama" ? dialogueSegments.length > 0 && readyDialogueSegments === dialogueSegments.length : Boolean(audio.localPath);
                  const ttsPending = project.presetId === "ai-drama" ? dialogueSegments.length > 0 : Boolean(voice);
                  const review = sceneReviewStatus(scene);
                  const aiReview = sceneAiReview(scene);
                  const characterIds = sceneCharacterIds(scene);
                  const sceneLocId = sceneLocationId(scene);
                  const location = sceneLocId ? locationsById.get(sceneLocId) : undefined;
                  const description = sceneText(scene, "purpose", "beat_summary") || "Cảnh chưa có mô tả";
                  const summary = project.presetId === "ai-drama" && dialogueSegments.length
                    ? dialogueSegments.map((segment) => segment.text).join(" · ")
                    : voice || sceneText(scene, "video_prompt", "videoPrompt");
                  return <div role="row" tabIndex={0} aria-label={`${sceneNumberLabel(scene)}: ${sceneAiReviewLabel(aiReview.status)} · ${sceneReviewLabel(review)} · ${sceneMediaKindLabel(media, project.presetId === "ai-drama")} · ${compactSceneText(description, 90)}`} className={`scene-table-row scene-table-item ${selectedScene?.id === scene.id ? "active" : ""}`} key={`${scene.chunkId}-${scene.id}`} onClick={() => setSelectedSceneId(scene.id)} onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    setSelectedSceneId(scene.id);
                  }}>
                    <span className="scene-table-cell scene-table-ident" role="cell"><span className="scene-list-id">{sceneNumberLabel(scene)}</span>{scene.referenceImagePreviewUrl && <img className="scene-list-reference" src={`${scene.referenceImagePreviewUrl}${scene.referenceImagePreviewUrl.includes("?") ? "&" : "?"}thumbnail=1`} alt="" loading="lazy" decoding="async" />}<small>{scene.chunkId}</small></span>
                    <span className="scene-table-cell scene-table-copy" role="cell"><strong>{description}</strong><small>{compactSceneText(summary || "Chưa có thoại hoặc prompt", 160)}</small></span>
                    <span className="scene-table-cell scene-table-profiles" role="cell"><strong>{characterIds.length} nhân vật</strong><small>{location?.name || "Chưa gán bối cảnh"}</small></span>
                    <span className="scene-table-cell scene-table-status" role="cell"><span className={`scene-ai-badge ${sceneAiReviewTone(aiReview.status)}`}>{sceneAiReviewLabel(aiReview.status)}</span><small>{aiReview.score ? `${aiReview.score}/100` : "Chưa có điểm"}</small></span>
                    <span className="scene-table-cell scene-table-status" role="cell"><span className={`scene-review-badge ${sceneReviewTone(review)}`}>{sceneReviewLabel(review)}</span></span>
                    <span className="scene-table-cell scene-table-status" role="cell"><strong>{sceneMediaKindLabel(media, project.presetId === "ai-drama")}</strong><small>{sceneMediaReady(media, project.presetId === "ai-drama") ? "Sẵn sàng" : media?.status === "failed" ? "Lỗi" : media?.status === "ready" ? "Cần tạo video" : "Chưa tạo"}</small></span>
                    <span className="scene-table-cell scene-table-status" role="cell"><span className={`scene-tts-badge ${ttsReady ? "ready" : ttsPending ? "pending" : "not-needed"}`}>{project.presetId === "ai-drama" ? `${readyDialogueSegments}/${dialogueSegments.length}` : audio.localPath ? "Có TTS" : voice ? "Chưa TTS" : "Không lời"}</span></span>
                  </div>;
                })}
              </div>
            </div>
          </div>
          {scenePaginationBar}
          </>
        )}
        {!scenesLoading && !sceneError && !filteredScenes.length && scenes.length > 0 && <div className="scene-review-empty">Không có cảnh khớp bộ lọc. Hãy đổi điều kiện tìm kiếm.</div>}
        {!scenesLoading && !sceneError && sceneDetailOpen && selectedScene && (
          <div className="scene-detail-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSceneDetailOpen(false); }} onKeyDown={(event) => { if (event.key === "Escape") setSceneDetailOpen(false); }}>
            <article className="scene-detail scene-detail-modal" role="dialog" aria-modal="true" aria-labelledby="selected-scene-detail-title">
              <button className="scene-detail-close" type="button" autoFocus onClick={() => setSceneDetailOpen(false)} aria-label="Đóng chi tiết cảnh">×</button>
              <div className="scene-detail-heading">
                <div><div className="section-kicker">{selectedScene.chunkId}</div><h3 id="selected-scene-detail-title">{sceneNumberLabel(selectedScene)} · {sceneText(selectedScene, "purpose", "beat_summary") || "Scene detail"}</h3></div>
                <div className="scene-detail-badges"><span className={`scene-media-status ${sceneMediaReady(selectedMedia, project.presetId === "ai-drama") ? "ready" : "missing"}`}><span className="status-dot" />{sceneMediaKindLabel(selectedMedia, project.presetId === "ai-drama")}</span>{selectedMedia?.kind === "video" && selectedMedia.durationSec && <span className="scene-media-status ready">Clip gốc · {selectedMedia.durationSec}s</span>}<span className={`scene-ai-badge ${sceneAiReviewTone(selectedAiReview.status)}`}>{sceneAiReviewLabel(selectedAiReview.status)} · {selectedAiReview.score}</span><span className={`scene-review-badge ${sceneReviewTone(selectedReviewStatus)}`}>{sceneReviewLabel(selectedReviewStatus)}</span></div>
              </div>
              <div className="scene-preview-frame">
                {selectedMedia?.status === "ready" && selectedScene.previewUrl
                  ? selectedMedia.kind === "image"
                    ? <img src={selectedScene.previewUrl} alt={sceneNumberLabel(selectedScene)} />
                    : <video key={selectedScene.previewUrl} src={selectedScene.previewUrl} controls preload="metadata" />
                  : <div className="scene-preview-placeholder"><Icon name="play" size={26} /><span>Chưa có media preview cho cảnh này.</span></div>}
              </div>
              <div className="scene-reference-frame-card">
                <div className="scene-reference-frame-copy"><strong>Ảnh cảnh AI</strong><small>{selectedReferenceImage?.stale ? "Ảnh đã cũ · video vẫn có thể dùng ảnh này" : selectedReferenceImage ? "Ảnh cảnh này được dùng để tạo video" : selectedCharacterIds.length && selectedSceneLocation ? "Tạo từ hồ sơ nhân vật và bối cảnh đã gán" : selectedSceneLocation ? "Tạo từ hồ sơ bối cảnh đã gán" : selectedCharacterIds.length ? "Tạo từ hồ sơ nhân vật đã gán" : "Chưa gán hồ sơ tham chiếu"}</small></div>
                {selectedReferenceImageUrl
                  ? <img src={selectedReferenceImageUrl} alt={`Ảnh cảnh ${sceneNumberLabel(selectedScene)}`} />
                  : <div className="scene-reference-frame-empty">Chưa có ảnh cảnh</div>}
                {Array.isArray(selectedReferenceImage?.referenceCharacterIds) && selectedReferenceImage.referenceCharacterIds.length > 0 && <span className="scene-reference-frame-meta">Có {selectedReferenceImage.referenceCharacterIds.length} ảnh nhân vật</span>}
                {selectedReferenceImage?.referenceLocationId && <span className="scene-reference-frame-meta">Có ảnh bối cảnh: {project.locations?.find((location) => location.id === selectedReferenceImage.referenceLocationId)?.name || "đã tham chiếu"}</span>}
              </div>
              <div className="scene-detail-actions">
                <button className="secondary-button compact" type="button" onClick={() => void generateSceneImage(selectedScene)} disabled={Boolean(generatingSceneKinds[selectedScene.id]) || selectedScene.mediaJob?.status === "queued" || selectedScene.mediaJob?.status === "running" || sceneMediaSettingsSaving || batchMediaBusy || videoQueueRunning || ttsRunning || scriptBlocksIndependentTasks}>
                  <Icon name="spark" size={14} />{selectedScene.mediaJob?.kind === "image" && selectedScene.mediaJob.status === "queued" ? "Ảnh đang chờ…" : selectedScene.mediaJob?.kind === "image" && selectedScene.mediaJob.status === "running" ? "Đang tạo ảnh cảnh…" : generatingSceneKinds[selectedScene.id] === "image" ? "Đang xếp ảnh cảnh…" : selectedReferenceImage ? "Tạo lại ảnh cảnh" : "Tạo ảnh cảnh"}
                </button>
                {selectedScene.mediaJob?.kind === "image" && (selectedScene.mediaJob.status === "queued" || selectedScene.mediaJob.status === "running") && <button className="secondary-button compact cancel-action-button" type="button" onClick={() => void cancelSceneImageJobs([selectedScene.id])} disabled={Boolean(cancellingImageSceneIds[selectedScene.id]) || batchCancellingImages}>
                  <Icon name="close" size={14} />{cancellingImageSceneIds[selectedScene.id] ? "Đang huỷ…" : "Huỷ tạo ảnh"}
                </button>}
                <button className="primary-button" type="button" onClick={() => void generateSceneVideo(selectedScene)} disabled={batchSeedanceHiddenSelected || Boolean(generatingSceneKinds[selectedScene.id]) || selectedScene.mediaJob?.status === "queued" || selectedScene.mediaJob?.status === "running" || sceneMediaSettingsSaving || batchMediaBusy || videoQueueRunning || ttsRunning || scriptBlocksIndependentTasks}>
                  <Icon name="play" size={15} />{selectedScene.mediaJob?.kind === "video" && selectedScene.mediaJob.status === "queued" ? "Video đang chờ…" : selectedScene.mediaJob?.kind === "video" && selectedScene.mediaJob.status === "running" ? "Đang tạo video…" : generatingSceneKinds[selectedScene.id] === "video" ? "Đang xếp video…" : selectedMedia?.kind === "video" ? "Tạo lại video AI" : "Tạo video AI"}
                </button>
                {selectedScene.mediaJob?.kind === "video" && (selectedScene.mediaJob.status === "queued" || selectedScene.mediaJob.status === "running") && <button className="secondary-button compact cancel-action-button" type="button" onClick={() => void cancelSceneVideoJobs([selectedScene.id])} disabled={Boolean(cancellingVideoSceneIds[selectedScene.id]) || batchCancellingVideos}>
                  <Icon name="close" size={14} />{cancellingVideoSceneIds[selectedScene.id] ? "Đang huỷ…" : "Huỷ tạo video"}
                </button>}
                {selectedMedia?.sourceUrl && <a className="secondary-button compact" href={selectedMedia.sourceUrl} target="_blank" rel="noreferrer">Mở nguồn</a>}
                <div className="scene-nav-actions"><button className="secondary-button compact" type="button" onClick={() => moveSelectedScene(-1)} disabled={selectedFilteredIndex <= 0} aria-label="Cảnh trước">← Trước</button><span>{selectedFilteredIndex + 1} / {filteredScenes.length}</span><button className="secondary-button compact" type="button" onClick={() => moveSelectedScene(1)} disabled={selectedFilteredIndex < 0 || selectedFilteredIndex >= filteredScenes.length - 1} aria-label="Cảnh sau">Sau →</button></div>
              </div>
              {selectedScene.mediaJob?.status === "failed" && <small className="scene-media-job-status error" role="status">{formatSceneMediaJobLabel(selectedScene.mediaJob)}</small>}
              {(selectedScene.mediaJob?.status === "queued" || selectedScene.mediaJob?.status === "running") && <small className="scene-media-job-status" role="status">{formatSceneMediaJobLabel(selectedScene.mediaJob)}</small>}
              <details className="scene-detail-disclosure">
                <summary><span><strong>Ảnh & video</strong><small>Ảnh {imageModelDisplayName(selectedSceneMediaSettings.imageModel)}{!sceneMuseImageSelected && !sceneFlowImageSelected ? ` · ${selectedSceneMediaSettings.imageQuality}${selectedImageDetailLevels.length ? ` · ${IMAGE_DETAIL_LEVEL_LABELS[selectedSceneMediaSettings.imageDetailLevel]}` : ""}` : ""} / {sceneSeedanceHiddenSelected ? "Seedance trực tiếp · tạm ẩn" : sceneMaxH3HiddenSelected ? `${sceneHiddenProviderLabel} · tạm ẩn` : `${videoProviderDisplayName(selectedSceneMediaSettings.videoProvider)} · ${videoModelDisplayName(selectedSceneMediaSettings.videoModel, selectedSceneMediaSettings.videoProvider)}`}{sceneMuseSelected ? " · profile mặc định" : !sceneSeedanceHiddenSelected && !sceneMaxH3HiddenSelected ? ` · ${selectedSceneMediaSettings.videoQuality}` : ""} · {selectedSceneRequestedVideoDuration}s · khung hình {project.aspectRatio}</small></span><span className="scene-detail-disclosure-status">{hasSceneMediaOverride ? "Riêng cảnh" : "Theo project"}</span></summary>
                <section className="scene-media-settings-card" aria-label="Cấu hình tạo ảnh và video cho cảnh">
                  <div className="scene-media-settings-heading"><div><strong>Cấu hình tạo ảnh & video cho cảnh này</strong><small>Khung hình {project.aspectRatio} được lấy từ dự án và áp dụng cho cả ảnh lẫn video. Mỗi cảnh có thể dùng model riêng; mặc định kế thừa cấu hình project.</small></div><span>{sceneMediaSettingsSaving ? "Đang lưu…" : selectedSceneMediaJobActive ? "Đang chạy job · cấu hình cảnh tạm khóa" : hasSceneMediaOverride ? "Lưu riêng cho cảnh" : "Theo project"}</span></div>
                  <div className="scene-media-settings-grid">
                  <label className="scene-media-field"><span>Model ảnh</span><select aria-label="Model ảnh cho cảnh" value={selectedSceneMediaSettings.imageModel} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => updateSelectedSceneMediaSettings({ imageModel: event.target.value })}>
                    {imageModelOptions.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
                  </select></label>
                  {!sceneMuseImageSelected && !sceneFlowImageSelected && <label className="scene-media-field"><span>Độ phân giải ảnh</span><select aria-label="Độ phân giải ảnh cho cảnh" value={selectedSceneMediaSettings.imageQuality} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => updateSelectedSceneMediaSettings({ imageQuality: event.target.value })}>
                    {imageQualities.map((quality) => <option key={quality} value={quality}>{quality}</option>)}
                  </select></label>}
                  {selectedImageDetailLevels.length > 0 && <label className="scene-media-field"><span>Detail level</span><select aria-label="Detail level ảnh cho cảnh" value={selectedSceneMediaSettings.imageDetailLevel} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => updateSelectedSceneMediaSettings({ imageDetailLevel: event.target.value as MediaGenerationSettings["imageDetailLevel"] })}>{selectedImageDetailLevels.map((level) => <option key={level} value={level}>{IMAGE_DETAIL_LEVEL_LABELS[level]}</option>)}</select></label>}
                  <label className="scene-media-field"><span>Hệ thống tạo video</span><select aria-label="Hệ thống tạo video cho cảnh" value={sceneSeedanceHiddenSelected ? "__hidden_seedance__" : sceneMaxH3HiddenSelected ? "__hidden_maxh3__" : selectedSceneMediaSettings.videoProvider === "higgsfield" ? "maivideo" : selectedSceneMediaSettings.videoProvider} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => updateSelectedSceneMediaSettings({ videoProvider: event.target.value as MediaGenerationSettings["videoProvider"] })}>
                    {sceneSeedanceHiddenSelected && <option value="__hidden_seedance__" disabled>Seedance trực tiếp · tạm ẩn</option>}{sceneMaxH3HiddenSelected && <option value="__hidden_maxh3__" disabled>{sceneHiddenProviderLabel} · tạm ẩn</option>}<option value="maivideo">MaiVideo</option><option value="muse">Muse.ai · Seedance Gateway</option><option value="flow">Flow · Seedance Gateway</option><option value="novai">Nov AI</option>
                  </select></label>
                  {sceneMediaAccountSelected && <label className="scene-media-field"><span>{sceneFlowSelected || sceneFlowImageSelected ? "API key Seedance · Flow" : sceneMuseSelected || sceneMuseImageSelected ? "API key Seedance · Muse.ai" : "Tài khoản Seedance"}</span><select aria-label="Tài khoản API ảnh và video cho cảnh" value={selectedSceneMediaSettings.seedanceAccountId === defaultSeedanceAccountId ? "" : selectedSceneMediaSettings.seedanceAccountId || ""} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => updateSelectedSceneMediaSettings({ seedanceAccountId: event.target.value })}>
                    <option value="">Mặc định{seedanceAccounts.find((account) => account.id === defaultSeedanceAccountId) ? ` · ${seedanceAccounts.find((account) => account.id === defaultSeedanceAccountId)?.name}` : " · chưa kết nối"}</option>
                    {seedanceAccounts.filter((account) => account.id !== defaultSeedanceAccountId).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                  </select><small className="scene-media-settings-help"><Link href="/settings#seedance-login">{seedanceAccounts.length ? "Quản lý tài khoản" : "Kết nối API key Seedance"}</Link></small></label>}
                  {sceneSeedanceSelected && <label className="scene-media-field"><span>Chế độ chat Seedance</span><select aria-label="Chế độ chat Seedance cho cảnh" value={selectedSceneMediaSettings.seedanceChatMode} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => updateSelectedSceneMediaSettings({ seedanceChatMode: event.target.value === "Pro" ? "Pro" : "Fast" })}><option value="Fast">Fast · mặc định</option><option value="Pro">Pro</option></select></label>}
                  <label className="scene-media-field"><span>Model video</span><select aria-label="Model video cho cảnh" value={sceneSeedanceHiddenSelected ? "__hidden_seedance__" : sceneMaxH3HiddenSelected ? "__hidden_maxh3__" : selectedSceneMediaSettings.videoModel} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => updateSelectedSceneMediaSettings({ videoModel: event.target.value })}>
                    {sceneSeedanceHiddenSelected && <option value="__hidden_seedance__" disabled>Model Seedance trực tiếp · tạm ẩn</option>}
                    {sceneMaxH3HiddenSelected && <option value="__hidden_maxh3__" disabled>Model {sceneHiddenProviderLabel} · tạm ẩn</option>}
                    {videoModelOptions.map((model) => <option key={model.id} value={model.id}>{videoModelOptionDisplayLabel(model)}</option>)}
                  </select></label>
                  {sceneSeedanceHiddenSelected && <small className="scene-media-settings-help">Dự án đang dùng Seedance trực tiếp từ seedance.maivideo.top, hiện tạm ẩn. Chọn MaiVideo, Muse.ai hoặc Flow để tạo video mới.</small>}
                  {sceneMaxH3HiddenSelected && <small className="scene-media-settings-help">{sceneHiddenProviderLabel} hiện đang tạm ẩn trong Phim AI. Chọn hệ thống video khác để tạo video mới.</small>}
                  <label className="scene-media-field"><span>Chất lượng video</span>{sceneProviderAccountSelected ? <select aria-label="Chất lượng video cho cảnh" value="profile" disabled><option value="profile">{sceneFlowSelected ? "720p · 1080p nếu có" : sceneMuseSelected ? "Theo profile Muse.ai" : "Theo profile Seedance"}</option></select> : <select aria-label="Chất lượng video cho cảnh" value={selectedSceneMediaSettings.videoQuality} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => updateSelectedSceneMediaSettings({ videoQuality: event.target.value })}>
                    {videoQualities.map((quality) => <option key={quality} value={quality}>{videoQualityOptionDisplayLabel(selectedVideoModel, quality)}</option>)}
                  </select>}</label>
                  <label className="scene-media-field"><span>Thời lượng clip</span><select aria-label="Thời lượng video cho cảnh" value={selectedSceneMediaSettings.videoDurationMode === "scene" ? "scene" : String(selectedSceneMediaSettings.videoDurationSec)} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => event.target.value === "scene" ? updateSelectedSceneMediaSettings({ videoDurationMode: "scene" }) : updateSelectedSceneMediaSettings({ videoDurationMode: "fixed", videoDurationSec: Number(event.target.value) })}>
                    <option value="scene">Theo cảnh · yêu cầu {scriptClipDuration}s</option>
                    {sceneVideoDurationChoices.map((seconds) => <option key={seconds} value={seconds}>{seconds} giây cố định</option>)}
                  </select></label>
                  {project.presetId === "ai-drama" && selectedSceneMediaSettings.videoDurationMode === "fixed" && (
                    <small className="scene-media-settings-help">Chỉ đổi độ dài clip khi tạo video. Mốc thời gian và lời thoại trong kịch bản vẫn giữ nguyên.</small>
                  )}
                  {sceneFlowSelected && <label className="scene-media-field"><span>Tham chiếu Flow</span>{isFlowStoryOnlyPreset(project.presetId)
                    ? <select aria-label="Tham chiếu Flow cho cảnh" value="ingredients" disabled><option value="ingredients">Ingredients / References · Story</option></select>
                    : <select aria-label="Tham chiếu Flow cho cảnh" value={selectedSceneMediaSettings.flowReferenceMode} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => updateSelectedSceneMediaSettings({ flowReferenceMode: event.target.value === "frames" ? "frames" : "ingredients" })}><option value="ingredients">Ingredients / References</option><option value="frames">Frames · khung đầu và cuối</option></select>}</label>}
                  {sceneVideoModelAvailabilityWarning && <div className={`video-model-availability-alert ${sceneVideoModelAvailability.status || "disabled"}`} role="alert">{sceneVideoModelAvailabilityWarning}</div>}
                  </div>
                  {(sceneFlowFramesSelected || batchFlowFramesSelected) && selectedScene && <div className="scene-media-fields">
                    <label className="scene-media-field"><span>Ảnh khung cuối</span><select aria-label="Chọn ảnh khung cuối Flow" value={selectedScene?.flowFrameEndSceneId || ""} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || batchMediaBusy} onChange={(event) => selectedScene && void updateFlowFrameEndScene(selectedScene, event.target.value)}>
                      <option value="">Chọn ảnh cảnh làm khung cuối…</option>
                      {flowFrameImageScenes.filter((scene) => scene.id !== selectedScene?.id).map((scene) => <option key={scene.id} value={scene.id}>{sceneNumberLabel(scene)} · {sceneFieldValue(scene, "title", "beat_summary", "purpose") || "Ảnh cảnh sẵn sàng"}</option>)}
                    </select><small className="scene-media-settings-help">Khung đầu lấy ảnh hiện tại của {selectedScene ? sceneNumberLabel(selectedScene) : "cảnh"}; khung cuối lấy ảnh cảnh được chọn. Flow gửi đúng hai ảnh theo thứ tự này.</small></label>
                  </div>}
                  <div className="scene-media-toggles">
                  <label><input type="checkbox" checked={selectedSceneMediaSettings.imageUseCharacterReferences} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive} onChange={(event) => updateSelectedSceneMediaSettings({ imageUseCharacterReferences: event.target.checked })} /><span>Hồ sơ nhân vật cho ảnh cảnh</span></label>
                  <label><input type="checkbox" checked={selectedSceneMediaSettings.imageUsePropReferences} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive} onChange={(event) => updateSelectedSceneMediaSettings({ imageUsePropReferences: event.target.checked })} /><span>Ảnh đạo cụ cho ảnh cảnh</span></label>
                  <label title="Bật: tạo ảnh cảnh là 1 ảnh khung đầu (thay vì storyboard 2×2 gồm 4 ô)."><input type="checkbox" checked={selectedSceneMediaSettings.imageSingleFrame} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive} onChange={(event) => updateSelectedSceneMediaSettings({ imageSingleFrame: event.target.checked })} /><span>Ảnh cảnh 1 ảnh (thay storyboard 4 ô)</span></label>
                  {!sceneProviderAccountSelected && <>
                    <label><input type="checkbox" checked={scenePixverseSelected ? true : selectedSceneMediaSettings.videoMultiShot} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || scenePixverseSelected || selectedVideoModel?.supportsMultiShot === false} onChange={(event) => updateSelectedSceneMediaSettings({ videoMultiShot: event.target.checked })} /><span>Multi-shot{scenePixverseSelected ? " · luôn bật với PixVerse" : ""}</span></label>
                    <label><input type="checkbox" checked={scenePixverseSelected ? true : selectedSceneMediaSettings.videoAudio} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || scenePixverseSelected || selectedVideoModel?.supportsAudio === false} onChange={(event) => updateSelectedSceneMediaSettings({ videoAudio: event.target.checked })} /><span>Âm thanh model{scenePixverseSelected ? " · luôn bật với PixVerse" : ""}</span></label>
                    <label><input type="checkbox" checked={sceneVideoOffPeakRequired || (selectedVideoModel?.supportsOffPeak === false ? false : selectedSceneMediaSettings.videoOffPeak)} disabled={sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive || sceneVideoOffPeakRequired || selectedVideoModel?.supportsOffPeak === false} onChange={(event) => updateSelectedSceneMediaSettings({ videoOffPeak: event.target.checked })} /><span>{sceneVideoOffPeakRequired ? "Off-peak · bắt buộc với PixVerse" : selectedVideoModel?.supportsOffPeak === false ? "Off-peak · không hỗ trợ" : "Off-peak"}</span></label>
                  </>}
                  <label><input type="checkbox" checked={selectedSceneMediaSettings.videoUseCharacterReferences} disabled={sceneFlowFramesSelected || batchFlowFramesSelected || sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive} onChange={(event) => updateSelectedSceneMediaSettings({ videoUseCharacterReferences: event.target.checked })} /><span>{sceneFlowFramesSelected || batchFlowFramesSelected ? "Ảnh nhân vật · chỉ Ingredients" : "Ảnh nhân vật cho video"}</span></label>
                  <label><input type="checkbox" checked={selectedSceneMediaSettings.videoUseLocationReferences} disabled={sceneFlowFramesSelected || batchFlowFramesSelected || sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive} onChange={(event) => updateSelectedSceneMediaSettings({ videoUseLocationReferences: event.target.checked })} /><span>{sceneFlowFramesSelected || batchFlowFramesSelected ? "Ảnh bối cảnh · chỉ Ingredients" : "Ảnh bối cảnh (chỉ gửi ảnh khi tắt ảnh cảnh)"}</span></label>
                  <label><input type="checkbox" checked={selectedSceneMediaSettings.videoUsePropReferences} disabled={sceneFlowFramesSelected || batchFlowFramesSelected || sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive} onChange={(event) => updateSelectedSceneMediaSettings({ videoUsePropReferences: event.target.checked })} /><span>{sceneFlowFramesSelected || batchFlowFramesSelected ? "Ảnh đạo cụ · chỉ Ingredients" : "Ảnh đạo cụ cho video"}</span></label>
                  <label><input type="checkbox" checked={selectedSceneMediaSettings.videoUseSceneImageReference} disabled={sceneFlowFramesSelected || sceneMediaSettingsSaving || Boolean(generatingSceneId) || selectedSceneMediaJobActive} onChange={(event) => updateSelectedSceneMediaSettings({ videoUseSceneImageReference: event.target.checked })} /><span>{sceneFlowFramesSelected ? "Ảnh cảnh làm khung đầu Flow · bắt buộc" : "Ảnh cảnh làm tham chiếu"}</span></label>
                  </div>
                  <small className="scene-media-settings-help">Mặc định tắt ảnh cảnh để video dùng ảnh nhân vật + ảnh bối cảnh (ít lệch bố cục hơn). Khi bật ảnh cảnh, hệ thống vẫn giữ ảnh nhân vật nếu đang bật (chỉ bỏ ảnh cảnh trước và ảnh bối cảnh).</small>
                  <small className="scene-media-settings-help">{sceneProviderAccountSelected ? `${sceneFlowSelected ? "Flow" : sceneMuseSelected ? "Muse.ai" : "Seedance"} · clip ${selectedSceneRequestedVideoDuration}s · dùng các ảnh tham chiếu đã bật.` : mediaCatalogError || (selectedSceneMediaSettings.videoProvider === "maivideo" && mediaCatalog?.videoError) ? "Không tải được danh sách model; đang dùng lựa chọn đã lưu." : `Cảnh ${Math.ceil(selectedSceneDuration)}s · clip ${selectedSceneRequestedVideoDuration}s${selectedSceneMediaSettings.videoDurationMode === "scene" && selectedSceneDuration > sceneVideoMaxDuration ? ` · giới hạn ${sceneVideoMaxDuration}s, phần dư lặp khi ghép` : ""}.`}</small>
                </section>
              </details>
              <details className="scene-detail-disclosure">
                <summary><span><strong>Nhân vật trong cảnh</strong><small>Ảnh hồ sơ giúp giữ đúng nhận diện khi tạo ảnh cảnh.</small></span><span className="scene-detail-disclosure-status">{sceneCharacterSaving ? "Đang lưu…" : `${selectedCharacterIds.length} đã chọn`}</span></summary>
                <section className="scene-character-assignment" aria-label="Chọn nhân vật cho cảnh">
                  <div className="scene-character-assignment-heading"><div><strong>Nhân vật xuất hiện trong cảnh</strong><small>Ảnh đã chọn sẽ được gửi làm reference image cho MaiVideo.</small></div><span>{sceneCharacterSaving ? "Đang lưu…" : `${selectedCharacterIds.length} đã chọn`}</span></div>
                  {characterProfiles.length ? <div className="scene-character-options">{characterProfiles.map((character) => <label className={`scene-character-option ${selectedCharacterIds.includes(character.id) ? "selected" : ""}`} key={character.id}>
                  <input type="checkbox" checked={selectedCharacterIds.includes(character.id)} disabled={sceneCharacterSaving} onChange={(event) => {
                    const nextIds = event.target.checked ? [...selectedCharacterIds, character.id] : selectedCharacterIds.filter((id) => id !== character.id);
                    void saveSceneReferences(nextIds);
                  }} />
                  <img src={profileThumbnailUrl(project.slug, "characters", character.id, character.updatedAt || character.referenceImagePath)} alt="" loading="lazy" decoding="async" />
                  <span><strong>{character.name}</strong><small>{character.description || "Ảnh nhận diện đã lưu"}</small></span>
                  </label>)}</div> : <p className="scene-character-empty">Thêm hồ sơ và ảnh nhân vật ở phần trên để gán cho cảnh này.</p>}
                </section>
              </details>
              <details className="scene-detail-disclosure">
                <summary><span><strong>Bối cảnh trong cảnh</strong><small>{selectedSceneLocation?.name || "Chưa gán hồ sơ bối cảnh"}</small></span><span className="scene-detail-disclosure-status">{sceneCharacterSaving ? "Đang lưu…" : selectedSceneLocation ? "Đã gán" : "Chọn bối cảnh"}</span></summary>
                <section className="scene-character-assignment" aria-label="Chọn bối cảnh cho cảnh">
                  <label className="scene-media-field"><span>Hồ sơ bối cảnh chính</span><select value={selectedSceneLocationId} disabled={sceneCharacterSaving || !locationProfiles.length} onChange={(event) => void saveSceneReferences(selectedCharacterIds, event.target.value)}>
                    <option value="">Không gán bối cảnh</option>{locationProfiles.map((location) => <option key={location.id} value={location.id}>{location.name}{location.aliases?.length ? ` · ${location.aliases.slice(0, 2).join(", ")}` : ""}</option>)}
                  </select></label>
                  {selectedSceneLocation && <div className="scene-location-selected"><img src={profileThumbnailUrl(project.slug, "locations", selectedSceneLocation.id, selectedSceneLocation.updatedAt || selectedSceneLocation.referenceImagePath)} alt={`Ảnh bối cảnh ${selectedSceneLocation.name}`} loading="lazy" decoding="async" /><span><strong>{selectedSceneLocation.name}</strong><small>{selectedSceneLocation.description || selectedSceneLocation.aliases?.join(", ") || "Ảnh tham chiếu bối cảnh"}</small></span></div>}
                  {!locationProfiles.length && <p className="scene-character-empty">Thêm hồ sơ bối cảnh ở phần trên để tự động đồng bộ với cảnh.</p>}
                </section>
              </details>
              <details className="scene-detail-disclosure">
                <summary><span><strong>Đạo cụ trong cảnh</strong><small>{selectedScene ? `${sceneReferencePropIds(selectedScene, "video").length} đạo cụ đã gắn` : "Chọn đạo cụ"}</small></span><span className="scene-detail-disclosure-status">{sceneCharacterSaving ? "Đang lưu…" : `${selectedScene ? sceneReferencePropIds(selectedScene, "video").length : 0} đã chọn`}</span></summary>
                <section className="scene-character-assignment" aria-label="Chọn đạo cụ cho cảnh">
                  {propProfiles.length && selectedScene ? <div className="scene-character-options">{propProfiles.map((prop) => {
                    const currentPropIds = sceneReferencePropIds(selectedScene, "video");
                    const checked = currentPropIds.includes(prop.id);
                    return <label className={`scene-character-option ${checked ? "selected" : ""}`} key={prop.id}>
                      <input type="checkbox" checked={checked} disabled={sceneCharacterSaving} onChange={(event) => {
                        const nextPropIds = event.target.checked ? [...currentPropIds, prop.id] : currentPropIds.filter((id) => id !== prop.id);
                        void saveSceneReferences(selectedCharacterIds, selectedSceneLocationId, nextPropIds);
                      }} />
                      {prop.referenceImagePath ? <img src={profileThumbnailUrl(project.slug, "props", prop.id, prop.updatedAt || prop.referenceImagePath)} alt="" loading="lazy" decoding="async" /> : <span className="ai-drama-scene-thumb ai-drama-scene-thumb-empty"><Icon name="image" size={14} /></span>}
                      <span><strong>{prop.name}</strong><small>{prop.scaleNote || prop.description || (prop.referenceImagePath ? "Có ảnh tham chiếu" : "Chưa có ảnh")}</small></span>
                    </label>;
                  })}</div> : <p className="scene-character-empty">Thêm hồ sơ đạo cụ ở tab Prompt đạo cụ để gán cho cảnh này.</p>}
                </section>
              </details>
              <details className="scene-detail-disclosure">
                <summary><span><strong>Voice & TTS</strong><small>{project.presetId === "ai-drama" ? `${selectedSceneDialogueReadyCount}/${selectedSceneDialogueSegments.length} câu có audio` : selectedSceneAudio.localPath ? `Đã có audio · ${String(selectedSceneAudio.voiceName || "OmniVoice")}` : selectedSceneVoice ? `Voice: ${selectedSceneVoice.name}` : "Chưa tạo audio"}</small></span><span className="scene-detail-disclosure-status">{sceneTtsSaving ? "Đang lưu…" : "Tùy chọn"}</span></summary>
                <section className="scene-tts-card" aria-label="Tạo và chọn voice cho cảnh">
                  <div className="scene-tts-heading"><div><small>VOICE CỦA CẢNH</small><strong>{project.presetId === "ai-drama" ? "TTS theo từng lượt thoại" : "Tạo và nghe TTS riêng"}</strong></div><span>{sceneTtsSaving ? "Đang lưu voice…" : project.presetId === "ai-drama" ? `${selectedSceneDialogueReadyCount}/${selectedSceneDialogueSegments.length} câu có audio` : selectedSceneAudio.localPath ? `Đã có audio · ${String(selectedSceneAudio.voiceName || "OmniVoice")}` : "Chưa tạo audio"}</span></div>
                  {project.presetId === "ai-drama" ? <>
                    <label className="scene-tts-field"><span>Nhân vật thoại chính</span><select value={selectedSceneSpeakerId} onChange={(event) => void saveSceneSpeaker(selectedScene, event.target.value)} disabled={sceneCharacterSaving || ttsRunning} aria-label="Chọn nhân vật thoại cho cảnh">
                      <option value="">Narrator / giọng mặc định</option>
                      {characterProfiles.map((character) => <option key={character.id} value={character.id}>{character.name}{character.voiceName ? ` · ${character.voiceName}` : " · chưa chọn voice"}</option>)}
                    </select><small>{selectedSceneSpeaker?.voiceName ? `TTS sẽ dùng ${selectedSceneSpeaker.voiceName} theo hồ sơ nhân vật.` : selectedSceneSpeaker ? "Hãy chọn voice cho nhân vật trong tab Phim AI." : "Chọn người thoại để TTS tự lấy voice theo nhân vật."}</small></label>
                    {voiceCatalogLoading && <small>Đang tải thư viện voice…</small>}
                  </> : <label className="scene-tts-field"><span>Giọng đọc cho {sceneNumberLabel(selectedScene)}</span><select value={selectedSceneVoiceId} onChange={(event) => void saveSceneTtsVoice(event.target.value)} disabled={voiceCatalogLoading || sceneTtsSaving || ttsRunning || !voiceCatalog?.voices.length} aria-label="Chọn voice cho cảnh hiện tại">
                    {!visibleSceneVoices.some((voice) => voice.id === selectedSceneVoiceId) && <option value="">Chọn voice…</option>}
                    {visibleSceneVoices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name} · {voiceLanguageLabel(voice.language)}{voice.gender ? ` · ${voice.gender}` : ""}</option>)}
                  </select><small>{voiceCatalogLoading ? "Đang tải danh sách voice từ MaiVideo…" : voiceCatalog?.voices.length ? "Voice được lưu riêng cho cảnh; lời đọc dùng ngôn ngữ video của project, bất kể ngôn ngữ hồ sơ voice." : "Không tải được danh sách voice MaiVideo. Kiểm tra API key trong Cài đặt."}</small></label>}
                  <div className="scene-tts-actions"><button className="primary-button compact" type="button" onClick={() => void generateSelectedSceneTts(project.presetId === "ai-drama" ? selectedSceneDialogueSegments.length > 0 && selectedSceneDialogueReadyCount === selectedSceneDialogueSegments.length : Boolean(selectedSceneAudio.localPath))} disabled={(project.presetId === "ai-drama" ? !selectedSceneDialogueSegments.length || selectedSceneDialogueMissingVoice : !selectedSceneVoice || !sceneText(selectedScene, "dialogue_or_voiceover", "voiceText", "voiceover")) || ttsRunning || renderRunning || scriptBlocksIndependentTasks || batchMediaBusy || videoQueueRunning || Boolean(dialogueTtsBatchProgress) || Boolean(generatingSceneId) || sceneTtsSaving}><Icon name={ttsRunning && ttsChunkId === selectedScene.chunkId ? "clock" : "spark"} size={14} />{ttsRunning && ttsChunkId === selectedScene.chunkId ? "Đang tạo voice…" : project.presetId === "ai-drama" ? selectedSceneDialogueReadyCount === selectedSceneDialogueSegments.length && selectedSceneDialogueSegments.length ? "Tạo lại TTS các câu" : `Tạo TTS · ${selectedSceneDialogueSegments.length - selectedSceneDialogueReadyCount} câu` : selectedSceneAudio.localPath ? "Tạo lại TTS cảnh này" : "Tạo TTS cảnh này"}</button>{Boolean(selectedSceneAudio.voiceId) && project.presetId !== "ai-drama" && <span>Audio hiện có: {String(selectedSceneAudio.voiceName || selectedSceneAudio.voiceId)}</span>}</div>
                  {project.presetId === "ai-drama" && <div className="scene-tts-segment-players">{selectedSceneDialogueSegments.filter((segment) => segment.audio?.localPath).map((segment) => <label key={segment.id}><span>{characterProfiles.find((character) => character.id === segment.speakerCharacterId)?.name || "Narrator"} · {segment.text}</span><audio controls preload="none" src={`/api/projects/${encodeURIComponent(project.slug)}/scenes/${encodeURIComponent(selectedScene.id)}/tts?segmentId=${encodeURIComponent(segment.id)}`}>Trình duyệt không hỗ trợ phát audio.</audio></label>)}</div>}
                  {selectedSceneAudioUrl && <audio className="scene-tts-player" controls preload="none" src={selectedSceneAudioUrl}>Trình duyệt không hỗ trợ phát audio.</audio>}
                </section>
              </details>
              <details className="scene-detail-disclosure">
                <summary><span><strong>AI pre-check & duyệt</strong><small>{sceneAiReviewLabel(selectedAiReview.status)} · {selectedAiReview.score}/100 · {sceneReviewLabel(selectedReviewStatus)}</small></span><span className="scene-detail-disclosure-status">Mở kiểm tra</span></summary>
                <div className="scene-detail-review-content">
                  <div className={`scene-ai-card ${sceneAiReviewTone(selectedAiReview.status)}`}>
                    <div className="scene-ai-heading"><div><small>AI PRE-CHECK</small><strong>{sceneAiReviewLabel(selectedAiReview.status)}</strong></div><span>{selectedAiReview.score}/100</span></div>
                    <p className="scene-ai-summary">{selectedAiReview.summary}</p>
                    {Object.keys(selectedAiReview.checks).length > 0 && <div className="scene-ai-checks">{Object.entries(selectedAiReview.checks).map(([key, value]) => <span key={key} className={`scene-ai-check ${value}`}><i />{key}: {value === "pass" ? "đạt" : value === "warning" ? "cảnh báo" : "lỗi"}</span>)}</div>}
                    {selectedAiReview.issues.length > 0 && <ul className="scene-ai-issues">{selectedAiReview.issues.map((issue, index) => <li key={`${issue}-${index}`}>{issue}</li>)}</ul>}
                  </div>
                  <div className="scene-qa-card">
                    <div className="scene-qa-heading"><div><small>HUMAN CHECK</small><strong>Người dùng xác nhận</strong></div><span>{reviewSaving ? "Đang lưu…" : selectedAiReview.status === "pending" ? "Chờ AI pre-check" : "Lưu theo project"}</span></div>
                    <div className="scene-review-buttons">
                  {(["unreviewed", "approved", "needs_changes"] as SceneReviewStatus[]).map((status) => <button key={status} type="button" className={`scene-review-button ${sceneReviewTone(status)} ${selectedReviewStatus === status ? "active" : ""}`} onClick={() => void saveSceneReview(status)} disabled={reviewSaving || selectedAiReview.status === "pending"}>{sceneReviewLabel(status)}</button>)}
                    </div>
                    <textarea className="scene-review-note" value={sceneReviewNote} onChange={(event) => setSceneReviewNote(event.target.value)} placeholder="Ghi chú: visual chưa khớp, voice bị ngắt, cần tạo lại bằng MaiVideo…" aria-label="Ghi chú review cảnh" />
                    <div className="scene-qa-footer"><span>{selectedAiReview.status === "pending" ? "Chờ AI pre-check" : ""}</span><button className="secondary-button compact" type="button" onClick={() => void saveSceneReview()} disabled={reviewSaving || selectedAiReview.status === "pending"}>Lưu ghi chú</button></div>
                  </div>
                </div>
              </details>
              <details className="scene-detail-disclosure">
                <summary><span><strong>Lời thoại & prompt</strong><small>{selectedVoice ? "Có voiceover" : "Chưa có voiceover"} · video prompt cảnh này</small></span><span className="scene-detail-disclosure-status">Nội dung</span></summary>
                <div className="scene-detail-copy"><div><small>VOICEOVER</small><p>{selectedVoice || "Chưa có voiceover"}</p></div><div><small>VIDEO PROMPT</small><p>{selectedPrompt || "Chưa có video prompt"}</p></div></div>
              </details>
            </article>
          </div>
        )}
      </section>}

      {hasEpisodeScripts && <section className="publishing-package-card panel-card" id="publishing-package">
        <div className="publishing-package-heading">
          <div className="publishing-package-title">
            <span className="publishing-package-icon"><Icon name="spark" size={17} /></span>
            <div><div className="section-kicker">VIDEO PACKAGING</div><h2>Title & prompt thumbnail</h2></div>
          </div>
          <span className={`tool-status ${selectedPublishingPackage?.stale ? "warning" : selectedPublishingPackage ? "good" : "neutral"}`}>{selectedPublishingPackage?.stale ? "Cần cập nhật" : selectedPublishingPackage?.source === "gpt-import" ? "Đã nhập từ GPT" : selectedPublishingPackage ? "Đã có gợi ý" : "Chưa tạo"}</span>
        </div>
        <p className="publishing-package-description">Đề xuất 4 tiêu đề + Description (kèm 3 hashtag) tối ưu tò mò, CTR, tương tác và giữ chân người xem, đi kèm 4 concept thumbnail khớp 1-1 theo số thứ tự. Prompt ảnh bằng tiếng Anh, overlay được vẽ cùng ảnh hoặc tắt nếu muốn ảnh sạch.</p>
        <div className="publishing-package-controls">
          <label htmlFor="publishing-package-scope"><span>Video cần đóng gói</span><select id="publishing-package-scope" value={publishingScope} onChange={(event) => { publishingScopeTouchedRef.current = true; setPublishingScope(event.target.value); }}>
            <option value="series">Video toàn dự án · Đặt tên phim{!allEpisodeScriptsReady ? ` (${scriptedEpisodeCount}/${project.chunks.length} tập)` : ""}{publishingBusyScopes.series ? " · Đang tạo…" : project.publishingPackage?.series ? " · Đã có" : ""}</option>
            {project.chunks.filter((chunk) => Boolean(chunk.outputPath)).map((chunk) => <option key={chunk.id} value={chunk.id}>Tập {String(project.chunks.findIndex((item) => item.id === chunk.id) + 1).padStart(2, "0")} · {chunk.id}{publishingBusyScopes[chunk.id] ? " · Đang tạo…" : project.publishingPackage?.episodes?.[chunk.id] ? " · Đã có" : ""}</option>)}
          </select></label>
          <label htmlFor="publishing-thumbnail-aspect-ratio" className="publishing-ratio-select-field">
            <span>Tỷ lệ gợi ý thumbnail</span>
            <select
              id="publishing-thumbnail-aspect-ratio"
              value={thumbnailAspectRatio}
              disabled={currentPublishingBusy || currentGeneratingAllThumbnails}
              onChange={(event) => setThumbnailAspectRatio(event.target.value === "9:16" ? "9:16" : "16:9")}
            >
              <option value="16:9">16:9 · Ngang (YouTube)</option>
              <option value="9:16">9:16 · Dọc (Reels / TikTok / Shorts)</option>
            </select>
          </label>
          <label htmlFor="publishing-short-language" className="publishing-ratio-select-field">
            <span>Ngôn ngữ Short</span>
            <select
              id="publishing-short-language"
              value={shortLanguage}
              disabled={currentPublishingBusy}
              onChange={(event) => setShortLanguage(event.target.value)}
            >
              <option value="project">Theo ngôn ngữ dự án ({project.language || "vi"})</option>
              <option value="en-US">US English</option>
              <option value="vi">Tiếng Việt</option>
            </select>
          </label>
          <button className="primary-button compact" type="button" onClick={() => void generatePublishingPackage()} disabled={currentPublishingBusy || !publishingTargetReady} title={!publishingTargetReady && publishingScope === "series" ? "Tạo kịch bản cho ít nhất 1 tập để đặt tên phim toàn tập" : undefined}>
            <Icon name="spark" size={14} />{currentPublishingBusy
              ? "Đang tạo gợi ý…"
              : selectedPublishingPackage
                ? (selectedPublishingPackage.stale ? "Cập nhật title, thumbnail & short" : "Tạo lại title, thumbnail & short")
                : "Tạo title, thumbnail & short"}
          </button>
        </div>
        {!allEpisodeScriptsReady && publishingScope === "series" && <p className="publishing-package-hint">Đang tổng hợp từ {scriptedEpisodeCount}/{project.chunks.length} tập đã có kịch bản để đặt tên phim toàn tập. Bạn có thể tạo ngay hoặc tạo lại sau khi đủ các tập.</p>}
        {otherBusyPublishingScopes.length > 0 && <p className="publishing-package-hint" role="status">Đang tạo song song cho {otherBusyPublishingScopes.length} phạm vi khác ({otherBusyPublishingScopes.map((scope) => scope === "series" ? "Toàn dự án" : scope).join(", ")})…</p>}
        {publishingError && <p className="publishing-feedback error" role="alert">{publishingError}</p>}
        {publishingNotice && <p className="publishing-feedback" role="status">{publishingNotice}</p>}
        {selectedPublishingPackage ? <div className="publishing-results">
          <div className="publishing-result-heading"><h3>{publishingScope === "series" ? "Video toàn dự án" : `Gợi ý cho ${publishingScope}`}</h3><small>{selectedPublishingPackage.thumbnailAspectRatio ? `Prompt tối ưu ${selectedPublishingPackage.thumbnailAspectRatio}` : ""}{selectedPublishingPackage.thumbnailAspectRatio && selectedPublishingPackage.updatedAt ? " · " : ""}{selectedPublishingPackage.updatedAt ? `Cập nhật ${new Date(selectedPublishingPackage.updatedAt).toLocaleString("vi-VN", { dateStyle: "medium", timeStyle: "short" })}` : ""}</small></div>
          <div className="publishing-results-grid">
            <section className="publishing-result-group">
              <h4>Tiêu đề &amp; Description đề xuất ({selectedPublishingPackage.titles.length})</h4>
              <div className="publishing-title-list">{selectedPublishingPackage.titles.map((option, index) => <article className="publishing-title-option" key={`${index}-${option.title}`}>
                <div className="publishing-title-option-head">
                  <div className="publishing-title-option-title">
                    <span className="publishing-option-number">{String(index + 1).padStart(2, "0")}</span>
                    <strong>{option.title}</strong>
                  </div>
                  <button className="secondary-button compact" type="button" onClick={() => void copyPublishingText(option.title, "title")}><Icon name="copy" size={13} />Sao chép title</button>
                </div>
                {option.description && <div className="publishing-title-description">
                  <div className="publishing-title-description-head">
                    <span className="publishing-field-label">Description đi kèm</span>
                    <button className="text-button publishing-description-copy" type="button" onClick={() => void copyPublishingText(option.description!, "description")}><Icon name="copy" size={12} />Sao chép mô tả</button>
                  </div>
                  <p className="publishing-description-text">{option.description}</p>
                </div>}
                {((option.hook && option.hook !== option.description) || option.angle) && <div className="publishing-title-strategy">
                  {option.hook && option.hook !== option.description && <p><span>Hook:</span> {option.hook}</p>}
                  {option.angle && <small><span>Góc tiếp cận:</span> {option.angle}</small>}
                </div>}
              </article>)}</div>
            </section>
            <section className="publishing-result-group">
              <div className="publishing-thumbnail-group-head">
                <h4>Prompt thumbnail ({selectedPublishingPackage.thumbnails.length})</h4>
                <div className="publishing-thumbnail-group-tools">
                  <div className="publishing-ratio-toggle" role="group" aria-label="Tỷ lệ ảnh thumbnail">
                    <button
                      type="button"
                      className={thumbnailAspectRatio === "16:9" ? "active" : ""}
                      aria-pressed={thumbnailAspectRatio === "16:9"}
                      disabled={currentGeneratingAllThumbnails}
                      title="Thumbnail ngang 16:9 cho YouTube"
                      onClick={() => setThumbnailAspectRatio("16:9")}
                    >
                      16:9
                    </button>
                    <button
                      type="button"
                      className={thumbnailAspectRatio === "9:16" ? "active" : ""}
                      aria-pressed={thumbnailAspectRatio === "9:16"}
                      disabled={currentGeneratingAllThumbnails}
                      title="Thumbnail dọc 9:16 cho Reels / TikTok / Shorts"
                      onClick={() => setThumbnailAspectRatio("9:16")}
                    >
                      9:16
                    </button>
                  </div>
                  <label className="publishing-overlay-toggle" title="Để AI vẽ trực tiếp chữ overlay và điểm nhấn (mũi tên/vòng tròn nếu có) ngay vào ảnh thumbnail; bỏ chọn để tạo ảnh sạch không chữ">
                    <input type="checkbox" checked={thumbnailOverlayEnabled} disabled={currentGeneratingAllThumbnails || currentScopeHasGeneratingThumbnails} onChange={(event) => setThumbnailOverlayEnabled(event.target.checked)} />
                    <span>AI vẽ chữ overlay</span>
                  </label>
                  <button className="secondary-button compact" type="button" onClick={() => void generateAllThumbnailImages()} disabled={currentPublishingBusy || currentGeneratingAllThumbnails || currentScopeHasGeneratingThumbnails || !selectedPublishingPackage.thumbnails.length}>
                    <Icon name={currentGeneratingAllThumbnails ? "clock" : "spark"} size={13} />{currentGeneratingAllThumbnails ? "Đang tạo tất cả…" : `Tạo tất cả ${thumbnailAspectRatio} (${selectedPublishingPackage.thumbnails.length})`}
                  </button>
                </div>
              </div>
              <div className="publishing-thumbnail-model-bar" role="note">
                <span className="publishing-thumbnail-model-badge">
                  Model tạo ảnh: <strong>{batchMuseImageSelected ? "Muse.ai" : batchFlowImageSelected ? "Flow" : "MaiVideo"} · {selectedBatchImageModel?.label || imageModelDisplayName(batchMediaSettings.imageModel)}</strong>
                  {!batchMuseImageSelected && !batchFlowImageSelected ? ` · ${batchImageQualities.includes(batchMediaSettings.imageQuality) ? batchMediaSettings.imageQuality : batchImageQualities[0] || batchMediaSettings.imageQuality}${batchImageDetailLevels.length ? ` · ${IMAGE_DETAIL_LEVEL_LABELS[batchImageDetailLevels.includes(batchMediaSettings.imageDetailLevel) ? batchMediaSettings.imageDetailLevel : preferredImageDetailLevel(batchMediaSettings.imageModel, batchMediaSettings.imageDetailLevel, batchImageDetailLevels, selectedBatchImageModel?.label)]}` : ""}` : ""}
                  {` · ${thumbnailAspectRatio}${thumbnailAspectRatio !== project.aspectRatio ? ` (khác video ${project.aspectRatio})` : ""}`}
                </span>
                <button type="button" className="text-button publishing-model-jump" onClick={focusConfiguredImageModelSettings}>
                  Đổi model ở trên ↑
                </button>
              </div>
              {(() => {
                const rawThumbTitleWords = thumbnailMovieTitle.trim() ? thumbnailMovieTitle.trim().split(/\s+/u).filter(Boolean).length : 0;
                const normalizedThumbMovieTitle = normalizeThumbnailMovieTitle(thumbnailMovieTitle, 6);
                const currentThumbEpisodeNumber = resolveThumbnailEpisodeNumber(project, publishingScope);
                const previewThumbTitleText = thumbnailIncludeMovieTitle
                  ? formatThumbnailTitleDisplay(
                      normalizedThumbMovieTitle,
                      publishingScope !== "series" && thumbnailIncludeEpisodeNumber ? currentThumbEpisodeNumber : undefined,
                    )
                  : (publishingScope !== "series" && thumbnailIncludeEpisodeNumber && currentThumbEpisodeNumber ? String(currentThumbEpisodeNumber) : "");
                const thumbControlsDisabled = !thumbnailOverlayEnabled || currentGeneratingAllThumbnails || currentScopeHasGeneratingThumbnails;
                return (
                  <div className="publishing-thumbnail-title-bar">
                    <div className="publishing-thumbnail-title-row">
                      <label htmlFor="publishing-thumb-movie-title">Title phim trên thumbnail (≤ 6 từ)</label>
                      <input
                        id="publishing-thumb-movie-title"
                        type="text"
                        value={thumbnailMovieTitle}
                        disabled={thumbControlsDisabled}
                        placeholder="VD: Vượt Ranh Làng Bên"
                        onChange={(event) => {
                          thumbnailMovieTitleDirtyRef.current = true;
                          setThumbnailMovieTitle(event.target.value);
                        }}
                      />
                      <span
                        className={rawThumbTitleWords > 6 ? "publishing-word-count is-over" : "publishing-word-count"}
                        title={rawThumbTitleWords > 6 ? "Vượt quá 6 từ — sẽ tự rút gọn còn 6 từ khi vẽ lên thumbnail" : "Nên giữ ngắn gọn tối đa 6 từ"}
                      >
                        {rawThumbTitleWords}/6 từ
                      </span>
                    </div>
                    <div className="publishing-thumbnail-title-options">
                      <label className="publishing-overlay-toggle">
                        <input
                          type="checkbox"
                          checked={thumbnailIncludeMovieTitle}
                          disabled={thumbControlsDisabled}
                          onChange={(event) => setThumbnailIncludeMovieTitle(event.target.checked)}
                        />
                        <span>Kèm Title phim</span>
                      </label>
                      {publishingScope !== "series" && currentThumbEpisodeNumber ? (
                        <label className="publishing-overlay-toggle">
                          <input
                            type="checkbox"
                            checked={thumbnailIncludeEpisodeNumber}
                            disabled={thumbControlsDisabled}
                            onChange={(event) => setThumbnailIncludeEpisodeNumber(event.target.checked)}
                          />
                          <span>Kèm STT ({currentThumbEpisodeNumber})</span>
                        </label>
                      ) : (
                        <span className="publishing-thumb-scope-note">Video toàn tập: không gắn STT</span>
                      )}
                      <label className="publishing-overlay-toggle">
                        <input
                          type="checkbox"
                          checked={thumbnailIncludeHookText}
                          disabled={thumbControlsDisabled}
                          onChange={(event) => setThumbnailIncludeHookText(event.target.checked)}
                        />
                        <span>Kèm chữ hook</span>
                      </label>
                    </div>
                    <small className="publishing-thumb-title-preview">
                      {!thumbnailOverlayEnabled
                        ? "Đang tắt chữ — AI sẽ tạo ảnh sạch không chữ."
                        : previewThumbTitleText
                          ? `Chữ vẽ lên ảnh: "${previewThumbTitleText}"${thumbnailIncludeHookText ? " + chữ hook riêng từng concept" : ""}${rawThumbTitleWords > 6 ? " (tự rút gọn còn 6 từ)" : ""}`
                          : thumbnailIncludeHookText
                            ? "Chữ vẽ lên ảnh: chỉ dùng chữ hook riêng từng concept."
                            : "Chưa bật thành phần chữ nào — AI sẽ tạo ảnh sạch không chữ."}
                    </small>
                  </div>
                );
              })()}
              <div className="publishing-thumbnail-list">{selectedPublishingPackage.thumbnails.map((thumbnail, index) => {
                const thumbKey = `${publishingScope}:${index}`;
                const thumbGenKey = `${publishingScope}:${index}:${thumbnailAspectRatio}`;
                const pendingThumbJob = thumbnail.pendingJobs?.[thumbnailAspectRatio];
                const isLocalGeneratingThumb = Boolean(generatingThumbnailKeys[thumbGenKey]);
                const isGeneratingThumb = isLocalGeneratingThumb || pendingThumbJob?.status === "running";
                const isPromptOpen = Boolean(expandedThumbnailPrompts[thumbKey]);
                const activeThumbImage = resolveThumbnailAssetForRatio(thumbnail, thumbnailAspectRatio, project.aspectRatio);
                const otherRatio = thumbnailAspectRatio === "16:9" ? "9:16" : "16:9";
                const otherThumbImage = resolveThumbnailAssetForRatio(thumbnail, otherRatio, project.aspectRatio);
                const imageUrl = activeThumbImage?.localPath
                  ? thumbnailImageUrl(project.slug, publishingScope, index, "final", activeThumbImage.generatedAt, false, thumbnailAspectRatio)
                  : "";
                const baseImageUrl = activeThumbImage?.baseLocalPath
                  ? thumbnailImageUrl(project.slug, publishingScope, index, "base", activeThumbImage.generatedAt, false, thumbnailAspectRatio)
                  : "";
                const refCount = (activeThumbImage?.referenceCharacterIds?.length || 0) + (activeThumbImage?.referenceLocationId ? 1 : 0);
                const selectedRefCharIds = selectedThumbnailCharacterIds(thumbKey, thumbnail);
                const pairedTitle = selectedPublishingPackage.titles[index]?.title;
                return <article className="publishing-thumbnail-option" key={`${index}-${thumbnail.concept}`}>
                  <div className="publishing-thumbnail-head">
                    <div className="publishing-thumbnail-title-wrap">
                      <span className="publishing-option-number">{String(index + 1).padStart(2, "0")}</span>
                      <div className="publishing-thumbnail-copy">
                        <strong>{thumbnail.concept}</strong>
                        {pairedTitle && <span className="publishing-thumbnail-paired-title">Khớp tiêu đề #{String(index + 1).padStart(2, "0")}: {pairedTitle}</span>}
                        <small>Chữ hook gợi ý: {thumbnail.overlayText}</small>
                      </div>
                    </div>
                    <div className="publishing-thumbnail-actions">
                      {otherThumbImage && (
                        <button
                          type="button"
                          className="text-button publishing-ratio-alt-button"
                          title={`Chuyển sang xem hoặc tải bản ${otherRatio} đã tạo`}
                          onClick={() => setThumbnailAspectRatio(otherRatio)}
                        >
                          Xem bản {otherRatio}
                        </button>
                      )}
                      <button
                        type="button"
                        className="text-button publishing-prompt-toggle"
                        aria-expanded={isPromptOpen}
                        onClick={() => setExpandedThumbnailPrompts((current) => ({ ...current, [thumbKey]: !current[thumbKey] }))}
                      >
                        {isPromptOpen ? "Ẩn prompt" : "Mở prompt"}
                      </button>
                      <button
                        type="button"
                        className={imageUrl ? "secondary-button compact" : "primary-button compact"}
                        disabled={currentPublishingBusy || currentGeneratingAllThumbnails || isGeneratingThumb}
                        title={`Tạo ảnh thumbnail ${thumbnailAspectRatio} với ${selectedRefCharIds.length} ảnh nhân vật tham chiếu`}
                        onClick={() => void generateThumbnailImage(index)}
                      >
                        <Icon name={isGeneratingThumb ? "clock" : "spark"} size={13} />{isGeneratingThumb ? "Đang tạo ảnh…" : imageUrl ? `Tạo lại ${thumbnailAspectRatio}` : `Tạo ảnh ${thumbnailAspectRatio}`}
                      </button>
                    </div>
                  </div>
                  {thumbnailEligibleCharacters.length > 0 ? <div className="publishing-thumbnail-refs">
                    <span className="publishing-thumbnail-refs-label">Nhân vật tham chiếu ({selectedRefCharIds.length}):</span>
                    <div className="publishing-thumbnail-ref-list">
                      {thumbnailEligibleCharacters.map((character) => {
                        const active = selectedRefCharIds.includes(character.id);
                        return <button
                          key={character.id}
                          type="button"
                          className={`publishing-thumbnail-ref-chip${active ? " selected" : ""}`}
                          aria-pressed={active}
                          disabled={currentPublishingBusy || currentGeneratingAllThumbnails || isGeneratingThumb}
                          title={active ? `Bỏ ảnh tham chiếu ${character.name}` : `Thêm ảnh tham chiếu ${character.name}`}
                          onClick={() => toggleThumbnailReferenceCharacter(thumbKey, thumbnail, character.id)}
                        >
                          <img src={profileThumbnailUrl(project.slug, "characters", character.id, character.updatedAt || character.referenceImagePath)} alt="" loading="lazy" decoding="async" />
                          <span>{character.name}</span>
                        </button>;
                      })}
                    </div>
                  </div> : characterProfiles.length > 0 && <div className="publishing-thumbnail-refs">
                    <small className="publishing-thumbnail-refs-empty">Tạo ảnh hồ sơ nhân vật trước để tự động giữ đúng diện mạo nhân vật trên thumbnail.</small>
                  </div>}
                  {pendingThumbJob && !isLocalGeneratingThumb && <p className={`publishing-job-status${pendingThumbJob.status === "failed" ? " is-failed" : ""}`}>
                    {pendingThumbJob.status === "running"
                      ? `Đang tạo ảnh ${thumbnailAspectRatio} trên server${pendingThumbJob.providerJobId ? ` · job ${pendingThumbJob.providerJobId}` : ""} — tự poll và cập nhật khi xong, không tạo job mới.`
                      : `Lần tạo ảnh ${thumbnailAspectRatio} trước bị lỗi: ${pendingThumbJob.error || "không rõ lỗi"}`}
                  </p>}
                  {imageUrl && <div className={`publishing-thumbnail-preview${thumbnailAspectRatio === "9:16" ? " is-portrait" : ""}`}>
                    <button
                      type="button"
                      className="publishing-thumbnail-preview-button"
                      onClick={() => setThumbnailPreview({ url: imageUrl, title: thumbnail.concept, subtitle: `${publishingScope === "series" ? "Video toàn dự án" : publishingScope} · ${activeThumbImage?.aspectRatio || thumbnailAspectRatio} · ${thumbnail.overlayText}` })}
                      aria-label={`Xem lớn ảnh thumbnail ${index + 1} (${thumbnailAspectRatio})`}
                    >
                      <img src={imageUrl} alt={thumbnail.concept} loading="lazy" decoding="async" />
                    </button>
                    <div className="publishing-thumbnail-meta">
                      <div className="publishing-thumbnail-badges">
                        <span>{activeThumbImage?.aspectRatio || thumbnailAspectRatio}</span>
                        {activeThumbImage?.renderedTitle && <span>{activeThumbImage.renderedTitle}</span>}
                        {activeThumbImage?.model && <span>{activeThumbImage.model}</span>}
                        {refCount > 0 && <span>{refCount} ảnh tham chiếu</span>}
                        <span>{activeThumbImage?.withOverlay ? (activeThumbImage.baseLocalPath ? "Có chữ overlay" : "AI vẽ chữ overlay") : "Ảnh không chữ"}</span>
                      </div>
                      <div className="publishing-thumbnail-links">
                        <a href={imageUrl} target="_blank" rel="noreferrer">Mở ảnh ↗</a>
                        <LocalFileButton url={imageUrl} title="Hiển thị file ảnh trên máy">Mở file ảnh</LocalFileButton>
                        {activeThumbImage?.withOverlay && baseImageUrl && <LocalFileButton url={baseImageUrl} title="Hiển thị file ảnh không chữ trên máy">Mở file không chữ</LocalFileButton>}
                      </div>
                    </div>
                  </div>}
                  {isPromptOpen && <div className="publishing-prompt-copy">
                    <p>{thumbnail.prompt}</p>
                    {thumbnail.layoutNote && <small>{thumbnail.layoutNote}</small>}
                    <button className="secondary-button compact" type="button" onClick={() => void copyPublishingText(`${thumbnail.prompt}\n\nOverlay text: ${thumbnail.overlayText}${thumbnail.layoutNote ? `\nLayout: ${thumbnail.layoutNote}` : ""}`, "prompt thumbnail")}><Icon name="copy" size={13} />Sao chép prompt</button>
                  </div>}
                </article>;
              })}</div>
            </section>
          </div>
          {(!selectedPublishingPackage.shorts || selectedPublishingPackage.shorts.length === 0) && (
            <section className="publishing-shorts-section" aria-label="Tạo Video Outro 5s và Short Highlight">
              <div className="publishing-shorts-empty-upgrade">
                <div>
                  <h4>Chưa có kịch bản Video Outro 5s &amp; Short Highlight 30–45s cho {publishingScope === "series" ? "Video toàn dự án" : publishingScope}</h4>
                  <small>Gợi ý này chưa có phần Short Highlight &amp; Outro 5s. Bấm nút bên cạnh để tạo đồng bộ 4 Title/Description, 4 Thumbnail và 4 bộ Outro 5s + Short Highlight.</small>
                </div>
                <button
                  type="button"
                  className="primary-button compact"
                  disabled={currentPublishingBusy || !publishingTargetReady}
                  onClick={() => void generatePublishingPackage()}
                >
                  <Icon name="spark" size={14} />{currentPublishingBusy ? "Đang tạo gợi ý…" : "Tạo lại title, thumbnail & short"}
                </button>
              </div>
            </section>
          )}
          {selectedPublishingPackage.shorts && selectedPublishingPackage.shorts.length > 0 && (
            <section className="publishing-shorts-section" aria-label="Video Outro 5s và Short Highlight 30-45s">
              <div className="publishing-shorts-head">
                <div>
                  <div className="publishing-shorts-title-row">
                    <h4>Video Outro 5s &amp; Short Highlight A/B ({selectedPublishingPackage.shorts.length})</h4>
                    {publishingEpisodeReadiness && (
                      <span className={`publishing-shorts-readiness-pill${episodeReadyForShortRender ? " is-ready" : " is-pending"}`}>
                        {episodeReadyForShortRender
                          ? `Đủ video (${publishingEpisodeReadiness.readyVideoCount}/${publishingEpisodeReadiness.expectedCount}) · Sẵn sàng ghép Short`
                          : `Video: ${publishingEpisodeReadiness.readyVideoCount}/${publishingEpisodeReadiness.expectedCount}${publishingEpisodeReadiness.activeJobCount ? ` · ${publishingEpisodeReadiness.activeJobCount} đang tạo` : ""}`}
                      </span>
                    )}
                  </div>
                  <small>Tạo trước Video Outro 5s (9:16) cho từng phương án giống Thumbnail · Ghép thành Short Highlight (30–45s) khi {publishingScope === "series" ? "dự án" : "tập"} đã hoàn thành đủ 100% video cảnh.</small>
                </div>
                <div className="publishing-shorts-tools">
                  <div className="publishing-ratio-toggle" role="group" aria-label="Khung hình Short 9:16">
                    <button
                      type="button"
                      className={shortFramingMode === "blur-fit" ? "active" : ""}
                      aria-pressed={shortFramingMode === "blur-fit"}
                      title="Giữ trọn khung 16:9 ở giữa trên nền mờ 9:16"
                      onClick={() => setShortFramingMode("blur-fit")}
                    >
                      Nền mờ 9:16
                    </button>
                    <button
                      type="button"
                      className={shortFramingMode === "crop-fill" ? "active" : ""}
                      aria-pressed={shortFramingMode === "crop-fill"}
                      title="Cắt phóng đầy khung dọc 9:16"
                      onClick={() => setShortFramingMode("crop-fill")}
                    >
                      Crop đầy 9:16
                    </button>
                  </div>
                  <div className="publishing-ratio-toggle" role="group" aria-label="Âm thanh Short">
                    <button
                      type="button"
                      className={shortAudioMode === "original" ? "active" : ""}
                      aria-pressed={shortAudioMode === "original"}
                      title="Giữ nguyên âm thanh gốc của các video cảnh tái sử dụng"
                      onClick={() => setShortAudioMode("original")}
                    >
                      Giữ âm gốc video
                    </button>
                    <button
                      type="button"
                      className={shortAudioMode === "tts" ? "active" : ""}
                      aria-pressed={shortAudioMode === "tts"}
                      title="Thay phần highlight bằng giọng đọc Voice TTS kể chuyện"
                      onClick={() => setShortAudioMode("tts")}
                    >
                      Lồng Voice TTS
                    </button>
                  </div>
                  <button
                    type="button"
                    className="secondary-button compact"
                    disabled={currentPublishingBusy || currentGeneratingAllShortOutros || currentRenderingAllShorts}
                    onClick={() => void generateAllShortOutroVideos()}
                  >
                    <Icon name={currentGeneratingAllShortOutros ? "clock" : "spark"} size={13} />
                    {currentGeneratingAllShortOutros ? "Đang tạo tất cả Outro…" : `Tạo tất cả Outro 5s (${selectedPublishingPackage.shorts.length})`}
                  </button>
                  <button
                    type="button"
                    className="primary-button compact"
                    disabled={!episodeReadyForShortRender || currentPublishingBusy || currentGeneratingAllShortOutros || currentRenderingAllShorts}
                    title={episodeReadyForShortRender ? "Ghép tất cả phương án Short Highlight" : `Cần hoàn thành đủ ${publishingEpisodeReadiness?.readyVideoCount ?? 0}/${publishingEpisodeReadiness?.expectedCount ?? 0} video cảnh trong ${publishingScope === "series" ? "dự án" : publishingScope} trước khi ghép Short`}
                    onClick={() => void renderAllShortHighlightVideos()}
                  >
                    <Icon name={currentRenderingAllShorts ? "clock" : "play"} size={13} />
                    {currentRenderingAllShorts ? "Đang ghép tất cả Short…" : `Ghép tất cả Short (${selectedPublishingPackage.shorts.length})`}
                  </button>
                </div>
              </div>
              <div className="publishing-thumbnail-model-bar" role="note">
                <span className="publishing-thumbnail-model-badge">
                  Model tạo Video Outro 5s: <strong>{videoProviderDisplayName(batchMediaSettings.videoProvider)} · {videoModelDisplayName(batchMediaSettings.videoModel, batchMediaSettings.videoProvider)}</strong>
                  {batchMediaSettings.videoQuality ? ` · ${batchMediaSettings.videoQuality}` : ""} · 5s · 9:16
                </span>
                <button type="button" className="text-button publishing-model-jump" onClick={focusConfiguredImageModelSettings}>
                  Đổi model ở trên ↑
                </button>
              </div>
              <div className="publishing-short-voice-bar">
                <label htmlFor="publishing-short-voice">Giọng đọc Voice TTS Short</label>
                <select
                  id="publishing-short-voice"
                  value={shortVoiceId}
                  onChange={(event) => setShortVoiceId(event.target.value)}
                  disabled={voiceCatalogLoading && !voiceCatalog?.voices.length}
                >
                  <option value="">
                    {project.voiceId
                      ? `Theo giọng dự án (${project.voiceName || project.voiceId})`
                      : "Chọn giọng đọc OmniVoice…"}
                  </option>
                  {(voiceCatalog?.voices || []).map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voice.name} · {voiceLanguageLabel(voice.language)}{voice.gender ? ` · ${voice.gender}` : ""}
                    </option>
                  ))}
                </select>
                <small>
                  {voiceCatalogLoading
                    ? "Đang tải danh sách giọng OmniVoice…"
                    : (voiceCatalog?.voices.length
                        ? "Áp dụng khi bấm Tạo Voice TTS"
                        : "Không tải được thư viện voice OmniVoice. Kiểm tra API key trong Cài đặt.")}
                </small>
              </div>
              {!episodeReadyForShortRender && publishingEpisodeReadiness && (
                <p className="publishing-shorts-readiness-note">
                  <strong>{publishingScope === "series" ? "Video toàn dự án" : `Tập ${publishingScope}`}</strong> mới hoàn thành <strong>{publishingEpisodeReadiness.readyVideoCount}/{publishingEpisodeReadiness.expectedCount}</strong> video cảnh{publishingEpisodeReadiness.activeJobCount ? ` (${publishingEpisodeReadiness.activeJobCount} đang tạo)` : ""}. Bạn có thể bấm <strong>Tạo Outro 5s (9:16)</strong> ngay bây giờ; nút <strong>Ghép Short MP4</strong> sẽ mở khóa khi {publishingScope === "series" ? "toàn dự án" : "tập"} tạo đủ toàn bộ video cảnh.
                </p>
              )}
              <div className="publishing-shorts-grid">
                {selectedPublishingPackage.shorts.map((shortOption, index) => {
                  const shortKey = `${publishingScope}:${index}`;
                  const pairedTitleOption = selectedPublishingPackage.titles[index];
                  const pairedThumbOption = selectedPublishingPackage.thumbnails[index];
                  const pairedThumbAsset = pairedThumbOption
                    ? resolveThumbnailAssetForRatio(pairedThumbOption, thumbnailAspectRatio, project.aspectRatio)
                    : undefined;
                  const pairedThumbUrl = pairedThumbAsset?.localPath
                    ? thumbnailImageUrl(project.slug, publishingScope, index, "final", pairedThumbAsset.generatedAt, false, thumbnailAspectRatio)
                    : "";
                  const selectedIds = selectedShortSceneIds(shortKey, shortOption);
                  const sceneByIdMap = new Map(publishingScopeScenes.map((scene) => [scene.id.toUpperCase(), scene]));
                  const readySceneIds = new Set(
                    publishingScopeScenes
                      .filter((scene) => {
                        const media = scene.media as SceneMediaPreview | undefined;
                        return media?.kind === "video" && media?.status === "ready" && scene.mediaFileReady !== false;
                      })
                      .map((scene) => scene.id.toUpperCase()),
                  );
                  const readyCount = selectedIds.filter((id) => readySceneIds.has(id.toUpperCase())).length;
                  const selectedScenesDurationSec = selectedIds.reduce((sum, id) => {
                    const sc = sceneByIdMap.get(id.toUpperCase());
                    const dur = Number(sc?.durationSec ?? sc?.duration_sec ?? sc?.duration ?? 5);
                    return sum + (Number.isFinite(dur) && dur > 0 ? dur : 5);
                  }, 0);
                  const missingSceneIds = selectedIds.filter((id) => !readySceneIds.has(id.toUpperCase()));
                  const outroPendingJob = shortOption.outroPendingJob;
                  const busyKind = shortBusyKeys[shortKey] || (outroPendingJob?.status === "running" ? "outro" : undefined);
                  const isOutroPromptOpen = Boolean(expandedShortPrompts[shortKey]);
                  const isPickerOpen = Boolean(expandedShortScenePickers[shortKey]);
                  const villainCharId = Object.prototype.hasOwnProperty.call(shortVillainCharacterByKey, shortKey)
                    ? shortVillainCharacterByKey[shortKey]
                    : (shortOption.outroCharacterId || "");
                  const selectedVillain = characterProfiles.find((char) => char.id === villainCharId);
                  const ttsUrl = shortOption.ttsAudio?.localPath
                    ? shortMediaUrl(project.slug, publishingScope, index, "tts", shortOption.ttsAudio.generatedAt)
                    : "";
                  const outroUrl = shortOption.outroVideo?.localPath
                    ? shortMediaUrl(project.slug, publishingScope, index, "outro", shortOption.outroVideo.generatedAt)
                    : "";
                  const finalUrl = shortOption.renderedVideo?.localPath
                    ? shortMediaUrl(project.slug, publishingScope, index, "final", shortOption.renderedVideo.generatedAt)
                    : "";
                  const missingTtsForMode = shortAudioMode === "tts" && !ttsUrl;
                  const canRenderShort = episodeReadyForShortRender
                    && selectedIds.length > 0
                    && missingSceneIds.length === 0
                    && !missingTtsForMode
                    && !busyKind
                    && !currentGeneratingAllShortOutros
                    && !currentRenderingAllShorts;

                  return (
                    <article className="publishing-short-card" key={`short-${index}-${pairedTitleOption?.title || shortOption.ttsScript.slice(0, 20)}`}>
                      <div className="publishing-short-card-head">
                        <div className="publishing-short-card-title">
                          <span className="publishing-option-number">{String(index + 1).padStart(2, "0")}</span>
                          <div>
                            <strong>{pairedTitleOption?.title || `Short Highlight #${index + 1}`}</strong>
                            {pairedThumbOption && <small>Thumbnail #{String(index + 1).padStart(2, "0")}: {pairedThumbOption.concept}</small>}
                          </div>
                        </div>
                        <span className="publishing-short-duration-badge">
                          ~{shortOption.renderedVideo?.durationSec || shortOption.estimatedDurationSec || Math.round(selectedScenesDurationSec + 5)}s
                        </span>
                      </div>

                      <div className="publishing-short-outro-card">
                        <div className="publishing-thumbnail-head">
                          <div className="publishing-thumbnail-copy">
                            <strong>Video Outro 5s · Nhân vật phản diện CTA (9:16)</strong>
                            <small>
                              {selectedVillain ? `Nhân vật: ${selectedVillain.name}` : shortOption.outroCharacterName ? `Nhân vật: ${shortOption.outroCharacterName}` : "Chưa gắn nhân vật phản diện"}
                              {shortOption.outroCtaLine ? ` · CTA: "${shortOption.outroCtaLine}"` : ""}
                            </small>
                          </div>
                          <div className="publishing-thumbnail-actions">
                            <button
                              type="button"
                              className="text-button publishing-prompt-toggle"
                              aria-expanded={isOutroPromptOpen}
                              onClick={() => setExpandedShortPrompts((curr) => ({ ...curr, [shortKey]: !curr[shortKey] }))}
                            >
                              {isOutroPromptOpen ? "Ẩn prompt" : "Mở prompt"}
                            </button>
                            <button
                              type="button"
                              className={outroUrl ? "secondary-button compact" : "primary-button compact"}
                              disabled={Boolean(busyKind) || currentGeneratingAllShortOutros || currentRenderingAllShorts}
                              title={`Tạo Video Outro 5s (9:16) với ${selectedVillain ? selectedVillain.name : "không ảnh tham chiếu"}`}
                              onClick={() => void runShortAction("generate-outro", index)}
                            >
                              <Icon name={busyKind === "outro" ? "clock" : "spark"} size={13} />
                              {busyKind === "outro" ? "Đang tạo Outro…" : outroUrl ? "Tạo lại Outro 5s" : "Tạo Outro 5s (9:16)"}
                            </button>
                          </div>
                        </div>
                        {thumbnailEligibleCharacters.length > 0 ? (
                          <div className="publishing-thumbnail-refs">
                            <span className="publishing-thumbnail-refs-label">Nhân vật phản diện tham chiếu ({selectedVillain ? selectedVillain.name : "Chưa chọn"}):</span>
                            <div className="publishing-thumbnail-ref-list">
                              {thumbnailEligibleCharacters.map((character) => {
                                const active = villainCharId === character.id;
                                return (
                                  <button
                                    key={character.id}
                                    type="button"
                                    className={`publishing-thumbnail-ref-chip${active ? " selected" : ""}`}
                                    aria-pressed={active}
                                    disabled={Boolean(busyKind) || currentGeneratingAllShortOutros || currentRenderingAllShorts}
                                    title={active ? `Bỏ chọn ${character.name}` : `Chọn ${character.name} làm nhân vật Outro 5s`}
                                    onClick={() => setShortVillainCharacterByKey((curr) => ({ ...curr, [shortKey]: active ? "" : character.id }))}
                                  >
                                    <img src={profileThumbnailUrl(project.slug, "characters", character.id, character.updatedAt || character.referenceImagePath)} alt="" loading="lazy" decoding="async" />
                                    <span>{character.name}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ) : characterProfiles.length > 0 && (
                          <div className="publishing-short-outro-row">
                            <select
                              aria-label={`Nhân vật phản diện Outro Short #${index + 1}`}
                              value={villainCharId}
                              disabled={Boolean(busyKind) || currentGeneratingAllShortOutros}
                              onChange={(event) => setShortVillainCharacterByKey((curr) => ({ ...curr, [shortKey]: event.target.value }))}
                            >
                              <option value="">Không gắn nhân vật tham chiếu</option>
                              {characterProfiles.map((character) => (
                                <option key={character.id} value={character.id}>{character.name}</option>
                              ))}
                            </select>
                          </div>
                        )}
                        {isOutroPromptOpen && (
                          <div className="publishing-prompt-copy">
                            <p>{shortOption.outroVideoPrompt}</p>
                            {shortOption.outroCtaLine && <small>Lời CTA: &ldquo;{shortOption.outroCtaLine}&rdquo;</small>}
                            <button type="button" className="secondary-button compact" onClick={() => void copyPublishingText(shortOption.outroVideoPrompt, "prompt Outro 5s")}>
                              <Icon name="copy" size={13} />Sao chép prompt Outro
                            </button>
                          </div>
                        )}
                        {outroPendingJob && !shortBusyKeys[shortKey] && (
                          <p className={`publishing-job-status${outroPendingJob.status === "failed" ? " is-failed" : ""}`}>
                            {outroPendingJob.status === "running"
                              ? `Đang tạo Video Outro 5s trên server${outroPendingJob.maiVideoJobId || outroPendingJob.higgsfieldJobId || outroPendingJob.seedanceTaskId ? ` · job ${outroPendingJob.maiVideoJobId || outroPendingJob.higgsfieldJobId || outroPendingJob.seedanceTaskId}` : ""} — tự poll và cập nhật khi xong, không tạo job mới.`
                              : `Lần tạo Video Outro 5s trước bị lỗi: ${outroPendingJob.error || "không rõ lỗi"}`}
                          </p>
                        )}
                        {outroUrl && (
                          <div className="publishing-short-video-preview is-compact">
                            <video key={outroUrl} controls preload="metadata" src={outroUrl} />
                            <div className="publishing-thumbnail-meta">
                              <div className="publishing-thumbnail-badges">
                                <span>Outro 5s · 9:16</span>
                                {shortOption.outroVideo?.durationSec && <span>{shortOption.outroVideo.durationSec}s</span>}
                                {shortOption.outroVideo?.model && <span>{shortOption.outroVideo.model}</span>}
                                {shortOption.outroCharacterName && <span>{shortOption.outroCharacterName}</span>}
                              </div>
                              {outroUrl && (
                                <div className="publishing-thumbnail-links">
                                  <a href={outroUrl} target="_blank" rel="noreferrer">Mở video ↗</a>
                                  <LocalFileButton url={outroUrl} title="Hiển thị file Outro 5s trên máy">Mở file Outro 5s</LocalFileButton>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      {(pairedTitleOption?.description || pairedThumbUrl) && (
                        <div className="publishing-short-reused-row">
                          {pairedThumbUrl && (
                            <button
                              type="button"
                              className="publishing-short-reused-thumb"
                              title="Xem thumbnail đang ghép cùng Short này"
                              onClick={() => setThumbnailPreview({ url: pairedThumbUrl, title: pairedThumbOption?.concept || `Thumbnail #${index + 1}`, subtitle: pairedTitleOption?.title || "" })}
                            >
                              <img src={pairedThumbUrl} alt={pairedThumbOption?.concept || ""} loading="lazy" />
                            </button>
                          )}
                          {pairedTitleOption?.description && (
                            <div className="publishing-short-reused-desc">
                              <div className="publishing-short-block-head">
                                <span>Description dùng chung (từ Title #{String(index + 1).padStart(2, "0")})</span>
                                <button type="button" className="text-button" onClick={() => void copyPublishingText(pairedTitleOption.description!, "description")}>
                                  Sao chép mô tả
                                </button>
                              </div>
                              <p>{pairedTitleOption.description}</p>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="publishing-short-block">
                        <div className="publishing-short-block-head">
                          <span>Cảnh highlight tái sử dụng ({readyCount}/{selectedIds.length} đã có video · ~{Math.round(selectedScenesDurationSec)}s)</span>
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => setExpandedShortScenePickers((curr) => ({ ...curr, [shortKey]: !curr[shortKey] }))}
                          >
                            {isPickerOpen ? "Xong chọn cảnh" : "Chọn lại cảnh"}
                          </button>
                        </div>
                        {shortOption.highlightReason && <small className="publishing-short-reason">{shortOption.highlightReason}</small>}
                        <div className="publishing-short-scenes">
                          {selectedIds.map((sceneId) => {
                            const hasVideo = readySceneIds.has(sceneId.toUpperCase());
                            return (
                              <span
                                key={sceneId}
                                className={`publishing-short-scene-chip${hasVideo ? " is-ready" : " is-missing"}`}
                                title={hasVideo ? `${sceneId}: đã có video sẵn sàng ghép` : `${sceneId}: chưa có video`}
                              >
                                <i aria-hidden="true" />
                                {sceneId}
                              </span>
                            );
                          })}
                        </div>
                        {isPickerOpen && (
                          <div className="publishing-short-scene-picker" role="group" aria-label={`Chọn cảnh cho Short #${index + 1}`}>
                            {publishingScopeScenes.map((scene) => {
                              const checked = selectedIds.some((id) => id.toUpperCase() === scene.id.toUpperCase());
                              const hasVideo = readySceneIds.has(scene.id.toUpperCase());
                              const dur = Number(scene.durationSec ?? scene.duration_sec ?? scene.duration ?? 5);
                              const snippet = String(scene.dialogue_or_voiceover || scene.voiceover || scene.beat_summary || scene.purpose || "").trim().slice(0, 75);
                              return (
                                <label key={scene.id} className={`publishing-short-scene-option${hasVideo ? " is-ready" : ""}`}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={Boolean(shortBusyKeys[shortKey])}
                                    onChange={() => toggleShortSceneSelection(shortKey, shortOption, scene.id)}
                                  />
                                  <strong>{scene.id}</strong>
                                  <span className="publishing-short-scene-status">{hasVideo ? `Có video · ${Math.round(dur)}s` : "Chưa có video"}</span>
                                  {snippet && <small>{snippet}</small>}
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="publishing-short-block">
                        <div className="publishing-short-block-head">
                          <span>Script kể chuyện TTS ({shortOption.ttsScript.length} ký tự)</span>
                          <div className="publishing-short-inline-actions">
                            <button type="button" className="text-button" onClick={() => void copyPublishingText(shortOption.ttsScript, "script TTS")}>
                              Copy Script
                            </button>
                            <button
                              type="button"
                              className="secondary-button compact"
                              disabled={Boolean(shortBusyKeys[shortKey]) || currentGeneratingAllShortOutros || currentRenderingAllShorts}
                              onClick={() => void runShortAction("generate-tts", index)}
                            >
                              <Icon name={busyKind === "tts" ? "clock" : "spark"} size={12} />
                              {busyKind === "tts" ? "Đang đọc…" : ttsUrl ? "Tạo lại TTS" : "Tạo Voice TTS"}
                            </button>
                          </div>
                        </div>
                        <p className="publishing-short-script">{shortOption.ttsScript}</p>
                        {ttsUrl && (
                          <div className="publishing-short-audio-bar">
                            <audio key={ttsUrl} controls preload="metadata" src={ttsUrl} />
                            {(shortOption.ttsAudio?.voiceName || shortOption.ttsAudio?.durationMs) && (
                              <small>
                                {[
                                  shortOption.ttsAudio?.voiceName,
                                  shortOption.ttsAudio?.durationMs ? `${(shortOption.ttsAudio.durationMs / 1000).toFixed(1)}s` : null,
                                ].filter(Boolean).join(" · ")}
                              </small>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="publishing-short-actions">
                        <button
                          type="button"
                          className="primary-button compact"
                          disabled={!canRenderShort}
                          title={!episodeReadyForShortRender && publishingEpisodeReadiness ? `${publishingScope === "series" ? "Video toàn dự án" : `Tập ${publishingScope}`} mới xong ${publishingEpisodeReadiness.readyVideoCount}/${publishingEpisodeReadiness.expectedCount} video cảnh. Cần tạo đủ toàn bộ video trước khi ghép Short.` : undefined}
                          onClick={() => void runShortAction("render-short", index)}
                        >
                          <Icon name={busyKind === "render" ? "clock" : "play"} size={13} />
                          {busyKind === "render" ? "Đang ghép Short MP4…" : finalUrl ? "Ghép lại Short MP4 (9:16)" : "Ghép Short MP4 (9:16)"}
                        </button>
                        {finalUrl && (
                          <LocalFileButton className="secondary-button compact" url={finalUrl} title="Hiển thị file Short MP4 trên máy">
                            Mở file Short MP4
                          </LocalFileButton>
                        )}
                      </div>
                      {(!episodeReadyForShortRender || missingSceneIds.length > 0 || missingTtsForMode) && (
                        <p className="publishing-short-warning">
                          {!episodeReadyForShortRender && publishingEpisodeReadiness
                            ? `${publishingScope === "series" ? "Video toàn dự án" : `Tập ${publishingScope}`} mới xong ${publishingEpisodeReadiness.readyVideoCount}/${publishingEpisodeReadiness.expectedCount} video cảnh — chỉ ghép được video Short khi đã tạo đủ toàn bộ video cảnh. `
                            : missingSceneIds.length > 0
                              ? `Thiếu video cảnh: ${missingSceneIds.join(", ")} (bấm "Chọn lại cảnh" hoặc tạo video cảnh đó). `
                              : ""}
                          {missingTtsForMode && "Cần tạo Voice TTS trước hoặc chuyển sang \"Giữ âm gốc video\"."}
                        </p>
                      )}
                      {finalUrl && (
                        <div className="publishing-short-video-preview">
                          <video key={finalUrl} controls preload="metadata" src={finalUrl} />
                          <div className="publishing-thumbnail-meta">
                            <div className="publishing-thumbnail-badges">
                              <span>{shortOption.renderedVideo?.durationSec || 35}s</span>
                              <span>9:16</span>
                              <span>{shortOption.renderedVideo?.framingMode === "crop-fill" ? "Crop đầy" : "Nền mờ 9:16"}</span>
                              <span>{shortOption.renderedVideo?.audioMode === "tts" ? "Voice TTS" : "Âm gốc video"}</span>
                              <span>{shortOption.renderedVideo?.includeOutro ? "Kèm Outro 5s" : "Chưa ghép Outro"}</span>
                            </div>
                            {finalUrl && (
                              <div className="publishing-thumbnail-links">
                                <a href={finalUrl} target="_blank" rel="noreferrer">Mở video ↗</a>
                                <LocalFileButton url={finalUrl} title="Hiển thị file MP4 trên máy">Mở file MP4</LocalFileButton>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </div> : <div className="publishing-package-empty"><Icon name="file" size={17} /><span>Chưa có gợi ý cho phạm vi này. Tạo từ GPT khi xuất JSON hoặc bấm nút để sinh bằng Code Agent CLI.</span></div>}
      </section>}

      <section className="production-tools" id="export">
        <article className="production-tool-card panel-card">
          <div className="production-tool-heading"><div><div className="section-kicker">CONTINUITY QA</div><h2>Kiểm tra mạch cảnh</h2></div><span className={`tool-status ${continuityQa?.status === "passed" ? "good" : continuityQa ? "warning" : "neutral"}`}>{continuityQa ? `${continuityQa.score}/100` : "Chưa chạy"}</span></div>
          <p>{continuityQa ? `${continuityQa.issueCount} điểm cần xem · ${continuityQa.sceneCount}/${continuityQa.expectedSceneCount} cảnh` : "Kiểm tra thứ tự cảnh và continuity giữa các tập."}</p>
          <div className="production-tool-actions"><button className="secondary-button compact" type="button" onClick={() => void runContinuityQa()} disabled={continuityRunning || scenesLoading || !scenes.length}><Icon name="spark" size={14} />{continuityRunning ? "Đang kiểm tra…" : "Chạy continuity QA"}</button>{continuityQa?.issueCount ? <span className="tool-hint">AI/người dùng vẫn là bước duyệt cuối</span> : null}</div>
        </article>
        <article className="production-tool-card panel-card">
          <div className="production-tool-heading"><div><div className="section-kicker">MAIVIDEO QUEUE</div><h2>Batch video AI</h2></div><span className={`tool-status ${videoQueue?.status === "completed" ? "good" : videoQueue?.status === "failed" ? "warning" : videoQueue?.status === "paused" ? "warning" : "neutral"}`}>{videoQueue ? `${videoQueueSummary.queued} chờ` : "Chưa xếp hàng"}</span></div>
          <p>{videoQueue ? `${videoQueueSummary.completed} xong · ${videoQueueSummary.failed} lỗi · ${videoQueueSummary.running} đang chạy` : "Tạo video AI cho các cảnh còn thiếu."}</p>
          <div className="production-tool-actions"><button className="secondary-button compact" type="button" onClick={() => void queueVideoJobs(true)} disabled={!scenes.length || batchSeedanceHiddenSelected || videoQueueRunning || scriptBlocksIndependentTasks || ttsRunning || batchMediaBusy || Boolean(generatingSceneId)}><Icon name="layers" size={14} />Xếp hàng AI còn thiếu</button><button className="primary-button compact" type="button" onClick={() => void runVideoQueue()} disabled={videoQueueRunning || !videoQueueCanRun || scriptBlocksIndependentTasks || ttsRunning || batchMediaBusy || Boolean(generatingSceneId)}><Icon name="play" size={14} />{videoQueueRunning ? "Đang chạy queue…" : videoQueue?.status === "running" && !videoQueueSummary.queued ? "Khôi phục queue" : "Chạy queue"}</button>{videoQueueRunning && <button className="text-button" type="button" onClick={() => void controlVideoQueue("pause")}>Dừng sau job hiện tại</button>}{(videoQueueRunning || videoQueueSummary.queued > 0 || videoQueueSummary.running > 0 || videoQueueSummary.paused > 0) && <button className="secondary-button compact cancel-action-button" type="button" onClick={() => void controlVideoQueue("cancel")}><Icon name="close" size={13} />Huỷ tạo video</button>}{videoQueue?.status === "paused" && <button className="text-button" type="button" onClick={() => void controlVideoQueue("resume")} disabled={scriptBlocksIndependentTasks || ttsRunning || batchMediaBusy || Boolean(generatingSceneId)}>Tiếp tục</button>}{videoQueueSummary.failed > 0 && <button className="text-button" type="button" onClick={() => void controlVideoQueue("retry_failed")} disabled={scriptBlocksIndependentTasks || ttsRunning || batchMediaBusy || Boolean(generatingSceneId)}>Retry lỗi</button>}</div>
          {failedVideoJobs.length > 0 && <div className="video-queue-errors" aria-label="Chi tiết job video lỗi">
            {failedVideoJobs.slice(0, 3).map((job) => <div className="video-queue-error" key={job.id}>
              <strong>{job.sceneId} · {videoFailureStageLabel(job.failureStage, job.provider)}</strong>
              <span>{job.error || "Tạo video thất bại."}</span>
              <small>{job.requestId ? `Request ${job.requestId}` : ""}{job.requestId && job.seedanceTaskId ? " · " : ""}{job.seedanceTaskId ? `Task ${job.seedanceTaskId}` : ""}{(job.requestId || job.seedanceTaskId) ? " · " : ""}{job.retryStrategy === "same_task" ? "Retry tiếp tục task này" : "Retry tạo task mới"}</small>
            </div>)}
            {failedVideoJobs.length > 3 && <small className="video-queue-more-errors">Còn {failedVideoJobs.length - 3} job lỗi khác.</small>}
          </div>}
        </article>
        <article className="production-tool-card panel-card">
          <div className="production-tool-heading"><div><div className="section-kicker">FULL PROJECT RENDER</div><h2>Xuất video toàn dự án</h2></div><span className={`tool-status ${project.render?.stale || project.render?.status === "failed" ? "warning" : project.render?.status === "completed" ? "good" : "neutral"}`}>{project.render?.stale ? "Bản cũ" : project.render?.status === "completed" ? "Đã render" : project.render?.status === "running" ? "Đang render" : "MP4 + SRT"}</span></div>
          <p>{project.render?.status === "failed" && project.render.error ? `Lần render trước thất bại: ${project.render.error}` : project.render?.stale ? `Kịch bản, thoại hoặc media đã đổi sau lần xuất · bản cũ có ${project.render.sceneCount || 0} cảnh. Hãy render lại để đồng bộ MP4/SRT.` : project.render?.outputPath ? `${project.render.sceneCount || scenes.length} cảnh toàn dự án · ${Math.round((project.render.durationSec || 0) / 60)} phút · ${project.render.audioReady ? "đã có tiếng TTS hoặc tiếng gốc" : "chưa có tiếng"}` : "Ghép toàn bộ tập thành MP4 Full HD 1080p + SRT."}</p>
          <div className="production-tool-actions"><button className="primary-button compact" type="button" onClick={() => void renderProjectVideo()} disabled={renderRunning || isRunning || Boolean(runningScriptChunkId) || projectRenderBlockedByIncompleteVideos} title={projectRenderBlockedByIncompleteVideos ? "Cần hoàn thành toàn bộ video ở mọi tập trước khi render toàn dự án." : undefined}><Icon name="play" size={14} />{renderRunning ? projectRenderRunning ? renderSettings.renderer === "blender" ? "Đang render bằng Blender…" : "Đang render toàn dự án…" : activeRenderingEpisodeCount > 1 ? `Đang ghép ${activeRenderingEpisodeCount} tập…` : "Đang ghép tập…" : project.render?.status === "failed" ? "Thử render lại toàn dự án" : project.render?.stale ? "Render lại đủ các tập" : renderSettings.renderer === "blender" ? "Render animation bằng Blender" : "Render toàn dự án"}</button>{project.render?.outputPath && <><a className="text-button" href={`/api/projects/${encodeURIComponent(project.slug)}/render/file?kind=video`} target="_blank" rel="noreferrer">{project.render.stale ? "Mở MP4 bản cũ" : "Mở MP4"} <Icon name="arrow" size={13} /></a><LocalFileButton className="text-button" url={`/api/projects/${encodeURIComponent(project.slug)}/render/file?kind=video`} title="Hiển thị file MP4 trên máy">{project.render.stale ? "Mở file MP4 bản cũ" : "Mở file trên máy"} <Icon name="folder" size={13} /></LocalFileButton><LocalFileButton className="text-button" url={`/api/projects/${encodeURIComponent(project.slug)}/render/file?kind=subtitle`} title="Hiển thị file SRT trên máy">{project.render.stale ? "Mở SRT bản cũ" : "Mở SRT"}</LocalFileButton>{project.render.blenderProjectPath && <LocalFileButton className="text-button" url={`/api/projects/${encodeURIComponent(project.slug)}/render/file?kind=blend`} title="Hiển thị file .blend trên máy">Mở .blend <Icon name="folder" size={13} /></LocalFileButton>}</>}</div>
        </article>
      </section>

      <section className="render-settings-panel panel-card">
        <div className="render-settings-heading">
          <div><div className="section-kicker">RENDER LOCAL</div><h2>Chọn cách dựng video</h2><p>Chọn FFmpeg để ghép media có sẵn hoặc Blender để dựng cảnh 3D local từ script của coding agent.</p></div>
          <span className="render-settings-save-status"><span className="render-settings-save-dot" />Lưu cùng lần render</span>
        </div>
        <details className="render-settings-details">
          <summary>
            <span className="render-settings-summary-main"><span className="render-settings-summary-icon"><Icon name="spark" size={14} /></span><span><strong>Tùy chỉnh hậu kỳ</strong><small>Chuyển động · chữ · watermark · logo</small></span></span>
            <span className="render-settings-summary-action">Mở / thu gọn</span>
          </summary>
          <div className="render-settings-groups">
            <section className="render-setting-group">
              <div className="render-setting-group-heading"><span className="render-setting-group-number">00</span><div><strong>Engine render</strong><small>Chọn công cụ tạo MP4 cuối cùng trên máy này</small></div></div>
              <div className="render-setting-group-grid render-setting-group-grid-motion">
                <label className="render-setting-field render-setting-field-wide"><span>Render bằng</span><select aria-label="Engine render dự án" value={renderSettings.renderer} onChange={(event) => updateRenderSetting("renderer", event.target.value as RenderSettings["renderer"])}><option value="ffmpeg">FFmpeg · ghép media hiện có</option><option value="blender">Blender · dựng hoạt cảnh 3D local</option></select><small className="render-setting-help">Blender cần coding agent tạo <code>data/outputs/{project.slug}/blender/scene.py</code>. StoryAI truyền kịch bản cảnh cho Blender, lưu MP4 và file .blend; không gọi dịch vụ tạo video cloud. Bản Blender hiện chưa ghép voice/TTS hoặc âm thanh gốc.</small></label>
              </div>
            </section>
            <section className="render-setting-group">
              <div className="render-setting-group-heading"><span className="render-setting-group-number">01</span><div><strong>Nhịp & chuyển động</strong><small>Kiểm soát cách camera di chuyển trên toàn timeline</small></div></div>
              <div className="render-setting-group-grid render-setting-group-grid-motion">
                <div className="render-setting-field render-setting-field-wide">
                  <span><label htmlFor={`render-speed-range-${project.slug}`}>Tốc độ video</label><strong>{renderSettings.speed.toFixed(2)}×</strong></span>
                  <div className="render-setting-speed-controls">
                    <input
                      id={`render-speed-range-${project.slug}`}
                      type="range"
                      min="0.5"
                      max="3"
                      step="0.01"
                      value={renderSettings.speed}
                      onChange={(event) => updateRenderSetting("speed", Math.round(Number(event.target.value) * 100) / 100)}
                    />
                    <input
                      type="number"
                      aria-label="Nhập tốc độ video"
                      min="0.5"
                      max="3"
                      step="0.01"
                      value={renderSettings.speed}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        if (Number.isFinite(next)) {
                          updateRenderSetting("speed", Math.round(Math.max(0.5, Math.min(3, next)) * 100) / 100);
                        }
                      }}
                    />
                  </div>
                  <small className="render-setting-help">Mặc định 1.00× · bước 0.01× (vd: 1.01×, 1.02×) · 0.50× chậm · 3.00× nhanh</small>
                </div>
                <label className={`render-setting-check render-setting-check-card ${renderSettings.enableRandomPanZoom ? "is-active" : ""}`}><input type="checkbox" checked={renderSettings.enableRandomPanZoom} onChange={(event) => updateRenderSetting("enableRandomPanZoom", event.target.checked)} /><span className="render-setting-check-copy"><strong>Bật X / Y / zoom ngẫu nhiên</strong><small>{project.presetId === "ai-drama" ? "Mặc định tắt cho Phim AI; giữ nguyên timeline, không cắt cảnh" : "Mặc định bật như FastEdit; giữ nguyên timeline, không cắt cảnh"}</small></span></label>
                <label className={`render-setting-check render-setting-check-card ${renderSettings.useRandomInterval ? "is-active" : ""}`}><input type="checkbox" checked={renderSettings.useRandomInterval} disabled={!renderSettings.enableRandomPanZoom} onChange={(event) => updateRenderSetting("useRandomInterval", event.target.checked)} /><span className="render-setting-check-copy"><strong>Đổi nhịp chuyển động</strong><small>FastEdit chọn một nhịp trong khoảng min–max cho toàn timeline</small></span></label>
                <div className="render-setting-subgrid render-setting-subgrid-three render-setting-field-wide">
                  <label className="render-setting-field"><span>Nhịp min (s)</span><input type="number" min="0.5" max="30" step="0.1" value={renderSettings.minInterval} disabled={!renderSettings.enableRandomPanZoom || !renderSettings.useRandomInterval} onChange={(event) => updateRenderSetting("minInterval", Number(event.target.value))} /></label>
                  <label className="render-setting-field"><span>Nhịp max (s)</span><input type="number" min="0.7" max="30" step="0.1" value={renderSettings.maxInterval} disabled={!renderSettings.enableRandomPanZoom || !renderSettings.useRandomInterval} onChange={(event) => updateRenderSetting("maxInterval", Number(event.target.value))} /></label>
                  <label className="render-setting-field"><span>Nhịp cố định (s)</span><input type="number" min="0.5" max="30" step="0.1" value={renderSettings.interval} disabled={!renderSettings.enableRandomPanZoom || renderSettings.useRandomInterval} onChange={(event) => updateRenderSetting("interval", Number(event.target.value))} /></label>
                </div>
                <label className="render-setting-field"><span><span>Pan X tối đa</span><strong>±{renderSettings.maxPanX}%</strong></span><input type="range" min="1" max="30" step="1" value={renderSettings.maxPanX} disabled={!renderSettings.enableRandomPanZoom} onChange={(event) => updateRenderSetting("maxPanX", Number(event.target.value))} /></label>
                <label className="render-setting-field"><span><span>Pan Y tối đa</span><strong>±{renderSettings.maxPanY}%</strong></span><input type="range" min="1" max="30" step="1" value={renderSettings.maxPanY} disabled={!renderSettings.enableRandomPanZoom} onChange={(event) => updateRenderSetting("maxPanY", Number(event.target.value))} /></label>
                <label className="render-setting-field"><span><span>Zoom min</span><strong>{renderSettings.minScale.toFixed(2)}×</strong></span><input type="range" min="1.15" max="1.25" step="0.01" value={Math.min(1.25, renderSettings.minScale)} disabled={!renderSettings.enableRandomPanZoom} onChange={(event) => updateRenderSetting("minScale", Number(event.target.value))} /></label>
                <label className="render-setting-field"><span><span>Zoom max</span><strong>{renderSettings.maxScale.toFixed(2)}×</strong></span><input type="range" min="1.15" max="1.25" step="0.01" value={Math.min(1.25, renderSettings.maxScale)} disabled={!renderSettings.enableRandomPanZoom} onChange={(event) => updateRenderSetting("maxScale", Number(event.target.value))} /></label>
              </div>
            </section>

            <section className="render-setting-group">
              <div className="render-setting-group-heading"><span className="render-setting-group-number">02</span><div><strong>Hình ảnh & phát lại</strong><small>Thêm hiệu ứng nền và thay đổi hướng phát</small></div></div>
              <div className="render-setting-group-grid render-setting-group-grid-media">
                <label className="render-setting-field"><span>Hiệu ứng phủ</span><select value={renderSettings.visualEffect} onChange={(event) => updateRenderSetting("visualEffect", event.target.value as RenderSettings["visualEffect"])}><option value="none">Không hiệu ứng</option><option value="fog">Sương mù</option><option value="fireflies">Đom đóm</option><option value="fire">Lửa</option><option value="rain">Mưa</option><option value="snow">Tuyết rơi</option></select></label>
                <label className="render-setting-field"><span>Bộ lọc màu</span><select value={renderSettings.colorFilter} onChange={(event) => updateRenderSetting("colorFilter", event.target.value as RenderSettings["colorFilter"])}><option value="None">Gốc</option><option value="Warm">Ấm</option><option value="Cool">Lạnh</option><option value="Vintage">Vintage</option><option value="B&W">Đen trắng</option></select></label>
                <label className={`render-setting-check render-setting-check-card ${renderSettings.mirror ? "is-active" : ""}`}><input type="checkbox" checked={renderSettings.mirror} onChange={(event) => updateRenderSetting("mirror", event.target.checked)} /><span className="render-setting-check-copy"><strong>Lật ngang video</strong><small>Đảo hình trái ↔ phải</small></span></label>
                <label className={`render-setting-check render-setting-check-card ${renderSettings.reverse ? "is-active" : ""}`}><input type="checkbox" checked={renderSettings.reverse} onChange={(event) => updateRenderSetting("reverse", event.target.checked)} /><span className="render-setting-check-copy"><strong>Đảo chiều phát</strong><small>Phát cảnh và audio theo chiều ngược</small></span></label>
                <div className="render-setting-subgrid render-setting-subgrid-three render-setting-field-wide"><label className="render-setting-field"><span>Cắt đầu (s)</span><input type="number" min="0" max="86400" step="0.1" value={renderSettings.trimStart} onChange={(event) => updateRenderSetting("trimStart", Number(event.target.value))} /></label><label className="render-setting-field"><span>Cắt cuối (s)</span><input type="number" min="0" max="86400" step="0.1" value={renderSettings.trimEnd ?? ""} placeholder="Cuối video" onChange={(event) => updateRenderSetting("trimEnd", event.target.value === "" ? null : Number(event.target.value))} /></label><div className="render-setting-help render-setting-field"><span>FastEdit thứ tự</span><small>Hiệu ứng màu/cắt được áp dụng sau pan/zoom và trước khi xuất MP4.</small></div></div>
              </div>
            </section>

            <section className="render-setting-group">
              <div className="render-setting-group-heading"><span className="render-setting-group-number">03</span><div><strong>Chữ & nhận diện</strong><small>Thiết lập title, watermark và logo trên video</small></div></div>
              <div className="render-setting-group-grid render-setting-group-grid-identity">
                <label className="render-setting-field render-setting-field-title"><span>Tiêu đề đầu video</span><input value={renderSettings.titleText} placeholder="Ví dụ: 14 Chilling True Stories" onChange={(event) => updateRenderSetting("titleText", event.target.value)} /></label>
                <label className="render-setting-field"><span>Vị trí tiêu đề</span><select value={renderSettings.titlePosition} onChange={(event) => updateRenderSetting("titlePosition", event.target.value as RenderSettings["titlePosition"])}><option value="top">Trên</option><option value="center">Giữa</option><option value="bottom">Dưới</option></select></label>
                <label className="render-setting-field"><span><span>Cỡ chữ title</span><strong>{renderSettings.titleFontSize}px</strong></span><input type="range" min="18" max="140" step="2" value={renderSettings.titleFontSize} onChange={(event) => updateRenderSetting("titleFontSize", Number(event.target.value))} /></label>
                <label className="render-setting-field"><span>Màu title</span><select value={renderSettings.titleColor} onChange={(event) => updateRenderSetting("titleColor", event.target.value as RenderSettings["titleColor"])}><option value="white">Trắng</option><option value="yellow">Vàng</option><option value="cyan">Cyan</option><option value="black">Đen</option></select></label>
                <label className="render-setting-field render-setting-field-watermark"><span>Watermark chạy ngẫu nhiên</span><input value={renderSettings.watermarkText} placeholder="@tenkenh" onChange={(event) => updateRenderSetting("watermarkText", event.target.value)} /></label>
                <label className="render-setting-field"><span><span>Tốc độ watermark</span><strong>{renderSettings.watermarkSpeed}</strong></span><input type="range" min="20" max="400" step="5" value={renderSettings.watermarkSpeed} onChange={(event) => updateRenderSetting("watermarkSpeed", Number(event.target.value))} /></label>
                <div className="render-setting-field render-setting-logo-field"><span>Logo</span><div className="render-setting-logo-controls"><select value={renderSettings.logo} onChange={(event) => updateRenderSetting("logo", event.target.value as RenderSettings["logo"])}><option value="none">Không logo</option><option value="maivideo">Logo MaiVideo</option><option value="custom" disabled={!renderSettings.logoPath}>Logo tải lên</option></select><label className="render-setting-file-picker" htmlFor={`render-logo-upload-${project.slug}`}><span>{logoUploading ? "Đang tải…" : "Tải logo"}</span><input id={`render-logo-upload-${project.slug}`} type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadRenderLogo} disabled={logoUploading} /></label></div><small className="render-setting-help">{renderSettings.logoPath ? `Đã có: ${renderSettings.logoPath.split("/").pop()}` : "PNG / JPG / WebP · tối đa 10 MB"}</small></div>
                <label className="render-setting-field"><span>Vị trí logo</span><select value={renderSettings.logoPosition} onChange={(event) => updateRenderSetting("logoPosition", event.target.value as RenderSettings["logoPosition"])}><option value="top-left">Trên trái</option><option value="top-right">Trên phải</option><option value="center">Giữa</option><option value="bottom-left">Dưới trái</option><option value="bottom-right">Dưới phải</option></select></label>
              </div>
            </section>

          </div>
        </details>
      </section>

<details className="project-activity-panel panel-card">
        <summary><strong>Tiến trình & hoạt động</strong><span>{projectActivities.length} sự kiện · Mở</span></summary>
      <div className="content-grid"><div className="pipeline-card panel-card"><div className="card-heading"><div><div className="section-kicker">PIPELINE</div><h2>Quy trình sản xuất</h2></div><Link href="/tasks" className="text-button">Nhật ký <Icon name="arrow" size={13} /></Link></div><div className="pipeline-list"><div className="pipeline-item done"><div className="pipeline-marker"><Icon name="check" size={15} /></div><div className="pipeline-body"><div className="pipeline-title-row"><strong>Master Pass</strong><StatusPill tone="green">Đã xong</StatusPill></div><p>{project.sourceStatus === "ready" ? "Nguồn đã có transcript/brief" : "Chờ transcript/brief từ người dùng"}</p></div><div className="pipeline-line" /></div><div className={`pipeline-item ${project.completedScenes > 0 ? "done" : "pending"}`}><div className="pipeline-marker">{project.completedScenes > 0 ? <Icon name="check" size={15} /> : <span>02</span>}</div><div className="pipeline-body"><div className="pipeline-title-row"><strong>Nhập JSON từng tập</strong></div><p>{project.totalChunks} tập · mỗi lần nhập một scene-script.v1</p></div><div className="pipeline-line" /></div><div className={`pipeline-item ${project.completedScenes >= project.totalScenes ? "done" : "pending"}`}><div className="pipeline-marker">{project.completedScenes >= project.totalScenes ? <Icon name="check" size={15} /> : <span>03</span>}</div><div className="pipeline-body"><div className="pipeline-title-row"><strong>AI pre-check & human check</strong></div><p>AI đánh giá từng tập sau khi nhập, sau đó người dùng xác nhận</p></div><div className="pipeline-line" /></div><div className="pipeline-item pending"><div className="pipeline-marker"><span>04</span></div><div className="pipeline-body"><div className="pipeline-title-row"><strong>Xuất project</strong></div><p>JSON, prompts, audio timing và báo cáo lỗi</p></div></div></div></div><div className="activity-card panel-card"><div className="card-heading"><div><div className="section-kicker">ACTIVITY</div><h2>Hoạt động thật</h2></div><span className="live-label"><span className="live-dot" />Server</span></div><div className="activity-list">{projectActivities.length ? projectActivities.map((activity) => <div className="activity-item" key={activity.id}><div className={`activity-icon ${activity.status === "success" ? "green" : activity.status === "error" ? "orange" : "purple"}`}><Icon name={activity.status === "success" ? "check" : activity.status === "error" ? "alert" : "spark"} size={15} /></div><div><strong>{activity.title}</strong><p>{activity.detail}</p></div><span className="activity-time">{new Date(activity.createdAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</span></div>) : <div className="empty-state"><strong>Chưa có hoạt động</strong><span>Hoạt động sẽ xuất hiện sau khi lưu nguồn hoặc nhập JSON.</span></div>}</div><Link className="activity-footer" href="/tasks">Xem hàng đợi <Icon name="arrow" size={14} /></Link></div></div>


      </details>
      <footer className="page-footer"><span>StoryAI · {project.slug}</span><span>Autosaved · scene-script.v1</span></footer>
      </>
      {sceneImagePreview && sceneImagePreviewUrl && <div className="ai-drama-image-lightbox" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSceneImagePreview(null); }} onKeyDown={(event) => { if (event.key === "Escape") setSceneImagePreview(null); }}>
        <figure className="ai-drama-image-lightbox-content" role="dialog" aria-modal="true" aria-label={`Ảnh cảnh ${sceneNumberLabel(sceneImagePreview)}`}>
          <button className="ai-drama-image-lightbox-close" type="button" autoFocus onClick={() => setSceneImagePreview(null)} aria-label="Đóng ảnh">×</button>
          <img src={sceneImagePreviewUrl} alt={`Ảnh cảnh ${sceneNumberLabel(sceneImagePreview)}`} />
          <figcaption>{sceneNumberLabel(sceneImagePreview)} · {sceneImagePreview.chunkId}</figcaption>
        </figure>
      </div>}
      {thumbnailPreview && <div className="ai-drama-image-lightbox" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setThumbnailPreview(null); }} onKeyDown={(event) => { if (event.key === "Escape") setThumbnailPreview(null); }}>
        <figure className="ai-drama-image-lightbox-content" role="dialog" aria-modal="true" aria-label={thumbnailPreview.title}>
          <button className="ai-drama-image-lightbox-close" type="button" autoFocus onClick={() => setThumbnailPreview(null)} aria-label="Đóng ảnh thumbnail">×</button>
          <img src={thumbnailPreview.url} alt={thumbnailPreview.title} />
          <figcaption>{thumbnailPreview.title} · {thumbnailPreview.subtitle}</figcaption>
        </figure>
      </div>}
      {episodeScriptEditorOpen && <div className="extend-episodes-backdrop episode-script-import-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !importingScripts) setEpisodeScriptEditorOpen(false); }}>
        <section className="episode-script-import-dialog" role="dialog" aria-modal="true" aria-labelledby="episode-script-import-title">
          <div className="episode-script-import-heading"><div><div className="section-kicker">NHẬP JSON</div><h2 id="episode-script-import-title">Nhập JSON một tập</h2><p>Chọn một tập, dán hoặc chỉnh JSON scene-script.v1 rồi nhập vào project. Mỗi lần chỉ nhập một tập.</p></div><button className="text-button" type="button" onClick={() => setEpisodeScriptEditorOpen(false)} disabled={importingScripts}>Đóng</button></div>
          <div className="episode-script-import-controls">
            <label className="extend-episodes-field"><span>Tập cần nhập</span><select value={episodeScriptChunkId} onChange={(event) => selectEpisodeScriptChunk(event.target.value)} disabled={importingScripts}>{project.chunks.map((chunk, index) => <option key={chunk.id} value={chunk.id}>{"Tập " + String(index + 1).padStart(2, "0") + " · " + chunk.id + " · S" + String(chunk.sceneStart).padStart(3, "0") + "–S" + String(chunk.sceneEnd).padStart(3, "0") + (chunk.outputPath ? " · đã có kịch bản" : " · chưa có kịch bản")}</option>)}</select></label>
            <button className="secondary-button compact" type="button" onClick={() => void copyEpisodeScriptDraft()} disabled={importingScripts || episodeScriptLoading || !episodeScriptChunkId} title={episodeScriptDraft.trim() ? "Sao chép JSON hiện có trong trình soạn thảo" : "Sao chép JSON mẫu cho tập đang chọn"}><Icon name="copy" size={14} />{episodeScriptDraft.trim() ? "Copy JSON" : "Copy JSON mẫu"}</button>
            <button className="secondary-button compact" type="button" disabled={importingScripts || episodeScriptLoading || !episodeScriptChunkId} onClick={() => {
              const target = project.chunks.find((chunk) => chunk.id === episodeScriptChunkId);
              if (!target) return;
              const currentTemplate = episodeScriptTemplate(target.id);
              if (episodeScriptDraft.trim() && episodeScriptDraft !== currentTemplate
                && !isUneditedLegacyEpisodeTemplateDraft(episodeScriptDraft, target)
                && !window.confirm("Thay phần JSON đang soạn bằng mẫu mới cho tập này?")) return;
              updateEpisodeScriptDraft(currentTemplate);
            }}><Icon name="file" size={14} />Chèn mẫu JSON</button>
          </div>
          <div className="episode-script-import-note"><Icon name="help" size={15} /><div className="episode-script-import-guide">
            <p><strong>Thoại có duyên:</strong> Viết câu trọn ý theo giọng nhân vật, dụng ý, cảm xúc và nhịp diễn; câu ngắn hoặc dài đều phù hợp khi tự nhiên. Không áp tốc độ hay số từ mỗi giây, không cắt hoặc thêm lời để vừa con số. Căn cue theo cách thoại được diễn và giữ giới hạn khoảng lặng của dialogue_led; chọn visual_led khi hành động gánh beat.</p>
            <p><strong>Thoại là hành động:</strong> Không kể lể sự vụ hay giải thích cho khán giả. Mỗi câu quan trọng có đủ Text (lời nói), Subtext (nỗi sợ/nghi ngờ/toan tính) và Action (tấn công, thăm dò, phòng thủ, lấp liếm hoặc gây áp lực). Tách khẩu khí mẹ chồng, nàng dâu, người chồng và người kinh doanh/em gái.</p>
            <p><strong>Giữ chân vi mô:</strong> Mở tập va chạm ngay; hook có thể rõ trong 3 giây hoặc dùng tới 5 giây nếu cần để mâu thuẫn được hiểu trọn vẹn, không kéo dài cho đủ mốc. Mỗi cảnh 10 giây cần có ít nhất một Reveal (tiết lộ), Escalate (leo thang) hoặc Turn (bẻ lái).</p>
            <p><strong>Cliffhanger cuối tập:</strong> Chọn một kiểu hợp tình tiết: Knowledge Gap (bí mật lộ ra chưa kịp thanh minh), Ultimatum (tối hậu thư), Sudden Intrusion (người/biến cố bất ngờ xuất hiện), hoặc Unanswered Accusation (câu hỏi dồn chân tường khiến đối phương câm lặng).</p>
            <p><strong>JSON &amp; nhịp cảnh:</strong> Toàn bộ chỉ dẫn cho AI nằm trong <code>prompt_guidance</code>. Thay nội dung trong dấu [ ]; thời lượng 15 giây là mẫu, hãy chọn 5–15 giây và tính lại <code>start_sec/end_sec</code> liên tục. Nhịp theo hành động và phản ứng, không chia đều/đặt mốc ngẫu nhiên; giữ camera/VFX cần thiết và REFERENCE RULES. ID có thể ở <code>id</code>/<code>scene_id</code> (ví dụ <code>S081</code>, <code>A03-S081</code>, <code>81</code>). Cảnh im lặng dùng <code>dialogue_mode: &quot;visual_led&quot;</code>, <code>dialogue_or_voiceover: &quot;&quot;</code>, <code>dialogue_segments: []</code>; không đặt hướng dẫn trong trường thoại. Với dialogue_led, không áp tốc độ hoặc mục tiêu số từ; căn timecode theo lời thoại được diễn tự nhiên. Mỗi khoảng nghỉ liên tục tối đa 3 giây; tổng nghỉ tối đa 4 giây/cảnh 10 giây hoặc 5 giây/cảnh 15 giây, tính cả đầu/giữa/cuối. Hai cảnh dialogue_led liền nhau có tổng đuôi cảnh trước + khoảng trống timeline + đầu cảnh sau tối đa 3 giây. Cue tính từ đầu cảnh; visual_led/im lặng có chủ đích được miễn kiểm tra nghỉ. Hook kết tập phải để lại hệ quả nối sang tập sau.</p>
          </div></div>
          <label className="episode-script-json-field"><span>{episodeScriptLoading ? "Đang tải JSON đã nhập…" : project.chunks.find((chunk) => chunk.id === episodeScriptChunkId)?.outputPath ? "JSON scene-script.v1 · đã nhập" : "JSON scene-script.v1 · một tập"}</span><textarea spellCheck={false} aria-label="JSON kịch bản của một tập" placeholder="Dán JSON scene-script.v1 vào đây, hoặc chọn “Chèn mẫu JSON” để xem mẫu." value={episodeScriptDraft} onChange={(event) => updateEpisodeScriptDraft(event.target.value)} disabled={importingScripts || episodeScriptLoading} /></label>
          {runMessage && <div className={"run-message " + runMessage.tone} role={runMessage.tone === "error" ? "alert" : "status"}><span><Icon name={runMessage.tone === "success" ? "check" : "alert"} size={13} /></span>{runMessage.text}</div>}
          <div className="character-setup-actions"><button className="secondary-button" type="button" onClick={() => setEpisodeScriptEditorOpen(false)} disabled={importingScripts}>Để sau</button><button className="primary-button" type="button" onClick={() => void importEpisodeScriptDraft()} disabled={importingScripts || episodeScriptLoading || !episodeScriptDraft.trim()}><Icon name={importingScripts ? "clock" : "file"} size={15} />{importingScripts ? "Đang nhập tập…" : "Nhập kịch bản tập này"}</button></div>
        </section>
      </div>}
      {showExtendEpisodes && <div className="extend-episodes-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !extendingEpisodes) setShowExtendEpisodes(false); }}>
        <section className="extend-episodes-dialog" role="dialog" aria-modal="true" aria-labelledby="extend-episodes-title">
          <div className="extend-episodes-icon"><Icon name="plus" size={20} /></div>
          <div className="section-kicker">TẠO KHUNG TẬP</div>
          <h2 id="extend-episodes-title">Thêm tập vào “{project.title}”</h2>
          <p>Các tập hiện tại, video đã ghép và hồ sơ nhân vật sẽ được giữ nguyên. Tập mới chỉ tạo khung trống để bạn nhập JSON từng tập.</p>
          <label className="extend-episodes-field"><span>Số tập muốn thêm</span><div><input type="number" min={1} max={10} step={1} value={extendEpisodeCount} disabled={extendingEpisodes} onChange={(event) => setExtendEpisodeCount(Math.min(10, Math.max(1, Math.floor(Number(event.target.value) || 1))))} /><small>1–10 tập mỗi lần</small></div></label>
          <div className="extend-episodes-summary"><span><Icon name="scene" size={15} />{extendEpisodeCount * project.chunkSize} cảnh</span><span><Icon name="clock" size={15} />khoảng {Math.round((extendEpisodeCount * project.chunkSize * (project.sceneDurationSec || 15)) / 60)} phút</span><span><Icon name="stack" size={15} />Tập {String(project.chunks.length + 1).padStart(2, "0")}–{String(project.chunks.length + extendEpisodeCount).padStart(2, "0")}</span></div>
          <div className="extend-episodes-note"><Icon name="users" size={15} /><span>Hồ sơ nhân vật cũ vẫn dùng được. Sau khi tạo khung, nhập JSON riêng cho mỗi tập.</span></div>
          <div className="character-setup-actions"><button className="secondary-button" type="button" onClick={() => setShowExtendEpisodes(false)} disabled={extendingEpisodes}>Để sau</button><button className="primary-button" type="button" onClick={() => void appendEpisodes()} disabled={extendingEpisodes}><Icon name={extendingEpisodes ? "clock" : "plus"} size={15} />{extendingEpisodes ? "Đang thêm tập…" : `Thêm ${extendEpisodeCount} tập trống`}</button></div>
        </section>
      </div>}
    </div>
  );
}
