#!/usr/bin/env node
/**
 * Synthesize narration WAV clips via MaiVideo OmniVoice Public API
 * using StoryAI's saved encrypted API key (never prints the key).
 *
 * Usage:
 *   node .agents/skills/3d-doc-explainer/scripts/maivideo_tts.mjs \
 *     --input doc3d/hue-tet/narration.json \
 *     --out-dir doc3d/hue-tet/audio
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) {
      args[argv[i].slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
  }
}

function resolveMaiVideoCredentials(repoRoot) {
  loadEnvFile(path.join(repoRoot, ".env"));
  const baseUrl = (
    process.env.MAIVIDEO_BASE_URL ||
    process.env.MAIVIDEO_API_BASE_URL ||
    "https://maivideo.top"
  )
    .trim()
    .replace(/\/+$/, "");

  let apiKey = (
    process.env.MAIVIDEO_API_KEY ||
    process.env.MAIVIDEO_IMAGE_API_KEY ||
    process.env.MAIVIDEO_VIDEO_API_KEY ||
    ""
  ).trim();

  if (!apiKey) {
    const dataDir = process.env.STORYAI_DATA_DIR || path.join(repoRoot, "data");
    const keysPath = path.join(dataDir, "maivideo-api-keys.json");
    if (fs.existsSync(keysPath)) {
      const store = JSON.parse(fs.readFileSync(keysPath, "utf8"));
      const secret = (
        process.env.STORYAI_CREDENTIALS_ENCRYPTION_KEY ||
        process.env.SEEDANCE_CREDENTIALS_ENCRYPTION_KEY ||
        ""
      ).trim();
      if (!secret || secret.length < 32) {
        throw new Error("STORYAI_CREDENTIALS_ENCRYPTION_KEY missing or too short.");
      }
      const keyBuf = crypto.createHash("sha256").update(secret).digest();
      for (const userEntry of Object.values(store.users || {})) {
        const enc = userEntry?.secret || userEntry?.video?.secret || userEntry?.image?.secret;
        if (enc?.iv && enc?.tag && enc?.ciphertext) {
          const decipher = crypto.createDecipheriv("aes-256-gcm", keyBuf, Buffer.from(enc.iv, "hex"));
          decipher.setAuthTag(Buffer.from(enc.tag, "hex"));
          apiKey = Buffer.concat([
            decipher.update(Buffer.from(enc.ciphertext, "hex")),
            decipher.final(),
          ]).toString("utf8");
          break;
        }
      }
    }
  }
  if (!apiKey) {
    throw new Error("MaiVideo API key not found in env or data/maivideo-api-keys.json.");
  }
  return { baseUrl, apiKey };
}

function probeDurationSec(filePath) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filePath],
    { encoding: "utf8" },
  ).trim();
  const value = Number(out);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid audio duration for ${filePath}: ${out}`);
  }
  return Number(value.toFixed(3));
}

async function synthesizeOne({ baseUrl, apiKey, voiceId, language, speed, instruct, pauseComma, pausePeriod, text, outPath }) {
  const cleanInstruct = typeof instruct === "string" ? instruct.trim() : "";
  const body = {
    voice_id: voiceId,
    text: text.trim(),
    provider: "omnivoice",
    language: language || "vi",
    speed: Math.max(0.75, Math.min(1.4, Number(speed) || 1)),
    num_step: 16,
    guidance_scale: 2,
    ...(cleanInstruct ? { instruct: cleanInstruct } : {}),
    pause_comma: Number.isFinite(pauseComma) ? Math.max(0, Math.min(2000, Math.round(pauseComma))) : 80,
    pause_period: Number.isFinite(pausePeriod) ? Math.max(0, Math.min(3000, Math.round(pausePeriod))) : 180,
  };

  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/v1/tts`, {
        method: "POST",
        headers: {
          "X-API-Key": apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
      const raw = await response.text().catch(() => "");
      let payload = {};
      try {
        payload = raw ? JSON.parse(raw) : {};
      } catch {
        // leave empty
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${String(payload.detail || payload.message || payload.error || raw).slice(0, 300)}`);
      }
      const audioUrl = String(payload.audio_url || "").trim();
      if (!audioUrl) throw new Error("MaiVideo TTS API returned empty audio_url.");
      const resolvedUrl = new URL(audioUrl, `${baseUrl}/`);
      if (resolvedUrl.origin !== new URL(baseUrl).origin) {
        throw new Error("Blocked cross-origin audio URL from MaiVideo API.");
      }
      const audioRes = await fetch(resolvedUrl, {
        redirect: "error",
        headers: { Accept: "audio/wav", "X-API-Key": apiKey },
        signal: AbortSignal.timeout(120_000),
      });
      if (!audioRes.ok) throw new Error(`Failed downloading audio: HTTP ${audioRes.status}`);
      const buf = Buffer.from(await audioRes.arrayBuffer());
      if (buf.byteLength < 44) throw new Error("Returned WAV file is too small.");
      await fsp.mkdir(path.dirname(outPath), { recursive: true });
      await fsp.writeFile(outPath, buf);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }
  throw lastErr;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input || !args["out-dir"]) {
    console.error("Usage: node maivideo_tts.mjs --input narration.json --out-dir audio/");
    process.exit(1);
  }
  const repoRoot = process.cwd();
  const { baseUrl, apiKey } = resolveMaiVideoCredentials(repoRoot);
  const spec = JSON.parse(await fsp.readFile(args.input, "utf8"));
  const outDir = path.resolve(args["out-dir"]);
  await fsp.mkdir(outDir, { recursive: true });

  const results = [];
  for (const shot of spec.shots) {
    const fileName = `${shot.id}.wav`;
    const outPath = path.join(outDir, fileName);
    const voiceId = shot.voiceId || spec.voiceId;
    const language = shot.language || spec.language || "vi";
    const speed = shot.speed ?? spec.speed ?? 1.0;
    const instruct = shot.instruct || shot.voiceEmotion || spec.instruct || "";
    const pauseComma = shot.pauseCommaMs ?? spec.pauseCommaMs ?? 80;
    const pausePeriod = shot.pausePeriodMs ?? spec.pausePeriodMs ?? 180;

    console.log(`[TTS] Synthesizing ${shot.id} (${shot.text.length} chars${instruct ? `, "${instruct}"` : ""}) via MaiVideo OmniVoice...`);
    await synthesizeOne({ baseUrl, apiKey, voiceId, language, speed, instruct, pauseComma, pausePeriod, text: shot.text, outPath });
    const rawDurationSec = probeDurationSec(outPath);
    // Trim leading/trailing dead silence cleanly into a normalized 48kHz mono WAV
    const cleanPath = path.join(outDir, `${shot.id}.clean.wav`);
    execFileSync(
      "ffmpeg",
      [
        "-y", "-v", "error", "-i", outPath,
        "-af", "silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.05,areverse,silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.08,areverse,aresample=48000",
        "-ac", "1", "-c:a", "pcm_s16le",
        cleanPath,
      ],
    );
    await fsp.rename(cleanPath, outPath);
    const durationSec = probeDurationSec(outPath);
    console.log(`[TTS] ${shot.id} ready: ${durationSec.toFixed(2)}s (raw ${rawDurationSec.toFixed(2)}s)`);
    results.push({
      id: shot.id,
      file: fileName,
      path: outPath,
      text: shot.text,
      voiceId,
      language,
      durationSec,
    });
  }

  const manifest = {
    provider: "maivideo-omnivoice",
    voiceId: spec.voiceId,
    voiceName: spec.voiceName || "",
    language: spec.language || "vi",
    generatedAt: new Date().toISOString(),
    cues: results,
  };
  const manifestPath = path.join(outDir, "voice_manifest.json");
  await fsp.writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  console.log(`[TTS] Saved voice manifest -> ${manifestPath}`);
}

main().catch((err) => {
  console.error("[TTS ERROR]", err?.message || err);
  process.exit(1);
});
