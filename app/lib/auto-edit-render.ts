import { execFile, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { buildSegmentedCaptionPages } from "./auto-edit-captions";
import { chromium } from "playwright-core";
import sharp, { type OverlayOptions } from "sharp";
import {
  computeAutoEditTimeline,
  sanitizeOverlayId,
  type AutoEditHighlightColor,
  type AutoEditJob,
  type AutoEditStageMode,
  type AutoEditVerticalFit,
  type ComputedAutoEditTimeline,
  type ComputedTimelineOverlay,
} from "./auto-edit";
import {
  AUTO_EDIT_PIP_REVEAL_MS,
  AUTO_EDIT_THEMES,
  AUTO_EDIT_ZOOM_PUSH_AMOUNT,
  AUTO_EDIT_ZOOM_PUSH_MS,
  computeAutoEditCalloutMotion,
  computePipGeometry,
  defaultHookStyleForPreset,
  defaultThemeForPreset,
  INLINE_EASING_JS,
  type PipGeometry,
} from "./auto-edit-motion";
import { autoEditFfmpeg, measurePcmVoiceLevelsDb } from "./auto-edit-media";
import { readFile as readFileFs } from "node:fs/promises";
import { autoEditOwnerFolder, autoEditRoot } from "./auto-edit-upload";
import {
  claimAutoEditRenderLock,
  clearAutoEditRenderPending,
  getAutoEditJob,
  updateAutoEditJob,
} from "./auto-edit-worker";
import { ensureOverlayFonts, overlayEmojiFontFile, overlayTextFontFile } from "./overlay-fonts";

const exec = promisify(execFile);
const safeInputArgs = ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm"];

function findBrowserCandidates() {
  const paths = process.env.PATH?.split(path.delimiter).filter(Boolean) || [];
  const names = process.platform === "win32"
    ? ["chrome.exe", "msedge.exe"]
    : ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome", "microsoft-edge"];
  const onPath = paths.flatMap((dir) => names.map((n) => path.join(dir, n)));
  const system = process.platform === "darwin"
    ? [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ]
    : process.platform === "win32"
      ? [
        process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
        process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Google/Chrome/Application/chrome.exe"),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
      ].filter((v): v is string => Boolean(v))
      : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];
  let bundled = "";
  try {
    bundled = chromium.executablePath();
  } catch {
    // Fallback to system browser
  }
  return [process.env.STORYAI_BROWSER_PATH?.trim() || "", bundled, ...system, ...onPath].filter(Boolean);
}

async function resolveBrowserExecutable(): Promise<string | undefined> {
  for (const candidate of findBrowserCandidates()) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try next
    }
  }
  return undefined;
}

function accentHex(color?: AutoEditHighlightColor) {
  if (color === "emerald") return "#34d399";
  if (color === "rose") return "#fb7185";
  if (color === "cyan") return "#38bdf8";
  return "#fbbf24";
}

export function escapePangoText(text: string): string {
  return text
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;");
}

export function shouldSkipVoiceNormalization(
  job: Pick<AutoEditJob, "videos" | "analysis">,
): boolean {
  if (!job.videos.some((v) => v.hasAudio)) return true;
  if ((job.analysis?.words.length ?? 0) === 0 && (job.analysis?.inputMaxVolumeDb ?? -90) < -42) {
    return true;
  }
  return false;
}

export function buildSegmentFramingFilter(opts: {
  width: number;
  height: number;
  fps: number;
  zoom: number;
  zoomFocusY: number;
  isLandscapeSource: boolean;
  verticalFit: AutoEditVerticalFit;
  stageMode?: AutoEditStageMode;
  safeZoneGuard?: boolean;
  clipWidth?: number;
  clipHeight?: number;
  audioFilter?: string;
}):
  | { mode: "pip-world"; filterComplex: string; pip: PipGeometry }
  | { mode: "blur-canvas"; filterComplex: string; fgH: number }
  | { mode: "aurora-stage"; filterComplex: string; fgW: number; fgH: number }
  | { mode: "contain" | "cover"; vf: string } {
  const { width, height, fps, isLandscapeSource, verticalFit, stageMode, safeZoneGuard, clipWidth, clipHeight, audioFilter } = opts;
  const clampedZoom = Math.max(1, opts.zoom);
  const clampedFocusY = Math.min(1, Math.max(0, opts.zoomFocusY));
  const scaledW = Math.round((width * clampedZoom) / 2) * 2;
  const scaledH = Math.round((height * clampedZoom) / 2) * 2;

  if (stageMode === "pip-world") {
    const pip = computePipGeometry(width, height, safeZoneGuard !== false);
    const scaledPip = Math.max(pip.pipSize, Math.round(((pip.pipSize * clampedZoom) / 2)) * 2);
    const filterComplex = [
      `[0:v]scale=${width}:${height},drawbox=t=fill:color=#070a12,fps=${fps}[bg]`,
      `[0:v]scale=${scaledPip}:${scaledPip}:force_original_aspect_ratio=increase,crop=${pip.pipSize}:${pip.pipSize}:(iw-${pip.pipSize})/2:min(ih-${pip.pipSize}\\,max(0\\,(ih-${pip.pipSize})*${clampedFocusY.toFixed(3)})),fps=${fps}[fg]`,
      `[bg][fg]overlay=${pip.leftX}:${pip.topY},format=yuv420p[vout]`,
      ...(audioFilter ? [`[0:a]${audioFilter}[aout]`] : []),
    ].join(";");
    return { mode: "pip-world", filterComplex, pip };
  }

  if (verticalFit === "aurora-3d") {
    const padX = height > width ? 28 : 88;
    const fgW = Math.max(64, Math.round(((width - padX) / 2)) * 2);
    const scaledFgW = Math.max(fgW, Math.round(((fgW * clampedZoom) / 2)) * 2);
    const rawFgH = clipWidth && clipHeight
      ? Math.max(2, Math.round(((fgW * clipHeight) / clipWidth) / 2) * 2)
      : Math.round(((fgW * 9) / 16) / 2) * 2;
    const fgH = Math.min(Math.max(64, height - 48), rawFgH);
    const filterComplex = [
      `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=36:6,eq=brightness=-0.32:saturation=1.45,colorbalance=bs=0.28:bm=0.16:gs=0.05,fps=${fps}[bg]`,
      `[0:v]scale=${scaledFgW}:-2,crop=${fgW}:${fgH}:(iw-${fgW})/2:min(ih-${fgH}\\,max(0\\,(ih-${fgH})*${clampedFocusY.toFixed(3)})),fps=${fps}[fg]`,
      "[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[vout]",
      ...(audioFilter ? [`[0:a]${audioFilter}[aout]`] : []),
    ].join(";");
    return { mode: "aurora-stage", filterComplex, fgW, fgH };
  }

  const useVerticalBlurCanvas =
    height > width &&
    (verticalFit === "blur-fit" || (verticalFit === "auto" && isLandscapeSource));

  if (useVerticalBlurCanvas) {
    const rawFgH = clipWidth && clipHeight
      ? Math.max(2, Math.round(((width * clipHeight) / clipWidth) / 2) * 2)
      : Math.round(((width * 9) / 16) / 2) * 2;
    const fgH = Math.min(height, rawFgH);
    const filterComplex = [
      `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=20:4,eq=brightness=-0.20,fps=${fps}[bg]`,
      `[0:v]scale=${scaledW}:-2,crop=${width}:${fgH}:(iw-${width})/2:min(ih-${fgH}\\,max(0\\,(ih-${fgH})*${clampedFocusY.toFixed(3)})),fps=${fps}[fg]`,
      "[bg][fg]overlay=0:(H-h)/2,format=yuv420p[vout]",
      ...(audioFilter ? [`[0:a]${audioFilter}[aout]`] : []),
    ].join(";");
    return { mode: "blur-canvas", filterComplex, fgH };
  }

  // Only use contain (decrease + pad) at zoom <= 1.02 when source orientation matches landscape
  if (isLandscapeSource && width > height && clampedZoom <= 1.02) {
    const vf = [
      `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:#0b0f19`,
      `fps=${fps}`,
      "format=yuv420p",
    ].join(",");
    return { mode: "contain", vf };
  }

  const vf = [
    `scale=${scaledW}:${scaledH}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}:(iw-${width})/2:min(ih-${height}\\,max(0\\,(ih-${height})*${clampedFocusY.toFixed(3)}))`,
    `fps=${fps}`,
    "format=yuv420p",
  ].join(",");
  return { mode: "cover", vf };
}

async function renderSegmentClip(
  sourceFile: string,
  hasAudio: boolean,
  isLandscapeSource: boolean,
  verticalFit: AutoEditVerticalFit,
  stageMode: AutoEditStageMode | undefined,
  safeZoneGuard: boolean,
  clipWidth: number | undefined,
  clipHeight: number | undefined,
  startMs: number,
  durationMs: number,
  width: number,
  height: number,
  fps: number,
  zoom: number,
  zoomFocusY: number,
  zoomPush: boolean,
  outPath: string,
) {
  const startSec = (startMs / 1000).toFixed(3);
  const durSec = Math.max(0.12, durationMs / 1000).toFixed(3);
  const fadeOutStart = Math.max(0, Number(durSec) - 0.035).toFixed(3);
  const af = `aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo,afade=t=in:st=0:d=0.025,afade=t=out:st=${fadeOutStart}:d=0.030`;

  const framing = buildSegmentFramingFilter({
    width,
    height,
    fps,
    zoom,
    zoomFocusY,
    isLandscapeSource,
    verticalFit,
    stageMode,
    safeZoneGuard,
    clipWidth,
    clipHeight,
    audioFilter: hasAudio ? af : undefined,
  });

  const zoomPushFrames = AUTO_EDIT_ZOOM_PUSH_MS * fps / 1000;
  const zoomPushFilter = zoomPush && stageMode !== "pip-world"
    ? `zoompan=z='st(0,min(1,on/${zoomPushFrames}));1+${AUTO_EDIT_ZOOM_PUSH_AMOUNT}*ld(0)*ld(0)*(3-2*ld(0))':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)*${zoomFocusY}':d=1:s=${width}x${height}:fps=${fps}`
    : undefined;

  if ("filterComplex" in framing) {
    const filterComplex = zoomPushFilter
      ? framing.filterComplex.replace("[vout]", `,${zoomPushFilter}[vout]`)
      : framing.filterComplex;
    const blurArgs = hasAudio
      ? [
        "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
        "-ss", startSec,
        "-t", durSec,
        ...safeInputArgs,
        "-i", sourceFile,
        "-filter_complex", filterComplex,
        "-map", "[vout]", "-map", "[aout]",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
        "-c:a", "pcm_s16le",
        outPath,
      ]
      : [
        "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
        "-ss", startSec,
        "-t", durSec,
        ...safeInputArgs,
        "-i", sourceFile,
        "-f", "lavfi", "-t", durSec, "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
        "-filter_complex", filterComplex,
        "-map", "[vout]", "-map", "1:a:0",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
        "-c:a", "pcm_s16le",
        "-shortest",
        outPath,
      ];
    await exec(autoEditFfmpeg(), blurArgs, { timeout: 180_000, maxBuffer: 8_000_000 });
    return;
  }

  const vf = zoomPushFilter ? `${framing.vf},${zoomPushFilter}` : framing.vf;
  const args = hasAudio
    ? [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-ss", startSec,
      "-t", durSec,
      ...safeInputArgs,
      "-i", sourceFile,
      "-vf", vf,
      "-af", af,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
      "-c:a", "pcm_s16le",
      outPath,
    ]
    : [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-ss", startSec,
      "-t", durSec,
      ...safeInputArgs,
      "-i", sourceFile,
      "-f", "lavfi", "-t", durSec, "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
      "-map", "0:v:0", "-map", "1:a:0",
      "-vf", vf,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
      "-c:a", "pcm_s16le",
      "-shortest",
      outPath,
    ];

  await exec(autoEditFfmpeg(), args, { timeout: 180_000, maxBuffer: 8_000_000 });
}

