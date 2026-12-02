export type AutoEditVisualTheme =
  | "amber-neon"
  | "cyber-cyan"
  | "emerald-pro"
  | "rose-viral"
  | "clean-minimal";

export type AutoEditCaptionStyle =
  | "karaoke-pop"
  | "clean-pill"
  | "minimal-line"
  | "emphasis-pill"
  | "hormozi-box"
  | "karaoke-glow"
  | "impact-slam"
  | "cinema-editorial";

export type AutoEditTransition =
  | "cut"
  | "whip-left"
  | "whip-up"
  | "zoom-push"
  | "zoom-pull"
  | "rack-focus"
  | "flash-cut";

export type AutoEditStageMode = "full" | "pip-world";

export type AutoEditHookStyle = "impact-stamp" | "bar-wipe" | "glass-pill" | "cinema-mask";

export type AutoEditThemeTokens = {
  id: AutoEditVisualTheme;
  label: string;
  accent: string;
  accentSoft: string;
  bgDeep: string;
  bgMid: string;
  glowRgba: string;
  borderRgba: string;
  dotRgba: string;
  textOnAccent: string;
};

export const AUTO_EDIT_THEMES: Record<AutoEditVisualTheme, AutoEditThemeTokens> = {
  "amber-neon": {
    id: "amber-neon",
    label: "Amber Neon",
    accent: "#f59e0b",
    accentSoft: "#fde68a",
    bgDeep: "#070604",
    bgMid: "#141008",
    glowRgba: "rgba(245, 158, 11, 0.34)",
    borderRgba: "rgba(245, 158, 11, 0.72)",
    dotRgba: "rgba(251, 191, 36, 0.16)",
    textOnAccent: "#090d16",
  },
  "cyber-cyan": {
    id: "cyber-cyan",
    label: "Cyber Cyan",
    accent: "#38bdf8",
    accentSoft: "#bae6fd",
    bgDeep: "#040812",
    bgMid: "#0a1628",
    glowRgba: "rgba(56, 189, 248, 0.34)",
    borderRgba: "rgba(56, 189, 248, 0.72)",
    dotRgba: "rgba(56, 189, 248, 0.16)",
    textOnAccent: "#06101f",
  },
  "emerald-pro": {
    id: "emerald-pro",
    label: "Emerald Pro",
    accent: "#34d399",
    accentSoft: "#a7f3d0",
    bgDeep: "#040d0a",
    bgMid: "#0a1e17",
    glowRgba: "rgba(52, 211, 153, 0.32)",
    borderRgba: "rgba(52, 211, 153, 0.72)",
    dotRgba: "rgba(52, 211, 153, 0.16)",
    textOnAccent: "#05140e",
  },
  "rose-viral": {
    id: "rose-viral",
    label: "Rose Viral",
    accent: "#fb7185",
    accentSoft: "#fecdd3",
    bgDeep: "#0d0509",
    bgMid: "#1c0b13",
    glowRgba: "rgba(251, 113, 133, 0.34)",
    borderRgba: "rgba(251, 113, 133, 0.74)",
    dotRgba: "rgba(251, 113, 133, 0.16)",
    textOnAccent: "#140509",
  },
  "clean-minimal": {
    id: "clean-minimal",
    label: "Clean Minimal",
    accent: "#e2e8f0",
    accentSoft: "#f8fafc",
    bgDeep: "#090b10",
    bgMid: "#131722",
    glowRgba: "rgba(226, 232, 240, 0.24)",
    borderRgba: "rgba(226, 232, 240, 0.48)",
    dotRgba: "rgba(226, 232, 240, 0.11)",
    textOnAccent: "#090b10",
  },
};

