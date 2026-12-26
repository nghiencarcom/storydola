import { DEFAULT_MEDIA_GENERATION_SETTINGS, IMAGE_DETAIL_LEVELS, type ImageDetailLevel, type ImageGenerationModelOption, type MediaGenerationSettings, type VideoGenerationModelOption, type VideoModelAvailabilityStatus } from "./project-types";

export const DEFAULT_IMAGE_MODEL_ID = "gemini-nano-banana-2.1";
export const MUSE_IMAGE_MODEL_ID = "muse-image";
export const MUSE_IMAGE_MODEL_OPTION: ImageGenerationModelOption = {
  id: MUSE_IMAGE_MODEL_ID,
  label: "Muse.ai",
  qualities: [],
  maxReferenceImages: 30,
};
export const DEFAULT_FLOW_IMAGE_MODEL_ID = "flow-nano-banana-3";
const LEGACY_FLOW_IMAGE_MODEL_ID = "flow-nano-banana-pro";
export const FLOW_IMAGE_MODEL_OPTIONS: ImageGenerationModelOption[] = [
  { id: "flow-nano-banana-3", label: "Nano Banana 3 · Flow", qualities: [], maxReferenceImages: 30 },
  { id: "flow-nano-banana-2-1", label: "Nano Banana 2.1 · Flow", qualities: [], maxReferenceImages: 30 },
  { id: "flow-nano-banana-2-lite", label: "Nano Banana 2 Lite · Flow", qualities: [], maxReferenceImages: 30 },
];
export const DEFAULT_SEEDANCE_VIDEO_MODEL_ID = "seedance-2.5";
export const DEFAULT_MUSE_VIDEO_MODEL_ID = "muse-video";
export const DEFAULT_FLOW_VIDEO_MODEL_ID = "flow-omni-1.2-flash";
export const DEFAULT_FLOW_VIDEO_DURATION_SEC = 8;
export const SEEDANCE_DIRECT_MAX_REFERENCE_IMAGES = 30;
export const MUSE_VIDEO_MODEL_OPTION: VideoGenerationModelOption = {
  id: DEFAULT_MUSE_VIDEO_MODEL_ID,
  label: "Muse.ai",
  provider: "muse",
  qualities: [],
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4"],
  minDurationSec: 5,
  maxDurationSec: 15,
  supportedDurationsSec: [5, 10, 15],
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: SEEDANCE_DIRECT_MAX_REFERENCE_IMAGES,
  promptMaxLength: 12_000,
};
export const MINIMAX_H3_VIDEO_MODEL_ID = "minimax-h3";
export const WAN_3_VIDEO_MODEL_ID = "wan-3.0";
export const FLOW_VIDEO_MODEL_OPTION: VideoGenerationModelOption = {
  id: DEFAULT_FLOW_VIDEO_MODEL_ID,
  label: "Flow Omni 1.2 Flash",
  provider: "flow",
  qualities: ["720p"],
  aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4"],
  minDurationSec: 5,
  maxDurationSec: 15,
  supportedDurationsSec: Array.from({ length: 11 }, (_, index) => index + 5),
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 10,
  promptMaxLength: 12_000,
};
export const SALES_VIDEO_GATEWAY_VIDEO_MODEL_OPTIONS: VideoGenerationModelOption[] = [MUSE_VIDEO_MODEL_OPTION, FLOW_VIDEO_MODEL_OPTION];
export const KLING_VIDEO_MODEL_ID = "kling-4.0";
export const PIXVERSE_SEEDANCE_2_FAST_MODEL_ID = "seedance-2.0-fast";
export const HIGGSFIELD_HAPPY_WAN_MODEL_ID = "higgsfield-happywan";
export const HIGGSFIELD_MAGI_2_MODEL_ID = "higgsfield-magi-2";
export const MAXH3_MINIMAX_H3_MAX_MODEL_ID = "minimax-h3-max";
export const MAXH3_MINIMAX_H3_MAX_MODEL_OPTION: VideoGenerationModelOption = {
  id: MAXH3_MINIMAX_H3_MAX_MODEL_ID,
  label: "MiniMax H3 Max · MaxH3",
  provider: "maxh3",
  qualities: ["1080p", "768p", "480p"],
  aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
  minDurationSec: 1,
  maxDurationSec: 15,
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 9,
  maxCount: 1,
  promptMaxLength: 20_000,
};

export const NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID = "grok-imagine-video-1.5";
export const NOVAI_GROK_IMAGINE_VIDEO_1_5_SERVER_ID = "sv9";
export const NOVAI_GROK_VIDEO_QUALITY = "720p";
export const NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_LABEL = "Grok 1.5 SV9 5 ảnh";
export const NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_OPTION: VideoGenerationModelOption = {
  id: NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID,
  label: NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_LABEL,
  provider: "novai",
  qualities: [NOVAI_GROK_VIDEO_QUALITY],
  aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
  minDurationSec: 6,
  maxDurationSec: 15,
  supportedDurationsSec: [6, 8, 10, 15],
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 5,
  maxCount: 1,
  promptMaxLength: 20_000,
  priceLabel: "249đ",
};
export const NOVAI_GROK_VIDEO_15_SV22_MODEL_ID = "grok-video-15";
export const NOVAI_GROK_VIDEO_15_SV22_SERVER_ID = "sv22";
export const NOVAI_GROK_VIDEO_15_SV22_MODEL_LABEL = "Grok 1.5 SV22 14 ảnh";
export const NOVAI_GROK_VIDEO_15_SV22_MODEL_OPTION: VideoGenerationModelOption = {
  ...NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_OPTION,
  id: NOVAI_GROK_VIDEO_15_SV22_MODEL_ID,
  label: NOVAI_GROK_VIDEO_15_SV22_MODEL_LABEL,
  minDurationSec: 5,
  supportedDurationsSec: [5, 6, 8, 10, 12, 15],
  maxReferenceImages: 14,
  priceLabel: "199đ",
};

export const NOVAI_OMNI_FLASH_SV25_MODEL_ID = "omni-flash-1-2";
export const NOVAI_OMNI_FLASH_SV25_SERVER_ID = "sv25";
export const NOVAI_OMNI_FLASH_SV25_MODEL_OPTION: VideoGenerationModelOption = {
  id: NOVAI_OMNI_FLASH_SV25_MODEL_ID,
  label: "Omni 1.2 Flash SV25",
  provider: "novai",
  qualities: ["1080p"],
  aspectRatios: ["16:9", "9:16"],
  minDurationSec: 3,
  maxDurationSec: 15,
  supportedDurationsSec: Array.from({ length: 13 }, (_, index) => index + 3),
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 5,
  maxCount: 1,
  promptMaxLength: 20_000,
  priceLabel: "750đ",
};

/** Omni Flash 1.2 on Nov AI server SV4 (api id "omni-flash-1-2-sieu-toc"): 1080p only, 5/10/15s, 16:9 or 9:16, up to 5 refs. */
export const NOVAI_OMNI_FLASH_SV4_MODEL_ID = "omni-flash-1-2-sieu-toc";
export const NOVAI_OMNI_FLASH_SV4_SERVER_ID = "sv4";
export const NOVAI_OMNI_FLASH_SV4_MODEL_OPTION: VideoGenerationModelOption = {
  id: NOVAI_OMNI_FLASH_SV4_MODEL_ID,
  label: "Omni Flash 1.2 SV4",
  provider: "novai",
  qualities: ["1080p"],
  aspectRatios: ["16:9", "9:16"],
  minDurationSec: 5,
  maxDurationSec: 15,
  supportedDurationsSec: [5, 10, 15],
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 5,
  maxCount: 1,
  promptMaxLength: 10_000,
  priceLabel: "300đ",
};

