import type { StoryPresetId } from "./story-presets";

/** Hard visual/narration scene cap used by StoryAI and the MaiVideo renderer. */
export const MAX_SCENE_DURATION_SEC = 15;
/** Scenes are planned at up to 15s, so 40 scenes ≈ 10 minutes per episode. */
export const PROJECT_CHUNK_SIZE_PRESETS = [10, 15, 20, 30, 40, 60, 80, 100, 120, 160, 200] as const;
export const MIN_PROJECT_CHUNK_SIZE = 1;
export const MAX_PROJECT_CHUNK_SIZE = 200;
export const DEFAULT_PROJECT_CHUNK_SIZE = 40;
export const PLANNED_SCENE_SECONDS = 15;

/** Approximate episode runtime in minutes for a chunk size, at the 15s planning cadence. */
export function projectChunkSizeMinutes(size: number) {
  const minutes = (Math.max(1, size) * PLANNED_SCENE_SECONDS) / 60;
  return Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1).replace(/\.0$/, "");
}

export function isValidProjectChunkSize(value: unknown): value is number {
  return typeof value === "number"
    && Number.isInteger(value)
    && value >= MIN_PROJECT_CHUNK_SIZE
    && value <= MAX_PROJECT_CHUNK_SIZE;
}

export function normalizeProjectChunkSize(value: unknown, fallback = DEFAULT_PROJECT_CHUNK_SIZE) {
  const parsed = typeof value === "number" ? value : Number(value);
  return isValidProjectChunkSize(parsed) ? parsed : fallback;
}

export function slugify(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "story-project";
}

export type ProjectStatus = "draft" | "processing" | "ready" | "needs_review" | "failed";
export type ChunkStatus = "queued" | "processing" | "completed" | "needs_review" | "failed";
export type MediaSource = "stock-mixed" | "stock-image" | "stock-video" | "maivideo-image" | "maivideo-video";
export const IMAGE_DETAIL_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ImageDetailLevel = (typeof IMAGE_DETAIL_LEVELS)[number];
export const IMAGE_DETAIL_LEVEL_LABELS: Record<ImageDetailLevel, string> = {
  minimal: "Tối thiểu · Minimal",
  low: "Thấp · Low",
  medium: "Trung bình · Medium",
  high: "Cao · High",
  xhigh: "Rất cao · Extra High",
  max: "Tối đa · Max",
};
export type MediaGenerationSettings = {
  videoProvider: "maivideo" | "higgsfield" | "seedance" | "muse" | "flow" | "maxh3" | "novai" | "seedvis";
  /** Optional account profile; empty means use the workspace default. */
  seedanceAccountId?: string;
  /** Dola Seedance chat mode sent as chat_mode. */
  seedanceChatMode: "Fast" | "Pro";
  imageModel: string;
  imageQuality: string;
  imageDetailLevel: ImageDetailLevel;
  videoModel: string;
  videoQuality: string;
  videoDurationMode: "scene" | "fixed";
  videoDurationSec: number;
  videoMultiShot: boolean;
  videoAudio: boolean;
  videoOffPeak: boolean;
  imageUseCharacterReferences: boolean;
  imageUsePropReferences: boolean;
  /** AI Drama: generate the scene image as ONE full-frame opening image instead of the 2×2 four-panel storyboard. */
  imageSingleFrame: boolean;
  videoUseCharacterReferences: boolean;
  videoUseLocationReferences: boolean;
  videoUsePropReferences: boolean;
  videoUseSceneImageReference: boolean;
  /** Flow reference composition. AI Story and Audio Story always resolve to ingredients. */
  flowReferenceMode: "ingredients" | "frames";
};