export const AUTO_EDIT_CAPTION_STYLE_LABELS: Record<AutoEditCaptionStyle, string> = {
  "karaoke-pop": "Karaoke Pop",
  "emphasis-pill": "Chỉ nhấn nhá",
  "hormozi-box": "Hormozi Box",
  "karaoke-glow": "Karaoke Glow",
  "impact-slam": "Impact Slam",
  "clean-pill": "Clean Pill",
  "cinema-editorial": "Cinema Editorial",
  "minimal-line": "Minimal",
};

export const AUTO_EDIT_TRANSITION_LABELS: Record<AutoEditTransition, string> = {
  cut: "Cut",
  "whip-left": "Whip trái",
  "whip-up": "Whip lên",
  "zoom-push": "Zoom In",
  "zoom-pull": "Zoom Out",
  "rack-focus": "Rack Focus",
  "flash-cut": "Flash Cut",
};

export type AutoEditTemplateMode = "single" | "auto-mix" | "shuffle-pool" | "freestyle";

export const AUTO_EDIT_TEMPLATE_MODE_LABELS: Record<AutoEditTemplateMode, string> = {
  single: "1 mẫu cố định",
  "auto-mix": "AI tự phối theo chương",
  "shuffle-pool": "Random từ nhóm mẫu chọn",
  freestyle: "Tự do hoàn toàn",
};

export const AUTO_EDIT_MIXABLE_PRESETS = [
  "ugc-review",
  "fast-tiktok",
  "tutorial-saas",
  "podcast-talk",
  "edu-course",
  "news-recap",
  "real-estate",
  "food-mukbang",
  "tech-unbox",
  "vlog-travel",
  "gaming-highlight",
  "minimal-aesthetic",
] as const;

export type MixablePresetId = (typeof AUTO_EDIT_MIXABLE_PRESETS)[number];

export const MIX_PRESET_PROFILES: Record<
  MixablePresetId,
  {
    label: string;
    theme: AutoEditVisualTheme;
    captionStyle: AutoEditCaptionStyle;
    energy: "fast" | "calm";
    prefersPip: boolean;
  }
> = {
  "ugc-review": { label: "UGC Review", theme: "amber-neon", captionStyle: "karaoke-pop", energy: "fast", prefersPip: false },
  "fast-tiktok": { label: "Nhịp Nhanh", theme: "rose-viral", captionStyle: "hormozi-box", energy: "fast", prefersPip: false },
  "tutorial-saas": { label: "Hướng dẫn SaaS", theme: "cyber-cyan", captionStyle: "clean-pill", energy: "calm", prefersPip: true },
  "podcast-talk": { label: "Podcast", theme: "emerald-pro", captionStyle: "karaoke-glow", energy: "calm", prefersPip: true },
  "edu-course": { label: "Bài giảng Vox", theme: "amber-neon", captionStyle: "emphasis-pill", energy: "calm", prefersPip: true },
  "news-recap": { label: "Bản tin 60s", theme: "cyber-cyan", captionStyle: "impact-slam", energy: "fast", prefersPip: false },
  "real-estate": { label: "Luxury", theme: "emerald-pro", captionStyle: "cinema-editorial", energy: "calm", prefersPip: false },
  "food-mukbang": { label: "Food Tour", theme: "rose-viral", captionStyle: "karaoke-pop", energy: "fast", prefersPip: false },
  "tech-unbox": { label: "Tech Spec", theme: "cyber-cyan", captionStyle: "karaoke-pop", energy: "fast", prefersPip: true },
  "vlog-travel": { label: "Vlog Điện ảnh", theme: "clean-minimal", captionStyle: "cinema-editorial", energy: "calm", prefersPip: false },
  "gaming-highlight": { label: "Gaming", theme: "rose-viral", captionStyle: "impact-slam", energy: "fast", prefersPip: false },
  "minimal-aesthetic": { label: "Tối giản", theme: "clean-minimal", captionStyle: "cinema-editorial", energy: "calm", prefersPip: false },
};

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function easePower4Out(t: number): number {
  const p = clamp01(t);
  return 1 - Math.pow(1 - p, 4);
}