/** Removed Nov AI H3 models; saved projects/jobs that still carry them resolve to SV32. */
const NOVAI_REMOVED_H3_MODEL_IDS = new Set(["minimax-h3-max-v2-720p", "minimax-h3-max-zl", "minimax-h3-enhanced"]);

/** MiniMax H3 Max V2 · SV33 · 720p (608đ) for Then And Now start/end frame transitions (not AI Drama). */
export const NOVAI_THEN_AND_NOW_H3_SV33_MODEL_ID = "minimax-h3-max-v2-720p";
export const NOVAI_THEN_AND_NOW_H3_SV33_SERVER_ID = "sv33";
export const NOVAI_THEN_AND_NOW_H3_SV33_MODEL_LABEL = "MiniMax H3 · SV33 · 720p (608đ)";

/** Grok Video 1.5 · SV53 · 1080p (349đ, non-lite) for Then And Now start/end frame transitions (not AI Drama). */
export const NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_ID = "grok-video";
export const NOVAI_THEN_AND_NOW_GROK_SV53_SERVER_ID = "sv53";
export const NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_LABEL = "Grok 1.5 · SV53 · 1080p (349đ)";

/** Minimax H3 Max on Nov AI server SV32: StoryAI id below, API package ids "h3-max-1080p" / "h3-max-768p". */
export const NOVAI_H3_MAX_SV32_MODEL_ID = "novai-h3-max-sv32";
export const NOVAI_H3_MAX_SV32_API_MODEL_ID = "h3-max-1080p";
export const NOVAI_H3_MAX_SV32_768P_API_MODEL_ID = "h3-max-768p";
export const NOVAI_H3_MAX_SV32_SERVER_ID = "sv32";
export const NOVAI_H3_MAX_SV32_MODEL_LABEL = "Minimax H3 Max SV32";
export const NOVAI_H3_MAX_SV32_MODEL_OPTION: VideoGenerationModelOption = {
  id: NOVAI_H3_MAX_SV32_MODEL_ID,
  label: NOVAI_H3_MAX_SV32_MODEL_LABEL,
  provider: "novai",
  qualities: ["1080p", "768p"],
  aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
  minDurationSec: 3,
  maxDurationSec: 15,
  supportedDurationsSec: [3, 4, 5, 6, 8, 10, 12, 15],
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 9,
  maxCount: 1,
  promptMaxLength: 20_000,
  priceLabel: "125đ–1.250đ",
  priceLabelByQuality: { "1080p": "250đ–1.250đ", "768p": "125đ–625đ" },
};

export const NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID = "minimax-h3-3";
export const NOVAI_MINIMAX_H3_VIP_SV20_SERVER_ID = "sv20";
export const NOVAI_MINIMAX_H3_VIP_SV20_MODEL_LABEL = "H3 MiniMax VIP SV20";
export const NOVAI_MINIMAX_H3_VIP_SV20_MODEL_OPTION: VideoGenerationModelOption = {
  id: NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID,
  label: NOVAI_MINIMAX_H3_VIP_SV20_MODEL_LABEL,
  provider: "novai",
  qualities: ["1080p", "768p", "720p", "2K", "4K"],
  aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
  minDurationSec: 4,
  maxDurationSec: 20,
  supportedDurationsSec: [4, 5, 6, 8, 10, 12, 15, 18, 20],
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 9,
  maxCount: 1,
  promptMaxLength: 50_000,
  priceLabel: "950đ–1.585đ",
  priceLabelByQuality: {
    "1080p": "1.045đ",
    "768p": "950đ",
    "720p": "950đ",
    "2K": "1.099đ–1.315đ",
    "4K": "1.153đ–1.585đ",
  },
};

export const NOVAI_MUSE_VIDEO_SV58_MODEL_ID = "muse-video-7";
export const NOVAI_MUSE_VIDEO_SV58_SERVER_ID = "sv58";
export const NOVAI_MUSE_VIDEO_SV58_MODEL_LABEL = "Muse Video 2 SV58";
export const NOVAI_MUSE_VIDEO_SV58_MODEL_OPTION: VideoGenerationModelOption = {
  id: NOVAI_MUSE_VIDEO_SV58_MODEL_ID,
  label: NOVAI_MUSE_VIDEO_SV58_MODEL_LABEL,
  provider: "novai",
  qualities: ["720p"],
  aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
  minDurationSec: 4,
  maxDurationSec: 30,
  supportedDurationsSec: Array.from({ length: 27 }, (_, index) => index + 4),
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 10,
  maxCount: 1,
  promptMaxLength: 20_000,
  priceLabel: "87đ",
};

export const NOVAI_MUSE_VIDEO_SV59_MODEL_ID = "muse-video-8";
export const NOVAI_MUSE_VIDEO_SV59_SERVER_ID = "sv59";
export const NOVAI_MUSE_VIDEO_SV59_MODEL_LABEL = "Muse Video 2 SV59";
export const NOVAI_MUSE_VIDEO_SV59_MODEL_OPTION: VideoGenerationModelOption = {
  id: NOVAI_MUSE_VIDEO_SV59_MODEL_ID,
  label: NOVAI_MUSE_VIDEO_SV59_MODEL_LABEL,
  provider: "novai",
  qualities: ["720p"],
  aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
  minDurationSec: 3,
  maxDurationSec: 30,
  supportedDurationsSec: Array.from({ length: 28 }, (_, index) => index + 3),
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 20,
  maxCount: 1,
  promptMaxLength: 8_000,
  priceLabel: "135đ",
};

export const NOVAI_MUSE_VIDEO_SV51_MODEL_ID = "muse-video-pro";
export const NOVAI_MUSE_VIDEO_SV51_SERVER_ID = "sv51";
export const NOVAI_MUSE_VIDEO_SV51_MODEL_LABEL = "Muse Video Pro SV51";
export const NOVAI_MUSE_VIDEO_SV51_MODEL_OPTION: VideoGenerationModelOption = {
  id: NOVAI_MUSE_VIDEO_SV51_MODEL_ID,
  label: NOVAI_MUSE_VIDEO_SV51_MODEL_LABEL,
  provider: "novai",
  qualities: ["720p"],
  aspectRatios: ["9:16", "16:9", "1:1", "4:3"],
  minDurationSec: 10,
  maxDurationSec: 10,
  supportedDurationsSec: [10],
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 10,
  maxCount: 1,
  promptMaxLength: 4_000,
  priceLabel: "446đ",
};

export function novAiVideoModelOption(modelId?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  if (
    id === NOVAI_H3_MAX_SV32_MODEL_ID
    || id === NOVAI_H3_MAX_SV32_API_MODEL_ID
    || id === NOVAI_H3_MAX_SV32_768P_API_MODEL_ID
    || NOVAI_REMOVED_H3_MODEL_IDS.has(id)
  ) {
    return NOVAI_H3_MAX_SV32_MODEL_OPTION;
  }
  if (id === NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID) return NOVAI_MINIMAX_H3_VIP_SV20_MODEL_OPTION;
  if (id === NOVAI_MUSE_VIDEO_SV58_MODEL_ID) return NOVAI_MUSE_VIDEO_SV58_MODEL_OPTION;
  if (id === NOVAI_MUSE_VIDEO_SV59_MODEL_ID) return NOVAI_MUSE_VIDEO_SV59_MODEL_OPTION;
  if (id === NOVAI_MUSE_VIDEO_SV51_MODEL_ID) return NOVAI_MUSE_VIDEO_SV51_MODEL_OPTION;
  if (id === NOVAI_OMNI_FLASH_SV25_MODEL_ID) return NOVAI_OMNI_FLASH_SV25_MODEL_OPTION;
  if (id === NOVAI_OMNI_FLASH_SV4_MODEL_ID) return NOVAI_OMNI_FLASH_SV4_MODEL_OPTION;
  return id === NOVAI_GROK_VIDEO_15_SV22_MODEL_ID
    ? NOVAI_GROK_VIDEO_15_SV22_MODEL_OPTION
    : NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_OPTION;
}

