import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ShortHighlightAudioMode, ShortHighlightFramingMode } from "./project-types";

export type VideoStreamInfo = {
  durationSec: number;
  hasAudio: boolean;
  width: number;
  height: number;
};

export type ShortHighlightClipInput = {
  path: string;
  sceneId: string;
  fallbackDurationSec?: number;
};

export type RenderShortHighlightInput = {
  outputPath: string;
  highlightClips: ShortHighlightClipInput[];
  framingMode: ShortHighlightFramingMode;
  audioMode: ShortHighlightAudioMode;
  ttsAudioPath?: string;
  outroVideoPath?: string;
  maxTotalDurationSec?: number;
};

export type RenderShortHighlightResult = {
  outputPath: string;
  durationSec: number;
  width: number;
  height: number;
};

function ffmpegPath() {
  return process.env.STORYAI_FFMPEG_PATH || process.env.VIBE_FFMPEG_PATH || "ffmpeg";
}

function ffprobePath() {
  return process.env.STORYAI_FFPROBE_PATH || process.env.VIBE_FFPROBE_PATH || "ffprobe";
}

function escapeConcatPath(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function runCommand(command: string, args: string[]) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      if (stdout.length < 1_000_000) stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      if (stderr.length < 1_000_000) stderr += String(chunk);
    });
    child.once("error", (error) => reject(error));
    child.once("close", (code) => {
      if (code === 0) return resolve({ stdout, stderr });
      reject(new Error(`${path.basename(command)} exited with code ${code}: ${stderr.trim().slice(-600)}`));
    });
  });
}

async function assertReadableFile(filePath: string, label: string) {
  let info;
  try {
    info = await stat(filePath);
  } catch {
    throw new Error(`Không tìm thấy file ${label}: ${filePath}`);
  }
  if (!info.isFile() || info.size < 64) {
    throw new Error(`File ${label} không hợp lệ: ${filePath}`);
  }
}

export async function probeVideoStreamInfo(filePath: string): Promise<VideoStreamInfo> {
  const { stdout } = await runCommand(ffprobePath(), [
    "-v", "error",
    "-show_format",
    "-show_streams",
    "-of", "json",
    filePath,
  ]);
  const payload = JSON.parse(stdout || "{}") as {
    format?: { duration?: string | number };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      duration?: string | number;
    }>;
  };
  const streams = Array.isArray(payload.streams) ? payload.streams : [];
  const videoStream = streams.find((stream) => stream.codec_type === "video");
  const hasAudio = streams.some((stream) => stream.codec_type === "audio");
  const rawDuration = Number(payload.format?.duration ?? videoStream?.duration ?? 0);
  return {
    durationSec: Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0,
    hasAudio,
    width: Number(videoStream?.width) || 0,
    height: Number(videoStream?.height) || 0,
  };
}

async function probeAudioDurationSec(filePath: string): Promise<number> {
  const { stdout } = await runCommand(ffprobePath(), [
    "-v", "error",
    "-show_format",
    "-show_streams",
    "-of", "json",
    filePath,
  ]);
  const payload = JSON.parse(stdout || "{}") as {
    format?: { duration?: string | number };
    streams?: Array<{ duration?: string | number }>;
  };
  const rawDuration = Number(payload.format?.duration ?? payload.streams?.[0]?.duration ?? 0);
  return Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
}

function buildVerticalVideoFilter(framingMode: ShortHighlightFramingMode, width: number, height: number): string {
  const alreadyPortrait = height > width && width > 0;
  if (framingMode === "crop-fill" || alreadyPortrait) {
    return "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1,format=yuv420p";
  }
  return "split=2[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:6,eq=brightness=-0.12[bgb];[fg]scale=1080:1920:force_original_aspect_ratio=decrease[fgs];[bgb][fgs]overlay=(W-w)/2:(H-h)/2,fps=30,setsar=1,format=yuv420p";
}

async function normalizeClipToShortSegment(
  inputPath: string,
  outputSegmentPath: string,
  framingMode: ShortHighlightFramingMode,
  info: VideoStreamInfo,
) {
  const vf = buildVerticalVideoFilter(framingMode, info.width, info.height);
  const args = ["-y", "-i", inputPath];
  if (info.hasAudio) {
    args.push(
      "-filter_complex", `[0:v]${vf}[vout]`,
      "-map", "[vout]",
      "-map", "0:a:0",
    );
  } else {
    args.push(
      "-f", "lavfi",
      "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
      "-filter_complex", `[0:v]${vf}[vout]`,
      "-map", "[vout]",
      "-map", "1:a:0",
      "-shortest",
    );
  }
  args.push(
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "20",
    "-pix_fmt", "yuv420p",
    "-r", "30",
    "-video_track_timescale", "30000",
    "-c:a", "aac",
    "-b:a", "192k",
    "-ar", "48000",
    "-ac", "2",
    outputSegmentPath,
  );
  await runCommand(ffmpegPath(), args);
}

/**
 * Stitch pre-generated scene highlight clips into a 1080x1920 vertical Short MP4,
 * optionally applying OmniVoice TTS narration and appending a 5s villain CTA outro.
 */
