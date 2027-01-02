import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../lib/auth-server";
import { autoEditFfmpeg, transcribeWavWithWhisper } from "../../../lib/auto-edit-media";

export const runtime = "nodejs";

const execFileAsync = promisify(execFile);

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ ok: false, message: "Vui lòng đăng nhập lại." }, 401);

  let tmpDir = "";
  try {
    const formData = await request.formData();
    const audio = formData.get("audio");
    const rawLang = String(formData.get("lang") || "vi").trim().toLowerCase();
    const lang = rawLang.startsWith("en") ? "en" : "vi";

    if (!(audio instanceof Blob) || audio.size === 0) {
      return respond({ ok: false, message: lang === "en" ? "No audio data received." : "Chưa nhận được dữ liệu ghi âm." }, 400);
    }
    if (audio.size > 15 * 1024 * 1024) {
      return respond({ ok: false, message: lang === "en" ? "Audio recording is too large." : "File ghi âm quá lớn (tối đa 15MB)." }, 400);
    }

    tmpDir = await mkdtemp(path.join(os.tmpdir(), "storyai-voice-"));
    const mime = (audio.type || "").toLowerCase();
    const ext = mime.includes("mp4") || mime.includes("m4a")
      ? ".m4a"
      : mime.includes("ogg")
        ? ".ogg"
        : mime.includes("wav")
          ? ".wav"
          : ".webm";
    const inputPath = path.join(tmpDir, `input${ext}`);
    const wavPath = path.join(tmpDir, "voice-cmd.wav");
    const buffer = Buffer.from(await audio.arrayBuffer());
    await writeFile(inputPath, buffer);

    const ffmpegBin = autoEditFfmpeg() || "ffmpeg";
    await execFileAsync(
      ffmpegBin,
      ["-y", "-i", inputPath, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wavPath],
      { timeout: 30_000 },
    );

    const result = await transcribeWavWithWhisper(wavPath, "voice-cmd", lang, tmpDir, 30_000);
    const text = result.words.map((w) => w.text).join(" ").replace(/\s+/g, " ").trim();
    if (!text) {
      return respond({
        ok: false,
        code: "WHISPER_EMPTY",
        message: lang === "en" ? "Could not recognize speech. Please try again." : "Không nhận diện được giọng nói. Vui lòng thử lại.",
      }, 422);
    }

    return respond({ ok: true, text, backend: result.backend || "whisper" });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isMissingWhisper = /WHISPER|ENOENT|faster.whisper|not found|unavailable/i.test(message);
    if (isMissingWhisper) {
      return respond({
        ok: false,
        code: "WHISPER_UNAVAILABLE",
        message: "Chưa có Whisper cục bộ để chuyển giọng nói thành văn bản. Bạn có thể gõ trực tiếp hoặc mở trên Chrome.",
      }, 503);
    }
    return respond({ ok: false, message: `Lỗi nhận diện giọng nói: ${message.slice(0, 180)}` }, 500);
  } finally {
    if (tmpDir) {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
