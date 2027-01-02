#!/usr/bin/env node
/**
 * Prepare slim standalone Next.js server and Rust storyai-audio binary
 * for Tauri v2 desktop packaging.
 *
 * Uses system Node.js by default (no 108 MB embedded node runtime) and skips
 * bundling ffmpeg/ffprobe unless BUNDLE_FFMPEG=1 (users auto-install them in
 * Settings -> Software).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const tauriDir = path.join(root, "src-tauri");
const resourcesDir = path.join(tauriDir, "resources");
const serverOut = path.join(resourcesDir, "server");
const binOut = path.join(resourcesDir, "bin");
const extBinDir = path.join(tauriDir, "binaries");

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { cwd: root, stdio: "inherit", ...opts });
}

function getTargetTriple() {
  const out = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  const m = out.match(/^host:\s*(\S+)/m);
  if (!m) throw new Error("Unable to detect Rust host target triple.");
  return m[1];
}

function findBinary(name) {
  const ext = process.platform === "win32" ? ".exe" : "";
  const file = `${name}${ext}`;
  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const extra = process.platform === "darwin"
    ? [path.join(process.env.HOME || "", ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"]
    : [];
  for (const dir of [...pathDirs, ...extra]) {
    const cand = path.join(dir, file);
    if (fs.existsSync(cand)) return fs.realpathSync(cand);
  }
  return "";
}

function copyIfExists(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

const triple = process.env.TAURI_ENV_TARGET_TRIPLE?.trim() || process.env.TAURI_TARGET_TRIPLE?.trim() || getTargetTriple();
const isWin = process.platform === "win32";
const exeExt = isWin ? ".exe" : "";
console.log(`[DESKTOP] Preparing slim Tauri v2 bundle for target: ${triple}`);

// 1. Ensure icons exist
if (!fs.existsSync(path.join(tauriDir, "icons", "icon.png"))) {
  run("node", ["scripts/desktop/generate-icons.mjs"]);
}

// 2. Clean previous staging BEFORE Next.js build so webpack/tracing never scans old copies
fs.rmSync(resourcesDir, { recursive: true, force: true });
fs.rmSync(extBinDir, { recursive: true, force: true });

// 3. Build Rust audio mastering binary (516 KB)
run("cargo", ["build", "--release", "--target", triple, "--manifest-path", "tools/storyai-audio/Cargo.toml"]);

// 4. Build Vite SPA + Next.js standalone production server
run(isWin ? "npm.cmd" : "npm", ["run", "spa:build"], { shell: isWin });
if (process.env.SKIP_NEXT_BUILD !== "1") {
  run(isWin ? "npm.cmd" : "npm", isWin ? ["run", "build"] : ["run", "build", "--", "--webpack"], {
    shell: isWin,
    env: { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS || "--max-old-space-size=6144" },
  });
}

// 5. Stage resources/server
fs.mkdirSync(serverOut, { recursive: true });
fs.mkdirSync(binOut, { recursive: true });
fs.mkdirSync(extBinDir, { recursive: true });

const standaloneDir = path.join(root, ".next", "standalone");
if (!fs.existsSync(path.join(standaloneDir, "server.js"))) {
  throw new Error("Missing .next/standalone/server.js — ensure next build succeeded.");
}
fs.cpSync(standaloneDir, serverOut, { recursive: true });
copyIfExists(path.join(root, ".next", "static"), path.join(serverOut, ".next", "static"));
copyIfExists(path.join(root, "public"), path.join(serverOut, "public"));
copyIfExists(path.join(root, "assets", "sfx"), path.join(serverOut, "assets", "sfx"));
copyIfExists(path.join(root, "assets", "3d"), path.join(serverOut, "assets", "3d"));
copyIfExists(path.join(root, "assets", "fonts"), path.join(serverOut, "assets", "fonts"));
copyIfExists(path.join(root, "scripts", "doc3d"), path.join(serverOut, "scripts", "doc3d"));
copyIfExists(path.join(root, "scripts", "storyai-mcp.mjs"), path.join(serverOut, "scripts", "storyai-mcp.mjs"));
copyIfExists(
  path.join(root, "node_modules", "@modelcontextprotocol", "sdk"),
  path.join(serverOut, "node_modules", "@modelcontextprotocol", "sdk"),
);
copyIfExists(
  path.join(root, "node_modules", "zod"),
  path.join(serverOut, "node_modules", "zod"),
);
copyIfExists(
  path.join(root, ".agents", "skills", "3d-doc-explainer", "scripts", "maivideo_tts.mjs"),
  path.join(serverOut, ".agents", "skills", "3d-doc-explainer", "scripts", "maivideo_tts.mjs"),
);

// Purge dev caches, traces, source files, and unused bloat from standalone bundle
for (const junk of [
  path.join(".next", "dev"),
  path.join(".next", "cache"),
  path.join(".next", "trace"),
  path.join(".next", "types"),
  "desktop-spa",
  "app",
  "prompts",
  "package-lock.json",
  "data",
  ".git",
  "src-tauri",
  "tools",
  "doc3d",
  "logs",
  "tests",
  "backups",
  "briefs",
  "deliverables",
  "plugin-source",
  "tsconfig.tsbuildinfo",
  ".env",
  ".env.local",
  ".env.production",
  ".env.production.local",
  ".env.development",
  ".env.development.local",
]) {
  fs.rmSync(path.join(serverOut, junk), { recursive: true, force: true });
}

for (const entry of fs.readdirSync(serverOut)) {
  if (entry.endsWith(".scene-script.json")) {
    fs.rmSync(path.join(serverOut, entry), { force: true });
  }
}

// Slim Three.js inside server bundle if present (keep build/ and examples/jsm/)
const threeDir = path.join(serverOut, "node_modules", "three");
if (fs.existsSync(threeDir)) {
  for (const sub of [
    "src",
    path.join("examples", "textures"),
    path.join("examples", "models"),
    path.join("examples", "fonts"),
    path.join("examples", "sounds"),
  ]) {
    fs.rmSync(path.join(threeDir, sub), { recursive: true, force: true });
  }
} else {
  // Copy only the minimal runtime needed for deterministic 3D Doc rendering
  const srcThree = path.join(root, "node_modules", "three");
  if (fs.existsSync(path.join(srcThree, "build"))) {
    copyIfExists(path.join(srcThree, "build"), path.join(threeDir, "build"));
  }
  if (fs.existsSync(path.join(srcThree, "examples", "jsm"))) {
    copyIfExists(path.join(srcThree, "examples", "jsm"), path.join(threeDir, "examples", "jsm"));
  }
  if (fs.existsSync(path.join(srcThree, "package.json"))) {
    fs.copyFileSync(path.join(srcThree, "package.json"), path.join(threeDir, "package.json"));
  }
}

// 6. Stage ONLY the ultra-light Rust storyai-audio sidecar (system Node.js used at runtime)
const audioSrc = path.join(root, "tools", "storyai-audio", "target", triple, "release", `storyai-audio${exeExt}`);
const audioDst = path.join(extBinDir, `storyai-audio-${triple}${exeExt}`);
fs.copyFileSync(audioSrc, audioDst);
if (!isWin) fs.chmodSync(audioDst, 0o755);

// 7. Optionally bundle ffmpeg / ffprobe only when BUNDLE_FFMPEG=1
if (process.env.BUNDLE_FFMPEG === "1") {
  for (const tool of ["ffmpeg", "ffprobe"]) {
    const src = findBinary(tool);
    if (src) {
      const dst = path.join(binOut, `${tool}${exeExt}`);
      fs.copyFileSync(src, dst);
      if (!isWin) fs.chmodSync(dst, 0o755);
      console.log(`[DESKTOP] Bundled ${tool} <- ${src}`);
    }
  }
} else {
  fs.writeFileSync(path.join(binOut, ".keep"), "");
  console.log("[DESKTOP] Slim mode: using system Node.js & Settings auto-install for FFmpeg/Blender.");
}

console.log("[DESKTOP] Slim bundle staging complete.");
