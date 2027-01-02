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

// 1. Voice via MaiVideo OmniVoice
const narrationPath = path.join(dir, "narration.json");
fs.writeFileSync(narrationPath, JSON.stringify({
  voiceId: spec.options.voiceId,
  voiceName: spec.options.voiceName || "",
  language: spec.options.language,
  speed: spec.options.voiceSpeed,
  shots: spec.shots.map((s) => ({ id: s.id, text: s.narration })),
}, null, 2));
run("node", [".agents/skills/3d-doc-explainer/scripts/maivideo_tts.mjs", "--input", narrationPath, "--out-dir", audioDir]);
const voice = JSON.parse(fs.readFileSync(path.join(audioDir, "voice_manifest.json"), "utf8"));

// 2. Timeline locked to real voice durations (same rules as the worker)
const dims = spec.options.aspectRatio === "9:16" ? [1080, 1920] : spec.options.aspectRatio === "1:1" ? [1080, 1080] : [1920, 1080];
const n = spec.shots.length;
const pads = (i) => [i === 0 ? 0.8 : 0.7, i === n - 1 ? 3.2 : 1.0];
const base = spec.shots.map((_, i) => Math.max(4.5, pads(i)[0] + voice.cues[i].durationSec + pads(i)[1]));
const extra = Math.max(0, Math.min(8, (spec.options.durationSec - base.reduce((a, b) => a + b, 0)) / n));
let cursor = 0;
const sfxEvents = [];
const shots = spec.shots.map((s, i) => {
  const [head, tail] = pads(i);
  const dur = Number((Math.max(4.5, head + voice.cues[i].durationSec + tail) + extra).toFixed(2));
  const startSec = Number(cursor.toFixed(2));
  const endSec = Number((cursor + dur).toFixed(2));
  const voiceStartSec = Number((startSec + head).toFixed(2));
  const voiceEndSec = Number((voiceStartSec + voice.cues[i].durationSec).toFixed(2));
  cursor = endSec;
  if (spec.options.autoSfx && s.sfxType && s.sfxType !== "none") sfxEvents.push({ type: s.sfxType, atSec: Number((startSec + 0.25).toFixed(2)), gain: 0.4 });
  return { ...s, startSec, endSec, voiceStartSec, voiceEndSec };
});
const total = Number(cursor.toFixed(2));
const timeline = {
  schema: "doc3d-timeline.v1",
  project: { title: spec.title, subtitle: spec.subtitle, width: dims[0], height: dims[1], fps: 30, durationSec: total },
  assets: { glb: [], audioMaster: "audio/master.wav" },
  audioMix: { musicBed: spec.options.musicBed, musicVolume: spec.options.musicBed === "none" ? 0 : 0.26, duckRatio: spec.options.voiceDucking ? 0.32 : 1, sfxEvents },
  shots,
};
fs.writeFileSync(path.join(dir, "timeline.json"), JSON.stringify(timeline, null, 2));

// 3. Audio master
run("python3", [".agents/skills/3d-doc-explainer/scripts/audio_master.py", "--timeline", path.join(dir, "timeline.json"), "--voice-manifest", path.join(audioDir, "voice_manifest.json"), "--output", path.join(audioDir, "master.wav")]);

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