export function isNovAiGrokVideoModel(modelId?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  return id === NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID || id === NOVAI_GROK_VIDEO_15_SV22_MODEL_ID;
}

export function novAiVideoQuality(modelId?: string, requestedQuality?: string) {
  if (isNovAiGrokVideoModel(modelId)) return NOVAI_GROK_VIDEO_QUALITY;
  const option = novAiVideoModelOption(modelId);
  const available = option.qualities;
  const requested = requestedQuality?.trim().toLowerCase() || "";
  if (option.id === NOVAI_H3_MAX_SV32_MODEL_ID) {
    if (requested === "768" || requested === "768p") return "768p";
    if (requested === "1080" || requested === "1080p") return "1080p";
    return available[0] || "1080p";
  }
  if (option.id === NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID) {
    const vipAliasMap: Record<string, string> = {
      "720": "720p",
      "720p": "720p",
      "768": "768p",
      "768p": "768p",
      "1080": "1080p",
      "1080p": "1080p",
      "2k": "2K",
      "2k-upscale": "2K",
      "4k": "4K",
      "4k-upscale": "4K",
    };
    const mapped = vipAliasMap[requested];
    if (mapped && available.includes(mapped)) return mapped;
  }
  return available.find((quality) => quality.trim().toLowerCase() === requested) || available[0] || NOVAI_GROK_VIDEO_QUALITY;
}

export type NovAiGrokMode = "15:t2v" | "15:i2v" | "15:ref" | "t2v" | "i2v" | "ref";

export function isNovAiVideoModel(modelId?: string, provider?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  return provider === "novai"
    || isNovAiGrokVideoModel(id)
    || id === NOVAI_OMNI_FLASH_SV25_MODEL_ID
    || id === NOVAI_OMNI_FLASH_SV4_MODEL_ID
    || id === NOVAI_H3_MAX_SV32_MODEL_ID
    || id === NOVAI_H3_MAX_SV32_API_MODEL_ID
    || id === NOVAI_H3_MAX_SV32_768P_API_MODEL_ID
    || NOVAI_REMOVED_H3_MODEL_IDS.has(id)
    || id === NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID
    || id === NOVAI_MUSE_VIDEO_SV58_MODEL_ID
    || id === NOVAI_MUSE_VIDEO_SV59_MODEL_ID
    || id === NOVAI_MUSE_VIDEO_SV51_MODEL_ID;
}

export function novAiGrokApiResolution(_mode?: NovAiGrokMode): "720p" {
  return "720p";
}

export function novAiMinimaxH3VipSv20ApiResolution(quality?: string): "720" | "768" | "1080" | "2k-upscale" | "4k-upscale" {
  const normalized = quality?.trim().toLowerCase() || "";
  if (normalized === "720" || normalized === "720p") return "720";
  if (normalized === "768" || normalized === "768p") return "768";
  if (normalized === "2k" || normalized === "2k-upscale") return "2k-upscale";
  if (normalized === "4k" || normalized === "4k-upscale") return "4k-upscale";
  return "1080";
}

export function novAiH3MaxSv32ApiModel(quality?: string): "h3-max-768p" | "h3-max-1080p" {
  const normalized = quality?.trim().toLowerCase() || "";
  return normalized === "768" || normalized === "768p"
    ? NOVAI_H3_MAX_SV32_768P_API_MODEL_ID
    : NOVAI_H3_MAX_SV32_API_MODEL_ID;
}

export function novAiVideoModelHelpText(modelId?: string): string {
  const option = novAiVideoModelOption(modelId);
  if (option.id === NOVAI_H3_MAX_SV32_MODEL_ID) {
    return "Minimax H3 Max SV32 · 768p/1080p · 3–15 giây · tối đa 9 ảnh";
  }
  if (option.id === NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID) {
    return "H3 MiniMax VIP SV20 · 720p/768p/1080p/2K/4K · 4–20 giây · tối đa 9 ảnh";
  }
  if (option.id === NOVAI_MUSE_VIDEO_SV58_MODEL_ID) {
    return "Muse Video 2 SV58 · 4–30 giây · tối đa 10 ảnh · 87đ";
  }
  if (option.id === NOVAI_MUSE_VIDEO_SV59_MODEL_ID) {
    return "Muse Video 2 SV59 · 3–30 giây · tối đa 20 ảnh · prompt tối đa 8.000 ký tự · 135đ";
  }
  if (option.id === NOVAI_MUSE_VIDEO_SV51_MODEL_ID) {
    return "Muse Video Pro SV51 · 720p · 10 giây · tối đa 10 ảnh · prompt tối đa 4.000 ký tự · 446đ";
  }
  if (option.id === NOVAI_OMNI_FLASH_SV4_MODEL_ID) {
    return "Omni Flash 1.2 SV4 · 1080p · 5/10/15 giây · 16:9 hoặc 9:16 · tối đa 5 ảnh";
  }
  if (option.id === NOVAI_OMNI_FLASH_SV25_MODEL_ID) {
    return "Omni 1.2 Flash SV25 · 3–15 giây · tối đa 5 ảnh · 1080p";
  }
  if (option.id === NOVAI_GROK_VIDEO_15_SV22_MODEL_ID) {
    return "Grok 1.5 SV22 · 5/6/8/10/12/15 giây · tối đa 14 ảnh · 720p";
  }
  return "Grok 1.5 SV9 · 6/8/10/15 giây · tối đa 5 ảnh · 720p";
}

export function novAiGrokApiAspectRatio(aspectRatio?: string, mode?: NovAiGrokMode): string {
  const ratio = aspectRatio?.trim() || "";
  if (mode === "15:ref" || mode === "ref") {
    if (ratio === "16:9" || ratio === "9:16" || ratio === "1:1") return ratio;
    if (ratio === "3:4" || ratio === "2:3") return "9:16";
    return "16:9";
  }
  const allowed = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3"];
  return allowed.includes(ratio) ? ratio : "16:9";
}

export const SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID = "Omni-Flash-1.2";
export const SEEDVIS_OMNI_FLASH_1_2_BASIC_SERVER = "basic";
export const SEEDVIS_OMNI_FLASH_1_2_BASIC_UPSCALE = "1080p";
export const SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_LABEL = "Omni Flash 1.2 Basic (Upscale 1080p) · Seedvis";
export const SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_OPTION: VideoGenerationModelOption = {
  id: SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID,
  label: SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_LABEL,
  provider: "seedvis",
  qualities: ["1080p"],
  aspectRatios: ["16:9", "9:16"],
  minDurationSec: 4,
  maxDurationSec: 15,
  supportedDurationsSec: [4, 6, 8, 10, 15],
  supportsMultiShot: false,
  supportsAudio: true,
  supportsOffPeak: false,
  maxReferenceImages: 3,
  maxCount: 1,
  promptMaxLength: 50_000,
};