export function easePower4In(t: number): number {
  const p = clamp01(t);
  return Math.pow(p, 4);
}

export function easePower3Out(t: number): number {
  const p = clamp01(t);
  return 1 - Math.pow(1 - p, 3);
}

export function easePower3In(t: number): number {
  const p = clamp01(t);
  return Math.pow(p, 3);
}

export function easeExpoOut(t: number): number {
  const p = clamp01(t);
  return p >= 1 ? 1 : 1 - Math.pow(2, -10 * p);
}

export function easeBackOut(t: number, overshoot = 1.5): number {
  const p = clamp01(t);
  const c1 = overshoot;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
}

export function computeAutoEditCalloutMotion(elapsedMs: number, durationMs: number) {
  const enter = Math.min(1, Math.max(0, elapsedMs / 240));
  const exitDuration = Math.min(180, durationMs / 4);
  const exit = Math.min(1, Math.max(0, (elapsedMs - durationMs + exitDuration) / exitDuration));
  const settled = 1 - (1 - enter) ** 3;
  const line = Math.min(1, Math.max(0, (elapsedMs - 45) / 220));
  return {
    opacity: settled * (1 - exit ** 2),
    offsetY: (1 - settled) * 14 - 9 * exit ** 2,
    scale: 0.97 + 0.03 * settled,
    lineScale: 1 - (1 - line) ** 3,
  };
}

/**
 * Pure JS snippet embedded into Chromium HyperFrames stage HTML so client preview
 * and headless MP4 export compute identical easing curves.
 */
export const INLINE_EASING_JS = `
  function clamp01(v) { return !Number.isFinite(v) ? 0 : Math.min(1, Math.max(0, v)); }
  function easePower4Out(t) { var p = clamp01(t); return 1 - Math.pow(1 - p, 4); }
  function easePower4In(t) { var p = clamp01(t); return Math.pow(p, 4); }
  function easePower3Out(t) { var p = clamp01(t); return 1 - Math.pow(1 - p, 3); }
  function easePower3In(t) { var p = clamp01(t); return Math.pow(p, 3); }
  function easeExpoOut(t) { var p = clamp01(t); return p >= 1 ? 1 : 1 - Math.pow(2, -10 * p); }
  function easeBackOut(t, overshoot) {
    var p = clamp01(t), c1 = overshoot == null ? 1.5 : overshoot, c3 = c1 + 1;
    return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
  }
`;

export function defaultThemeForPreset(presetId?: string): AutoEditVisualTheme {
  switch (presetId) {
    case "tutorial-saas":
    case "tech-unbox":
    case "news-recap":
      return "cyber-cyan";
    case "podcast-talk":
    case "real-estate":
      return "emerald-pro";
    case "fast-tiktok":
    case "food-mukbang":
    case "gaming-highlight":
      return "rose-viral";
    case "vlog-travel":
    case "minimal-aesthetic":
      return "clean-minimal";
    case "edu-course":
    case "ugc-review":
    default:
      return "amber-neon";
  }
}

export function defaultHookStyleForPreset(presetId?: string): AutoEditHookStyle {
  switch (presetId) {
    case "news-recap":
    case "edu-course":
      return "bar-wipe";
    case "podcast-talk":
    case "tutorial-saas":
    case "tech-unbox":
      return "glass-pill";
    case "vlog-travel":
    case "real-estate":
    case "minimal-aesthetic":
      return "cinema-mask";
    case "fast-tiktok":
    case "gaming-highlight":
    case "ugc-review":
    case "food-mukbang":
    default:
      return "impact-stamp";
  }
}

export function defaultColorGradeCssForPreset(presetId?: string): string {
  switch (presetId) {
    case "vlog-travel":
      return "contrast(1.04) saturate(1.08) sepia(0.06)";
    case "food-mukbang":
      return "contrast(1.06) saturate(1.15) brightness(1.02)";
    case "tech-unbox":
    case "tutorial-saas":
      return "contrast(1.06) saturate(1.04)";
    case "real-estate":
    case "minimal-aesthetic":
      return "contrast(1.03) saturate(0.96) brightness(1.02)";
    case "gaming-highlight":
    case "fast-tiktok":
      return "contrast(1.08) saturate(1.12)";
    default:
      return "contrast(1.03) saturate(1.05)";
  }
}