export const DEFAULT_MEDIA_GENERATION_SETTINGS: MediaGenerationSettings = {
  videoProvider: "maivideo",
  seedanceChatMode: "Fast",
  imageModel: "gemini-nano-banana-2.1",
  imageQuality: "1440p",
  imageDetailLevel: "high",
  videoModel: "v6",
  videoQuality: "1080p",
  videoDurationMode: "scene",
  videoDurationSec: 5,
  videoMultiShot: false,
  videoAudio: false,
  videoOffPeak: true,
  imageUseCharacterReferences: true,
  imageUsePropReferences: true,
  imageSingleFrame: false,
  videoUseCharacterReferences: true,
  videoUseLocationReferences: true,
  videoUsePropReferences: true,
  videoUseSceneImageReference: false,
  flowReferenceMode: "ingredients",
};

export type ImageGenerationModelOption = {
  id: string;
  label: string;
  qualities: string[];
  detailLevels?: ImageDetailLevel[];
  aspectRatiosByQuality?: Record<string, string[]>;
  maxReferenceImages?: number;
};

export type VideoModelAvailabilityStatus = "active" | "maintenance" | "disabled";

export type VideoGenerationModelOption = {
  id: string;
  label: string;
  provider?: "maivideo" | "higgsfield" | "seedance" | "muse" | "flow" | "maxh3" | "novai" | "seedvis";
  qualities: string[];
  aspectRatios?: string[];
  minDurationSec: number;
  maxDurationSec: number;
  supportedDurationsSec?: number[];
  maxDurationByQuality?: Record<string, number>;
  supportsMultiShot?: boolean;
  supportsAudio?: boolean;
  supportsOffPeak?: boolean;
  maxReferenceImages?: number;
  maxCount?: number;
  promptMaxLength?: number;
  timeoutSeconds?: number;
  offPeakTimeoutSeconds?: number;
  availabilityStatus?: VideoModelAvailabilityStatus;
  availabilityReason?: string;
  availabilityByQuality?: Record<string, { status: VideoModelAvailabilityStatus; reason?: string }>;
  priceLabel?: string;
  priceLabelByQuality?: Record<string, string>;
};

export type MediaModelCatalog = {
  defaults: MediaGenerationSettings;
  imageModels: ImageGenerationModelOption[];
  videoModels: VideoGenerationModelOption[];
  imageError?: string;
  videoError?: string;
};
export type VoiceProvider = "omnivoice";
export type ScriptMode = "ai" | "manual";
export type ScriptFormat = "plain_text" | "srt";
export type DurationMode = "manual" | "auto";

export type DialogueSegmentAudio = {
  provider: string;
  voiceId: string;
  voiceName?: string;
  language?: string;
  localPath: string;
  textHash: string;
  durationMs?: number;
  createdAt: string;
};

/** One independently voiced, scene-local line of dialogue. */
export type DialogueSegment = {
  id: string;
  speakerCharacterId?: string;
  speakerName?: string;
  /** Who this line is spoken TO (on-screen listener). Drives the speaker's eyeline in the video prompt. */
  addresseeCharacterId?: string;
  addresseeName?: string;
  /**
   * Who the line is aimed at. Unset = unknown (the video prompt infers it).
   * character = an on-screen character (see addresseeCharacterId); none = self-talk/monologue/inner voice;
   * camera = speaks to the lens; group = everyone on screen; other = off-screen person, phone, object or animal
   * without a profile (see addresseeName).
   */
  addresseeKind?: "character" | "none" | "camera" | "group" | "other";
  text: string;
  startMs: number;
  /** Optional subtitle target end; the audio itself keeps its natural duration. */
  endMs?: number;
  audio?: DialogueSegmentAudio;
  /** Translated line text keyed by target voice language, e.g. en or ja. */
  translations?: Record<string, string>;
  /** Alternate localized audio; the default-language audio remains in `audio`. */
  translatedAudio?: Record<string, DialogueSegmentAudio>;
};

export type SceneReviewStatus = "unreviewed" | "approved" | "needs_changes";
export type SceneAiReviewStatus = "pending" | "passed" | "needs_changes" | "error";
export type SceneAiCheckStatus = "pass" | "warning" | "fail";

export type ContinuityQaIssue = {
  code: string;
  severity: "warning" | "fail";
  sceneId?: string;
  nextSceneId?: string;
  message: string;
};