export async function measureMediaVoiceLevelsDb(filePath: string): Promise<{
  maxVolumeDb: number;
  speechPeakDb: number;
  meanVolumeDb: number;
}> {
  let volMaxDb: number | undefined;
  let volMeanDb: number | undefined;
  try {
    const { stderr } = await exec(
      autoEditFfmpeg(),
      ["-nostdin", "-hide_banner", ...safeInputArgs, "-i", filePath, "-vn", "-af", "volumedetect", "-f", "null", "-"],
      { timeout: 60_000, maxBuffer: 4_000_000 },
    );
    const maxMatch = stderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/u);
    const meanMatch = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/u);
    if (maxMatch) volMaxDb = Number(maxMatch[1]);
    if (meanMatch) volMeanDb = Number(meanMatch[1]);
  } catch {
    // Fallback to PCM measurement below
  }

  try {
    const { stdout: pcm } = await exec(
      autoEditFfmpeg(),
      ["-nostdin", "-hide_banner", "-loglevel", "error", ...safeInputArgs, "-i", filePath, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"],
      { timeout: 60_000, maxBuffer: 48_000_000, encoding: "buffer" },
    );
    const pcmStats = measurePcmVoiceLevelsDb(pcm, 8000);
    return {
      maxVolumeDb: volMaxDb ?? pcmStats.maxVolumeDb,
      speechPeakDb: pcmStats.speechPeakDb,
      meanVolumeDb: volMeanDb ?? pcmStats.meanVolumeDb,
    };
  } catch {
    return {
      maxVolumeDb: volMaxDb ?? -1.5,
      speechPeakDb: volMaxDb ?? -1.8,
      meanVolumeDb: volMeanDb ?? -14.0,
    };
  }
}

async function buildBaseCutVideo(
  job: AutoEditJob,
  timeline: ComputedAutoEditTimeline,
  mediaDir: string,
  workDir: string,
): Promise<{ baseVideoPath: string; audioStats: { maxVolumeDb: number; speechPeakDb: number; meanVolumeDb: number } }> {
  const clipById = new Map(job.videos.map((v) => [v.id, v]));
  const segFiles: string[] = [];

  for (let i = 0; i < timeline.keptSegments.length; i++) {
    const seg = timeline.keptSegments[i];
    const clip = clipById.get(seg.clipId);
    if (!clip) continue;
    const srcPath = path.join(mediaDir, "videos", `${clip.id}${clip.extension}`);
    const segOut = path.join(workDir, `seg_${String(i).padStart(3, "0")}.mkv`);
    const isLandscapeSource = clip.width && clip.height
      ? clip.width > clip.height * 1.12
      : clip.aspectRatio === "16:9";
    await renderSegmentClip(
      srcPath,
      Boolean(clip.hasAudio),
      Boolean(isLandscapeSource),
      job.options.verticalFit || "auto",
      seg.stageMode,
      job.options.safeZoneGuard !== false,
      clip.width,
      clip.height,
      seg.sourceStartMs,
      seg.durationMs,
      timeline.width,
      timeline.height,
      timeline.fps,
      seg.zoom,
      seg.zoomFocusY,
      seg.transitionIn === "zoom-push",
      segOut,
    );
    segFiles.push(segOut);
  }

  if (!segFiles.length) {
    throw new Error("Không có phân đoạn hợp lệ nào được giữ lại để xuất video.");
  }

  const concatList = path.join(workDir, "concat.txt");
  await writeFile(
    concatList,
    segFiles.map((f) => `file '${f.replace(/'/gu, "'\\''")}'`).join("\n"),
    { mode: 0o600 },
  );

  const pass1Out = path.join(workDir, "base_pass1.mp4");
  if (shouldSkipVoiceNormalization(job)) {
    await exec(
      autoEditFfmpeg(),
      [
        "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "concat", "-safe", "0", "-i", concatList,
        "-c:v", "copy",
        "-c:a", "aac", "-b:a", "192k",
        pass1Out,
      ],
      { timeout: 240_000, maxBuffer: 8_000_000 },
    );
    const silentStats = job.videos.some((v) => v.hasAudio)
      ? await measureMediaVoiceLevelsDb(pass1Out)
      : { maxVolumeDb: -90, speechPeakDb: -90, meanVolumeDb: -90 };
    return { baseVideoPath: pass1Out, audioStats: silentStats };
  }

  // Pass 1: Vocal high-pass + dynamic speech leveling + EBU R128 broadcast density (-12.5 LUFS, LRA 6)
  const targetPeakDb = Math.min(-0.4, Math.max(-2.8, job.options.voiceTargetPeakDb ?? -1.2));
  const pass1AudioFilter = [
    "highpass=f=80",
    "acompressor=threshold=-22dB:ratio=3.5:attack=6:release=110:makeup=4.5dB",
    "loudnorm=I=-12.5:TP=-1.0:LRA=6",
  ].join(",");

  await exec(
    autoEditFfmpeg(),
    [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-f", "concat", "-safe", "0", "-i", concatList,
      "-c:v", "copy",
      "-af", pass1AudioFilter,
      "-c:a", "aac", "-b:a", "192k",
      pass1Out,
    ],
    { timeout: 240_000, maxBuffer: 8_000_000 },
  );

  const pass1Stats = await measureMediaVoiceLevelsDb(pass1Out);
  // Pass 2: Calibrate active voice peak strictly into [0 dB .. -3 dB] (default -1.2 dB, brickwall ceiling -0.4 dB)
  const referenceDb = pass1Stats.speechPeakDb > -45 ? pass1Stats.speechPeakDb : pass1Stats.maxVolumeDb;
  const gainDeltaDb = Number(Math.min(18, Math.max(-12, targetPeakDb - referenceDb)).toFixed(2));

  const baseOut = path.join(workDir, "base_master.mp4");
  if (Math.abs(gainDeltaDb) >= 0.35 || pass1Stats.maxVolumeDb > -0.3 || pass1Stats.speechPeakDb < -2.9) {
    // alimiter limit in linear amplitude: 10^(-0.5 / 20) = 0.944 (~ -0.5 dBFS hard ceiling, never > 0 dB)
    const pass2Filter = `volume=${gainDeltaDb}dB,alimiter=limit=0.944:attack=3:release=45:level=disabled`;
    await exec(
      autoEditFfmpeg(),
      [
        "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
        "-i", pass1Out,
        "-c:v", "copy",
        "-af", pass2Filter,
        "-c:a", "aac", "-b:a", "192k",
        baseOut,
      ],
      { timeout: 180_000, maxBuffer: 8_000_000 },
    );
    const finalStats = await measureMediaVoiceLevelsDb(baseOut);
    return { baseVideoPath: baseOut, audioStats: finalStats };
  }

  return { baseVideoPath: pass1Out, audioStats: pass1Stats };
}

