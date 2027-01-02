#!/usr/bin/env node
/**
 * Build a Studio 2D / 3D sample video end to end from a spec file:
 * MaiVideo TTS -> timeline -> audio master -> stage HTML -> MP4.
 *
 * Usage: node scripts/doc3d/build-sample.mjs doc3d/samples/2d-vector/spec.json
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = process.cwd();
const specPath = path.resolve(root, process.argv[2] || "");
if (!process.argv[2] || !fs.existsSync(specPath)) {
  console.error("Usage: node scripts/doc3d/build-sample.mjs <spec.json>");
  process.exit(1);
}
const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
const dir = path.dirname(specPath);
const audioDir = path.join(dir, "audio");
fs.mkdirSync(audioDir, { recursive: true });

const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" });

// 1. Voice via MaiVideo OmniVoice (skipped for silent_sfx comedy mode)
const isSilent = spec.options.voiceMode === "silent_sfx" || spec.options.contentGenre === "comedy_silent";
let voice = { provider: "silent_sfx", cues: [] };
if (isSilent) {
  fs.writeFileSync(path.join(audioDir, "voice_manifest.json"), JSON.stringify(voice, null, 2));
} else {
  const narrationPath = path.join(dir, "narration.json");
  fs.writeFileSync(narrationPath, JSON.stringify({
    voiceId: spec.options.voiceId,
    voiceName: spec.options.voiceName || "",
    language: spec.options.language,
    speed: spec.options.voiceSpeed,
    shots: spec.shots.map((s) => ({
      id: s.id,
      text: s.narration || "",
      voiceEmotion: s.voiceEmotion || "",
      pauseCommaMs: s.pauseCommaMs,
      pausePeriodMs: s.pausePeriodMs,
    })),
  }, null, 2));
  run("node", [".agents/skills/3d-doc-explainer/scripts/maivideo_tts.mjs", "--input", narrationPath, "--out-dir", audioDir]);
  voice = JSON.parse(fs.readFileSync(path.join(audioDir, "voice_manifest.json"), "utf8"));
}

// 2. Timeline locked tightly to real voice durations (or beat durationSec for silent comedy)
const dims = spec.options.aspectRatio === "9:16" ? [1080, 1920] : spec.options.aspectRatio === "1:1" ? [1080, 1080] : [1920, 1080];
const n = spec.shots.length;
const pads = (s, i) => [i === 0 ? 0.25 : 0.14, (i === n - 1 ? 1.45 : 0.20) + Math.max(0, Math.min(1.8, Number(s.pauseAfterSec || 0)))];
let cursor = 0;
const musicDrops = [];
const shots = spec.shots.map((s, i) => {
  let dur;
  let startSec;
  let endSec;
  let voiceStartSec;
  let voiceEndSec;
  if (isSilent) {
    dur = Number(Math.max(1.2, Math.min(10, Number(s.durationSec || 3.2))).toFixed(2));
    startSec = Number(cursor.toFixed(2));
    endSec = Number((cursor + dur).toFixed(2));
    voiceStartSec = startSec;
    voiceEndSec = startSec;
  } else {
    const [head, tail] = pads(s, i);
    dur = Number(Math.max(1.8, head + voice.cues[i].durationSec + tail).toFixed(2));
    startSec = Number(cursor.toFixed(2));
    endSec = Number((cursor + dur).toFixed(2));
    voiceStartSec = Number((startSec + head).toFixed(2));
    voiceEndSec = Number((voiceStartSec + voice.cues[i].durationSec).toFixed(2));
  }
  if (typeof s.musicDropAtSec === "number" && s.musicDropAtSec >= 0) {
    musicDrops.push(Number((startSec + Math.min(dur, s.musicDropAtSec)).toFixed(2)));
  }
  cursor = endSec;
  return { ...s, startSec, endSec, voiceStartSec, voiceEndSec };
});
const total = Number(cursor.toFixed(2));

// Copy requested 3D .glb / manifest / polaroid assets into sample assets/
const timelineAssets = { glb: [], audioMaster: "audio/master.wav" };
const sampleAssetsDir = path.join(dir, "assets");
if (spec.assets) {
  fs.mkdirSync(sampleAssetsDir, { recursive: true });
  if (Array.isArray(spec.assets.glb)) {
    for (const rel of spec.assets.glb) {
      const src = path.resolve(root, rel);
      if (fs.existsSync(src)) {
        const fname = path.basename(src);
        fs.copyFileSync(src, path.join(sampleAssetsDir, fname));
        timelineAssets.glb.push(`assets/${fname}`);
      }
    }
  }
  if (spec.assets.manifest) {
    const src = path.resolve(root, spec.assets.manifest);
    if (fs.existsSync(src)) {
      const fname = path.basename(src);
      fs.copyFileSync(src, path.join(sampleAssetsDir, fname));
      timelineAssets.manifest = `assets/${fname}`;
    }
  }
  if (spec.assets.polaroidImage) {
    timelineAssets.polaroidImage = spec.assets.polaroidImage;
  }
}

const sfxSource = fs.readFileSync(path.join(root, "app/lib/doc-studio-sfx.ts"), "utf8");
const sfxSandbox = { exports: {} };
vm.createContext(sfxSandbox);
vm.runInContext(ts.transpile(sfxSource, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }), sfxSandbox);
const catalog = JSON.parse(fs.readFileSync(path.join(root, "assets/sfx/catalog.json"), "utf8"));
const sfxEvents = sfxSandbox.exports.planSfxEvents(shots, { sfxVolume: 1, ...spec.options }, catalog.items, path.join(root, "assets/sfx"));
const timeline = {
  schema: "doc3d-timeline.v1",
  project: { title: spec.title, subtitle: spec.subtitle, width: dims[0], height: dims[1], fps: 30, durationSec: total },
  assets: timelineAssets,
  audioMix: { musicBed: spec.options.musicBed, musicVolume: spec.options.musicBed === "none" ? 0 : spec.options.musicBed === "comedy_pizzicato" ? 0.42 : spec.options.musicBed === "epic_pulse" ? 0.34 : 0.26, duckRatio: spec.options.voiceDucking ? 0.32 : 1, musicDrops, sfxEvents },
  shots,
};
fs.writeFileSync(path.join(dir, "timeline.json"), JSON.stringify(timeline, null, 2));

// 3. Audio master (prefer Rust storyai-audio binary, fallback to Python)
const rustAudioBin = [
  process.env.STORYAI_AUDIO_BIN || "",
  path.join(root, "tools", "storyai-audio", "target", "release", process.platform === "win32" ? "storyai-audio.exe" : "storyai-audio"),
].filter(Boolean).find((p) => fs.existsSync(p));
if (rustAudioBin) {
  run(rustAudioBin, ["--timeline", path.join(dir, "timeline.json"), "--voice-manifest", path.join(audioDir, "voice_manifest.json"), "--output", path.join(audioDir, "master.wav")]);
} else {
  run("python3", [".agents/skills/3d-doc-explainer/scripts/audio_master.py", "--timeline", path.join(dir, "timeline.json"), "--voice-manifest", path.join(audioDir, "voice_manifest.json"), "--output", path.join(audioDir, "master.wav")]);
}

// 4. Stage HTML, taken from the same generator the web app uses
const source = fs.readFileSync(path.join(root, "app/lib/doc-studio-worker.ts"), "utf8");
const slice = source.slice(source.indexOf("const STYLE_PALETTES"), source.indexOf("function runCommandAsync"));
const js = ts.transpile(slice, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 });
const sandbox = { module: { exports: {} }, exports: {} };
vm.createContext(sandbox);
vm.runInContext(`${js}\nthis.buildStageHtml = buildStageHtml;`, sandbox);
const html = sandbox.buildStageHtml({ options: spec.options, title: spec.title, subtitle: spec.subtitle }, dims[0], dims[1]);
fs.writeFileSync(path.join(dir, "index.html"), html);

// 5. Render
const out = path.join(dir, "output", "final.mp4");
fs.mkdirSync(path.dirname(out), { recursive: true });
if (process.argv.includes("--stills")) {
  run("node", ["scripts/doc3d/render_doc3d.mjs", "--project", dir, "--stills", process.argv[process.argv.indexOf("--stills") + 1]]);
} else {
  run("node", ["scripts/doc3d/render_doc3d.mjs", "--project", dir, "--output", out]);
}
console.log(`Done: ${out} (${total}s)`);