export type PipGeometry = {
  pipSize: number;
  cx: number;
  cy: number;
  leftX: number;
  topY: number;
  dividerY: number;
  captionBottomPx: number;
};

export function computePipGeometry(width: number, height: number, safeZoneGuard: boolean): PipGeometry {
  if (height > width) {
    // 9:16 portrait
    const pipSize = Math.max(120, Math.round((width * 0.28) / 2) * 2);
    const cx = Math.round(width * 0.5);
    const cy = Math.round(height * (safeZoneGuard ? 0.725 : 0.79));
    const topY = Math.round(cy - pipSize / 2);
    const leftX = Math.round(cx - pipSize / 2);
    return {
      pipSize,
      cx,
      cy,
      leftX,
      topY,
      dividerY: topY - 26,
      captionBottomPx: Math.max(40, height - (topY - 14)),
    };
  }
  if (width > height) {
    // 16:9 landscape
    const pipSize = Math.max(110, Math.round((height * 0.26) / 2) * 2);
    const cx = Math.round(width * 0.85);
    const cy = Math.round(height * 0.72);
    const topY = Math.round(cy - pipSize / 2);
    const leftX = Math.round(cx - pipSize / 2);
    return {
      pipSize,
      cx,
      cy,
      leftX,
      topY,
      dividerY: Math.round(height * 0.74),
      captionBottomPx: Math.round(height * 0.08),
    };
  }
  // 1:1 square
  const pipSize = Math.max(120, Math.round((width * 0.2) / 2) * 2);
  const cx = Math.round(width * 0.5);
  const cy = Math.round(height * 0.78);
  const topY = Math.round(cy - pipSize / 2);
  const leftX = Math.round(cx - pipSize / 2);
  return {
    pipSize,
    cx,
    cy,
    leftX,
    topY,
    dividerY: topY - 24,
    captionBottomPx: Math.max(36, height - (topY - 14)),
  };
}

export const AUTO_EDIT_PIP_REVEAL_MS = 200;

export const AUTO_EDIT_ZOOM_PUSH_MS = 300;
export const AUTO_EDIT_ZOOM_PUSH_AMOUNT = 0.08;

export type SegmentCameraAndSeam = {
  tx: number;
  ty: number;
  scale: number;
  blurX: number;
  blurY: number;
  flashAlpha: number;
  focusX: number;
  focusY: number;
};

