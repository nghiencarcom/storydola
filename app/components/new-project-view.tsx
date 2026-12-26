"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_PRESET_ID, isFlowStoryOnlyPreset, STORY_PRESETS, type StoryPresetId } from "../lib/story-presets";
import { useProjects } from "../lib/project-store";
import { FALLBACK_VIDEO_LANGUAGES, voiceLanguageLabel, type OmniVoiceCatalog, type OmniVoiceOption } from "../lib/omnivoice";
import { formatDurationLabel, getManualScriptMetrics } from "../lib/script-utils";
import { DEFAULT_MEDIA_GENERATION_SETTINGS, IMAGE_DETAIL_LEVEL_LABELS, DEFAULT_PROJECT_CHUNK_SIZE, MAX_PROJECT_CHUNK_SIZE, MAX_SCENE_DURATION_SEC, MIN_PROJECT_CHUNK_SIZE, PROJECT_CHUNK_SIZE_PRESETS, projectChunkSizeMinutes, slugify, type DurationMode, type MediaGenerationSettings, type MediaModelCatalog, type MediaSource, type ScriptFormat, type ScriptMode, type VideoGenerationModelOption } from "../lib/project-types";
import { availableImageModels, DEFAULT_FLOW_VIDEO_DURATION_SEC, DEFAULT_FLOW_VIDEO_MODEL_ID, DEFAULT_MUSE_VIDEO_MODEL_ID, DEFAULT_SEEDANCE_VIDEO_MODEL_ID, HIGGSFIELD_HAPPY_WAN_MODEL_ID, imageDetailLevelsForModel, isFlowImageModel, isHiggsfieldMagi2Model, isMuseImageModel, isPixverseVideoSettings, isRemakeProject, isTemporarilyHiddenMaiVideoSeedance25, isTemporarilyHiddenSeedanceProvider, isVideoOffPeakRequired, MAXH3_MINIMAX_H3_MAX_MODEL_ID, normalizeVideoDuration, NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID, novAiVideoModelHelpText, preferredImageDetailLevel, preferredVideoQuality, resolveMediaGenerationSettings, SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID, videoDurationBoundsForModel, videoDurationOptions, videoModelAvailabilityForQuality, videoModelAvailabilityWarning, videoModelDisplayName, videoModelOptionDisplayLabel, videoQualitiesForModel, videoQualityOptionDisplayLabel, visibleVideoModels } from "../lib/media-generation-settings";
import { useSeedanceAccounts } from "../lib/seedance-accounts-client";
import { DEFAULT_IMAGE_STYLE, DEFAULT_VISUAL_STYLE, IMAGE_STYLE_OPTIONS, IMAGE_STYLE_PRESETS } from "../lib/visual-styles";
import { CONTENT_GENRES, contentGenresLabel, storySettingLabel, DEFAULT_CONTENT_GENRE, DEFAULT_STORY_SETTING, normalizeContentGenre, normalizeSecondaryGenres, normalizeStorySetting, STORY_SETTING_OPTIONS } from "../lib/content-genres";
import { AI_DRAMA_JSON_TEMPLATE, AI_DRAMA_SOURCE_SCRIPT_TEMPLATE } from "../lib/project-script-templates";
import { Icon } from "./ui-icon";

type FormState = {
  title: string;
  sourceUrl: string;
  sourceText: string;
  scriptMode: ScriptMode;
  scriptFormat: ScriptFormat;
  durationMode: DurationMode;
  presetId: StoryPresetId;
  durationMinutes: number;
  chunkSize: number;
  language: string;
  voiceProvider: "omnivoice";
  voiceId: string;
  voiceName: string;
  voiceLanguage: string;
  contentGenre: string;
  secondaryGenres: string[];
  storySetting: string;
  settingNotes: string;
  visualStyle: string;
  imageStyle: string;
  aspectRatio: string;
  mediaSource: MediaSource;
  mediaGeneration: MediaGenerationSettings;
};

type ScriptEntryMode = "ai" | "manual" | "json";
type ScriptJsonSummary = { schema: "scene-script.v1"; episodeCount: 1; sceneCount: number };
type PendingScriptImport = { slug: string; title: string };

const NEW_PROJECT_MEDIA_GENERATION_DEFAULTS: MediaGenerationSettings = {
  ...DEFAULT_MEDIA_GENERATION_SETTINGS,
  imageQuality: "1440p",
  imageDetailLevel: preferredImageDetailLevel(
    DEFAULT_MEDIA_GENERATION_SETTINGS.imageModel,
    DEFAULT_MEDIA_GENERATION_SETTINGS.imageDetailLevel,
  ),
};

/** New AI Drama projects start on Nov AI (Grok 1.5 SV9) instead of MaiVideo; falls back to the catalog default when Nov AI is not offered. */
function aiDramaNovAiDefaults(catalog: MediaModelCatalog | undefined, base: MediaGenerationSettings): Partial<MediaGenerationSettings> {
  const models = visibleVideoModels(catalog?.videoModels || [], "novai");
  const selected = models.find((item) => item.id === NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID) || models[0];
  if (catalog && !selected) return {};
  const videoModel = selected?.id || NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID;
  const videoQuality = preferredVideoQuality(videoModel, base.videoQuality, videoQualitiesForModel(selected, base.videoQuality), selected?.label);
  return {
    videoProvider: "novai",
    videoModel,
    videoQuality,
    videoDurationSec: normalizeVideoDuration(base.videoDurationSec, selected, videoQuality),
    ...(selected?.supportsMultiShot === false ? { videoMultiShot: false } : {}),
    ...(selected?.supportsAudio === true ? { videoAudio: true } : {}),
    ...(selected?.supportsAudio === false ? { videoAudio: false } : {}),
    ...(selected?.supportsOffPeak === false ? { videoOffPeak: false } : {}),
  };
}

const CONTENT_GENRE_EN_LABELS: Record<(typeof CONTENT_GENRES)[number]["value"], string> = {
  action: "Action",
  adventure: "Adventure / Exploration",
  "science-fiction": "Science Fiction",
  horror: "Horror",
  fantasy: "Fantasy",
  cultivation: "Xianxia / Cultivation",
  "mystery-thriller": "Mystery / Thriller",
  drama: "Drama",
  comedy: "Comedy",
  romance: "Romance",
  "animal-adventure": "Animal Adventure",
  documentary: "Documentary / Explainer / Vlog",
};

const STORY_SETTING_EN_LABELS: Record<(typeof STORY_SETTING_OPTIONS)[number]["value"], string> = {
  unspecified: "As established in the script",
  modern: "Contemporary",
  historical: "Historical / Period Setting",
  future: "Future",
  "fantasy-world": "Fantasy World",
};

const IMAGE_STYLE_EN_LABELS: Record<(typeof IMAGE_STYLE_PRESETS)[number]["value"], string> = {
  Photorealistic: "Photorealistic · Live Action / CGI",
  "2D anime": "2D Anime",
  "2D action anime": "2D Action Anime",
  "Hand-drawn fantasy animation": "Hand-drawn Fantasy Animation",
  "2D animation": "2D Animation",
  "2D storybook": "2D Storybook Illustration",
  "Stylized 3D": "Stylized 3D Animation",
  "Illustrated 3D animation": "Illustrated 3D Animation",
  "Family 3D animation": "Family 3D Animation",
  "Painterly illustration": "Painterly Illustration",
  "Graphic novel": "Graphic Novel Animation",
  "Paper-cut animation": "Layered Paper-cut Animation",
  "Pixel-art animation": "Retro Pixel-art Animation",
  "Risograph collage animation": "Risograph-print Collage Animation",
  "Retro cel anime": "Retro Cel Anime",
  "Stop-motion clay": "Stop-motion Clay Animation",
};

function inspectScriptJson(value: unknown): ScriptJsonSummary {
  const record = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  if (!record) throw new Error("JSON phải có object ở cấp cao nhất.");
  if (record.schema === "scene-script.v1") {
    const scenes = Array.isArray(record.scenes) ? record.scenes.length : 0;
    if (!scenes) throw new Error("scene-script.v1 cần có mảng scenes.");
    return { schema: "scene-script.v1", episodeCount: 1, sceneCount: scenes };
  }
  throw new Error("Mỗi lần chỉ nhập một tập theo schema scene-script.v1. Hãy chọn JSON của một tập.");
}

const emptyForm: FormState = {
  title: "",
  sourceUrl: "",
  sourceText: "",
  scriptMode: "ai",
  scriptFormat: "plain_text",
  durationMode: "manual",
  presetId: DEFAULT_PRESET_ID,
  durationMinutes: 60,
  chunkSize: DEFAULT_PROJECT_CHUNK_SIZE,
  language: "en-US",
  voiceProvider: "omnivoice",
  voiceId: "",
  voiceName: "",
  voiceLanguage: "en-US",
  contentGenre: DEFAULT_CONTENT_GENRE,
  secondaryGenres: [],
  storySetting: DEFAULT_STORY_SETTING,
  settingNotes: "",
  visualStyle: DEFAULT_VISUAL_STYLE,
  imageStyle: DEFAULT_IMAGE_STYLE,
  aspectRatio: "16:9",
  mediaSource: "stock-mixed",
  mediaGeneration: NEW_PROJECT_MEDIA_GENERATION_DEFAULTS,
};