export type ContinuityQaReport = {
  status: "passed" | "needs_changes";
  score: number;
  sceneCount: number;
  expectedSceneCount: number;
  issueCount: number;
  checks: Record<string, SceneAiCheckStatus>;
  issues: ContinuityQaIssue[];
  createdAt: string;
};

export type VideoGenerationJobStatus = "queued" | "running" | "completed" | "failed" | "paused" | "cancelled";

export type VideoGenerationFailureStage = "seedance_create" | "seedance_poll" | "seedance_download" | "seedance_checkpoint" | "higgsfield_create" | "higgsfield_poll" | "higgsfield_checkpoint" | "flow_create" | "flow_poll" | "flow_download" | "flow_checkpoint" | "maxh3_create" | "maxh3_poll" | "maxh3_download" | "maxh3_checkpoint" | "novai_create" | "novai_poll" | "novai_download" | "novai_checkpoint" | "seedvis_create" | "seedvis_poll" | "seedvis_download" | "seedvis_checkpoint";
export type VideoGenerationRetryStrategy = "same_task" | "new_task";

export type SceneMediaJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

/** Persisted background task for one scene image or video generation. */
export type SceneMediaJob = {
  id: string;
  sceneId: string;
  chunkId: string;
  sceneIndex: number;
  kind: "image" | "video";
  status: SceneMediaJobStatus;
  attempt: number;
  maxAttempts: number;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  provider?: string;
  workerId?: string;
  mediaGeneration?: Partial<MediaGenerationSettings>;
  /** Exact composed video prompt sent to the provider for the active/recent job. */
  submittedPrompt?: string;
  /** Distinguish waiting/preparing from a request that may have reached the provider. */
  submissionTracked?: boolean;
  providerRequestStartedAt?: string;
  /** Seedance checkpoint so a poll can resume the existing provider task. */
  seedanceTaskId?: string;
  /** Provider creation time anchors the Seedance 30-minute polling deadline. */
  seedanceTaskCreatedAt?: string;
  /** MaiVideo checkpoint so polling can resume instead of creating a duplicate job. */
  maiVideoJobId?: string;
  /** Higgsfield job checkpoint so a poll resumes the existing job. */
  higgsfieldJobId?: string;
  stage?: VideoGenerationFailureStage;
  /** Set once automatic re-polling/re-downloading of the saved provider job ID has hit its retry cap, so the job stays failed for manual user action. */
  autoPollExhausted?: boolean;
};

export type VideoGenerationJob = {
  id: string;
  sceneId: string;
  chunkId: string;
  sceneIndex: number;
  status: VideoGenerationJobStatus;
  attempt: number;
  maxAttempts: number;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  provider?: string;
  videoModel?: string;
  /** Persisted Seedance task checkpoint. Never contains credentials. */
  seedanceTaskId?: string;
  /** Persisted Higgsfield job checkpoint. Never contains credentials. */
  higgsfieldJobId?: string;
  /** Persisted Flow job checkpoint so a poll resumes without creating a duplicate. */
  maiVideoJobId?: string;
  /** Provider creation time anchors the Seedance 30-minute polling deadline. */
  seedanceTaskCreatedAt?: string;
  /** The current Seedance step, used to recover interrupted jobs safely. */
  stage?: VideoGenerationFailureStage;
  failureStage?: VideoGenerationFailureStage;
  retryStrategy?: VideoGenerationRetryStrategy;
  requestId?: string;
};

export type VideoQueueState = {
  status: "idle" | "running" | "paused" | "completed" | "failed";
  concurrency: number;
  jobs: VideoGenerationJob[];
  updatedAt: string;
  lastError?: string;
};