export function computeSegmentCameraAndSeam(params: {
  seg: { zoom: number; zoomFocusY: number; transitionIn?: AutoEditTransition; stageMode?: AutoEditStageMode };
  nextSeg?: { transitionIn?: AutoEditTransition };
  localMs: number;
  durMs: number;
  width: number;
  height: number;
  enableMotionBlur: boolean;
  activeSpotlight?: { targetX?: number; targetY?: number };
}): SegmentCameraAndSeam {
  const { seg, nextSeg, localMs, durMs, width, height, enableMotionBlur, activeSpotlight } = params;
  const safeDur = Math.max(300, durMs);

  // 1. Dynamic Punch-in Ramp + Slow Ken Burns Creep
  const targetZoom = Math.max(1, seg.zoom || 1);
  let camScale = targetZoom;
  if (targetZoom > 1.001) {
    const startZoom = 1 + (targetZoom - 1) * 0.35;
    const ramp = easePower4Out(clamp01(localMs / 220));
    camScale = startZoom + (targetZoom - startZoom) * ramp;
  }
  const creep = 0.024 * clamp01(localMs / Math.max(1000, safeDur));
  if (seg.transitionIn !== "zoom-push") camScale += creep;

  // 2. Auto-Focus Pan toward active spotlight_box
  let focusX = 0.5;
  let focusY = Math.min(0.85, Math.max(0.15, seg.zoomFocusY ?? 0.38));
  if (activeSpotlight && seg.stageMode !== "pip-world") {
    camScale += 0.1;
    if (typeof activeSpotlight.targetX === "number") {
      focusX = 0.5 + (activeSpotlight.targetX - 0.5) * 0.72;
    }
    if (typeof activeSpotlight.targetY === "number") {
      focusY = focusY + (activeSpotlight.targetY - focusY) * 0.72;
    }
  }

  let tx = 0;
  let ty = 0;
  let seamScale = 1;
  let blurX = 0;
  let blurY = 0;
  let flashAlpha = 0;

  // 3. Entry seam (0..260ms)
  const inType = seg.transitionIn || "cut";
  if (inType !== "cut" && localMs < 260) {
    const p = clamp01(localMs / 260);
    const inv = 1 - easePower4Out(p);
    if (inType === "whip-left") {
      tx += width * 0.11 * inv;
      if (enableMotionBlur) blurX = Math.max(blurX, inv * 16);
    } else if (inType === "whip-up") {
      ty += height * 0.11 * inv;
      if (enableMotionBlur) blurY = Math.max(blurY, inv * 16);
    } else if (inType === "zoom-pull") {
      seamScale *= 1 + 0.18 * inv;
      if (enableMotionBlur) {
        blurX = Math.max(blurX, inv * 12);
        blurY = Math.max(blurY, inv * 12);
      }
    } else if (inType === "rack-focus") {
      seamScale *= 1 + 0.04 * inv;
      if (enableMotionBlur) {
        blurX = Math.max(blurX, inv * 11);
        blurY = Math.max(blurY, inv * 11);
      }
    } else if (inType === "flash-cut") {
      flashAlpha = Math.max(flashAlpha, (1 - clamp01(localMs / 160)) * 0.78);
    }
  }

  if (inType === "zoom-push" && seg.stageMode !== "pip-world") {
    const phase = clamp01(localMs / AUTO_EDIT_ZOOM_PUSH_MS);
    seamScale *= 1 + AUTO_EDIT_ZOOM_PUSH_AMOUNT * phase * phase * (3 - 2 * phase);
  }

  // 4. Exit anticipation (last 180ms when nextSeg has a non-cut transitionIn)
  const outType = nextSeg?.transitionIn || "cut";
  const remainingMs = safeDur - localMs;
  if (outType !== "cut" && safeDur >= 520 && remainingMs >= 0 && remainingMs < 180) {
    const p = clamp01(1 - remainingMs / 180);
    const curve = easePower4In(p);
    if (outType === "whip-left") {
      tx -= width * 0.11 * curve;
      if (enableMotionBlur) blurX = Math.max(blurX, curve * 16);
    } else if (outType === "whip-up") {
      ty -= height * 0.11 * curve;
      if (enableMotionBlur) blurY = Math.max(blurY, curve * 16);
    } else if (outType === "zoom-pull") {
      seamScale *= 1 - 0.15 * curve;
      if (enableMotionBlur) {
        blurX = Math.max(blurX, curve * 12);
        blurY = Math.max(blurY, curve * 12);
      }
    } else if (outType === "rack-focus") {
      seamScale *= 1 + 0.03 * curve;
      if (enableMotionBlur) {
        blurX = Math.max(blurX, curve * 11);
        blurY = Math.max(blurY, curve * 11);
      }
    }
  }

  return {
    tx: Number(tx.toFixed(2)),
    ty: Number(ty.toFixed(2)),
    scale: Number((camScale * seamScale).toFixed(4)),
    blurX: Number(blurX.toFixed(1)),
    blurY: Number(blurY.toFixed(1)),
    flashAlpha: Number(flashAlpha.toFixed(3)),
    focusX: Number(focusX.toFixed(3)),
    focusY: Number(focusY.toFixed(3)),
  };
}

