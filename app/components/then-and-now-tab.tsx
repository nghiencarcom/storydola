"use client";

/* eslint-disable @next/next/no-img-element */
import { DEFAULT_MUSE_VIDEO_MODEL_ID, FLOW_IMAGE_MODEL_OPTIONS, MUSE_IMAGE_MODEL_OPTION, MUSE_VIDEO_MODEL_OPTION, NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID, NOVAI_GROK_VIDEO_15_SV22_MODEL_ID, NOVAI_GROK_VIDEO_SV75_MODEL_ID, NOVAI_MINIMAX_H3_FAST_SV20_MODEL_ID, NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID, NOVAI_OMNI_FLASH_SV72_MODEL_ID, NOVAI_THEN_AND_NOW_GROK_SV75_MODEL_LABEL, NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_ID, NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_LABEL, isFlowImageModel, isMuseImageModel, normalizeImageModelId } from "../lib/media-generation-settings";
import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  Film,
  Flower2,
  GripVertical,
  Hammer,
  Home,
  ImagePlus,
  Images,
  Link2,
  LoaderCircle,
  MessageSquareText,
  Pause,
  RefreshCw,
  Sparkles,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Upload,
  Video,
  X,
} from "./then-and-now-icons";
import {
  buildAuthenticatedStaticUrl,
  collectDroppedImageFiles,
  collectDroppedImageUrls,
  copyTextToClipboard,
  createReferenceImageFile,
  createStoredZip,
  getPixVerseQueueSummary,
  fetchTransitionStatuses,
  fetchImageStatuses,
  IMAGE_POLL_INTERVAL_MS,
  TRANSITION_POLL_INTERVAL_MS,
  type PixVerseProviderQueue,
} from "../lib/then-and-now-utils";
import {
  deleteWorkflowFiles,
  getWorkflowFile,
  listWorkflowFileKeys,
  putWorkflowFile,
  summarizeWorkflowSnapshot,
  type ThenAndNowProjectSummary,
} from "../lib/then-and-now-projects";
import "./then-and-now.css";

export type ThenAndNowWorkflowId = "then-and-now" | "then-and-now-2" | "timelapse";

type ImageSide = "then" | "now";

type ImageOutputState = {
  status: string;
  jobId: string;
  jobItemIndex?: number;
  file: File | null;
  fileUrl: string;
  url: string;
  filename: string;
  model?: string;
  error: string;
};

type SourceReference = {
  file: File | null;
  url: string;
  name: string;
  libraryId?: string;
  sourceOutputId?: string;
};

type SourceTarget = {
  id: string;
  file: File | null;
  url: string;
  name: string;
  fileUrl: string;
  timelapseGenerated: boolean;
  timelapseSceneFrame: boolean;
  timelapseEnding: boolean;
  timelapseSequential?: boolean;
  timelapseSequenceWaiting?: boolean;
  libraryId: string;
  reference1SourceOutputId: string;
  reference2: SourceReference | null;
  slotIndex: number;
  then: ImageOutputState;
  now: ImageOutputState;
};

type VideoJobState = {
  status: string;
  jobId: string;
  file?: File | null;
  fileUrl?: string;
  url?: string;
  filename?: string;
  modelLabel?: string;
  createdAt?: string;
  timeoutDeadlineAt?: string;
  displayPhase?: string;
  providerStatusObserved?: boolean;
  providerQueue?: PixVerseProviderQueue | null;
  waitingReason?: string;
  sourceSignature?: string;
  stale?: boolean;
  error?: string;
};

type VideoTransition = {
  key: string;
  kind: "standard" | "cross";
  workflowType: "timelapse" | "then-and-now";
  layoutPairIndex: number;
  fromSource: SourceTarget | null;
  fromSide: ImageSide;
  toSource: SourceTarget | null;
  toSide: ImageSide;
  title: string;
  frameDescription: string;
};

type ImageModelConfig = string | { label?: string };

type ImageStatusResponse = {
  relax_mode_policy?: "unlocked" | "locked_on" | "locked_off" | string;
  models?: Record<string, ImageModelConfig>;
  model_cli_defaults?: Record<string, { credit_cost?: number }>;
  model_resolutions?: Record<string, string[]>;
  model_qualities?: Record<string, string[]>;
  model_detail_levels?: Record<string, string[]>;
  model_aspect_ratios?: Record<string, Record<string, string[]>>;
  prompt_max_length?: number;
  image_quota?: {
    enforced?: boolean;
    available?: number | string | null;
    remaining?: number | string | null;
  };
};

type VideoModelConfig = {
  label?: string;
  qualities?: string[];
  min_duration?: number;
  minDuration?: number;
  max_duration?: number;
  maxDuration?: number;
  prompt_max_length?: number;
  promptMaxLength?: number;
  supports_audio?: boolean;
};

type TransitionStatusResponse = {
  models?: Record<string, VideoModelConfig>;
  prompt_max_length?: number;
};

type LibraryImageItem = {
  id: string;
  kind?: string;
  file_url: string;
  file_name?: string;
  title?: string;
};

type ImagePromptEditorState = {
  key: string;
  sourceId: string;
  side: ImageSide;
  title: string;
};

type VideoPromptEditorState = {
  key: string;
  kind: "standard" | "cross";
  title: string;
};

type ImagePreviewState = {
  url: string;
  alt: string;
};

type PasteTargetState = {
  slotIndex?: number;
  side?: ImageSide;
} | null;

type SerializedOutput = {
  status?: string;
  jobId?: string;
  jobItemIndex?: number;
  fileUrl?: string;
  filename?: string;
  model?: string;
  error?: string;
  fileKey?: string;
};

type SerializedSource = {
  id?: string;
  name?: string;
  fileUrl?: string;
  timelapseGenerated?: boolean;
  timelapseSceneFrame?: boolean;
  timelapseEnding?: boolean;
  timelapseSequential?: boolean;
  timelapseSequenceWaiting?: boolean;
  libraryId?: string;
  reference1SourceOutputId?: string;
  slotIndex?: number;
  fileKey?: string;
  reference2?: {
    name?: string;
    libraryId?: string;
    sourceOutputId?: string;
    fileKey?: string;
  } | null;
  then?: SerializedOutput;
  now?: SerializedOutput;
};

type SerializedVideo = VideoJobState & {
  fileKey?: string;
};

type PersistedWorkflowSnapshot = {
  version?: number;
  sources?: SerializedSource[];
  timelapsePromptJson?: string;
  thenPrompt?: string;
  nowPrompt?: string;
  transitionPrompt?: string;
  crossTransitionPrompt?: string;
  videoPromptOverrides?: Record<string, string>;
  imagePromptOverrides?: Record<string, string>;
  settings?: {
    imageModel?: string;
    imageResolution?: string;
    imageDetail?: string;
    imageAspectRatio?: string;
    imageRelaxMode?: boolean;
    videoModel?: string;
    videoQuality?: string;
    videoDuration?: number;
    videoAudio?: boolean;
    crossTransitionEnabledByPair?: Record<string, boolean>;
    includeNowThenInVideoBatch?: boolean;
    includeThenNowInVideoBatch?: boolean;
    defaultModelSettingsVersion?: number;
    timelapseDefaultDurationVersion?: number;
  };
  videoStates?: Record<string, SerializedVideo>;
};

const DEFAULT_IMAGE_MODELS: Record<string, string> = {
  "kling-image-4.0": "Kling Image 4.0",
  "seedream-5.5": "Seedream 5.5",
  "gpt-image-2.6-flare": "GPT Image 2.6 Flare",
  "gpt-image-2.6-sunburst": "GPT Image 2.6 Sunburst",
  "gpt-image-2.5-flare": "GPT Image 2.5 Flare (Fast)",
  "gpt-image-2.5-sunburst": "GPT Image 2.5 Sunburst (Quality)",
  "gpt-image-2.0": "GPT Image 2.0",
  "gemini-nano-banana-2.1": "Nano Banana 2.1",
  "gemini-3.1-flash": "Nano Banana 2",
  "gemini-3.0": "Nano Banana Pro",
};

const DEFAULT_IMAGE_DETAIL_LEVELS: Record<string, string[]> = {
  "gpt-image-2.6-flare": ["low", "medium", "high", "xhigh", "max"],
  "gpt-image-2.6-sunburst": ["low", "medium", "high", "xhigh", "max"],
  "gpt-image-2.5-flare": ["low", "medium", "high", "xhigh", "max"],
  "gpt-image-2.5-sunburst": ["low", "medium", "high", "xhigh", "max"],
  "gpt-image-2.0": ["low", "medium", "high"],
  "gemini-nano-banana-2.1": ["minimal", "medium", "high"],
};

const DEFAULT_IMAGE_MODEL_ID = "gemini-nano-banana-2.1";
const DEFAULT_VIDEO_MODEL_ID = "pixverse-c1";
const DEFAULT_MODEL_SETTINGS_VERSION = 2;
const TIMELAPSE_DEFAULT_DURATION_VERSION = 1;
const TIMELAPSE_AUDIO_PROMPT = "Sound design: Generate synchronized natural ambience and realistic, scene-specific SFX that match only visible actions. Use appropriate cues such as footsteps, tools, machinery, materials, water, wind, or birds only when they fit the scene. Fade sounds as actions end or workers leave. Keep levels natural; do not add dialogue, narration, music, or sounds for off-screen events.";
const TIMELAPSE_SCENE_AUDIO_PROMPTS = [
  "Sound design: Add subtle, synchronized site SFX for the visible actions: boots on dry soil, measuring tape sliding and survey stakes clicking, then hand tools scraping loose earth. Keep wind and distant birds faint; fade crew sounds by the final frame. No dialogue, narration, or music.",
  "Sound design: Match the visible work with a compact excavator idling and digging, soil tumbling into the truck, truck tires moving on dirt, gravel spreading, and rebar or formwork clinks. Keep machinery realistic and stop each sound when its action ends. No dialogue, narration, or music.",
  "Sound design: Synchronize concrete finishing, footsteps, crane cable and beam movement, controlled metal clanks, and scaffold assembly with the visible work. Keep machinery subdued and stop each cue when work pauses. No dialogue, narration, or music.",
  "Sound design: Add timed SFX for facade tools, roof tiles being placed, scaffold movement, stone coping, and paving taps. Keep sounds natural and tied to visible actions, then fade them as temporary equipment leaves. No dialogue, narration, or music.",
  "Sound design: Add gentle, synchronized SFX for planting, hedge trimming, footsteps, and pool filling; let water flow and small splashes grow as the pool fills. Fade tool and worker sounds as the crew leaves, ending with soft outdoor ambience. No dialogue, narration, or music.",
];

function hasTimelapseAudioDirection(prompt: unknown): boolean {
  return /\b(?:sound design|sound effects|sfx|audio)\s*:/i.test(String(prompt || ""));
}

function buildTimelapsePromptWithAudio(prompt: unknown, maxLength: number): string {
  const instruction = TIMELAPSE_AUDIO_PROMPT;
  const limit = Math.max(instruction.length, Number(maxLength) || 5000);
  const rawPrompt = String(prompt || "").trim();
  if (hasTimelapseAudioDirection(rawPrompt)) return rawPrompt.slice(0, limit);
  const basePrompt = rawPrompt;
  const promptBudget = Math.max(0, limit - instruction.length - (basePrompt ? 2 : 0));
  const shortenedPrompt = basePrompt.slice(0, promptBudget).trimEnd();
  return shortenedPrompt ? `${shortenedPrompt}\n\n${instruction}` : instruction.slice(0, limit);
}

const DEFAULT_VIDEO_MODELS: Record<string, VideoModelConfig> = {
  v6: { label: "PixVerse v6", qualities: ["720p", "1080p"], min_duration: 1, max_duration: 15, supports_audio: true },
  "pixverse-c1": { label: "PixVerse C1", qualities: ["720p", "1080p"], min_duration: 1, max_duration: 15, supports_audio: true },
  "minimax-h3": { label: "MiniMax H3", qualities: ["768p"], min_duration: 5, max_duration: 15, supports_audio: false },
  "wan-3.0": { label: "Wan 3.0", qualities: ["720p"], min_duration: 2, max_duration: 30, supports_audio: true },
  "seedance-2.0-fast": { label: "Seedance 2.0 Fast", qualities: ["720p"], min_duration: 4, max_duration: 15, supports_audio: true },
};

const IMAGE_EXTENSIONS = /\.(?:png|jpe?g|webp|avif|gif|bmp)$/i;
const TRANSITION_IMAGE_EXTENSIONS = /\.(?:png|jpe?g|webp|avif)$/i;
const SOURCE_IMAGE_MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/pjpeg": ".jpg",
  "image/png": ".png",
  "image/x-png": ".png",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/gif": ".gif",
  "image/bmp": ".bmp",
  "image/x-ms-bmp": ".bmp",
};
const IMAGE_ASPECT_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "2:1", "1:2", "21:9", "4:5", "5:4", "1:4", "4:1", "1:8", "8:1", "auto"];
const FIXED_ASPECT_IMAGE_MODELS = new Set([
  "gpt-image-2.6-flare",
  "gpt-image-2.6-sunburst",
  "gpt-image-2.5-flare",
  "gpt-image-2.5-sunburst",
  "gpt-image-2.0",
]);
const OFF_PEAK_VIDEO_MODELS = new Set(["v6", "pixverse-c1"]);
const THEN_AND_NOW_AUDIO_TOGGLE_VIDEO_MODELS = new Set(["v6", "pixverse-c1"]);
const HIDDEN_VIDEO_MODEL_IDS = new Set(["kling-4.0", "minimax-h3", "wan-3.0"]);
const THEN_AND_NOW_HIDDEN_VIDEO_MODEL_IDS = new Set([
  "seedance-2.0-fast",
  "seedance-2.5",
  "seedance-2.0-standard",
  "seedance-2.0-mini",
]);
const HIDDEN_VIDEO_QUALITIES = new Set(["360p", "480p", "540p"]);

function isVideoModelHiddenForWorkflow(modelId: string, config: VideoModelConfig | null | undefined, isTimelapse: boolean): boolean {
  const normalizedId = String(modelId || "").trim().toLowerCase();
  if (HIDDEN_VIDEO_MODEL_IDS.has(normalizedId)) return true;
  if (!isTimelapse) {
    if (THEN_AND_NOW_HIDDEN_VIDEO_MODEL_IDS.has(normalizedId)) return true;
    if (normalizedId.startsWith("seedance")) return true;
    if (/seedance/i.test(String(config?.label || ""))) return true;
  }
  return false;
}

const ACTIVE_JOB_STATES = new Set(["queued", "running"]);
const DEFAULT_PAIR_COUNT = 30;
const WORKFLOW_STORAGE_KEY = "storyai:then-and-now:v1";
const WORKFLOW_DATABASE_NAME = "storyai-then-and-now";

function isStoredFile(value: unknown): value is Blob {
  return typeof Blob !== "undefined" && value instanceof Blob;
}