export function isSeedvisVideoModel(modelId?: string, provider?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  return provider === "seedvis" || id === "omni-flash-1.2";
}

export function seedvisOmniApiAspectRatio(aspectRatio?: string): "16:9" | "9:16" {
  const ratio = aspectRatio?.trim() || "";
  if (ratio === "9:16" || ratio === "3:4" || ratio === "2:3" || ratio === "4:5") return "9:16";
  return "16:9";
}

export function seedvisOmniApiDuration(durationSec?: number): "4s" | "6s" | "8s" | "10s" | "15s" {
  const normalized = normalizeVideoDuration(
    Number.isFinite(durationSec) && (durationSec as number) > 0 ? (durationSec as number) : 10,
    SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_OPTION,
    "1080p",
  );
  if (normalized <= 4) return "4s";
  if (normalized <= 6) return "6s";
  if (normalized <= 8) return "8s";
  if (normalized <= 10) return "10s";
  return "15s";
}

export function isMaxH3VideoModel(modelId?: string, provider?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  return provider === "maxh3" || id === MAXH3_MINIMAX_H3_MAX_MODEL_ID;
}

export function maxH3ReferenceImageToken(index: number) {
  return `Image ${index}`;
}

export function normalizeMaxH3ReferenceTokens(prompt: string): string {
  return String(prompt || "")
    .replace(/(^|[^\w])@image([1-9]\d*)(?:\.(?:webp|png|jpe?g))?(?!\w)/gi, "$1Image $2")
    .replace(/(^|[^\w])@video([1-9]\d*)(?!\w)/gi, "$1Video $2")
    .replace(/(^|[^\w])@audio([1-9]\d*)(?!\w)/gi, "$1Audio $2");
}

export function maxH3ApiResolution(quality?: string): "480P" | "768P" | "1080P" {
  const normalized = quality?.trim().toLowerCase() || "";
  if (normalized === "480p") return "480P";
  if (normalized === "768p") return "768P";
  return "1080P";
}

export function isFlowVideoModel(modelId?: string) {
  const id = modelId?.trim().toLowerCase();
  return id === DEFAULT_FLOW_VIDEO_MODEL_ID || id === "flow-omni-1.1-flash";
}

export const FLOW_REFERENCE_IMAGE_EXTENSION = "jpg";

export function flowReferenceImageFileName(index: number) {
  return `Image${index}.${FLOW_REFERENCE_IMAGE_EXTENSION}`;
}

export function flowReferenceImageToken(index: number) {
  return `@${flowReferenceImageFileName(index)}`;
}

export function flowReferenceImageNames(count: number) {
  return Array.from({ length: Math.max(0, count) }, (_, idx) => flowReferenceImageFileName(idx + 1));
}

export function normalizeFlowReferenceTokens(prompt: string): string {
  return String(prompt || "").replace(/(^|[^\w])@image([1-9]\d*)(?!\w|\.[a-z0-9])/gi, `$1@Image$2.${FLOW_REFERENCE_IMAGE_EXTENSION}`);
}

const DIRECT_SEEDANCE_VIDEO_MODEL_IDS = new Set(["seedance-2.0", "seedance-2.5"]);

export function isDirectSeedanceVideoModel(modelId?: string) {
  return DIRECT_SEEDANCE_VIDEO_MODEL_IDS.has(modelId?.trim().toLowerCase() || "");
}

export function availableImageModels(models: ImageGenerationModelOption[] = []) {
  return models;
}

export function normalizeImageModelId(modelId?: string) {
  const trimmed = modelId?.trim();
  if (!trimmed) return DEFAULT_IMAGE_MODEL_ID;
  if (trimmed.toLowerCase() === LEGACY_FLOW_IMAGE_MODEL_ID) return DEFAULT_FLOW_IMAGE_MODEL_ID;
  return trimmed;
}

export function isMuseImageModel(modelId?: string) {
  return modelId?.trim().toLowerCase() === MUSE_IMAGE_MODEL_ID;
}

export function isFlowImageModel(modelId?: string) {
  return FLOW_IMAGE_MODEL_OPTIONS.some((model) => model.id === modelId?.trim().toLowerCase());
}

export function isFlowVideoProvider(provider?: string) {
  return provider === "flow";
}

export function imageModelDisplayName(modelId?: string) {
  if (isMuseImageModel(modelId)) return MUSE_IMAGE_MODEL_OPTION.label;
  return FLOW_IMAGE_MODEL_OPTIONS.find((model) => model.id === modelId)?.label || modelId || DEFAULT_IMAGE_MODEL_ID;
}

export function imageDetailLevelsForModel(model?: ImageGenerationModelOption): ImageDetailLevel[] {
  return (model?.detailLevels || []).filter((level): level is ImageDetailLevel => IMAGE_DETAIL_LEVELS.includes(level));
}

export function isHighDetailDefaultImageModel(modelId?: string, modelLabel?: string) {
  const descriptor = `${modelId || ""} ${modelLabel || ""}`.trim().toLowerCase();
  return /\bgpt[\s_-]*image[\s_-]*2[._-][0-6](?:$|[^0-9])/i.test(descriptor)
    || /\bbanana[\s_-]*2[._-]1(?:$|[^0-9])/i.test(descriptor);
}

export function preferredImageDetailLevel(
  modelId: string | undefined,
  currentDetailLevel: ImageDetailLevel,
  supportedDetailLevels: ImageDetailLevel[] = [],
  modelLabel?: string,
): ImageDetailLevel {
  if (isHighDetailDefaultImageModel(modelId, modelLabel)) {
    if (!supportedDetailLevels.length || supportedDetailLevels.includes("high")) return "high";
  }
  return supportedDetailLevels.length && !supportedDetailLevels.includes(currentDetailLevel)
    ? supportedDetailLevels[0]
    : currentDetailLevel;
}

export function isPixverseVideoModel(modelId?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  // MaiVideo's model catalog exposes PixVerse v6/C1 under short model IDs.
  return id.includes("pixverse") || id === "v6" || id === "c1";
}

export function isKlingVideoModel(modelId?: string) {
  return modelId?.trim().toLowerCase() === KLING_VIDEO_MODEL_ID;
}

export function isPixverseVideoSettings(settings: Pick<MediaGenerationSettings, "videoProvider" | "videoModel">) {
  return settings.videoProvider === "maivideo" && isPixverseVideoModel(settings.videoModel);
}

export function isMuseVideoSettings(settings: Pick<MediaGenerationSettings, "videoProvider">) {
  return settings.videoProvider === "muse";
}

export function isMaiVideoPixverseV56Model(model: { id: string; label?: string; provider?: string }) {
  if ((model.provider || "maivideo") !== "maivideo") return false;
  return [model.id, model.label || ""].some((value) => /(?:pixverse[\s_-]*)?(?:v)?5[._-]6\b/i.test(value.trim()));
}

export function isPixverseV6C1VideoModel(modelId?: string, modelLabel?: string) {
  const descriptor = `${modelId || ""} ${modelLabel || ""}`.trim().toLowerCase();
  const pixverse = isPixverseVideoModel(modelId) || /\bpixverse\b/i.test(descriptor);
  return pixverse && (/(?:^|[\s_-])c1(?:$|[\s_-])/.test(descriptor) || /(?:^|[\s_-])v6(?:$|[\s_-])/.test(descriptor));
}