function buildHyperframesStageHtml(
  job: AutoEditJob,
  timeline: ComputedAutoEditTimeline,
  imageDataUrls: Record<string, string>,
  fontBoldBase64: string,
  fontEmojiBase64: string,
) {
  const captionStyle = job.edl?.captionStyle || "karaoke-pop";
  const resolvedThemeId = job.edl?.visualTheme || job.options.visualTheme || defaultThemeForPreset(job.options.preset);
  const theme = AUTO_EDIT_THEMES[resolvedThemeId] || AUTO_EDIT_THEMES["amber-neon"];
  const hookStyle = defaultHookStyleForPreset(job.options.preset);
  const pip = computePipGeometry(timeline.width, timeline.height, job.options.safeZoneGuard !== false);
  const showProgressBar = job.edl?.showProgressBar ?? job.options.showProgressBar ?? true;

  const enrichedPages = buildSegmentedCaptionPages(
    timeline.words,
    timeline.keptSegments,
    captionStyle,
    accentHex,
  );

  const customStyles = timeline.overlays
    .map((ov, idx) => {
      const safeId = sanitizeOverlayId(ov.id, `ov_${idx}`);
      return ov.hyperframesCss ? `/* ov_${idx} */ #hf-card-${safeId} { ${ov.hyperframesCss} }` : "";
    })
    .filter(Boolean)
    .join("\n");

  const safeBottomPx = job.options.safeZoneGuard && job.options.aspectRatio === "9:16"
    ? Math.round(timeline.height * 0.22)
    : Math.round(timeline.height * 0.1);

  const stagePayload = JSON.stringify({
    width: timeline.width,
    height: timeline.height,
    totalDurationMs: timeline.totalDurationMs,
    verticalFit: job.options.verticalFit || "auto",
    motionBlur: job.options.motionBlur !== false,
    safeZoneGuard: job.options.safeZoneGuard !== false,
    safeZoneRight: job.options.safeZoneGuard && job.options.aspectRatio === "9:16" ? "14%" : "6%",
    safeBottomPx,
    theme,
    themes: AUTO_EDIT_THEMES,
    hookStyle,
    pip,
    showProgressBar,
    segments: timeline.keptSegments.map((seg) => ({
      id: seg.id,
      timelineStartMs: seg.timelineStartMs,
      timelineEndMs: seg.timelineEndMs,
      durationMs: seg.durationMs,
      stageMode: seg.stageMode || "full",
      transitionIn: seg.transitionIn || "cut",
      presetId: seg.presetId || job.options.preset,
      hookStyle: defaultHookStyleForPreset(seg.presetId || job.options.preset),
      visualTheme: seg.visualTheme || resolvedThemeId,
      captionStyle: seg.captionStyle || captionStyle,
      chapterTitle: seg.chapterTitle || "",
    })),
    overlays: timeline.overlays.map((ov, idx) => ({
      ...ov,
      safeId: sanitizeOverlayId(ov.id, `ov_${idx}`),
    })),
    pages: enrichedPages,
    images: imageDataUrls,
    captionStyle,
  }).replace(/</gu, "\\u003c");

  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<style>
  @font-face {
    font-family: "StoryAINoto";
    src: url("data:font/ttf;base64,${fontBoldBase64}") format("truetype");
    font-weight: 700 900;
  }
  @font-face {
    font-family: "StoryAIEmoji";
    src: url("data:font/ttf;base64,${fontEmojiBase64}") format("truetype");
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${timeline.width}px;
    height: ${timeline.height}px;
    overflow: hidden;
    background: transparent;
    font-family: "StoryAINoto", "StoryAIEmoji", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  #stage {
    position: relative;
    width: ${timeline.width}px;
    height: ${timeline.height}px;
  }
  .product-card {
    position: absolute;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 16px;
    border-radius: 22px;
    background: rgba(12, 17, 30, 0.88);
    border: 1.5px solid rgba(255, 255, 255, 0.22);
    box-shadow: 0 20px 44px rgba(0, 0, 0, 0.48);
    color: #fff;
    max-width: ${Math.round(timeline.width * 0.78)}px;
  }
  .product-card.floating-right {
    top: ${Math.round(timeline.height * 0.16)}px;
    right: 26px;
  }
  .product-card.floating-left {
    top: ${Math.round(timeline.height * 0.16)}px;
    left: 26px;
  }
  .product-card.split-top {
    top: ${Math.round(timeline.height * 0.08)}px;
    left: 50%;
    width: 88%;
    max-width: 88%;
  }
  .product-card.center-pop {
    top: ${Math.round(timeline.height * 0.22)}px;
    left: 50%;
  }
  .product-card.stage-3d {
    top: ${Math.round(timeline.height * 0.15)}px;
    right: 28px;
    overflow: hidden;
    background: linear-gradient(135deg, rgba(12, 17, 30, 0.94) 0%, rgba(25, 35, 54, 0.88) 100%);
    border: 1.5px solid var(--hf-accent, #34d399);
    box-shadow: 0 26px 56px rgba(0, 0, 0, 0.62), 0 0 28px rgba(52, 211, 153, 0.22);
  }
  .stage-3d-sheen {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 32%;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.16), transparent);
    transform: skewX(-22deg);
    pointer-events: none;
  }
  .product-thumb {
    width: ${timeline.width >= 1000 ? 114 : 94}px;
    height: ${timeline.width >= 1000 ? 114 : 94}px;
    border-radius: 16px;
    object-fit: cover;
    background: #fff;
    flex-shrink: 0;
    border: 2px solid var(--hf-accent, #34d399);
  }
  .product-meta { min-width: 0; flex: 1; }
  .product-badge-row { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; flex-wrap: wrap; }
  .product-badge {
    padding: 2px 9px;
    border-radius: 999px;
    background: var(--hf-accent, #34d399);
    color: #090d16;
    font-size: 11px;
    font-weight: 800;
    text-transform: uppercase;
  }
  .product-price {
    padding: 2px 9px;
    border-radius: 999px;
    background: rgba(251, 191, 36, 0.22);
    color: #fde68a;
    font-size: 12px;
    font-weight: 800;
  }
  .product-title { font-size: 20px; font-weight: 800; line-height: 1.22; }
  .product-sub { margin-top: 4px; color: #cbd5e1; font-size: 14px; line-height: 1.35; }
  .caption-zone {
    position: absolute;
    left: 6%;
    display: flex;
    justify-content: center;
    pointer-events: none;
    z-index: 20;
  }
  .caption-inner {
    display: inline-flex;
    width: fit-content;
    max-width: 100%;
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    gap: 8px 14px;
    text-align: center;
  }
  .cap-pill-box {
    padding: 9px 22px;
    border-radius: 16px;
    background: rgba(10, 14, 24, 0.84);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
  }
  ${customStyles}
</style>
</head>
<body>
<div id="stage"></div>
<script>
  const DATA = ${stagePayload};
  const stage = document.getElementById("stage");
  ${INLINE_EASING_JS}
  var computeAutoEditCalloutMotion = ${computeAutoEditCalloutMotion.toString()};

  function accentHex(c) {
    if (c === "emerald") return "#34d399";
    if (c === "rose") return "#fb7185";
    if (c === "cyan") return "#38bdf8";
    if (c === "amber") return "#fbbf24";
    return DATA.theme.accent || "#fbbf24";
  }

  function esc(s) {
    return String(s || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  }

  window.__autoEditFrameSig = function(timeMs) {
    var segIdx = -1;
    for (var i = 0; i < DATA.segments.length; i++) {
      var s = DATA.segments[i];
      if (timeMs >= s.timelineStartMs && timeMs < s.timelineEndMs) { segIdx = i; break; }
    }
    var seg = segIdx >= 0 ? DATA.segments[segIdx] : null;
    var localMs = seg ? Math.max(0, timeMs - seg.timelineStartMs) : 9999;
    var isSegTransition = seg && (localMs < 260 || (seg.chapterTitle && localMs < 1650));

    var hasActiveOverlay = false;
    var activeOvIds = [];
    for (var j = 0; j < DATA.overlays.length; j++) {
      var ov = DATA.overlays[j];
      if (timeMs >= ov.timelineStartMs && timeMs < ov.timelineEndMs) {
        hasActiveOverlay = true;
        activeOvIds.push(ov.safeId);
      }
    }

    var pageIdx = -1;
    var tokIdx = -1;
    var tokAnimating = false;
    for (var p = 0; p < DATA.pages.length; p++) {
      var pg = DATA.pages[p];
      if (timeMs >= pg.startMs && timeMs <= pg.endMs) {
        pageIdx = p;
        for (var k = 0; k < pg.tokens.length; k++) {
          var tk = pg.tokens[k];
          if (timeMs >= tk.fromMs && timeMs <= tk.toMs + 65) {
            tokIdx = k;
            if (timeMs - tk.fromMs < 150) tokAnimating = true;
            break;
          }
        }
        break;
      }
    }

    var progStep = DATA.showProgressBar ? Math.round((timeMs / Math.max(1, DATA.totalDurationMs)) * (DATA.width / 2)) : 0;
    if (hasActiveOverlay || isSegTransition || tokAnimating || DATA.verticalFit === "aurora-3d") {
      return "F:" + Math.round(timeMs) + ":" + activeOvIds.join(",");
    }
    return "S:" + segIdx + ":" + pageIdx + ":" + tokIdx + ":" + progStep;
  };

  window.__seekAutoEditFrame = function(timeMs) {
    var parts = [];
    var W = DATA.width;
    var H = DATA.height;
    var pip = DATA.pip;

    var activeSegIdx = -1;
    for (var si = 0; si < DATA.segments.length; si++) {
      var s = DATA.segments[si];
      if (timeMs >= s.timelineStartMs && timeMs < s.timelineEndMs) { activeSegIdx = si; break; }
    }
    var activeSeg = activeSegIdx >= 0 ? DATA.segments[activeSegIdx] : null;
    var theme = (activeSeg && DATA.themes && DATA.themes[activeSeg.visualTheme]) || DATA.theme;
    var activeCaptionStyle = (activeSeg && activeSeg.captionStyle) || DATA.captionStyle;
    var activeHookStyle = (activeSeg && activeSeg.hookStyle) || DATA.hookStyle;
    var isPipWorld = Boolean(activeSeg && activeSeg.stageMode === "pip-world");

    // 1. Motion World Backdrop with crisp circular SVG mask cutout when in pip-world
    if (isPipWorld) {
      var prevStage = DATA.segments[activeSegIdx - 1]?.stageMode;
      var pipReveal = prevStage === "pip-world"
        ? 1
        : 0.76 + 0.24 * easePower3Out((timeMs - activeSeg.timelineStartMs) / ${AUTO_EDIT_PIP_REVEAL_MS});
      var r = Math.round(pip.pipSize / 2 * pipReveal);
      var glowY = Math.round((pip.dividerY / H) * 100);
      var dotDots = "";
      parts.push(
        '<svg width="' + W + '" height="' + H + '" style="position:absolute;inset:0;pointer-events:none">' +
          '<defs>' +
            '<mask id="pip-world-mask">' +
              '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#ffffff" />' +
              '<circle cx="' + pip.cx + '" cy="' + pip.cy + '" r="' + r + '" fill="#000000" />' +
            '</mask>' +
            '<radialGradient id="pip-horizon-glow" cx="50%" cy="' + glowY + '%" r="60%">' +
              '<stop offset="0%" stop-color="' + theme.accent + '" stop-opacity="0.34" />' +
              '<stop offset="100%" stop-color="' + theme.bgDeep + '" stop-opacity="0" />' +
            '</radialGradient>' +
            '<pattern id="pip-dot-grid" width="28" height="28" patternUnits="userSpaceOnUse">' +
              '<circle cx="14" cy="14" r="1.4" fill="' + theme.dotRgba + '" />' +
            '</pattern>' +
          '</defs>' +
          '<g mask="url(#pip-world-mask)">' +
            '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="' + theme.bgDeep + '" />' +
            '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="url(#pip-horizon-glow)" />' +
            '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="url(#pip-dot-grid)" />' +
            '<line x1="24" y1="' + pip.dividerY + '" x2="' + (W - 24) + '" y2="' + pip.dividerY + '" stroke="' + theme.borderRgba + '" stroke-width="2" stroke-dasharray="8 8" stroke-opacity="0.65" />' +
            '<rect x="12" y="12" width="' + (W - 24) + '" height="' + (H - 24) + '" rx="24" fill="none" stroke="' + theme.borderRgba + '" stroke-width="1.8" />' +
          '</g>' +
          '<circle cx="' + pip.cx + '" cy="' + pip.cy + '" r="' + (r + 1) + '" fill="none" stroke="' + theme.accent + '" stroke-width="4" style="filter:drop-shadow(0 0 18px ' + theme.accent + ')" />' +
        '</svg>'
      );
    }

    // 2. Seam flash-cut / transition flourish
    if (activeSeg) {
      var segLocalMs = Math.max(0, timeMs - activeSeg.timelineStartMs);
      if (activeSeg.transitionIn === "flash-cut" && segLocalMs < 160) {
        var fAlpha = ((1 - clamp01(segLocalMs / 160)) * 0.78).toFixed(3);
        parts.push('<div style="position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle at 50% 45%, rgba(255,245,220,' + fAlpha + '), ' + theme.glowRgba + ')"></div>');
      }
    }

    // 3. 3D Aurora crystals if enabled & not pip-world
    if (!isPipWorld && DATA.verticalFit === "aurora-3d") {
      var crystals = [
        { cx: W * 0.12, cy: H * 0.14, r: 28, speed: 0.0011, phase: 0.4, color: "#38bdf8" },
        { cx: W * 0.88, cy: H * 0.16, r: 24, speed: 0.0014, phase: 1.9, color: "#818cf8" },
        { cx: W * 0.14, cy: H * 0.86, r: 22, speed: 0.0012, phase: 3.1, color: "#34d399" },
        { cx: W * 0.87, cy: H * 0.84, r: 26, speed: 0.0010, phase: 4.5, color: "#fbbf24" },
      ];
      var baseVerts = [[0,-1,0],[1,0,0],[0,0,1],[-1,0,0],[0,0,-1],[0,1,0]];
      var edges = [[0,1],[0,2],[0,3],[0,4],[5,1],[5,2],[5,3],[5,4],[1,2],[2,3],[3,4],[4,1]];
      var svgLines = "";
      for (var ci = 0; ci < crystals.length; ci++) {
        var c = crystals[ci];
        var ay = timeMs * c.speed + c.phase;
        var ax = timeMs * c.speed * 0.7 + c.phase;
        var cySin = Math.sin(ay), cyCos = Math.cos(ay);
        var cxSin = Math.sin(ax), cxCos = Math.cos(ax);
        var bobY = Math.sin(timeMs * 0.0016 + c.phase) * 10;
        var pts = baseVerts.map(function(v) {
          var x1 = v[0] * cyCos - v[2] * cySin;
          var z1 = v[0] * cySin + v[2] * cyCos;
          var y2 = v[1] * cxCos - z1 * cxSin;
          var z2 = v[1] * cxSin + z1 * cxCos;
          var p = 180 / (180 + z2 * 28);
          return [c.cx + x1 * c.r * p, c.cy + bobY + y2 * c.r * p];
        });
        for (var ei = 0; ei < edges.length; ei++) {
          var e0 = edges[ei][0], e1 = edges[ei][1];
          svgLines += '<line x1="' + pts[e0][0].toFixed(1) + '" y1="' + pts[e0][1].toFixed(1) + '" x2="' + pts[e1][0].toFixed(1) + '" y2="' + pts[e1][1].toFixed(1) + '" stroke="' + c.color + '" stroke-opacity="0.38" stroke-width="1.6" />';
        }
      }
      parts.push('<svg width="' + W + '" height="' + H + '" style="position:absolute;inset:0;pointer-events:none">' + svgLines + '</svg>');
    }

    // 4. Overlays (12 archetypes with easing & motion blur)
    for (var oi = 0; oi < DATA.overlays.length; oi++) {
      var ov = DATA.overlays[oi];
      if (timeMs < ov.timelineStartMs || timeMs >= ov.timelineEndMs) continue;
      var dur = Math.max(300, ov.timelineEndMs - ov.timelineStartMs);
      var elapsed = timeMs - ov.timelineStartMs;
      var progress = clamp01(elapsed / dur);
      var enterDur = ov.kind === "hook_banner" ? 150 : 280;
      var exitDur = 210;
      var rawEnter = clamp01(elapsed / enterDur);
      var enter = easePower4Out(rawEnter);
      var exit = 1 - easePower3In(clamp01((elapsed - (dur - exitDur)) / exitDur));
      var visibility = Math.min(enter, exit);
      var popScale = (elapsed < enterDur ? (0.84 + 0.16 * easeBackOut(rawEnter, 1.45)) : (0.92 + 0.08 * exit)).toFixed(3);
      var opacity = visibility.toFixed(3);
      var accent = ov.accentColor ? accentHex(ov.accentColor) : theme.accent;

      var isHorizSlide = ov.layout === "floating-right" || ov.layout === "floating-left";
      var isVertSlide = ov.layout === "split-top" || ov.kind === "hook_banner";
      var rawBlur = DATA.motionBlur && elapsed < 200 ? (1 - easePower4Out(elapsed / 200)) * 11 : 0;
      var blurX = isHorizSlide ? rawBlur : rawBlur * 0.4;
      var blurY = isVertSlide ? rawBlur : rawBlur * 0.4;
      var useBlur = blurX > 0.6 || blurY > 0.6;
      var blurId = "mblur-" + ov.safeId;
      var filterCss = useBlur ? ";filter:url(#" + blurId + ")" : "";
      if (useBlur) {
        parts.push('<svg width="0" height="0" style="position:absolute"><defs><filter id="' + blurId + '"><feGaussianBlur in="SourceGraphic" stdDeviation="' + blurX.toFixed(1) + ',' + blurY.toFixed(1) + '" /></filter></defs></svg>');
      }
      var slideOffsetX = ov.layout === "floating-right" ? (1 - enter) * 48 : (ov.layout === "floating-left" ? -(1 - enter) * 48 : 0);
      var slideOffsetY = isVertSlide ? -(1 - enter) * 30 : (1 - enter) * 16;

      if (ov.kind === "spotlight_box") {
        var cx = Math.round((ov.targetX != null ? ov.targetX : 0.5) * W);
        var cy = Math.round((ov.targetY != null ? ov.targetY : 0.5) * H);
        var bw = Math.round((ov.targetW != null ? ov.targetW : 0.28) * W);
        var bh = Math.round((ov.targetH != null ? ov.targetH : 0.13) * H);
        var x0 = Math.max(12, Math.min(W - bw - 12, cx - Math.round(bw / 2)));
        var y0 = Math.max(12, Math.min(H - bh - 12, cy - Math.round(bh / 2)));
        var rx = Math.min(22, Math.round(Math.min(bw, bh) * 0.28));
        var drawT = easePower4Out(clamp01(elapsed / 360));
        var arrowT = clamp01((drawT - 0.2) / 0.8);
        var rectPath = "M " + (x0 + rx) + " " + y0 + " H " + (x0 + bw - rx) + " Q " + (x0 + bw) + " " + y0 + " " + (x0 + bw) + " " + (y0 + rx) + " V " + (y0 + bh - rx) + " Q " + (x0 + bw) + " " + (y0 + bh) + " " + (x0 + bw - rx) + " " + (y0 + bh) + " H " + (x0 + rx) + " Q " + x0 + " " + (y0 + bh) + " " + x0 + " " + (y0 + bh - rx) + " V " + (y0 + rx) + " Q " + x0 + " " + y0 + " " + (x0 + rx) + " " + y0 + " Z";
        var flipBelow = y0 < 120;
        var arrowStartY = flipBelow ? Math.min(H - 34, y0 + bh + 58) : Math.max(28, y0 - 58);
        var arrowEndY = flipBelow ? y0 + bh + 6 : y0 - 6;
        var arrowCtrlY = flipBelow ? y0 + bh + 26 : y0 - 24;
        var arrowPath = "M " + (cx + 52) + " " + arrowStartY + " Q " + (cx + 28) + " " + arrowCtrlY + " " + (cx + 6) + " " + arrowEndY;
        var pillLeft = Math.min(W - 260, Math.max(16, cx - 90));
        var pillTop = flipBelow ? Math.min(H - 52, arrowStartY + 8) : Math.max(14, arrowStartY - 38);
        var maskId = "spot-mask-" + ov.safeId;
        var pulseStroke = (4.5 + Math.sin(elapsed / 180) * 1.1).toFixed(2);
        parts.push(
          '<div style="position:absolute;inset:0;opacity:' + opacity + ';pointer-events:none">' +
            '<svg width="' + W + '" height="' + H + '" style="position:absolute;inset:0">' +
              '<defs><mask id="' + maskId + '"><rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#ffffff" /><rect x="' + x0 + '" y="' + y0 + '" width="' + bw + '" height="' + bh + '" rx="' + rx + '" fill="#000000" /></mask></defs>' +
              '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="rgba(4,7,15,0.48)" mask="url(#' + maskId + ')" />' +
              '<path d="' + rectPath + '" pathLength="1000" fill="none" stroke="' + accent + '" stroke-width="' + pulseStroke + '" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1000" stroke-dashoffset="' + ((1 - drawT) * 1000).toFixed(1) + '" style="filter:drop-shadow(0 0 14px ' + accent + ')" />' +
              '<path d="' + arrowPath + '" pathLength="1000" fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-dasharray="1000" stroke-dashoffset="' + ((1 - arrowT) * 1000).toFixed(1) + '" />' +
            '</svg>' +
            (ov.title ? '<div style="position:absolute;left:' + pillLeft + 'px;top:' + pillTop + 'px;padding:6px 14px;border-radius:999px;background:' + accent + ';color:#090d16;font-size:16px;font-weight:900;box-shadow:0 10px 24px rgba(0,0,0,.5);transform:scale(' + popScale + ')">' + (ov.emoji ? esc(ov.emoji) + ' ' : '') + esc(ov.title) + '</div>' : '') +
          '</div>'
        );
      } else if (ov.kind === "highlighter") {
        var cx = Math.round((ov.targetX != null ? ov.targetX : 0.5) * W);
        var cy = Math.round((ov.targetY != null ? ov.targetY : 0.5) * H);
        var bw = Math.round((ov.targetW != null ? ov.targetW : 0.34) * W);
        var bh = Math.round((ov.targetH != null ? ov.targetH : 0.065) * H);
        var wipe = easePower4Out(clamp01(elapsed / 280)).toFixed(3);
        var left = cx - Math.round(bw / 2);
        var top = cy - Math.round(bh / 2);
        parts.push(
          '<div style="position:absolute;inset:0;opacity:' + opacity + ';pointer-events:none">' +
            '<div style="position:absolute;left:' + left + 'px;top:' + top + 'px;width:' + bw + 'px;height:' + bh + 'px;border-radius:8px;background:linear-gradient(90deg,' + accent + '88,' + accent + 'dd);box-shadow:0 0 26px ' + accent + '77;transform:skewX(-8deg) scaleX(' + wipe + ');transform-origin:0% 50%"></div>' +
            (ov.title ? '<div style="position:absolute;left:' + cx + 'px;top:' + Math.max(14, top - 40) + 'px;transform:translateX(-50%) scale(' + popScale + ');padding:5px 14px;border-radius:10px;background:rgba(10,14,24,.92);border:1.5px solid ' + accent + ';color:#fff;font-size:15px;font-weight:800;white-space:nowrap">' + (ov.emoji ? esc(ov.emoji) + ' ' : '') + esc(ov.title) + '</div>' : '') +
          '</div>'
        );
      } else if (ov.kind === "freeze_frame") {
        var flashAlpha = Math.max(0, 1 - elapsed / 180) * 0.78;
        var pad = Math.round(Math.min(W, H) * 0.055);
        var arm = 36;
        var shakeX = elapsed < 150 ? Math.sin(elapsed * 0.35) * (1 - elapsed / 150) * 6 : 0;
        var shakeY = elapsed < 150 ? Math.cos(elapsed * 0.42) * (1 - elapsed / 150) * 4 : 0;
        var hudPath = "M " + pad + " " + (pad + arm) + " V " + pad + " H " + (pad + arm) + " M " + (W - pad - arm) + " " + pad + " H " + (W - pad) + " V " + (pad + arm) + " M " + pad + " " + (H - pad - arm) + " V " + (H - pad) + " H " + (pad + arm) + " M " + (W - pad - arm) + " " + (H - pad) + " H " + (W - pad) + " V " + (H - pad - arm);
        parts.push(
          '<div style="position:absolute;inset:0;opacity:' + opacity + ';pointer-events:none;transform:translate3d(' + shakeX.toFixed(1) + 'px,' + shakeY.toFixed(1) + 'px,0) scale(' + (1 + 0.025 * enter).toFixed(4) + ');background:radial-gradient(circle at 50% 50%,transparent 48%,rgba(4,7,15,0.56) 100%)">' +
            (flashAlpha > 0.01 ? '<div style="position:absolute;inset:0;background:rgba(255,255,255,' + flashAlpha.toFixed(3) + ')"></div>' : '') +
            '<svg width="' + W + '" height="' + H + '" style="position:absolute;inset:0"><path d="' + hudPath + '" fill="none" stroke="' + accent + '" stroke-width="4.5" stroke-linecap="round" style="filter:drop-shadow(0 0 10px ' + accent + ')" /></svg>' +
            '<div style="position:absolute;top:' + (pad + 14) + 'px;left:' + (pad + 18) + 'px;display:inline-flex;align-items:center;gap:8px;padding:6px 14px;border-radius:999px;background:rgba(10,14,24,.92);border:1.5px solid ' + accent + ';color:#fff;font-size:14px;font-weight:900;transform:scale(' + popScale + ')">' +
              '<span style="width:9px;height:9px;border-radius:99px;background:#ef4444;display:inline-block"></span>' +
              esc(ov.badge || "SNAPSHOT FOCUS") + ' · ' + esc(ov.title) +
            '</div>' +
          '</div>'
        );
      } else if (ov.kind === "emoji_burst") {
        var em = ov.emoji || "🔥";
        var burstP = easeExpoOut(clamp01(elapsed / 750));
        var burstFade = (1 - clamp01((elapsed - 450) / 500)).toFixed(3);
        var centerY = isPipWorld ? Math.round(H * 0.32) : Math.round(H * 0.24);
        var ptsConfig = [[-2.4,155,-26,38],[-1.8,195,18,44],[-1.1,175,-15,34],[-0.5,165,28,42],[0.45,150,-22,36],[2.55,148,24,36],[-1.57,225,10,48]];
        var ptHtml = "";
        for (var pi = 0; pi < ptsConfig.length; pi++) {
          var pc = ptsConfig[pi];
          var px = (W * 0.5 + Math.cos(pc[0]) * pc[1] * burstP).toFixed(1);
          var py = (centerY + Math.sin(pc[0]) * pc[1] * burstP + 46 * Math.pow(burstP, 2)).toFixed(1);
          ptHtml += '<div style="position:absolute;left:' + px + 'px;top:' + py + 'px;font-size:' + pc[3] + 'px;opacity:' + burstFade + ';transform:translate(-50%,-50%) rotate(' + (pc[2] * burstP).toFixed(1) + 'deg) scale(' + (0.5 + 0.7 * burstP).toFixed(3) + ')">' + esc(em) + '</div>';
        }
        parts.push(
          '<div style="position:absolute;inset:0;opacity:' + opacity + ';pointer-events:none">' +
            ptHtml +
            (ov.title ? '<div style="position:absolute;top:' + centerY + 'px;left:50%;transform:translate(-50%,-50%) scale(' + popScale + ') rotate(-2deg);padding:10px 22px;border-radius:999px;background:' + accent + ';color:#090d16;font-size:22px;font-weight:900;box-shadow:0 16px 34px rgba(0,0,0,.48);white-space:nowrap">' + esc(em) + ' ' + esc(ov.title) + '</div>' : '') +
          '</div>'
        );
      } else if (ov.kind === "reject_card") {
        var rItems = (ov.items && ov.items.length) ? ov.items : [ov.title, ov.subtitle].filter(Boolean);
        var slashT = easePower4Out(clamp01((elapsed - 260) / 300));
        var cardW = Math.min(Math.round(W * 0.84), 480);
        var cardTop = isPipWorld ? Math.round(H * 0.14) : Math.round(H * 0.16);
        var badgeScale = easeBackOut(clamp01((elapsed - 140) / 240), 1.6).toFixed(3);
        parts.push(
          '<div style="position:absolute;top:' + cardTop + 'px;left:50%;width:' + cardW + 'px;opacity:' + opacity + ';transform:translateX(-50%) scale(' + popScale + ');padding:20px 22px;border-radius:22px;background:rgba(10,12,18,.9);border:2px solid ' + accent + ';box-shadow:0 22px 50px rgba(0,0,0,.6),0 0 30px ' + accent + '33;color:#fff;text-align:center">' +
            '<div style="display:inline-block;padding:4px 14px;border-radius:999px;background:' + accent + ';color:#090d16;font-size:13px;font-weight:900;letter-spacing:.06em;text-transform:uppercase;margin-bottom:12px;transform:scale(' + badgeScale + ')">' + esc(ov.badge || "KHÔNG CẦN") + '</div>' +
            '<div style="position:relative;padding:12px 10px">' +
              '<div style="font-size:26px;font-weight:900;line-height:1.2">' + (ov.emoji ? esc(ov.emoji) + ' ' : '') + esc(rItems[0] || ov.title) + '</div>' +
              (rItems.length > 1 ? '<div style="margin-top:6px;color:#cbd5e1;font-size:15px;font-weight:600">' + esc(rItems.slice(1).join(" · ")) + '</div>' : '') +
              '<svg viewBox="0 0 300 136" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none">' +
                '<path d="M 18 118 L 282 18" pathLength="1000" fill="none" stroke="' + accent + '" stroke-width="10" stroke-linecap="round" stroke-dasharray="1000" stroke-dashoffset="' + ((1 - slashT) * 1000).toFixed(1) + '" style="filter:drop-shadow(0 0 12px ' + accent + ')" />' +
              '</svg>' +
            '</div>' +
          '</div>'
        );
      } else if (ov.kind === "stack_reveal") {
        var sItems = (ov.items && ov.items.length) ? ov.items : [ov.title, ov.subtitle].filter(Boolean);
        sItems = sItems.slice(0, 5);
        var sTop = isPipWorld ? Math.round(H * 0.11) : Math.round(H * 0.14);
        var sW = Math.min(Math.round(W * 0.84), 460);
        var rowsHtml = "";
        for (var si2 = 0; si2 < sItems.length; si2++) {
          var delay = si2 * 240;
          var itemT = easeBackOut(clamp01((elapsed - delay) / 300), 1.45);
          var act = elapsed >= delay;
          rowsHtml += '<div style="padding:11px 14px;border-radius:12px;border:' + (act ? '1.5px solid ' + accent : '1.5px dashed rgba(255,255,255,.22)') + ';background:' + (act ? 'linear-gradient(90deg,' + accent + '2b,rgba(15,23,42,.92))' : 'rgba(255,255,255,.03)') + ';color:' + (act ? '#ffffff' : 'rgba(255,255,255,.28)') + ';font-size:16px;font-weight:800;display:flex;align-items:center;justify-content:space-between;transform:' + (act ? 'translateY(' + ((1 - itemT) * 16).toFixed(1) + 'px) scale(' + (0.95 + 0.05 * itemT).toFixed(3) + ')' : 'scale(1)') + '"><span>' + esc(sItems[si2]) + '</span><span style="color:' + accent + ';font-size:14px">' + (act ? '✓' : '○') + '</span></div>';
        }
        parts.push(
          '<div style="position:absolute;top:' + sTop + 'px;left:50%;width:' + sW + 'px;opacity:' + opacity + ';transform:translateX(-50%) scale(' + popScale + ');padding:18px 18px 16px;border-radius:22px;background:rgba(9,12,20,.88);border:1.5px solid ' + accent + '88;box-shadow:0 22px 48px rgba(0,0,0,.58);color:#fff">' +
            (ov.badge ? '<div style="font-size:12px;font-weight:900;color:' + accent + ';letter-spacing:.06em;text-transform:uppercase;margin-bottom:10px">✦ ' + esc(ov.badge) + '</div>' : '') +
            '<div style="display:flex;flex-direction:column-reverse;gap:9px">' + rowsHtml + '</div>' +
          '</div>'
        );
      } else if (ov.kind === "stat_counter") {
        var stTop = isPipWorld ? Math.round(H * 0.14) : Math.round(H * 0.16);
        var stW = Math.min(Math.round(W * 0.86), 500);
        var fillT = easeExpoOut(clamp01(elapsed / 680));
        if (typeof ov.statRatio === "number") {
          var leftPct = Math.round(ov.statRatio * fillT);
          var rightPct = Math.round((100 - ov.statRatio) * fillT);
          parts.push(
            '<div style="position:absolute;top:' + stTop + 'px;left:50%;width:' + stW + 'px;opacity:' + opacity + ';transform:translateX(-50%) scale(' + popScale + ');padding:18px 20px;border-radius:22px;background:rgba(9,12,20,.9);border:1.5px solid ' + accent + '99;box-shadow:0 22px 48px rgba(0,0,0,.58);color:#fff">' +
              (ov.badge ? '<div style="font-size:12px;font-weight:900;color:' + accent + ';letter-spacing:.06em;text-transform:uppercase;margin-bottom:10px">' + esc(ov.badge) + '</div>' : '') +
              '<div style="display:flex;height:42px;border-radius:12px;overflow:hidden;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06)">' +
                '<div style="width:' + Math.max(8, leftPct) + '%;background:' + accent + ';color:#090d16;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:18px">' + leftPct + '%</div>' +
                '<div style="flex:1;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:15px;color:#e2e8f0">' + rightPct + '%</div>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;margin-top:10px;font-size:15px;font-weight:800"><span style="color:' + accent + '">' + esc(ov.title) + '</span><span style="color:#cbd5e1">' + esc(ov.statSecondaryLabel || ov.subtitle || '') + '</span></div>' +
            '</div>'
          );
        } else {
          var rawStat = ov.statValue || ov.title || "100%";
          var numMatch = rawStat.match(/(\\d+(?:[.,]\\d+)?)/);
          var displayNum = rawStat;
          if (numMatch) {
            var targetNum = Number(numMatch[1].replace(",", "."));
            var prefix = rawStat.slice(0, numMatch.index);
            var suffix = rawStat.slice((numMatch.index || 0) + numMatch[1].length);
            var curNum = Number.isInteger(targetNum) ? Math.round(targetNum * fillT) : (targetNum * fillT).toFixed(1);
            displayNum = prefix + curNum + suffix;
          }
          parts.push(
            '<div style="position:absolute;top:' + stTop + 'px;left:50%;width:' + stW + 'px;opacity:' + opacity + ';transform:translateX(-50%) scale(' + popScale + ');padding:20px 24px;border-radius:22px;background:rgba(9,12,20,.9);border:2px solid ' + accent + ';box-shadow:0 22px 50px rgba(0,0,0,.6);color:#fff;text-align:center">' +
              (ov.badge ? '<div style="font-size:12px;font-weight:900;color:' + accent + ';letter-spacing:.08em;text-transform:uppercase;margin-bottom:4px">' + esc(ov.badge) + '</div>' : '') +
              '<div style="font-size:' + (W >= 1000 ? 54 : 46) + 'px;font-weight:900;line-height:1.05;color:' + accent + '">' + esc(displayNum) + '</div>' +
              (ov.statValue && ov.title ? '<div style="margin-top:6px;font-size:18px;font-weight:800;color:#fff">' + esc(ov.title) + '</div>' : '') +
              (ov.subtitle ? '<div style="margin-top:4px;font-size:14px;color:#cbd5e1">' + esc(ov.subtitle) + '</div>' : '') +
              '<div style="margin-top:12px;height:8px;border-radius:99px;background:rgba(255,255,255,.14);overflow:hidden"><div style="width:' + Math.round(fillT * 100) + '%;height:100%;border-radius:99px;background:' + accent + '"></div></div>' +
            '</div>'
          );
        }
      } else if (ov.kind === "oversized_cursor") {
        var cx = Math.round((ov.targetX != null ? ov.targetX : 0.52) * W);
        var cy = Math.round((ov.targetY != null ? ov.targetY : 0.45) * H);
        var glide = easeExpoOut(clamp01(elapsed / 520));
        var startX = W * 0.84;
        var startY = H * 0.62;
        var curX = startX + (cx - startX) * glide;
        var curY = startY + (cy - startY) * glide;
        var clickElapsed = elapsed - 500;
        var isClicking = clickElapsed >= 0 && clickElapsed <= 220;
        var cursorScale = (isClicking ? 0.82 + Math.abs(clickElapsed - 110) / 550 : 1).toFixed(3);
        var rippleP = clamp01(clickElapsed / 520);
        parts.push(
          '<div style="position:absolute;inset:0;opacity:' + opacity + ';pointer-events:none">' +
            (clickElapsed > 0 && rippleP < 1 ? '<div style="position:absolute;left:' + (cx - 54) + 'px;top:' + (cy - 54) + 'px;width:108px;height:108px;border-radius:50%;border:3.5px solid ' + accent + ';opacity:' + ((1 - rippleP) * 0.92).toFixed(3) + ';transform:scale(' + (0.35 + rippleP * 1.45).toFixed(3) + ')"></div>' : '') +
            (ov.title && clickElapsed > 60 ? '<div style="position:absolute;left:' + Math.min(W - 250, Math.max(20, cx - 85)) + 'px;top:' + Math.max(20, cy - 64) + 'px;padding:7px 16px;border-radius:999px;background:' + accent + ';color:#090d16;font-weight:900;font-size:16px;transform:scale(' + easeBackOut(clamp01((clickElapsed - 60) / 260), 1.5).toFixed(3) + ')">' + (ov.emoji ? esc(ov.emoji) + ' ' : '✦ ') + esc(ov.title) + '</div>' : '') +
            '<svg width="64" height="64" viewBox="0 0 48 48" style="position:absolute;left:' + (curX - 8).toFixed(1) + 'px;top:' + (curY - 6).toFixed(1) + 'px;transform:scale(' + cursorScale + ');filter:drop-shadow(0 12px 22px rgba(0,0,0,.65))"><path d="M8 5 L38 22 L24 25 L31 40 L24 43 L17 28 L8 36 Z" fill="#ffffff" stroke="#090d16" stroke-width="3.2" stroke-linejoin="round" /></svg>' +
          '</div>'
        );
      } else if (ov.kind === "cta_comment") {
        var bounce = (Math.sin(elapsed / 150) * 5).toFixed(1);
        var typedText = ov.subtitle ? ov.subtitle.slice(0, Math.min(ov.subtitle.length, Math.floor((elapsed / 550) * ov.subtitle.length))) : "";
        var ctaTop = isPipWorld ? Math.round(H * 0.28) : Math.round(H * 0.44);
        parts.push(
          '<div style="position:absolute;top:' + ctaTop + 'px;left:50%;opacity:' + opacity + ';transform:translateX(-50%) scale(' + popScale + ');display:flex;flex-direction:column;align-items:center;gap:10px;max-width:88%">' +
            '<div style="padding:7px 20px;border-radius:999px;background:rgba(10,14,24,.92);border:1.5px solid ' + accent + 'aa;color:#fff;font-size:15px;font-weight:900;letter-spacing:.08em;text-transform:uppercase">' + esc(ov.badge || "COMMENT") + '</div>' +
            '<div style="padding:13px 26px;border-radius:18px;background:rgba(9,12,20,.94);border:2px solid ' + accent + ';color:' + accent + ';font-size:' + (W >= 1000 ? 30 : 25) + 'px;font-weight:900;white-space:nowrap">' + (ov.emoji ? esc(ov.emoji) + ' ' : '') + esc(ov.title) + '</div>' +
            (typedText ? '<div style="padding:6px 14px;border-radius:10px;background:rgba(15,23,42,.86);border:1px solid rgba(255,255,255,.16);color:#e2e8f0;font-size:14px;font-weight:700">' + esc(typedText) + '<span style="color:' + accent + '">|</span></div>' : '') +
            '<div style="display:flex;gap:14px;color:' + accent + ';font-size:22px;font-weight:900;transform:translateY(' + bounce + 'px)"><span>↓</span><span>↓</span><span>↓</span></div>' +
          '</div>'
        );
      } else if (ov.kind === "hook_banner") {
        var words = ((ov.emoji ? ov.emoji + " " : "") + ov.title).split(/\\s+/u).filter(Boolean);
        var wordsSpans = words.map(function(w, i) {
          var wt = easeBackOut(clamp01((elapsed - i * 18) / 95), 1.35);
          return '<span style="display:inline-block;margin-right:7px;opacity:' + clamp01((elapsed - i * 18) / 95).toFixed(2) + ';transform:translateY(' + ((1 - wt) * 18).toFixed(1) + 'px)">' + esc(w) + '</span>';
        }).join("");
        if (activeHookStyle === "bar-wipe") {
          var bwWipe = Math.round(easePower4Out(clamp01(elapsed / 300)) * 100);
          parts.push(
            '<div style="position:absolute;top:' + Math.round(H * 0.08) + 'px;left:50%;width:88%;opacity:' + opacity + ';transform:translate3d(-50%,' + slideOffsetY.toFixed(1) + 'px,0) scale(' + popScale + ');padding:16px 22px;border-radius:16px;background:rgba(8,11,18,.92);border-left:6px solid ' + accent + ';box-shadow:0 20px 44px rgba(0,0,0,.52);color:#fff;overflow:hidden' + filterCss + '">' +
              '<div style="position:absolute;top:0;left:0;height:3px;width:' + bwWipe + '%;background:' + accent + '"></div>' +
              (ov.badge ? '<div style="font-size:12px;font-weight:900;color:' + accent + ';letter-spacing:.08em;text-transform:uppercase;margin-bottom:4px">' + esc(ov.badge) + '</div>' : '') +
              '<div style="font-size:' + (W >= 1000 ? 33 : 26) + 'px;font-weight:900;line-height:1.2">' + wordsSpans + '</div>' +
              (ov.subtitle ? '<div style="margin-top:5px;color:#cbd5e1;font-size:15px">' + esc(ov.subtitle) + '</div>' : '') +
            '</div>'
          );
        } else if (activeHookStyle === "cinema-mask") {
          parts.push(
            '<div style="position:absolute;top:' + Math.round(H * 0.09) + 'px;left:50%;max-width:88%;opacity:' + opacity + ';transform:translate3d(-50%,' + slideOffsetY.toFixed(1) + 'px,0);text-align:center;color:#fff' + filterCss + '">' +
              (ov.badge ? '<div style="font-size:12px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;color:' + accent + ';margin-bottom:6px">' + esc(ov.badge) + '</div>' : '') +
              '<div style="font-size:' + (W >= 1000 ? 36 : 28) + 'px;font-weight:900;line-height:1.2;text-shadow:0 4px 20px rgba(0,0,0,.85)">' + wordsSpans + '</div>' +
              (ov.subtitle ? '<div style="margin-top:6px;color:#e2e8f0;font-size:15px;font-weight:600">' + esc(ov.subtitle) + '</div>' : '') +
            '</div>'
          );
        } else {
          var isGP = activeHookStyle === "glass-pill";
          parts.push(
            '<div style="position:absolute;top:' + Math.round(H * 0.075) + 'px;left:50%;max-width:88%;opacity:' + opacity + ';transform:translate3d(-50%,' + slideOffsetY.toFixed(1) + 'px,0) scale(' + popScale + ');padding:' + (isGP ? '12px 22px' : '14px 24px') + ';border-radius:' + (isGP ? 999 : 20) + 'px;background:' + (isGP ? 'rgba(12,18,32,.8)' : 'rgba(12,15,24,.9)') + ';border:2px solid ' + accent + ';box-shadow:0 18px 42px rgba(0,0,0,.5);color:#fff;text-align:center' + filterCss + '">' +
              (ov.badge ? '<div style="display:inline-block;padding:3px 10px;margin-bottom:6px;border-radius:999px;background:' + accent + ';color:#090d16;font-size:12.5px;font-weight:900;letter-spacing:.05em;text-transform:uppercase">' + esc(ov.badge) + '</div>' : '') +
              '<div style="font-size:' + (W >= 1000 ? 34 : 27) + 'px;font-weight:900;line-height:1.2">' + wordsSpans + '</div>' +
              (ov.subtitle ? '<div style="margin-top:5px;color:#e2e8f0;font-size:15px">' + esc(ov.subtitle) + '</div>' : '') +
            '</div>'
          );
        }
      } else if (ov.kind === "product_card") {
        var imgSrc = ov.imageId && DATA.images[ov.imageId] ? DATA.images[ov.imageId] : "";
        var isStage3d = ov.layout === "stage-3d";
        var rotY = (-11 + easePower4Out(progress) * 14).toFixed(2);
        var rotX = (6 - easePower4Out(progress) * 7).toFixed(2);
        var tPrefix = (ov.layout === "split-top" || ov.layout === "center-pop")
          ? "translate3d(-50%," + slideOffsetY.toFixed(1) + "px,0) "
          : "translate3d(" + slideOffsetX.toFixed(1) + "px," + slideOffsetY.toFixed(1) + "px,0) ";
        var transformVal = isStage3d
          ? tPrefix + "perspective(1050px) rotateY(" + rotY + "deg) rotateX(" + rotX + "deg) scale(" + popScale + ")"
          : tPrefix + "scale(" + popScale + ")";
        var sheenHtml = isStage3d
          ? '<div class="stage-3d-sheen" style="left:' + Math.round(-35 + progress * 150) + '%"></div>'
          : '';
        var thumbReveal = easeBackOut(clamp01((elapsed - 50) / 220), 1.35);
        var titleReveal = easePower4Out(clamp01((elapsed - 100) / 220));
        var subReveal = easePower4Out(clamp01((elapsed - 160) / 220));
        parts.push(
          '<div id="hf-card-' + esc(ov.safeId) + '" class="product-card ' + esc(ov.layout) + '" style="opacity:' + opacity + ';transform:' + transformVal + ';--hf-progress:' + progress.toFixed(3) + ';--hf-enter:' + enter.toFixed(3) + ';--hf-accent:' + accent + filterCss + '">' +
            sheenHtml +
            (imgSrc ? '<img class="product-thumb" src="' + imgSrc + '" alt="" style="transform:scale(' + (0.84 + 0.16 * thumbReveal).toFixed(3) + ');opacity:' + clamp01((elapsed - 40) / 140).toFixed(2) + '" />' : '') +
            '<div class="product-meta">' +
              '<div class="product-badge-row" style="opacity:' + clamp01((elapsed - 60) / 160).toFixed(2) + '">' +
                (ov.badge ? '<span class="product-badge">' + esc(ov.badge) + '</span>' : '') +
                (ov.priceTag ? '<span class="product-price">' + esc(ov.priceTag) + '</span>' : '') +
              '</div>' +
              '<div class="product-title" style="opacity:' + titleReveal.toFixed(2) + ';transform:translateY(' + ((1 - titleReveal) * 10).toFixed(1) + 'px)">' + (ov.emoji ? esc(ov.emoji) + ' ' : '') + esc(ov.title) + '</div>' +
              (ov.subtitle ? '<div class="product-sub" style="opacity:' + subReveal.toFixed(2) + ';transform:translateY(' + ((1 - subReveal) * 8).toFixed(1) + 'px)">' + esc(ov.subtitle) + '</div>' : '') +
              (ov.hyperframesHtml || '') +
            '</div>' +
          '</div>'
        );
      } else {
        var callout = computeAutoEditCalloutMotion(elapsed, dur);
        parts.push(
          '<div data-auto-edit-callout style="position:absolute;top:' + Math.round(H * 0.14) + 'px;left:50%;opacity:' + callout.opacity.toFixed(3) + ';transform:translate3d(-50%,' + callout.offsetY.toFixed(2) + 'px,0) scale(' + callout.scale.toFixed(3) + ');max-width:84%;box-sizing:border-box;padding:10px 20px 13px;border-radius:16px;background:rgba(10,14,24,.92);border:1px solid rgba(255,255,255,.18);color:#fff;font-size:21px;font-weight:800;text-align:center;overflow-wrap:anywhere;box-shadow:0 14px 32px rgba(0,0,0,.44)">' +
            (ov.emoji ? esc(ov.emoji) + ' ' : '') + esc(ov.title) +
            '<span aria-hidden="true" style="position:absolute;bottom:0;height:2px;left:12px;right:12px;border-radius:99px;background:' + accent + ';transform:scaleX(' + callout.lineScale.toFixed(3) + ');transform-origin:left"></span>' +
          '</div>'
        );
      }
    }

    // 5. Captions (8 high-retention styles)
    var activePage = DATA.pages.find(function(p) { return timeMs >= p.startMs && timeMs <= p.endMs; });
    if (activePage && activePage.tokens.length) {
      var bottomPx = isPipWorld ? pip.captionBottomPx : DATA.safeBottomPx;
      var baseFs = W >= 1000 ? 36 : 31;
      var wordsHtml = activePage.tokens.map(function(t) {
        var isCurrent = timeMs >= t.fromMs && timeMs <= t.toMs + 65;
        var isPast = timeMs > t.toMs + 65;
        var wElapsed = Math.max(0, timeMs - t.fromMs);
        var popCurve = isCurrent ? easeBackOut(clamp01(wElapsed / 130), 1.6) : 0;
        var wAccent = t.color || theme.accent;
        var suffixEmoji = isCurrent && t.emoji ? " " + esc(t.emoji) : "";
        var txt = esc(t.text.trim());

        if (activeCaptionStyle === "hormozi-box") {
          return '<span style="display:inline-block;font-size:' + baseFs + 'px;font-weight:900;line-height:1.15;text-transform:uppercase;padding:' + (isCurrent ? '3px 10px' : '3px 4px') + ';border-radius:10px;background:' + (isCurrent ? wAccent : 'transparent') + ';color:' + (isCurrent ? theme.textOnAccent : '#ffffff') + ';transform:' + (isCurrent ? 'scale(' + (0.95 + 0.16 * popCurve).toFixed(3) + ')' : 'scale(1)') + ';text-shadow:' + (isCurrent ? 'none' : '0 3px 0 #090d16,0 -2px 0 #090d16,3px 0 0 #090d16,-3px 0 0 #090d16,0 8px 20px rgba(0,0,0,.65)') + '">' + txt + suffixEmoji + '</span>';
        }
        if (activeCaptionStyle === "emphasis-pill") {
          var isHl = Boolean(t.color) && timeMs >= t.fromMs;
          return '<span style="display:inline-block;max-width:100%;overflow-wrap:anywhere;font-size:' + (W >= 1000 ? 34 : 28) + 'px;font-weight:800;line-height:1.18;color:' + (isHl ? wAccent : '#ffffff') + ';transform:scale(' + (isHl && isCurrent ? (1 + 0.05 * popCurve).toFixed(3) : '1') + ')">' + txt + '</span>';
        }
        if (activeCaptionStyle === "karaoke-glow") {
          return '<span style="display:inline-block;font-size:' + (baseFs - 2) + 'px;font-weight:800;line-height:1.22;opacity:' + (isCurrent || isPast ? '1' : '0.5') + ';color:' + (isCurrent ? wAccent : '#f8fafc') + ';transform:' + (isCurrent ? 'translateY(' + (-2.5 * popCurve).toFixed(1) + 'px) scale(' + (1 + 0.06 * popCurve).toFixed(3) + ')' : 'scale(1)') + ';text-shadow:' + (isCurrent ? '0 0 18px ' + wAccent + ',0 3px 10px rgba(0,0,0,.75)' : '0 2px 10px rgba(0,0,0,.72)') + '">' + txt + suffixEmoji + '</span>';
        }
        if (activeCaptionStyle === "impact-slam") {
          var isKw = Boolean(t.color);
          var slamS = isKw ? 1.22 + (isCurrent ? 0.1 * popCurve : 0) : (isCurrent ? 1 + 0.12 * popCurve : 1);
          var badgeEmoji = isKw && t.emoji ? '<span style="position:absolute;top:-26px;left:50%;transform:translateX(-50%);font-size:22px">' + esc(t.emoji) + '</span>' : '';
          return '<span style="position:relative;display:inline-block;font-size:' + baseFs + 'px;font-weight:900;line-height:1.18;text-transform:' + (isKw ? 'uppercase' : 'none') + ';color:' + (isKw || isCurrent ? wAccent : '#ffffff') + ';transform:scale(' + slamS.toFixed(3) + ')' + (isKw ? ' rotate(-2deg)' : '') + ';margin:' + (isKw ? '0 6px' : '0') + ';text-shadow:0 4px 0 #090d16,0 -3px 0 #090d16,4px 0 0 #090d16,-4px 0 0 #090d16,0 10px 24px rgba(0,0,0,.72)">' + badgeEmoji + txt + '</span>';
        }
        if (activeCaptionStyle === "cinema-editorial") {
          return '<span style="display:inline-block;font-size:' + (W >= 1000 ? 30 : 26) + 'px;font-weight:700;letter-spacing:.02em;line-height:1.28;color:' + (isCurrent ? theme.accentSoft : '#f8fafc') + ';border-bottom:' + (isCurrent && t.color ? '2px solid ' + wAccent : '2px solid transparent') + ';text-shadow:0 2px 14px rgba(0,0,0,.85)">' + txt + '</span>';
        }
        var pScale = activeCaptionStyle === "karaoke-pop" && isCurrent ? (1 + 0.14 * popCurve).toFixed(3) : "1";
        var pLift = activeCaptionStyle === "karaoke-pop" && isCurrent ? (-2 * popCurve).toFixed(1) : "0";
        var isMin = activeCaptionStyle === "minimal-line";
        return '<span style="display:inline-block;font-size:' + (isMin ? baseFs - 4 : baseFs) + 'px;font-weight:' + (isMin ? 700 : 900) + ';line-height:1.2;color:' + (isCurrent ? wAccent : '#ffffff') + ';transform:translateY(' + pLift + 'px) scale(' + pScale + ');text-shadow:' + (isMin ? '0 2px 10px rgba(0,0,0,.85)' : '0 3px 0 #090d16,0 -2px 0 #090d16,3px 0 0 #090d16,-3px 0 0 #090d16,0 8px 20px rgba(0,0,0,.65)') + '">' + txt + suffixEmoji + '</span>';
      }).join(" ");

      var innerStyle = "";
      var innerCls = "caption-inner";
      if (activeCaptionStyle === "clean-pill") innerCls += " cap-pill-box";
      if (activeCaptionStyle === "emphasis-pill") {
        innerStyle = ' style="gap:4px 9px;padding:8px 16px;border-radius:12px;background:rgba(10,12,18,.88)"';
      }
      parts.push(
        '<div class="caption-zone" style="right:' + DATA.safeZoneRight + ';bottom:' + bottomPx + 'px"><div class="' + innerCls + '"' + innerStyle + '>' + wordsHtml + '</div></div>'
      );
    }

    // 5.5 Chapter Bumper on template/chapter switches
    if (activeSeg && activeSeg.chapterTitle) {
      var chLocalMs = Math.max(0, timeMs - activeSeg.timelineStartMs);
      if (chLocalMs < 1600) {
        var chEnter = easePower4Out(clamp01(chLocalMs / 240));
        var chExit = 1 - easePower3In(clamp01((chLocalMs - 1320) / 260));
        var chOp = Math.min(chEnter, chExit).toFixed(3);
        var chTx = ((1 - chEnter) * -28).toFixed(1);
        parts.push(
          '<div style="position:absolute;top:26px;left:22px;padding:6px 14px;border-radius:999px;background:rgba(9,12,20,.88);border:1.5px solid ' + theme.accent + ';color:' + theme.accentSoft + ';font-size:13px;font-weight:800;letter-spacing:.03em;opacity:' + chOp + ';transform:translate3d(' + chTx + 'px,0,0);pointer-events:none;z-index:24">' + esc(activeSeg.chapterTitle) + '</div>'
        );
      }
    }

    // 6. Retention Chapter Progress Bar
    if (DATA.showProgressBar && DATA.totalDurationMs > 0 && DATA.segments.length > 0) {
      var segBars = DATA.segments.map(function(s) {
        var sTheme = (DATA.themes && DATA.themes[s.visualTheme]) || theme;
        var fw = Math.max(1, s.durationMs);
        var sp = (clamp01((timeMs - s.timelineStartMs) / Math.max(1, s.durationMs)) * 100).toFixed(1);
        return '<div style="flex:' + fw + ';height:100%;border-radius:99px;background:rgba(255,255,255,.22);overflow:hidden"><div style="width:' + sp + '%;height:100%;background:' + sTheme.accent + '"></div></div>';
      }).join("");
      parts.push('<div style="position:absolute;top:10px;left:22px;right:22px;height:4px;display:flex;gap:4px;pointer-events:none;z-index:25">' + segBars + '</div>');
    }

    stage.innerHTML = parts.join("");
  };
</script>
</body>
</html>`;
}

async function compositeWithHyperframesChromium(
  browserPath: string,
  baseVideoPath: string,
  outVideoPath: string,
  job: AutoEditJob,
  timeline: ComputedAutoEditTimeline,
  mediaDir: string,
) {
  const [fontBoldBuf, fontEmojiBuf] = await Promise.all([
    readFile(overlayTextFontFile),
    readFile(overlayEmojiFontFile),
  ]);

  const imageDataUrls: Record<string, string> = {};
  for (const img of job.images) {
    try {
      const raw = await readFile(path.join(mediaDir, "images", `${img.id}.png`));
      imageDataUrls[img.id] = `data:image/png;base64,${raw.toString("base64")}`;
    } catch {
      // Ignore missing image
    }
  }

  const html = buildHyperframesStageHtml(
    job,
    timeline,
    imageDataUrls,
    fontBoldBuf.toString("base64"),
    fontEmojiBuf.toString("base64"),
  );

  // Full 30fps overlay stream with Smart Frame Caching skips duplicate PNG screenshots when static
  const overlayFps = timeline.fps || 30;
  const totalFrames = Math.max(1, Math.ceil((timeline.totalDurationMs / 1000) * overlayFps));

  const browser = await chromium.launch({
    executablePath: browserPath,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars"],
  });

  try {
    const page = await browser.newPage({
      viewport: { width: timeline.width, height: timeline.height },
      deviceScaleFactor: 1,
    });
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);

    await new Promise<void>((resolve, reject) => {
      const ffmpegProc = spawn(
        autoEditFfmpeg(),
        [
          "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
          "-i", baseVideoPath,
          "-f", "image2pipe", "-framerate", String(overlayFps), "-c:v", "png", "-i", "pipe:0",
          "-filter_complex", "[0:v][1:v]overlay=0:0:shortest=1,format=yuv420p[v]",
          "-map", "[v]", "-map", "0:a:0",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
          "-c:a", "copy",
          "-movflags", "+faststart",
          outVideoPath,
        ],
        { stdio: ["pipe", "ignore", "pipe"] },
      );

      let stderr = "";
      ffmpegProc.stderr?.setEncoding("utf8");
      ffmpegProc.stderr?.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-4_000);
      });
      ffmpegProc.on("error", reject);
      ffmpegProc.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg HyperFrames mux failed (${code}): ${stderr.trim()}`));
      });

      (async () => {
        try {
          let prevSig = "";
          let prevPng: Buffer | undefined;
          for (let frame = 0; frame < totalFrames; frame++) {
            const timeMs = Math.round((frame * 1000) / overlayFps);
            const sig = await page.evaluate((ms) => {
              return (window as unknown as { __autoEditFrameSig: (t: number) => string }).__autoEditFrameSig(ms);
            }, timeMs);
            let png: Buffer;
            if (prevPng && sig === prevSig) {
              png = prevPng;
            } else {
              await page.evaluate((ms) => {
                (window as unknown as { __seekAutoEditFrame: (t: number) => void }).__seekAutoEditFrame(ms);
              }, timeMs);
              png = await page.screenshot({ type: "png", omitBackground: true });
              prevSig = sig;
              prevPng = png;
            }
            const canContinue = ffmpegProc.stdin.write(png);
            if (!canContinue) {
              await new Promise<void>((drainResolve) => ffmpegProc.stdin.once("drain", drainResolve));
            }
          }
          ffmpegProc.stdin.end();
        } catch (err) {
          ffmpegProc.kill("SIGTERM");
          reject(err);
        }
      })();
    });
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/**
 * Fallback Sharp/Pango static overlay compositor when headless Chrome is unavailable.
 */
