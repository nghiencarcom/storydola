import { execFile } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";

function ffmpegPath() {
  return process.env.STORYAI_FFMPEG_PATH || process.env.VIBE_FFMPEG_PATH || "ffmpeg";
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = execFile(ffmpegPath(), args, { timeout: 30_000 }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error(String(stderr || error.message || "FFmpeg lỗi khi trích frame cuối.").trim()));
      } else {
        resolve();
      }
    });
    child.on("error", (err) => reject(err));
  });
}

async function isNonEmptyFile(filePath: string) {
  try {
    const info = await stat(filePath);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

/**
 * Extract a clean single PNG frame from near the end of an MP4 video so the next
 * scene can open seamlessly from the exact actual last state of the previous clip.
 */
export async function extractVideoLastFrameToPng(videoAbsolutePath: string, outputPngAbsolutePath: string): Promise<string> {
  await mkdir(path.dirname(outputPngAbsolutePath), { recursive: true });
  const offsets = ["-0.15", "-0.5", "-1.0"];
  let lastError: unknown;
  for (const offset of offsets) {
    try {
      await runFfmpeg([
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-sseof",
        offset,
        "-i",
        videoAbsolutePath,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        outputPngAbsolutePath,
      ]);
      if (await isNonEmptyFile(outputPngAbsolutePath)) {
        return outputPngAbsolutePath;
      }
    } catch (cause) {
      lastError = cause;
    }
  }
  const detail = lastError instanceof Error ? lastError.message : "Không tìm thấy khung hình hợp lệ.";
  throw new Error(`Không trích được frame cuối từ video cảnh trước: ${detail}`);
}