export type RenderState = {
  status: "idle" | "running" | "completed" | "manifest_only" | "failed";
  /** The saved full-project file predates newly appended episodes or script changes. */
  stale?: boolean;
  manifestPath?: string;
  outputPath?: string;
  subtitlePath?: string;
  blenderProjectPath?: string;
  blenderScriptPath?: string;
  sceneCount?: number;
  durationSec?: number;
  /** Render includes usable sound from TTS and/or the source video. */
  audioReady?: boolean;
  /** Legacy field name: scenes rendered with fallback/hold/color media. */
  missingMedia?: number;
  settings?: RenderSettings;
  /** Alternate renders that reuse the scene media but use translated dialogue/audio. */
  localizedRenders?: Record<string, RenderState>;
  language?: string;
  updatedAt: string;
  error?: string;
};

export type TtsState = {
  status: "idle" | "running" | "completed" | "partial" | "failed" | "not_needed";
  completed: number;
  total: number;
  failed: number;
  updatedAt: string;
  error?: string;
};

export type RenderVisualEffect = "none" | "fog" | "rain" | "fire" | "fireflies" | "snow";
export type RenderColorFilter = "None" | "Warm" | "Cool" | "Vintage" | "B&W";
export type RenderOverlayPosition = "top-left" | "top-right" | "center" | "bottom-left" | "bottom-right";
export type RenderTitlePosition = "top" | "center" | "bottom";
export type RenderEngine = "ffmpeg" | "blender";

/** FastEdit-compatible post-processing settings applied to the final MP4. */
export type RenderSettings = {
  renderer: RenderEngine;
  speed: number;
  enableRandomPanZoom: boolean;
  useRandomInterval: boolean;
  minInterval: number;
  maxInterval: number;
  interval: number;
  maxPanX: number;
  maxPanY: number;
  minScale: number;
  maxScale: number;
  mirror: boolean;
  colorFilter: RenderColorFilter;
  trimStart: number;
  trimEnd: number | null;
  reverse: boolean;
  titleText: string;
  titlePosition: RenderTitlePosition;
  titleFontSize: number;
  titleColor: string;
  watermarkText: string;
  watermarkSpeed: number;
  watermarkFontSize: number;
  watermarkColor: string;
  watermarkOpacity: number;
  logo: "none" | "maivideo" | "custom";
  /** Relative path returned by the project logo upload endpoint. */
  logoPath: string | null;
  logoPosition: RenderOverlayPosition;
  logoOpacity: number;
  logoScale: number;
  visualEffect: RenderVisualEffect;
};

export type SceneAiReview = {
  status: SceneAiReviewStatus;
  score: number;
  summary: string;
  issues: string[];
  checks: Record<string, SceneAiCheckStatus>;
  model?: string;
  createdAt?: string;
  error?: string;
};

export type SceneMediaAsset = {
  kind: "image" | "video";
  provider: string;
  status: "ready" | "failed";
  /** Timestamp of the latest saved generation for this asset. */
  generatedAt?: string;
  /** Background media job that produced this asset, when applicable. */
  generatedFromJobId?: string;
  model?: string;
  quality?: string;
  durationSec?: number;
  localPath?: string;
  sourceUrl?: string;
  query?: string;
  /** Character profile IDs used to render this scene image. */
  referenceCharacterIds?: string[];
  /** Location profile ID used to render this scene image. */
  referenceLocationId?: string;
  /** Prop profile IDs used to render this scene image. */
  referencePropIds?: string[];
  /** AI Drama: whether this scene image is a 2×2 storyboard (default) or a single full-frame opening image. */
  sceneImageLayout?: "storyboard" | "single";
  /** Media generated before the current character references were assigned. */
  stale?: boolean;
  attribution?: string;
  error?: string;
};

export type SceneContinuityReference = {
  sceneId: string;
  image: SceneMediaAsset;
  /** True when the reference is already available from the saved project output. */
  persisted?: boolean;
};

export type ProjectChunk = {
  id: string;
  title?: string;
  sceneStart: number;
  sceneEnd: number;
  generatedScenes: number;
  status: ChunkStatus;
  error?: string;
  outputPath?: string;
  render?: RenderState;
  tts?: TtsState;
  updatedAt: string;
};