export function isPixverseV7VideoModel(modelId?: string, modelLabel?: string) {
  const descriptor = `${modelId || ""} ${modelLabel || ""}`.trim().toLowerCase();
  const pixverse = isPixverseVideoModel(modelId) || /\bpixverse\b/i.test(descriptor);
  return pixverse && /(?:^|[\s_-])v7(?:$|[\s_-])/i.test(descriptor);
}

export function filterPixverseVideoQualities(modelId: string, modelLabel: string, qualities: string[]) {
  const pixverse = isPixverseVideoModel(modelId) || /\bpixverse\b/i.test(`${modelId} ${modelLabel}`);
  return pixverse ? qualities.filter((quality) => !/^(?:360|540)p$/i.test(quality.trim())) : qualities;
}

function isRemovedPixverseVideoQuality(quality?: string) {
  return /^(?:360|540)p$/i.test(quality?.trim() || "");
}

export function isMaiVideoSeedanceModel(modelId?: string) {
  return modelId?.trim().toLowerCase().startsWith("seedance-") || false;
}

export function isHiggsfieldHappyWanModel(modelId?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  return id === HIGGSFIELD_HAPPY_WAN_MODEL_ID || id === "happy_wan" || id === "happy-wan" || id === "happywan";
}

function isLegacyRemovedHiggsfieldModel(modelId?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  return id === "higgsfield-seedance-2.0" || id === "seedance_2_0" || id === "higgsfield-wan-3.0" || id === "wan3_0";
}

export function isHiggsfieldMagi2Model(modelId?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  return id === HIGGSFIELD_MAGI_2_MODEL_ID || id === "magi_2" || id === "magi-2" || id === "magi2";
}

export function isHiggsfieldVideoModel(modelId?: string, provider?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  return provider === "higgsfield" || isHiggsfieldHappyWanModel(id) || isHiggsfieldMagi2Model(id) || isLegacyRemovedHiggsfieldModel(id);
}

export function isTemporarilyHiddenMaiVideoSeedance25(model: { id: string; label?: string; provider?: string }) {
  if ((model.provider || "maivideo") !== "maivideo") return false;
  return [model.id, model.label || ""].some((value) => /seedance(?:[\s_-]*)(?:v)?2(?:[._-]5)\b/i.test(value.trim()));
}

export function isTemporarilyHiddenSeedanceProvider(provider?: string) {
  return provider === "seedance";
}

export function visibleVideoModels(models: VideoGenerationModelOption[] = [], provider?: MediaGenerationSettings["videoProvider"]) {
  return models.filter((model) => !isTemporarilyHiddenMaiVideoSeedance25(model)
    && !isMaxH3VideoModel(model.id, model.provider)
    && !isSeedvisVideoModel(model.id, model.provider)
    && !isKlingVideoModel(model.id)
    && !isTemporarilyHiddenSeedanceProvider(model.provider)
    && !isMaiVideoPixverseV56Model(model)
    && (!provider || (model.provider || "maivideo") === provider));
}

export function videoModelDisplayName(modelId: string, provider?: string) {
  if (isTemporarilyHiddenMaiVideoSeedance25({ id: modelId, provider })) return "Model tạm ẩn";
  if (isSeedvisVideoModel(modelId, provider)) return SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_LABEL;
  if (isNovAiVideoModel(modelId, provider)) return novAiVideoModelOption(modelId).label;
  if (isMaxH3VideoModel(modelId, provider)) return "MiniMax H3 Max · MaxH3";
  if (isHiggsfieldMagi2Model(modelId)) return "MAGI-2 · Higgsfield";
  if (isHiggsfieldHappyWanModel(modelId) || isLegacyRemovedHiggsfieldModel(modelId) || (provider === "higgsfield" && !modelId?.trim())) return "HappyWan · Higgsfield";
  if ((provider || "maivideo") === "maivideo" && modelId === PIXVERSE_SEEDANCE_2_FAST_MODEL_ID) return "Seedance 2.0 · PixVerse";
  if ((provider || "maivideo") === "maivideo" && isKlingVideoModel(modelId)) return "Kling 4.0";
  if (provider === "muse" && modelId === DEFAULT_MUSE_VIDEO_MODEL_ID) return "Muse.ai";
  return isMaiVideoPixverseV56Model({ id: modelId, provider }) ? "Model đã gỡ" : modelId;
}

export function isVideoOffPeakRequired(modelId?: string, modelLabel?: string) {
  const id = modelId?.trim().toLowerCase() || "";
  const label = modelLabel?.trim().toLowerCase() || "";
  if (isMaiVideoSeedanceModel(id)) return false;
  // MaiVideo's model catalog exposes PixVerse v6/C1 under short model IDs.
  return id.includes("pixverse") || label.includes("pixverse") || id === "v6" || id === "c1";
}

export function videoQualitiesForModel(model?: VideoGenerationModelOption, fallbackQuality?: string) {
  if (model?.provider === "flow") return model.qualities.length ? model.qualities : ["720p"];
  if (model?.provider === "maxh3") return model.qualities.length ? model.qualities : [...MAXH3_MINIMAX_H3_MAX_MODEL_OPTION.qualities];
  if (model?.provider === "novai") return model.qualities.length ? model.qualities : [...NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_OPTION.qualities];
  if (model?.provider === "seedvis") return ["1080p"];
  const qualities = model ? filterPixverseVideoQualities(model.id, model.label, model.qualities) : [];
  if (qualities.length) return qualities;
  return fallbackQuality && !isRemovedPixverseVideoQuality(fallbackQuality)
    ? [fallbackQuality]
    : model && isPixverseV6C1VideoModel(model.id, model.label) ? ["1080p"] : [];
}

export function preferredVideoQuality(modelId: string | undefined, currentQuality: string, supportedQualities: string[] = [], modelLabel?: string) {
  if (isNovAiGrokVideoModel(modelId)) {
    return supportedQualities.find((quality) => quality.trim().toLowerCase() === NOVAI_GROK_VIDEO_QUALITY.toLowerCase())
      || NOVAI_GROK_VIDEO_QUALITY;
  }
  if (isSeedvisVideoModel(modelId) || isMaxH3VideoModel(modelId) || isPixverseV6C1VideoModel(modelId, modelLabel)) {
    const fullHd = supportedQualities.find((quality) => quality.trim().toLowerCase() === "1080p");
    return fullHd || "1080p";
  }
  return supportedQualities.length && !supportedQualities.includes(currentQuality) ? supportedQualities[0] : currentQuality;
}

export function videoDurationOptions(model?: VideoGenerationModelOption, quality = "") {
  if (model?.provider === "muse") return [5, 10, 15];
  if (model?.provider === "flow") return Array.from({ length: 11 }, (_, index) => index + 5);
  if (model?.provider === "novai") return model.supportedDurationsSec || [6, 8, 10, 15];
  if (model?.provider === "seedvis") return [4, 6, 8, 10, 15];
  const { min, max } = videoDurationBoundsForModel(model, quality);
  const supported = model?.supportedDurationsSec?.filter((duration) => Number.isInteger(duration) && duration >= min && duration <= max);
  if (supported?.length) return [...new Set(supported)].sort((left, right) => left - right);
  return Array.from({ length: max - min + 1 }, (_, index) => min + index);
}

export function videoDurationBoundsForModel(model?: VideoGenerationModelOption, quality = "") {
  if (model?.provider === "muse") return { min: 5, max: 15 };
  if (model?.provider === "flow") return { min: 5, max: 15 };
  if (model?.provider === "novai") return { min: model.minDurationSec, max: model.maxDurationSec };
  if (model?.provider === "seedvis") return { min: 4, max: 15 };
  const min = Math.max(1, Math.round(model?.minDurationSec || 1));
  const configuredMax = model?.maxDurationByQuality?.[quality] || model?.maxDurationSec || 15;
  const max = Math.max(min, Math.round(configuredMax));
  return { min, max };
}