export async function renderShortHighlightVideo(input: RenderShortHighlightInput): Promise<RenderShortHighlightResult> {
  if (!input.highlightClips.length) {
    throw new Error("Cần chọn ít nhất 1 video cảnh highlight để ghép Short.");
  }
  for (const clip of input.highlightClips) {
    await assertReadableFile(clip.path, `video cảnh ${clip.sceneId}`);
  }
  if (input.audioMode === "tts") {
    if (!input.ttsAudioPath) {
      throw new Error("Chưa có file Voice TTS để ghép Short.");
    }
    await assertReadableFile(input.ttsAudioPath, "Voice TTS");
  }
  if (input.outroVideoPath) {
    await assertReadableFile(input.outroVideoPath, "Video Outro 5s");
  }

  const maxTotalDurationSec = Math.max(15, Math.min(60, input.maxTotalDurationSec ?? 45));
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "storyai-short-"));
  try {
    const normalizedPaths: string[] = [];
    for (let i = 0; i < input.highlightClips.length; i += 1) {
      const clip = input.highlightClips[i];
      const info = await probeVideoStreamInfo(clip.path);
      const segPath = path.join(tempDir, `hl-${String(i).padStart(2, "0")}.mp4`);
      await normalizeClipToShortSegment(clip.path, segPath, input.framingMode, info);
      normalizedPaths.push(segPath);
    }

    const highlightPath = path.join(tempDir, "highlight.mp4");
    const concatListPath = path.join(tempDir, "highlight-concat.txt");
    await writeFile(concatListPath, `${normalizedPaths.map((item) => `file ${escapeConcatPath(item)}`).join("\n")}\n`, "utf8");
    await runCommand(ffmpegPath(), [
      "-y",
      "-f", "concat",
      "-safe", "0",
      "-i", concatListPath,
      "-c", "copy",
      highlightPath,
    ]);

    let outroPath: string | undefined;
    let outroDurationSec = 0;
    if (input.outroVideoPath) {
      const outroInfo = await probeVideoStreamInfo(input.outroVideoPath);
      outroPath = path.join(tempDir, "outro.mp4");
      await normalizeClipToShortSegment(input.outroVideoPath, outroPath, input.framingMode, outroInfo);
      outroDurationSec = outroInfo.durationSec > 0 ? outroInfo.durationSec : 5;
    }

    const maxBodySec = outroPath ? Math.max(10, maxTotalDurationSec - outroDurationSec) : maxTotalDurationSec;
    const hlInfo = await probeVideoStreamInfo(highlightPath);
    const hlDurationSec = hlInfo.durationSec > 0 ? hlInfo.durationSec : 1;

    let bodyPath = highlightPath;
    if (input.audioMode === "original") {
      if (hlDurationSec > maxBodySec + 0.25) {
        bodyPath = path.join(tempDir, "body.mp4");
        await runCommand(ffmpegPath(), [
          "-y",
          "-i", highlightPath,
          "-t", maxBodySec.toFixed(3),
          "-c:v", "libx264",
          "-preset", "veryfast",
          "-crf", "20",
          "-pix_fmt", "yuv420p",
          "-r", "30",
          "-video_track_timescale", "30000",
          "-c:a", "aac",
          "-b:a", "192k",
          "-ar", "48000",
          "-ac", "2",
          bodyPath,
        ]);
      }
    } else if (input.ttsAudioPath) {
      const ttsDurationSec = await probeAudioDurationSec(input.ttsAudioPath);
      const targetBodySec = Math.min(Math.max(1, ttsDurationSec || hlDurationSec), maxBodySec);
      bodyPath = path.join(tempDir, "body.mp4");
      const padSec = targetBodySec - hlDurationSec;
      const args = ["-y", "-i", highlightPath, "-i", input.ttsAudioPath];
      if (padSec > 0.1) {
        args.push(
          "-filter_complex", `[0:v]tpad=stop_mode=clone:stop_duration=${(padSec + 0.25).toFixed(3)}[vout]`,
          "-map", "[vout]",
        );
      } else {
        args.push("-map", "0:v:0");
      }
      args.push(
        "-map", "1:a:0",
        "-t", targetBodySec.toFixed(3),
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-r", "30",
        "-video_track_timescale", "30000",
        "-c:a", "aac",
        "-b:a", "192k",
        "-ar", "48000",
        "-ac", "2",
        bodyPath,
      );
      await runCommand(ffmpegPath(), args);
    }

    await mkdir(path.dirname(input.outputPath), { recursive: true });
    const tempOutputPath = path.join(tempDir, "final-short.mp4");
    if (outroPath) {
      const finalConcatList = path.join(tempDir, "final-concat.txt");
      await writeFile(finalConcatList, `file ${escapeConcatPath(bodyPath)}\nfile ${escapeConcatPath(outroPath)}\n`, "utf8");
      await runCommand(ffmpegPath(), [
        "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", finalConcatList,
        "-c", "copy",
        "-movflags", "+faststart",
        tempOutputPath,
      ]);
    } else {
      await runCommand(ffmpegPath(), [
        "-y",
        "-i", bodyPath,
        "-c", "copy",
        "-movflags", "+faststart",
        tempOutputPath,
      ]);
    }

    const finalInfo = await probeVideoStreamInfo(tempOutputPath);
    try {
      await rename(tempOutputPath, input.outputPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "EXDEV") {
        await copyFile(tempOutputPath, input.outputPath);
        await unlink(tempOutputPath).catch(() => {});
      } else {
        throw error;
      }
    }
    return {
      outputPath: input.outputPath,
      durationSec: Math.round((finalInfo.durationSec || 0) * 10) / 10,
      width: finalInfo.width || 1080,
      height: finalInfo.height || 1920,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