export type VideoTitleOption = {
  title: string;
  description?: string;
  hook: string;
  angle?: string;
};

export type ThumbnailAspectRatio = "16:9" | "9:16";

export type ThumbnailImageAsset = {
  localPath: string;
  baseLocalPath?: string;
  withOverlay?: boolean;
  provider?: string;
  model?: string;
  quality?: string;
  aspectRatio?: string;
  referenceCharacterIds?: string[];
  referenceLocationId?: string;
  renderedTitle?: string;
  generatedAt: string;
};

/**
 * Persisted state of a thumbnail / Outro 5s generation that is still running on
 * the provider. Keeping the provider job id lets the server resume polling the
 * same job after a browser reload or a server restart instead of creating a new
 * (paid) job.
 */
export type PublishingMediaPendingJob = {
  jobId: string;
  status: "running" | "failed";
  provider?: string;
  providerJobId?: string;
  maiVideoJobId?: string;
  higgsfieldJobId?: string;
  seedanceTaskId?: string;
  seedanceTaskCreatedAt?: string;
  startedAt: string;
  updatedAt: string;
  resumeAttempts?: number;
  error?: string;
  request?: Record<string, unknown>;
};

export type ThumbnailPromptOption = {
  concept: string;
  prompt: string;
  overlayText: string;
  layoutNote?: string;
  image?: ThumbnailImageAsset;
  imagesByAspectRatio?: Partial<Record<string, ThumbnailImageAsset>>;
  pendingJobs?: Partial<Record<string, PublishingMediaPendingJob>>;
};

export type ShortHighlightFramingMode = "blur-fit" | "crop-fill";
export type ShortHighlightAudioMode = "original" | "tts";

export type ShortHighlightVideoAsset = {
  localPath: string;
  durationSec?: number;
  provider?: string;
  model?: string;
  quality?: string;
  aspectRatio?: string;
  characterId?: string;
  framingMode?: ShortHighlightFramingMode;
  audioMode?: ShortHighlightAudioMode;
  sceneIds?: string[];
  includeOutro?: boolean;
  generatedAt: string;
};

export type ShortHighlightAudioAsset = {
  localPath: string;
  durationMs?: number;
  voiceId?: string;
  voiceName?: string;
  language?: string;
  textHash?: string;
  generatedAt: string;
};

export type ShortHighlightOption = {
  sceneIds: string[];
  estimatedDurationSec?: number;
  highlightReason?: string;
  ttsScript: string;
  outroCharacterId?: string;
  outroCharacterName?: string;
  outroVideoPrompt: string;
  outroCtaLine?: string;
  outroVideo?: ShortHighlightVideoAsset;
  outroPendingJob?: PublishingMediaPendingJob;
  ttsAudio?: ShortHighlightAudioAsset;
  renderedVideo?: ShortHighlightVideoAsset;
};

export type VideoPublishingSet = {
  titles: VideoTitleOption[];
  thumbnails: ThumbnailPromptOption[];
  shorts?: ShortHighlightOption[];
  shortLanguage?: string;
  thumbnailAspectRatio?: ThumbnailAspectRatio;
  thumbnailMovieTitle?: string;
  updatedAt?: string;
  source?: "gpt-import" | "ai";
  stale?: boolean;
};

export type ProjectVideoPublishingPackage = {
  thumbnailMovieTitle?: string;
  series?: VideoPublishingSet;
  episodes?: Record<string, VideoPublishingSet>;
};

/**
 * Compact hand-off state between scene chunks. Keeping this on the project
 * makes the next provider call independent from the browser session and lets
 * older projects resume from their last completed chunk.
 */
export type ContinuityContext = {
  schema: "story-continuity.v1";
  chunkId: string;
  sceneEnd: number;
  chunkSummary: string;
  state: Record<string, unknown>;
};