function createId(prefix = "then-now"): string {
  const randomPart = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${randomPart}`;
}

const MAX_JSON_UPLOAD_BYTES = 48 * 1024 * 1024;

async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const data = (await response.json()) as { detail?: unknown; error?: unknown; message?: unknown };
    if (typeof data?.detail === "string" && data.detail.trim()) return data.detail;
    if (data?.detail) return JSON.stringify(data.detail);
    if (typeof data?.error === "string" && data.error.trim()) return data.error;
    if (typeof data?.message === "string" && data.message.trim()) return data.message;
  } catch {
    // Use status-aware fallbacks for non-JSON API errors.
  }
  if (response.status === 401) {
    return "API key MaiVideo không hợp lệ hoặc phiên đăng nhập đã hết hạn. Vui lòng kiểm tra mục Cài đặt hoặc đăng nhập lại StoryAI.";
  }
  if (response.status === 413) {
    return "Dung lượng ảnh tải lên vượt quá giới hạn cho phép.";
  }
  if (response.status === 429) {
    return "Hệ thống đang quá tải hoặc đạt giới hạn hàng đợi. Vui lòng thử lại sau.";
  }
  if (response.status === 502) {
    return "Không thể kết nối máy chủ MaiVideo. Vui lòng thử lại.";
  }
  if (response.status === 504) {
    return "Máy chủ MaiVideo phản hồi quá thời gian chờ. Vui lòng thử lại.";
  }
  return response.status ? `${fallback} (HTTP ${response.status})` : fallback;
}

function isNetworkFetchError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  const message = error instanceof Error ? error.message : String(error || "");
  return /failed to fetch|load failed|networkerror|network request failed/i.test(message);
}

function formatNetworkFetchError(error: unknown, fallback: string): string {
  if (isNetworkFetchError(error)) {
    return "Không kết nối được tới StoryAI để gửi yêu cầu tạo ảnh/video (lỗi mạng hoặc kết nối bị ngắt). Hãy kiểm tra StoryAI đang chạy và thử lại.";
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result.startsWith("data:")) {
        resolve(reader.result);
      } else {
        reject(new Error(`Không đọc được dữ liệu ảnh ${file.name || "tham chiếu"}.`));
      }
    };
    reader.onerror = () => reject(reader.error || new Error(`Không đọc được dữ liệu ảnh ${file.name || "tham chiếu"}.`));
    reader.readAsDataURL(file);
  });
}

async function postThenAndNowUpload(
  url: string,
  jsonPayload: Record<string, unknown> | null,
  buildFormData: () => FormData,
  rawByteSize: number,
): Promise<Response> {
  const canUseJson = Boolean(jsonPayload) && rawByteSize <= MAX_JSON_UPLOAD_BYTES;
  const sendJson = () => fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(jsonPayload),
  });
  const sendFormData = () => fetch(url, {
    method: "POST",
    body: buildFormData(),
  });

  if (canUseJson) {
    try {
      return await sendJson();
    } catch (error) {
      if (!isNetworkFetchError(error)) throw error;
      await new Promise((resolve) => window.setTimeout(resolve, 600));
      return await sendFormData();
    }
  }

  try {
    return await sendFormData();
  } catch (error) {
    if (!isNetworkFetchError(error)) throw error;
    await new Promise((resolve) => window.setTimeout(resolve, 600));
    return await sendFormData();
  }
}

function isImageFile(file: File | null | undefined): file is File {
  if (!file) return false;
  const mimeType = String(file.type || "").toLowerCase().split(";")[0].trim();
  if (mimeType && mimeType !== "application/octet-stream" && !SOURCE_IMAGE_MIME_EXTENSIONS[mimeType]) return false;
  return Boolean(SOURCE_IMAGE_MIME_EXTENSIONS[mimeType] || IMAGE_EXTENSIONS.test(file.name || ""));
}

function normalizeSourceImageFile(file: File | null | undefined): File | null {
  if (!isImageFile(file)) return null;
  if (IMAGE_EXTENSIONS.test(file.name || "")) return file;
  const mimeType = String(file.type || "").toLowerCase().split(";")[0].trim();
  const extension = SOURCE_IMAGE_MIME_EXTENSIONS[mimeType];
  if (!extension || typeof File === "undefined") return null;
  const baseName = String(file.name || "source-image").replace(/\.[^./\\]+$/, "").trim() || "source-image";
  return new File([file], `${baseName}${extension}`, {
    type: mimeType,
    lastModified: file.lastModified || Date.now(),
  });
}

function normalizeTransitionImageFile(file: File | null | undefined): File | null {
  if (!file || !isImageFile(file)) return null;
  if (TRANSITION_IMAGE_EXTENSIONS.test(file.name || "")) return file;
  const rawMime = String(file.type || "").toLowerCase().split(";", 1)[0].trim();
  const normalizedMime = rawMime === "image/jpg" || rawMime === "image/pjpeg"
    ? "image/jpeg"
    : rawMime === "image/x-png"
      ? "image/png"
      : rawMime;
  const mimeExtensions: Record<string, string> = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/avif": ".avif",
  };
  const extension = mimeExtensions[normalizedMime];
  if (!extension || typeof File === "undefined") return null;
  const baseName = String(file.name || "then-now-output").replace(/\.[^./\\]+$/, "").trim() || "then-now-output";
  return new File([file], `${baseName}${extension}`, {
    type: normalizedMime,
    lastModified: file.lastModified || Date.now(),
  });
}

function mediaFileFromBlob(blob: Blob, filename: string): File {
  const mimeType = blob.type || (IMAGE_EXTENSIONS.test(filename) ? "image/png" : "application/octet-stream");
  return new File([blob], filename || `then-now-${Date.now()}`, { type: mimeType, lastModified: Date.now() });
}

function crossTransitionKey(pairIndex: number): string {
  return `cross:${pairIndex + 1}:${pairIndex + 2}`;
}

function transitionPromptKey(transition: Pick<VideoTransition, "kind" | "key" | "layoutPairIndex"> | null | undefined): string {
  return transition?.kind === "cross"
    ? transition.key
    : `standard:${Number(transition?.layoutPairIndex) || 0}`;
}

function timelapseImageLabel(slotIndex: number): string {
  return slotIndex === 0 ? "Then 1" : `Now ${slotIndex}`;
}

function timelapseTransitionLabel(transitionIndex: number): string {
  return transitionIndex === 0
    ? "Then 1 → Now 1"
    : `Now ${transitionIndex} → Now ${transitionIndex + 1}`;
}

function imagePromptKey(sourceId: string | undefined, side: ImageSide): string {
  return `${sourceId || ""}:${side}`;
}

function transitionSourceSignature(transition: VideoTransition | null | undefined): string {
  if (!transition?.fromSource || !transition?.toSource) return "";
  return `${transition.fromSource.id}:${transition.fromSide}::${transition.toSource.id}:${transition.toSide}`;
}

function transitionFilename(transition: VideoTransition | null | undefined): string {
  if (transition?.workflowType === "timelapse") {
    const fromImage = transition.layoutPairIndex * 2 + (transition.kind === "cross" ? 2 : 1);
    return `timelapse-image-${fromImage}-to-${fromImage + 1}.mp4`;
  }
  if (transition?.kind === "cross") {
    return `then-and-now-cross-${transition.layoutPairIndex * 2 + 2}-${transition.layoutPairIndex * 2 + 3}.mp4`;
  }
  return `then-and-now-pair-${(transition?.layoutPairIndex ?? 0) + 1}.mp4`;
}

function hasMinimumSourceReference(source: SourceTarget | null | undefined): boolean {
  return Boolean(source?.file);
}

function sourceReferenceCount(source: SourceTarget | null | undefined): number {
  return Number(Boolean(source?.file)) + Number(Boolean(source?.reference2?.file));
}

function createEmptyImageOutput(): ImageOutputState {
  return { status: "idle", jobId: "", file: null, fileUrl: "", url: "", filename: "", error: "" };
}

const TIMELAPSE_CONSTRUCTION_PROMPT_JSON = JSON.stringify({
  continuity: "Locked wide-angle exterior tripod camera, identical horizon line, unchanged surrounding mountains, tree line, and plot boundaries. Construction must advance in realistic engineering sequence. Temporary equipment, scaffoldings, and workers must physically pack up and leave before the final frame if absent from the target frame. No sudden pop-ins, no camera drift, no morphing, no text.",
  scenes: [
    {
      name: "Then 1 → Now 1 · Khảo sát & Đào móng sơ bộ",
      video_prompt: "Create a 10-second construction time-lapse starting on Then 1 and ending on Now 1. From 0s to 3s, surveyors in orange vests stake guide strings across the cleared lot. From 3s to 8s, workers use small trenchers and hand shovels to dig shallow perimeter trenches along the Villa footprint. Earth is piled neatly into wheelbarrows. From 8s to 10s, strings are tightened, tools set down, matching the exact soil layout in Now 1. Sound design: Surveyor tripods clicking into dirt, guide tape snapping, metal shovels slicing dry soil and dumping earth; faint distant birds and dry wind. No background music, no talking, no narration.",
    },
    {
      name: "Now 1 → Now 2 · Đào móng sâu & Đổ giằng bê tông",
      video_prompt: "Create a 10-second locked-camera construction time-lapse from Now 1 to Now 2. From 0s to 4s, a compact yellow excavator carves out the central pool basin and foundation trenches while a small dump truck carries soil away in cycles. From 4s to 8s, workers tie steel rebar cages and assemble wooden formwork along the footing lines. From 8s to 10s, gravel is compacted and trench lines settle cleanly into Now 2. Sound design: Diesel engine hum of small excavator digging, hydraulic whines, rocky soil tumbling into truck bed, metallic clinks of tying rebar. No background music, no dialogue, no voiceover.",
    },
    {
      name: "Now 2 → Now 3 · Dựng cột & Khung kết cấu",
      video_prompt: "Create a 10-second fixed-camera time-lapse from Now 2 to Now 3. From 0s to 4s, concrete foundation curing wraps up and timber forms are stripped. From 4s to 8s, modular scaffolding rises and structural columns are erected bay by bay along the villa front and colonnade wings. Crossbeams are hoisted and secured in place. From 8s to 10s, cranes retract, leaving the unfinished structural skeleton matching Now 3. Sound design: Scaffolding pipes clanking and clamps tightening, electric impact wrench whines, heavy timber beam placements, solid concrete echoes. No background music, no speech, no singing.",
    },
    {
      name: "Now 3 → Now 4 · Xây tường, lợp mái & Ốp viền hồ bơi",
      video_prompt: "Create a 10-second construction time-lapse from Now 3 to Now 4 with static framing. From 0s to 4s, masons lay cream-colored exterior wall blocks and install classical window surrounds. From 4s to 8s, roofers fasten terracotta tiles across the pitched roofs in neat courses, while pool workers lay pale coping stones around the pool rim. From 8s to 10s, exterior scaffolding is disassembled from the top down, revealing the roof and facade in Now 4. Sound design: Trowels laying mortar, brick tapping, terracotta roof tiles sliding and stacking, scaffolding clips releasing; breezy open site atmosphere. No background music, no narration.",
    },
    {
      name: "Now 4 → Now 5 · Cảnh quan, cấp nước hồ bơi & Hoàn thiện",
      video_prompt: "Create a 10-second locked-off time-lapse from Now 4 to Now 5. From 0s to 4s, final paving stones are laid, and the central stone sculpture is hoisted onto its pedestal. From 4s to 8s, landscape gardeners plant manicured hedges and palm trees along both borders; pool valves open and clear blue water fills the pool basin progressively with natural reflections forming. From 8s to 10s, workers gather tools and depart, leaving the pristine luxury estate basking under calm afternoon sun in Now 5. Sound design: Rakes leveling garden mulch, stone slabs clicking into place, refreshing rush of water filling the pool basin, ending with gentle water ripples and calm garden breeze. No background music, no human dialogue, no voiceover.",
    },
  ],
}, null, 2);

const TIMELAPSE_RENOVATION_PROMPT_JSON = JSON.stringify({
  continuity: "Locked-off interior tripod camera with fixed focal length, identical perspective, unchanged window placement, ceiling height, and room boundaries. Treat the supplied Then/Now pair as the absolute source of truth. Every transition must show continuous physical work in chronological stages. No camera panning, no zoom, no cross-dissolve fading, no morphing, no text, and no watermarks. End frame must stabilize and perfectly match the target image.",
  scenes: [
    {
      name: "Then 1 → Now 1 · Tháo dỡ & Dọn xà bần",
      video_prompt: "Create a 10-second interior renovation time-lapse from Then 1 to Now 1. From 0s to 3s, workers in safety gear enter and begin dismantling the decayed furniture, peeling wall panels, and broken fixtures shown in Then 1. From 3s to 7s, debris, loose plaster, and damaged flooring are broken down and shoveled into bags and wheeled out through the doorway. From 7s to 10s, dust settles, temporary tools leave, revealing the stripped, clean bare concrete and brick shell matching Now 1. Sound design: Synchronized foley of crowbars prying wood, plaster crumbling, shovel scraping concrete floor, and heavy debris bags dragging; subtle echo inside an empty room; fade sounds as workers exit. No background music, no talking, no narration.",
    },
    {
      name: "Now 1 → Now 2 · Xây thô, đi dây điện & Trát phẳng",
      video_prompt: "Create a 10-second renovation time-lapse from Now 1 to Now 2. From 0s to 3s, electricians and masons lay electrical conduits and wall chases. From 3s to 7s, smooth grey cement plaster is applied across the exposed brickwork, leveling the walls and ceiling in crisp even coats. From 7s to 10s, surface troweling finishes, scaffolding is packed away, leaving freshly rendered walls and clean recessed electrical boxes exactly as in Now 2. Sound design: Crisp scraping of metal trowels on wet mortar, occasional hammer taps on masonry, tape measure clicks, and soft footstep scuffs; natural room reverb. No background music, no speech, no singing.",
    },
    {
      name: "Now 2 → Now 3 · Sơn bả, lát sàn & Trần thạch cao",
      video_prompt: "Create a 10-second time-lapse from Now 2 to Now 3 with static camera framing. From 0s to 4s, painters rapidly roll warm off-white primer and paint across the walls and ceiling; at the same time, flooring specialists click warm oak laminate planks into place across the subfloor row by row. From 4s to 8s, recessed warm LED spotlights and flush baseboards are installed. From 8s to 10s, dust sheets are removed and the floor is swept clean, settling precisely on the pristine empty room in Now 3. Sound design: Paint roller suction sounds on drywall, wood planks clicking and rubber mallet tapping on flooring, ladder shifting squeaks; quiet room tone. No background music, no dialogue, no voiceover.",
    },
    {
      name: "Now 3 → Now 4 · Lắp đặt nội thất & Decor hoàn thiện",
      video_prompt: "Create a 10-second locked-camera time-lapse from Now 3 to Now 4. From 0s to 4s, delivery workers carefully bring in the contemporary modular sofa, coffee table, and media console piece by piece. From 4s to 8s, wall art is hung, sheer curtains are slid onto the rods, indoor potted plants are positioned, and soft furnishings are fluffed. From 8s to 10s, all personnel exit, sunlight shifts naturally through the window, revealing the warm, luxurious styled living room matching Now 4. Sound design: Soft fabric rustles, gentle thuds of furniture feet resting on wooden floors, curtain rings sliding across metal rod, followed by serene indoor breeze and distant bird chirps. No background music, no talking, no narration.",
    },
  ],
}, null, 2);

const TIMELAPSE_CLEANING_PROMPT_JSON = JSON.stringify({
  continuity: "Completely fixed tripod camera, identical lighting angle, unchanged architecture and structural boundaries. Animate only physical cleaning, waste removal, scrubbing, and pressure washing. No morphing, no dissolve blurs, no object warping. All discarded trash must be physically picked up and hauled away. Cleaned surfaces must be revealed progressively underneath dirt.",
  scenes: [
    {
      name: "Then 1 → Now 1 · Thu gom rác thải & Phế liệu",
      video_prompt: "Create a 10-second time-lapse from Then 1 to Now 1. From 0s to 3s, cleaners wearing heavy gloves and boots begin bagging loose plastic bottles, trash heaps, and rotten debris scattered across the ground. From 3s to 7s, large bulk items and broken timber are carried out by hand; heavy rakes and brooms sweep loose dirt into piles. From 7s to 10s, trash bins and bags are loaded away, leaving the bare concrete pavement covered only in dark dirt stains, matching Now 1. Sound design: Crinkling heavy-duty plastic garbage bags, brittle debris breaking, broom bristles sweeping gritty dirt, wheelbarrow rolling on gravel. No background music, no human voices, no voiceover.",
    },
    {
      name: "Now 1 → Now 2 · Xịt rửa áp lực cao & Tẩy ố bám",
      video_prompt: "Create a 10-second locked-off time-lapse from Now 1 to Now 2. From 0s to 3s, soapy foam is sprayed across the stained ground. From 3s to 8s, a high-pressure washer nozzle sweeps systematically back and forth in overlapping stripes, blasting away black algae, moss, and caked grease, revealing clean pale stone pavers in satisfying crisp lines. Water runoff drains away continuously. From 8s to 10s, spray wand turns off and standing water recedes, matching Now 2. Sound design: Powerful, consistent hiss and hum of high-pressure water blasting pavement, water splashing and draining, crisp wet scrubbing textures. No background music, no narration, no dialogue.",
    },
    {
      name: "Now 2 → Now 3 · Sấy khô, đánh bóng & Hoàn trả sạch tinh",
      video_prompt: "Create a 10-second fixed-camera time-lapse from Now 2 to Now 3. From 0s to 4s, squeegees push the last water puddles into drains, and an industrial air blower dries the pavers. From 4s to 8s, surface sealant or polishing wax is evenly buffed onto the floor with a motorized buffer, enhancing the natural stone luster. From 8s to 10s, equipment is packed away, leaving a spotless, dry, reflective, pristine patio under bright daylight matching Now 3. Sound design: Rubber squeegee gliding on wet stone, low mechanical hum of floor buffer, drying air hiss, transitioning into calm outdoor breeze and soft leaves rustling. No background music, no speech.",
    },
  ],
}, null, 2);

const TIMELAPSE_BOTANICAL_PROMPT_JSON = JSON.stringify({
  continuity: "Macro locked camera, shallow depth of field, consistent soft natural studio or greenhouse lighting. Preserve unchanged soil pot, stem base, and background bokeh. Growth must be organic, steady, and continuous with natural phototropic micro-movements. No sudden pop-up leaves, no morphing, no artificial shaking.",
  scenes: [
    {
      name: "Then 1 → Now 1 · Hạt nảy mầm vươn chồi non",
      video_prompt: "Create a 10-second botanical time-lapse from Then 1 to Now 1. From 0s to 3s, moist dark soil gently cracks and heaves as a curved pale-green shoot forces its way upward. From 3s to 7s, the seedling straightens, sheds its seed coat, and slowly spreads its first two vibrant cotyledon leaves toward the light with subtle natural swaying. From 7s to 10s, the tiny stem thickens and stands proud, exactly matching Now 1. Sound design: Ultra-subtle, organic soil shifting and crumbling, tiny moisture droplet clicks, faint whisper of morning breeze. No background music, no synthetic tones, no voices.",
    },
    {
      name: "Now 1 → Now 2 · Phát triển thân nhánh & Tán lá",
      video_prompt: "Create a 10-second plant growth time-lapse from Now 1 to Now 2 with a locked macro lens. From 0s to 5s, the central stem elongates upward; new leaf nodes unfurl systematically, expanding from small curled spears into broad, ribbed emerald leaves that gently pulse with life. From 5s to 10s, the plant develops sturdy side branches and rich foliage density, settling cleanly on the robust vegetative specimen in Now 2. Sound design: Soft organic leaf unfurling rustles, subtle cellular growth creaks, faint drops of mist falling on soil, peaceful nature ambience. No background music, no speech, no narration.",
    },
    {
      name: "Now 2 → Now 3 · Nụ bung nở thành hoa rực rỡ",
      video_prompt: "Create a 10-second locked-off botanical time-lapse from Now 2 to Now 3. From 0s to 3s, the green sepals at the stem tip pull back as the tightly wrapped flower bud swells. From 3s to 8s, velvety petals peel outward in an elegant, continuous spiral dance, gradually revealing golden stamens and pollen in the center. From 8s to 10s, the fully opened bloom gently settles under gentle sunlight, matching Now 3 precisely. Sound design: Delicate, crisp petal movement textures, soft botanical expansion sounds, distant garden bird song and gentle outdoor air. No background music, no human audio, no voiceover.",
    },
  ],
}, null, 2);

const TIMELAPSE_CRAFTING_PROMPT_JSON = JSON.stringify({
  continuity: "Fixed workshop workbench camera, locked tripod framing, identical background tools and ambient workshop lighting. The material block remains firmly clamped in the same coordinate position. Waste chips and dust fall down naturally onto the table. Crafting actions must look physically plausible and progressive. No cross-dissolve, no morphing.",
  scenes: [
    {
      name: "Then 1 → Now 1 · Cắt gọt định hình khối thô",
      video_prompt: "Create a 10-second artisan woodworking time-lapse from Then 1 to Now 1. From 0s to 4s, an artisan wearing leather apron marks chalk reference lines across the raw timber block from Then 1. From 4s to 8s, mallet and heavy gouge chisel strike rhythmically, cutting away large wood chunks and shaping the block into broad anatomical contours. Shavings accumulate on the bench. From 8s to 10s, large tools rest, revealing the rough-hewn sculpture silhouette matching Now 1. Sound design: Sharp wooden mallet striking chisel handle, crisp wood splintering and chopping, solid timber chunks dropping onto wooden workbench; warm workshop room acoustic. No background music, no dialogue, no voiceover.",
    },
    {
      name: "Now 1 → Now 2 · Chạm khắc đường nét chi tiết",
      video_prompt: "Create a 10-second woodworking time-lapse from Now 1 to Now 2 with a stationary camera. From 0s to 5s, fine carving knives and curved gouges shave away delicate curled ribbons of wood, etching expressive facial curves, flowing drapery, and intricate textures into the figure. Fine sawdust dusts the hands and tabletop. From 5s to 10s, the carver brushes away the dust with a soft brush, showcasing the crisp detailed contours matching Now 2. Sound design: Delicate, rhythmic scraping and slicing of sharp steel through dense woodgrain, soft dust dusting brush strokes, carver's steady breath. No background music, no speech, no singing.",
    },
    {
      name: "Now 2 → Now 3 · Chà nhám, phủ dầu bóng & Hoàn tác",
      video_prompt: "Create a 10-second locked-camera time-lapse from Now 2 to Now 3. From 0s to 4s, sanding blocks with progressively finer grit smooth every facet of the carving, removing knife marks into silky perfection. From 4s to 8s, a natural linseed oil or wax is rubbed onto the surface with a cotton cloth, instantly deepening the rich amber wood grain and giving it a soft satin sheen. From 8s to 10s, the cloth and tools are set aside, leaving the finished masterpiece gleaming under warm spotlight matching Now 3. Sound design: Fine sandpaper rhythmic abrasive friction, soft cloth buffing wood, quiet wooden table squeaks, ending in serene quiet ambience. No background music, no voiceover, no narration.",
    },
  ],
}, null, 2);

const TIMELAPSE_PRESET_TEMPLATES = [
  {
    id: "construction",
    title: "Xây dựng kiến trúc",
    subtitle: "5 Transition · Khảo sát, móng, kết cấu, bàn giao",
    badge: "5 Cặp",
    icon: Building2,
    iconWrapClass: "border-blue-200 bg-blue-50 text-blue-700",
    json: TIMELAPSE_CONSTRUCTION_PROMPT_JSON,
  },
  {
    id: "renovation",
    title: "Cải tạo nội thất",
    subtitle: "4 Transition · Tháo dỡ, xây thô, lát sàn, decor",
    badge: "4 Cặp",
    icon: Home,
    iconWrapClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
    json: TIMELAPSE_RENOVATION_PROMPT_JSON,
  },
  {
    id: "cleaning",
    title: "Dọn dẹp & Tẩy rửa",
    subtitle: "3 Transition · Gom rác, xịt áp lực cao, bóng loáng",
    badge: "3 Cặp",
    icon: Sparkles,
    iconWrapClass: "border-amber-200 bg-amber-50 text-amber-700",
    json: TIMELAPSE_CLEANING_PROMPT_JSON,
  },
  {
    id: "botanical",
    title: "Cây lớn & Hoa nở",
    subtitle: "3 Transition · Nảy mầm, phát triển thân lá, bung nở",
    badge: "3 Cặp",
    icon: Flower2,
    iconWrapClass: "border-rose-200 bg-rose-50 text-rose-700",
    json: TIMELAPSE_BOTANICAL_PROMPT_JSON,
  },
  {
    id: "crafting",
    title: "Điêu khắc thủ công",
    subtitle: "3 Transition · Khối thô, chạm khắc tinh xảo, phủ bóng",
    badge: "3 Cặp",
    icon: Hammer,
    iconWrapClass: "border-indigo-200 bg-indigo-50 text-indigo-700",
    json: TIMELAPSE_CRAFTING_PROMPT_JSON,
  },
];

const DEFAULT_TIMELAPSE_PROMPT_JSON = TIMELAPSE_CONSTRUCTION_PROMPT_JSON;

function parseTimelapsePromptPlan(rawValue: string, videoPromptMaxLength: number, maxScenes: number) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(rawValue || ""));
  } catch {
    return { continuity: "", scenes: [] as Array<{ name: string; videoPrompt: string }>, error: "JSON chưa đúng định dạng." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { continuity: "", scenes: [] as Array<{ name: string; videoPrompt: string }>, error: "JSON cần là object có trường scenes." };
  }
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.scenes) || !obj.scenes.length) {
    return { continuity: "", scenes: [] as Array<{ name: string; videoPrompt: string }>, error: "Thêm ít nhất một mục vào mảng scenes." };
  }
  if (obj.scenes.length > maxScenes) {
    return { continuity: "", scenes: [] as Array<{ name: string; videoPrompt: string }>, error: `Tối đa ${maxScenes} cặp prompt trong một workflow.` };
  }
  const continuity = String(obj.continuity || obj.global_prompt || "").trim();
  const scenes = obj.scenes.map((scene, index) => {
    const record = scene && typeof scene === "object" ? (scene as Record<string, unknown>) : null;
    const videoPrompt = String(record?.video_prompt || record?.videoPrompt || "").trim();
    const name = String(record?.name || record?.title || "").trim();
    return { name: name || `Transition ${index + 1}`, videoPrompt };
  });
  const missingVideoPromptIndex = scenes.findIndex((scene) => !scene.videoPrompt);
  if (missingVideoPromptIndex >= 0) {
    return { continuity, scenes, error: `Mục scenes số ${missingVideoPromptIndex + 1} chưa có video_prompt.` };
  }
  const tooLongVideoIndex = scenes.findIndex((scene) => [continuity, scene.videoPrompt].filter(Boolean).join("\n\n").length > videoPromptMaxLength);
  if (tooLongVideoIndex >= 0) {
    return { continuity, scenes, error: `video_prompt ở mục ${tooLongVideoIndex + 1} vượt giới hạn ${videoPromptMaxLength.toLocaleString("vi-VN")} ký tự.` };
  }
  return { continuity, scenes, error: "" };
}

function migrateTimelapsePromptJson(rawValue: string): { value: string; migrated: boolean } {
  try {
    const parsed = JSON.parse(String(rawValue || "")) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.scenes)) {
      return { value: String(rawValue || ""), migrated: false };
    }
    let migrated = false;
    const legacyAudioPrompt = String(parsed.audio_prompt || parsed.audioPrompt || "").trim();
    const isDefaultSample = String(parsed.continuity || parsed.global_prompt || "")
      .startsWith("Treat each supplied Then/Now image pair as the visual source of truth.");
    if (Object.prototype.hasOwnProperty.call(parsed, "audio_prompt") || Object.prototype.hasOwnProperty.call(parsed, "audioPrompt")) {
      delete parsed.audio_prompt;
      delete parsed.audioPrompt;
      migrated = true;
    }
    parsed.scenes = parsed.scenes.map((scene, index) => {
      if (typeof scene === "string" && scene.trim()) {
        migrated = true;
        const sceneName = `Scene ${index + 1}`;
        const visualPrompt = `Create a continuous construction time-lapse from the supplied first frame to the supplied final frame for ${sceneName}. Show the construction progress described here: ${scene.trim()}. Keep the camera fixed, preserve the site and perspective, show workers and machinery moving naturally, and end exactly on the supplied final frame.`;
        const audioPrompt = (isDefaultSample && TIMELAPSE_SCENE_AUDIO_PROMPTS[index])
          || legacyAudioPrompt
          || TIMELAPSE_AUDIO_PROMPT;
        const videoPrompt = hasTimelapseAudioDirection(visualPrompt) ? visualPrompt : `${visualPrompt} ${audioPrompt}`;
        return { name: sceneName, video_prompt: videoPrompt };
      }
      if (!scene || typeof scene !== "object" || Array.isArray(scene)) return scene;
      const record = scene as Record<string, unknown>;
      const existingVideoPrompt = String(record.video_prompt || record.videoPrompt || "").trim();
      const sceneName = String(record.name || record.title || `Cặp ${index + 1}`);
      const legacyImagePrompt = String(record.image_prompt || record.imagePrompt || record.prompt || "").trim();
      if (!existingVideoPrompt && !legacyImagePrompt) return scene;
      const visualPrompt = existingVideoPrompt || `Create a continuous construction time-lapse from the supplied first frame to the supplied final frame for stage “${sceneName}”. Show the construction progress described here: ${legacyImagePrompt}. Keep the camera fixed, preserve the site and perspective, show workers and machinery moving naturally, and end exactly on the supplied final frame.`;
      const audioPrompt = (isDefaultSample && TIMELAPSE_SCENE_AUDIO_PROMPTS[index])
        || legacyAudioPrompt
        || TIMELAPSE_AUDIO_PROMPT;
      const videoPrompt = hasTimelapseAudioDirection(visualPrompt) ? visualPrompt : `${visualPrompt} ${audioPrompt}`;
      const nextScene = { name: sceneName, video_prompt: videoPrompt };
      if (JSON.stringify(nextScene) !== JSON.stringify(scene)) migrated = true;
      return nextScene;
    });
    return { value: JSON.stringify(parsed, null, 2), migrated };
  } catch {
    return { value: String(rawValue || ""), migrated: false };
  }
}

function createSourceTarget(reference: SourceReference & { sourceOutputId?: string }, slotIndex: number): SourceTarget {
  return {
    id: createId("source"),
    file: reference.file,
    url: reference.url,
    name: reference.name,
    fileUrl: "",
    timelapseGenerated: false,
    timelapseSceneFrame: false,
    timelapseEnding: false,
    libraryId: reference.libraryId || "",
    reference1SourceOutputId: reference.sourceOutputId || "",
    reference2: null,
    slotIndex,
    then: createEmptyImageOutput(),
    now: createEmptyImageOutput(),
  };
}

function statusLabel(status: string | undefined): string {
  if (status === "queued") return "Đang chờ";
  if (status === "running") return "Đang tạo";
  if (status === "done") return "Hoàn thành";
  if (status === "error") return "Cần xử lý";
  if (status === "canceled" || status === "cancelled") return "Đã tạm dừng";
  if (status === "uploaded") return "Đã upload";
  if (status === "selected") return "Từ thư viện";
  return "Chưa tạo";
}

function statusClass(status: string | undefined): string {
  if (status === "done" || status === "uploaded" || status === "selected") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "error") return "border-red-200 bg-red-50 text-red-700";
  if (status === "canceled" || status === "cancelled") return "border-amber-200 bg-amber-50 text-amber-800";
  if (status && ACTIVE_JOB_STATES.has(status)) return "border-blue-200 bg-blue-50 text-blue-700";
  return "border-neutral-200 bg-neutral-100 text-neutral-500";
}

function fileFromResult(output: ImageOutputState | null | undefined): File | null {
  if (typeof File !== "undefined" && output?.file instanceof File) return output.file;
  return null;
}

function sanitizeUserScope(rawUserId: unknown): string {
  const cleaned = String(rawUserId || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return cleaned || "guest";
}

export type ThenAndNowTabProps = {
  API_BASE?: string;
  activeTab: ThenAndNowWorkflowId;
  referenceCount?: number;
  workflowId?: ThenAndNowWorkflowId;
  storageKeyOverride?: string;
  databaseNameOverride?: string;
  userScopeOverride?: string;
  projectTitle?: string;
  projectHeaderSlot?: React.ReactNode;
  onSnapshotSaved?: (summary: ThenAndNowProjectSummary) => void;
};

export default function ThenAndNowTab({
  API_BASE = "/api/maivideo/then-and-now",
  activeTab,
  referenceCount = 1,
  workflowId = "then-and-now",
  storageKeyOverride,
  databaseNameOverride,
  userScopeOverride,
  projectTitle,
  projectHeaderSlot,
  onSnapshotSaved,
}: ThenAndNowTabProps) {
  const isTimelapse = workflowId === "timelapse";
  const maxReferenceCount = isTimelapse ? 1 : referenceCount > 1 ? 2 : 1;
  const baseStorageKey = workflowId === "then-and-now-2"
    ? "storyai:then-and-now-2:v1"
    : isTimelapse
      ? "storyai:timelapse:v1"
      : WORKFLOW_STORAGE_KEY;
  const baseDatabaseName = workflowId === "then-and-now-2"
    ? `${WORKFLOW_DATABASE_NAME}-2`
    : isTimelapse
      ? `${WORKFLOW_DATABASE_NAME}-timelapse`
      : WORKFLOW_DATABASE_NAME;
  const workflowTitle = isTimelapse ? "Timelapse" : maxReferenceCount > 1 ? "Then And Now 2" : "Then And Now";

  const [fetchedUserScope, setFetchedUserScope] = useState<string>("");
  const userScope = userScopeOverride ? sanitizeUserScope(userScopeOverride) : fetchedUserScope;
  const workflowStorageKey = storageKeyOverride || `${baseStorageKey}:${userScope || "guest"}`;
  const workflowDatabaseName = databaseNameOverride || `${baseDatabaseName}-${userScope || "guest"}`;
  const onSnapshotSavedRef = useRef(onSnapshotSaved);

  useEffect(() => {
    onSnapshotSavedRef.current = onSnapshotSaved;
  }, [onSnapshotSaved]);

  const [sources, setSources] = useState<SourceTarget[]>([]);
  const [workflowReady, setWorkflowReady] = useState(false);
  const [timelapsePromptJson, setTimelapsePromptJson] = useState(DEFAULT_TIMELAPSE_PROMPT_JSON);
  const [timelapsePresetMenuOpen, setTimelapsePresetMenuOpen] = useState(false);
  const timelapsePresetMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!timelapsePresetMenuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (timelapsePresetMenuRef.current && !timelapsePresetMenuRef.current.contains(event.target as Node)) {
        setTimelapsePresetMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [timelapsePresetMenuOpen]);

  const [thenPrompt, setThenPrompt] = useState("");
  const [nowPrompt, setNowPrompt] = useState("");
  const [imagePromptOverrides, setImagePromptOverrides] = useState<Record<string, string>>({});
  const [imagePromptEditor, setImagePromptEditor] = useState<ImagePromptEditorState | null>(null);
  const [imagePromptDraft, setImagePromptDraft] = useState("");
  const [imageStatus, setImageStatus] = useState<ImageStatusResponse | null>(null);
  const [transitionStatus, setTransitionStatus] = useState<TransitionStatusResponse | null>(null);
  const [imageModel, setImageModel] = useState(DEFAULT_IMAGE_MODEL_ID);
  const [imageResolution, setImageResolution] = useState("1440p");
  const [imageDetail, setImageDetail] = useState("medium");
  const [imageAspectRatio, setImageAspectRatio] = useState("1:1");
  const [imageRelaxMode, setImageRelaxMode] = useState(true);
  const relaxModePolicy = imageStatus?.relax_mode_policy || "unlocked";
  const hasRelaxModeLock = relaxModePolicy === "locked_on" || relaxModePolicy === "locked_off";
  const effectiveImageRelaxMode = relaxModePolicy === "locked_on"
    ? true
    : relaxModePolicy === "locked_off" ? false : imageRelaxMode;
  const [videoModel, setVideoModel] = useState(DEFAULT_VIDEO_MODEL_ID);
  const [videoQuality, setVideoQuality] = useState("1080p");
  const [videoDuration, setVideoDuration] = useState(() => (isTimelapse ? 10 : 5));
  const [videoAudio, setVideoAudio] = useState(true);
  const [crossTransitionEnabledByPair, setCrossTransitionEnabledByPair] = useState<Record<string, boolean>>({});
  const [transitionPrompt, setTransitionPrompt] = useState("");
  const [crossTransitionPrompt, setCrossTransitionPrompt] = useState("");
  const [videoPromptOverrides, setVideoPromptOverrides] = useState<Record<string, string>>({});
  const [videoPromptEditor, setVideoPromptEditor] = useState<VideoPromptEditorState | null>(null);
  const [videoPromptDraft, setVideoPromptDraft] = useState("");
  const [includeNowThenInVideoBatch, setIncludeNowThenInVideoBatch] = useState(true);
  const [videoStates, setVideoStates] = useState<Record<string, VideoJobState>>({});
  const [busyImageKeys, setBusyImageKeys] = useState<Set<string>>(() => new Set());
  const [batchImageSides, setBatchImageSides] = useState<ImageSide[]>([]);
  const [batchImageTargetKeys, setBatchImageTargetKeys] = useState<Record<ImageSide, string[]>>({ then: [], now: [] });
  const [busyVideoKey, setBusyVideoKey] = useState("");
  const [stoppingVideoKey, setStoppingVideoKey] = useState("");
  const [batchVideos, setBatchVideos] = useState(false);
  const [draggingSourceId, setDraggingSourceId] = useState("");
  const [sourcePasteTarget, setSourcePasteTarget] = useState<PasteTargetState>(null);
  const [imageLibraryOpen, setImageLibraryOpen] = useState(false);
  const [outputImageLibraryTarget, setOutputImageLibraryTarget] = useState<{ sourceId: string; side: ImageSide } | null>(null);
  const [bulkOutputImageLibrary, setBulkOutputImageLibrary] = useState(false);
  const [imageLibrarySourceSlot, setImageLibrarySourceSlot] = useState<number | null>(null);
  const [imageLibrarySourceSide, setImageLibrarySourceSide] = useState<ImageSide | "">("");
  const [imageLibraryItems, setImageLibraryItems] = useState<LibraryImageItem[]>([]);
  const [imageLibrarySelection, setImageLibrarySelection] = useState<string[]>([]);
  const [imageLibraryLoading, setImageLibraryLoading] = useState(false);
  const [imageLibraryAdding, setImageLibraryAdding] = useState(false);
  const [isDownloadingVideos, setIsDownloadingVideos] = useState(false);
  const [imagePreview, setImagePreview] = useState<ImagePreviewState | null>(null);
  const [busyReferenceTransferSourceId, setBusyReferenceTransferSourceId] = useState("");
  const [isImportingExternalSources, setIsImportingExternalSources] = useState(false);
  const [isDownloadingImages, setIsDownloadingImages] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const objectUrlsRef = useRef<Set<string>>(new Set());
  const imageSubmissionLocksRef = useRef<Set<string>>(new Set());
  const imageBatchLockRef = useRef<Set<ImageSide>>(new Set());
  const imageBatchPauseRef = useRef<Map<ImageSide, boolean>>(new Map());
  const pausedImageJobIdsRef = useRef<Set<string>>(new Set());
  const videoSubmissionLockRef = useRef(false);
  const videoBatchLockRef = useRef(false);
  const referenceTransferLockRef = useRef(false);
  const sourceFileInputRef = useRef<HTMLInputElement>(null);
  const thenSourceFileInputRef = useRef<HTMLInputElement>(null);
  const nowSourceFileInputRef = useRef<HTMLInputElement>(null);
  const outputFileInputRef = useRef<HTMLInputElement>(null);
  const bulkOutputFileInputRef = useRef<HTMLInputElement>(null);
  const sourceSlotFileInputRef = useRef<HTMLInputElement>(null);
  const sourceUploadSlotRef = useRef<number | null>(null);
  const sourcePasteTargetRef = useRef<PasteTargetState>(null);
  const outputUploadTargetRef = useRef<{ sourceId: string; side: ImageSide } | null>(null);
  const storedFileRefsRef = useRef<Map<string, Blob>>(new Map());
  const fileSyncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pausedVideoJobIdsRef = useRef<Set<string>>(new Set());
  const imageBatchTargetKeysRef = useRef<Map<ImageSide, Set<string>>>(new Map());

  useEffect(() => {
    if (userScopeOverride) return undefined;
    let active = true;
    void (async () => {
      let resolvedScope = "guest";
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        const payload = (await response.json().catch(() => ({}))) as { user?: { id?: string } };
        if (payload?.user?.id) {
          resolvedScope = sanitizeUserScope(payload.user.id);
        }
      } catch {
        // Keep guest scope if session lookup is unavailable.
      }
      if (active) setFetchedUserScope(resolvedScope);
    })();
    return () => { active = false; };
  }, [userScopeOverride]);

  useEffect(() => {
    if (!imagePreview) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setImagePreview(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [imagePreview]);

  useEffect(() => {
    if (!videoPromptEditor) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setVideoPromptEditor(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [videoPromptEditor]);

  useEffect(() => {
    if (!imagePromptEditor) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setImagePromptEditor(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [imagePromptEditor]);

  const gatewayImage = !isTimelapse && (isFlowImageModel(imageModel) || isMuseImageModel(imageModel));
  const imageModelOptions = useMemo(
    () => Object.entries({
      ...(imageStatus?.models || DEFAULT_IMAGE_MODELS),
      ...(isTimelapse ? {} : Object.fromEntries([MUSE_IMAGE_MODEL_OPTION, ...FLOW_IMAGE_MODEL_OPTIONS].map(model => [model.id, model.label]))),
    }),
    [imageStatus?.models, isTimelapse],
  );
  const imageCreditCost = Math.max(
    1,
    Number.parseFloat(String(imageStatus?.model_cli_defaults?.[imageModel]?.credit_cost ?? 1)) || 1,
  );
  const imageResolutions = useMemo(
    () => imageStatus?.model_resolutions?.[imageModel]
      || imageStatus?.model_qualities?.[imageModel]
      || ["1080p", "1440p", "2160p"],
    [imageStatus, imageModel],
  );
  const detailLevels = useMemo(
    () => gatewayImage ? [] : imageStatus?.model_detail_levels?.[imageModel]
      ?? DEFAULT_IMAGE_DETAIL_LEVELS[imageModel]
      ?? [],
    [imageStatus, imageModel, gatewayImage],
  );
  const imageAspectOptions = useMemo(
    () => gatewayImage ? ["9:16", "16:9", "1:1", "4:3", "3:4"] : imageStatus?.model_aspect_ratios?.[imageModel]?.[imageResolution]
      || IMAGE_ASPECT_RATIOS.filter((value) => !FIXED_ASPECT_IMAGE_MODELS.has(imageModel) || value !== "auto"),
    [imageStatus, imageModel, imageResolution, gatewayImage],
  );
  const imagePromptMaxLength = gatewayImage ? 12000 : Number(imageStatus?.prompt_max_length) || 9999;

  const isMuseVideo = !isTimelapse && videoModel === DEFAULT_MUSE_VIDEO_MODEL_ID;
  const isNovAiGrokSv9Video = !isTimelapse && videoModel === NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID;
  const isNovAiGrokSv22Video = !isTimelapse && videoModel === NOVAI_GROK_VIDEO_15_SV22_MODEL_ID;
  const isNovAiGrokSv53Video = !isTimelapse && videoModel === NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_ID;
  const isNovAiGrokSv75Video = !isTimelapse && videoModel === NOVAI_GROK_VIDEO_SV75_MODEL_ID;
  const isNovAiOmniSv72Video = !isTimelapse && videoModel === NOVAI_OMNI_FLASH_SV72_MODEL_ID;
  const isNovAiH3FastSv20Video = !isTimelapse && videoModel === NOVAI_MINIMAX_H3_FAST_SV20_MODEL_ID;
  const isNovAiH3VipSv20Video = !isTimelapse && videoModel === NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID;
  const isNovAi1080pGatewayVideo = isNovAiGrokSv9Video || isNovAiOmniSv72Video;
  const isNovAiGatewayVideo = isNovAiGrokSv9Video || isNovAiGrokSv22Video || isNovAiGrokSv53Video || isNovAiGrokSv75Video || isNovAiOmniSv72Video || isNovAiH3FastSv20Video || isNovAiH3VipSv20Video;
  const gatewayVideo = isMuseVideo || isNovAiGatewayVideo;
  const videoModelOptions = useMemo(
    () => [
      ...Object.entries(transitionStatus?.models || DEFAULT_VIDEO_MODELS)
        .filter(([modelId, config]) => !isVideoModelHiddenForWorkflow(modelId, config, isTimelapse)),
      ...(isTimelapse ? [] : [
        [DEFAULT_MUSE_VIDEO_MODEL_ID, {
          label: MUSE_VIDEO_MODEL_OPTION.label,
          qualities: [],
          min_duration: 5,
          max_duration: 15,
          prompt_max_length: 12000,
          supports_audio: true,
        }] as [string, VideoModelConfig],
        [NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID, {
          label: "Grok 1.5 · SV9 · Vô hạn",
          qualities: ["1080p"],
          min_duration: 6,
          max_duration: 15,
          prompt_max_length: 20000,
          supports_audio: true,
        }] as [string, VideoModelConfig],
        [NOVAI_GROK_VIDEO_15_SV22_MODEL_ID, {
          label: "Grok 1.5 · SV22 · Vô hạn",
          qualities: ["720p"],
          min_duration: 5,
          max_duration: 15,
          prompt_max_length: 32000,
          supports_audio: true,
        }] as [string, VideoModelConfig],
        [NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_ID, {
          label: NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_LABEL,
          qualities: ["720p"],
          min_duration: 1,
          max_duration: 15,
          prompt_max_length: 32000,
          supports_audio: true,
        }] as [string, VideoModelConfig],
        [NOVAI_GROK_VIDEO_SV75_MODEL_ID, {
          label: NOVAI_THEN_AND_NOW_GROK_SV75_MODEL_LABEL,
          qualities: ["720p"],
          min_duration: 1,
          max_duration: 15,
          prompt_max_length: 32000,
          supports_audio: true,
        }] as [string, VideoModelConfig],
        [NOVAI_OMNI_FLASH_SV72_MODEL_ID, {
          label: "Omni 1.2 · SV72 · 1080p (349đ)",
          qualities: ["1080p"],
          min_duration: 3,
          max_duration: 15,
          prompt_max_length: 20000,
          supports_audio: true,
        }] as [string, VideoModelConfig],
        [NOVAI_MINIMAX_H3_FAST_SV20_MODEL_ID, {
          label: "H3 Minimax Fast · SV20 (375đ)",
          qualities: ["720p"],
          min_duration: 10,
          max_duration: 10,
          prompt_max_length: 50000,
          supports_audio: true,
        }] as [string, VideoModelConfig],
        [NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID, {
          label: "H3 Minimax VIP · SV20 (950đ)",
          qualities: ["720p"],
          min_duration: 4,
          max_duration: 15,
          prompt_max_length: 50000,
          supports_audio: true,
        }] as [string, VideoModelConfig],
      ]),
    ],
    [transitionStatus?.models, isTimelapse],
  );
  const selectedVideoModel = videoModelOptions.find(([value]) => value === videoModel)?.[1]
    || videoModelOptions[0]?.[1]
    || DEFAULT_VIDEO_MODELS.v6;
  const supportsThenAndNowAudioToggle = !isTimelapse
    && !gatewayVideo
    && THEN_AND_NOW_AUDIO_TOGGLE_VIDEO_MODELS.has(String(videoModel || "").trim().toLowerCase())
    && selectedVideoModel?.supports_audio !== false;
  const videoQualityOptions = useMemo(
    () => isMuseVideo
      ? []
      : isNovAi1080pGatewayVideo
        ? ["1080p"]
        : isNovAiGatewayVideo
          ? ["720p"]
          : (selectedVideoModel?.qualities || ["720p"]).filter((quality) => !HIDDEN_VIDEO_QUALITIES.has(String(quality).toLowerCase())),
    [selectedVideoModel, isMuseVideo, isNovAi1080pGatewayVideo, isNovAiGatewayVideo],
  );
  const videoDurationOptions = useMemo(
    () => isMuseVideo
      ? [5, 10, 15]
      : isNovAiGrokSv9Video
        ? [6, 8, 10, 15]
        : isNovAiGrokSv22Video
          ? [5, 6, 8, 10, 12, 15]
          : isNovAiH3FastSv20Video
            ? [10]
            : isNovAiH3VipSv20Video
              ? [4, 5, 6, 8, 10, 12, 15]
              : isNovAiOmniSv72Video
                ? Array.from({ length: 13 }, (_, index) => index + 3)
                : isNovAiGrokSv53Video || isNovAiGrokSv75Video
                  ? Array.from({ length: 15 }, (_, index) => index + 1)
                  : Array.from({ length: Math.max(1, Number(selectedVideoModel?.max_duration ?? selectedVideoModel?.maxDuration ?? 15) - Number(selectedVideoModel?.min_duration ?? selectedVideoModel?.minDuration ?? 1) + 1) }, (_, index) => Number(selectedVideoModel?.min_duration ?? selectedVideoModel?.minDuration ?? 1) + index),
    [isMuseVideo, isNovAiGrokSv9Video, isNovAiGrokSv22Video, isNovAiH3FastSv20Video, isNovAiH3VipSv20Video, isNovAiOmniSv72Video, isNovAiGrokSv53Video, isNovAiGrokSv75Video, selectedVideoModel],
  );
  const videoMinDuration = Number(selectedVideoModel?.min_duration ?? selectedVideoModel?.minDuration ?? 1);
  const videoMaxDuration = Number(selectedVideoModel?.max_duration ?? selectedVideoModel?.maxDuration ?? 15);
  const transitionPromptMaxLength = Number(selectedVideoModel?.prompt_max_length ?? selectedVideoModel?.promptMaxLength)
    || Number(transitionStatus?.prompt_max_length)
    || 5000;

  const sourceBySlot = useMemo(() => new Map(sources.map((source, index) => [
    Number.isInteger(source.slotIndex) ? source.slotIndex : index,
    source,
  ])), [sources]);

  const timelapseMaxSceneCount = 200;
  const timelapsePromptPlan = useMemo(
    () => parseTimelapsePromptPlan(timelapsePromptJson, transitionPromptMaxLength, timelapseMaxSceneCount),
    [timelapsePromptJson, transitionPromptMaxLength, timelapseMaxSceneCount],
  );
  const timelapseContiguousFrameCount = useMemo(() => {
    let count = 0;
    while (sourceBySlot.has(count)) count += 1;
    return count;
  }, [sourceBySlot]);
  const timelapseHasFrameGap = sources.some((source) => {
    const slotIndex = Number.isInteger(source.slotIndex) ? source.slotIndex : sources.indexOf(source);
    return slotIndex >= timelapseContiguousFrameCount;
  });
  const timelapsePromptCountError = isTimelapse && !timelapsePromptPlan.error && timelapseContiguousFrameCount > 1
    && timelapsePromptPlan.scenes.length !== timelapseContiguousFrameCount - 1
    ? `Đang có ${timelapseContiguousFrameCount} ảnh nên cần ${timelapseContiguousFrameCount - 1} mục scenes; JSON hiện có ${timelapsePromptPlan.scenes.length}.`
    : "";
  const timelapseFrameOrderError = isTimelapse && timelapseHasFrameGap
    ? "Chuỗi ảnh đang thiếu vị trí ở giữa. Hãy thêm ảnh hoặc sắp xếp lại thứ tự trước khi tạo video."
    : "";
  const timelapseJsonError = timelapsePromptPlan.error || timelapseFrameOrderError || timelapsePromptCountError;

  const promptForImage = useCallback((source: SourceTarget | null | undefined, side: ImageSide): string => {
    if (isTimelapse) return "";
    const key = imagePromptKey(source?.id, side);
    if (Object.prototype.hasOwnProperty.call(imagePromptOverrides, key)) return imagePromptOverrides[key];
    return side === "then" ? thenPrompt : nowPrompt;
  }, [imagePromptOverrides, thenPrompt, nowPrompt, isTimelapse]);

  const pairs = useMemo(() => {
    const lastSlot = Math.max(-1, ...sourceBySlot.keys());
    const pairCount = isTimelapse
      ? Math.max(1, Math.ceil((lastSlot + 1) / 2))
      : Math.max(DEFAULT_PAIR_COUNT, Math.ceil((lastSlot + 1) / 2));
    return Array.from({ length: pairCount }, (_, index) => {
      const thenSlot = index * 2;
      const nowSlot = thenSlot + 1;
      const thenSource = sourceBySlot.get(thenSlot) || null;
      const nowSource = sourceBySlot.get(nowSlot) || null;
      return {
        index,
        thenSource,
        nowSource,
        key: `${thenSource?.id || `then-empty-${index}`}::${nowSource?.id || `now-empty-${index}`}`,
      };
    });
  }, [sourceBySlot, isTimelapse]);

  const populatedPairCount = useMemo(
    () => pairs.filter((pair) => pair.thenSource || pair.nowSource).length,
    [pairs],
  );

  const videoTransitions = useMemo<VideoTransition[]>(() => pairs.flatMap((pair, index) => {
    const standardIndex = index * 2;
    const standard: VideoTransition = {
      key: pair.key,
      kind: "standard",
      workflowType: isTimelapse ? "timelapse" : "then-and-now",
      layoutPairIndex: index,
      fromSource: pair.thenSource,
      fromSide: "then",
      toSource: pair.nowSource,
      toSide: "now",
      title: isTimelapse ? timelapseTransitionLabel(standardIndex) : `Then → Now · Cặp ${index + 1}`,
      frameDescription: isTimelapse ? `${timelapseImageLabel(index * 2)} → ${timelapseImageLabel(index * 2 + 1)}` : `Ảnh Then mới ${index * 2 + 1} → ảnh Now mới ${index * 2 + 2}`,
    };
    const transitions: VideoTransition[] = [];
    if (!isTimelapse || (pair.thenSource && pair.nowSource)) transitions.push(standard);
    const nextPair = pairs[index + 1];
    if (!nextPair) return transitions;
    const cross: VideoTransition = {
      key: crossTransitionKey(index),
      kind: "cross",
      workflowType: isTimelapse ? "timelapse" : "then-and-now",
      layoutPairIndex: index,
      fromSource: pair.nowSource || null,
      fromSide: "now",
      toSource: nextPair.thenSource || null,
      toSide: "then",
      title: isTimelapse ? timelapseTransitionLabel(standardIndex + 1) : `Now → Then · Cặp ${index * 2 + 2} → ${index * 2 + 3}`,
      frameDescription: isTimelapse ? `${timelapseImageLabel(index * 2 + 1)} → ${timelapseImageLabel(index * 2 + 2)}` : `Ảnh Now mới ${index * 2 + 2} → ảnh Then mới ${index * 2 + 3}`,
    };
    if (!isTimelapse || (pair.nowSource && nextPair.thenSource)) transitions.push(cross);
    return transitions;
  }), [pairs, isTimelapse]);

  const imageTargets = useMemo(() => ({
    then: sources.filter((source, index) => (Number.isInteger(source.slotIndex) ? source.slotIndex : index) % 2 === 0),
    now: sources.filter((source, index) => (Number.isInteger(source.slotIndex) ? source.slotIndex : index) % 2 === 1),
  }), [sources]);

  const sourceHasBusyVideo = useCallback((source: SourceTarget | null | undefined) => {
    if (!source || batchVideos) return Boolean(batchVideos);
    return videoTransitions.some((transition) => (
      (transition.fromSource?.id === source.id || transition.toSource?.id === source.id)
      && (busyVideoKey === transition.key || ACTIVE_JOB_STATES.has(videoStates[transition.key]?.status))
    ));
  }, [batchVideos, videoTransitions, busyVideoKey, videoStates]);

  const availableImageTargets = useMemo(() => ({
    then: imageTargets.then.filter((source) => hasMinimumSourceReference(source) && Boolean(String(promptForImage(source, "then") || "").trim()) && !source.then?.file && !source.then?.fileUrl && !source.then?.url && !ACTIVE_JOB_STATES.has(source.then?.status) && !busyImageKeys.has(`${source.id}:then`) && !sourceHasBusyVideo(source)),
    now: imageTargets.now.filter((source) => hasMinimumSourceReference(source) && Boolean(String(promptForImage(source, "now") || "").trim()) && !source.now?.file && !source.now?.fileUrl && !source.now?.url && !ACTIVE_JOB_STATES.has(source.now?.status) && !busyImageKeys.has(`${source.id}:now`) && !sourceHasBusyVideo(source)),
  }), [imageTargets, busyImageKeys, sourceHasBusyVideo, promptForImage]);

  const pendingImageJobs = useMemo(() => sources.flatMap((source) => (["then", "now"] as const)
    .map((side) => source[side])
    .filter((output) => output?.jobId && ACTIVE_JOB_STATES.has(output.status))
    .map((output) => output.jobId)), [sources]);
  const hasPendingImages = pendingImageJobs.length > 0;

  const pendingVideoJobs = useMemo(() => Object.values(videoStates)
    .filter((videoState) => videoState?.jobId && ACTIVE_JOB_STATES.has(videoState.status))
    .map((videoState) => videoState.jobId), [videoStates]);

  const imageGenerationInProgress = batchImageSides.length > 0
    || busyImageKeys.size > 0
    || sources.some((source) => [source.then, source.now].some((output) => ACTIVE_JOB_STATES.has(output?.status)));

  const sourceOrderLocked = imageGenerationInProgress
    || Boolean(batchVideos)
    || Boolean(busyVideoKey)
    || Boolean(busyReferenceTransferSourceId)
    || Boolean(isImportingExternalSources)
    || Object.values(videoStates).some((videoState) => ACTIVE_JOB_STATES.has(videoState?.status));

  const isImageTargetBatching = useCallback((sourceId: string | undefined, side: ImageSide | "") => (
    Boolean(sourceId && side && batchImageTargetKeys[side].includes(`${sourceId}:${side}`))
  ), [batchImageTargetKeys]);

  const sourceInputDisabled = useCallback(({
    slotIndex = null,
    side = "",
    allowImporting = false,
  }: { slotIndex?: number | null; side?: ImageSide | ""; allowImporting?: boolean } = {}) => {
    if (Boolean(busyReferenceTransferSourceId) || (isImportingExternalSources && !allowImporting) || batchVideos) return true;
    if (isTimelapse && sourceOrderLocked) return true;
    if (slotIndex === null || !Number.isInteger(slotIndex)) return !side && batchImageSides.length > 0;
    const source = sourceBySlot.get(slotIndex);
    if (!source) return false;
    const targetSide: ImageSide = side || (slotIndex % 2 === 0 ? "then" : "now");
    return isImageTargetBatching(source.id, targetSide)
      || busyImageKeys.has(`${source.id}:${targetSide}`)
      || ACTIVE_JOB_STATES.has(source[targetSide]?.status);
  }, [busyReferenceTransferSourceId, isImportingExternalSources, batchVideos, batchImageSides.length, sourceBySlot, isImageTargetBatching, busyImageKeys, isTimelapse, sourceOrderLocked]);

  const isImageSideBatching = useCallback((side: ImageSide) => (
    Boolean(side) && batchImageSides.includes(side)
  ), [batchImageSides]);

  const createLocalUrl = useCallback((file: Blob) => {
    const url = URL.createObjectURL(file);
    objectUrlsRef.current.add(url);
    return url;
  }, []);

  const revokeLocalUrl = useCallback((url: string | undefined) => {
    if (!url || !objectUrlsRef.current.has(url)) return;
    URL.revokeObjectURL(url);
    objectUrlsRef.current.delete(url);
  }, []);

  useEffect(() => {
    if (!userScope) return undefined;
    let cancelled = false;
    const createdUrls: string[] = [];

    const restoreOutput = async (output: SerializedOutput | undefined): Promise<ImageOutputState> => {
      if (!output || typeof output !== "object") return createEmptyImageOutput();
      const status = output.status || "idle";
      const jobId = output.jobId || "";
      const fileUrl = output.fileUrl || "";
      const filename = output.filename || "";
      let errorMsg = output.error || "";
      let nextStatus = status;
      if (ACTIVE_JOB_STATES.has(status) && !jobId) {
        nextStatus = "error";
        errorMsg = "Không có mã job sau khi tải lại trang. Hãy tạo lại ảnh này.";
      }
      const key = output.fileKey;
      const storedFile = key ? await getWorkflowFile(key, workflowDatabaseName).catch(() => null) : null;
      if (storedFile && key) {
        const file = storedFile instanceof File ? storedFile : mediaFileFromBlob(storedFile, filename || "then-now-output.png");
        storedFileRefsRef.current.set(key, file);
        const url = createLocalUrl(file);
        createdUrls.push(url);
        return {
          status: nextStatus,
          jobId,
          ...(Number.isInteger(output.jobItemIndex) ? { jobItemIndex: output.jobItemIndex } : {}),
          fileUrl,
          filename,
          model: output.model,
          error: errorMsg,
          file,
          url,
        };
      }
      if (key && !fileUrl && !ACTIVE_JOB_STATES.has(nextStatus)) {
        return createEmptyImageOutput();
      }
      return {
        status: nextStatus,
        jobId,
        ...(Number.isInteger(output.jobItemIndex) ? { jobItemIndex: output.jobItemIndex } : {}),
        fileUrl,
        filename,
        model: output.model,
        error: errorMsg,
        file: null,
        url: "",
      };
    };

    const restore = async () => {
      try {
        let saved: PersistedWorkflowSnapshot | null = null;
        try {
          saved = JSON.parse(window.localStorage.getItem(workflowStorageKey) || "null") as PersistedWorkflowSnapshot | null;
        } catch {
          window.localStorage.removeItem(workflowStorageKey);
        }

        if (saved?.version === 1 && Array.isArray(saved.sources)) {
          const restoredSources: SourceTarget[] = [];
          let missingReferenceCount = 0;
          for (const [sourceIndex, source] of saved.sources.entries()) {
            if (!source?.id) continue;
            const fileKey = source.fileKey || `source:${source.id}`;
            const storedFile = await getWorkflowFile(fileKey, workflowDatabaseName).catch(() => null);
            const file = storedFile ? (storedFile instanceof File ? storedFile : mediaFileFromBlob(storedFile, source.name || "then-now-source.png")) : null;
            let url = "";
            if (file) {
              storedFileRefsRef.current.set(fileKey, file);
              url = createLocalUrl(file);
              createdUrls.push(url);
            }
            const secondFileKey = source.reference2?.fileKey || `source:${source.id}:reference:2`;
            const storedSecondFile = await getWorkflowFile(secondFileKey, workflowDatabaseName).catch(() => null);
            const secondFile = storedSecondFile
              ? (storedSecondFile instanceof File ? storedSecondFile : mediaFileFromBlob(storedSecondFile, source.reference2?.name || "then-now-source-2.png"))
              : null;
            let secondUrl = "";
            if (secondFile) {
              storedFileRefsRef.current.set(secondFileKey, secondFile);
              secondUrl = createLocalUrl(secondFile);
              createdUrls.push(secondUrl);
            }
            const isPersistedTimelapseFrame = isTimelapse && Boolean(source.timelapseGenerated || source.timelapseSceneFrame)
              && Boolean(source.fileUrl || source.then?.jobId || source.then?.fileUrl);
            if (!file && !secondFile && !isPersistedTimelapseFrame) continue;
            if (!url && source.fileUrl) url = buildAuthenticatedStaticUrl(API_BASE, source.fileUrl);
            if (!file && source.fileKey) missingReferenceCount += 1;
            restoredSources.push({
              id: source.id,
              file,
              url,
              fileUrl: source.fileUrl || "",
              timelapseGenerated: Boolean(source.timelapseGenerated),
              timelapseSceneFrame: Boolean(source.timelapseSceneFrame || source.timelapseGenerated),
              timelapseEnding: Boolean(source.timelapseEnding),
              timelapseSequential: Boolean(source.timelapseSequential),
              timelapseSequenceWaiting: Boolean(source.timelapseSequenceWaiting),
              name: source.name || file?.name || "Ảnh tham chiếu 1",
              libraryId: source.libraryId || "",
              reference1SourceOutputId: source.reference1SourceOutputId || "",
              reference2: secondFile ? {
                file: secondFile,
                url: secondUrl,
                name: source.reference2?.name || secondFile.name,
                libraryId: source.reference2?.libraryId || "",
                sourceOutputId: source.reference2?.sourceOutputId || "",
              } : null,
              slotIndex: Number.isInteger(source.slotIndex) && (source.slotIndex ?? -1) >= 0 ? Number(source.slotIndex) : sourceIndex,
              then: await restoreOutput(source.then),
              now: await restoreOutput(source.now),
            });
          }
          restoredSources.sort((left, right) => left.slotIndex - right.slotIndex);

          const validVideoKeys = new Set<string>();
          const restoredPairCount = Math.ceil((Math.max(-1, ...restoredSources.map((source) => source.slotIndex)) + 1) / 2);
          for (let index = 0; index < restoredPairCount; index += 1) {
            const thenSource = restoredSources.find((source) => source.slotIndex === index * 2);
            const nowSource = restoredSources.find((source) => source.slotIndex === index * 2 + 1);
            if (thenSource && nowSource) validVideoKeys.add(`${thenSource.id}::${nowSource.id}`);
            const nextThenSource = restoredSources.find((source) => source.slotIndex === (index + 1) * 2);
            if (nowSource && nextThenSource) validVideoKeys.add(crossTransitionKey(index));
          }
          const restoredVideos: Record<string, VideoJobState> = {};
          for (const [pairKey, video] of Object.entries(saved.videoStates || {})) {
            if (!validVideoKeys.has(pairKey)) continue;
            const fileKey = video?.fileKey;
            const baseState: VideoJobState = {
              status: video?.status || "idle",
              jobId: video?.jobId || "",
              fileUrl: video?.fileUrl || "",
              filename: video?.filename || "",
              modelLabel: video?.modelLabel || "",
              createdAt: video?.createdAt || "",
              timeoutDeadlineAt: video?.timeoutDeadlineAt || "",
              sourceSignature: video?.sourceSignature || "",
              error: video?.error || "",
              stale: Boolean(video?.stale),
            };
            if (ACTIVE_JOB_STATES.has(baseState.status) && !baseState.jobId) {
              baseState.status = "error";
              baseState.error = "Không có mã job sau khi tải lại trang. Hãy tạo lại video này.";
            }
            const storedFile = fileKey ? await getWorkflowFile(fileKey, workflowDatabaseName).catch(() => null) : null;
            if (storedFile && fileKey) {
              const file = storedFile instanceof File ? storedFile : mediaFileFromBlob(storedFile, baseState.filename || "then-and-now-video.mp4");
              storedFileRefsRef.current.set(fileKey, file);
              const url = createLocalUrl(file);
              createdUrls.push(url);
              restoredVideos[pairKey] = { ...baseState, file, url };
            } else if (fileKey && !baseState.fileUrl && !ACTIVE_JOB_STATES.has(baseState.status)) {
              restoredVideos[pairKey] = { status: "idle", jobId: "", fileUrl: "", url: "", filename: "", error: "" };
            } else {
              restoredVideos[pairKey] = { ...baseState, file: null, url: "" };
            }
          }

          if (!cancelled) {
            setSources(restoredSources);
            setVideoStates(restoredVideos);
            const restoredPromptJson = saved.timelapsePromptJson
              ? migrateTimelapsePromptJson(saved.timelapsePromptJson)
              : { value: DEFAULT_TIMELAPSE_PROMPT_JSON, migrated: false };
            setTimelapsePromptJson(restoredPromptJson.value);
            setThenPrompt(saved.thenPrompt || "");
            setNowPrompt(saved.nowPrompt || "");
            setTransitionPrompt(saved.transitionPrompt || "");
            setCrossTransitionPrompt(saved.crossTransitionPrompt || "");
            setVideoPromptOverrides(saved.videoPromptOverrides && typeof saved.videoPromptOverrides === "object"
              ? saved.videoPromptOverrides
              : {});
            const validImagePromptKeys = new Set(restoredSources.flatMap((source) => [
              imagePromptKey(source.id, "then"),
              imagePromptKey(source.id, "now"),
            ]));
            setImagePromptOverrides(Object.fromEntries(Object.entries(saved.imagePromptOverrides || {})
              .filter(([key, prompt]) => validImagePromptKeys.has(key) && String(prompt || "").trim())
              .map(([key, prompt]) => [key, String(prompt).slice(0, 9999)])));
            const shouldMigrateDefaultModels = Number(saved.settings?.defaultModelSettingsVersion || 0) < DEFAULT_MODEL_SETTINGS_VERSION;
            const savedImageModel = saved.settings?.imageModel;
            const savedVideoModel = saved.settings?.videoModel;
            setImageModel(shouldMigrateDefaultModels && savedImageModel === "gpt-image-2.5-flare"
              ? DEFAULT_IMAGE_MODEL_ID
              : savedImageModel ? normalizeImageModelId(savedImageModel) : DEFAULT_IMAGE_MODEL_ID);
            setImageResolution(saved.settings?.imageResolution || "1440p");
            setImageDetail(saved.settings?.imageDetail || "medium");
            setImageAspectRatio(saved.settings?.imageAspectRatio || "1:1");
            setImageRelaxMode(saved.settings?.imageRelaxMode !== false);
            const restoredVideoModel = savedVideoModel === "v5.6"
              ? "v6"
              : shouldMigrateDefaultModels && savedVideoModel === "v6"
                ? DEFAULT_VIDEO_MODEL_ID
                : savedVideoModel || DEFAULT_VIDEO_MODEL_ID;
            setVideoModel(
              isVideoModelHiddenForWorkflow(restoredVideoModel, null, isTimelapse)
                ? DEFAULT_VIDEO_MODEL_ID
                : restoredVideoModel,
            );
            setVideoQuality(saved.settings?.videoQuality || "1080p");
            const shouldMigrateTimelapseDuration = isTimelapse
              && Number(saved.settings?.timelapseDefaultDurationVersion || 0) < TIMELAPSE_DEFAULT_DURATION_VERSION;
            setVideoDuration(shouldMigrateTimelapseDuration ? 10 : Number(saved.settings?.videoDuration) || (isTimelapse ? 10 : 5));
            setVideoAudio(saved.settings?.videoAudio !== false);
            setCrossTransitionEnabledByPair(saved.settings?.crossTransitionEnabledByPair || {});
            setIncludeNowThenInVideoBatch(
              saved.settings?.includeNowThenInVideoBatch !== undefined
                ? saved.settings.includeNowThenInVideoBatch !== false
                : saved.settings?.includeThenNowInVideoBatch !== false,
            );
            if (restoredSources.length !== saved.sources.length || missingReferenceCount) {
              setNotice("Đã khôi phục workflow. Một số ảnh tham chiếu không còn trong bộ nhớ; hãy thêm lại ảnh thiếu trước khi tạo ảnh Then / Now.");
            }
          }
        } else if (saved) {
          window.localStorage.removeItem(workflowStorageKey);
        }

        const allFileKeys = await listWorkflowFileKeys(workflowDatabaseName).catch(() => [] as string[]);
        const referencedFileKeys = new Set(storedFileRefsRef.current.keys());
        await deleteWorkflowFiles(allFileKeys.filter((key) => !referencedFileKeys.has(key)), workflowDatabaseName).catch(() => {});
      } catch (restoreError) {
        if (!cancelled) {
          setError(restoreError instanceof Error ? restoreError.message : "Không thể khôi phục workflow Then And Now.");
        }
      } finally {
        if (!cancelled) setWorkflowReady(true);
        else createdUrls.forEach(revokeLocalUrl);
      }
    };

    void restore();
    return () => { cancelled = true; };
  }, [API_BASE, createLocalUrl, revokeLocalUrl, workflowStorageKey, workflowDatabaseName, isTimelapse, userScope]);

  useEffect(() => {
    if (!workflowReady || !userScope) return;
    const activeFiles = new Map<string, Blob>();
    const serializeOutput = (output: ImageOutputState | undefined, fileKey: string): SerializedOutput => {
      const file = isStoredFile(output?.file) ? output.file : null;
      if (file) activeFiles.set(fileKey, file);
      return {
        status: output?.status || "idle",
        jobId: output?.jobId || "",
        ...(Number.isInteger(output?.jobItemIndex) ? { jobItemIndex: output?.jobItemIndex } : {}),
        fileUrl: output?.fileUrl || "",
        filename: output?.filename || "",
        model: output?.model || "",
        error: output?.error || "",
        ...(file ? { fileKey } : {}),
      };
    };
    const serializedSources: SerializedSource[] = sources.map((source) => {
      const sourceFileKey = `source:${source.id}`;
      const reference2FileKey = `source:${source.id}:reference:2`;
      if (isStoredFile(source.file)) activeFiles.set(sourceFileKey, source.file);
      if (isStoredFile(source.reference2?.file)) activeFiles.set(reference2FileKey, source.reference2.file);
      return {
        id: source.id,
        name: source.name || source.file?.name || "",
        fileUrl: source.fileUrl || "",
        timelapseGenerated: Boolean(source.timelapseGenerated),
        timelapseSceneFrame: Boolean(source.timelapseSceneFrame || source.timelapseGenerated),
        timelapseEnding: Boolean(source.timelapseEnding),
        timelapseSequential: Boolean(source.timelapseSequential),
        timelapseSequenceWaiting: Boolean(source.timelapseSequenceWaiting),
        libraryId: source.libraryId || "",
        reference1SourceOutputId: source.reference1SourceOutputId || "",
        slotIndex: Number.isInteger(source.slotIndex) ? source.slotIndex : sources.indexOf(source),
        ...(isStoredFile(source.file) ? { fileKey: sourceFileKey } : {}),
        ...(source.reference2 ? {
          reference2: {
            name: source.reference2.name || source.reference2.file?.name || "",
            libraryId: source.reference2.libraryId || "",
            sourceOutputId: source.reference2.sourceOutputId || "",
            ...(isStoredFile(source.reference2.file) ? { fileKey: reference2FileKey } : {}),
          },
        } : {}),
        then: serializeOutput(source.then, `output:${source.id}:then`),
        now: serializeOutput(source.now, `output:${source.id}:now`),
      };
    });
    const validTransitionKeys = new Set(videoTransitions
      .filter((transition) => transition.fromSource && transition.toSource)
      .map((transition) => transition.key));
    const validPromptKeys = new Set(videoTransitions.map(transitionPromptKey));
    const validImagePromptKeys = new Set(sources.flatMap((source) => [
      imagePromptKey(source.id, "then"),
      imagePromptKey(source.id, "now"),
    ]));
    const serializedVideos: Record<string, SerializedVideo> = Object.fromEntries(Object.entries(videoStates)
      .filter(([pairKey]) => validTransitionKeys.has(pairKey))
      .map(([pairKey, video]) => {
        const fileKey = `video:${pairKey}`;
        const file = isStoredFile(video?.file) ? video.file : null;
        if (file) activeFiles.set(fileKey, file);
        return [pairKey, {
          status: video?.status || "idle",
          jobId: video?.jobId || "",
          fileUrl: video?.fileUrl || "",
          filename: video?.filename || "",
          modelLabel: video?.modelLabel || "",
          createdAt: video?.createdAt || "",
          timeoutDeadlineAt: video?.timeoutDeadlineAt || "",
          sourceSignature: video?.sourceSignature || "",
          error: video?.error || "",
          stale: Boolean(video?.stale),
          ...(file ? { fileKey } : {}),
        }];
      }));
    const snapshot: PersistedWorkflowSnapshot = {
      version: 1,
      sources: serializedSources,
      timelapsePromptJson,
      thenPrompt,
      nowPrompt,
      transitionPrompt,
      crossTransitionPrompt,
      videoPromptOverrides: Object.fromEntries(Object.entries(videoPromptOverrides)
        .filter(([pairKey, prompt]) => validPromptKeys.has(pairKey) && String(prompt || "").trim())),
      imagePromptOverrides: Object.fromEntries(Object.entries(imagePromptOverrides)
        .filter(([key, prompt]) => validImagePromptKeys.has(key) && String(prompt || "").trim())),
      settings: {
        imageModel,
        imageResolution,
        imageDetail,
        imageAspectRatio,
        imageRelaxMode,
        videoModel,
        videoQuality,
        videoDuration,
        videoAudio,
        crossTransitionEnabledByPair,
        includeNowThenInVideoBatch,
        defaultModelSettingsVersion: DEFAULT_MODEL_SETTINGS_VERSION,
        timelapseDefaultDurationVersion: TIMELAPSE_DEFAULT_DURATION_VERSION,
      },
      videoStates: serializedVideos,
    };

    fileSyncQueueRef.current = fileSyncQueueRef.current.catch(() => {}).then(async () => {
      try {
        for (const [key, file] of activeFiles) {
          if (storedFileRefsRef.current.get(key) === file) continue;
          await putWorkflowFile(key, file, workflowDatabaseName);
          storedFileRefsRef.current.set(key, file);
        }
        const obsoleteKeys = [...storedFileRefsRef.current.keys()].filter((key) => !activeFiles.has(key));
        await deleteWorkflowFiles(obsoleteKeys, workflowDatabaseName);
        obsoleteKeys.forEach((key) => storedFileRefsRef.current.delete(key));
        window.localStorage.setItem(workflowStorageKey, JSON.stringify(snapshot));
        onSnapshotSavedRef.current?.(summarizeWorkflowSnapshot(snapshot));
      } catch (saveError) {
        setError(saveError instanceof Error ? saveError.message : "Không lưu được workflow vào trình duyệt.");
      }
    });
  }, [
    workflowReady,
    userScope,
    sources,
    videoStates,
    pairs,
    videoTransitions,
    thenPrompt,
    nowPrompt,
    transitionPrompt,
    crossTransitionPrompt,
    timelapsePromptJson,
    videoPromptOverrides,
    imagePromptOverrides,
    imageModel,
    imageResolution,
    imageDetail,
    imageAspectRatio,
    imageRelaxMode,
    videoModel,
    videoQuality,
    videoDuration,
    videoAudio,
    crossTransitionEnabledByPair,
    includeNowThenInVideoBatch,
    workflowStorageKey,
    workflowDatabaseName,
  ]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (!imageStatus) return;
    if (!imageModelOptions.some(([value]) => value === imageModel)) {
      const fallbackModel = imageModelOptions[0]?.[0];
      if (fallbackModel) setImageModel(fallbackModel);
    }
  }, [imageModel, imageModelOptions, imageStatus]);

  useEffect(() => {
    if (!imageStatus) return;
    if (!imageResolutions.includes(imageResolution)) setImageResolution(imageResolutions[0] || "1440p");
  }, [imageResolution, imageResolutions, imageStatus]);

  useEffect(() => {
    if (detailLevels.length && !detailLevels.includes(imageDetail)) {
      setImageDetail(detailLevels.includes("medium") ? "medium" : detailLevels[0]);
    }
  }, [detailLevels, imageDetail]);

  useEffect(() => {
    if (!imageStatus && !gatewayImage) return;
    if (imageAspectOptions.length && !imageAspectOptions.includes(imageAspectRatio)) {
      setImageAspectRatio(imageAspectOptions.includes("1:1") ? "1:1" : imageAspectOptions[0]);
    }
  }, [imageAspectOptions, imageAspectRatio, imageStatus, gatewayImage]);

  useEffect(() => {
    const isHiddenModel = isVideoModelHiddenForWorkflow(videoModel, null, isTimelapse);
    if (!transitionStatus && !isHiddenModel) return;
    if (isHiddenModel || !videoModelOptions.some(([value]) => value === videoModel)) {
      const fallbackModel = videoModelOptions.find(([value]) => value === DEFAULT_VIDEO_MODEL_ID)?.[0]
        || videoModelOptions.find(([value]) => value === "v6")?.[0]
        || videoModelOptions[0]?.[0];
      if (fallbackModel) setVideoModel(fallbackModel);
    }
  }, [videoModel, videoModelOptions, transitionStatus, isTimelapse]);

  useEffect(() => {
    if (!transitionStatus && !gatewayVideo) return;
    if (videoQualityOptions.length && !videoQualityOptions.includes(videoQuality)) {
      setVideoQuality(videoQualityOptions.includes("1080p")
        ? "1080p"
        : videoQualityOptions.includes("720p") ? "720p" : videoQualityOptions[0]);
    }
    setVideoDuration((current) => {
      if (isMuseVideo) {
        return ([5, 10, 15] as const).reduce((closest, candidate) => (
          Math.abs(candidate - current) < Math.abs(closest - current) ? candidate : closest
        ), 5 as number);
      }
      if (isNovAiGrokSv9Video) {
        return ([6, 8, 10, 15] as const).reduce((closest, candidate) => (
          Math.abs(candidate - current) < Math.abs(closest - current) ? candidate : closest
        ), 6 as number);
      }
      if (isNovAiGrokSv22Video) {
        return ([5, 6, 8, 10, 12, 15] as const).reduce((closest, candidate) => (
          Math.abs(candidate - current) < Math.abs(closest - current) ? candidate : closest
        ), 5 as number);
      }
      if (isNovAiH3FastSv20Video) return 10;
      if (isNovAiH3VipSv20Video) {
        return ([4, 5, 6, 8, 10, 12, 15] as const).reduce((closest, candidate) => (
          Math.abs(candidate - current) < Math.abs(closest - current) ? candidate : closest
        ), 4 as number);
      }
      if (isNovAiOmniSv72Video) return Math.min(15, Math.max(3, Math.round(current)));
      if (isNovAiGrokSv53Video || isNovAiGrokSv75Video) return Math.min(15, Math.max(1, Math.round(current)));
      return Math.min(videoMaxDuration, Math.max(videoMinDuration, current));
    });
  }, [transitionStatus, gatewayVideo, isMuseVideo, isNovAiGrokSv9Video, isNovAiGrokSv22Video, isNovAiH3FastSv20Video, isNovAiH3VipSv20Video, isNovAiOmniSv72Video, isNovAiGrokSv53Video, isNovAiGrokSv75Video, videoMaxDuration, videoMinDuration, videoQuality, videoQualityOptions]);

  const handleVideoModelChange = (nextModel: string) => {
    if (isVideoModelHiddenForWorkflow(nextModel, null, isTimelapse)) return;
    setVideoModel(nextModel);
    if (!isTimelapse && nextModel === DEFAULT_MUSE_VIDEO_MODEL_ID) {
      setVideoDuration((current) => ([5, 10, 15] as const).reduce((closest, candidate) => (
        Math.abs(candidate - current) < Math.abs(closest - current) ? candidate : closest
      ), 5 as number));
      return;
    }
    if (!isTimelapse && nextModel === NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID) {
      setVideoQuality("1080p");
      setVideoDuration((current) => ([6, 8, 10, 15] as const).reduce((closest, candidate) => (
        Math.abs(candidate - current) < Math.abs(closest - current) ? candidate : closest
      ), 6 as number));
      return;
    }
    if (!isTimelapse && nextModel === NOVAI_GROK_VIDEO_15_SV22_MODEL_ID) {
      setVideoQuality("720p");
      setVideoDuration((current) => ([5, 6, 8, 10, 12, 15] as const).reduce((closest, candidate) => (
        Math.abs(candidate - current) < Math.abs(closest - current) ? candidate : closest
      ), 5 as number));
      return;
    }
    if (!isTimelapse && (nextModel === NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_ID || nextModel === NOVAI_GROK_VIDEO_SV75_MODEL_ID)) {
      setVideoQuality("720p");
      setVideoDuration((current) => Math.min(15, Math.max(1, Math.round(current))));
      return;
    }
    if (!isTimelapse && nextModel === NOVAI_OMNI_FLASH_SV72_MODEL_ID) {
      setVideoQuality("1080p");
      setVideoDuration((current) => Math.min(15, Math.max(3, Math.round(current))));
      return;
    }
    if (!isTimelapse && nextModel === NOVAI_MINIMAX_H3_FAST_SV20_MODEL_ID) {
      setVideoQuality("720p");
      setVideoDuration(10);
      return;
    }
    if (!isTimelapse && nextModel === NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID) {
      setVideoQuality("720p");
      setVideoDuration((current) => ([4, 5, 6, 8, 10, 12, 15] as const).reduce((closest, candidate) => (
        Math.abs(candidate - current) < Math.abs(closest - current) ? candidate : closest
      ), 4 as number));
      return;
    }
    const nextConfig = videoModelOptions.find(([value]) => value === nextModel)?.[1];
    const availableQualities = (nextConfig?.qualities || []).filter(
      (quality) => !HIDDEN_VIDEO_QUALITIES.has(String(quality).toLowerCase()),
    );
    if (availableQualities.length) {
      setVideoQuality(availableQualities.includes("1080p")
        ? "1080p"
        : availableQualities.includes("720p") ? "720p" : availableQualities[0]);
    }
  };

  useEffect(() => {
    if (activeTab !== workflowId) return undefined;
    let cancelled = false;
    let loading = false;
    const loadSettings = async () => {
      if (loading) return;
      loading = true;
      const [imageResult, videoResult] = await Promise.allSettled([
        fetch(`${API_BASE}/api/image-generation/status`, { cache: "no-store" }),
        fetch(`${API_BASE}/api/pixverse-transition/status`, { cache: "no-store" }),
      ]);
      loading = false;
      if (cancelled) return;
      if (imageResult.status === "fulfilled" && imageResult.value.ok) {
        try {
          setImageStatus((await imageResult.value.json()) as ImageStatusResponse);
        } catch {
          setImageStatus(null);
        }
      } else if (imageResult.status === "fulfilled" && (imageResult.value.status === 400 || imageResult.value.status === 401)) {
        const message = await readApiError(imageResult.value, "API key MaiVideo chưa hợp lệ. Hãy kiểm tra mục Cài đặt StoryAI.");
        if (!cancelled) setError((current) => current || message);
      }
      if (videoResult.status === "fulfilled" && videoResult.value.ok) {
        try {
          setTransitionStatus((await videoResult.value.json()) as TransitionStatusResponse);
        } catch {
          setTransitionStatus(null);
        }
      } else if (videoResult.status === "fulfilled" && (videoResult.value.status === 400 || videoResult.value.status === 401)) {
        const message = await readApiError(videoResult.value, "API key MaiVideo chưa hợp lệ. Hãy kiểm tra mục Cài đặt StoryAI.");
        if (!cancelled) setError((current) => current || message);
      }
    };
    void loadSettings();
    const timer = window.setInterval(() => { if (!document.hidden) void loadSettings(); }, 300_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [API_BASE, activeTab, workflowId]);

  const updateImageOutput = useCallback((sourceId: string, side: ImageSide, updates: Partial<ImageOutputState>) => {
    setSources((current) => current.map((source) => (
      source.id === sourceId ? { ...source, [side]: { ...source[side], ...updates } } : source
    )));
  }, []);

  const markPairVideoStaleForSource = useCallback((sourceId: string) => {
    const affectedKeys = new Set(videoTransitions
      .filter((transition) => transition.fromSource?.id === sourceId || transition.toSource?.id === sourceId)
      .map((transition) => transition.key));
    if (!affectedKeys.size) return;
    setVideoStates((current) => {
      let changed = false;
      const next = { ...current };
      affectedKeys.forEach((key) => {
        const video = current[key];
        if (!video || video.stale) return;
        next[key] = { ...video, stale: true };
        changed = true;
      });
      return changed ? next : current;
    });
  }, [videoTransitions]);

  const pollImages = useEffectEvent(async (signal: AbortSignal) => {
    const ids = pendingImageJobs.filter(id => !pausedImageJobIdsRef.current.has(id));
    try {
      for await (const updates of fetchImageStatuses(API_BASE, ids, signal)) {
        if (signal.aborted) return;
        for (const [jobId, job] of updates) {
          if (pausedImageJobIdsRef.current.has(jobId)) continue;
          if (!job) {
            setSources((current) => current.map((source) => {
              const updates: Partial<SourceTarget> = {};
              (["then", "now"] as const).forEach((candidate) => {
                const output = source[candidate];
                if (output?.jobId === jobId && ACTIVE_JOB_STATES.has(output.status)) {
                  updates[candidate] = {
                    ...output,
                    status: "error",
                    jobId: "",
                    error: "Job tạo ảnh không còn trong hàng đợi. Bạn có thể tạo lại ảnh.",
                  };
                }
              });
              return Object.keys(updates).length ? { ...source, ...updates } : source;
            }));
            continue;
          }
          const items = Array.isArray(job?.items) ? job.items : [];
          if (!items.length) continue;
          const itemResults = items.map((item, fallbackIndex) => {
            const itemIndex = Number.isInteger(item.index) ? Number(item.index) : fallbackIndex;
            const status = item.status === "canceled" || item.status === "cancelled" || job.status === "canceled" || job.status === "cancelled" ? "canceled"
              : item.status === "done" ? "done"
              : item.status === "error" || (job.status && ["error", "partial"].includes(job.status)) ? "error"
                : item.status && ACTIVE_JOB_STATES.has(item.status) ? item.status
                  : job.status === "completed" ? "done" : "running";
            const result = item.result || {};
            const fileUrl = result.file_url || result.url || "";
            const imageUrl = fileUrl ? buildAuthenticatedStaticUrl(API_BASE, fileUrl) : "";
            return { item, itemIndex, status, result, fileUrl, imageUrl };
          });
          setSources((current) => {
            if (pausedImageJobIdsRef.current.has(jobId)) return current;
            return current.map((source) => {
              const side = (["then", "now"] as const).find((candidate) => itemResults.some(({ itemIndex }) => (
                source[candidate]?.jobId === jobId
                && (Number.isInteger(source[candidate]?.jobItemIndex) ? source[candidate].jobItemIndex : 0) === itemIndex
              )));
              if (!side || !ACTIVE_JOB_STATES.has(source[side].status)) return source;
              const output = source[side];
              const match = itemResults.find(({ itemIndex }) => (
                itemIndex === (Number.isInteger(output.jobItemIndex) ? output.jobItemIndex : 0)
              ));
              if (!match) return source;
              const { item, status, result, fileUrl, imageUrl } = match;
              const outputStatus = status === "done" && !imageUrl
                ? "error"
                : status;
              const errorMessage = outputStatus === "error" || outputStatus === "canceled"
                ? item.error || item.cancel_message || job.error || job.cancel_message || (outputStatus === "canceled" ? "Đã dừng job ảnh và xoá tác vụ đang tạo trên PixVerse." : status === "done" ? "Job hoàn tất nhưng không có file ảnh kết quả." : "Tạo ảnh thất bại.")
                : "";
              const nextSource: SourceTarget = {
                ...source,
                ...(isTimelapse && source.timelapseSequential ? {
                  timelapseSequenceWaiting: Boolean(item.waiting_for_previous),
                } : {}),
                [side]: {
                  ...output,
                  status: outputStatus,
                  ...(outputStatus === "canceled" ? { jobId: "" } : {}),
                  ...(status === "done" && imageUrl ? {
                    file: null,
                    fileUrl,
                    url: imageUrl,
                    filename: result.filename || `${side}-${source.name || "image"}`,
                    model: item.model_label || item.model || imageModel,
                  } : {}),
                  error: errorMessage,
                },
              };
              return isTimelapse && source.timelapseGenerated && side === "then" && status === "done" && imageUrl
                ? { ...nextSource, file: null, fileUrl, url: imageUrl }
                : nextSource;
            });
          });
        }
      }
    } catch (error) {
      if (!signal.aborted && error instanceof Error && error.message === "MAIVIDEO_AUTH_REQUIRED") {
        setError(current => current || "API key MaiVideo không hợp lệ hoặc phiên đăng nhập đã hết hạn. Vui lòng kiểm tra mục Cài đặt StoryAI.");
      }
    }
  });

  useEffect(() => {
    if (activeTab !== workflowId || !hasPendingImages) return;
    const controller = new AbortController();
    let timer: number;
    const poll = async () => {
      await pollImages(controller.signal);
      if (!controller.signal.aborted) timer = window.setTimeout(poll, IMAGE_POLL_INTERVAL_MS);
    };
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [API_BASE, activeTab, hasPendingImages, workflowId]);

  // Adding or completing a job must not restart the timer for every other job.
  const hasPendingVideos = pendingVideoJobs.length > 0;
  const pollVideos = useEffectEvent(async (signal: AbortSignal) => {
    const ids = pendingVideoJobs.filter(id => !pausedVideoJobIdsRef.current.has(id));
    try {
      for await (const updates of fetchTransitionStatuses(API_BASE, ids, signal)) {
        if (signal.aborted) return;
        setVideoStates(current => {
          const next = { ...current };
          for (const [pairKey, previous] of Object.entries(current)) {
            const jobId = previous.jobId;
            if (!ACTIVE_JOB_STATES.has(previous.status) || pausedVideoJobIdsRef.current.has(jobId)) continue;
            const job = updates.get(jobId);
            if (job === null) {
              next[pairKey] = { ...previous, status: "error", error: "Job video không còn trong hàng đợi. Bạn có thể tạo lại video." };
              continue;
            }
            const item = job?.items?.[0];
            if (!job || !item) continue;
            const status = item.status === "canceled" || item.status === "cancelled" || job.status === "canceled" || job.status === "cancelled" ? "canceled"
              : item.status === "done" ? "done"
              : item.status === "error" || (job.status && ["error", "partial"].includes(job.status)) ? "error"
                : item.status && ACTIVE_JOB_STATES.has(item.status) ? item.status
                  : job.status === "completed" ? "done" : "running";
            const result = item.result || {};
            const fileUrl = result.file_url || result.video_url || "";
            next[pairKey] = {
              ...previous,
              status,
              createdAt: job.created_at || previous.createdAt || "",
              timeoutDeadlineAt: job.timeout_deadline_at !== undefined ? (job.timeout_deadline_at || "") : (previous.timeoutDeadlineAt || ""),
              displayPhase: ACTIVE_JOB_STATES.has(status) ? (item.display_phase || job.display_phase || "") : "",
              providerStatusObserved: ACTIVE_JOB_STATES.has(status) ? Boolean(item.provider_status_observed || job.provider_status_observed) : false,
              providerQueue: ACTIVE_JOB_STATES.has(status) ? (item.provider_queue || job.provider_queue || null) : null,
              waitingReason: ACTIVE_JOB_STATES.has(status) ? (job.waiting_reason || "") : "",
              ...(status === "done" ? { stale: false } : {}),
              ...(status === "done" && fileUrl ? {
                file: null,
                fileUrl,
                url: buildAuthenticatedStaticUrl(API_BASE, fileUrl),
                filename: result.filename || "then-and-now-transition.mp4",
                modelLabel: result.model_label || job.model_label || job.model,
              } : {}),
              error: status === "error" || status === "canceled" ? (item.error || job.error || job.cancel_message || (status === "canceled" ? "Đã dừng job và xoá tác vụ đang tạo trên PixVerse." : "Tạo video Transition thất bại.")) : "",
            };
          }
          return next;
        });
      }
    } catch (error) {
      if (!signal.aborted && error instanceof Error && error.message === "MAIVIDEO_AUTH_REQUIRED") {
        setError(current => current || "API key MaiVideo không hợp lệ hoặc phiên đăng nhập đã hết hạn. Vui lòng kiểm tra mục Cài đặt StoryAI.");
      }
      // Keep the last known state on network failures and retry on the next tick.
    }
  });

  useEffect(() => {
    if (activeTab !== workflowId || !hasPendingVideos) return;
    const controller = new AbortController();
    let inFlight = false;
    const timer = window.setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try { await pollVideos(controller.signal); }
      finally { inFlight = false; }
    }, TRANSITION_POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [API_BASE, activeTab, hasPendingVideos, workflowId]);

  const addSourceFiles = useCallback((
    fileList: FileList | File[] | null | undefined,
    {
      firstSlotIndex = null,
      side = "",
      singleTargetOnly = false,
      allowImporting = false,
    }: { firstSlotIndex?: number | null; side?: ImageSide | ""; singleTargetOnly?: boolean; allowImporting?: boolean } = {},
  ) => {
    if (sourceInputDisabled({ slotIndex: firstSlotIndex, side, allowImporting })) {
      setError(batchImageSides.length ? "Đang tạo ảnh hàng loạt. Hãy dùng nút Upload Then/Now riêng hoặc thao tác trên các ảnh chưa chạy." : "Ảnh này đang được tạo; hãy chờ job hoàn tất trước khi thay ảnh nguồn.");
      return;
    }
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const validFiles = files.map(normalizeSourceImageFile).filter((file): file is File => Boolean(file));
    const skipped = files.length - validFiles.length;
    if (!validFiles.length) {
      setError("Chỉ hỗ trợ ảnh JPG, PNG, WEBP, AVIF, GIF hoặc BMP.");
      return;
    }
    if (singleTargetOnly && firstSlotIndex !== null && Number.isInteger(firstSlotIndex)) {
      const available = Math.max(0, maxReferenceCount - sourceReferenceCount(sourceBySlot.get(firstSlotIndex)));
      if (validFiles.length > available) {
        setError(`Ô này chỉ còn ${available} vị trí ảnh tham chiếu trống.`);
        return;
      }
    }
    setError(skipped ? `Đã bỏ qua ${skipped} file không phải ảnh.` : "");
    const references = validFiles.map((file) => ({ file, url: createLocalUrl(file), name: file.name }));
    setNotice(isTimelapse
      ? `${validFiles.length} ảnh đã thêm theo thứ tự ${timelapseImageLabel(firstSlotIndex !== null && Number.isInteger(firstSlotIndex) ? firstSlotIndex : 0)} → các ảnh Now tiếp theo.`
      : side
        ? `Đã thêm ${validFiles.length} ảnh nguồn ${side === "then" ? "Then" : "Now"}${maxReferenceCount > 1 ? `; tối đa ${maxReferenceCount} ảnh tham chiếu cho mỗi ảnh mới, chỉ cần ảnh đầu tiên` : ""}.`
        : `${validFiles.length} ảnh đã thêm vào workflow theo thứ tự${maxReferenceCount > 1 ? `; cứ tối đa ${maxReferenceCount} ảnh liên tiếp sẽ dùng cho một ảnh Then / Now mới, ảnh tham chiếu thứ hai là tùy chọn` : ""}.`);
    setSources((current) => {
      const next = [...current];
      const step = side ? 2 : 1;
      let slotIndex = firstSlotIndex !== null && Number.isInteger(firstSlotIndex) ? firstSlotIndex : side === "now" ? 1 : 0;
      if (side === "then" && slotIndex % 2 !== 0) slotIndex += 1;
      if (side === "now" && slotIndex % 2 !== 1) slotIndex += 1;
      const findAtSlot = (slot: number) => next.find((source, index) => (Number.isInteger(source.slotIndex) ? source.slotIndex : index) === slot);

      references.forEach((reference) => {
        let target = findAtSlot(slotIndex);
        while (target && (
          sourceReferenceCount(target) >= maxReferenceCount
          || isImageTargetBatching(target.id, target.slotIndex % 2 === 0 ? "then" : "now")
          || busyImageKeys.has(`${target.id}:${target.slotIndex % 2 === 0 ? "then" : "now"}`)
          || ACTIVE_JOB_STATES.has(target[target.slotIndex % 2 === 0 ? "then" : "now"]?.status)
        )) {
          slotIndex += step;
          target = findAtSlot(slotIndex);
        }
        if (!target) {
          target = createSourceTarget(reference, slotIndex);
          next.push(target);
        } else if (!target.file) {
          target.file = reference.file;
          target.url = reference.url;
          target.name = reference.name;
          if (target.timelapseGenerated) {
            target.fileUrl = "";
            target.timelapseGenerated = false;
            target.then = createEmptyImageOutput();
            target.now = createEmptyImageOutput();
          }
          target.libraryId = "";
          target.reference1SourceOutputId = "";
        } else {
          target.reference2 = reference;
        }
      });
      return next.sort((left, right) => left.slotIndex - right.slotIndex);
    });
    if (sourcePasteTargetRef.current) {
      sourcePasteTargetRef.current = null;
      setSourcePasteTarget(null);
    }
  }, [createLocalUrl, isTimelapse, maxReferenceCount, sourceBySlot, sourceInputDisabled, batchImageSides.length, isImageTargetBatching, busyImageKeys]);

  const importExternalSourceUrls = async (
    urls: string[],
    { firstSlotIndex = null, singleTargetOnly = false }: { firstSlotIndex?: number | null; singleTargetOnly?: boolean } = {},
  ) => {
    if (!urls.length || isImportingExternalSources) return;
    setIsImportingExternalSources(true);
    setError("");
    setNotice(`Đang lấy ${urls.length} ảnh nguồn từ bên ngoài…`);
    try {
      const results = await Promise.allSettled(urls.map(async (url, index) => {
        const response = await fetch(`${API_BASE}/api/image-generation/import-reference-url`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
        });
        if (!response.ok) throw new Error(await readApiError(response, "Không thể tải ảnh từ URL này."));
        const file = normalizeSourceImageFile(createReferenceImageFile(await response.blob(), "external-source", index + 1));
        if (!file) throw new Error("Ảnh kéo vào không thuộc định dạng JPG, PNG, WEBP, AVIF, GIF hoặc BMP.");
        return file;
      }));
      const importedFiles = results
        .filter((result): result is PromiseFulfilledResult<File> => result.status === "fulfilled")
        .map((result) => result.value);
      const failedCount = results.length - importedFiles.length;
      if (importedFiles.length) addSourceFiles(importedFiles, { firstSlotIndex, singleTargetOnly, allowImporting: true });
      if (failedCount) {
        setError(`Đã thêm ${importedFiles.length} ảnh nguồn; không lấy được ${failedCount} ảnh. Hãy thử tải ảnh về máy rồi kéo lại.`);
      } else if (!importedFiles.length) {
        setError("Không lấy được ảnh nguồn. Hãy kéo trực tiếp ảnh hoặc tải ảnh về máy rồi thử lại.");
      } else {
        setError("");
      }
      setNotice(importedFiles.length ? `Đã thêm ${importedFiles.length} ảnh nguồn từ bên ngoài.` : "");
    } finally {
      setIsImportingExternalSources(false);
    }
  };

  const handleExternalSourceDrop = (
    event: React.DragEvent,
    { firstSlotIndex = null, side = "", singleTargetOnly = false }: { firstSlotIndex?: number | null; side?: ImageSide | ""; singleTargetOnly?: boolean } = {},
  ): boolean => {
    const dataTransfer = event.dataTransfer;
    const files = collectDroppedImageFiles(dataTransfer);
    const urls = collectDroppedImageUrls(dataTransfer);
    if (!files.length && !urls.length) return false;

    event.preventDefault();
    event.stopPropagation();
    if (isImportingExternalSources) {
      setError("Đang nhập ảnh từ bên ngoài. Chờ thao tác hiện tại hoàn tất rồi thử lại.");
      return true;
    }
    if (sourceInputDisabled({ slotIndex: firstSlotIndex, side }) || referenceTransferLockRef.current) {
      setError("Chờ thao tác đang chạy hoàn tất trước khi thêm ảnh nguồn.");
      return true;
    }
    if (files.length) {
      addSourceFiles(files, { firstSlotIndex, singleTargetOnly });
      return true;
    }
    void importExternalSourceUrls(urls, { firstSlotIndex, singleTargetOnly });
    return true;
  };

  useEffect(() => {
    if (activeTab !== workflowId) return undefined;
    const handleClipboardPaste = (event: ClipboardEvent) => {
      const imageItems = Array.from(event.clipboardData?.items || [])
        .filter((item) => item.kind === "file" && String(item.type || "").toLowerCase().startsWith("image/"));
      if (!imageItems.length) return;

      event.preventDefault();
      const target = sourcePasteTargetRef.current;
      if (sourceInputDisabled({ slotIndex: target?.slotIndex, side: target?.side }) || referenceTransferLockRef.current) {
        setError("Chờ thao tác đang chạy hoàn tất trước khi thêm ảnh nguồn.");
        return;
      }
      if (isImportingExternalSources) {
        setError("Đang nhập ảnh từ bên ngoài. Chờ thao tác hiện tại hoàn tất rồi thử lại.");
        return;
      }
      const files = imageItems.map((item) => normalizeSourceImageFile(item.getAsFile())).filter((file): file is File => Boolean(file));
      if (!files.length) {
        setError("Ảnh trong clipboard không thuộc định dạng JPG, PNG, WEBP, AVIF, GIF hoặc BMP.");
        return;
      }
      sourcePasteTargetRef.current = null;
      setSourcePasteTarget(null);
      addSourceFiles(files, {
        firstSlotIndex: target?.slotIndex !== undefined && Number.isInteger(target.slotIndex) ? target.slotIndex : null,
        side: target?.side || "",
        singleTargetOnly: target?.slotIndex !== undefined && Number.isInteger(target.slotIndex),
      });
      setNotice(target?.slotIndex !== undefined
        ? `Đã dán ${files.length} ảnh nguồn từ clipboard vào vị trí đã chọn.`
        : target?.side
          ? `Đã dán ${files.length} ảnh nguồn ${target.side === "then" ? "Then" : "Now"} từ clipboard.`
          : `Đã thêm ${files.length} ảnh nguồn từ clipboard.`);
    };
    window.addEventListener("paste", handleClipboardPaste);
    return () => window.removeEventListener("paste", handleClipboardPaste);
  }, [activeTab, addSourceFiles, isImportingExternalSources, sourceInputDisabled, workflowId]);

  const addSourceFileToSlot = (slotIndex: number, file: File | undefined) => {
    if (!file) return false;
    const normalizedFile = normalizeSourceImageFile(file);
    if (!normalizedFile) {
      setError("Chỉ hỗ trợ ảnh JPG, PNG, WEBP, AVIF, GIF hoặc BMP có định dạng file phù hợp.");
      return false;
    }
    const existing = sourceBySlot.get(slotIndex);
    if (sourceReferenceCount(existing) >= maxReferenceCount) {
      setError(`Ảnh kết quả này đã đủ ${maxReferenceCount} ảnh tham chiếu.`);
      return false;
    }
    addSourceFiles([normalizedFile], { firstSlotIndex: slotIndex, singleTargetOnly: true });
    if (sourcePasteTargetRef.current?.slotIndex === slotIndex) {
      sourcePasteTargetRef.current = null;
      setSourcePasteTarget(null);
    }
    return true;
  };

  const openSourceSlotUpload = (slotIndex: number) => {
    if (sourceInputDisabled({ slotIndex }) || sourceReferenceCount(sourceBySlot.get(slotIndex)) >= maxReferenceCount) return;
    sourceUploadSlotRef.current = slotIndex;
    sourceSlotFileInputRef.current?.click();
  };

  const openSourceSideUpload = (side: ImageSide) => {
    if (sourceInputDisabled({ side })) return;
    (side === "then" ? thenSourceFileInputRef : nowSourceFileInputRef).current?.click();
  };

  const selectSourcePasteTarget = (target: PasteTargetState) => {
    sourcePasteTargetRef.current = target;
    setSourcePasteTarget(target);
  };

  const isOutputUploadBlocked = (sourceId: string, side: ImageSide): boolean => {
    const source = sources.find((item) => item.id === sourceId);
    if (!source) return true;
    if (busyReferenceTransferSourceId) return true;
    const imageKey = `${sourceId}:${side}`;
    if (isImageTargetBatching(sourceId, side) || busyImageKeys.has(imageKey) || ACTIVE_JOB_STATES.has(source[side]?.status)) return true;
    return Boolean(batchVideos || videoTransitions.some((transition) => (
      (transition.fromSource?.id === sourceId && transition.fromSide === side)
      || (transition.toSource?.id === sourceId && transition.toSide === side)
    ) && (busyVideoKey === transition.key || ACTIVE_JOB_STATES.has(videoStates[transition.key]?.status))));
  };

  const openImageLibrary = async (
    outputTarget: { sourceId: string; side: ImageSide } | null = null,
    sourceSlotIndex: number | null = null,
    sourceSide: ImageSide | "" = "",
    bulkOutput = false,
  ) => {
    if (!outputTarget && sourceSlotIndex === null && !sourceSide && !bulkOutput && sourceInputDisabled()) {
      setError("Chờ thao tác ảnh nguồn đang chạy hoàn tất trước khi mở thư viện.");
      return;
    }
    if (outputTarget && isOutputUploadBlocked(outputTarget.sourceId, outputTarget.side)) {
      setError("Ảnh/video của cặp đang được xử lý. Hãy chờ job hoàn tất rồi chọn ảnh thay thế.");
      return;
    }
    if (sourceSlotIndex !== null && (sourceInputDisabled({ slotIndex: sourceSlotIndex }) || sourceReferenceCount(sourceBySlot.get(sourceSlotIndex)) >= maxReferenceCount)) {
      setError("Ảnh kết quả này đã đủ ảnh tham chiếu hoặc workflow đang xử lý.");
      return;
    }
    if (sourceSide && (sourceInputDisabled({ side: sourceSide }) || !["then", "now"].includes(sourceSide))) {
      setError("Không thể chọn ảnh nguồn cho Then / Now trong lúc workflow đang xử lý.");
      return;
    }
    setOutputImageLibraryTarget(outputTarget);
    setBulkOutputImageLibrary(bulkOutput);
    setImageLibrarySourceSlot(sourceSlotIndex);
    setImageLibrarySourceSide(sourceSide);
    setImageLibraryOpen(true);
    setImageLibraryLoading(true);
    setImageLibrarySelection([]);
    setError("");
    try {
      const response = await fetch(`${API_BASE}/api/media/images`, { cache: "no-store" });
      if (!response.ok) throw new Error(await readApiError(response, "Không tải được thư viện ảnh."));
      const data = (await response.json()) as { items?: LibraryImageItem[] };
      setImageLibraryItems((Array.isArray(data?.items) ? data.items : []).filter((item) => item.kind === "image" && item.file_url));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Không tải được thư viện ảnh.");
    } finally {
      setImageLibraryLoading(false);
    }
  };

  const closeImageLibrary = () => {
    setImageLibraryOpen(false);
    setOutputImageLibraryTarget(null);
    setBulkOutputImageLibrary(false);
    setImageLibrarySourceSlot(null);
    setImageLibrarySourceSide("");
  };

  const uploadOutputImage = (sourceId: string, side: ImageSide, file: File): boolean => {
    if (!file || !isImageFile(file)) {
      setError("File kết quả cần là ảnh JPG, PNG, WEBP hoặc AVIF.");
      return false;
    }
    const source = sources.find((item) => item.id === sourceId);
    if (!source || isOutputUploadBlocked(sourceId, side)) {
      setError("Ảnh/video của cặp đang được xử lý hoặc ảnh nguồn không còn trong workflow. Hãy chờ job hoàn tất rồi thử lại.");
      return false;
    }
    const compatibleFile = normalizeTransitionImageFile(file);
    if (!compatibleFile) {
      setError("PixVerse Transition nhận ảnh JPG, PNG, WEBP hoặc AVIF. Hãy đổi định dạng ảnh rồi upload lại.");
      return false;
    }
    revokeLocalUrl(source?.[side]?.url);
    const url = createLocalUrl(compatibleFile);
    setSources((current) => current.map((item) => item.id === sourceId ? {
      ...item,
      [side]: { status: "uploaded", jobId: "", file: compatibleFile, fileUrl: "", url, filename: compatibleFile.name, error: "" },
    } : item));
    markPairVideoStaleForSource(sourceId);
    setNotice(`Đã thay ảnh ${side === "then" ? "Then" : "Now"} bằng ảnh trong workflow.`);
    setError("");
    return true;
  };

  const uploadBulkOutputImages = (files: File[]): boolean => {
    const normalizedFiles = Array.from(files || []).map((file) => normalizeTransitionImageFile(file));
    if (!normalizedFiles.length) return false;
    if (normalizedFiles.some((file) => !file)) {
      setError("Tất cả file cần là ảnh JPG, PNG, WEBP hoặc AVIF để giữ đúng thứ tự Then / Now.");
      setNotice("");
      return false;
    }

    const sourceByPosition = new Map(sources.map((source, index) => [
      Number.isInteger(source.slotIndex) ? source.slotIndex : index,
      source,
    ]));
    let maxSourceSlot = Math.max(-1, ...sourceByPosition.keys());
    const createEmptyOutputSlots = !sources.length && !isTimelapse;
    const createdOutputSources: SourceTarget[] = [];
    const createdOutputSourceIds = new Set<string>();
    const assignments = normalizedFiles.map((file, index) => {
      let source = sourceByPosition.get(index);
      if (!source && createEmptyOutputSlots) {
        source = createSourceTarget({ file: null, url: "", name: `Ảnh ${index + 1}` }, index);
        sourceByPosition.set(index, source);
        createdOutputSources.push(source);
        createdOutputSourceIds.add(source.id);
        maxSourceSlot = Math.max(maxSourceSlot, index);
      }
      const side: ImageSide = index % 2 === 0 ? "then" : "now";
      return { file: file!, index, source, side };
    });
    const readyAssignments: Array<{ file: File; index: number; source: SourceTarget; side: ImageSide }> = [];
    let missingSourceCount = 0;
    let busyCount = 0;
    assignments.forEach((assignment) => {
      if (!assignment.source) {
        if (assignment.index <= maxSourceSlot) missingSourceCount += 1;
        return;
      }
      if (!createdOutputSourceIds.has(assignment.source.id)
        && isOutputUploadBlocked(assignment.source.id, assignment.side)) {
        busyCount += 1;
        return;
      }
      readyAssignments.push({ ...assignment, source: assignment.source });
    });
    if (!readyAssignments.length) {
      setError(maxSourceSlot < 0 || normalizedFiles.every((_, index) => index > maxSourceSlot || !sourceByPosition.has(index))
        ? "Không có ảnh nguồn ở các vị trí tương ứng để gắn ảnh kết quả."
        : "Các ô kết quả tương ứng đang có job chạy. Hãy chờ hoặc tạm dừng job rồi thử lại.");
      setNotice("");
      return false;
    }

    const outputsBySourceId = new Map<string, Partial<Pick<SourceTarget, "then" | "now">>>();
    readyAssignments.forEach(({ file, source, side }) => {
      revokeLocalUrl(source[side]?.url);
      const url = createLocalUrl(file);
      const outputs = outputsBySourceId.get(source.id) || {};
      outputs[side] = { status: "uploaded", jobId: "", file, fileUrl: "", url, filename: file.name, error: "" };
      outputsBySourceId.set(source.id, outputs);
      if (!createdOutputSourceIds.has(source.id)) {
        markPairVideoStaleForSource(source.id);
      }
    });
    setSources((current) => {
      const next = current.map((source) => outputsBySourceId.has(source.id)
        ? { ...source, ...outputsBySourceId.get(source.id) }
        : source);
      createdOutputSources.forEach((source) => {
        const extra = outputsBySourceId.get(source.id);
        if (extra) next.push({ ...source, ...extra });
      });
      return next.sort((left, right) => left.slotIndex - right.slotIndex);
    });

    const extraCount = Math.max(0, normalizedFiles.length - maxSourceSlot - 1);
    const skippedCount = busyCount + missingSourceCount + extraCount;
    const details = [
      busyCount ? `${busyCount} ảnh bỏ qua vì cặp đang xử lý` : "",
      missingSourceCount ? `${missingSourceCount} ảnh bỏ qua vì thiếu ảnh nguồn đúng vị trí` : "",
      extraCount ? `${extraCount} ảnh vượt quá số vị trí nguồn` : "",
    ].filter(Boolean);
    setError("");
    setNotice(`Đã gắn ${readyAssignments.length} ảnh kết quả theo thứ tự Ảnh 1 Then, Ảnh 2 Now, Ảnh 3 Then…${createdOutputSources.length ? `; đã tạo ${createdOutputSources.length} ô kết quả để bạn có thể bổ sung ảnh nguồn sau` : ""}${skippedCount ? `. ${details.join("; ")}.` : "."}`);
    return true;
  };

  const addSelectedLibraryImages = async () => {
    const selected = imageLibrarySelection
      .map((id) => imageLibraryItems.find((item) => item.id === id))
      .filter((item): item is LibraryImageItem => Boolean(item));
    if (!selected.length) return;
    setImageLibraryAdding(true);
    setError("");
    try {
      if (bulkOutputImageLibrary) {
        const files = await Promise.all(selected.map(async (item) => {
          const response = await fetch(buildAuthenticatedStaticUrl(API_BASE, item.file_url));
          if (!response.ok) throw new Error(`Không tải được ảnh “${item.title || item.file_name}”.`);
          const file = normalizeTransitionImageFile(mediaFileFromBlob(await response.blob(), item.file_name || item.title || "then-now-output.png"));
          if (!file) throw new Error(`Ảnh “${item.title || item.file_name}” không ở định dạng JPG, PNG, WEBP hoặc AVIF.`);
          return file;
        }));
        if (uploadBulkOutputImages(files)) closeImageLibrary();
        return;
      }
      if (outputImageLibraryTarget) {
        if (selected.length !== 1) throw new Error("Chọn đúng một ảnh để thay cho ảnh Then hoặc Now.");
        const [item] = selected;
        const response = await fetch(buildAuthenticatedStaticUrl(API_BASE, item.file_url));
        if (!response.ok) throw new Error(`Không tải được ảnh “${item.title || item.file_name}”.`);
        const file = mediaFileFromBlob(await response.blob(), item.file_name || "image-from-library.png");
        if (uploadOutputImage(outputImageLibraryTarget.sourceId, outputImageLibraryTarget.side, file)) {
          setImageLibraryOpen(false);
          setOutputImageLibraryTarget(null);
          setImageLibrarySourceSlot(null);
          setImageLibrarySourceSide("");
        }
        return;
      }
      if (imageLibrarySourceSlot !== null) {
        const availableReferenceSlots = Math.max(0, maxReferenceCount - sourceReferenceCount(sourceBySlot.get(imageLibrarySourceSlot)));
        if (selected.length > availableReferenceSlots) throw new Error(`Chọn tối đa ${availableReferenceSlots} ảnh tham chiếu cho ô này.`);
        const files = await Promise.all(selected.map(async (item) => {
          const response = await fetch(buildAuthenticatedStaticUrl(API_BASE, item.file_url));
          if (!response.ok) throw new Error(`Không tải được ảnh “${item.title || item.file_name}”.`);
          return normalizeSourceImageFile(mediaFileFromBlob(await response.blob(), item.file_name || item.title || "image-from-library.png"));
        }));
        const validFiles = files.filter((file): file is File => Boolean(file));
        if (validFiles.length !== files.length) throw new Error("Có ảnh trong Media Library không ở định dạng được hỗ trợ.");
        addSourceFiles(validFiles, { firstSlotIndex: imageLibrarySourceSlot, singleTargetOnly: true });
        setImageLibraryOpen(false);
        setImageLibrarySourceSlot(null);
        setImageLibrarySourceSide("");
        return;
      }
      const imports = await Promise.all(selected.map(async (item) => {
        const response = await fetch(buildAuthenticatedStaticUrl(API_BASE, item.file_url));
        if (!response.ok) throw new Error(`Không tải được ảnh “${item.title || item.file_name}”.`);
        const file = normalizeSourceImageFile(mediaFileFromBlob(await response.blob(), item.file_name || "image-from-library.png"));
        if (!file) throw new Error(`Ảnh “${item.title || item.file_name}” không ở định dạng được hỗ trợ.`);
        return file;
      }));
      addSourceFiles(imports, { side: imageLibrarySourceSide });
      setImageLibraryOpen(false);
      setOutputImageLibraryTarget(null);
      setImageLibrarySourceSlot(null);
      setImageLibrarySourceSide("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Không thể lấy ảnh từ thư viện.");
    } finally {
      setImageLibraryAdding(false);
    }
  };

  const moveSourceToSlot = (sourceId: string, targetSlot: number) => {
    if (sourceOrderLocked || !sourceId || !Number.isInteger(targetSlot) || targetSlot < 0) return;
    const movingSource = sources.find((source) => source.id === sourceId);
    if (!movingSource) return;
    const movingSlot = Number.isInteger(movingSource.slotIndex) ? movingSource.slotIndex : sources.indexOf(movingSource);
    if (movingSlot === targetSlot) return;
    const targetSource = sources.find((source, index) => (Number.isInteger(source.slotIndex) ? source.slotIndex : index) === targetSlot);
    const movedSources = [
      { sourceId, fromSlot: movingSlot, toSlot: targetSlot },
      ...(targetSource ? [{ sourceId: targetSource.id, fromSlot: targetSlot, toSlot: movingSlot }] : []),
    ].filter((item) => item.fromSlot % 2 !== item.toSlot % 2);

    setSources((current) => {
      const moving = current.find((source) => source.id === sourceId);
      if (!moving) return current;
      const currentMovingSlot = Number.isInteger(moving.slotIndex) ? moving.slotIndex : current.indexOf(moving);
      if (currentMovingSlot === targetSlot) return current;
      const target = current.find((source, index) => (Number.isInteger(source.slotIndex) ? source.slotIndex : index) === targetSlot);
      const moveAcrossRole = (source: SourceTarget, fromSlot: number, toSlot: number): SourceTarget => (
        isTimelapse || fromSlot % 2 === toSlot % 2
          ? { ...source, slotIndex: toSlot }
          : { ...source, slotIndex: toSlot, then: source.now, now: source.then }
      );
      return current.map((source) => source.id === sourceId
        ? moveAcrossRole(source, currentMovingSlot, targetSlot)
        : target && source.id === target.id ? moveAcrossRole(source, targetSlot, currentMovingSlot) : source)
        .sort((left, right) => left.slotIndex - right.slotIndex);
    });

    if (movedSources.length) {
      setImagePromptOverrides((current) => {
        const next = { ...current };
        movedSources.forEach(({ sourceId: movedSourceId }) => {
          const thenKey = imagePromptKey(movedSourceId, "then");
          const nowKey = imagePromptKey(movedSourceId, "now");
          const hadThenPrompt = Object.prototype.hasOwnProperty.call(current, thenKey);
          const hadNowPrompt = Object.prototype.hasOwnProperty.call(current, nowKey);
          if (hadThenPrompt) next[nowKey] = current[thenKey];
          else delete next[nowKey];
          if (hadNowPrompt) next[thenKey] = current[nowKey];
          else delete next[thenKey];
        });
        return next;
      });
    }
  };

  const reorderSource = (sourceId: string, targetId: string) => {
    if (sourceOrderLocked || !sourceId || !targetId || sourceId === targetId) return;
    const target = sources.find((source) => source.id === targetId);
    if (!target) return;
    const targetSlot = Number.isInteger(target.slotIndex) ? target.slotIndex : sources.indexOf(target);
    moveSourceToSlot(sourceId, targetSlot);
  };

  const moveSource = (sourceId: string, direction: number) => {
    if (sourceOrderLocked) return;
    const moving = sources.find((source) => source.id === sourceId);
    if (!moving) return;
    const movingSlot = Number.isInteger(moving.slotIndex) ? moving.slotIndex : sources.indexOf(moving);
    moveSourceToSlot(sourceId, movingSlot + direction);
  };

  const removeSourceReference = (sourceId: string, referenceIndex: number) => {
    const source = sources.find((item) => item.id === sourceId);
    if (!source) return;
    const sourceSlotIndex = Number.isInteger(source.slotIndex) ? source.slotIndex : sources.indexOf(source);
    if (sourceInputDisabled({ slotIndex: sourceSlotIndex })) return;

    if (referenceIndex === 0) {
      revokeLocalUrl(source.url);
      if (source.reference2?.file) {
        const ref2 = source.reference2;
        setSources((current) => current.map((item) => item.id === sourceId ? {
          ...item,
          file: ref2.file,
          url: ref2.url,
          name: ref2.name || ref2.file?.name || "",
          libraryId: ref2.libraryId || "",
          reference1SourceOutputId: ref2.sourceOutputId || "",
          reference2: null,
        } : item));
      } else {
        setSources((current) => current.map((item) => item.id === sourceId ? {
          ...item,
          file: null,
          url: "",
          name: "",
          libraryId: "",
          reference1SourceOutputId: "",
        } : item));
      }
    } else if (referenceIndex === 1 && source.reference2?.file) {
      revokeLocalUrl(source.reference2.url);
      setSources((current) => current.map((item) => item.id === sourceId ? { ...item, reference2: null } : item));
    } else {
      return;
    }

    setError("");
    setNotice(`Đã xóa ảnh tham chiếu ${referenceIndex + 1} khỏi ảnh nguồn ${source.slotIndex % 2 === 0 ? "Then" : "Now"}.`);
  };

  const removeSource = (sourceId: string) => {
    if (sourceOrderLocked) return;
    const removed = sources.find((source) => source.id === sourceId);
    if (removed) {
      revokeLocalUrl(removed.url);
      revokeLocalUrl(removed.reference2?.url);
      revokeLocalUrl(removed.then?.url);
      revokeLocalUrl(removed.now?.url);
    }
    const affectedKeys = new Set(videoTransitions
      .filter((transition) => transition.fromSource?.id === sourceId || transition.toSource?.id === sourceId)
      .map((transition) => transition.key));
    const affectedPromptKeys = new Set(videoTransitions
      .filter((transition) => transition.fromSource?.id === sourceId || transition.toSource?.id === sourceId)
      .map(transitionPromptKey));
    affectedKeys.forEach((key) => revokeLocalUrl(videoStates[key]?.url));
    setSources((current) => current.filter((source) => source.id !== sourceId));
    setImagePromptOverrides((current) => {
      const next = { ...current };
      delete next[imagePromptKey(sourceId, "then")];
      delete next[imagePromptKey(sourceId, "now")];
      return next;
    });
    setVideoStates((current) => Object.fromEntries(
      Object.entries(current).filter(([key]) => !affectedKeys.has(key)),
    ));
    setVideoPromptOverrides((current) => Object.fromEntries(
      Object.entries(current).filter(([key]) => !affectedPromptKeys.has(key)),
    ));
  };

  const removeAllSources = () => {
    if (isImportingExternalSources || busyReferenceTransferSourceId || !sources.length) return;
    const activeJobs = busyImageKeys.size > 0
      || batchImageSides.length > 0
      || Boolean(busyVideoKey)
      || Boolean(batchVideos)
      || sources.some((source) => [source.then, source.now].some((output) => ACTIVE_JOB_STATES.has(output?.status)))
      || Object.values(videoStates).some((video) => ACTIVE_JOB_STATES.has(video?.status));
    const confirmed = typeof window === "undefined"
      || window.confirm(`Xóa toàn bộ ${sources.length} ảnh nguồn, ảnh Then/Now mới, video và prompt riêng khỏi workflow này? Prompt chung và cài đặt model được giữ lại.${activeJobs ? " Job đang chạy sẽ tiếp tục ở nền; kết quả của chúng sẽ không được gắn lại vào workflow và có thể xuất hiện trong Media Library." : " Bản đã lưu trong Media Library không bị xóa."}`);
    if (!confirmed) return;
    try {
      const saved = JSON.parse(window.localStorage.getItem(workflowStorageKey) || "null") as PersistedWorkflowSnapshot | null;
      if (saved?.version === 1) {
        const clearedSnapshot = {
          ...saved,
          sources: [],
          videoStates: {},
          imagePromptOverrides: {},
          videoPromptOverrides: {},
        };
        window.localStorage.setItem(workflowStorageKey, JSON.stringify(clearedSnapshot));
        onSnapshotSavedRef.current?.(summarizeWorkflowSnapshot(clearedSnapshot));
      }
    } catch {
      window.localStorage.removeItem(workflowStorageKey);
    }
    sources.forEach((source) => {
      revokeLocalUrl(source.url);
      revokeLocalUrl(source.reference2?.url);
      revokeLocalUrl(source.then?.url);
      revokeLocalUrl(source.now?.url);
    });
    Object.values(videoStates).forEach((video) => revokeLocalUrl(video?.url));
    setSources([]);
    setVideoStates({});
    setImagePromptOverrides({});
    setVideoPromptOverrides({});
    setError("");
    setNotice("Đã xóa ảnh nguồn, ảnh Then/Now mới, video và prompt riêng khỏi workflow. Prompt chung, cài đặt model và Media Library được giữ nguyên.");
  };

  const imageOutputIsReady = (output: ImageOutputState | null | undefined): boolean => Boolean(
    output && ((typeof File !== "undefined" && output.file instanceof File) || output.fileUrl || output.url)
      && !ACTIVE_JOB_STATES.has(output.status),
  );

  const transitionFrameOutput = (source: SourceTarget | null | undefined, side: ImageSide): ImageOutputState | null => {
    if (!isTimelapse) return source?.[side] || null;
    if (!source) return null;
    if (source.file || source.url) {
      return { file: source.file || null, fileUrl: "", url: source.url || "", filename: source.file?.name || source.name || "", status: "uploaded", jobId: "", error: "" };
    }
    if (imageOutputIsReady(source.then)) return source.then;
    return { file: null, fileUrl: source.fileUrl || "", url: "", filename: source.name || "", status: source.then?.status || "uploaded", jobId: "", error: "" };
  };

  const transitionFrameIsReady = (source: SourceTarget | null | undefined, side: ImageSide): boolean => {
    if (!isTimelapse) return imageOutputIsReady(source?.[side]);
    return Boolean(source && !ACTIVE_JOB_STATES.has(source.then?.status)
      && (source.file || source.url || imageOutputIsReady(source.then) || source.fileUrl));
  };

  const resolveOutputFile = async (output: ImageOutputState | null | undefined, fallbackName: string): Promise<File> => {
    const currentFile = fileFromResult(output);
    let file = currentFile;
    if (!file) {
      const fileUrl = output?.fileUrl || output?.url;
      if (!fileUrl) throw new Error("Cần có đủ ảnh Then và Now trước khi tạo video.");
      const response = await fetch(buildAuthenticatedStaticUrl(API_BASE, fileUrl));
      if (!response.ok) {
        const reason = await readApiError(response, `Không tải được ảnh ${fallbackName} để gửi PixVerse.`);
        throw new Error(reason);
      }
      const blob = await response.blob();
      file = mediaFileFromBlob(blob, output?.filename || fallbackName);
    }
    const transitionFile = normalizeTransitionImageFile(file);
    if (!transitionFile) throw new Error(`Ảnh ${fallbackName} phải là JPG, PNG, WEBP hoặc AVIF để tạo video Transition.`);
    return transitionFile;
  };

  const resolveSourceReferenceFile = async (output: ImageOutputState | null | undefined, fallbackName: string): Promise<File> => {
    let file = fileFromResult(output);
    if (!file) {
      const fileUrl = output?.fileUrl || output?.url;
      if (!fileUrl) throw new Error("Chưa có ảnh Now mới để dùng làm ảnh tham chiếu.");
      const response = await fetch(buildAuthenticatedStaticUrl(API_BASE, fileUrl));
      if (!response.ok) throw new Error("Không tải được ảnh Now mới để dùng làm ảnh tham chiếu.");
      file = mediaFileFromBlob(await response.blob(), output?.filename || fallbackName);
    }
    const sourceFile = normalizeSourceImageFile(file);
    if (!sourceFile) throw new Error("Ảnh Now mới không thuộc định dạng ảnh được hỗ trợ.");
    return sourceFile;
  };

  const generateImageForSource = async (sourceId: string, side: ImageSide, { quiet = false }: { quiet?: boolean } = {}): Promise<boolean> => {
    if (isTimelapse) return false;
    if (referenceTransferLockRef.current) return false;
    const source = sources.find((item) => item.id === sourceId);
    if (!source) {
      if (!quiet) setError("Ảnh nguồn không còn trong workflow. Hãy thêm lại ảnh nguồn rồi tạo ảnh.");
      return false;
    }
    const prompt = String(promptForImage(source, side) || "").trim();
    const key = `${sourceId}:${side}`;
    const sourceSlotIndex = Number.isInteger(source.slotIndex) ? source.slotIndex : sources.indexOf(source);
    const referenceReady = hasMinimumSourceReference(source);
    if (!referenceReady) {
      const message = "Cần ít nhất 1 ảnh tham chiếu trước khi tạo ảnh Then / Now.";
      updateImageOutput(sourceId, side, { status: "error", error: message });
      if (!quiet) setError(message);
      return false;
    }
    if (!prompt) {
      const message = `Nhập prompt tạo ảnh ${side === "then" ? "Then" : "Now"} trước khi gửi.`;
      updateImageOutput(sourceId, side, { status: "error", error: message });
      if (!quiet) setError(message);
      return false;
    }
    if (batchVideos) {
      if (!quiet) setError("Đang gửi video hàng loạt. Hãy chờ lượt gửi hoàn tất rồi tạo lại ảnh.");
      return false;
    }
    if (!quiet && isImageTargetBatching(sourceId, side)) {
      setError("Ảnh này đang nằm trong lượt tạo hàng loạt. Bạn vẫn có thể thao tác với các ảnh khác.");
      return false;
    }
    if (imageSubmissionLocksRef.current.has(key) || busyImageKeys.has(key) || ACTIVE_JOB_STATES.has(source[side]?.status)) return false;
    imageSubmissionLocksRef.current.add(key);
    setBusyImageKeys((current) => new Set(current).add(key));
    if (!quiet) {
      setError("");
      setNotice("");
    }
    try {
      const clippedPrompt = prompt.slice(0, imagePromptMaxLength);
      const includeDetailLevel = detailLevels.includes(imageDetail);
      const refEntries: Array<{ file: File; name: string }> = [];
      if (source.file) {
        refEntries.push({
          file: source.file,
          name: source.file.name || `source-${side}-${sourceSlotIndex + 1}.png`,
        });
      }
      if (source.reference2?.file) {
        refEntries.push({
          file: source.reference2.file,
          name: source.reference2.file.name || `source-${side}-2.png`,
        });
      }
      const rawByteSize = refEntries.reduce((sum, entry) => sum + (entry.file.size || 0), 0);
      const jsonPayload = !gatewayImage && rawByteSize <= MAX_JSON_UPLOAD_BYTES
        ? {
            prompts: [clippedPrompt],
            model: imageModel,
            resolution: imageResolution,
            aspect_ratio: imageAspectRatio,
            relax_mode: Boolean(effectiveImageRelaxMode),
            ...(includeDetailLevel ? { detail_level: imageDetail } : {}),
            reference_images: await Promise.all(
              refEntries.map(async (entry) => ({
                name: entry.name,
                type: entry.file.type || "image/png",
                data_url: await fileToDataUrl(entry.file),
              })),
            ),
          }
        : null;
      const buildFormData = () => {
        const formData = new FormData();
        formData.append("prompts", JSON.stringify([clippedPrompt]));
        formData.append("model", imageModel);
        formData.append("aspect_ratio", imageAspectRatio);
        if (!gatewayImage) {
          formData.append("resolution", imageResolution);
          formData.append("relax_mode", effectiveImageRelaxMode ? "true" : "false");
          if (includeDetailLevel) formData.append("detail_level", imageDetail);
        }
        refEntries.forEach((entry) => {
          formData.append("reference_image_urls", entry.file, entry.name);
        });
        return formData;
      };
      const response = gatewayImage
        ? await fetch(`${API_BASE}/gateway-image`, { method: "POST", body: buildFormData() })
        : await postThenAndNowUpload(`${API_BASE}/api/image-generation/bulk`, jsonPayload, buildFormData, rawByteSize);
      if (!response.ok) throw new Error(await readApiError(response, "Không gửi được job tạo ảnh."));
      const data = (await response.json()) as {
        success?: boolean;
        detail?: string;
        job?: { id?: string; status?: string };
        quota?: ImageStatusResponse["image_quota"];
      };
      if (!data?.success || !data?.job?.id) throw new Error(data?.detail || "Không tạo được job ảnh.");
      if (data?.quota) setImageStatus((current) => (current ? { ...current, image_quota: data.quota } : current));
      updateImageOutput(sourceId, side, { status: data.job.status || "queued", jobId: data.job.id, error: "" });
      markPairVideoStaleForSource(sourceId);
      return true;
    } catch (requestError) {
      const msg = formatNetworkFetchError(requestError, "Không thể tạo ảnh.");
      updateImageOutput(sourceId, side, { status: "error", error: msg });
      if (!quiet) setError(msg);
      return false;
    } finally {
      setBusyImageKeys((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      imageSubmissionLocksRef.current.delete(key);
    }
  };

  const pauseImageForSource = async (sourceId: string, side: ImageSide) => {
    const source = sources.find((item) => item.id === sourceId);
    const output = source?.[side];
    if (!output?.jobId || !ACTIVE_JOB_STATES.has(output.status)) return;
    const jobId = output.jobId;
    pausedImageJobIdsRef.current.add(jobId);
    setSources((current) => current.map((item) => {
      if (item.id !== sourceId || item[side]?.jobId !== jobId) return item;
      return { ...item, [side]: { ...item[side], status: "canceled", jobId: "", error: "" } };
    }));
    setBusyImageKeys((current) => {
      const next = new Set(current);
      next.delete(`${sourceId}:${side}`);
      return next;
    });
    imageSubmissionLocksRef.current.delete(`${sourceId}:${side}`);
    setError("");
    const pausesCurrentBatch = imageBatchTargetKeysRef.current.get(side)?.has(`${sourceId}:${side}`) || false;
    if (pausesCurrentBatch) imageBatchPauseRef.current.set(side, true);
    setNotice(`Đang dừng tạo ảnh…${pausesCurrentBatch ? " Đang dừng gửi các ảnh tiếp theo trong lượt hàng loạt." : ""}`);
    try {
      const response = jobId.startsWith("tan-")
        ? await fetch(`${API_BASE}/gateway-image?id=${encodeURIComponent(jobId)}`, { method: "DELETE" })
        : await fetch(`${API_BASE}/api/image-generation/bulk/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
      if (!response.ok) throw new Error(await readApiError(response, "Không thể hủy tác vụ tạo ảnh."));
      const data = (await response.json()) as {
        quota?: ImageStatusResponse["image_quota"];
        job?: { cancel_message?: string };
      };
      if (data?.quota) setImageStatus((current) => (current ? { ...current, image_quota: data.quota } : current));
      const cancelMsg = data?.job?.cancel_message || "Đã dừng job ảnh và xoá tác vụ đang tạo trên PixVerse.";
      setNotice(`${cancelMsg}${pausesCurrentBatch ? " Đã dừng gửi các ảnh tiếp theo trong lượt hàng loạt." : ""} Bạn có thể upload ảnh thủ công hoặc tạo lại ảnh ngay.`);
    } catch (cancelErr) {
      setError(cancelErr instanceof Error ? cancelErr.message : "Đã dừng theo dõi nhưng chưa xác nhận hủy tác vụ trên máy chủ.");
    }
  };

  const generateImageBatch = async (side: ImageSide) => {
    if (isTimelapse) return;
    if (referenceTransferLockRef.current || imageBatchLockRef.current.has(side)) return;
    const targets = availableImageTargets[side];
    if (!targets.length) {
      setNotice(`Không có ảnh ${side === "then" ? "Then" : "Now"} cần tạo hàng loạt. Ảnh đã có kết quả, thiếu nguồn hoặc thiếu prompt sẽ được bỏ qua.`);
      return;
    }
    imageBatchLockRef.current.add(side);
    const targetKeys = targets.map((source) => `${source.id}:${side}`);
    imageBatchTargetKeysRef.current.set(side, new Set(targetKeys));
    imageBatchPauseRef.current.set(side, false);
    setBatchImageTargetKeys((current) => ({ ...current, [side]: targetKeys }));
    setBatchImageSides((current) => (current.includes(side) ? current : [...current, side]));
    setError("");
    setNotice("");
    let submitted = 0;
    let failed = 0;
    let batchPaused = false;
    try {
      for (const source of targets) {
        if (imageBatchPauseRef.current.get(side)) {
          batchPaused = true;
          break;
        }
        if (await generateImageForSource(source.id, side, { quiet: true })) submitted += 1;
        else failed += 1;
      }
    } finally {
      batchPaused = batchPaused || Boolean(imageBatchPauseRef.current.get(side));
      imageBatchLockRef.current.delete(side);
      imageBatchTargetKeysRef.current.delete(side);
      imageBatchPauseRef.current.delete(side);
      setBatchImageTargetKeys((current) => ({ ...current, [side]: [] }));
      setBatchImageSides((current) => current.filter((activeSide) => activeSide !== side));
    }
    if (batchPaused) {
      setError(failed ? `${failed} ảnh không gửi được trước khi tạm dừng lượt hàng loạt.` : "");
      setNotice(`Đã tạm dừng lượt gửi ảnh ${side === "then" ? "Then" : "Now"} sau ${submitted}/${targets.length} ảnh. Các job đã gửi vẫn tiếp tục được poll; ảnh đang tạm dừng có thể upload thủ công hoặc tạo lại.`);
      return;
    }
    if (failed) {
      setError(`Đã gửi ${submitted}/${targets.length} ảnh ${side === "then" ? "Then" : "Now"}; ${failed} ảnh không gửi được. Xem lỗi trên từng ảnh để xử lý.`);
      setNotice("");
    } else {
      setError("");
      setNotice(`Đã gửi ${submitted}/${targets.length} job tạo ảnh ${side === "then" ? "Then" : "Now"}. Tiến độ sẽ cập nhật tự động.`);
    }
  };

  const copyTimelapsePromptJson = async () => {
    const copied = await copyTextToClipboard(timelapsePromptJson);
    if (!copied) {
      setError("Không thể sao chép JSON vào clipboard.");
      setNotice("");
      return;
    }
    setError("");
    setNotice("Đã copy JSON vào clipboard.");
  };

  const applyTimelapsePreset = (preset: (typeof TIMELAPSE_PRESET_TEMPLATES)[number]) => {
    if (!preset?.json) return;
    setTimelapsePromptJson(preset.json);
    setImagePromptOverrides({});
    setVideoPromptOverrides({});
    setError("");
    setNotice(`Đã nạp mẫu "${preset.title}". Bạn có thể chỉnh sửa trực tiếp trong ô bên dưới.`);
  };

  const handleBulkOutputFileInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    if (files.length) uploadBulkOutputImages(files);
    event.target.value = "";
  };

  const removeImageOutput = (sourceId: string, side: ImageSide) => {
    const source = sources.find((item) => item.id === sourceId);
    const output = source?.[side];
    if (!source || !output) return;
    if (isOutputUploadBlocked(sourceId, side) || sourceHasBusyVideo(source)) {
      setError("Ảnh/video của cặp đang được xử lý. Hãy chờ job hoàn tất rồi xóa ảnh kết quả.");
      return;
    }
    revokeLocalUrl(output.url);
    updateImageOutput(sourceId, side, createEmptyImageOutput());
    markPairVideoStaleForSource(sourceId);
    setError("");
    setNotice(`Đã xóa ảnh ${side === "then" ? "Then" : "Now"} mới khỏi workflow. Bản trong Media Library không bị xóa.`);
  };

  const openOutputUpload = (sourceId: string, side: ImageSide) => {
    if (isOutputUploadBlocked(sourceId, side)) {
      setError("Ảnh/video của cặp đang được xử lý. Hãy chờ job hoàn tất rồi upload ảnh thay thế.");
      return;
    }
    outputUploadTargetRef.current = { sourceId, side };
    outputFileInputRef.current?.click();
  };

  const handleOutputFileInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const target = outputUploadTargetRef.current;
    if (file && target) uploadOutputImage(target.sourceId, target.side, file);
    event.target.value = "";
  };

  const attachNowOutputAsThenReference = async (nowSource: SourceTarget | null | undefined) => {
    if (!nowSource || !imageOutputIsReady(nowSource.now)) throw new Error("Chưa có ảnh Now mới để dùng làm ảnh tham chiếu.");
    const nowSlotIndex = Number.isInteger(nowSource.slotIndex) ? nowSource.slotIndex : sources.indexOf(nowSource);
    const thenSlotIndex = nowSlotIndex - 1;
    if (thenSlotIndex < 0) return "skipped";
    const thenSource = sourceBySlot.get(thenSlotIndex);
    const isLinkedPrimary = thenSource?.reference1SourceOutputId === nowSource.id;
    const isLinkedSecondary = thenSource?.reference2?.sourceOutputId === nowSource.id;
    const wasAlreadyLinked = isLinkedPrimary || isLinkedSecondary;
    if (!wasAlreadyLinked && sourceReferenceCount(thenSource) >= maxReferenceCount) return "full";

    const file = await resolveSourceReferenceFile(nowSource.now, `now-${Math.floor(nowSlotIndex / 2) + 1}-reference.png`);
    const reference: SourceReference = {
      file,
      url: createLocalUrl(file),
      name: file.name || nowSource.now.filename || "Ảnh Now mới",
      libraryId: "",
      sourceOutputId: nowSource.id,
    };

    if (!thenSource) {
      setSources((current) => {
        if (current.some((source, index) => (Number.isInteger(source.slotIndex) ? source.slotIndex : index) === thenSlotIndex)) {
          revokeLocalUrl(reference.url);
          return current;
        }
        return [...current, createSourceTarget(reference, thenSlotIndex)].sort((left, right) => left.slotIndex - right.slotIndex);
      });
      return "added";
    }

    const usePrimaryReference = isLinkedPrimary || (!isLinkedSecondary && !thenSource.file);
    if (usePrimaryReference) revokeLocalUrl(thenSource.url);
    else revokeLocalUrl(thenSource.reference2?.url);
    setSources((current) => current.map((source) => source.id !== thenSource.id ? source : usePrimaryReference ? {
      ...source,
      file: reference.file,
      url: reference.url,
      name: reference.name,
      libraryId: "",
      reference1SourceOutputId: nowSource.id,
    } : {
      ...source,
      reference2: reference,
    }));
    return wasAlreadyLinked ? "updated" : "added";
  };

  const nowReferenceTransferPairs = maxReferenceCount > 1 ? pairs.filter((pair) => {
    const nowSource = pair.nowSource;
    if (!nowSource || !imageOutputIsReady(nowSource.now)) return false;
    const thenSource = pair.thenSource;
    if (thenSource && (isImageTargetBatching(thenSource.id, "then") || busyImageKeys.has(`${thenSource.id}:then`) || ACTIVE_JOB_STATES.has(thenSource.then?.status))) return false;
    const alreadyLinked = thenSource?.reference1SourceOutputId === nowSource.id
      || thenSource?.reference2?.sourceOutputId === nowSource.id;
    return alreadyLinked || sourceReferenceCount(thenSource) < maxReferenceCount;
  }) : [];

  const transferNowOutputAsThenReference = async (nowSourceId: string) => {
    if (referenceTransferLockRef.current || maxReferenceCount < 2 || isImportingExternalSources) return;
    const nowSource = sources.find((source) => source.id === nowSourceId);
    if (!nowSource || !imageOutputIsReady(nowSource.now)) {
      setError("Cần tạo hoặc upload ảnh Now mới trước khi dùng làm ảnh tham chiếu cho Then.");
      return;
    }
    const nowSlotIndex = Number.isInteger(nowSource.slotIndex) ? nowSource.slotIndex : sources.indexOf(nowSource);
    const thenSource = sourceBySlot.get(nowSlotIndex - 1);
    if (thenSource && (isImageTargetBatching(thenSource.id, "then") || busyImageKeys.has(`${thenSource.id}:then`) || ACTIVE_JOB_STATES.has(thenSource.then?.status))) {
      setError("Ảnh Then của cặp này đang được tạo. Hãy chờ hoàn tất rồi thêm ảnh tham chiếu Now.");
      return;
    }
    referenceTransferLockRef.current = true;
    setBusyReferenceTransferSourceId(nowSourceId);
    setError("");
    try {
      const result = await attachNowOutputAsThenReference(nowSource);
      if (result === "full") {
        setError("Ảnh Then đã đủ 2 ảnh tham chiếu. Xóa một ảnh tham chiếu trước khi thêm ảnh Now mới.");
        return;
      }
      const pairNumber = Math.floor((Number.isInteger(nowSource.slotIndex) ? nowSource.slotIndex : sources.indexOf(nowSource)) / 2) + 1;
      setNotice(`${result === "updated" ? "Đã cập nhật" : "Đã thêm"} ảnh Now mới của cặp ${pairNumber} làm ảnh tham chiếu cho Then. Tạo lại ảnh Then để áp dụng ảnh tham chiếu mới.`);
    } catch (transferError) {
      setError(transferError instanceof Error ? transferError.message : "Không thể dùng ảnh Now mới làm ảnh tham chiếu cho Then.");
    } finally {
      referenceTransferLockRef.current = false;
      setBusyReferenceTransferSourceId("");
    }
  };

  const transferReadyNowOutputsAsThenReferences = async () => {
    if (referenceTransferLockRef.current || isImportingExternalSources || !nowReferenceTransferPairs.length) return;
    referenceTransferLockRef.current = true;
    setBusyReferenceTransferSourceId("batch");
    setError("");
    setNotice("");
    let added = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    try {
      for (const pair of nowReferenceTransferPairs) {
        try {
          const result = await attachNowOutputAsThenReference(pair.nowSource);
          if (result === "added") added += 1;
          else if (result === "updated") updated += 1;
          else skipped += 1;
        } catch {
          failed += 1;
        }
      }
    } finally {
      referenceTransferLockRef.current = false;
      setBusyReferenceTransferSourceId("");
    }
    if (failed || skipped) {
      setError(`Đã thêm ${added} và cập nhật ${updated} ảnh tham chiếu Then; bỏ qua ${skipped}, lỗi ${failed}. Hãy kiểm tra các cặp chưa đủ ảnh tham chiếu.`);
    } else {
      setNotice(`Đã thêm ${added} và cập nhật ${updated} ảnh Now làm ảnh tham chiếu Then. Tạo lại ảnh Then để áp dụng các ảnh tham chiếu mới.`);
    }
  };

  const openImagePromptEditor = (source: SourceTarget, side: ImageSide) => {
    if (isTimelapse) return;
    const sourceIndex = Number.isInteger(source.slotIndex) ? source.slotIndex : sources.indexOf(source);
    const roleLabel = side === "then" ? "Then" : "Now";
    setImagePromptDraft(String(promptForImage(source, side) || ""));
    setImagePromptEditor({
      key: imagePromptKey(source.id, side),
      sourceId: source.id,
      side,
      title: `Ảnh ${roleLabel} mới · Cặp ${Math.floor(sourceIndex / 2) + 1} · Ảnh nguồn ${sourceIndex + 1}`,
    });
  };

  const saveImagePromptOverride = () => {
    if (!imagePromptEditor) return;
    const prompt = imagePromptDraft.trim().slice(0, imagePromptMaxLength);
    if (prompt) {
      setImagePromptOverrides((current) => ({ ...current, [imagePromptEditor.key]: prompt }));
      setNotice(`Đã lưu prompt riêng cho ${imagePromptEditor.title}.`);
    } else {
      setImagePromptOverrides((current) => {
        const next = { ...current };
        delete next[imagePromptEditor.key];
        return next;
      });
      setNotice(isTimelapse
        ? `Đã chuyển ${imagePromptEditor.title} về dùng image_prompt trong JSON.`
        : `Đã chuyển ${imagePromptEditor.title} về dùng prompt chung.`);
    }
    setError("");
    setImagePromptEditor(null);
  };

  const useSharedImagePrompt = () => {
    if (!imagePromptEditor) return;
    setImagePromptOverrides((current) => {
      const next = { ...current };
      delete next[imagePromptEditor.key];
      return next;
    });
    setNotice(isTimelapse
      ? `Đã chuyển ${imagePromptEditor.title} về dùng image_prompt trong JSON.`
      : `Đã chuyển ${imagePromptEditor.title} về dùng prompt chung.`);
    setError("");
    setImagePromptEditor(null);
  };

  const sharedPromptForTransition = (transition: VideoTransition | null | undefined) => (
    !isTimelapse && transition?.kind === "cross" ? crossTransitionPrompt : transitionPrompt
  );

  const promptForTransition = (transition: VideoTransition): string => {
    if (isTimelapse) {
      const promptKey = transitionPromptKey(transition);
      const sceneIndex = videoTransitions.findIndex((item) => item.key === transition?.key);
      const scene = timelapsePromptPlan.scenes[sceneIndex];
      const scenePrompt = Object.prototype.hasOwnProperty.call(videoPromptOverrides, promptKey)
        ? videoPromptOverrides[promptKey]
        : [timelapsePromptPlan.continuity, scene?.videoPrompt].filter(Boolean).join("\n\n");
      return selectedVideoModel?.supports_audio === false
        ? String(scenePrompt || "").slice(0, transitionPromptMaxLength)
        : buildTimelapsePromptWithAudio(scenePrompt, transitionPromptMaxLength);
    }
    return Object.prototype.hasOwnProperty.call(videoPromptOverrides, transitionPromptKey(transition))
      ? videoPromptOverrides[transitionPromptKey(transition)]
      : sharedPromptForTransition(transition);
  };

  const openVideoPromptEditor = (transition: VideoTransition) => {
    setVideoPromptDraft(promptForTransition(transition) || "");
    setVideoPromptEditor({
      key: transitionPromptKey(transition),
      kind: transition.kind,
      title: transition.title || (transition.kind === "cross"
        ? `Video Now → Then · Cặp ${transition.layoutPairIndex * 2 + 2} → ${transition.layoutPairIndex * 2 + 3}`
        : `Video Then → Now · Cặp ${transition.layoutPairIndex + 1}`),
    });
  };

  const saveVideoPromptOverride = () => {
    if (!videoPromptEditor) return;
    const prompt = videoPromptDraft.trim().slice(0, transitionPromptMaxLength);
    if (prompt) {
      setVideoPromptOverrides((current) => ({ ...current, [videoPromptEditor.key]: prompt }));
      setNotice(`Đã lưu prompt riêng cho ${videoPromptEditor.title}.`);
    } else {
      setVideoPromptOverrides((current) => {
        const next = { ...current };
        delete next[videoPromptEditor.key];
        return next;
      });
      setNotice(isTimelapse
        ? `Đã chuyển ${videoPromptEditor.title} về dùng video_prompt trong JSON.`
        : `Đã chuyển ${videoPromptEditor.title} về dùng prompt chung.`);
    }
    setError("");
    setVideoPromptEditor(null);
  };

  const useSharedVideoPrompt = () => {
    if (!videoPromptEditor) return;
    setVideoPromptOverrides((current) => {
      const next = { ...current };
      delete next[videoPromptEditor.key];
      return next;
    });
    setNotice(isTimelapse
      ? `Đã chuyển ${videoPromptEditor.title} về dùng video_prompt trong JSON.`
      : `Đã chuyển ${videoPromptEditor.title} về dùng prompt chung.`);
    setError("");
    setVideoPromptEditor(null);
  };

  const createTransitionForPair = async (transition: VideoTransition, { quiet = false }: { quiet?: boolean } = {}): Promise<boolean> => {
    if (isTimelapse && timelapseJsonError) {
      if (!quiet) setError(timelapseJsonError);
      return false;
    }
    if (!transition?.fromSource || !transition?.toSource
      || !transitionFrameIsReady(transition.fromSource, transition.fromSide)
      || !transitionFrameIsReady(transition.toSource, transition.toSide)) {
      if (!quiet) setError(isTimelapse ? "Cần đủ hai ảnh nguồn liên tiếp trước khi tạo video." : "Cần đủ hai ảnh kết quả Then / Now trước khi tạo video.");
      return false;
    }
    const submittedPrompt = String(promptForTransition(transition) || "").trim().slice(0, transitionPromptMaxLength);
    if (!submittedPrompt) {
      if (!quiet) setError(isTimelapse ? "Thêm video_prompt cho cặp này trong JSON trước khi tạo." : `Nhập prompt riêng hoặc prompt chung cho video ${transition.kind === "cross" ? "Now → Then" : "Then → Now"} trước khi tạo.`);
      return false;
    }
    if (!isTimelapse && transition.kind === "cross" && !includeNowThenInVideoBatch) {
      if (!quiet) setNotice("Video Now → Then đang được tắt trong workflow này.");
      return false;
    }
    if (!isTimelapse && transition.kind === "cross" && crossTransitionEnabledByPair[transition.key] === false) return false;
    const transitionKey = transition.key;
    const sourceSignature = transitionSourceSignature(transition);
    if ((!quiet && videoBatchLockRef.current) || videoSubmissionLockRef.current || ACTIVE_JOB_STATES.has(videoStates[transitionKey]?.status)) {
      if (!quiet) setError("Một video khác đang được gửi hoặc cặp này đã có video job đang chạy. Hãy chờ hoàn tất trước khi tạo lại.");
      return false;
    }
    videoSubmissionLockRef.current = true;
    setBusyVideoKey(transitionKey);
    const previousJobId = videoStates[transitionKey]?.jobId;
    if (previousJobId) pausedVideoJobIdsRef.current.delete(previousJobId);
    if (!quiet) {
      setError("");
      setNotice("");
    }
    setVideoStates((current) => ({
      ...current,
      [transitionKey]: {
        ...current[transitionKey],
        status: "queued",
        jobId: "",
        createdAt: "",
        timeoutDeadlineAt: "",
        displayPhase: "",
        providerStatusObserved: false,
        providerQueue: null,
        waitingReason: "",
        sourceSignature,
        stale: false,
        error: "",
      },
    }));
    try {
      const fromFile = await resolveOutputFile(
        transitionFrameOutput(transition.fromSource, transition.fromSide),
        isTimelapse
          ? `image-${transition.layoutPairIndex * 2 + (transition.kind === "cross" ? 2 : 1)}.png`
          : `${transition.fromSide}-${transition.layoutPairIndex * 2 + (transition.fromSide === "then" ? 1 : 2)}.png`,
      );
      const toFile = await resolveOutputFile(
        transitionFrameOutput(transition.toSource, transition.toSide),
        isTimelapse
          ? `image-${transition.layoutPairIndex * 2 + (transition.kind === "cross" ? 3 : 2)}.png`
          : `${transition.toSide}-${transition.layoutPairIndex * 2 + (transition.toSide === "now" ? 2 : 3)}.png`,
      );
      if (isVideoModelHiddenForWorkflow(videoModel, selectedVideoModel, isTimelapse)) {
        throw new Error("Model video đang chọn đã tắt trong workflow này. Hãy chọn model khác.");
      }
      const promptKey = transitionPromptKey(transition);
      const hasPromptOverride = Object.prototype.hasOwnProperty.call(videoPromptOverrides, promptKey);
      const submitVideoAudio = isTimelapse
        ? selectedVideoModel?.supports_audio !== false
        : supportsThenAndNowAudioToggle
          ? videoAudio
          : selectedVideoModel?.supports_audio !== false;
      const includeOffPeak = OFF_PEAK_VIDEO_MODELS.has(videoModel);
      const fromFilename = fromFile.name || "transition-start.png";
      const toFilename = toFile.name || "transition-end.png";
      const rawByteSize = (fromFile.size || 0) + (toFile.size || 0);
      const jsonPayload = !gatewayVideo && rawByteSize <= MAX_JSON_UPLOAD_BYTES
        ? {
            prompt: submittedPrompt,
            model: videoModel,
            quality: videoQuality,
            duration: videoDuration,
            count: 1,
            audio: Boolean(submitVideoAudio),
            ...(includeOffPeak ? { off_peak: true } : {}),
            seed: 1053703096,
            images: await Promise.all([
              { file: fromFile, name: fromFilename },
              { file: toFile, name: toFilename },
            ].map(async (entry) => ({
              name: entry.name,
              type: entry.file.type || "image/png",
              data_url: await fileToDataUrl(entry.file),
            }))),
          }
        : null;
      const buildFormData = () => {
        const formData = new FormData();
        formData.append("prompt", submittedPrompt);
        formData.append("model", videoModel);
        if (gatewayVideo) {
          formData.append("duration", String(videoDuration));
          formData.append("aspect_ratio", imageAspectRatio);
        } else {
          formData.append("quality", videoQuality);
          formData.append("duration", String(videoDuration));
          formData.append("count", "1");
          formData.append("audio", String(Boolean(submitVideoAudio)));
          if (includeOffPeak) formData.append("off_peak", "true");
          formData.append("seed", "1053703096");
        }
        formData.append("images", fromFile, fromFilename);
        formData.append("images", toFile, toFilename);
        return formData;
      };
      const response = gatewayVideo
        ? await fetch(`${API_BASE}/gateway-video`, { method: "POST", body: buildFormData() })
        : await postThenAndNowUpload(
          `${API_BASE}/api/pixverse-transition/bulk`,
          jsonPayload,
          buildFormData,
          rawByteSize,
        );
      if (!response.ok) throw new Error(await readApiError(response, "Không gửi được job PixVerse Transition."));
      const data = (await response.json()) as {
        success?: boolean;
        detail?: string;
        job?: {
          id?: string;
          status?: string;
          prompt?: string;
          model_label?: string;
          created_at?: string;
          timeout_deadline_at?: string;
          display_phase?: string;
          provider_status_observed?: boolean;
          provider_queue?: PixVerseProviderQueue | null;
          waiting_reason?: string;
          items?: Array<{ provider_status_observed?: boolean }>;
        };
      };
      if (!data?.success || !data?.job?.id) throw new Error(data?.detail || "Không tạo được job Transition.");
      const createdJob = data.job;
      const jobId = createdJob.id!;
      setVideoStates((current) => ({
        ...current,
        [transitionKey]: {
          ...current[transitionKey],
          status: createdJob.status || "queued",
          jobId,
          modelLabel: createdJob.model_label || selectedVideoModel?.label || videoModel,
          createdAt: createdJob.created_at || new Date().toISOString(),
          timeoutDeadlineAt: createdJob.timeout_deadline_at || "",
          displayPhase: createdJob.display_phase || "",
          providerStatusObserved: Boolean(createdJob.items?.[0]?.provider_status_observed || createdJob.provider_status_observed),
          providerQueue: createdJob.provider_queue || null,
          waitingReason: createdJob.waiting_reason || "",
          sourceSignature,
          stale: false,
          error: "",
        },
      }));
      if (createdJob.prompt && createdJob.prompt !== submittedPrompt) {
        const returnedPrompt = createdJob.prompt;
        if (hasPromptOverride) {
          setVideoPromptOverrides((current) => {
            const currentPrompt = String(current[promptKey] || "").trim().slice(0, transitionPromptMaxLength);
            return currentPrompt === submittedPrompt
              ? { ...current, [promptKey]: returnedPrompt }
              : current;
          });
        } else if (!isTimelapse && transition.kind === "cross") {
          setCrossTransitionPrompt((current) => (
            String(current || "").trim().slice(0, transitionPromptMaxLength) === submittedPrompt
              ? returnedPrompt
              : current
          ));
        } else if (!isTimelapse) {
          setTransitionPrompt((current) => (
            String(current || "").trim().slice(0, transitionPromptMaxLength) === submittedPrompt
              ? returnedPrompt
              : current
          ));
        }
      }
      return true;
    } catch (requestError) {
      const msg = formatNetworkFetchError(requestError, "Không thể tạo Transition.");
      setVideoStates((current) => ({
        ...current,
        [transitionKey]: {
          ...current[transitionKey],
          status: "error",
          displayPhase: "",
          providerStatusObserved: false,
          providerQueue: null,
          waitingReason: "",
          error: msg,
        },
      }));
      if (!quiet) setError(msg);
      return false;
    } finally {
      videoSubmissionLockRef.current = false;
      setBusyVideoKey((current) => (current === transitionKey ? "" : current));
    }
  };

  const pauseTransitionForPair = async (transition: VideoTransition) => {
    const transitionKey = transition?.key;
    const jobId = videoStates[transitionKey]?.jobId;
    if (!jobId || stoppingVideoKey) return;
    pausedVideoJobIdsRef.current.add(jobId);
    setStoppingVideoKey(transitionKey);
    setError("");
    setNotice("");
    try {
      const response = jobId.startsWith("tanv-")
        ? await fetch(`${API_BASE}/gateway-video?id=${encodeURIComponent(jobId)}`, { method: "DELETE" })
        : await fetch(`${API_BASE}/api/pixverse-transition/bulk/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
      if (!response.ok) throw new Error(await readApiError(response, "Không thể tạm dừng job video."));
      const data = (await response.json()) as {
        job?: {
          status?: string;
          model_label?: string;
          error?: string;
          cancel_message?: string;
          items?: Array<{
            status?: string;
            error?: string;
            result?: { file_url?: string; video_url?: string; filename?: string; model_label?: string };
          }>;
        };
      };
      const job = data?.job;
      const item = job?.items?.[0];
      const status = item?.status === "done" || job?.status === "completed" ? "done"
        : item?.status === "error" || (job?.status && ["error", "partial"].includes(job.status)) ? "error"
          : item?.status === "canceled" || job?.status === "canceled" ? "canceled" : "error";
      const result = item?.result || {};
      const fileUrl = result.file_url || result.video_url || "";
      setVideoStates((current) => ({
        ...current,
        [transitionKey]: {
          ...current[transitionKey],
          status,
          displayPhase: "",
          providerStatusObserved: false,
          providerQueue: null,
          waitingReason: "",
          ...(status === "done" && fileUrl ? {
            file: null,
            fileUrl,
            url: buildAuthenticatedStaticUrl(API_BASE, fileUrl),
            filename: result.filename || "then-and-now-transition.mp4",
            modelLabel: result.model_label || job?.model_label || videoModel,
          } : {}),
          error: status === "error" || status === "canceled"
            ? item?.error || job?.error || job?.cancel_message || (status === "canceled" ? "Đã dừng job và xoá tác vụ đang tạo trên PixVerse." : "Job đã kết thúc. Bạn có thể tạo lại video.")
            : "",
        },
      }));
      if (status === "canceled") setNotice(`${job?.cancel_message || "Đã dừng job và xoá tác vụ đang tạo trên PixVerse."} Bạn có thể tạo lại video ngay.`);
      else if (status === "done") setNotice("Video đã hoàn thành trước khi dừng; đã cập nhật kết quả.");
    } catch (stopError) {
      pausedVideoJobIdsRef.current.delete(jobId);
      setError(stopError instanceof Error ? stopError.message : "Không thể tạm dừng job video.");
    } finally {
      setStoppingVideoKey("");
    }
  };

  const readyVideoTransitions = videoTransitions.filter((transition) => transition.fromSource && transition.toSource
    && transitionFrameIsReady(transition.fromSource, transition.fromSide)
    && transitionFrameIsReady(transition.toSource, transition.toSide)
    && !ACTIVE_JOB_STATES.has(videoStates[transition.key]?.status)
    && (isTimelapse || transition.kind !== "cross" || crossTransitionEnabledByPair[transition.key] !== false));

  const batchReadyVideoTransitions = readyVideoTransitions.filter((transition) => (
    Boolean(String(promptForTransition(transition) || "").trim())
      && (isTimelapse || transition.kind !== "cross" || includeNowThenInVideoBatch)
  ));

  const downloadableVideos = useMemo(() => videoTransitions.flatMap((transition) => {
    const videoState = videoStates[transition.key];
    const signatureMismatch = Boolean(videoState?.sourceSignature && videoState.sourceSignature !== transitionSourceSignature(transition));
    if ((!videoState?.url && !videoState?.fileUrl) || videoState.stale || signatureMismatch || ACTIVE_JOB_STATES.has(videoState.status)) return [];
    return [{ transition, videoState }];
  }), [videoTransitions, videoStates]);

  const downloadableImages = useMemo(() => sources
    .flatMap((source, index) => {
      const slotIndex = Number.isInteger(source.slotIndex) ? source.slotIndex : index;
      const side: ImageSide = slotIndex % 2 === 0 ? "then" : "now";
      const output = source[side];
      if (!output || ACTIVE_JOB_STATES.has(output.status)
        || !(isStoredFile(output.file) || output.fileUrl || output.url)) return [];
      return [{ output, slotIndex }];
    })
    .sort((left, right) => left.slotIndex - right.slotIndex)
    .map(({ output }, index) => {
      const originalName = output.filename || output.file?.name || "";
      const extension = originalName.match(/\.[a-z0-9]{1,8}$/i)?.[0] || ".png";
      return { output, filename: `image${index + 1}${extension}` };
    }), [sources]);

  const generateAllVideos = async () => {
    if (videoBatchLockRef.current || batchVideos || !batchReadyVideoTransitions.length) return;
    if (isTimelapse && timelapseJsonError) {
      setError(timelapseJsonError);
      return;
    }
    videoBatchLockRef.current = true;
    setBatchVideos(true);
    setError("");
    setNotice("");
    const targets = [...batchReadyVideoTransitions];
    let submitted = 0;
    let failed = 0;
    try {
      for (const transition of targets) {
        if (await createTransitionForPair(transition, { quiet: true })) submitted += 1;
        else failed += 1;
      }
    } finally {
      videoBatchLockRef.current = false;
      setBatchVideos(false);
    }
    if (failed) {
      setError(`Đã gửi ${submitted}/${targets.length} video Transition; ${failed} video không gửi được. Xem lỗi trên từng cặp để xử lý.`);
    } else {
      setError("");
      setNotice(`Đã gửi ${submitted}/${targets.length} video Transition. Tiến độ sẽ cập nhật tự động.`);
    }
  };

  const outputDisplayUrl = (output: ImageOutputState | null | undefined) => output?.url || (output?.fileUrl ? buildAuthenticatedStaticUrl(API_BASE, output.fileUrl) : "");
  const videoDisplayUrl = (videoState: VideoJobState | null | undefined) => videoState?.url || (videoState?.fileUrl ? buildAuthenticatedStaticUrl(API_BASE, videoState.fileUrl) : "");

  const downloadAllVideos = async () => {
    if (!downloadableVideos.length || isDownloadingVideos) return;
    setIsDownloadingVideos(true);
    setError("");
    setNotice("");
    try {
      const zipEntries: Array<{ name: string; blob: Blob }> = [];
      for (const { transition, videoState } of downloadableVideos) {
        const url = videoDisplayUrl(videoState);
        if (!url) continue;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Không tải được video ${transitionFilename(transition)} để đóng gói.`);
        const blob = await response.blob();
        if (!blob.size) throw new Error(`Video ${transitionFilename(transition)} không có dữ liệu.`);
        const filename = workflowId === "then-and-now" || workflowId === "then-and-now-2"
          ? `thenandnow${zipEntries.length + 1}.mp4`
          : transitionFilename(transition);
        zipEntries.push({ name: filename, blob });
      }
      if (!zipEntries.length) throw new Error("Không có video hợp lệ để tải.");
      const archive = await createStoredZip(zipEntries);
      const archiveUrl = URL.createObjectURL(archive);
      const anchor = document.createElement("a");
      anchor.href = archiveUrl;
      anchor.download = `then-and-now-videos-${new Date().toISOString().slice(0, 10)}.zip`;
      anchor.rel = "noreferrer";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(archiveUrl), 60_000);
      setNotice(`Đã đóng gói ${zipEntries.length} video vào một tệp ZIP.`);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Không thể tạo tệp ZIP chứa video.");
    } finally {
      setIsDownloadingVideos(false);
    }
  };

  const downloadAllImages = async () => {
    if (!downloadableImages.length || isDownloadingImages) return;
    setIsDownloadingImages(true);
    setError("");
    setNotice("");
    let downloaded = 0;
    try {
      for (const item of downloadableImages) {
        let url = outputDisplayUrl(item.output);
        let temporaryUrl = false;
        if (!url && isStoredFile(item.output.file)) {
          url = URL.createObjectURL(item.output.file);
          temporaryUrl = true;
        }
        if (!url) continue;
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = item.filename;
        anchor.rel = "noreferrer";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        if (temporaryUrl) window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        downloaded += 1;
        if (downloaded < downloadableImages.length) {
          await new Promise((resolve) => window.setTimeout(resolve, 120));
        }
      }
      if (!downloaded) throw new Error("Không tìm thấy ảnh Then/Now mới có thể tải.");
      setNotice(`Đã gửi ${downloaded} ảnh Then/Now tải thành từng file riêng.`);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Không thể tải ảnh Then/Now.");
    } finally {
      setIsDownloadingImages(false);
    }
  };

  const renderImageOutput = (source: SourceTarget, side: ImageSide, { compactTimelapse = false } = {}) => {
    const output = source[side] || createEmptyImageOutput();
    const isBusy = busyImageKeys.has(`${source.id}:${side}`) || ACTIVE_JOB_STATES.has(output.status);
    const canPauseImage = Boolean(output.jobId) && ACTIVE_JOB_STATES.has(output.status);
    const sidePrompt = String(promptForImage(source, side) || "").trim();
    const hasPromptOverride = Object.prototype.hasOwnProperty.call(imagePromptOverrides, imagePromptKey(source.id, side));
    const hasPerImagePrompt = hasPromptOverride || (isTimelapse && Boolean(sidePrompt));
    const sourceSlotIndex = Number.isInteger(source.slotIndex) ? source.slotIndex : sources.indexOf(source);
    const previousTimelapseSource = isTimelapse ? sourceBySlot.get(sourceSlotIndex - 1) : null;
    const referencesReady = isTimelapse
      ? sourceSlotIndex > 0 && transitionFrameIsReady(previousTimelapseSource, "then")
      : hasMinimumSourceReference(source);
    const outputUrl = outputDisplayUrl(output);
    const roleLabel = isTimelapse ? timelapseImageLabel(sourceSlotIndex) : side === "then" ? "Then" : "Now";
    const outputHasContent = Boolean(outputUrl || output.error || output.jobId || output.status !== "idle");
    const isBatchTarget = isImageTargetBatching(source.id, side);
    const outputActionDisabledReason = isBusy
      ? "Ảnh này đang được xử lý."
      : isBatchTarget
        ? "Ảnh này đang nằm trong lượt tạo hàng loạt; các ảnh khác vẫn có thể thao tác."
        : busyReferenceTransferSourceId
          ? "Đang cập nhật ảnh tham chiếu."
          : batchVideos
            ? "Đang gửi video hàng loạt; chờ lượt gửi hoàn tất để tạo lại ảnh."
            : sourceHasBusyVideo(source)
              ? "Có video cặp đang chạy. Tạo lại ảnh không đổi đầu vào video đã gửi; video sau sẽ dùng ảnh mới."
              : !sidePrompt
                ? `Nhập ${isTimelapse ? "image_prompt" : `prompt tạo ảnh ${roleLabel}`} trước.`
                : !referencesReady
                  ? isTimelapse ? "Cần ảnh liền trước sẵn sàng làm ảnh tham chiếu." : "Cần ít nhất một ảnh nguồn tham chiếu."
                  : "";
    const thenReferenceSource = side === "now" && maxReferenceCount > 1 ? sourceBySlot.get(sourceSlotIndex - 1) : null;
    const thenImageBusy = Boolean(thenReferenceSource && (
      busyImageKeys.has(`${thenReferenceSource.id}:then`) || ACTIVE_JOB_STATES.has(thenReferenceSource.then?.status)
    ));
    const alreadyLinkedToThen = thenReferenceSource?.reference1SourceOutputId === source.id
      || thenReferenceSource?.reference2?.sourceOutputId === source.id;
    const thenReferenceLimitReached = sourceReferenceCount(thenReferenceSource) >= maxReferenceCount && !alreadyLinkedToThen;
    const transferBusy = Boolean(busyReferenceTransferSourceId);
    const transferTitle = !imageOutputIsReady(output)
      ? "Cần có ảnh Now mới trước khi dùng làm ảnh tham chiếu"
      : isImportingExternalSources
        ? "Chờ nhập ảnh đang chạy hoàn tất"
        : thenImageBusy
          ? "Chờ ảnh Then của cặp này tạo xong rồi thêm ảnh tham chiếu"
          : thenReferenceLimitReached
            ? "Ảnh Then đã đủ 2 ảnh tham chiếu; xóa một ảnh để thêm ảnh Now mới"
            : alreadyLinkedToThen
              ? "Cập nhật ảnh tham chiếu Then bằng ảnh Now mới nhất của cặp này"
              : "Dùng ảnh Now mới làm ảnh tham chiếu cho ảnh Then cùng cặp";

    return (
      <div className={compactTimelapse ? "mt-2 border-t border-neutral-100 pt-2" : "rounded-xl border border-neutral-200 bg-white p-3"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!compactTimelapse ? <div>
            <p className="text-[11px] font-black text-neutral-800">{isTimelapse ? `Ảnh tạo lại cho ${roleLabel}` : `Ảnh ${roleLabel} mới`}</p>
            <p className="mt-0.5 text-[10px] text-neutral-400">{output.filename || (isTimelapse ? `Dựa trên ${timelapseImageLabel(sourceSlotIndex - 1)}` : "Ảnh tạo từ ảnh nguồn")}</p>
          </div> : null}
          <div className={`flex flex-wrap items-center justify-end gap-1.5 ${compactTimelapse ? "w-full justify-between" : ""}`}>
            <span className={`rounded-full border px-2 py-1 text-[9px] font-black ${statusClass(output.status)}`}>
              {isBusy ? <LoaderCircle className="mr-1 inline h-3 w-3 animate-spin" /> : null}{isBusy ? "Đang gửi / tạo" : statusLabel(output.status)}
            </span>
            <button
              type="button"
              onClick={() => openImagePromptEditor(source, side)}
              disabled={isBusy || isBatchTarget}
              title={isBusy || isBatchTarget ? `Ảnh ${roleLabel} này đang được gửi/tạo` : hasPerImagePrompt ? `Chỉnh prompt riêng cho ảnh ${roleLabel} này` : `Nhập prompt riêng cho ảnh ${roleLabel} này`}
              aria-label={`${hasPerImagePrompt ? "Chỉnh" : "Nhập"} prompt riêng cho ảnh ${roleLabel} mới`}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[9px] font-black transition disabled:cursor-not-allowed disabled:opacity-45 ${hasPerImagePrompt ? (isTimelapse || side === "now" ? "border-cyan-300 bg-cyan-50 text-cyan-800 hover:bg-cyan-100" : "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100") : "border-neutral-200 bg-white text-neutral-600 hover:border-blue-300 hover:text-blue-700"}`}
            >
              <MessageSquareText className="h-3 w-3" />
              Prompt riêng
            </button>
          </div>
        </div>
        {!referencesReady ? <p className="mt-1 text-[9px] font-semibold text-amber-700">Cần ít nhất 1 ảnh tham chiếu mới tạo được ảnh này.</p> : null}
        {outputUrl && sourceHasBusyVideo(source) && !batchVideos ? <p className="mt-1 text-[9px] font-medium text-violet-700">Video đang chạy sẽ tiếp tục dùng ảnh đã gửi; ảnh mới áp dụng cho video tạo sau.</p> : null}
        {compactTimelapse && outputUrl ? <p className="mb-1 mt-2 text-[9px] font-bold text-cyan-800">Ảnh Now đã tạo</p> : null}
        {!compactTimelapse || outputUrl ? <div className="mt-2 flex min-h-28 items-center justify-center overflow-hidden rounded-lg bg-neutral-50">
          {outputUrl ? (
            <button
              type="button"
              onClick={() => setImagePreview({ url: outputUrl, alt: `Ảnh ${roleLabel} mới cho ${source.name}` })}
              title="Bấm để xem ảnh kích thước lớn"
              aria-label={`Xem ảnh ${roleLabel} mới kích thước lớn`}
              className="group flex max-h-56 w-full cursor-zoom-in items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              <img src={outputUrl} alt={`Ảnh ${roleLabel} mới cho ${source.name}`} className="max-h-56 w-full object-contain transition group-hover:scale-[1.02]" />
            </button>
          ) : (
            <div className="px-4 py-7 text-center text-[10px] font-semibold leading-relaxed text-neutral-400">
              {isBusy ? "Đang xử lý ảnh…" : `Ảnh ${roleLabel} sẽ xuất hiện ở đây.`}
            </div>
          )}
        </div> : null}
        {output.error ? <p className="mt-2 rounded-lg bg-red-50 px-2.5 py-2 text-[10px] font-semibold leading-relaxed text-red-700">{output.error}</p> : null}
        <div className={`mt-2 flex min-w-0 items-center gap-1 ${compactTimelapse ? "flex-wrap" : ""}`}>
          <button
            type="button"
            onClick={() => void (canPauseImage ? pauseImageForSource(source.id, side) : generateImageForSource(source.id, side))}
            disabled={canPauseImage ? Boolean(busyReferenceTransferSourceId) || Boolean(batchVideos) : isBusy || isBatchTarget || !sidePrompt || !referencesReady || Boolean(busyReferenceTransferSourceId) || Boolean(batchVideos)}
            title={canPauseImage
              ? "Dừng theo dõi để tải ảnh lên hoặc tạo lại. Muse.ai có thể vẫn tiếp tục xử lý."
              : outputActionDisabledReason || (outputUrl ? `Tạo lại ảnh ${roleLabel}` : `Tạo ảnh ${roleLabel}`)}
            className={`inline-flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-2 text-[10px] font-black text-white transition disabled:cursor-not-allowed disabled:opacity-45 ${canPauseImage ? "bg-amber-600 hover:bg-amber-700" : "bg-blue-600 hover:bg-blue-700"}`}
          >
            {canPauseImage ? <Pause className="h-3.5 w-3.5" /> : isBusy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : outputUrl ? <RefreshCw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
            {canPauseImage ? "Tạm dừng" : isBusy ? "Đang gửi…" : outputUrl ? "Tạo lại" : `Tạo ${roleLabel}`}
          </button>
          <button
            type="button"
            onClick={() => openOutputUpload(source.id, side)}
            disabled={isOutputUploadBlocked(source.id, side)}
            title={`Upload ảnh mới cho ảnh ${roleLabel}`}
            aria-label={`Upload ảnh mới cho ảnh ${roleLabel}`}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void openImageLibrary({ sourceId: source.id, side })}
            disabled={isOutputUploadBlocked(source.id, side)}
            title={`Chọn ảnh ${roleLabel} từ thư viện`}
            aria-label={`Chọn ảnh ${roleLabel} từ thư viện`}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Images className="h-3.5 w-3.5" />
          </button>
          {side === "now" && maxReferenceCount > 1 ? (
            <button
              type="button"
              onClick={() => void transferNowOutputAsThenReference(source.id)}
              disabled={!imageOutputIsReady(output) || thenReferenceLimitReached || thenImageBusy || transferBusy || isImportingExternalSources || (thenReferenceSource ? isImageTargetBatching(thenReferenceSource.id, "then") : false)}
              title={thenReferenceSource && isImageTargetBatching(thenReferenceSource.id, "then") ? "Ảnh Then này đang nằm trong lượt tạo hàng loạt" : transferBusy ? "Đang thêm ảnh Now làm ảnh tham chiếu…" : transferTitle}
              aria-label="Dùng ảnh Now mới làm ảnh tham chiếu cho ảnh Then cùng cặp"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-violet-200 text-violet-700 transition hover:border-violet-300 hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busyReferenceTransferSourceId === source.id ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
            </button>
          ) : null}
          {outputHasContent ? (
            <button
              type="button"
              onClick={() => removeImageOutput(source.id, side)}
              disabled={isOutputUploadBlocked(source.id, side) || sourceHasBusyVideo(source)}
              title={isBusy || sourceHasBusyVideo(source) ? "Chờ job ảnh/video của cặp hoàn tất rồi xóa ảnh kết quả" : `Xóa ảnh ${roleLabel} mới khỏi workflow (không xóa Media Library)`}
              aria-label={`Xóa ảnh ${roleLabel} mới khỏi workflow`}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-red-200 text-red-600 transition hover:border-red-300 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  const renderVideoPanel = (transition: VideoTransition) => {
    const videoState = videoStates[transition.key] || { status: "idle", jobId: "" };
    const videoUrl = videoDisplayUrl(videoState);
    const videoBusy = busyVideoKey === transition.key || ACTIVE_JOB_STATES.has(videoState.status);
    const canPauseVideo = ACTIVE_JOB_STATES.has(videoState.status) && Boolean(videoState.jobId);
    const isStoppingVideo = stoppingVideoKey === transition.key;
    const pairReady = Boolean(
      transition.fromSource
      && transition.toSource
      && transitionFrameIsReady(transition.fromSource, transition.fromSide)
      && transitionFrameIsReady(transition.toSource, transition.toSide),
    );
    const sourceSignature = transitionSourceSignature(transition);
    const isStale = Boolean(videoState.stale || (videoState.sourceSignature && videoState.sourceSignature !== sourceSignature));
    const title = isTimelapse
      ? `Transition · ${transition.title}`
      : transition.kind === "cross"
        ? `Video Now → Then · Cặp ${transition.layoutPairIndex * 2 + 2} → ${transition.layoutPairIndex * 2 + 3}`
        : `Video Then → Now · Cặp ${transition.layoutPairIndex + 1}`;
    const hasPromptOverride = Object.prototype.hasOwnProperty.call(videoPromptOverrides, transitionPromptKey(transition));
    const timelapseSceneIndex = isTimelapse ? videoTransitions.findIndex((item) => item.key === transition.key) : -1;
    const timelapseScene = isTimelapse ? timelapsePromptPlan.scenes[timelapseSceneIndex] : null;
    const hasVideoPrompt = Boolean(String(promptForTransition(transition) || "").trim());
    const hasPerVideoPrompt = hasPromptOverride || (isTimelapse && Boolean(timelapseScene?.videoPrompt));
    const pairVideoEnabled = isTimelapse || transition.kind !== "cross"
      || (includeNowThenInVideoBatch && crossTransitionEnabledByPair[transition.key] !== false);
    const globalTransitionDisabled = !isTimelapse && transition.kind === "cross" && !includeNowThenInVideoBatch;
    const queueSummary = videoBusy
      ? getPixVerseQueueSummary({
          status: videoState.status,
          display_phase: videoState.displayPhase,
          provider_status_observed: Boolean(videoState.providerStatusObserved),
          provider_queue: videoState.providerQueue,
        })
      : null;

    return (
      <div key={`video-${transition.key}`} className="flex h-full min-w-0 flex-col rounded-xl border border-violet-100 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="text-[11px] font-black text-neutral-800">{title}</p><p className="mt-0.5 text-[9px] text-neutral-400">{transition.frameDescription} · {videoState.filename || selectedVideoModel?.label || videoModel}</p></div>
          <div className="flex flex-wrap items-center gap-2">
            {!pairVideoEnabled ? <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2 py-1 text-[9px] font-black text-neutral-500">{globalTransitionDisabled ? "Đã tắt Now → Then" : "Đã tắt cặp"}</span> : null}
            <button
              type="button"
              onClick={() => void (canPauseVideo ? pauseTransitionForPair(transition) : createTransitionForPair(transition))}
              disabled={canPauseVideo ? isStoppingVideo : !pairReady || !hasVideoPrompt || videoBusy || Boolean(busyVideoKey) || batchVideos || !pairVideoEnabled || Boolean(timelapsePromptCountError || timelapseFrameOrderError)}
              title={canPauseVideo ? "Tạm dừng job hiện tại để có thể tạo lại video" : timelapsePromptCountError || timelapseFrameOrderError || (!pairVideoEnabled ? (globalTransitionDisabled ? "Đã tắt tạo video Now → Then trong workflow này" : "Video Now → Then đã được tắt cho cặp này") : !hasVideoPrompt ? (isTimelapse ? "Thêm video_prompt cho cặp này trong JSON" : "Nhập prompt riêng hoặc prompt chung để tạo video") : undefined)}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[9px] font-black text-white transition disabled:cursor-not-allowed disabled:opacity-45 ${canPauseVideo ? "bg-amber-600 hover:bg-amber-700" : "bg-violet-600 hover:bg-violet-700"}`}
            >
              {isStoppingVideo ? <LoaderCircle className="h-3 w-3 animate-spin" /> : canPauseVideo ? <Pause className="h-3 w-3" /> : videoBusy ? <LoaderCircle className="h-3 w-3 animate-spin" /> : !pairVideoEnabled ? <ToggleLeft className="h-3 w-3" /> : videoUrl ? <RefreshCw className="h-3 w-3" /> : <Video className="h-3 w-3" />}
              {isStoppingVideo ? "Đang dừng…" : canPauseVideo ? "Tạm dừng" : videoBusy ? "Đang gửi…" : !pairVideoEnabled ? "Đã tắt" : videoUrl ? "Tạo lại video" : "Tạo video cặp này"}
            </button>
            <span title={isStale ? `${isTimelapse ? "Ảnh nguồn" : "Ảnh kết quả đầu vào"} đã thay đổi; video này cần được tạo lại.` : undefined} className={`rounded-full border px-2 py-1 text-[9px] font-black ${isStale ? "border-amber-200 bg-amber-50 text-amber-800" : statusClass(videoState.status)}`}>{videoBusy ? <LoaderCircle className="mr-1 inline h-3 w-3 animate-spin" /> : null}{isStale ? "Ảnh đã đổi · cần tạo lại" : statusLabel(videoState.status)}</span>
            <button
              type="button"
              onClick={() => openVideoPromptEditor(transition)}
              disabled={batchVideos}
              title={batchVideos ? "Chờ lượt tạo video hàng loạt hoàn tất" : isTimelapse ? "Mở prompt riêng của video; mặc định được nạp từ video_prompt trong JSON" : hasPromptOverride ? "Chỉnh prompt riêng cho video này" : "Nhập prompt riêng cho video này"}
              aria-label={`${hasPerVideoPrompt ? "Chỉnh" : "Nhập"} prompt riêng cho ${title}`}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[9px] font-black transition disabled:cursor-not-allowed disabled:opacity-45 ${hasPerVideoPrompt ? "border-violet-300 bg-violet-50 text-violet-700 hover:bg-violet-100" : "border-neutral-200 bg-white text-neutral-600 hover:border-violet-300 hover:text-violet-700"}`}
            >
              <MessageSquareText className="h-3 w-3" />
              Prompt riêng
            </button>
          </div>
        </div>
        {isTimelapse && timelapseScene ? <p className="mt-2 line-clamp-2 rounded-lg bg-violet-50/70 px-2.5 py-2 text-[9px] leading-relaxed text-violet-900" title={String(promptForTransition(transition) || "")}>{String(promptForTransition(transition) || "")}</p> : null}
        {videoUrl ? <video src={videoUrl} controls playsInline className="mt-2 max-h-72 w-full rounded-xl bg-black" /> : (
          <div className="mt-2 flex min-h-20 flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-neutral-50 px-4 py-2 text-center text-[10px] font-semibold text-neutral-400">
            <div>
              {videoBusy
                ? (queueSummary?.isQueued ? "Đang xếp hàng trên PixVerse…" : "PixVerse đang tạo video…")
                : !pairVideoEnabled
                  ? (globalTransitionDisabled ? "Đã tắt tạo video Now → Then cho các cặp." : "Video Now → Then đã tắt cho cặp này.")
                  : "Video Transition sẽ hiển thị ở đây."}
            </div>
            {videoBusy && videoState.waitingReason ? (
              <div className="text-[10px] font-semibold text-amber-700">{videoState.waitingReason}</div>
            ) : null}
            {videoBusy && queueSummary?.hasQueueMetrics ? (
              <div className={`text-[10px] font-extrabold ${queueSummary.isLongWait || queueSummary.slowQueue ? "text-amber-700" : "text-violet-700"}`}>
                {queueSummary.compactText}
              </div>
            ) : videoBusy && queueSummary?.pendingEtaText ? (
              <div className="text-[9px] font-semibold text-neutral-500">{queueSummary.pendingEtaText}</div>
            ) : null}
            {videoBusy && queueSummary?.estimatedCompletionLabel ? (
              <div className="text-[10px] font-bold text-neutral-700">
                Dự kiến hoàn thành: {queueSummary.estimatedCompletionLabel}
              </div>
            ) : null}
            {videoBusy && queueSummary?.reasonLabel ? (
              <div className="text-[9px] font-semibold text-neutral-500">{queueSummary.reasonLabel}</div>
            ) : null}
            {videoBusy && queueSummary?.isLongWait && canPauseVideo ? (
              <div className="text-[9px] font-semibold text-amber-700">Hàng đợi đang dài — có thể bấm Tạm dừng để hủy nếu không muốn chờ.</div>
            ) : null}
          </div>
        )}
        {videoState.error ? <p className="mt-2 rounded-lg bg-red-50 px-2.5 py-2 text-[10px] font-semibold text-red-700">{videoState.error}</p> : null}
        <div className="mt-auto flex flex-wrap gap-2 pt-2">
          {videoUrl && !isStale ? <a href={videoUrl} download={isTimelapse ? transitionFilename(transition) : videoState.filename || transitionFilename(transition)} title="Tải video" className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 px-3 py-2 text-[10px] font-black text-neutral-700 hover:border-violet-300 hover:text-violet-700"><Download className="h-3.5 w-3.5" /> Tải video</a> : null}
        </div>
      </div>
    );
  };

  const renderImageSlot = (source: SourceTarget, sourceIndex: number) => {
    const side: ImageSide = sourceIndex % 2 === 0 ? "then" : "now";
    const sourceIsThen = isTimelapse ? sourceIndex === 0 : side === "then";
    const roleLabel = isTimelapse ? timelapseImageLabel(sourceIndex) : side === "then" ? "Then" : "Now";
    const pairNumber = Math.floor(sourceIndex / 2) + 1;
    return (
      <article
        key={source.id}
        draggable={!sourceOrderLocked}
        onDragStart={(event) => {
          if (sourceOrderLocked) {
            event.preventDefault();
            return;
          }
          setDraggingSourceId(source.id);
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", source.id);
        }}
        onDragEnd={() => setDraggingSourceId("")}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          if (handleExternalSourceDrop(event, { firstSlotIndex: sourceIndex, singleTargetOnly: true })) {
            setDraggingSourceId("");
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          if (sourceOrderLocked) return;
          const draggedId = event.dataTransfer.getData("text/plain") || draggingSourceId;
          reorderSource(draggedId, source.id);
          setDraggingSourceId("");
        }}
        className={`min-w-0 rounded-2xl border bg-white p-3 shadow-sm transition ${draggingSourceId === source.id ? "border-blue-400 opacity-50" : "border-neutral-200"}`}
        aria-label={`Ảnh nguồn ${sourceIndex + 1}, vị trí ${roleLabel}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`shrink-0 rounded-lg px-2 py-1 text-[10px] font-black ${sourceIsThen ? "bg-amber-100 text-amber-800" : "bg-cyan-100 text-cyan-800"}`}>
              {isTimelapse ? roleLabel : `Cặp ${pairNumber} · Ảnh ${sourceIndex + 1} · ${roleLabel}`}
            </span>
            <span className="truncate text-[10px] font-semibold text-neutral-400" title={source.name}>{source.name}</span>
            {isTimelapse && source.timelapseGenerated ? <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[8px] font-black ${source.timelapseSequenceWaiting ? "border-neutral-200 bg-neutral-100 text-neutral-600" : statusClass(source.then?.status)}`}>{source.timelapseSequenceWaiting ? "Chờ cảnh trước" : statusLabel(source.then?.status)}</span> : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <span title={sourceOrderLocked ? "Chờ các job đang chạy hoàn tất để đổi thứ tự" : "Kéo thả để đổi thứ tự"} className={`${sourceOrderLocked ? "cursor-not-allowed opacity-40" : "cursor-grab active:cursor-grabbing"} rounded-md p-1 text-neutral-400`}><GripVertical className="h-4 w-4" /></span>
            <button type="button" onClick={() => moveSource(source.id, -1)} disabled={sourceIndex === 0 || sourceOrderLocked} aria-label="Đưa ảnh lên trước" className="rounded-md p-1 text-neutral-400 hover:bg-neutral-100 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => moveSource(source.id, 1)} disabled={sourceOrderLocked} aria-label="Đưa ảnh xuống sau" className="rounded-md p-1 text-neutral-400 hover:bg-neutral-100 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => removeSource(source.id)} disabled={sourceOrderLocked} aria-label="Xoá ảnh khỏi workflow" className="rounded-md p-1 text-neutral-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-30"><X className="h-3.5 w-3.5" /></button>
          </div>
        </div>
        <div className={`mt-2 grid gap-3 ${isTimelapse ? "xl:grid-cols-1" : "xl:grid-cols-[minmax(180px,0.9fr)_minmax(0,1.1fr)]"}`}>
          <div className="min-w-0">
            <p className="mb-1 text-[10px] font-black text-neutral-500">{isTimelapse ? "Ảnh nguồn" : `Ảnh nguồn tham chiếu (${sourceReferenceCount(source)}/${maxReferenceCount})`}</p>
            <div className={`grid gap-2 ${maxReferenceCount > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
              {Array.from({ length: maxReferenceCount }, (_, referenceIndex) => {
                const reference = referenceIndex === 0
                  ? { file: source.file, url: source.url, name: source.name }
                  : source.reference2;
                return (
                  <div key={referenceIndex} className="min-w-0 rounded-lg border border-neutral-100 bg-neutral-50 p-1.5">
                    {reference?.url ? (
                      <div className="relative flex min-h-32 items-center justify-center overflow-hidden rounded-md bg-white">
                        <img draggable={false} src={reference.url} alt={isTimelapse ? reference.name || roleLabel : `Ảnh tham chiếu ${referenceIndex + 1}: ${reference.name || ""}`} className="max-h-48 w-full object-contain" />
                        <button
                          type="button"
                          onClick={() => removeSourceReference(source.id, referenceIndex)}
                          disabled={sourceInputDisabled({ slotIndex: sourceIndex })}
                          title={sourceInputDisabled({ slotIndex: sourceIndex }) ? "Chờ thao tác ảnh nguồn của phía này hoàn tất" : `Xóa ảnh tham chiếu ${referenceIndex + 1}`}
                          aria-label={`Xóa ảnh tham chiếu ${referenceIndex + 1} khỏi ảnh nguồn ${roleLabel}`}
                          className="absolute right-1 top-1 inline-flex h-6 w-6 items-center justify-center rounded-md border border-red-200 bg-white/95 text-red-600 shadow-sm transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex min-h-32 flex-col items-center justify-center rounded-md border border-dashed border-neutral-200 bg-white px-2 text-center">
                        {isTimelapse && source.timelapseGenerated && source.timelapseSequenceWaiting
                          ? <><LoaderCircle className="h-5 w-5 text-neutral-400" /><span className="mt-2 text-[9px] font-semibold text-neutral-500">Chờ cảnh trước hoàn tất…</span></>
                          : isTimelapse && source.timelapseGenerated && ACTIVE_JOB_STATES.has(source.then?.status)
                            ? <><LoaderCircle className={`h-5 w-5 text-blue-500 ${source.then?.status === "running" ? "animate-spin" : ""}`} /><span className="mt-2 text-[9px] font-semibold text-blue-700">{source.then?.status === "queued" ? "Đang chờ lượt tạo ảnh…" : "Đang tạo khung ảnh…"}</span></>
                            : isTimelapse && source.timelapseGenerated && source.then?.status === "error"
                              ? <><ImagePlus className="h-5 w-5 text-red-300" /><span className="mt-2 text-[9px] font-semibold text-red-600">{source.then.error || "Tạo ảnh lỗi"}</span></>
                              : <><ImagePlus className="h-5 w-5 text-neutral-300" /><span className="mt-1 text-[9px] font-semibold text-neutral-400">{isTimelapse ? source.timelapseEnding ? "Ảnh cuối chuỗi" : "Ảnh nguồn" : `Ảnh tham chiếu ${referenceIndex + 1}${referenceIndex === 1 ? " (tùy chọn)" : ""}`}</span></>}
                      </div>
                    )}
                    <p className="mt-1 truncate text-[8px] text-neutral-400" title={reference?.name || `Ảnh tham chiếu ${referenceIndex + 1}`}>{reference?.name || `Chưa có ảnh ${referenceIndex + 1}`}</p>
                    {!reference?.file && !reference?.url && sourceReferenceCount(source) < maxReferenceCount ? (
                      <div className="mt-1 grid grid-cols-2 gap-1">
                        <button type="button" onClick={() => openSourceSlotUpload(sourceIndex)} disabled={sourceInputDisabled({ slotIndex: sourceIndex })} className="rounded border border-neutral-200 bg-white px-1 py-1 text-[8px] font-bold text-neutral-600 hover:border-blue-300 disabled:opacity-40">Upload</button>
                        <button type="button" onClick={() => void openImageLibrary(null, sourceIndex)} disabled={sourceInputDisabled({ slotIndex: sourceIndex })} className="rounded border border-neutral-200 bg-white px-1 py-1 text-[8px] font-bold text-neutral-600 hover:border-blue-300 disabled:opacity-40">Media</button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
          {!isTimelapse ? <div className="min-w-0">{renderImageOutput(source, side)}</div> : null}
        </div>
      </article>
    );
  };

  const renderEmptySourceSlot = (sourceIndex: number) => {
    const side: ImageSide = sourceIndex % 2 === 0 ? "then" : "now";
    const sourceIsThen = isTimelapse ? sourceIndex === 0 : side === "then";
    const roleLabel = isTimelapse ? timelapseImageLabel(sourceIndex) : side === "then" ? "Then" : "Now";
    const pairNumber = Math.floor(sourceIndex / 2) + 1;
    return (
      <div
        key={`empty-source-${sourceIndex}`}
        data-source-paste-target
        onClick={() => selectSourcePasteTarget({ slotIndex: sourceIndex, side })}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          if (handleExternalSourceDrop(event, { firstSlotIndex: sourceIndex, singleTargetOnly: true })) {
            setDraggingSourceId("");
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          const draggedId = event.dataTransfer.getData("text/plain") || draggingSourceId;
          moveSourceToSlot(draggedId, sourceIndex);
          setDraggingSourceId("");
        }}
        className={`flex min-h-64 min-w-0 flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-6 text-center transition ${sourcePasteTarget?.slotIndex === sourceIndex ? "ring-2 ring-blue-400 ring-offset-2" : ""} ${sourceIsThen ? "border-amber-200 bg-amber-50/40" : "border-cyan-200 bg-cyan-50/40"}`}
      >
        <span className={`rounded-lg px-2 py-1 text-[10px] font-black ${sourceIsThen ? "bg-amber-100 text-amber-800" : "bg-cyan-100 text-cyan-800"}`}>{isTimelapse ? roleLabel : `Cặp ${pairNumber} · Ảnh ${sourceIndex + 1} · ${roleLabel}`}</span>
        {maxReferenceCount > 1 ? (
          <div className="mt-4 grid w-full max-w-sm grid-cols-2 gap-2">
            {Array.from({ length: maxReferenceCount }, (_, index) => (
              <div key={index} className="flex min-h-24 flex-col items-center justify-center rounded-lg border border-dashed border-neutral-200 bg-white/80 p-2">
                <ImagePlus className={`h-5 w-5 ${sourceIsThen ? "text-amber-500" : "text-cyan-600"}`} />
                <span className="mt-1 text-[9px] font-semibold text-neutral-500">Ảnh tham chiếu {index + 1}{index === 1 ? " (tùy chọn)" : ""}</span>
              </div>
            ))}
          </div>
        ) : <ImagePlus className={`mt-4 h-7 w-7 ${sourceIsThen ? "text-amber-500" : "text-cyan-600"}`} />}
        <p className="mt-2 text-[10px] font-bold text-neutral-600">Chưa có ảnh nguồn {roleLabel}</p>
        <p className="mt-1 max-w-xs text-[9px] leading-relaxed text-neutral-400">{isTimelapse ? sourceIndex === 0 ? "Khung mở đầu của chuỗi. Tải các ảnh Now tiếp theo theo đúng thứ tự thời gian." : "Khung Now này sẽ nối với khung trước và khung sau trong các video liền kề." : maxReferenceCount > 1 ? `Cần ít nhất 1 ảnh tham chiếu để tạo ảnh ${roleLabel}; ảnh thứ hai có thể thêm tùy chọn.` : `Không có ảnh nguồn thì workflow sẽ bỏ qua việc tạo ảnh ${roleLabel} ở ô này.`}</p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => openSourceSlotUpload(sourceIndex)} disabled={sourceInputDisabled({ slotIndex: sourceIndex })} className={`inline-flex items-center gap-1.5 rounded-lg border bg-white px-3 py-2 text-[10px] font-black transition disabled:cursor-not-allowed disabled:opacity-45 ${sourceIsThen ? "border-amber-200 text-amber-800 hover:bg-amber-50" : "border-cyan-200 text-cyan-800 hover:bg-cyan-50"}`}>
            <Upload className="h-3.5 w-3.5" /> Upload ảnh nguồn {roleLabel}
          </button>
          <button type="button" onClick={() => void openImageLibrary(null, sourceIndex)} disabled={sourceInputDisabled({ slotIndex: sourceIndex })} className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-[10px] font-black text-neutral-700 transition hover:border-blue-300 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-45">
            <Images className="h-3.5 w-3.5" /> Chọn từ Media Library
          </button>
        </div>
      </div>
    );
  };

  if (!workflowReady) {
    return (
      <div className="then-and-now-scope">
        <div className="mx-4 mt-3 space-y-4 pb-8">
          {projectHeaderSlot}
          <div className="rounded-xl border border-neutral-200 bg-white px-4 py-6 text-center text-xs font-semibold text-neutral-500">
            Đang khôi phục {projectTitle ? `project "${projectTitle}"` : `workflow ${workflowTitle}`}…
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="then-and-now-scope">
      <div className="mx-4 mt-3 space-y-4 pb-8">
        {projectHeaderSlot}
        <input ref={sourceFileInputRef} type="file" accept="image/*,.avif" multiple className="hidden" onChange={(event) => { addSourceFiles(event.target.files); event.target.value = ""; }} />
        <input ref={thenSourceFileInputRef} type="file" accept="image/*,.avif" multiple className="hidden" onChange={(event) => { addSourceFiles(event.target.files, { side: "then" }); event.target.value = ""; }} />
        <input ref={nowSourceFileInputRef} type="file" accept="image/*,.avif" multiple className="hidden" onChange={(event) => { addSourceFiles(event.target.files, { side: "now" }); event.target.value = ""; }} />
        <input ref={sourceSlotFileInputRef} type="file" accept="image/*,.avif" className="hidden" onChange={(event) => { const slotIndex = sourceUploadSlotRef.current; sourceUploadSlotRef.current = null; if (slotIndex !== null) addSourceFileToSlot(slotIndex, event.target.files?.[0]); event.target.value = ""; }} />
        <input ref={outputFileInputRef} type="file" accept=".jpg,.jpeg,.png,.webp,.avif,image/jpeg,image/png,image/webp,image/avif" className="hidden" onChange={handleOutputFileInput} />
        <input ref={bulkOutputFileInputRef} type="file" accept=".jpg,.jpeg,.png,.webp,.avif,image/jpeg,image/png,image/webp,image/avif" multiple className="hidden" onChange={handleBulkOutputFileInput} />

        <section className="overflow-hidden rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50 via-white to-amber-50 p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-3xl">
              <div className="flex items-center gap-2 text-blue-700"><Film className="h-5 w-5" /><span className="text-[10px] font-black uppercase tracking-[0.18em]">{projectTitle ? `Mai Video · ${workflowTitle}` : "Mai Video · Workflow"}</span></div>
              <h1 className="mt-2 text-2xl font-black tracking-tight text-neutral-950 sm:text-3xl">{projectTitle || workflowTitle}</h1>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-white bg-white/80 px-3 py-2 text-xs font-bold text-neutral-600 shadow-sm">
              <Images className="h-4 w-4 text-blue-600" /> {isTimelapse ? `${sources.length} ảnh nguồn · ${readyVideoTransitions.length} cặp liền kề sẵn sàng` : <>{maxReferenceCount > 1 ? `${sources.reduce((total, source) => total + sourceReferenceCount(source), 0)} ảnh tham chiếu · ` : ""}{sources.length} ảnh nguồn · {populatedPairCount}/{pairs.length} cặp có ảnh</>}
            </div>
          </div>
        </section>

        {(error || notice) ? (
          <div className={`rounded-xl border px-4 py-3 text-xs font-semibold leading-relaxed ${error ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`} role={error ? "alert" : "status"}>
            {error || notice}
          </div>
        ) : null}

        <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="text-sm font-black text-neutral-900">{isTimelapse ? "Cài đặt Timelapse" : "Model tạo ảnh và video"}</h2></div>
            {!isTimelapse && !gatewayImage && imageStatus?.image_quota?.enforced ? <span className="rounded-lg bg-blue-50 px-2.5 py-1.5 text-[10px] font-bold text-blue-700">Credit ảnh còn {imageStatus.image_quota.available ?? imageStatus.image_quota.remaining ?? "—"}</span> : null}
          </div>
          <div className={`grid gap-4 ${isTimelapse ? "mt-3 grid-cols-1 items-start" : "mt-4 grid-cols-1 items-stretch 2xl:grid-cols-2"}`}>
            {!isTimelapse ? <div className="flex h-full min-w-0 flex-col rounded-xl border border-amber-100 bg-amber-50/30 p-3">
              <div>
                <h3 className="text-xs font-black text-amber-950">Tạo ảnh Then / Now</h3>
                <p className="mt-1 text-[10px] leading-relaxed text-neutral-500">Model và thông số này dùng chung cho cả hai loại ảnh.</p>
              </div>
              <div className={`mt-3 grid min-w-0 gap-3 sm:grid-cols-2 ${gatewayImage ? "" : detailLevels.length ? "md:grid-cols-[minmax(0,1fr)_104px_112px_104px_78px]" : "md:grid-cols-[minmax(0,1fr)_104px_104px_78px]"}`}>
                <label className="block min-w-0 text-[10px] font-black text-neutral-600">Model tạo ảnh
                  <select value={imageModel} onChange={(event) => setImageModel(event.target.value)} className="mt-1 h-[34px] w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-800 outline-none focus:border-blue-400">
                    {imageModelOptions.map(([value, label]) => <option key={value} value={value}>{typeof label === "string" ? label : label?.label || value}</option>)}
                  </select>
                  <span className="mt-1 block text-[9px] font-bold text-blue-700">{gatewayImage ? "Cần đăng nhập MaiVideo và cấu hình tài khoản Seedance." : `MaiVideo: ${imageCreditCost.toLocaleString("vi-VN")} credit/ảnh`}</span>
                </label>
                {!gatewayImage && <label className="block min-w-0 text-[10px] font-black text-neutral-600">Độ phân giải ảnh
                  <select value={imageResolution} onChange={(event) => setImageResolution(event.target.value)} className="mt-1 h-[34px] w-full rounded-lg border border-neutral-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-neutral-800 outline-none focus:border-blue-400">
                    {imageResolutions.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>}
                {detailLevels.length ? <label className="block min-w-0 text-[10px] font-black text-neutral-600">Mức chi tiết
                  <select value={imageDetail} onChange={(event) => setImageDetail(event.target.value)} className="mt-1 h-[34px] w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold text-neutral-800 outline-none focus:border-blue-400">
                    {detailLevels.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label> : null}
                <label className="block min-w-0 text-[10px] font-black text-neutral-600">Tỉ lệ ảnh
                  <select value={imageAspectRatio} onChange={(event) => setImageAspectRatio(event.target.value)} className="mt-1 h-[34px] w-full rounded-lg border border-neutral-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-neutral-800 outline-none focus:border-blue-400">
                    {imageAspectOptions.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
                {!gatewayImage && <div className="min-w-0 text-[10px] font-black text-neutral-600">
                  <span>Relax mode</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={effectiveImageRelaxMode}
                    aria-disabled={hasRelaxModeLock}
                    onClick={() => setImageRelaxMode((current) => !current)}
                    disabled={hasRelaxModeLock}
                    title={hasRelaxModeLock
                      ? `Admin đã khóa Relax Mode ${relaxModePolicy === "locked_on" ? "bật" : "tắt"} trên toàn hệ thống.`
                      : "Bật hoặc tắt Relax mode cho ảnh Then và Now được tạo tiếp theo"}
                    className="mt-1 inline-flex h-[34px] w-full min-w-0 items-center justify-between gap-1 rounded-lg border border-neutral-200 bg-white px-1.5 text-[10px] font-semibold text-neutral-800 outline-none transition hover:border-amber-300 focus-visible:ring-2 focus-visible:ring-amber-300 disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-neutral-500 disabled:hover:border-neutral-200"
                  >
                    <span>{effectiveImageRelaxMode ? "Bật" : "Tắt"}</span>
                    <span aria-hidden="true" className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${effectiveImageRelaxMode ? "bg-amber-500" : "bg-neutral-300"}`}>
                      <span className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-transform ${effectiveImageRelaxMode ? "translate-x-3" : "translate-x-0"}`} />
                    </span>
                  </button>
                  {hasRelaxModeLock ? <p className="mt-1 text-[9px] font-semibold leading-tight text-amber-800">Đã khóa {relaxModePolicy === "locked_on" ? "bật" : "tắt"} toàn hệ thống</p> : null}
                </div>}
              </div>
              <div className="mt-auto grid gap-3 pt-3 sm:grid-cols-2">
                <div className="min-w-0 rounded-lg border border-amber-100 bg-white/70 p-2.5">
                  <h4 className="text-[10px] font-black text-amber-950">Prompt ảnh Then</h4>
                  <p className="mt-0.5 text-[9px] leading-relaxed text-amber-900/70">Mặc định cho ảnh Then mới; ảnh có prompt riêng sẽ dùng prompt riêng.</p>
                  <textarea value={thenPrompt} onChange={(event) => setThenPrompt(event.target.value.slice(0, imagePromptMaxLength))} rows={3} maxLength={imagePromptMaxLength} disabled={isImageSideBatching("then")} placeholder="Mô tả ảnh Then cần tạo…" className="mt-2 w-full resize-y rounded-lg border border-amber-200 bg-white px-2.5 py-2 text-[10px] leading-relaxed text-neutral-800 outline-none placeholder:text-neutral-400 focus:border-amber-400 focus:ring-2 focus:ring-amber-100 disabled:cursor-not-allowed disabled:bg-neutral-50" />
                  <p className="mt-1 text-right text-[9px] text-neutral-400">{thenPrompt.length.toLocaleString("vi-VN")}/{imagePromptMaxLength.toLocaleString("vi-VN")}</p>
                  <button type="button" onClick={() => void generateImageBatch("then")} disabled={!availableImageTargets.then.length || isImageSideBatching("then") || Boolean(busyReferenceTransferSourceId)} className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2.5 text-[10px] font-black text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-45">
                    {isImageSideBatching("then") ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {isImageSideBatching("then") ? "Đang gửi Then…" : `Tạo Then hàng loạt (${availableImageTargets.then.length})`}
                  </button>
                </div>
                <div className="min-w-0 rounded-lg border border-cyan-100 bg-white/70 p-2.5">
                  <h4 className="text-[10px] font-black text-cyan-950">Prompt ảnh Now</h4>
                  <p className="mt-0.5 text-[9px] leading-relaxed text-cyan-900/70">Mặc định cho ảnh Now mới; ảnh có prompt riêng sẽ dùng prompt riêng.</p>
                  <textarea value={nowPrompt} onChange={(event) => setNowPrompt(event.target.value.slice(0, imagePromptMaxLength))} rows={3} maxLength={imagePromptMaxLength} disabled={isImageSideBatching("now")} placeholder="Mô tả ảnh Now cần tạo…" className="mt-2 w-full resize-y rounded-lg border border-cyan-200 bg-white px-2.5 py-2 text-[10px] leading-relaxed text-neutral-800 outline-none placeholder:text-neutral-400 focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100 disabled:cursor-not-allowed disabled:bg-neutral-50" />
                  <p className="mt-1 text-right text-[9px] text-neutral-400">{nowPrompt.length.toLocaleString("vi-VN")}/{imagePromptMaxLength.toLocaleString("vi-VN")}</p>
                  <button type="button" onClick={() => void generateImageBatch("now")} disabled={!availableImageTargets.now.length || isImageSideBatching("now") || Boolean(busyReferenceTransferSourceId)} className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-700 px-3 py-2.5 text-[10px] font-black text-white transition hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-45">
                    {isImageSideBatching("now") ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {isImageSideBatching("now") ? "Đang gửi Now…" : `Tạo Now hàng loạt (${availableImageTargets.now.length})`}
                  </button>
                </div>
              </div>
            </div> : null}

            <div className={`${isTimelapse ? "min-w-0" : "flex h-full min-w-0 flex-col"} rounded-xl border border-violet-100 bg-violet-50/30 p-3`}>
              <div><h3 className="text-xs font-black text-neutral-800">{isTimelapse ? "Transition" : isMuseVideo ? "Muse.ai Transition" : isNovAiGrokSv9Video ? "Nov AI · Grok 1.5 SV9 Vô hạn Transition" : isNovAiGrokSv22Video ? "Nov AI · Grok 1.5 SV22 Vô hạn Transition" : isNovAiGrokSv53Video ? "Nov AI · Grok 1.5 SV53 Vô hạn Transition" : isNovAiGrokSv75Video ? "Nov AI · Grok 1.5 SV75 Vô hạn Transition" : isNovAiOmniSv72Video ? "Nov AI · Omni 1.2 SV72 Transition" : isNovAiH3FastSv20Video ? "Nov AI · H3 Minimax Fast SV20 Transition" : isNovAiH3VipSv20Video ? "Nov AI · H3 Minimax VIP SV20 Transition" : "PixVerse Transition"}</h3><p className="mt-1 text-[10px] text-neutral-500">{isTimelapse ? "Mỗi Transition dùng video_prompt riêng trong JSON và nối hai ảnh liền kề: Then 1 → Now 1 → Now 2…" : "Mỗi video dùng ảnh Then làm khung đầu và ảnh Now làm khung cuối."}</p></div>
              <div className={`mt-3 grid gap-3 sm:grid-cols-2 ${isTimelapse ? "xl:grid-cols-4" : supportsThenAndNowAudioToggle ? "md:grid-cols-[minmax(0,1fr)_116px_112px_92px]" : "md:grid-cols-[minmax(0,1fr)_116px_112px]"}`}>
                <label className="block min-w-0 text-[10px] font-black text-neutral-600">{isTimelapse ? "Model tạo video" : "Model video"}
                  <select value={videoModel} onChange={(event) => handleVideoModelChange(event.target.value)} className="mt-1 h-[34px] w-full rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 outline-none focus:border-violet-400">
                    {videoModelOptions.map(([value, config]) => <option key={value} value={value}>{config?.label || value}</option>)}
                  </select>
                </label>
                <label className="block min-w-0 text-[10px] font-black text-neutral-600">Chất lượng video
                  <select value={isMuseVideo ? "default" : isNovAi1080pGatewayVideo ? "1080p" : isNovAiGatewayVideo ? "720p" : videoQuality} disabled={isMuseVideo || isNovAiGatewayVideo} onChange={(event) => setVideoQuality(event.target.value)} className="mt-1 h-[34px] w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-800 outline-none focus:border-violet-400 disabled:bg-neutral-50 disabled:text-neutral-500">
                    {isMuseVideo ? <option value="default">Mặc định</option> : isNovAi1080pGatewayVideo ? <option value="1080p">1080p</option> : isNovAiGatewayVideo ? <option value="720p">720p</option> : videoQualityOptions.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
                <label className="block min-w-0 text-[10px] font-black text-neutral-600">Thời lượng
                  <select value={videoDuration} onChange={(event) => setVideoDuration(Number(event.target.value))} className="mt-1 h-[34px] w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-800 outline-none focus:border-violet-400">
                    {videoDurationOptions.map((value) => <option key={value} value={value}>{value} giây</option>)}
                  </select>
                </label>
                {supportsThenAndNowAudioToggle ? (
                  <div className="min-w-0 text-[10px] font-black text-neutral-600">
                    <span>Âm thanh</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={videoAudio}
                      aria-label="Tắt hoặc bật âm thanh cho video"
                      onClick={() => setVideoAudio((current) => !current)}
                      title="Bật hoặc tắt tạo âm thanh AI cho video PixVerse v6 / C1"
                      className="mt-1 inline-flex h-[34px] w-full min-w-0 items-center justify-between gap-1 rounded-lg border border-neutral-200 bg-white px-2 text-[11px] font-semibold text-neutral-800 outline-none transition hover:border-violet-300 focus-visible:ring-2 focus-visible:ring-violet-300"
                    >
                      <span>{videoAudio ? "Bật" : "Tắt"}</span>
                      <span aria-hidden="true" className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${videoAudio ? "bg-violet-600" : "bg-neutral-300"}`}>
                        <span className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-transform ${videoAudio ? "translate-x-3" : "translate-x-0"}`} />
                      </span>
                    </button>
                  </div>
                ) : null}
                {isTimelapse ? <button type="button" onClick={() => void generateAllVideos()} disabled={!batchReadyVideoTransitions.length || batchVideos || Boolean(busyVideoKey) || Boolean(timelapseJsonError)} title={timelapseJsonError || (!batchReadyVideoTransitions.length ? "Cần hai ảnh liên tiếp và một video_prompt tương ứng trong JSON" : "Tạo video theo từng cặp ảnh liền kề và video_prompt trong JSON")} className="inline-flex h-[34px] w-full items-center justify-center gap-1.5 self-end whitespace-nowrap rounded-lg bg-violet-600 px-3 text-[10px] font-black text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-45">
                  {batchVideos ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Video className="h-3.5 w-3.5" />}
                  {batchVideos ? "Đang tạo video…" : `Tạo video hàng loạt (${batchReadyVideoTransitions.length})`}
                </button> : null}
              </div>
              <div className={isTimelapse ? "mt-3" : "mt-3 flex min-h-0 flex-1 flex-col rounded-xl border border-violet-100 bg-white/70 p-2.5"}>
                {!isTimelapse ? <div className="grid gap-3 xl:grid-cols-2">
                  <div className="flex min-w-0 flex-col">
                    <label className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[10px] font-black text-neutral-600" htmlFor={`${workflowId}-transition-prompt`}>
                      <span>Prompt tạo video Then → Now</span>
                      <span className="font-semibold text-neutral-400">(dùng chung cho video từng cặp và hàng loạt)</span>
                    </label>
                    <textarea
                      id={`${workflowId}-transition-prompt`}
                      value={transitionPrompt}
                      onChange={(event) => setTransitionPrompt(event.target.value.slice(0, transitionPromptMaxLength))}
                      rows={4}
                      maxLength={transitionPromptMaxLength}
                      placeholder="Mô tả chuyển động từ ảnh Then sang ảnh Now, ví dụ: chuyển cảnh mượt, giữ nguyên chủ thể và góc máy…"
                      className="mt-2 min-h-28 w-full flex-1 resize-y rounded-xl border border-violet-200 bg-white px-3 py-2.5 text-xs leading-relaxed text-neutral-800 outline-none placeholder:text-neutral-400 focus:border-violet-400 focus:ring-4 focus:ring-violet-100"
                    />
                    <span className="mt-1 block text-right text-[9px] font-semibold text-neutral-400">{transitionPrompt.length.toLocaleString("vi-VN")}/{transitionPromptMaxLength.toLocaleString("vi-VN")}</span>
                    {!transitionPrompt.trim() ? <p className="mt-1 text-[9px] font-medium text-neutral-400">Cặp không có prompt riêng sẽ được bỏ qua khi tạo hàng loạt.</p> : null}
                  </div>
                  <div className="flex min-w-0 flex-col">
                    <label className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[10px] font-black text-neutral-600" htmlFor={`${workflowId}-cross-transition-prompt`}>
                      <span>Prompt tạo video Transition Now → Then</span>
                      <span className="font-semibold text-neutral-400">(dùng chung cho cặp 2→3, 4→5, 6→7, 8→9, 10→11, 12→13…)</span>
                    </label>
                    <textarea
                      id={`${workflowId}-cross-transition-prompt`}
                      value={crossTransitionPrompt}
                      onChange={(event) => setCrossTransitionPrompt(event.target.value.slice(0, transitionPromptMaxLength))}
                      rows={4}
                      maxLength={transitionPromptMaxLength}
                      placeholder="Mô tả chuyển động từ ảnh Now của cặp trước sang ảnh Then của cặp kế tiếp…"
                      className="mt-2 min-h-28 w-full flex-1 resize-y rounded-xl border border-violet-200 bg-white px-3 py-2.5 text-xs leading-relaxed text-neutral-800 outline-none placeholder:text-neutral-400 focus:border-violet-400 focus:ring-4 focus:ring-violet-100"
                    />
                    <span className="mt-1 block text-right text-[9px] font-semibold text-neutral-400">{crossTransitionPrompt.length.toLocaleString("vi-VN")}/{transitionPromptMaxLength.toLocaleString("vi-VN")}</span>
                    {!crossTransitionPrompt.trim() ? <p className="mt-1 text-[9px] font-medium text-neutral-400">Nếu để trống, tạo hàng loạt sẽ bỏ qua video Now → Then.</p> : null}
                  </div>
                </div> : null}
                {!isTimelapse ? <button type="button" onClick={() => void generateAllVideos()} disabled={!batchReadyVideoTransitions.length || batchVideos || Boolean(busyVideoKey)} title={!batchReadyVideoTransitions.length ? "Chỉ tạo video khi cặp có đủ ảnh kết quả và có prompt riêng hoặc prompt chung" : "Tạo các video đã sẵn sàng; có thể bật hoặc tắt các cặp Now → Then bằng nút bên cạnh nhóm ảnh nguồn Now"} className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2.5 text-[10px] font-black text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-45">
                  {batchVideos ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Video className="h-3.5 w-3.5" />}
                  {batchVideos ? "Đang tạo video…" : `Tạo video hàng loạt (${batchReadyVideoTransitions.length})`}
                </button> : null}
              </div>
            </div>
          </div>
          {isTimelapse ? <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-xs font-black text-blue-950">Prompt Transition theo cặp (JSON)</h3>
                <p className="mt-0.5 text-[10px] leading-relaxed text-neutral-500">Mỗi video_prompt gồm hướng dẫn âm thanh và SFX phù hợp với hành động của cảnh, cùng trạng thái Then/Now và thứ tự thay đổi.</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 rounded-full border border-blue-100 bg-white px-2.5 py-1 text-[9px] font-bold text-blue-700">{timelapsePromptPlan.scenes.length} Transition</span>
                <div className="relative" ref={timelapsePresetMenuRef}>
                  <button
                    type="button"
                    onClick={() => setTimelapsePresetMenuOpen((open) => !open)}
                    title="Chọn mẫu prompt Transition theo chủ đề"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[9px] font-bold text-blue-800 transition hover:bg-blue-100"
                  >
                    <Sparkles className="h-3 w-3 text-blue-600" />
                    <span>Chọn mẫu Prompt</span>
                    <ChevronDown className={`h-3 w-3 text-blue-600 transition-transform ${timelapsePresetMenuOpen ? "rotate-180" : ""}`} />
                  </button>
                  {timelapsePresetMenuOpen ? (
                    <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-xl">
                      <p className="px-2 py-1 text-[9px] font-black uppercase tracking-wider text-neutral-400">Chọn chủ đề mẫu (Prompt & SFX)</p>
                      <div className="mt-1 flex flex-col gap-1">
                        {TIMELAPSE_PRESET_TEMPLATES.map((preset) => {
                          const PresetIcon = preset.icon;
                          const isCurrent = timelapsePromptJson === preset.json;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => {
                                applyTimelapsePreset(preset);
                                setTimelapsePresetMenuOpen(false);
                              }}
                              className={`flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                                isCurrent ? "bg-blue-50/80 text-blue-900 ring-1 ring-blue-200" : "hover:bg-neutral-50 text-neutral-700"
                              }`}
                            >
                              <div className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${preset.iconWrapClass}`}>
                                <PresetIcon className="h-3.5 w-3.5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-[10px] font-black text-neutral-800">{preset.title}</span>
                                  <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[8px] font-bold text-neutral-500">{preset.badge}</span>
                                </div>
                                <p className="mt-0.5 truncate text-[9px] leading-tight text-neutral-400">{preset.subtitle}</p>
                              </div>
                              {isCurrent ? <Check className="mt-1 h-3.5 w-3.5 shrink-0 text-blue-600" /> : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
                <button type="button" onClick={() => void copyTimelapsePromptJson()} title="Sao chép nội dung JSON hiện tại vào clipboard" className="inline-flex h-8 items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 text-[9px] font-bold text-neutral-700 transition hover:border-blue-300 hover:text-blue-700"><Copy className="h-3 w-3" /> Copy JSON</button>
              </div>
            </div>
            <textarea id={`${workflowId}-scene-prompts`} aria-label="Nhập trực tiếp prompt Transition theo cặp JSON" value={timelapsePromptJson} onChange={(event) => { setTimelapsePromptJson(event.target.value); setVideoPromptOverrides({}); }} rows={10} spellCheck={false} aria-invalid={Boolean(timelapseJsonError)} className={`mt-2 w-full resize-y rounded-lg border bg-white px-2.5 py-2 font-mono text-[9px] leading-relaxed text-neutral-800 outline-none focus:ring-2 ${timelapseJsonError ? "border-red-300 focus:border-red-400 focus:ring-red-100" : "border-blue-200 focus:border-blue-400 focus:ring-blue-100"}`} />
            <div className="mt-2 border-t border-neutral-100 pt-2">
              <p className={`text-[9px] font-semibold ${timelapseJsonError ? "text-red-600" : "text-neutral-500"}`}>{timelapseJsonError || `${timelapsePromptPlan.scenes.length} video_prompt hợp lệ · tối đa ${timelapseMaxSceneCount}`}</p>
            </div>
          </div> : null}
        </section>

        <section
          onDragOver={(event) => {
            const types = Array.from(event.dataTransfer.types || []);
            if (types.includes("Files") || types.includes("text/uri-list") || types.includes("text/html")) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={(event) => {
            handleExternalSourceDrop(event);
          }}
          className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm sm:p-5"
        >
          <div className="space-y-3">
            <div><h2 className="text-sm font-black text-neutral-900">{isTimelapse ? "Ảnh nguồn Timelapse" : "Ảnh nguồn theo thứ tự Then / Now"}</h2><p className="mt-1 text-[10px] leading-relaxed text-neutral-500">{isTimelapse ? "Upload hoặc chọn ảnh từ Media Library theo thứ tự Then 1 → Now 1 → Now 2 → Now 3… Mỗi hai ảnh liền nhau tạo thành một Transition; số mục scenes trong JSON cần bằng số Transition." : maxReferenceCount > 1 ? "Cứ tối đa 2 ảnh upload liên tiếp dùng cho một ảnh mới: ảnh 1–2 → Then mới 1, ảnh 3–4 → Now mới 2, ảnh 5–6 → Then mới 3… Chỉ cần ảnh đầu tiên; ảnh thứ hai là tùy chọn." : "Ảnh 1, 3, 5… là Then; ảnh 2, 4, 6… là Now."} Kéo thả thẻ để đổi thứ tự; kéo ảnh từ ngoài vào hoặc copy ảnh rồi nhấn Ctrl/⌘ + V. Nhấp ô trống trước khi dán; vùng viền xanh là đích.</p>{sourceOrderLocked ? <p className="mt-1 text-[10px] font-semibold text-amber-700">Tạm khóa đổi thứ tự và xóa ảnh nguồn để giữ nguyên vị trí các cặp khi có job chạy. Bạn vẫn có thể tạo, upload hoặc chỉnh ảnh ở những mục khác chưa được gửi.</p> : null}</div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void downloadAllVideos()} disabled={!downloadableVideos.length || isDownloadingVideos} title="Tải tất cả video trong một tệp ZIP" className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-white px-3 py-2 text-[10px] font-black text-violet-700 transition hover:border-violet-300 hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-45">
                {isDownloadingVideos ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                {isDownloadingVideos ? "Đang đóng gói ZIP…" : `Tải video hàng loạt (${downloadableVideos.length})`}
              </button>
              {!isTimelapse ? <button
                type="button"
                onClick={() => void downloadAllImages()}
                disabled={!downloadableImages.length || isDownloadingImages}
                title={`Tải ảnh Then/Now mới hàng loạt (${downloadableImages.length}); từng ảnh là một file, không ZIP`}
                aria-label={`Tải ảnh Then và Now mới hàng loạt (${downloadableImages.length})`}
                className="inline-flex h-9 items-center justify-center rounded-lg border border-cyan-200 bg-white px-2.5 text-cyan-700 transition hover:border-cyan-300 hover:bg-cyan-50 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isDownloadingImages
                  ? <LoaderCircle className="h-4 w-4 animate-spin" />
                  : <span className="inline-flex items-center gap-1" aria-hidden="true"><Download className="h-3.5 w-3.5" /><span className="text-[10px] font-black">Tải Ảnh</span></span>}
              </button> : null}
              {!isTimelapse ? <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/60 p-1.5">
                <span className="rounded-md bg-emerald-100 px-2 py-1 text-[9px] font-black uppercase tracking-wide text-emerald-800">Ảnh Then / Now mới</span>
                <button type="button" onClick={() => bulkOutputFileInputRef.current?.click()} title="Tải ảnh kết quả theo thứ tự Then, Now…; nếu workflow chưa có ô, ô kết quả sẽ được tạo tự động" aria-label="Upload ảnh Then và Now mới hàng loạt theo thứ tự" className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-[10px] font-black text-emerald-800 transition hover:bg-emerald-100"><Upload className="h-3.5 w-3.5" /> Upload hàng loạt</button>
                <button type="button" onClick={() => void openImageLibrary(null, null, "", true)} disabled={imageLibraryAdding} title="Chọn nhiều ảnh từ Media Library theo thứ tự Then, Now…; nếu workflow chưa có ô, ô kết quả sẽ được tạo tự động" aria-label="Chọn ảnh Then và Now mới hàng loạt từ Media Library" className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-[10px] font-black text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-45"><Images className="h-3.5 w-3.5" /> Media Library</button>
              </div> : null}
              <button type="button" onClick={removeAllSources} disabled={!sources.length || isImportingExternalSources || Boolean(busyReferenceTransferSourceId)} title={isImportingExternalSources || busyReferenceTransferSourceId ? "Chờ nhập ảnh hoặc cập nhật ảnh tham chiếu hoàn tất" : isTimelapse ? "Xóa ảnh và video khỏi workflow; giữ JSON prompt, cài đặt Transition và Media Library" : "Xóa ảnh nguồn, ảnh kết quả, video và prompt riêng khỏi workflow; giữ prompt chung, cài đặt model và Media Library"} className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-[10px] font-black text-red-700 transition hover:border-red-300 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-45"><Trash2 className="h-3.5 w-3.5" /> Xóa workflow{sources.length ? ` (${sources.length})` : ""}</button>
              <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50/60 p-1.5">
                <span className="rounded-md bg-blue-100 px-2 py-1 text-[9px] font-black uppercase tracking-wide text-blue-800">{isTimelapse ? "Ảnh nguồn Timelapse" : "Ảnh nguồn Then Now"}</span>
                <button type="button" onClick={() => sourceFileInputRef.current?.click()} disabled={sourceInputDisabled()} title={isTimelapse ? "Upload nhiều ảnh theo thứ tự Then 1 → Now 1 → Now 2…" : "Upload nhiều ảnh nguồn theo thứ tự"} className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[10px] font-black text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"><ImagePlus className="h-3.5 w-3.5" /> {isTimelapse ? "Upload nhiều ảnh" : "Upload hàng loạt"}</button>
                <button type="button" onClick={() => void openImageLibrary()} disabled={sourceInputDisabled()} title={isTimelapse ? "Chọn nhiều ảnh từ Media Library theo thứ tự Then 1 → Now 1 → Now 2…" : "Chọn nhiều ảnh nguồn từ Media Library"} className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-[10px] font-black text-blue-800 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-45"><Images className="h-3.5 w-3.5" /> Media Library</button>
              </div>
              {!isTimelapse ? <div data-source-paste-target onClick={() => selectSourcePasteTarget({ side: "then" })} className={`inline-flex flex-wrap items-center gap-1.5 rounded-xl border p-1.5 transition ${sourcePasteTarget?.side === "then" && sourcePasteTarget?.slotIndex === undefined ? "border-amber-400 ring-2 ring-amber-200" : "border-amber-200"} bg-amber-50/60`}>
                <span className="rounded-md bg-amber-100 px-2 py-1 text-[9px] font-black uppercase tracking-wide text-amber-800">Then</span>
                <button type="button" onClick={() => openSourceSideUpload("then")} disabled={sourceInputDisabled({ side: "then" })} title="Upload ảnh nguồn Then hàng loạt vào các ô còn trống" aria-label="Upload ảnh nguồn Then hàng loạt" className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-[10px] font-black text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-45"><Upload className="h-3.5 w-3.5" /> Upload hàng loạt</button>
                <button type="button" onClick={() => void openImageLibrary(null, null, "then")} disabled={sourceInputDisabled({ side: "then" })} title="Chọn ảnh nguồn Then hàng loạt từ Media Library" aria-label="Chọn ảnh nguồn Then hàng loạt từ Media Library" className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-[10px] font-black text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-45"><Images className="h-3.5 w-3.5" /> Media Library</button>
              </div> : null}
              {!isTimelapse ? <div data-source-paste-target onClick={() => selectSourcePasteTarget({ side: "now" })} className={`inline-flex flex-wrap items-center gap-1.5 rounded-xl border p-1.5 transition ${sourcePasteTarget?.side === "now" && sourcePasteTarget?.slotIndex === undefined ? "border-cyan-400 ring-2 ring-cyan-200" : "border-cyan-200"} bg-cyan-50/60`}>
                <span className="rounded-md bg-cyan-100 px-2 py-1 text-[9px] font-black uppercase tracking-wide text-cyan-800">Now</span>
                <button type="button" onClick={() => openSourceSideUpload("now")} disabled={sourceInputDisabled({ side: "now" })} title="Upload ảnh nguồn Now hàng loạt vào các ô còn trống" aria-label="Upload ảnh nguồn Now hàng loạt" className="inline-flex items-center gap-1 rounded-lg border border-cyan-200 bg-white px-2.5 py-1.5 text-[10px] font-black text-cyan-800 transition hover:bg-cyan-100 disabled:cursor-not-allowed disabled:opacity-45"><Upload className="h-3.5 w-3.5" /> Upload hàng loạt</button>
                <button type="button" onClick={() => void openImageLibrary(null, null, "now")} disabled={sourceInputDisabled({ side: "now" })} title="Chọn ảnh nguồn Now hàng loạt từ Media Library" aria-label="Chọn ảnh nguồn Now hàng loạt từ Media Library" className="inline-flex items-center gap-1 rounded-lg border border-cyan-200 bg-white px-2.5 py-1.5 text-[10px] font-black text-cyan-800 transition hover:bg-cyan-100 disabled:cursor-not-allowed disabled:opacity-45"><Images className="h-3.5 w-3.5" /> Media Library</button>
              </div> : null}
              {!isTimelapse ? <button
                type="button"
                onClick={() => setIncludeNowThenInVideoBatch((current) => !current)}
                aria-pressed={includeNowThenInVideoBatch}
                disabled={batchVideos}
                title="Bật hoặc tắt tạo video Now → Then ở từng cặp và trong lượt tạo hàng loạt. Không ảnh hưởng video Then → Now."
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-[10px] font-black transition disabled:cursor-not-allowed disabled:opacity-50 ${includeNowThenInVideoBatch ? "border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100" : "border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50"}`}
              >
                {includeNowThenInVideoBatch ? <ToggleRight className="h-4 w-4" /> : <ToggleLeft className="h-4 w-4" />}
                Video Now → Then: {includeNowThenInVideoBatch ? "Bật" : "Tắt"}
              </button> : null}
              {!isTimelapse && maxReferenceCount > 1 ? (
                <button
                  type="button"
                  onClick={() => void transferReadyNowOutputsAsThenReferences()}
                  disabled={!nowReferenceTransferPairs.length || Boolean(busyReferenceTransferSourceId) || isImportingExternalSources}
                  title="Dùng ảnh Now mới làm ảnh tham chiếu cho ảnh Then tương ứng trong các cặp đã sẵn sàng"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-violet-200 bg-white px-3 py-2 text-[10px] font-black text-violet-700 transition hover:border-violet-300 hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {busyReferenceTransferSourceId === "batch" ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                  {busyReferenceTransferSourceId === "batch" ? "Đang gán ảnh Now…" : `Dùng ảnh Now làm nguồn Then hàng loạt (${nowReferenceTransferPairs.length})`}
                </button>
              ) : null}
            </div>
          </div>
          <div className="mt-4 space-y-4">
            {pairs.map((pair) => {
              const standardTransition = videoTransitions.find((transition) => transition.kind === "standard" && transition.layoutPairIndex === pair.index);
              const crossTransition = videoTransitions.find((transition) => transition.kind === "cross" && transition.layoutPairIndex === pair.index);
              const pairReady = Boolean(pair.thenSource && pair.nowSource
                && transitionFrameIsReady(pair.thenSource, "then") && transitionFrameIsReady(pair.nowSource, "now"));
              return (
                <div key={pair.key} className="rounded-2xl border border-neutral-200 bg-neutral-50/60 p-3 sm:p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-black text-neutral-800">{isTimelapse ? `Ảnh ${timelapseImageLabel(pair.index * 2)} → ${timelapseImageLabel(pair.index * 2 + 1)}` : `Cặp ${pair.index + 1}`} <span className="ml-1 text-[10px] font-semibold text-neutral-400">{isTimelapse ? `${standardTransition?.title || ""}${crossTransition ? ` · ${crossTransition.title}` : ""}` : `Ảnh Then mới ${pair.index * 2 + 1} → ảnh Now mới ${pair.index * 2 + 2}`}</span></h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2 py-1 text-[9px] font-black ${pairReady ? "bg-emerald-100 text-emerald-700" : "bg-neutral-200 text-neutral-500"}`}>
                        {pairReady ? (isTimelapse ? "Có ảnh liền kề" : "Sẵn sàng tạo video") : (isTimelapse ? "Đang chờ ảnh nguồn" : "Đang chờ đủ ảnh Then / Now")}
                      </span>
                      {crossTransition && !isTimelapse ? (
                        <label className={`inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-white px-2.5 py-1 text-[9px] font-bold text-violet-800 ${includeNowThenInVideoBatch ? "cursor-pointer" : "cursor-not-allowed opacity-50"}`}>
                          <input
                            type="checkbox"
                            checked={crossTransitionEnabledByPair[crossTransition.key] !== false}
                            onChange={(event) => setCrossTransitionEnabledByPair((current) => ({ ...current, [crossTransition.key]: event.target.checked }))}
                            disabled={!includeNowThenInVideoBatch || batchVideos || busyVideoKey === crossTransition.key || ACTIVE_JOB_STATES.has(videoStates[crossTransition.key]?.status)}
                            className="accent-violet-600"
                          />
                          Tạo video Now → Then · Cặp {pair.index * 2 + 2} → {pair.index * 2 + 3}
                        </label>
                      ) : null}
                    </div>
                  </div>
                  <div className={`grid gap-3 ${crossTransition
                    ? "xl:grid-cols-2 2xl:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)]"
                    : "xl:grid-cols-2 2xl:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,4fr)]"}`}>
                    {pair.thenSource ? renderImageSlot(pair.thenSource, pair.index * 2) : renderEmptySourceSlot(pair.index * 2)}
                    {pair.nowSource ? renderImageSlot(pair.nowSource, pair.index * 2 + 1) : renderEmptySourceSlot(pair.index * 2 + 1)}
                    {standardTransition ? renderVideoPanel(standardTransition) : null}
                    {crossTransition ? renderVideoPanel(crossTransition) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {!isTimelapse && imagePromptEditor ? (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-neutral-950/55 p-3 sm:p-6"
            role="presentation"
            onClick={() => setImagePromptEditor(null)}
          >
            <div
              className="w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby={`${workflowId}-image-prompt-title`}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4 border-b border-neutral-100 px-5 py-4">
                <div>
                  <h2 id={`${workflowId}-image-prompt-title`} className="text-sm font-black text-neutral-900">Prompt riêng cho ảnh</h2>
                  <p className={`mt-1 text-[11px] font-semibold ${imagePromptEditor.side === "now" ? "text-cyan-800" : "text-amber-800"}`}>{imagePromptEditor.title}</p>
                </div>
                <button type="button" onClick={() => setImagePromptEditor(null)} aria-label="Đóng hộp nhập prompt ảnh" className="rounded-lg p-2 text-neutral-500 transition hover:bg-neutral-100">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-5">
                <p className="mb-2 text-[11px] leading-relaxed text-neutral-500">Prompt ban đầu lấy từ prompt chung của Then / Now. Prompt riêng chỉ áp dụng cho ảnh nguồn này; để trống rồi lưu hoặc chọn “Dùng prompt chung” để quay lại prompt chung.</p>
                <textarea
                  autoFocus
                  value={imagePromptDraft}
                  onChange={(event) => setImagePromptDraft(event.target.value.slice(0, imagePromptMaxLength))}
                  maxLength={imagePromptMaxLength}
                  rows={6}
                  placeholder={`Mô tả ảnh ${imagePromptEditor.side === "then" ? "Then" : "Now"} riêng cho ảnh nguồn này…`}
                  className={`min-h-36 w-full resize-y rounded-xl border bg-white px-3 py-2.5 text-xs leading-relaxed text-neutral-800 outline-none placeholder:text-neutral-400 focus:ring-4 ${imagePromptEditor.side === "now" ? "border-cyan-200 focus:border-cyan-400 focus:ring-cyan-100" : "border-amber-200 focus:border-amber-400 focus:ring-amber-100"}`}
                />
                <div className="mt-1 flex items-center justify-between gap-3">
                  <span className="text-[10px] text-neutral-400">Prompt riêng được lưu trong workflow này.</span>
                  <span className="text-[10px] font-semibold text-neutral-400">{imagePromptDraft.length.toLocaleString("vi-VN")}/{imagePromptMaxLength.toLocaleString("vi-VN")}</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 px-5 py-3">
                <button type="button" onClick={useSharedImagePrompt} className="rounded-lg border border-neutral-200 px-3 py-2 text-[10px] font-black text-neutral-700 transition hover:bg-neutral-50">Dùng prompt chung</button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setImagePromptEditor(null)} className="rounded-lg border border-neutral-200 px-3 py-2 text-[10px] font-black text-neutral-600 transition hover:bg-neutral-50">Huỷ</button>
                  <button type="button" onClick={saveImagePromptOverride} className={`rounded-lg px-3 py-2 text-[10px] font-black text-white transition ${imagePromptEditor.side === "now" ? "bg-cyan-700 hover:bg-cyan-800" : "bg-amber-600 hover:bg-amber-700"}`}>Lưu prompt riêng</button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {videoPromptEditor ? (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-neutral-950/55 p-3 sm:p-6"
            role="presentation"
            onClick={() => setVideoPromptEditor(null)}
          >
            <div
              className="w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby={`${workflowId}-video-prompt-title`}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4 border-b border-neutral-100 px-5 py-4">
                <div>
                  <h2 id={`${workflowId}-video-prompt-title`} className="text-sm font-black text-neutral-900">Prompt riêng cho video</h2>
                  <p className="mt-1 text-[11px] font-semibold text-violet-700">{videoPromptEditor.title}</p>
                </div>
                <button type="button" onClick={() => setVideoPromptEditor(null)} aria-label="Đóng hộp nhập prompt" className="rounded-lg p-2 text-neutral-500 transition hover:bg-neutral-100">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-5">
                <p className="mb-2 text-[11px] leading-relaxed text-neutral-500">{isTimelapse
                  ? "Prompt mặc định được nạp từ video_prompt trong mục scenes tương ứng của JSON. Lưu sẽ áp dụng prompt riêng cho video này; chọn nút bên dưới để dùng lại prompt từ JSON."
                  : "Prompt này chỉ áp dụng cho video của cặp đang chọn. Nội dung ban đầu lấy từ prompt chung; nếu để trống, video sẽ tiếp tục dùng prompt chung."}</p>
                <textarea
                  autoFocus
                  value={videoPromptDraft}
                  onChange={(event) => setVideoPromptDraft(event.target.value.slice(0, transitionPromptMaxLength))}
                  maxLength={transitionPromptMaxLength}
                  rows={6}
                  placeholder="Mô tả chuyển động riêng cho video này…"
                  className="min-h-36 w-full resize-y rounded-xl border border-violet-200 bg-white px-3 py-2.5 text-xs leading-relaxed text-neutral-800 outline-none placeholder:text-neutral-400 focus:border-violet-400 focus:ring-4 focus:ring-violet-100"
                />
                <div className="mt-1 flex items-center justify-between gap-3">
                  <span className="text-[10px] text-neutral-400">{isTimelapse ? "Nội dung đang lấy từ video_prompt trong JSON." : "Prompt riêng được lưu trong workflow này."}</span>
                  <span className="text-[10px] font-semibold text-neutral-400">{videoPromptDraft.length.toLocaleString("vi-VN")}/{transitionPromptMaxLength.toLocaleString("vi-VN")}</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 px-5 py-3">
                <button type="button" onClick={useSharedVideoPrompt} className="rounded-lg border border-neutral-200 px-3 py-2 text-[10px] font-black text-neutral-700 transition hover:bg-neutral-50">{isTimelapse ? "Dùng video_prompt trong JSON" : "Dùng prompt chung"}</button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setVideoPromptEditor(null)} className="rounded-lg border border-neutral-200 px-3 py-2 text-[10px] font-black text-neutral-600 transition hover:bg-neutral-50">Huỷ</button>
                  <button type="button" onClick={saveVideoPromptOverride} className="rounded-lg bg-violet-600 px-3 py-2 text-[10px] font-black text-white transition hover:bg-violet-700">Lưu prompt riêng</button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {imagePreview ? (
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-neutral-950/85 p-3 sm:p-8"
            role="dialog"
            aria-modal="true"
            aria-label="Xem ảnh Then / Now"
            onClick={() => setImagePreview(null)}
          >
            <div className="flex max-h-full w-full max-w-6xl flex-col items-center" onClick={(event) => event.stopPropagation()}>
              <div className="mb-3 flex w-full items-center justify-between gap-3 text-white">
                <p className="truncate text-xs font-semibold">{imagePreview.alt}</p>
                <button type="button" onClick={() => setImagePreview(null)} aria-label="Đóng ảnh xem lớn" className="shrink-0 rounded-full bg-white/15 p-2 transition hover:bg-white/25">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <img src={imagePreview.url} alt={imagePreview.alt} className="max-h-[calc(100vh-6rem)] max-w-full rounded-lg object-contain shadow-2xl" />
            </div>
          </div>
        ) : null}

        {imageLibraryOpen ? (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-neutral-950/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Chọn ảnh từ Media Library">
            <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-neutral-100 px-4 py-3 sm:px-5">
                <div>
                  <h2 className="text-sm font-black text-neutral-900">{bulkOutputImageLibrary ? "Chọn ảnh Then / Now mới theo thứ tự" : outputImageLibraryTarget ? `Chọn ảnh ${outputImageLibraryTarget.side === "then" ? "Then" : "Now"} từ Media Library` : imageLibrarySourceSlot !== null ? isTimelapse ? `Chọn ảnh ${timelapseImageLabel(imageLibrarySourceSlot)}` : `Chọn ảnh tham chiếu cho ảnh ${imageLibrarySourceSlot + 1}` : imageLibrarySourceSide ? `Chọn ảnh nguồn ${imageLibrarySourceSide === "then" ? "Then" : "Now"} từ Media Library` : isTimelapse ? "Chọn ảnh Timelapse theo thứ tự" : "Chọn ảnh nguồn từ Media Library"}</h2>
                  <p className="mt-0.5 text-[10px] text-neutral-500">{bulkOutputImageLibrary ? "Chọn ảnh theo đúng thứ tự: ảnh đầu là Then mới 1, ảnh thứ hai là Now mới 2, tiếp tục xen kẽ. Số trên ảnh cho biết thứ tự đã chọn." : outputImageLibraryTarget ? "Ảnh đã chọn sẽ thay ảnh kết quả của ô này." : imageLibrarySourceSlot !== null ? `Chọn tối đa ${Math.max(0, maxReferenceCount - sourceReferenceCount(sourceBySlot.get(imageLibrarySourceSlot)))} ảnh cho Cặp ${Math.floor(imageLibrarySourceSlot / 2) + 1}.` : imageLibrarySourceSide ? `Chọn nhiều ảnh; chúng sẽ được đặt lần lượt vào các ô nguồn ${imageLibrarySourceSide === "then" ? "Then" : "Now"} còn trống.` : isTimelapse ? "Chọn nhiều ảnh theo đúng thứ tự Then 1 → Now 1 → Now 2 → Now 3…" : "Ảnh đã tạo trên MaiVideo (Media Library) cũng xuất hiện ở đây."}</p>
                </div>
                <button type="button" onClick={closeImageLibrary} aria-label="Đóng thư viện ảnh" className="rounded-lg p-2 text-neutral-500 hover:bg-neutral-100"><X className="h-4 w-4" /></button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
                {imageLibraryLoading ? <div className="flex min-h-48 items-center justify-center gap-2 text-xs font-semibold text-neutral-500"><LoaderCircle className="h-4 w-4 animate-spin" />Đang tải ảnh…</div> : imageLibraryItems.length ? (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                    {imageLibraryItems.map((item) => {
                      const selected = imageLibrarySelection.includes(item.id);
                      const url = buildAuthenticatedStaticUrl(API_BASE, item.file_url);
                      return (
                        <button
                          type="button"
                          key={item.id}
                          onClick={() => {
                            setImageLibrarySelection((current) => outputImageLibraryTarget ? (selected ? [] : [item.id]) : selected ? current.filter((id) => id !== item.id) : [...current, item.id]);
                          }}
                          className={`overflow-hidden rounded-xl border text-left transition ${selected ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100" : "border-neutral-200 hover:border-blue-300"}`}
                        >
                          <div className="relative flex h-32 items-center justify-center bg-neutral-100"><img src={url} alt={item.title || item.file_name || "Media image"} className="max-h-full max-w-full object-contain" />{selected ? bulkOutputImageLibrary || isTimelapse ? <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-[10px] font-black text-white">{imageLibrarySelection.indexOf(item.id) + 1}</span> : <CheckCircle2 className="absolute right-2 top-2 h-5 w-5 rounded-full bg-white text-blue-600" /> : null}</div>
                          <p className="truncate px-2 py-2 text-[9px] font-bold text-neutral-600" title={item.title || item.file_name}>{item.title || item.file_name}</p>
                        </button>
                      );
                    })}
                  </div>
                ) : <div className="flex min-h-48 items-center justify-center rounded-xl border border-dashed border-neutral-200 text-center text-xs font-semibold text-neutral-400">Thư viện chưa có ảnh phù hợp.</div>}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 px-4 py-3 sm:px-5">
                <span className="text-[10px] font-semibold text-neutral-500">{bulkOutputImageLibrary ? `Đã chọn ${imageLibrarySelection.length} ảnh theo thứ tự Then / Now.` : outputImageLibraryTarget ? `Đã chọn ${imageLibrarySelection.length}/1 ảnh để thay ${outputImageLibraryTarget.side === "then" ? "Then" : "Now"}.` : imageLibrarySourceSlot !== null ? `Đã chọn ${imageLibrarySelection.length}/${Math.max(0, maxReferenceCount - sourceReferenceCount(sourceBySlot.get(imageLibrarySourceSlot)))} ảnh tham chiếu.` : imageLibrarySourceSide ? `Đã chọn ${imageLibrarySelection.length} ảnh ${imageLibrarySourceSide === "then" ? "Then" : "Now"}.` : isTimelapse ? `Đã chọn ${imageLibrarySelection.length} ảnh theo đúng thứ tự Then 1 → Now 1 → Now 2…` : `Đã chọn ${imageLibrarySelection.length} ảnh · Ảnh mới sẽ được thêm vào vị trí trống đầu tiên.`}</span>
                <div className="flex gap-2"><button type="button" onClick={closeImageLibrary} className="rounded-lg border border-neutral-200 px-3 py-2 text-[10px] font-black text-neutral-600">Huỷ</button><button type="button" onClick={() => void addSelectedLibraryImages()} disabled={!imageLibrarySelection.length || imageLibraryAdding || Boolean(outputImageLibraryTarget && imageLibrarySelection.length !== 1) || Boolean(imageLibrarySourceSlot !== null && imageLibrarySelection.length > Math.max(0, maxReferenceCount - sourceReferenceCount(sourceBySlot.get(imageLibrarySourceSlot))))} className="rounded-lg bg-blue-600 px-3 py-2 text-[10px] font-black text-white disabled:opacity-45">{imageLibraryAdding ? "Đang xử lý…" : bulkOutputImageLibrary ? `Dùng ${imageLibrarySelection.length} ảnh theo thứ tự` : outputImageLibraryTarget ? `Dùng ảnh ${outputImageLibraryTarget.side === "then" ? "Then" : "Now"}` : imageLibrarySourceSlot !== null ? "Dùng ảnh tham chiếu" : imageLibrarySourceSide ? `Thêm ${imageLibrarySelection.length} ảnh ${imageLibrarySourceSide === "then" ? "Then" : "Now"}` : isTimelapse ? `Dùng ${imageLibrarySelection.length} ảnh theo thứ tự` : `Thêm ${imageLibrarySelection.length} ảnh`}</button></div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