export function NewProjectView({ projectSlug, fixedPresetId }: { projectSlug?: string; fixedPresetId?: StoryPresetId }) {
  const { getProject, createProject, updateProject, provider, refresh } = useProjects();
  const { accounts: seedanceAccounts, defaultAccountId: defaultSeedanceAccountId } = useSeedanceAccounts();
  const existing = projectSlug ? getProject(projectSlug) : undefined;
  const [form, setForm] = useState<FormState>(() => ({ ...emptyForm, presetId: fixedPresetId || emptyForm.presetId }));
  const [customChunkSize, setCustomChunkSize] = useState(false);
  const [voiceCatalog, setVoiceCatalog] = useState<OmniVoiceCatalog | null>(null);
  const [mediaCatalog, setMediaCatalog] = useState<MediaModelCatalog | null>(null);
  const [mediaCatalogError, setMediaCatalogError] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [characterSetupPrompt, setCharacterSetupPrompt] = useState<{ slug: string; title: string } | null>(null);
  const [scriptEntryMode, setScriptEntryMode] = useState<ScriptEntryMode>("ai");
  const [scriptJsonText, setScriptJsonText] = useState("");
  const [scriptJsonSourceName, setScriptJsonSourceName] = useState("");
  const [scriptJsonSummary, setScriptJsonSummary] = useState<ScriptJsonSummary | null>(null);
  const [pendingScriptImport, setPendingScriptImport] = useState<PendingScriptImport | null>(null);
  const [projectCreatedFromJson, setProjectCreatedFromJson] = useState(false);
  const [dramaBriefCopyStatus, setDramaBriefCopyStatus] = useState("");
  const [dramaIdea, setDramaIdea] = useState("");
  const scriptJsonInputRef = useRef<HTMLInputElement>(null);
  const mediaGenerationTouched = useRef(false);
  const mediaSourceTouched = useRef(false);
  const presetFromUrlApplied = useRef(false);
  const currentScriptEntryMode: ScriptEntryMode = projectSlug
    ? form.scriptMode
    : fixedPresetId === "ai-drama" ? "ai" : scriptEntryMode;

  useEffect(() => {
    if (projectSlug || !fixedPresetId) return;
    if (fixedPresetId === "ai-drama") setScriptEntryMode("ai");
    setForm((current) => ({
      ...current,
      presetId: fixedPresetId,
      ...(fixedPresetId === "ai-drama" ? { scriptMode: "ai" as const, durationMode: "manual" as const } : {}),
      mediaSource: fixedPresetId === "ai-drama" ? "maivideo-video" : "stock-mixed",
      ...(fixedPresetId === "ai-drama" ? { mediaGeneration: { ...current.mediaGeneration, videoDurationMode: "scene" as const, ...(mediaGenerationTouched.current ? {} : aiDramaNovAiDefaults(undefined, current.mediaGeneration)) } } : {}),
    }));
  }, [fixedPresetId, projectSlug]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/media-models", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || "Không lấy được danh sách model media.");
        return payload as MediaModelCatalog;
      })
      .then((catalog) => {
        if (cancelled) return;
        setMediaCatalog(catalog);
        setMediaCatalogError("");
        if (!projectSlug && !mediaGenerationTouched.current) {
          setForm((current) => {
            const mediaGeneration = { ...catalog.defaults, ...NEW_PROJECT_MEDIA_GENERATION_DEFAULTS };
            const selectedModel = catalog.imageModels.find((item) => item.id === mediaGeneration.imageModel);
            const detailLevels = imageDetailLevelsForModel(selectedModel);
            mediaGeneration.imageDetailLevel = preferredImageDetailLevel(
              mediaGeneration.imageModel,
              mediaGeneration.imageDetailLevel,
              detailLevels,
              selectedModel?.label,
            );
            return {
              ...current,
              mediaGeneration: current.presetId === "ai-drama"
                ? { ...mediaGeneration, videoDurationMode: "scene" as const, ...aiDramaNovAiDefaults(catalog, mediaGeneration) }
                : mediaGeneration,
            };
          });
        }
      })
      .catch((cause) => {
        if (!cancelled) setMediaCatalogError(cause instanceof Error ? cause.message : "Không lấy được danh sách model media.");
      });
    return () => { cancelled = true; };
  }, [projectSlug]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/omnivoice/voices", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || "Không lấy được danh sách giọng OmniVoice.");
        return payload as OmniVoiceCatalog;
      })
      .then((catalog) => {
        if (cancelled) return;
        setVoiceCatalog(catalog);
        setForm((current) => {
          const currentVoice = catalog.voices.find((voice) => voice.id === current.voiceId);
          const matchingVoice = currentVoice || catalog.voices.find((voice) => voice.language === current.language) || catalog.voices[0];
          if (!matchingVoice) return current;
          return {
            ...current,
            voiceId: matchingVoice.id,
            voiceName: matchingVoice.name,
            voiceLanguage: matchingVoice.language,
          };
        });
      })
      .catch((cause) => {
        if (!cancelled) setVoiceError(cause instanceof Error ? cause.message : "Không lấy được danh sách giọng OmniVoice.");
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (existing) {
      setCustomChunkSize(!PROJECT_CHUNK_SIZE_PRESETS.includes(existing.chunkSize as (typeof PROJECT_CHUNK_SIZE_PRESETS)[number]));
      const catalogVoice = existing.voiceId
        ? voiceCatalog?.voices.find((voice) => voice.id === existing.voiceId)
        : voiceCatalog?.voices.find((voice) => voice.language === (existing.voiceLanguage || existing.language));
      setForm({
        title: existing.title,
        sourceUrl: existing.sourceUrl,
        sourceText: existing.sourceText,
        scriptMode: existing.scriptMode || "ai",
        scriptFormat: existing.scriptFormat || "plain_text",
        durationMode: existing.durationMode || (existing.scriptMode === "manual" ? "auto" : "manual"),
        presetId: existing.presetId,
        durationMinutes: existing.durationMinutes,
        chunkSize: existing.chunkSize,
        language: existing.language,
        voiceProvider: existing.voiceProvider || "omnivoice",
        voiceId: existing.voiceId || catalogVoice?.id || "",
        voiceName: existing.voiceName || catalogVoice?.name || "",
        voiceLanguage: existing.voiceLanguage || catalogVoice?.language || existing.language,
        contentGenre: normalizeContentGenre(existing.contentGenre),
        secondaryGenres: normalizeSecondaryGenres(existing.secondaryGenres, existing.contentGenre),
        storySetting: normalizeStorySetting(existing.storySetting),
        settingNotes: existing.settingNotes || "",
        visualStyle: existing.visualStyle,
        imageStyle: existing.imageStyle || DEFAULT_IMAGE_STYLE,
        aspectRatio: existing.aspectRatio,
        mediaSource: existing.mediaSource || "stock-mixed",
        mediaGeneration: {
          ...resolveMediaGenerationSettings(existing.mediaGeneration, { remake: isRemakeProject(existing) }),
          ...(existing.presetId === "ai-drama" ? { videoDurationMode: "scene" as const } : {}),
        },
      });
    }
    if (!projectSlug && !fixedPresetId && !presetFromUrlApplied.current) {
      presetFromUrlApplied.current = true;
      const presetFromUrl = new URLSearchParams(window.location.search).get("preset") as StoryPresetId | null;
      if (presetFromUrl && STORY_PRESETS[presetFromUrl]) setForm((current) => ({
        ...current,
        presetId: presetFromUrl,
        ...(presetFromUrl === "ai-drama" ? { mediaSource: "maivideo-video" } : !mediaSourceTouched.current ? { mediaSource: "stock-mixed" } : {}),
      }));
    }
  }, [existing?.slug, existing?.updatedAt, voiceCatalog, fixedPresetId, projectSlug]);

  useEffect(() => {
    if (!existing || existing.mediaGeneration || !mediaCatalog || mediaGenerationTouched.current) return;
    setForm((current) => ({
      ...current,
      mediaGeneration: {
        ...mediaCatalog.defaults,
        ...(isRemakeProject(existing) ? { videoUseSceneImageReference: false } : {}),
      },
    }));
  }, [existing?.slug, existing?.remakeJobId, existing?.mediaGeneration, mediaCatalog]);

  function setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function selectPrimaryGenre(value: string) {
    setForm((current) => ({
      ...current,
      contentGenre: value,
      secondaryGenres: normalizeSecondaryGenres(current.secondaryGenres, value),
    }));
  }

  function toggleSecondaryGenre(value: string) {
    setForm((current) => {
      const selected = normalizeSecondaryGenres(current.secondaryGenres, current.contentGenre);
      const next = selected.includes(value as (typeof CONTENT_GENRES)[number]["value"])
        ? selected.filter((genre) => genre !== value)
        : [...selected, value as (typeof CONTENT_GENRES)[number]["value"]];
      return { ...current, secondaryGenres: normalizeSecondaryGenres(next, current.contentGenre) };
    });
  }

  function setMediaSettings(patch: Partial<MediaGenerationSettings>) {
    mediaGenerationTouched.current = true;
    setForm((current) => {
      const wasFlowFrames = current.mediaGeneration.videoProvider === "flow" && current.mediaGeneration.flowReferenceMode === "frames";
      const mediaGeneration = {
        ...current.mediaGeneration,
        ...patch,
        ...(current.presetId === "ai-drama" ? { videoDurationMode: "scene" as const } : {}),
        ...(isFlowStoryOnlyPreset(current.presetId) ? { flowReferenceMode: "ingredients" as const } : {}),
      };
      if (mediaGeneration.videoProvider === "flow" && mediaGeneration.flowReferenceMode === "frames") {
        mediaGeneration.videoUseSceneImageReference = true;
        mediaGeneration.videoUseCharacterReferences = false;
      } else if (wasFlowFrames) {
        if (patch.videoUseSceneImageReference === undefined) mediaGeneration.videoUseSceneImageReference = false;
        if (patch.videoUseCharacterReferences === undefined) mediaGeneration.videoUseCharacterReferences = true;
      }
      if (isPixverseVideoSettings(mediaGeneration)) {
        mediaGeneration.videoMultiShot = true;
        mediaGeneration.videoAudio = true;
      }
      return { ...current, mediaGeneration };
    });
  }

  function selectImageModel(imageModel: string, currentQuality: string) {
    const selected = mediaCatalog?.imageModels.find((item) => item.id === imageModel);
    const imageQuality = selected?.qualities.length && !selected.qualities.includes(currentQuality)
      ? selected.qualities[0]
      : currentQuality;
    const detailLevels = imageDetailLevelsForModel(selected);
    const imageDetailLevel = preferredImageDetailLevel(
      imageModel,
      form.mediaGeneration.imageDetailLevel,
      detailLevels,
      selected?.label,
    );
    setMediaSettings({ imageModel, imageQuality, imageDetailLevel });
  }

  function videoDurationLimit(model: VideoGenerationModelOption | undefined, quality: string) {
    return videoDurationBoundsForModel(model, quality).max;
  }

  function selectVideoModel(videoModelKey: string) {
    const separator = videoModelKey.indexOf("::");
    if (separator < 0) return;
    const videoProvider = videoModelKey.slice(0, separator) as MediaGenerationSettings["videoProvider"];
    const videoModel = videoModelKey.slice(separator + 2);
    const selected = mediaCatalog?.videoModels.find((item) => item.id === videoModel && (item.provider || "maivideo") === videoProvider);
    const currentQuality = form.mediaGeneration.videoQuality;
    const videoQuality = preferredVideoQuality(videoModel, currentQuality, videoQualitiesForModel(selected, currentQuality), selected?.label);
    const maxDuration = videoDurationLimit(selected, videoQuality);
    const requestedDuration = selected?.provider === "flow" && form.mediaGeneration.videoProvider !== "flow"
      ? DEFAULT_FLOW_VIDEO_DURATION_SEC
      : form.mediaGeneration.videoDurationSec;
    const videoDurationSec = selected?.supportedDurationsSec?.length
      ? normalizeVideoDuration(requestedDuration, selected, videoQuality)
      : Math.min(maxDuration, Math.max(selected?.minDurationSec || 1, form.mediaGeneration.videoDurationSec));
    setMediaSettings({
      videoProvider: selected?.provider || videoProvider,
      videoModel,
      videoQuality,
      videoDurationSec,
      ...(isPixverseVideoSettings({ videoProvider: selected?.provider || videoProvider, videoModel }) ? { videoMultiShot: true, videoAudio: true } : {}),
      ...(selected?.supportsMultiShot === false ? { videoMultiShot: false } : {}),
      ...(selected?.supportsAudio === true ? { videoAudio: true } : {}),
      ...(selected?.supportsAudio === false ? { videoAudio: false } : {}),
      ...(isVideoOffPeakRequired(videoModel, selected?.label) ? { videoOffPeak: true } : selected?.supportsOffPeak === false ? { videoOffPeak: false } : {}),
    });
  }

  function selectVideoProvider(videoProvider: MediaGenerationSettings["videoProvider"]) {
    const models = visibleVideoModels(mediaCatalog?.videoModels || [], videoProvider);
    const currentModel = models.find((item) => item.id === form.mediaGeneration.videoModel);
    const defaultModelId = videoProvider === "seedance" ? DEFAULT_SEEDANCE_VIDEO_MODEL_ID : videoProvider === "higgsfield" ? HIGGSFIELD_HAPPY_WAN_MODEL_ID : videoProvider === "muse" ? DEFAULT_MUSE_VIDEO_MODEL_ID : videoProvider === "flow" ? DEFAULT_FLOW_VIDEO_MODEL_ID : videoProvider === "maxh3" ? MAXH3_MINIMAX_H3_MAX_MODEL_ID : videoProvider === "novai" ? NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID : videoProvider === "seedvis" ? SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID : DEFAULT_MEDIA_GENERATION_SETTINGS.videoModel;
    const selected = currentModel || models.find((item) => item.id === defaultModelId) || models[0];
    const videoModel = selected?.id || defaultModelId;
    const videoQuality = preferredVideoQuality(videoModel, form.mediaGeneration.videoQuality, videoQualitiesForModel(selected, form.mediaGeneration.videoQuality), selected?.label);
    setMediaSettings({
      videoProvider,
      videoModel,
      videoQuality,
      videoDurationSec: normalizeVideoDuration(
        videoProvider === "flow" && form.mediaGeneration.videoProvider !== "flow" ? DEFAULT_FLOW_VIDEO_DURATION_SEC : form.mediaGeneration.videoDurationSec,
        selected,
        videoQuality,
      ),
      ...(isPixverseVideoSettings({ videoProvider, videoModel }) ? { videoMultiShot: true, videoAudio: true } : {}),
      ...(selected?.supportsMultiShot === false ? { videoMultiShot: false } : {}),
      ...(selected?.supportsAudio === true ? { videoAudio: true } : {}),
      ...(selected?.supportsAudio === false ? { videoAudio: false } : {}),
      ...(isVideoOffPeakRequired(videoModel, selected?.label) ? { videoOffPeak: true } : selected?.supportsOffPeak === false ? { videoOffPeak: false } : {}),
    });
  }

  function selectVideoQuality(videoQuality: string) {
    const selected = mediaCatalog?.videoModels.find((item) => item.id === form.mediaGeneration.videoModel && (item.provider || "maivideo") === form.mediaGeneration.videoProvider);
    const maxDuration = videoDurationLimit(selected, videoQuality);
    setMediaSettings({ videoQuality, videoDurationSec: Math.min(maxDuration, form.mediaGeneration.videoDurationSec) });
  }

  function selectScriptMode(scriptMode: ScriptMode) {
    setForm((current) => ({
      ...current,
      scriptMode,
      durationMode: scriptMode === "manual" ? "auto" : "manual",
    }));
  }

  function selectDurationMode(durationMode: DurationMode) {
    setForm((current) => ({ ...current, durationMode }));
  }

  function selectVideoLanguage(language: string) {
    setForm((current) => ({ ...current, language }));
  }

  function selectVoice(voiceId: string) {
    const voice = voiceCatalog?.voices.find((item) => item.id === voiceId);
    if (!voice) return;
    setForm((current) => ({
      ...current,
      voiceId: voice.id,
      voiceName: voice.name,
      voiceLanguage: voice.language,
    }));
  }

  function selectScriptEntryMode(mode: ScriptEntryMode) {
    if (fixedPresetId === "ai-drama" && mode !== "ai") return;
    setError("");
    setScriptEntryMode(mode);
    if (mode === "ai" || mode === "manual") selectScriptMode(mode);
  }

  async function selectScriptJsonFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setScriptJsonText("");
    setScriptJsonSourceName(file.name);
    setScriptJsonSummary(null);
    setError("");
    try {
      const text = await file.text();
      setScriptJsonText(text);
      const summary = inspectScriptJson(JSON.parse(text));
      setScriptJsonSummary(summary);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không đọc được file JSON.");
    }
  }

  function validateScriptJsonInput() {
    setError("");
    setScriptJsonSummary(null);
    if (!scriptJsonText.trim()) {
      setError("Dán nội dung JSON hoặc chọn file JSON trước khi tiếp tục.");
      return false;
    }
    try {
      const summary = inspectScriptJson(JSON.parse(scriptJsonText));
      setScriptJsonSummary(summary);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không đọc được nội dung JSON.");
      return false;
    }
  }

  function loadDramaJsonTemplate() {
    if (scriptJsonText.trim() && !window.confirm("Thay toàn bộ JSON hiện tại bằng mẫu Phim AI?")) return;
    setScriptJsonText(AI_DRAMA_JSON_TEMPLATE);
    setScriptJsonSourceName("");
    setScriptJsonSummary(inspectScriptJson(JSON.parse(AI_DRAMA_JSON_TEMPLATE)));
    setError("");
  }

  async function importJsonIntoProject(project: Pick<PendingScriptImport, "slug">, text: string) {
    const bundle = JSON.parse(text) as unknown;
    inspectScriptJson(bundle);
    const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/import-scripts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle, replace: false, preserveProjectSettings: true }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw new Error(payload.message || "Không thể nhập kịch bản JSON.");
  }

  function buildDramaBrief() {
    const hasValidChunkSize = Number.isInteger(form.chunkSize)
      && form.chunkSize >= MIN_PROJECT_CHUNK_SIZE
      && form.chunkSize <= MAX_PROJECT_CHUNK_SIZE;
    return [
      "Bạn là biên kịch Phim AI. Hãy viết kịch bản nguồn hoàn chỉnh theo mẫu cuối hướng dẫn. Nếu chưa có ý tưởng, hãy đề xuất một ý tưởng mới phù hợp thể loại và bối cảnh đã chọn. Trả về đầy đủ các mục trong mẫu để dán vào StoryAI.",
      `Tên dự án: ${form.title.trim() || "[Chưa đặt tên — hãy đề xuất tên phù hợp]"}`,
      `Tổng thời lượng mục tiêu: ${form.durationMinutes} phút`,
      `Ngôn ngữ lời thoại: ${voiceLanguageLabel(form.language)} (${form.language})`,
      hasValidChunkSize
        ? `Phân tập: ${totalChunks} tập, tối đa ${form.chunkSize} cảnh/tập, tổng ${totalScenes} cảnh theo mốc lập kế hoạch 15 giây/cảnh. Tập cuối nhận số cảnh còn lại. Viết một chương cho mỗi tập.`
        : "Phân tập: Hãy đề xuất số tập và số cảnh hợp lý theo thời lượng mục tiêu; không vượt giới hạn cấu hình khi có giá trị hợp lệ.",
      "Khi triển khai cảnh, chọn số giây nguyên từ 5 đến 15 theo diễn biến. Viết lời thoại trọn ý theo nhân vật, cảm xúc và nhịp diễn; không áp tốc độ hoặc số từ mỗi giây. Căn cue theo phần trình diễn thực tế và giữ trong timeline cảnh.",
      `Thể loại: ${contentGenresLabel(form.contentGenre, form.secondaryGenres)}`,
      `Bối cảnh: ${storySettingLabel(form.storySetting)}${form.settingNotes.trim() ? ` · ${form.settingNotes.trim()}` : ""}`,
      `Phong cách hình ảnh: ${form.imageStyle.trim() || "[Chưa nhập — đề xuất phong cách phù hợp]"} · ${form.visualStyle}`,
      `Tỷ lệ khung hình: ${form.aspectRatio}`,
      `Ý tưởng / đề bài:\n${dramaIdea.trim() || "[Chưa nhập. Hãy tự đề xuất một ý tưởng phù hợp với cấu hình dự án rồi phát triển theo mẫu.]"}`,
      "MẪU KỊCH BẢN NGUỒN",
      AI_DRAMA_SOURCE_SCRIPT_TEMPLATE,
    ].join("\n\n");
  }

  async function copyDramaBrief() {
    setError("");
    setDramaBriefCopyStatus("");
    try {
      await navigator.clipboard.writeText(buildDramaBrief());
      setDramaBriefCopyStatus("Đã sao chép hướng dẫn. Dán vào chat với AI, rồi dán kết quả vào ô kịch bản nguồn bên dưới.");
    } catch {
      setError("Không thể sao chép hướng dẫn. Hãy kiểm tra quyền clipboard của trình duyệt.");
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selectedPresetId = fixedPresetId || form.presetId;
    if (!Number.isInteger(form.chunkSize) || form.chunkSize < MIN_PROJECT_CHUNK_SIZE || form.chunkSize > MAX_PROJECT_CHUNK_SIZE) {
      setError(`Số cảnh mỗi chunk phải là số nguyên từ ${MIN_PROJECT_CHUNK_SIZE} đến ${MAX_PROJECT_CHUNK_SIZE}.`);
      return;
    }
    if (!pendingScriptImport && !form.title.trim()) { setError("Vui lòng nhập tên dự án."); return; }
    if (form.storySetting === "historical" && !form.settingNotes.trim()) {
      setError("Hãy ghi rõ thời đại hoặc địa điểm lịch sử để AI giữ đúng bối cảnh.");
      return;
    }
    const creatingAiDrama = !projectSlug && currentScriptEntryMode === "ai" && selectedPresetId === "ai-drama";
    if (creatingAiDrama && !form.sourceText.trim() && !form.sourceUrl.trim()) {
      setError("Hãy tạo kịch bản nguồn Phim AI hoặc nhập nội dung nguồn trước khi tạo project.");
      return;
    }
    const importsJson = Boolean(pendingScriptImport || (!projectSlug && currentScriptEntryMode === "json"));
    if (importsJson && !validateScriptJsonInput()) return;
    setError("");
    setSaving(true);
    try {
      if (pendingScriptImport) {
        await importJsonIntoProject(pendingScriptImport, scriptJsonText);
        await refresh();
        setProjectCreatedFromJson(true);
        setPendingScriptImport(null);
        setSaving(false);
        if (selectedPresetId === "ai-drama") window.location.href = `/projects/${encodeURIComponent(pendingScriptImport.slug)}`;
        else setCharacterSetupPrompt(pendingScriptImport);
        return;
      }
      const selectedVideo = mediaCatalog?.videoModels.find((item) => item.id === form.mediaGeneration.videoModel && (item.provider || "maivideo") === form.mediaGeneration.videoProvider);
      const mediaGeneration = {
        ...form.mediaGeneration,
        flowReferenceMode: isFlowStoryOnlyPreset(selectedPresetId) ? "ingredients" as const : form.mediaGeneration.flowReferenceMode,
        ...(selectedVideo?.supportsMultiShot === false ? { videoMultiShot: false } : {}),
        ...(isVideoOffPeakRequired(selectedVideo?.id, selectedVideo?.label) ? { videoOffPeak: true } : selectedVideo?.supportsOffPeak === false ? { videoOffPeak: false } : {}),
        videoDurationSec: normalizeVideoDuration(form.mediaGeneration.videoDurationSec, selectedVideo, form.mediaGeneration.videoQuality),
      };
      const payload = {
        ...form,
        scriptMode: currentScriptEntryMode === "manual" ? "manual" as const : "ai" as const,
        mediaGeneration: { ...mediaGeneration, ...(selectedPresetId === "ai-drama" ? { videoDurationMode: "scene" as const } : {}) },
        ...(currentScriptEntryMode === "json" && !projectSlug ? { deferSourceIngest: true } : {}),
      };
      if (projectSlug && existing) {
        if (existing.presetId === "ai-drama" && selectedPresetId === "ai-drama") {
          const { mediaSource: _mediaSource, ...updatePayload } = payload;
          await updateProject(projectSlug, updatePayload);
        } else {
          await updateProject(projectSlug, { ...payload, mediaSource: selectedPresetId === "ai-drama" ? "maivideo-video" : form.mediaSource });
        }
        window.location.href = `/projects/${projectSlug}`;
      } else {
        const project = await createProject({ ...payload, presetId: selectedPresetId, mediaSource: selectedPresetId === "ai-drama" ? "maivideo-video" : form.mediaSource }, selectedPresetId);
        if (currentScriptEntryMode === "json") {
          try {
            await importJsonIntoProject(project, scriptJsonText);
            await refresh();
            setProjectCreatedFromJson(true);
          } catch (cause) {
            setPendingScriptImport({ slug: project.slug, title: project.title });
            const detail = cause instanceof Error ? cause.message : "Không thể nhập kịch bản JSON.";
            setError(`Project đã được tạo nhưng chưa nhập được JSON: ${detail} Chọn lại file nếu cần rồi thử nhập lại.`);
            setSaving(false);
            return;
          }
        }
        setSaving(false);
        if (project.presetId === "ai-drama") window.location.href = `/projects/${encodeURIComponent(project.slug)}`;
        else setCharacterSetupPrompt({ slug: project.slug, title: project.title });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể lưu project.");
      setSaving(false);
    }
  }

  const manualMetrics = currentScriptEntryMode !== "json" && form.scriptMode === "manual" && form.sourceText.trim()
    ? getManualScriptMetrics({
      text: form.sourceText,
      format: form.scriptFormat,
      durationMode: form.durationMode,
      targetDurationSeconds: form.durationMinutes * 60,
    })
    : undefined;
  const effectiveDurationSeconds = manualMetrics?.durationSeconds || form.durationMinutes * 60;
  const usesAutoDuration = currentScriptEntryMode !== "json" && form.scriptMode === "manual" && form.durationMode === "auto";
  const totalScenes = manualMetrics?.sceneCount || Math.max(1, Math.ceil(effectiveDurationSeconds / MAX_SCENE_DURATION_SEC));
  const totalChunks = Math.ceil(totalScenes / Math.max(MIN_PROJECT_CHUNK_SIZE, form.chunkSize));
  const hasCustomImageStyle = !IMAGE_STYLE_OPTIONS.includes(form.imageStyle as (typeof IMAGE_STYLE_OPTIONS)[number]);
  const isNewAiDrama = !projectSlug && currentScriptEntryMode === "ai" && form.presetId === "ai-drama";
  const secondaryGenreControl = (
    <div className={isNewAiDrama ? "form-field project-secondary-genres" : "form-field full project-secondary-genres"}>
      <span>{isNewAiDrama ? "Thể loại phụ · tối đa 2" : "Supporting Genres · up to 2"}</span>
      <div className="project-genre-tags" role="group" aria-label={isNewAiDrama ? "Thể loại phụ" : "Supporting genres"}>
        {CONTENT_GENRES.filter((genre) => genre.value !== form.contentGenre).map((genre) => {
          const active = form.secondaryGenres.includes(genre.value);
          const atLimit = form.secondaryGenres.length >= 2 && !active;
          return <button type="button" key={genre.value} className={`project-genre-tag ${active ? "active" : ""}`} aria-pressed={active} disabled={atLimit} onClick={() => toggleSecondaryGenre(genre.value)}>{isNewAiDrama ? genre.label : CONTENT_GENRE_EN_LABELS[genre.value]}</button>;
        })}
      </div>
    </div>
  );
  const providerConfig = provider || { primaryModel: "—", fallbackModels: [], reasoningEffort: "—", serviceTier: "—", keyConfigured: false };
  const languageOptions = [...new Set([
    ...FALLBACK_VIDEO_LANGUAGES,
    ...(voiceCatalog?.languages || []).map((language) => language.code),
  ])].map((code) => ({ code, label: voiceLanguageLabel(code) }));
  const visibleVoiceChoices = voiceCatalog?.voices || [];
  const imageModelCatalog = availableImageModels(mediaCatalog?.imageModels || []);
  const imageModelOptions = imageModelCatalog.some((item) => item.id === form.mediaGeneration.imageModel)
    ? imageModelCatalog
    : [{ id: form.mediaGeneration.imageModel, label: `${form.mediaGeneration.imageModel} · cấu hình đã lưu`, qualities: [form.mediaGeneration.imageQuality] }, ...imageModelCatalog];
  const selectedImageModel = imageModelOptions.find((item) => item.id === form.mediaGeneration.imageModel);
  const museImageSelected = isMuseImageModel(form.mediaGeneration.imageModel);
  const flowImageSelected = isFlowImageModel(form.mediaGeneration.imageModel);
  const supportedImageQualities = selectedImageModel?.qualities.length ? selectedImageModel.qualities : [form.mediaGeneration.imageQuality || "1440p"];
  const imageQualities = supportedImageQualities.includes(form.mediaGeneration.imageQuality) ? supportedImageQualities : [form.mediaGeneration.imageQuality, ...supportedImageQualities];
  const supportedImageDetailLevels = imageDetailLevelsForModel(selectedImageModel);
  const availableVideoModels = visibleVideoModels(mediaCatalog?.videoModels || []);
  const seedanceHiddenSelected = isTemporarilyHiddenSeedanceProvider(form.mediaGeneration.videoProvider);
  const currentVideoModelInCatalog = availableVideoModels.some((item) => item.id === form.mediaGeneration.videoModel && (item.provider || "maivideo") === form.mediaGeneration.videoProvider);
  const maxH3HiddenSelected = form.mediaGeneration.videoProvider === "maxh3" || form.mediaGeneration.videoProvider === "seedvis";
  const hiddenVideoProviderLabel = form.mediaGeneration.videoProvider === "seedvis" ? "Seedvis" : "MaxH3";
  const videoModelOptions = currentVideoModelInCatalog
    ? availableVideoModels
    : seedanceHiddenSelected || maxH3HiddenSelected ? availableVideoModels
      : [{ id: form.mediaGeneration.videoModel, label: isTemporarilyHiddenMaiVideoSeedance25({ id: form.mediaGeneration.videoModel, provider: form.mediaGeneration.videoProvider }) ? "Model tạm ẩn" : `${videoModelDisplayName(form.mediaGeneration.videoModel, form.mediaGeneration.videoProvider)} · cấu hình đã lưu`, provider: form.mediaGeneration.videoProvider, qualities: [form.mediaGeneration.videoQuality], minDurationSec: 1, maxDurationSec: 15 }, ...availableVideoModels];
  const videoModelOptionGroups = [
    { label: "MaiVideo", models: videoModelOptions.filter((item) => (item.provider || "maivideo") === "maivideo" || item.provider === "higgsfield") },
    { label: "MaxH3", models: videoModelOptions.filter((item) => item.provider === "maxh3") },
    { label: "Nov AI", models: videoModelOptions.filter((item) => item.provider === "novai") },
    { label: "Seedvis", models: videoModelOptions.filter((item) => item.provider === "seedvis") },
    { label: "Muse.ai", models: videoModelOptions.filter((item) => item.provider === "muse") },
    { label: "Flow", models: videoModelOptions.filter((item) => item.provider === "flow") },
  ].filter((group) => group.models.length > 0);
  const selectedVideoModel = videoModelOptions.find((item) => item.id === form.mediaGeneration.videoModel && (item.provider || "maivideo") === form.mediaGeneration.videoProvider);
  const selectedVideoModelAvailability = videoModelAvailabilityForQuality(selectedVideoModel, form.mediaGeneration.videoQuality);
  const selectedVideoModelAvailabilityWarning = videoModelAvailabilityWarning(selectedVideoModel, form.mediaGeneration.videoQuality);
  const supportedVideoQualities = videoQualitiesForModel(selectedVideoModel, form.mediaGeneration.videoQuality || "720p");
  const videoQualities = supportedVideoQualities.includes(form.mediaGeneration.videoQuality) ? supportedVideoQualities : [form.mediaGeneration.videoQuality, ...supportedVideoQualities];
  const videoMinDuration = selectedVideoModel?.minDurationSec || 1;
  const videoMaxDuration = videoDurationLimit(selectedVideoModel, form.mediaGeneration.videoQuality);
  const videoDurationChoices = videoDurationOptions(selectedVideoModel, form.mediaGeneration.videoQuality);
  const seedanceSelected = form.mediaGeneration.videoProvider === "seedance";
  const higgsfieldSelected = form.mediaGeneration.videoProvider === "higgsfield";
  const museSelected = form.mediaGeneration.videoProvider === "muse";
  const flowSelected = form.mediaGeneration.videoProvider === "flow";
  const novAiSelected = form.mediaGeneration.videoProvider === "novai";
  const seedvisSelected = form.mediaGeneration.videoProvider === "seedvis";
  const providerAccountSelected = seedanceSelected && !seedanceHiddenSelected || museSelected || flowSelected;
  const mediaAccountSelected = seedanceSelected && !seedanceHiddenSelected;
  const pixverseVideoSelected = isPixverseVideoSettings(form.mediaGeneration);
  const videoOffPeakRequired = form.mediaGeneration.videoProvider === "maivideo" && isVideoOffPeakRequired(selectedVideoModel?.id, selectedVideoModel?.label);

  function continueToProject(setupCharacters: boolean) {
    if (!characterSetupPrompt) return;
    const destination = setupCharacters
      ? `/projects/${encodeURIComponent(characterSetupPrompt.slug)}?setupCharacters=1`
      : `/projects/${encodeURIComponent(characterSetupPrompt.slug)}`;
    window.location.href = destination;
  }

  const contentOutputSection = (
    <section className={`form-section panel-card content-output-section${isNewAiDrama ? " ai-drama-output-section" : ""}`}>
      {!isNewAiDrama && <>
        <div className="section-kicker">03 / CONTENT & OUTPUT</div>
        <h2>Nội dung & đầu ra</h2>
      </>}
      <div className="form-grid content-output-grid">
        {currentScriptEntryMode === "json" ? <div className="form-field full">
          <span>Thời lượng từ JSON</span>
        </div> : <>
          {!isNewAiDrama && <label htmlFor="project-duration-mode" className="form-field">
            <span>Cách xác định thời lượng</span>
            <select id="project-duration-mode" value={form.scriptMode === "manual" ? form.durationMode : "manual"} onChange={(event) => selectDurationMode(event.target.value as DurationMode)}>
              <option value="manual">Tự nhập thời lượng mục tiêu</option>
              {form.scriptMode === "manual" && <option value="auto">Tự tính từ kịch bản</option>}
            </select>
          </label>}
          <label htmlFor="project-duration" className="form-field">
            <span>{usesAutoDuration ? "Thời lượng tự tính" : "Thời lượng mục tiêu (phút)"}</span>
            <input id="project-duration" type="number" min={1} step={0.1} value={usesAutoDuration ? Number((effectiveDurationSeconds / 60).toFixed(2)) : form.durationMinutes} disabled={usesAutoDuration} onChange={(event) => setField("durationMinutes", Number(event.target.value))} />
            {manualMetrics && <small className="field-help">{manualMetrics.wordCount.toLocaleString("vi-VN")} từ · {manualMetrics.sceneCount} cảnh · {formatDurationLabel(effectiveDurationSeconds)}{manualMetrics.issues.length ? ` · ${manualMetrics.issues.length} cảnh cần tách/kiểm tra` : ""}</small>}
          </label>
        </>}
        <label htmlFor="project-video-language" className="form-field">
          <span>Ngôn ngữ video</span>
          <select id="project-video-language" value={form.language} onChange={(event) => selectVideoLanguage(event.target.value)}>
            {languageOptions.map((language) => <option key={language.code} value={language.code}>{language.label}</option>)}
          </select>
        </label>
        <label htmlFor="project-voice" className="form-field">
          <span>Giọng đọc OmniVoice</span>
          <select id="project-voice" value={form.voiceId} onChange={(event) => selectVoice(event.target.value)} disabled={!visibleVoiceChoices.length}>
            <option value="">OmniVoice mặc định</option>
            {visibleVoiceChoices.map((voice: OmniVoiceOption) => <option key={voice.id} value={voice.id}>{voice.name} · {voiceLanguageLabel(voice.language)}{voice.gender ? ` · ${voice.gender}` : ""}</option>)}
          </select>
          {voiceError && <small className="field-help" role="alert">Không tải được voice MaiVideo. Kiểm tra API key trong Cài đặt.</small>}
        </label>
        <label htmlFor="project-aspect" className="form-field">
          <span>Khung hình</span>
          <select id="project-aspect" value={form.aspectRatio} onChange={(event) => setField("aspectRatio", event.target.value)}>
            <option value="16:9">16:9 · YouTube</option>
            <option value="9:16">9:16 · Shorts</option>
            <option value="1:1">1:1 · Social</option>
          </select>
        </label>
        {isNewAiDrama ? <div className="form-field full ai-drama-genre-settings">
          <label htmlFor="project-content-genre" className="form-field">
            <span>Thể loại chính</span>
            <select id="project-content-genre" value={form.contentGenre} onChange={(event) => selectPrimaryGenre(event.target.value)}>
              {CONTENT_GENRES.map((genre) => <option key={genre.value} value={genre.value}>{genre.label}</option>)}
            </select>
          </label>
          {secondaryGenreControl}
        </div> : <>
          <label htmlFor="project-content-genre" className="form-field">
            <span>Primary Genre</span>
            <select id="project-content-genre" value={form.contentGenre} onChange={(event) => selectPrimaryGenre(event.target.value)}>
              {CONTENT_GENRES.map((genre) => <option key={genre.value} value={genre.value}>{CONTENT_GENRE_EN_LABELS[genre.value]}</option>)}
            </select>
          </label>
          {secondaryGenreControl}
        </>}
        <label htmlFor="project-story-setting" className="form-field">
          <span>{isNewAiDrama ? "Bối cảnh truyện" : "Story Setting"}</span>
          <select id="project-story-setting" value={form.storySetting} onChange={(event) => setField("storySetting", event.target.value)}>
            {STORY_SETTING_OPTIONS.map((setting) => <option key={setting.value} value={setting.value}>{isNewAiDrama ? setting.value === "unspecified" ? "Theo kịch bản" : setting.label : STORY_SETTING_EN_LABELS[setting.value]}</option>)}
          </select>
        </label>
        <label htmlFor="project-setting-notes" className="form-field">
          <span>{isNewAiDrama ? form.storySetting === "historical" ? "Thời kỳ / địa điểm" : "Chi tiết bối cảnh" : form.storySetting === "historical" ? "Historical Period / Location" : "Setting Details"}</span>
          <input id="project-setting-notes" value={form.settingNotes} onChange={(event) => setField("settingNotes", event.target.value)} maxLength={2000} required={form.storySetting === "historical"} placeholder={isNewAiDrama ? form.storySetting === "historical" ? "Ví dụ: Việt Nam thời Lê sơ" : "Ví dụ: Tokyo năm 2140" : form.storySetting === "historical" ? "e.g. Vietnam during the Early Le dynasty" : "e.g. Present-day Tokyo, the year 2140, a fantasy kingdom"} />
        </label>
        <label htmlFor="project-image-style" className="form-field">
          <span>{isNewAiDrama ? "Phong cách hình ảnh" : "Image Style"}</span>
          <select id="project-image-style" value={hasCustomImageStyle ? "custom" : form.imageStyle} onChange={(event) => setField("imageStyle", event.target.value === "custom" ? "" : event.target.value)}>
            {IMAGE_STYLE_PRESETS.map(({ value, label }) => <option key={value} value={value}>{isNewAiDrama ? label.split(" · ")[0] : IMAGE_STYLE_EN_LABELS[value]}</option>)}
            <option value="custom">{isNewAiDrama ? "Phong cách riêng…" : "Custom Image Style…"}</option>
          </select>
        </label>
        {hasCustomImageStyle && <label htmlFor="project-image-style-custom" className="form-field">
          <span>{isNewAiDrama ? "Phong cách riêng" : "Custom Image Style"}</span>
          <input id="project-image-style-custom" value={form.imageStyle} onChange={(event) => setField("imageStyle", event.target.value)} maxLength={160} required placeholder={isNewAiDrama ? "Ví dụ: anime 2D, đổ bóng cel, nét gọn" : "e.g. 2D anime, cel shading, clean line art"} />
        </label>}
        {!isNewAiDrama && <label htmlFor="project-media-source" className="form-field">
          <span>Media mặc định</span>
          <select id="project-media-source" value={form.presetId === "ai-drama" ? "maivideo-video" : form.mediaSource} disabled={form.presetId === "ai-drama"} onChange={(event) => {
            mediaSourceTouched.current = true;
            setField("mediaSource", event.target.value as MediaSource);
          }}>
            <option value="stock-mixed">Stock mix · MaiVideo fallback</option>
            <option value="stock-image">Chỉ stock ảnh</option>
            <option value="stock-video">Chỉ stock video</option>
            <option value="maivideo-image">MaiVideo AI ảnh</option>
            <option value="maivideo-video">AI video · hệ thống đã chọn</option>
          </select>
        </label>}
        <label htmlFor="project-chunk-size" className="form-field">
          <span>Số cảnh mỗi chunk / tập</span>
          <select id="project-chunk-size" value={customChunkSize ? "custom" : String(form.chunkSize)} onChange={(event) => {
            if (event.target.value === "custom") {
              setCustomChunkSize(true);
              return;
            }
            setCustomChunkSize(false);
            setField("chunkSize", Number(event.target.value));
          }}>
            {PROJECT_CHUNK_SIZE_PRESETS.map((size) => <option key={size} value={size}>{size} cảnh / tập · ≈ {projectChunkSizeMinutes(size)} phút</option>)}
            <option value="custom">Tùy chỉnh số cảnh…</option>
          </select>
          {customChunkSize && <input
            aria-label="Số cảnh tùy chỉnh mỗi chunk"
            type="number"
            min={MIN_PROJECT_CHUNK_SIZE}
            max={MAX_PROJECT_CHUNK_SIZE}
            step={1}
            required
            value={form.chunkSize > 0 ? form.chunkSize : ""}
            onChange={(event) => setField("chunkSize", event.target.value === "" ? 0 : Number(event.target.value))}
            placeholder={`Nhập ${MIN_PROJECT_CHUNK_SIZE}–${MAX_PROJECT_CHUNK_SIZE} cảnh`}
          />}
          <small className="field-help">Mỗi chunk/tập gồm số cảnh đã chọn; có thể nhập từ {MIN_PROJECT_CHUNK_SIZE} đến {MAX_PROJECT_CHUNK_SIZE} cảnh. Ước tính: {form.chunkSize > 0 ? projectChunkSizeMinutes(form.chunkSize) : "0"} phút/tập (15 giây/cảnh).</small>
        </label>
      </div>
      {form.presetId === "ai-drama" && <div className="fixed-rule ai-drama-dialogue-guidance">
        <Icon name="check" size={15} />
        <span><strong>Nhịp thoại:</strong> Viết trọn ý theo cá tính, cảm xúc và nhịp diễn; không áp tốc độ hay số từ mỗi giây. Cue thoại cần khớp cảnh 5–15 giây.</span>
      </div>}
      {!isNewAiDrama && <div className="fixed-rule">
        <Icon name="check" size={15} />
        <span><strong>Giới hạn cảnh:</strong> {MAX_SCENE_DURATION_SEC} giây{form.presetId === "ai-drama" ? "" : " · 3 từ/giây"}{currentScriptEntryMode === "json" ? " · JSON cần timecode hợp lệ" : ""}</span>
      </div>}
    </section>
  );

  return (
    <div className={`new-project-view${isNewAiDrama ? " ai-drama-view" : ""}`}>
      <section className={`page-heading${isNewAiDrama ? " ai-drama-sticky-heading" : ""}`}>
        <div>
          {!isNewAiDrama && <div className="eyebrow"><span className="eyebrow-dot" />PROJECT SETUP</div>}
          <h1>{projectSlug ? "Tùy chỉnh dự án" : fixedPresetId ? `Tạo dự án ${STORY_PRESETS[fixedPresetId].label}` : "Tạo dự án mới"}</h1>
          {!isNewAiDrama && <p className="heading-subtitle">{fixedPresetId ? `Luồng tạo riêng cho ${STORY_PRESETS[fixedPresetId].label}; loại dự án được cố định từ lúc tạo.` : "Chọn cấu hình trước khi bước vào màn hình sử dụng."}</p>}
        </div>
        <div className="page-heading-actions">
          {isNewAiDrama && <>
            <a className="secondary-button" href="/gpt-config/maivideo-drama-writer.zip" download>
              <Icon name="download" size={16} />Tải Plugin
            </a>
            <a className="secondary-button" href="/gpt-config/maivideo-drama-writer-skill.zip" download>
              <Icon name="download" size={16} />Tải skill viết kịch bản
            </a>
            <button className="primary-button" form="project-setup-form" type="submit" disabled={saving}>
              <Icon name="save" size={16} />{saving ? "Đang tạo project…" : "Tạo project"}
            </button>
          </>}
          <Link className="secondary-button" href={projectSlug ? `/projects/${projectSlug}` : "/projects"}>Hủy</Link>
        </div>
      </section>

      <form id="project-setup-form" className={`project-form${isNewAiDrama ? " ai-drama-form" : ""}`} onSubmit={submit}>
        <div className="form-main">
          {isNewAiDrama && error && <div className="form-error" role="alert">{error}</div>}
          {isNewAiDrama && contentOutputSection}
          <section className="form-section panel-card">
            <div className="form-section-heading">
              <div>
                <div className="section-kicker">{isNewAiDrama ? "02 / KỊCH BẢN NGUỒN" : "01 / SOURCE"}</div>
                <h2>Nguồn và thông tin dự án</h2>
                {!isNewAiDrama && <p>{currentScriptEntryMode === "json" ? "Chọn file JSON làm nguồn kịch bản cho project." : "Nhập link YouTube hoặc transcript/brief có quyền sử dụng."}</p>}
              </div>
              <span className="form-step">Bắt buộc</span>
            </div>
            <div className="form-grid">
              <label htmlFor="project-title" className="form-field full">
                <span>Tên dự án</span>
                <input id="project-title" value={form.title} onChange={(event) => setField("title", event.target.value)} placeholder="Ví dụ: Chuyện người đưa thư" />
              </label>
              {!projectSlug && !fixedPresetId ? <div className="form-field full project-genre-picker">
                <span>Loại dự án</span>
                <Link className="secondary-button compact" href="/projects/new">Chọn luồng tạo riêng</Link>
              </div> : <div className="form-field full project-genre-picker">
                <span>Loại dự án cố định</span>
                <div className={`form-preset-card ${STORY_PRESETS[fixedPresetId || existing?.presetId || form.presetId].accent} active`} aria-label={`Loại dự án ${STORY_PRESETS[fixedPresetId || existing?.presetId || form.presetId].label}`}>
                  <span className={`preset-glyph ${STORY_PRESETS[fixedPresetId || existing?.presetId || form.presetId].accent}`}><Icon name={(fixedPresetId || existing?.presetId || form.presetId) === "audio-story" ? "play" : (fixedPresetId || existing?.presetId || form.presetId) === "ai-drama" ? "scene" : "spark"} size={17} /></span>
                  <span><strong>{STORY_PRESETS[fixedPresetId || existing?.presetId || form.presetId].label}</strong><small>{STORY_PRESETS[fixedPresetId || existing?.presetId || form.presetId].description}</small></span>
                  <span className="form-preset-selected"><Icon name="check" size={13} /></span>
                </div>
                <small className="field-help">Loại dự án được khóa sau khi tạo để tránh thay đổi nhầm cấu trúc kịch bản và media.</small>
              </div>}
              <label htmlFor="project-source-url" className="form-field full">
                <span>Link nguồn YouTube</span>
                <div className="field-with-icon">
                  <Icon name="link" size={16} />
                  <input id="project-source-url" value={form.sourceUrl} onChange={(event) => setField("sourceUrl", event.target.value)} placeholder="https://youtube.com/watch?v=..." />
                </div>
                {currentScriptEntryMode === "json" && <small className="field-help">Link YouTube được lưu làm tham chiếu; kịch bản sẽ lấy từ file JSON.</small>}
              </label>
              {!isNewAiDrama && fixedPresetId !== "ai-drama" && <label htmlFor="project-script-mode" className="form-field full">
                <span>Cách nhập kịch bản</span>
                <select id="project-script-mode" value={currentScriptEntryMode} onChange={(event) => selectScriptEntryMode(event.target.value as ScriptEntryMode)} disabled={Boolean(pendingScriptImport)}>
                  <option value="ai">{form.presetId === "ai-drama" ? "AI viết kịch bản nguồn từ ý tưởng" : "AI tạo kịch bản từ nguồn"}</option>
                  <option value="manual">Tôi tự nhập kịch bản</option>
                  {!projectSlug && <option value="json">Nhập JSON từ GPT</option>}
                </select>
                {currentScriptEntryMode === "json"
                  ? <small className="field-help">Dán JSON hoặc nạp file; nội dung này là nguồn kịch bản chính của project.</small>
                  : <small className="field-help">Chế độ thủ công giữ nguyên nội dung đã nhập. Sau khi lưu project, Short Drama Studio có thể phân tích và đưa gợi ý riêng; không tự ghi đè bản gốc.</small>}
              </label>}
              {currentScriptEntryMode === "json" ? <div className="form-field full">
                <span>JSON kịch bản</span>
                {(fixedPresetId || form.presetId) === "ai-drama" && <div className="script-template-actions">
                  <button className="secondary-button compact" type="button" onClick={loadDramaJsonTemplate} disabled={saving}><Icon name="file" size={14} />Chèn mẫu JSON Phim AI</button>
                  <small>Mẫu hướng dẫn A01/S001 · không cố định câu chuyện hay mốc nhịp; có đầy đủ prompt_guidance trong JSON. Chọn cảnh 5–15 giây theo diễn biến; căn thoại theo nhịp diễn, không áp số từ/giây. Không chia đều timecode hay giữ hình đầu 0,5 giây. Giữ camera/VFX cần thiết và REFERENCE RULES. Thay các hướng dẫn trong [ ] bằng kịch bản thực tế và bổ sung đủ tập/cảnh trước khi nhập.</small>
                </div>}
                <input ref={scriptJsonInputRef} type="file" accept="application/json,.json" hidden onChange={selectScriptJsonFile} />
                <textarea
                  className="script-json-textarea"
                  id="project-script-json"
                  value={scriptJsonText}
                  onChange={(event) => {
                    setScriptJsonText(event.target.value);
                    setScriptJsonSourceName("");
                    setScriptJsonSummary(null);
                    setError("");
                  }}
                  placeholder={'Dán JSON từ GPT vào đây…\n\nVí dụ:\n{\n  "schema": "scene-script.v1",\n  "chunk_id": "A01",\n  "chunk_summary": "…",\n  "scenes": [],\n  "continuity_state": {}\n}'}
                  rows={10}
                  spellCheck={false}
                  aria-label="JSON kịch bản"
                />
                <div className="script-json-upload-row">
                  <button className="secondary-button compact" type="button" onClick={() => scriptJsonInputRef.current?.click()} disabled={saving}><Icon name="file" size={14} />{scriptJsonSourceName ? "Nạp file khác" : "Nạp từ file JSON"}</button>
                  <button className="secondary-button compact" type="button" onClick={validateScriptJsonInput} disabled={saving || !scriptJsonText.trim()}><Icon name="check" size={14} />Kiểm tra JSON</button>
                  <span>{scriptJsonSourceName ? `Đã nạp: ${scriptJsonSourceName}` : "Dán JSON hoặc nạp file .json"}</span>
                </div>
                {scriptJsonSummary
                  ? <small className="field-help">{scriptJsonSummary.schema} · {scriptJsonSummary.episodeCount} tập · {scriptJsonSummary.sceneCount} cảnh</small>
                  : <small className="field-help">Mỗi lần chỉ nhập một tập theo schema scene-script.v1. Các tập tiếp theo cần nhập lần lượt trong project.</small>}
              </div> : isNewAiDrama ? <div className="form-field full drama-source-composer">
                <div className="drama-idea-field">
                  <div className="drama-source-compact-heading">
                    <label htmlFor="project-drama-idea">Ý tưởng</label>
                    <div className="drama-source-actions">
                      <span>{dramaIdea.length.toLocaleString("vi-VN")}/10.000</span>
                      <button className="primary-button compact" type="button" onClick={() => void copyDramaBrief()} disabled={saving}>
                        <Icon name="copy" size={15} />Sao chép hướng dẫn cho AI
                      </button>
                    </div>
                  </div>
                  <textarea
                    id="project-drama-idea"
                    value={dramaIdea}
                    onChange={(event) => setDramaIdea(event.target.value)}
                    maxLength={10000}
                  />
                  <details className="drama-brief-preview">
                    <summary>Xem hướng dẫn đầy đủ sẽ sao chép</summary>
                    <textarea aria-label="Nội dung hướng dẫn cho AI sẽ sao chép" readOnly value={buildDramaBrief()} rows={8} />
                  </details>
                </div>
                <div className="form-field drama-source-text-field">
                  <label htmlFor="project-source-text">Kịch bản nguồn Phim AI</label>
                  <textarea
                    id="project-source-text"
                    value={form.sourceText}
                    onChange={(event) => setField("sourceText", event.target.value)}
                    placeholder="Dán kịch bản nguồn vào đây"
                  />
                  {dramaBriefCopyStatus && <small className="field-help" role="status">{dramaBriefCopyStatus}</small>}
                </div>
              </div> : <label htmlFor="project-source-text" className="form-field full">
                <span>{form.scriptMode === "manual" ? "Kịch bản thủ công" : "Transcript / brief"}</span>
                <textarea id="project-source-text" value={form.sourceText} onChange={(event) => setField("sourceText", event.target.value)} placeholder={form.scriptMode === "manual" ? "Dán kịch bản tại đây. StoryAI sẽ giữ nguyên lời thoại và tự chia cảnh…" : "Để trống nếu muốn StoryAI tự lấy transcript YouTube qua MaiVideo…"} />
                {form.scriptMode === "manual" && <small className="field-help">Kịch bản định dạng: <select aria-label="Định dạng kịch bản" value={form.scriptFormat} onChange={(event) => setField("scriptFormat", event.target.value as ScriptFormat)}><option value="plain_text">Văn bản thường</option><option value="srt">SRT có timecode</option></select></small>}
              </label>}
            </div>
          </section>

          <section className="form-section panel-card">
            <div className="form-section-heading">
              <div>
                <div className="section-kicker">{isNewAiDrama ? "03" : "02"} / MEDIA GENERATION</div>
                <h2>Cấu hình model ảnh và video</h2>
              </div>
            </div>
            <div className="media-generation-grid">
              <section className="media-generation-group" aria-labelledby="image-generation-settings-title">
                <div className="media-generation-group-heading"><span className="media-generation-icon image"><Icon name="sliders" size={15} /></span><div><strong id="image-generation-settings-title">Tạo ảnh</strong></div></div>
                <div className="form-grid">
                  <label htmlFor="project-image-model" className="form-field">
                    <span>Model ảnh</span>
                    <select id="project-image-model" value={form.mediaGeneration.imageModel} onChange={(event) => selectImageModel(event.target.value, form.mediaGeneration.imageQuality)}>
                      {imageModelOptions.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
                    </select>
                  </label>
                  {!museImageSelected && !flowImageSelected && <label htmlFor="project-image-quality" className="form-field">
                    <span>Độ phân giải ảnh</span>
                    <select id="project-image-quality" value={form.mediaGeneration.imageQuality} onChange={(event) => setMediaSettings({ imageQuality: event.target.value })}>
                      {imageQualities.map((quality) => <option key={quality} value={quality}>{quality}{!supportedImageQualities.includes(quality) ? " · cấu hình đã lưu" : ""}</option>)}
                    </select>
                  </label>}
                  {supportedImageDetailLevels.length > 0 && <label htmlFor="project-image-detail-level" className="form-field">
                    <span>{isNewAiDrama ? "Độ chi tiết ảnh" : "Detail level"}</span>
                    <select id="project-image-detail-level" value={form.mediaGeneration.imageDetailLevel} onChange={(event) => setMediaSettings({ imageDetailLevel: event.target.value as MediaGenerationSettings["imageDetailLevel"] })}>
                      {supportedImageDetailLevels.map((level) => <option key={level} value={level}>{IMAGE_DETAIL_LEVEL_LABELS[level]}</option>)}
                    </select>
                  </label>}
                  <div className="media-generation-toggles image-generation-reference">
                    <label className="media-generation-toggle">
                      <input type="checkbox" checked={form.mediaGeneration.imageUseCharacterReferences} onChange={(event) => setMediaSettings({ imageUseCharacterReferences: event.target.checked })} />
                      <span><strong>Hồ sơ nhân vật cho ảnh cảnh</strong></span>
                    </label>
                    <label className="media-generation-toggle">
                      <input type="checkbox" checked={form.mediaGeneration.imageUsePropReferences} onChange={(event) => setMediaSettings({ imageUsePropReferences: event.target.checked })} />
                      <span><strong>Ảnh đạo cụ cho ảnh cảnh</strong></span>
                    </label>
                    {form.presetId === "ai-drama" && <label className="media-generation-toggle" title="Bật: tạo ảnh cảnh là 1 ảnh khung đầu thay vì storyboard 2×2 gồm 4 ô.">
                      <input type="checkbox" checked={Boolean(form.mediaGeneration.imageSingleFrame)} onChange={(event) => setMediaSettings({ imageSingleFrame: event.target.checked })} />
                      <span><strong>Ảnh cảnh 1 ảnh (thay storyboard 4 ô)</strong></span>
                    </label>}
                  </div>
                </div>
                {!museImageSelected && !flowImageSelected && (mediaCatalog?.imageError || mediaCatalogError) && <small className="field-help media-generation-help" role="alert">Catalog ảnh không tải được. Kiểm tra API key MaiVideo.</small>}
              </section>

              <section className="media-generation-group" aria-labelledby="video-generation-settings-title">
                <div className="media-generation-group-heading"><span className="media-generation-icon video"><Icon name="play" size={15} /></span><div><strong id="video-generation-settings-title">Tạo video</strong></div><Link className="seedance-connect-link" href="/settings#seedance-login">Quản lý API video</Link></div>
                <div className="form-grid">
                  <label htmlFor="project-video-provider" className="form-field">
                    <span>Hệ thống tạo video</span>
                    <select id="project-video-provider" value={seedanceHiddenSelected ? "__hidden_seedance__" : maxH3HiddenSelected ? "__hidden_maxh3__" : form.mediaGeneration.videoProvider === "higgsfield" ? "maivideo" : form.mediaGeneration.videoProvider} onChange={(event) => selectVideoProvider(event.target.value as MediaGenerationSettings["videoProvider"])}>
                      {seedanceHiddenSelected && <option value="__hidden_seedance__" disabled>Seedance trực tiếp · tạm ẩn</option>}
                      {maxH3HiddenSelected && <option value="__hidden_maxh3__" disabled>{hiddenVideoProviderLabel} · tạm ẩn</option>}
                      <option value="maivideo">MaiVideo</option>
                      <option value="novai">Nov AI</option>

                      <option value="muse">Muse.ai · Seedance Gateway</option>
                      <option value="flow">Flow · Seedance Gateway</option>
                    </select>
                  </label>
                  <label htmlFor="project-video-model" className="form-field">
                    <span>Model video</span>
                    <select id="project-video-model" value={seedanceHiddenSelected ? "__hidden_seedance__" : maxH3HiddenSelected ? "__hidden_maxh3__" : `${form.mediaGeneration.videoProvider}::${form.mediaGeneration.videoModel}`} onChange={(event) => selectVideoModel(event.target.value)}>
                      {seedanceHiddenSelected && <option value="__hidden_seedance__" disabled>Model Seedance trực tiếp · tạm ẩn</option>}
                      {maxH3HiddenSelected && <option value="__hidden_maxh3__" disabled>Model {hiddenVideoProviderLabel} · tạm ẩn</option>}
                      {videoModelOptionGroups.map((group) => <optgroup key={group.label} label={group.label}>
                        {group.models.map((model) => <option key={`${model.provider || "maivideo"}::${model.id}`} value={`${model.provider || "maivideo"}::${model.id}`}>{videoModelOptionDisplayLabel(model)}</option>)}
                      </optgroup>)}
                    </select>
                  </label>
                  {seedanceHiddenSelected && <small className="field-help full">Seedance trực tiếp từ seedance.maivideo.top đang tạm ẩn. Chọn MaiVideo, Muse.ai hoặc Flow để tiếp tục.</small>}
                  {maxH3HiddenSelected && <small className="field-help full">{hiddenVideoProviderLabel} hiện đang tạm ẩn trong Phim AI. Chọn một hệ thống video khác để tạo video mới.</small>}
                  {higgsfieldSelected && <small className="field-help full">{isHiggsfieldMagi2Model(form.mediaGeneration.videoModel) ? "Dùng phiên đăng nhập MaiVideo hiện tại · prompt tối đa 12.000 ký tự · video 1080p, 4–30 giây." : "Dùng phiên đăng nhập MaiVideo hiện tại · prompt tối đa 12.000 ký tự · video 480p/720p, 2–30 giây."}</small>}
                  {novAiSelected && <small className="field-help full">Dùng API key Nov AI · {novAiVideoModelHelpText(form.mediaGeneration.videoModel)}.</small>}
                  {selectedVideoModelAvailabilityWarning && (
                    <div className={`video-model-availability-alert full ${selectedVideoModelAvailability.status || "disabled"}`} role="alert">
                      {selectedVideoModelAvailabilityWarning}
                    </div>
                  )}
                  {seedvisSelected && <small className="field-help full">Dùng API key Seedvis · server Basic · Omni-Flash-1.2 kèm Upscale 1080p · thời lượng 4/6/8/10/15s · tỉ lệ 16:9 hoặc 9:16 · tối đa 3 ảnh tham chiếu.</small>}
                  {(flowSelected || flowImageSelected || museSelected || museImageSelected) && <small className="field-help full">Flow và Muse dùng API key Seedance mặc định đã ghép với phiên MaiVideo đang đăng nhập.</small>}
                  {mediaAccountSelected && <label htmlFor="project-seedance-account" className="form-field full">
                    <span>{flowSelected || flowImageSelected ? "API key Seedance · Flow" : museSelected || museImageSelected ? "API key Seedance · Muse.ai" : "Tài khoản Seedance"}</span>
                    <select id="project-seedance-account" value={form.mediaGeneration.seedanceAccountId === defaultSeedanceAccountId ? "" : form.mediaGeneration.seedanceAccountId || ""} onChange={(event) => setMediaSettings({ seedanceAccountId: event.target.value })}>
                      <option value="">Mặc định{seedanceAccounts.find((account) => account.id === defaultSeedanceAccountId) ? ` · ${seedanceAccounts.find((account) => account.id === defaultSeedanceAccountId)?.name}` : " · chưa kết nối"}</option>
                      {seedanceAccounts.filter((account) => account.id !== defaultSeedanceAccountId).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                    </select>
                    {!seedanceAccounts.length && <small className="field-help interactive-help"><Link href="/settings#seedance-login">Kết nối API key Seedance trong Cài đặt</Link></small>}
                  </label>}
                  {seedanceSelected && !seedanceHiddenSelected && <label htmlFor="project-seedance-chat-mode" className="form-field">
                    <span>Chế độ chat Seedance</span>
                    <select id="project-seedance-chat-mode" value={form.mediaGeneration.seedanceChatMode} onChange={(event) => setMediaSettings({ seedanceChatMode: event.target.value === "Pro" ? "Pro" : "Fast" })}>
                      <option value="Fast">Fast · mặc định</option>
                      <option value="Pro">Pro</option>
                    </select>
                  </label>}
                  <label htmlFor="project-video-quality" className="form-field">
                    <span>Chất lượng video</span>
                    {providerAccountSelected
                      ? <select id="project-video-quality" value="profile" disabled><option value="profile">{flowSelected ? "720p · 1080p nếu có" : museSelected ? "Theo profile Muse.ai" : "Theo profile Seedance"}</option></select>
                      : <select id="project-video-quality" value={form.mediaGeneration.videoQuality} onChange={(event) => selectVideoQuality(event.target.value)}>
                        {videoQualities.map((quality) => <option key={quality} value={quality}>{videoQualityOptionDisplayLabel(selectedVideoModel, quality)}{!supportedVideoQualities.includes(quality) ? " · cấu hình đã lưu" : ""}</option>)}
                      </select>}
                  </label>
                  <label htmlFor="project-video-duration" className="form-field">
                    <span>Thời lượng clip</span>
                    <select id="project-video-duration" value={form.mediaGeneration.videoDurationMode} disabled={form.presetId === "ai-drama"} onChange={(event) => setMediaSettings({ videoDurationMode: event.target.value === "fixed" ? "fixed" : "scene" })}>
                      <option value="scene">Theo độ dài từng cảnh</option>
                      {form.presetId !== "ai-drama" && <option value="fixed">Cố định cho mọi cảnh</option>}
                    </select>
                    {form.presetId === "ai-drama" && <small className="field-help">{museSelected ? "Muse.ai nhận clip 5, 10 hoặc 15 giây theo đúng độ dài cảnh." : flowSelected ? "Flow nhận clip 5–15 giây; thời lượng cảnh được làm tròn lên giây phù hợp." : "Phim AI chọn từng giây từ 5 đến 15 theo cảnh và khả năng của model."}</small>}
                    {form.mediaGeneration.videoDurationMode === "fixed"
                      ? providerAccountSelected
                        ? <select id="project-video-duration-seconds" value={form.mediaGeneration.videoDurationSec} onChange={(event) => setMediaSettings({ videoDurationSec: Number(event.target.value) })}>{videoDurationChoices.map((seconds) => <option key={seconds} value={seconds}>{seconds} giây</option>)}</select>
                        : <input id="project-video-duration-seconds" type="number" min={videoMinDuration} max={videoMaxDuration} step={1} value={form.mediaGeneration.videoDurationSec} onChange={(event) => setMediaSettings({ videoDurationSec: Number(event.target.value) })} />
                      : <small className="field-help">{providerAccountSelected ? `Tự chọn thời lượng hợp lệ theo cảnh${flowSelected ? " (5–15s)" : " (5/10/15s)"}.` : `Theo cảnh · tối đa ${videoMaxDuration}s.`}</small>}
                  </label>
                  {flowSelected && <label htmlFor="project-flow-reference-mode" className="form-field">
                    <span>Tham chiếu video Flow</span>
                    {isFlowStoryOnlyPreset(form.presetId)
                      ? <select id="project-flow-reference-mode" value="ingredients" disabled><option value="ingredients">Ingredients / References · Story</option></select>
                      : <select id="project-flow-reference-mode" value={form.mediaGeneration.flowReferenceMode} onChange={(event) => setMediaSettings({ flowReferenceMode: event.target.value === "frames" ? "frames" : "ingredients" })}>
                        <option value="ingredients">Ingredients / References</option>
                        <option value="frames">Frames · khung đầu và khung cuối</option>
                      </select>}
                    <small className="field-help">{isFlowStoryOnlyPreset(form.presetId) ? "Chế độ Story chỉ gửi ảnh Ingredients/References." : form.mediaGeneration.flowReferenceMode === "frames" ? "Frames cần ảnh cảnh đầu và chọn đúng một ảnh cảnh cuối cho từng cảnh." : "Gửi tối đa 10 ảnh hồ sơ/cảnh theo thứ tự tham chiếu."}</small>
                  </label>}
                  <div className="media-generation-toggles video-generation-reference">
                    <label className="media-generation-toggle">
                      <input type="checkbox" checked={form.mediaGeneration.videoUseCharacterReferences} disabled={flowSelected && form.mediaGeneration.flowReferenceMode === "frames"} onChange={(event) => setMediaSettings({ videoUseCharacterReferences: event.target.checked })} />
                      <span><strong>Ảnh nhân vật cho video</strong>{flowSelected && form.mediaGeneration.flowReferenceMode === "frames" ? <small>Chỉ dùng ở Ingredients/References</small> : null}</span>
                    </label>
                    <label className="media-generation-toggle">
                      <input type="checkbox" checked={form.mediaGeneration.videoUsePropReferences} disabled={flowSelected && form.mediaGeneration.flowReferenceMode === "frames"} onChange={(event) => setMediaSettings({ videoUsePropReferences: event.target.checked })} />
                      <span><strong>Ảnh đạo cụ cho video</strong>{flowSelected && form.mediaGeneration.flowReferenceMode === "frames" ? <small>Chỉ dùng ở Ingredients/References</small> : null}</span>
                    </label>
                  </div>
                </div>
                {(mediaCatalog?.videoError || mediaCatalogError) && form.mediaGeneration.videoProvider === "maivideo" && <small className="field-help media-generation-help" role="alert">Catalog video không tải được. Kiểm tra API key MaiVideo.</small>}
              </section>
              {!providerAccountSelected && <section className="media-generation-group media-generation-options" aria-labelledby="video-options-title">
                <div className="media-generation-group-heading"><div><strong id="video-options-title">Tùy chọn model video</strong></div></div>
                <div className="media-generation-toggles">
                  <label className="media-generation-toggle">
                    <input type="checkbox" checked={pixverseVideoSelected ? true : selectedVideoModel?.supportsMultiShot === false ? false : form.mediaGeneration.videoMultiShot} disabled={pixverseVideoSelected || selectedVideoModel?.supportsMultiShot === false} onChange={(event) => setMediaSettings({ videoMultiShot: event.target.checked })} />
                    <span><strong>Multi-shot</strong>{pixverseVideoSelected && <small>Luôn bật với PixVerse</small>}{!pixverseVideoSelected && selectedVideoModel?.supportsMultiShot === false && <small>Model không hỗ trợ</small>}</span>
                  </label>
                  <label className="media-generation-toggle">
                    <input type="checkbox" checked={pixverseVideoSelected ? true : selectedVideoModel?.supportsAudio === false ? false : form.mediaGeneration.videoAudio} disabled={pixverseVideoSelected || selectedVideoModel?.supportsAudio === false} onChange={(event) => setMediaSettings({ videoAudio: event.target.checked })} />
                    <span><strong>Âm thanh từ model</strong>{pixverseVideoSelected && <small>Luôn bật với PixVerse</small>}{!pixverseVideoSelected && selectedVideoModel?.supportsAudio === false && <small>Model không hỗ trợ</small>}</span>
                  </label>
                  <label className="media-generation-toggle">
                    <input type="checkbox" checked={videoOffPeakRequired || (selectedVideoModel?.supportsOffPeak === false ? false : form.mediaGeneration.videoOffPeak)} disabled={videoOffPeakRequired || selectedVideoModel?.supportsOffPeak === false} onChange={(event) => setMediaSettings({ videoOffPeak: event.target.checked })} />
                    <span><strong>Off-peak</strong>{videoOffPeakRequired && <small>Bắt buộc với PixVerse</small>}{!videoOffPeakRequired && selectedVideoModel?.supportsOffPeak === false && <small>Model chỉ chạy Peak</small>}</span>
                  </label>
                </div>
              </section>}
            </div>
          </section>
        </div>

        {!isNewAiDrama && <aside className="form-side">
          {contentOutputSection}

          <section className="form-section panel-card provider-card">
            <div className="section-kicker">04 / CODE AGENT CLI</div>
            <h2>Code Agent CLI</h2>
            <div className="provider-config-row">
              <span className="provider-mark">C</span>
              <div><strong>Code Agent CLI</strong><small>Codex · Claude Code · Antigravity</small></div>
              <StatusDot text={providerConfig.keyConfigured ? "CLI đã sẵn sàng" : "Chưa kết nối CLI"} />
            </div>
            <div className="provider-config-detail"><span>CLI / Model</span><strong>{providerConfig.primaryModel}</strong></div>
            <div className="provider-config-detail"><span>Chất lượng</span><strong>{providerConfig.reasoningEffort}</strong></div>
            <div className="provider-config-detail"><span>Tốc độ</span><strong>{providerConfig.serviceTier === "fast" ? "Fast mode" : providerConfig.serviceTier}</strong></div>
            <div className="provider-config-detail"><span>CLI khác khả dụng</span><strong>{providerConfig.fallbackModels.length ? providerConfig.fallbackModels.join(", ") : "Không có"}</strong></div>
            <small className="field-help">Toàn bộ tác vụ AI kịch bản, phân tích và đóng gói dùng Code Agent CLI cục bộ. <Link href="/settings#agent-cli-connection">Cấu hình trong Cài đặt</Link>.</small>
          </section>

          <div className="form-submit">
            <div>
              {error && <span className="form-error">{error}</span>}
              {pendingScriptImport && <span className="pending-script-import">Đã tạo project <strong>{pendingScriptImport.title}</strong>. Có thể mở <Link href={`/projects/${encodeURIComponent(pendingScriptImport.slug)}`}>project</Link> hoặc chọn lại file JSON rồi thử nhập lại.</span>}
              <span className="slug-preview">Slug: <strong>/{slugify(form.title || "ten-du-an")}</strong></span>
            </div>
            <button className="primary-button" type="submit" disabled={saving}><Icon name="save" size={16} />{saving ? pendingScriptImport || currentScriptEntryMode === "json" ? "Đang nhập JSON…" : "Đang lưu…" : pendingScriptImport ? "Thử nhập JSON" : currentScriptEntryMode === "json" ? "Tạo project & nhập JSON" : projectSlug ? "Lưu thay đổi" : "Tạo project"}</button>
          </div>
        </aside>}
      </form>

      {!isNewAiDrama && <div className="setup-summary">
        <Icon name="spark" size={16} />
        <span>{currentScriptEntryMode === "json"
          ? scriptJsonSummary
            ? <>Project sẽ nhập <strong>{scriptJsonSummary.episodeCount} tập</strong> · <strong>{scriptJsonSummary.sceneCount} cảnh</strong> từ {scriptJsonSummary.schema}.</>
            : "Chọn JSON scene-script.v1 của một tập để xem số cảnh trước khi tạo project."
          : <>Project sẽ tạo <strong>{totalScenes} cảnh</strong> trong <strong>{totalChunks} tập</strong>. Sau khi tạo, hãy nhập JSON riêng cho từng tập.</>}</span>
      </div>}

      {characterSetupPrompt && <div className="character-setup-backdrop">
        <section className="character-setup-dialog" role="dialog" aria-modal="true" aria-labelledby="character-setup-title" aria-describedby="character-setup-description">
          <span className="character-setup-icon"><Icon name="users" size={22} /></span>
          <div className="section-kicker">PROJECT READY</div>
          <h2 id="character-setup-title">{projectCreatedFromJson ? "Kịch bản đã nhập. Tạo hồ sơ nhân vật?" : "Tạo hồ sơ nhân vật cho project?"}</h2>
          <p id="character-setup-description">{projectCreatedFromJson ? "Hồ sơ nhân vật giúp giữ diện mạo nhất quán khi tạo ảnh và video cho các cảnh. Bạn có thể thêm ảnh tham chiếu ngay bây giờ hoặc bổ sung sau trong project." : "Hồ sơ nhân vật giúp giữ diện mạo nhất quán giữa các cảnh. Bạn có thể thêm ảnh tham chiếu và mô tả nhận diện ngay bây giờ, hoặc bổ sung sau trong project."}</p>
          <div className="character-setup-project"><Icon name="folder" size={15} />{characterSetupPrompt.title}</div>
          <div className="character-setup-actions">
            <button className="secondary-button" type="button" onClick={() => continueToProject(false)}>Bỏ qua</button>
            <button className="primary-button" type="button" autoFocus onClick={() => continueToProject(true)}><Icon name="users" size={15} />{projectCreatedFromJson ? "Thêm nhân vật" : "Thêm nhân vật trước"}</button>
          </div>
        </section>
      </div>}
    </div>
  );
}

function StatusDot({ text }: { text: string }) {
  return <span className="server-status"><span className="live-dot" />{text}</span>;
}