/** A stable visual identity and its canonical image reference for video generation. */
export type ProjectCharacter = {
  id: string;
  name: string;
  description: string;
  imagePrompt?: string;
  referenceImagePath: string;
  referenceImageName: string;
  referenceImageMimeType: string;
  /** AI Drama only: selected OmniVoice profile for this character's dialogue. */
  voiceId?: string;
  voiceName?: string;
  /** Catalog/native language of the selected voice profile; speech uses StoryProject.language. */
  voiceLanguage?: string;
  createdAt: string;
  updatedAt: string;
};

export type PropCategory = "handheld" | "wearable" | "weapon" | "vehicle" | "evidence" | "creature_gear" | "other";

export const PROP_CATEGORY_LABELS: Record<PropCategory, string> = {
  handheld: "Cầm tay",
  wearable: "Đeo / mặc",
  weapon: "Vũ khí",
  vehicle: "Phương tiện",
  evidence: "Vật chứng",
  creature_gear: "Trang bị thú",
  other: "Khác",
};

/** A canonical hero prop reference profile for consistent recurring object visuals. */
export type ProjectProp = {
  imageGeneration?: { status: "queued" | "running" | "ready" | "failed"; jobId?: string; error?: string; mediaGeneration?: Partial<MediaGenerationSettings>; updatedAt: string };
  id: string;
  name: string;
  aliases?: string[];
  category?: PropCategory;
  scaleNote?: string;
  description: string;
  imagePrompt?: string;
  referenceImagePath: string;
  referenceImageName: string;
  referenceImageMimeType: string;
  createdAt: string;
  updatedAt: string;
};

/** A canonical location reference profile for consistent environment visuals. */
export type ProjectLocation = {
  imageGeneration?: { status: "queued" | "running" | "ready" | "failed"; jobId?: string; error?: string; mediaGeneration?: Partial<MediaGenerationSettings>; updatedAt: string };
  id: string;
  name: string;
  aliases?: string[];
  description: string;
  imagePrompt?: string;
  referenceImagePath: string;
  referenceImageName: string;
  referenceImageMimeType: string;
  createdAt: string;
  updatedAt: string;
};

export type ShortDramaSuggestionCategory = "hook" | "stakes" | "character" | "conflict" | "escalation" | "turn" | "payoff" | "dialogue";

export type ShortDramaSuggestion = {
  id: string;
  category: ShortDramaSuggestionCategory;
  title: string;
  anchor: string;
  replacement: string;
  reason: string;
  expectedImpact: string;
};

export type ShortDramaScriptAnalysis = {
  schema: "short-drama-analysis.v1";
  sourceHash: string;
  analyzedAt: string;
  model: string;
  overallScore: number;
  logline: string;
  summary: string;
  scores: {
    hook: number;
    protagonist: number;
    conflict: number;
    escalation: number;
    turns: number;
    payoff: number;
    dialogue: number;
    visual: number;
  };
  beats: Array<{
    key: "hook" | "inciting_incident" | "escalation" | "turning_point" | "crisis" | "payoff";
    status: "present" | "weak" | "missing";
    note: string;
  }>;
  strengths: string[];
  mainRisks: string[];
  suggestions: ShortDramaSuggestion[];
};

export type ScriptDraftVersion = {
  id: string;
  label: string;
  sourceText: string;
  scriptFormat: ScriptFormat;
  durationMode: DurationMode;
  durationMinutes: number;
  createdAt: string;
};

export type ScriptStudioState = {
  analysis?: ShortDramaScriptAnalysis;
  draftText?: string;
  draftBaseHash?: string;
  draftUpdatedAt?: string;
  versions?: ScriptDraftVersion[];
};

export type Activity = {
  id: string;
  projectSlug?: string;
  kind: "project" | "chunk" | "qa" | "source" | "system";
  title: string;
  detail: string;
  status: "info" | "success" | "warning" | "error";
  createdAt: string;
};