export function normalizeVideoDuration(requested: number, model?: VideoGenerationModelOption, quality = "") {
  const options = videoDurationOptions(model, quality);
  const duration = Math.max(1, Math.ceil(Number(requested) || options[0] || 1));
  return options.find((option) => option >= duration) ?? options[options.length - 1] ?? duration;
}

function normalizeMuseDuration(requested: number, fallback = 10) {
  const duration = Math.max(1, Math.ceil(Number(requested) || fallback || 10));
  if (duration <= 5) return 5;
  if (duration <= 10) return 10;
  return 15;
}

function normalizeFlowDuration(requested: number, fallback = DEFAULT_FLOW_VIDEO_DURATION_SEC) {
  const duration = Math.ceil(Number(requested) || fallback || DEFAULT_FLOW_VIDEO_DURATION_SEC);
  return Math.min(15, Math.max(5, duration));
}

const REMAKE_PROJECT_SLUG_PATTERN = /^remake-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function isRemakeProject(project?: { slug?: string; remakeJobId?: string } | null): boolean {
  if (!project) return false;
  return Boolean(project.remakeJobId) || REMAKE_PROJECT_SLUG_PATTERN.test(project.slug || "");
}

export function defaultMediaGenerationSettings(options?: { remake?: boolean }): MediaGenerationSettings {
  const configuredDuration = Number(process.env.MAIVIDEO_VIDEO_DURATION);
  const configuredVideoModel = process.env.MAIVIDEO_VIDEO_MODEL?.trim() || DEFAULT_MEDIA_GENERATION_SETTINGS.videoModel;
  const videoModel = isFlowVideoModel(configuredVideoModel)
    ? DEFAULT_FLOW_VIDEO_MODEL_ID
    : isMaxH3VideoModel(configuredVideoModel)
      ? MAXH3_MINIMAX_H3_MAX_MODEL_ID
      : isNovAiVideoModel(configuredVideoModel)
        ? novAiVideoModelOption(configuredVideoModel).id
      : isSeedvisVideoModel(configuredVideoModel)
        ? SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID
      : isKlingVideoModel(configuredVideoModel)
        ? DEFAULT_MEDIA_GENERATION_SETTINGS.videoModel
        : isMaiVideoPixverseV56Model({ id: configuredVideoModel }) ? "pixverse-c1" : configuredVideoModel;
  const videoProvider = isHiggsfieldVideoModel(videoModel)
    ? "higgsfield"
    : isDirectSeedanceVideoModel(videoModel)
      ? "seedance"
      : isFlowVideoModel(videoModel)
        ? "flow"
        : isMaxH3VideoModel(videoModel)
          ? "maxh3"
          : isNovAiVideoModel(videoModel)
            ? "novai"
            : isSeedvisVideoModel(videoModel)
              ? "seedvis"
          : "maivideo";
  const normalizedVideoModel = videoProvider === "higgsfield"
    ? (isHiggsfieldMagi2Model(videoModel) ? HIGGSFIELD_MAGI_2_MODEL_ID : HIGGSFIELD_HAPPY_WAN_MODEL_ID)
    : videoModel;
  const pixverse = isPixverseVideoSettings({ videoProvider, videoModel: normalizedVideoModel });
  const maxVideoDuration = videoProvider === "maivideo" && isPixverseV7VideoModel(normalizedVideoModel)
    ? 60
    : videoProvider === "higgsfield" && (normalizedVideoModel === HIGGSFIELD_HAPPY_WAN_MODEL_ID || normalizedVideoModel === HIGGSFIELD_MAGI_2_MODEL_ID) ? 30 : 15;
  const minVideoDuration = videoProvider === "higgsfield" && normalizedVideoModel === HIGGSFIELD_MAGI_2_MODEL_ID
    ? 4
    : videoProvider === "higgsfield" && normalizedVideoModel === HIGGSFIELD_HAPPY_WAN_MODEL_ID ? 2 : 1;
  const configuredVideoQuality = process.env.MAIVIDEO_VIDEO_QUALITY?.trim();
  const imageModel = normalizeImageModelId(process.env.MAIVIDEO_IMAGE_MODEL || DEFAULT_MEDIA_GENERATION_SETTINGS.imageModel);
  return {
    videoProvider,
    seedanceChatMode: DEFAULT_MEDIA_GENERATION_SETTINGS.seedanceChatMode,
    imageModel,
    imageQuality: process.env.MAIVIDEO_IMAGE_QUALITY?.trim() || DEFAULT_MEDIA_GENERATION_SETTINGS.imageQuality,
    imageDetailLevel: preferredImageDetailLevel(imageModel, DEFAULT_MEDIA_GENERATION_SETTINGS.imageDetailLevel),
    videoModel: normalizedVideoModel,
    videoQuality: videoProvider === "flow"
      ? "720p"
      : videoProvider === "maxh3"
        ? maxH3ApiResolution(configuredVideoQuality || "1080p").toLowerCase()
      : videoProvider === "novai"
        ? novAiVideoQuality(normalizedVideoModel, configuredVideoQuality)
      : videoProvider === "seedvis"
        ? "1080p"
      : videoProvider === "higgsfield"
        ? (normalizedVideoModel === HIGGSFIELD_MAGI_2_MODEL_ID
          ? "1080p"
          : normalizedVideoModel === HIGGSFIELD_HAPPY_WAN_MODEL_ID && configuredVideoQuality?.toLowerCase() === "480p"
            ? "480p"
            : "720p")
      : isPixverseVideoModel(normalizedVideoModel)
      ? (isRemovedPixverseVideoQuality(configuredVideoQuality) ? "1080p" : configuredVideoQuality || "1080p")
      : configuredVideoQuality || DEFAULT_MEDIA_GENERATION_SETTINGS.videoQuality,
    videoDurationMode: DEFAULT_MEDIA_GENERATION_SETTINGS.videoDurationMode,
    videoDurationSec: videoProvider === "flow"
      ? normalizeFlowDuration(configuredDuration, DEFAULT_FLOW_VIDEO_DURATION_SEC)
      : videoProvider === "novai"
        ? normalizeVideoDuration(Number.isFinite(configuredDuration) && configuredDuration > 0 ? configuredDuration : 6, novAiVideoModelOption(normalizedVideoModel))
      : videoProvider === "seedvis"
        ? normalizeVideoDuration(Number.isFinite(configuredDuration) && configuredDuration > 0 ? configuredDuration : 10, SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_OPTION)
      : Math.min(maxVideoDuration, Math.max(minVideoDuration, Number.isFinite(configuredDuration) && configuredDuration > 0 ? Math.round(configuredDuration) : DEFAULT_MEDIA_GENERATION_SETTINGS.videoDurationSec)),
    videoMultiShot: pixverse ? true : DEFAULT_MEDIA_GENERATION_SETTINGS.videoMultiShot,
    videoAudio: pixverse ? true : DEFAULT_MEDIA_GENERATION_SETTINGS.videoAudio,
    videoOffPeak: DEFAULT_MEDIA_GENERATION_SETTINGS.videoOffPeak,
    imageUseCharacterReferences: DEFAULT_MEDIA_GENERATION_SETTINGS.imageUseCharacterReferences,
    imageUsePropReferences: DEFAULT_MEDIA_GENERATION_SETTINGS.imageUsePropReferences,
    imageSingleFrame: DEFAULT_MEDIA_GENERATION_SETTINGS.imageSingleFrame,
    videoUseCharacterReferences: DEFAULT_MEDIA_GENERATION_SETTINGS.videoUseCharacterReferences,
    videoUseLocationReferences: DEFAULT_MEDIA_GENERATION_SETTINGS.videoUseLocationReferences,
    videoUsePropReferences: DEFAULT_MEDIA_GENERATION_SETTINGS.videoUsePropReferences,
    videoUseSceneImageReference: DEFAULT_MEDIA_GENERATION_SETTINGS.videoUseSceneImageReference,
    flowReferenceMode: DEFAULT_MEDIA_GENERATION_SETTINGS.flowReferenceMode,
  };
}