export type RetentionPacingReport = {
  score: number;
  longestFlatMs: number;
  flatGaps: Array<{ startMs: number; endMs: number; durationMs: number }>;
};

export function analyzeRetentionPacing(timeline: {
  totalDurationMs: number;
  keptSegments: ReadonlyArray<{
    timelineStartMs: number;
    zoom: number;
    stageMode?: AutoEditStageMode;
    transitionIn?: AutoEditTransition;
  }>;
  overlays: ReadonlyArray<{ timelineStartMs: number }>;
}): RetentionPacingReport {
  const total = Math.max(0, Math.round(timeline.totalDurationMs));
  if (total <= 0) {
    return { score: 100, longestFlatMs: 0, flatGaps: [] };
  }

  const events = new Set<number>([0, total]);
  for (let i = 1; i < timeline.keptSegments.length; i++) {
    const prev = timeline.keptSegments[i - 1];
    const cur = timeline.keptSegments[i];
    const changed =
      Math.abs((cur.zoom || 1) - (prev.zoom || 1)) >= 0.06 ||
      (cur.stageMode || "full") !== (prev.stageMode || "full") ||
      (cur.transitionIn && cur.transitionIn !== "cut");
    if (changed) {
      events.add(Math.round(cur.timelineStartMs));
    }
  }
  for (const ov of timeline.overlays) {
    if (ov.timelineStartMs >= 0 && ov.timelineStartMs <= total) {
      events.add(Math.round(ov.timelineStartMs));
    }
  }

  const sorted = [...events].sort((a, b) => a - b);
  let longestFlatMs = 0;
  const flatGaps: Array<{ startMs: number; endMs: number; durationMs: number }> = [];
  for (let i = 1; i < sorted.length; i++) {
    const startMs = sorted[i - 1];
    const endMs = sorted[i];
    const durationMs = endMs - startMs;
    if (durationMs > longestFlatMs) longestFlatMs = durationMs;
    if (durationMs > 5_000) {
      flatGaps.push({ startMs, endMs, durationMs });
    }
  }

  let penalty = 0;
  for (const gap of flatGaps) {
    penalty += Math.min(28, Math.round(((gap.durationMs - 5_000) / 1000) * 6 + 6));
  }
  const score = Math.max(15, Math.min(100, 100 - penalty));
  return { score, longestFlatMs, flatGaps };
}

type MixableSegment = {
  id: string;
  sourceStartMs: number;
  sourceEndMs: number;
  keep: boolean;
  stageMode?: AutoEditStageMode;
  transitionIn?: AutoEditTransition;
  presetId?: string;
  visualTheme?: AutoEditVisualTheme;
  captionStyle?: AutoEditCaptionStyle;
  chapterTitle?: string;
};

function seededUnit(seed: number, step: number): number {
  let x = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul((step + 1) | 0, 0x85ebca6b)) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

export function applyTemplateMixToEdl<
  TSeg extends MixableSegment,
  TEdl extends {
    segments: TSeg[];
    visualTheme?: AutoEditVisualTheme;
    captionStyle: AutoEditCaptionStyle;
  },