async function compositeWithSharpFallback(
  baseVideoPath: string,
  outVideoPath: string,
  job: AutoEditJob,
  timeline: ComputedAutoEditTimeline,
  mediaDir: string,
  workDir: string,
) {
  await ensureOverlayFonts();
  const overlayPngs: Array<{ file: string; startSec: string; endSec: string }> = [];

  for (let i = 0; i < timeline.overlays.length && i < 24; i++) {
    const ov: ComputedTimelineOverlay = timeline.overlays[i];
    const cardPath = path.join(workDir, `sharp_ov_${i}.png`);
    const labelText = `${ov.emoji ? `${ov.emoji} ` : ""}${ov.title}`.slice(0, 80) || " ";

    let thumb: Buffer | undefined;
    if (ov.kind === "product_card" && ov.imageId) {
      try {
        thumb = await sharp(path.join(mediaDir, "images", `${ov.imageId}.png`))
          .resize(84, 84, { fit: "cover" })
          .png()
          .toBuffer();
      } catch {
        thumb = undefined;
      }
    }

    const hasThumb = Boolean(thumb);
    const textLeft = hasThumb ? 114 : 24;
    const textTop = hasThumb ? 28 : 16;
    const constrainedTextW = Math.max(120, timeline.width - (ov.imageId ? 180 : 88));

    let textImg = await sharp({
      text: {
        text: escapePangoText(labelText),
        font: "Noto Sans Bold 28",
        fontfile: overlayTextFontFile,
        width: constrainedTextW,
        wrap: "word-char",
        rgba: true,
      },
    }).png().toBuffer();

    let meta = await sharp(textImg).metadata();
    const maxAllowedTextW = Math.max(60, timeline.width - 20 - textLeft - 24);
    const maxAllowedTextH = Math.max(40, timeline.height - 60 - textTop - 16);
    if ((meta.width || 0) > maxAllowedTextW || (meta.height || 0) > maxAllowedTextH) {
      textImg = await sharp(textImg)
        .resize(maxAllowedTextW, maxAllowedTextH, { fit: "inside", withoutEnlargement: true })
        .png()
        .toBuffer();
      meta = await sharp(textImg).metadata();
    }

    const cardW = Math.min(
      timeline.width,
      Math.max(Math.min(340, timeline.width - 20), textLeft + (meta.width || 0) + 24),
    );
    const cardH = Math.min(
      timeline.height,
      Math.max(hasThumb ? 116 : 76, textTop + (meta.height || 44) + 16),
    );

    const composites: OverlayOptions[] = hasThumb && thumb
      ? [
        { input: thumb, left: 16, top: 16 },
        { input: textImg, left: textLeft, top: textTop },
      ]
      : [{ input: textImg, left: textLeft, top: textTop }];

    const cardBuf = await sharp({
      create: {
        width: cardW,
        height: cardH,
        channels: 4,
        background: { r: 15, g: 23, b: 42, alpha: 0.88 },
      },
    })
      .composite(composites)
      .png()
      .toBuffer();

    const stageLeft = Math.max(0, Math.min(timeline.width - cardW, Math.round((timeline.width - cardW) / 2)));
    const stageTop = Math.max(0, Math.min(timeline.height - cardH, Math.round(timeline.height * 0.1)));

    await sharp({
      create: {
        width: timeline.width,
        height: timeline.height,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([{ input: cardBuf, left: stageLeft, top: stageTop }])
      .png()
      .toFile(cardPath);

    overlayPngs.push({
      file: cardPath,
      startSec: (ov.timelineStartMs / 1000).toFixed(2),
      endSec: (ov.timelineEndMs / 1000).toFixed(2),
    });
  }

  if (!overlayPngs.length) {
    await exec(autoEditFfmpeg(), [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-i", baseVideoPath, "-c", "copy", "-movflags", "+faststart", outVideoPath,
    ]);
    return;
  }

  const inputs = ["-i", baseVideoPath, ...overlayPngs.flatMap((o) => ["-i", o.file])];
  let currentLabel = "0:v";
  const filters: string[] = [];
  overlayPngs.forEach((o, idx) => {
    const nextLabel = idx === overlayPngs.length - 1 ? "vout" : `v${idx + 1}`;
    filters.push(`[${currentLabel}][${idx + 1}:v]overlay=0:0:enable='between(t,${o.startSec},${o.endSec})'[${nextLabel}]`);
    currentLabel = nextLabel;
  });

  await exec(
    autoEditFfmpeg(),
    [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      ...inputs,
      "-filter_complex", filters.join(";"),
      "-map", "[vout]", "-map", "0:a:0",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
      "-c:a", "copy", "-movflags", "+faststart",
      outVideoPath,
    ],
    { timeout: 240_000 },
  );
}

async function mixSfxIntoMasterVideo(
  voiceMasterPath: string,
  timeline: ComputedAutoEditTimeline,
  workDir: string,
): Promise<string> {
  if (!timeline.sfxEvents.length) return voiceMasterPath;

  const sfxRoots = [
    path.join(process.cwd(), "assets", "sfx"),
    path.resolve(process.cwd(), "..", "..", "assets", "sfx"),
  ];
  const validEvents = [];
  for (const ev of timeline.sfxEvents.slice(0, 40)) {
    const safeName = path.basename(ev.filename);
    for (const root of sfxRoots) {
      const file = path.join(root, safeName);
      try {
        const st = await stat(file);
        if (st.isFile()) {
          validEvents.push({ ...ev, file });
          break;
        }
      } catch {
        // Try next sfx root
      }
    }
  }
  if (!validEvents.length) return voiceMasterPath;

  const inputs = ["-i", voiceMasterPath, ...validEvents.flatMap((ev) => ["-i", ev.file])];
  const filterChains: string[] = [];
  const mixLabels: string[] = ["[0:a]"];

  validEvents.forEach((ev, idx) => {
    const inputIdx = idx + 1;
    const maxSec = Math.max(0.12, Math.min(2.4, ev.durationMs / 1000));
    const fadeStart = Math.max(0, maxSec - 0.12).toFixed(3);
    const gainDb = Number(Math.min(14, Math.max(-32, ev.volumeDb - ev.peakDb)).toFixed(2));
    const delayMs = Math.max(0, Math.round(ev.timelineStartMs));
    const delayFilter = delayMs > 0 ? `,adelay=${delayMs}|${delayMs}` : "";
    const label = `sfx${idx}`;
    filterChains.push(
      `[${inputIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${maxSec.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=out:st=${fadeStart}:d=0.12,volume=${gainDb}dB${delayFilter}[${label}]`,
    );
    mixLabels.push(`[${label}]`);
  });

  // normalize=0 preserves exact 0..-3dB voice level while alimiter=0.944 (-0.5dB) prevents clipping on SFX hits
  filterChains.push(
    `${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.944:attack=3:release=40:level=disabled[aout]`,
  );

  const mixedOut = path.join(workDir, "base_with_sfx.mp4");
  await exec(
    autoEditFfmpeg(),
    [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      ...inputs,
      "-filter_complex", filterChains.join(";"),
      "-map", "0:v:0",
      "-map", "[aout]",
      "-c:v", "copy",
      "-c:a", "aac", "-b:a", "192k",
      mixedOut,
    ],
    { timeout: 180_000, maxBuffer: 8_000_000 },
  );

  return mixedOut;
}

export async function renderAutoEditMp4(owner: string, jobId: string): Promise<AutoEditJob> {
  return renderAutoEditMp4ByFolder(autoEditOwnerFolder(owner), jobId, await getAutoEditJob(owner, jobId));
}

export async function renderAutoEditMp4ByFolder(
  folder: string,
  jobId: string,
  preloadedJob?: AutoEditJob,
): Promise<AutoEditJob> {
  const releaseLock = await claimAutoEditRenderLock(folder, jobId);
  if (!releaseLock) {
    clearAutoEditRenderPending(jobId);
    throw new Error("Đang xuất MP4 cho bản dựng này.");
  }

  let workDir: string | undefined;
  try {
    const job = preloadedJob ?? await readFileFs(path.join(autoEditRoot, folder, `${jobId}.json`), "utf8")
      .then((raw) => JSON.parse(raw) as AutoEditJob)
      .catch(() => undefined);
    if (!job || !job.edl) {
      throw new Error("Không tìm thấy bản dựng Auto Edit để xuất MP4.");
    }

    const timeline = computeAutoEditTimeline(
      job.edl,
      job.analysis?.words || [],
      job.options.aspectRatio,
      job.analysis?.rawDurationMs,
      { autoSfx: job.options.autoSfx, sfxVolumeDb: job.options.sfxVolumeDb },
    );
    if (!timeline.keptSegments.length || timeline.totalDurationMs <= 0) {
      throw new Error("Bản dựng hiện không có đoạn video nào được giữ lại.");
    }

    const mediaDir = path.join(autoEditRoot, folder, "jobs", job.id);
    const rendersDir = path.join(mediaDir, "renders");
    await mkdir(rendersDir, { recursive: true, mode: 0o700 });
    const finalMp4Path = path.join(rendersDir, `auto-edit-${job.id}.mp4`);
    const relativeRenderPath = `renders/auto-edit-${job.id}.mp4`;

    await updateAutoEditJob(folder, job.id, (latest) => ({
      ...latest,
      status: "rendering",
      progress: "Đang cắt ghép A-roll, xử lý âm thanh & render lớp đồ hoạ HyperFrames + Captions...",
      render: {
        ...latest.render,
        status: "rendering",
        updatedAt: new Date().toISOString(),
      },
    }));

    workDir = await mkdtemp(path.join(tmpdir(), "storyai-ae-render-"));
    const { baseVideoPath: voiceMaster, audioStats: voiceOnlyStats } = await buildBaseCutVideo(job, timeline, mediaDir, workDir);
    const baseMaster = await mixSfxIntoMasterVideo(voiceMaster, timeline, workDir);
    const audioStats = baseMaster !== voiceMaster
      ? await measureMediaVoiceLevelsDb(baseMaster)
      : voiceOnlyStats;
    const browserPath = await resolveBrowserExecutable();
    if (browserPath) {
      await compositeWithHyperframesChromium(browserPath, baseMaster, finalMp4Path, job, timeline, mediaDir);
    } else {
      await compositeWithSharpFallback(baseMaster, finalMp4Path, job, timeline, mediaDir, workDir);
    }

    const details = await stat(finalMp4Path);
    const now = new Date().toISOString();
    const renderInfo: AutoEditJob["render"] = {
      status: "ready",
      outputPath: relativeRenderPath,
      durationMs: timeline.totalDurationMs,
      width: timeline.width,
      height: timeline.height,
      fps: timeline.fps,
      sizeBytes: details.size,
      maxVolumeDb: audioStats.maxVolumeDb,
      speechPeakDb: audioStats.speechPeakDb,
      meanVolumeDb: audioStats.meanVolumeDb,
      updatedAt: now,
    };

    const completed = await updateAutoEditJob(folder, job.id, (latest) => ({
      ...latest,
      status: "rendered",
      progress: undefined,
      render: renderInfo,
      updatedAt: now,
    }));
    return completed ?? { ...job, status: "rendered", progress: undefined, render: renderInfo, updatedAt: now };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Xuất video MP4 thất bại.";
    const now = new Date().toISOString();
    await updateAutoEditJob(folder, jobId, (latest) => ({
      ...latest,
      status: "ready",
      progress: undefined,
      render: {
        ...latest.render,
        status: "failed",
        error: message,
        updatedAt: now,
      },
      updatedAt: now,
    }));
    throw error;
  } finally {
    clearAutoEditRenderPending(jobId);
    if (workDir) {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
    await releaseLock();
  }
}