// Retries and resumed IDs belong to the provider selected at enqueue time.
export function assertVideoJobTarget(
  job: { provider?: string; videoModel?: string; maiVideoJobId?: string },
  settings: Pick<MediaGenerationSettings, "videoProvider" | "videoModel">,
) {
  const provider = job.provider === "maivideo-video" || (!job.provider && job.maiVideoJobId)
    ? "maivideo"
    : job.provider;
  if ((provider && provider !== settings.videoProvider) || (job.videoModel && job.videoModel !== settings.videoModel)) {
    throw new Error("Nhà cung cấp hoặc model video đã đổi. Hãy kiểm tra tác vụ cũ trước khi xếp hàng lại.");
  }
}

export function resolveMediaGenerationSettings(
  settings?: Partial<MediaGenerationSettings>,
  options?: { remake?: boolean },
): MediaGenerationSettings {
  const defaults = defaultMediaGenerationSettings(options);
  const duration = Number(settings?.videoDurationSec);
  const imageModel = normalizeImageModelId(settings?.imageModel || defaults.imageModel);
  const imageDetailLevel = IMAGE_DETAIL_LEVELS.find((level) => level === settings?.imageDetailLevel)
    || preferredImageDetailLevel(imageModel, defaults.imageDetailLevel);
  const configuredVideoModel = settings?.videoModel?.trim() || defaults.videoModel;
  const videoProvider = settings?.videoProvider === "seedance" || settings?.videoProvider === "higgsfield" || settings?.videoProvider === "maivideo" || settings?.videoProvider === "muse" || settings?.videoProvider === "flow" || settings?.videoProvider === "maxh3" || settings?.videoProvider === "novai" || settings?.videoProvider === "seedvis"
    ? settings.videoProvider
    : isHiggsfieldVideoModel(configuredVideoModel) ? "higgsfield" : isDirectSeedanceVideoModel(configuredVideoModel) ? "seedance" : isFlowVideoModel(configuredVideoModel) ? "flow" : isMaxH3VideoModel(configuredVideoModel) ? "maxh3" : isNovAiVideoModel(configuredVideoModel) ? "novai" : isSeedvisVideoModel(configuredVideoModel) ? "seedvis" : "maivideo";
  const storedVideoModel = videoProvider === "maivideo" && isKlingVideoModel(configuredVideoModel)
    ? DEFAULT_MEDIA_GENERATION_SETTINGS.videoModel
    : videoProvider === "maivideo" && isMaiVideoPixverseV56Model({ id: configuredVideoModel, provider: videoProvider })
      ? "pixverse-c1"
      : configuredVideoModel;
  const videoModel = videoProvider === "seedance"
    ? isDirectSeedanceVideoModel(storedVideoModel) ? storedVideoModel : DEFAULT_SEEDANCE_VIDEO_MODEL_ID
    : videoProvider === "higgsfield"
      ? (isHiggsfieldMagi2Model(storedVideoModel) ? HIGGSFIELD_MAGI_2_MODEL_ID : HIGGSFIELD_HAPPY_WAN_MODEL_ID)
      : videoProvider === "muse" ? DEFAULT_MUSE_VIDEO_MODEL_ID
        : videoProvider === "flow" ? DEFAULT_FLOW_VIDEO_MODEL_ID
          : videoProvider === "maxh3" ? MAXH3_MINIMAX_H3_MAX_MODEL_ID
            : videoProvider === "novai" ? (settings?.videoModel?.trim() && !isNovAiVideoModel(storedVideoModel)
              ? storedVideoModel // Keep mismatched IDs visible so submission rejects them instead of buying Grok.
              : novAiVideoModelOption(storedVideoModel).id)
              : videoProvider === "seedvis" ? SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_ID : storedVideoModel;
  const flowReferenceMode = settings?.flowReferenceMode === "frames" ? "frames" : "ingredients";
  const seedanceChatMode = settings?.seedanceChatMode === "Pro" ? "Pro" : "Fast";
  const pixverse = isPixverseVideoSettings({ videoProvider, videoModel });
  const maxVideoDuration = videoProvider === "maivideo" && isPixverseV7VideoModel(videoModel)
    ? 60
    : (videoProvider === "maivideo" && videoModel === WAN_3_VIDEO_MODEL_ID)
    || (videoProvider === "higgsfield" && (videoModel === HIGGSFIELD_HAPPY_WAN_MODEL_ID || videoModel === HIGGSFIELD_MAGI_2_MODEL_ID))
    ? 30
    : 15;
  const minVideoDuration = videoProvider === "maivideo" && videoModel === MINIMAX_H3_VIDEO_MODEL_ID
    ? 5
    : videoProvider === "higgsfield" && videoModel === HIGGSFIELD_MAGI_2_MODEL_ID
      ? 4
    : (videoProvider === "maivideo" && videoModel === WAN_3_VIDEO_MODEL_ID)
      || (videoProvider === "higgsfield" && videoModel === HIGGSFIELD_HAPPY_WAN_MODEL_ID)
      ? 2
      : 1;
  const maiVideoSeedance = videoProvider === "maivideo" && isMaiVideoSeedanceModel(videoModel);
  const requiresOffPeak = videoProvider === "maivideo" && isVideoOffPeakRequired(videoModel);
  const requestedMaxH3Quality = settings?.videoQuality?.trim().toLowerCase() || "";
  const resolvedMaxH3Quality = MAXH3_MINIMAX_H3_MAX_MODEL_OPTION.qualities.includes(requestedMaxH3Quality)
    ? requestedMaxH3Quality
    : "1080p";
  const videoUseSceneImageReference = videoProvider === "flow" && flowReferenceMode === "frames"
    ? true
    : settings?.videoUseSceneImageReference ?? defaults.videoUseSceneImageReference;
  const videoUseCharacterReferences = videoProvider === "flow" && flowReferenceMode === "frames"
    ? false
    : settings?.videoUseCharacterReferences ?? defaults.videoUseCharacterReferences;
  const videoUsePropReferences = videoProvider === "flow" && flowReferenceMode === "frames"
    ? false
    : settings?.videoUsePropReferences ?? defaults.videoUsePropReferences;
  return {
    videoProvider,
    seedanceAccountId: settings?.seedanceAccountId?.trim() || "",
    seedanceChatMode,
    imageModel,
    imageQuality: settings?.imageQuality?.trim() || defaults.imageQuality,
    imageDetailLevel,
    videoModel,
    videoQuality: videoProvider === "flow"
      ? "720p"
      : videoProvider === "maxh3"
        ? resolvedMaxH3Quality
      : videoProvider === "novai"
        ? novAiVideoQuality(videoModel, settings?.videoQuality)
      : videoProvider === "seedvis"
        ? "1080p"
      : videoProvider === "higgsfield"
        ? (videoModel === HIGGSFIELD_MAGI_2_MODEL_ID
          ? "1080p"
          : videoModel === HIGGSFIELD_HAPPY_WAN_MODEL_ID && settings?.videoQuality?.trim().toLowerCase() === "480p"
            ? "480p"
            : "720p")
      : pixverse && isRemovedPixverseVideoQuality(settings?.videoQuality)
        ? "1080p"
        : settings?.videoQuality?.trim() || (pixverse ? "1080p" : defaults.videoQuality),
    videoDurationMode: settings?.videoDurationMode === "fixed" ? "fixed" : "scene",
    videoDurationSec: videoProvider === "muse"
      ? normalizeMuseDuration(duration, defaults.videoDurationSec)
      : videoProvider === "flow"
        ? normalizeFlowDuration(duration, DEFAULT_FLOW_VIDEO_DURATION_SEC)
      : videoProvider === "novai"
        ? normalizeVideoDuration(Number.isFinite(duration) && duration > 0 ? duration : 6, novAiVideoModelOption(videoModel))
      : videoProvider === "seedvis"
        ? normalizeVideoDuration(Number.isFinite(duration) && duration > 0 ? duration : 10, SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_OPTION)
      : Math.min(maxVideoDuration, Math.max(minVideoDuration, Number.isFinite(duration) && duration > 0 ? Math.round(duration) : defaults.videoDurationSec)),
    videoMultiShot: pixverse ? true : settings?.videoMultiShot ?? defaults.videoMultiShot,
    videoAudio: pixverse || videoProvider === "maxh3" || videoProvider === "novai" || videoProvider === "seedvis" ? true : settings?.videoAudio ?? defaults.videoAudio,
    videoOffPeak: requiresOffPeak || videoProvider === "maxh3" || videoProvider === "novai" || videoProvider === "seedvis" ? (videoProvider === "maxh3" || videoProvider === "novai" || videoProvider === "seedvis" ? false : true) : maiVideoSeedance ? false : settings?.videoOffPeak ?? defaults.videoOffPeak,
    imageUseCharacterReferences: settings?.imageUseCharacterReferences ?? defaults.imageUseCharacterReferences,
    imageUsePropReferences: settings?.imageUsePropReferences ?? defaults.imageUsePropReferences,
    imageSingleFrame: typeof settings?.imageSingleFrame === "boolean" ? settings.imageSingleFrame : defaults.imageSingleFrame,
    videoUseCharacterReferences,
    videoUseLocationReferences: settings?.videoUseLocationReferences ?? defaults.videoUseLocationReferences,
    videoUsePropReferences,
    videoUseSceneImageReference,
    flowReferenceMode,
  };
}