export type StoryProject = {
  id: string;
  slug: string;
  remakeJobId?: string;
  title: string;
  videoTitle?: string;
  sourceUrl: string;
  sourceText: string;
  sourceStatus: "missing" | "ready";
  scriptMode?: ScriptMode;
  scriptFormat?: ScriptFormat;
  durationMode?: DurationMode;
  durationSeconds?: number;
  presetId: StoryPresetId;
  durationMinutes: number;
  sceneDurationSec: number;
  chunkSize: number;
  /** Video/script spoken language; this controls dialogue output and TTS synthesis language. */
  language: string;
  voiceProvider?: VoiceProvider;
  voiceId?: string;
  voiceName?: string;
  /** Catalog/native language of the selected voice profile; it does not set the video language. */
  voiceLanguage?: string;
  contentGenre: string;
  secondaryGenres: string[];
  storySetting: string;
  settingNotes: string;
  visualStyle: string;
  imageStyle: string;
  aspectRatio: string;
  mediaSource?: MediaSource;
  mediaGeneration?: Partial<MediaGenerationSettings>;
  scriptProvider: string;
  scriptModel: string;
  status: ProjectStatus;
  totalScenes: number;
  completedScenes: number;
  totalChunks: number;
  completedChunks: number;
  reviewCount: number;
  aiReviewCount?: number;
  continuityQa?: ContinuityQaReport;
  videoQueue?: VideoQueueState;
  sceneMediaJobs?: SceneMediaJob[];
  render?: RenderState;
  publishingPackage?: ProjectVideoPublishingPackage;
  chunks: ProjectChunk[];
  continuityContext?: ContinuityContext;
  seriesBible?: Record<string, unknown>;
  dramaPlan?: DramaProjectPlan;
  characters?: ProjectCharacter[];
  locations?: ProjectLocation[];
  props?: ProjectProp[];
  scriptStudio?: ScriptStudioState;
  createdAt: string;
  updatedAt: string;
};

export type DramaProjectPlan = {
  videoTitle: string;
  logline: string;
  synopsis: string;
  characters: Array<{ name: string; description: string; imagePrompt: string }>;
  locations: Array<{ name: string; description: string; imagePrompt: string }>;
  props?: Array<{ name: string; category?: PropCategory; scaleNote?: string; description: string; imagePrompt: string }>;
  episodes: Array<{ title: string; summary: string; openingHook: string; turningPoint: string; episodePayoff?: string; endHook: string }>;
  continuityRules: string;
};

export type CreateProjectInput = Pick<StoryProject, "title" | "sourceUrl" | "sourceText" | "presetId" | "durationMinutes" | "chunkSize" | "language" | "contentGenre" | "secondaryGenres" | "storySetting" | "settingNotes" | "visualStyle" | "imageStyle" | "aspectRatio" | "mediaSource" | "voiceProvider" | "voiceId" | "voiceName" | "voiceLanguage"> & Partial<Pick<StoryProject, "scriptMode" | "scriptFormat" | "durationMode" | "durationSeconds" | "mediaGeneration" | "remakeJobId">> & { deferSourceIngest?: boolean; dramaPlan?: DramaProjectPlan };

export type UpdateProjectInput = Partial<Pick<StoryProject, "title" | "sourceUrl" | "sourceText" | "presetId" | "durationMinutes" | "chunkSize" | "language" | "contentGenre" | "secondaryGenres" | "storySetting" | "settingNotes" | "visualStyle" | "imageStyle" | "aspectRatio" | "mediaSource" | "mediaGeneration" | "voiceProvider" | "voiceId" | "voiceName" | "voiceLanguage" | "status" | "scriptMode" | "scriptFormat" | "durationMode" | "durationSeconds" | "dramaPlan">>;

export type StoryAIData = {
  projects: StoryProject[];
  activities: Activity[];
};

export type ProviderSummary = {
  baseUrl: string;
  primaryModel: string;
  fallbackModels: string[];
  reasoningEffort: string;
  serviceTier: string;
  standard: string;
  keyConfigured: boolean;
};

export type WorkspacePayload = {
  projects: StoryProject[];
  activities: Activity[];
  provider: ProviderSummary;
};