>(
  edl: TEdl,
  opts: {
    mode?: AutoEditTemplateMode;
    pool?: readonly string[];
    intervalSec?: number;
    seed?: number;
    preserveExisting?: boolean;
  } = {},
): TEdl {
  const mode = opts.mode || "auto-mix";
  if (mode === "single") return edl;

  const intervalMs = Math.min(180_000, Math.max(15_000, Math.round((opts.intervalSec ?? 45) * 1000)));
  const seed = Math.max(0, Math.round(opts.seed ?? 1));
  const preserveExisting = opts.preserveExisting ?? false;

  const validPoolSet = new Set<string>(AUTO_EDIT_MIXABLE_PRESETS);
  const filteredPool = (opts.pool || []).filter((id): id is MixablePresetId => validPoolSet.has(id));
  const candidatePool: MixablePresetId[] = filteredPool.length > 0 ? filteredPool : [...AUTO_EDIT_MIXABLE_PRESETS];

  const keptIndices: number[] = [];
  for (let i = 0; i < edl.segments.length; i++) {
    if (edl.segments[i].keep) keptIndices.push(i);
  }
  if (!keptIndices.length) return edl;

  // Group kept segments into chapters by accumulated kept duration
  const chapters: number[][] = [];
  let currentChapter: number[] = [];
  let chapterDur = 0;
  for (let k = 0; k < keptIndices.length; k++) {
    const segIdx = keptIndices[k];
    const seg = edl.segments[segIdx];
    const segDur = Math.max(120, Math.round(seg.sourceEndMs - seg.sourceStartMs));
    if (currentChapter.length > 0 && chapterDur >= intervalMs) {
      chapters.push(currentChapter);
      currentChapter = [];
      chapterDur = 0;
    }
    currentChapter.push(segIdx);
    chapterDur += segDur;
  }
  if (currentChapter.length > 0) {
    chapters.push(currentChapter);
  }

  const chapterTransitions: AutoEditTransition[] = ["whip-left", "zoom-push", "rack-focus", "flash-cut"];
  const nextSegments = edl.segments.map((s) => ({ ...s }));
  let prevPreset: MixablePresetId | undefined;
  let prevTheme: AutoEditVisualTheme | undefined;
  let prevEnergy: "fast" | "calm" | undefined;

  chapters.forEach((segIndices, chIdx) => {
    const desiredEnergy: "fast" | "calm" | undefined =
      mode === "auto-mix" ? (chIdx % 2 === 0 ? "fast" : "calm") : undefined;

    let choices = candidatePool.filter((id) => {
      if (id === prevPreset) return false;
      if (candidatePool.length > 2 && MIX_PRESET_PROFILES[id].theme === prevTheme) return false;
      return true;
    });
    if (desiredEnergy) {
      const energyMatches = choices.filter((id) => MIX_PRESET_PROFILES[id].energy === desiredEnergy);
      if (energyMatches.length > 0) choices = energyMatches;
    }
    if (!choices.length && prevEnergy) {
      choices = candidatePool.filter((id) => id !== prevPreset);
    }
    if (!choices.length) choices = candidatePool;

    const pickIdx = Math.floor(seededUnit(seed, chIdx) * choices.length) % choices.length;
    const chosenPreset = choices[pickIdx];
    const profile = MIX_PRESET_PROFILES[chosenPreset];
    prevPreset = chosenPreset;
    prevTheme = profile.theme;
    prevEnergy = profile.energy;

    segIndices.forEach((segIdx, posInChapter) => {
      const seg = nextSegments[segIdx];
      if (!preserveExisting || !seg.presetId) {
        seg.presetId = chosenPreset;
      }
      if (!preserveExisting || !seg.visualTheme) {
        seg.visualTheme = profile.theme;
      }
      if (!preserveExisting || !seg.captionStyle) {
        seg.captionStyle = profile.captionStyle;
      }
      if (!preserveExisting || !seg.stageMode) {
        seg.stageMode = chIdx === 0 && posInChapter === 0
          ? "full"
          : profile.prefersPip && posInChapter % 2 === 0
            ? "pip-world"
            : "full";
      }
      if (chIdx > 0 && posInChapter === 0) {
        if (!preserveExisting || !seg.transitionIn || seg.transitionIn === "cut") {
          seg.transitionIn = chapterTransitions[(chIdx + seed) % chapterTransitions.length];
        }
        if (!preserveExisting || !seg.chapterTitle) {
          seg.chapterTitle = `Phần ${chIdx + 1} · ${profile.label}`;
        }
      }
    });
  });

  return {
    ...edl,
    segments: nextSegments,
  };
}