export function resolveSceneMediaSettingsWithExplicitBatch(
  projectSettings: Partial<MediaGenerationSettings> | undefined,
  sceneSettings: Partial<MediaGenerationSettings> | undefined,
  explicitSettings: Partial<MediaGenerationSettings> | undefined,
  options: {
    preserveSceneReferenceOverrides?: boolean;
    flowStoryOnly?: boolean;
    remake?: boolean;
  } = {},
): MediaGenerationSettings {
  const sceneRecord = sceneSettings && typeof sceneSettings === "object" && !Array.isArray(sceneSettings)
    ? sceneSettings
    : undefined;
  const preserve = options.preserveSceneReferenceOverrides === true && sceneRecord;
  return resolveMediaGenerationSettings({
    ...projectSettings,
    ...sceneRecord,
    ...explicitSettings,
    ...(preserve && sceneRecord.videoUseSceneImageReference !== undefined
      ? { videoUseSceneImageReference: sceneRecord.videoUseSceneImageReference }
      : {}),
    ...(preserve && sceneRecord.videoUseCharacterReferences !== undefined
      ? { videoUseCharacterReferences: sceneRecord.videoUseCharacterReferences }
      : {}),
    ...(preserve && sceneRecord.videoUseLocationReferences !== undefined
      ? { videoUseLocationReferences: sceneRecord.videoUseLocationReferences }
      : {}),
    ...(preserve && sceneRecord.videoUsePropReferences !== undefined
      ? { videoUsePropReferences: sceneRecord.videoUsePropReferences }
      : {}),
    ...(options.flowStoryOnly ? { flowReferenceMode: "ingredients" as const } : {}),
  }, { remake: options.remake });
}

export function shouldUseVideoLocationReference(
  settings: Pick<MediaGenerationSettings, "videoUseLocationReferences" | "videoUseSceneImageReference">,
  aiDrama = false,
) {
  void aiDrama;
  return settings.videoUseLocationReferences && !settings.videoUseSceneImageReference;
}

export function videoModelAvailabilityForQuality(
  model?: Pick<VideoGenerationModelOption, "availabilityStatus" | "availabilityReason" | "availabilityByQuality">,
  quality?: string,
): { status?: VideoModelAvailabilityStatus; reason?: string } {
  if (!model) return {};
  const trimmedQuality = quality?.trim() || "";
  if (trimmedQuality && model.availabilityByQuality) {
    const exact = model.availabilityByQuality[trimmedQuality];
    if (exact) return exact;
    const lower = trimmedQuality.toLowerCase();
    const matchedKey = Object.keys(model.availabilityByQuality).find((key) => key.toLowerCase() === lower);
    if (matchedKey) return model.availabilityByQuality[matchedKey];
  }
  return { status: model.availabilityStatus, reason: model.availabilityReason };
}

export function videoModelOptionDisplayLabel(
  model: Pick<VideoGenerationModelOption, "label" | "availabilityStatus" | "priceLabel">,
): string {
  const base = model.priceLabel ? `${model.label} · ${model.priceLabel}` : model.label;
  if (model.availabilityStatus === "disabled") return `${base} [Lỗi · Nov AI tạm tắt]`;
  if (model.availabilityStatus === "maintenance") return `${base} [Đang bảo trì]`;
  return base;
}

export function videoQualityOptionDisplayLabel(
  model: Pick<VideoGenerationModelOption, "availabilityByQuality" | "priceLabelByQuality"> | undefined,
  quality: string,
): string {
  const status = videoModelAvailabilityForQuality({ availabilityByQuality: model?.availabilityByQuality }, quality).status;
  const priceMap = model?.priceLabelByQuality;
  const trimmed = quality.trim();
  const price = priceMap?.[trimmed]
    || (trimmed
      ? Object.entries(priceMap || {}).find(([key]) => key.toLowerCase() === trimmed.toLowerCase())?.[1]
      : undefined);
  const base = price ? `${quality} · ${price}` : quality;
  if (status === "disabled") return `${base} [Lỗi · tạm tắt]`;
  if (status === "maintenance") return `${base} [Bảo trì]`;
  return base;
}

export function videoModelAvailabilityWarning(
  model?: Pick<VideoGenerationModelOption, "availabilityStatus" | "availabilityReason" | "availabilityByQuality">,
  quality?: string,
): string {
  const { status, reason } = videoModelAvailabilityForQuality(model, quality);
  if (!status || status === "active") return "";
  if (status === "maintenance") {
    return reason
      ? `Nov AI báo model đang bảo trì: ${reason}.`
      : "Model này trên Nov AI đang bảo trì, tạo video có thể tạm thời thất bại.";
  }
  return reason
    ? `Model này hiện lỗi trên Nov AI: ${reason}. Hãy chọn model khác.`
    : "Model này hiện đang bị tắt hoặc đã gỡ trên Nov AI. Hãy chọn model khác.";
}
