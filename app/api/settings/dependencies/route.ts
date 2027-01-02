import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../lib/auth-server";

export const runtime = "nodejs";

const execFileAsync = promisify(execFile);
const DEPS_CACHE_TTL_MS = 60_000;
let cachedDeps: DepItem[] | null = null;
let cachedDepsAt = 0;

type DepId = "nodejs" | "ffmpeg" | "ffprobe" | "blender" | "chrome" | "rust_audio" | "three";
type DepItem = {
  id: DepId;
  label: string;
  required: boolean;
  ok: boolean;
  version: string;
  path: string;
  canAutoInstall: boolean;
  downloadUrl: string;
};

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function runVersionAsync(cmd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout: 6000 });
    const first = (stdout.split(/\r?\n/)[0] || "").trim();
    return first.slice(0, 64);
  } catch {
    return "";
  }
}

function findInPaths(name: string, extraDirs: string[]): string {
  const ext = process.platform === "win32" ? ".exe" : "";
  const file = `${name}${ext}`;
  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of [...pathDirs, ...extraDirs]) {
    const cand = path.join(dir, file);
    if (fs.existsSync(cand)) return cand;
  }
  return "";
}

function getExtraDirs(): string[] {
  if (process.platform === "darwin") {
    return [path.join(os.homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  }
  if (process.platform === "win32") {
    return [];
  }
  return [path.join(os.homedir(), ".local", "bin"), "/usr/local/bin", "/usr/bin"];
}

function hasCommand(cmd: string): boolean {
  const found = findInPaths(cmd, getExtraDirs());
  return Boolean(found);
}

async function checkBlenderAsync(): Promise<{ path: string; version: string }> {
  const candidates = [
    findInPaths("blender", getExtraDirs()),
    "/Applications/Blender.app/Contents/MacOS/Blender",
    "C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe",
    "C:\\Program Files\\Blender Foundation\\Blender 4.4\\blender.exe",
    "C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe",
    "C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe",
    "/usr/bin/blender",
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      const ver = await runVersionAsync(c, ["--version"]);
      return { path: c, version: ver.replace(/^Blender\s*/i, "") || "Installed" };
    }
  }
  return { path: "", version: "" };
}

async function checkChromeAsync(): Promise<{ path: string; version: string }> {
  const candidates = [
    process.env.STORYAI_BROWSER_PATH || "",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    findInPaths("google-chrome", getExtraDirs()),
    findInPaths("chromium", getExtraDirs()),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return { path: c, version: (await runVersionAsync(c, ["--version"])).replace(/^Google Chrome\s*/i, "") || "Installed" };
    }
  }
  // Check Playwright bundled Chromium cache
  const pwDir = process.platform === "darwin"
    ? path.join(os.homedir(), "Library", "Caches", "ms-playwright")
    : process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || "", "ms-playwright")
      : path.join(os.homedir(), ".cache", "ms-playwright");
  if (fs.existsSync(pwDir)) {
    const found = fs.readdirSync(pwDir).find((entry) => entry.startsWith("chromium"));
    if (found) return { path: path.join(pwDir, found), version: found };
  }
  return { path: "", version: "" };
}

async function checkDependencies(force = false): Promise<DepItem[]> {
  if (!force && cachedDeps && Date.now() - cachedDepsAt < DEPS_CACHE_TTL_MS) {
    return cachedDeps;
  }
  const extra = getExtraDirs();
  const isMac = process.platform === "darwin";
  const isWin = process.platform === "win32";
  const hasBrew = isMac && hasCommand("brew");
  const hasWinget = isWin && hasCommand("winget");
  const hasCargo = hasCommand("cargo");

  const nodePath = findInPaths("node", [...extra, path.dirname(process.execPath)]);
  const ffmpegPath = findInPaths("ffmpeg", extra);
  const ffprobePath = findInPaths("ffprobe", extra);

  const [nodeRaw, ffmpegRaw, ffprobeRaw, blender, chrome] = await Promise.all([
    nodePath ? runVersionAsync(nodePath, ["-v"]) : Promise.resolve(""),
    ffmpegPath ? runVersionAsync(ffmpegPath, ["-version"]) : Promise.resolve(""),
    ffprobePath ? runVersionAsync(ffprobePath, ["-version"]) : Promise.resolve(""),
    checkBlenderAsync(),
    checkChromeAsync(),
  ]);

  const nodeVer = nodePath ? (nodeRaw.trim() || "OK") : "";
  const ffmpegVer = ffmpegPath ? (ffmpegRaw.match(/version\s+(\S+)/)?.[1] || "OK") : "";
  const ffprobeVer = ffprobePath ? (ffprobeRaw.match(/version\s+(\S+)/)?.[1] || "OK") : "";

  const projectRoot = process.env.STORYAI_PROJECT_ROOT?.trim() || process.cwd();
  const rustName = isWin ? "storyai-audio.exe" : "storyai-audio";
  const rustCandidates = [
    process.env.STORYAI_AUDIO_BIN || "",
    path.join(projectRoot, "tools", "storyai-audio", "target", "release", rustName),
    path.join(process.cwd(), "tools", "storyai-audio", "target", "release", rustName),
  ].filter(Boolean);
  const rustPath = rustCandidates.find((p) => fs.existsSync(p)) || "";

  const threeCandidates = [
    path.join(projectRoot, "node_modules", "three", "build", "three.module.js"),
    path.join(process.cwd(), "node_modules", "three", "build", "three.module.js"),
  ];
  const threePath = threeCandidates.find((p) => fs.existsSync(p)) || threeCandidates[0];
  const threeOk = fs.existsSync(threePath);

  const items: DepItem[] = [
    {
      id: "nodejs",
      label: "Node.js",
      required: true,
      ok: Boolean(nodePath),
      version: nodeVer,
      path: nodePath,
      canAutoInstall: hasBrew || hasWinget,
      downloadUrl: "https://nodejs.org/",
    },
    {
      id: "ffmpeg",
      label: "FFmpeg",
      required: true,
      ok: Boolean(ffmpegPath),
      version: ffmpegVer,
      path: ffmpegPath,
      canAutoInstall: hasBrew || hasWinget,
      downloadUrl: "https://ffmpeg.org/download.html",
    },
    {
      id: "ffprobe",
      label: "FFprobe",
      required: true,
      ok: Boolean(ffprobePath),
      version: ffprobeVer,
      path: ffprobePath,
      canAutoInstall: hasBrew || hasWinget,
      downloadUrl: "https://ffmpeg.org/download.html",
    },
    {
      id: "blender",
      label: "Blender 3D",
      required: false,
      ok: Boolean(blender.path),
      version: blender.version,
      path: blender.path,
      canAutoInstall: isMac || hasWinget,
      downloadUrl: "https://www.blender.org/download/",
    },
    {
      id: "chrome",
      label: "Chrome / Chromium",
      required: true,
      ok: Boolean(chrome.path),
      version: chrome.version,
      path: chrome.path,
      canAutoInstall: true,
      downloadUrl: "https://www.google.com/chrome/",
    },
    {
      id: "rust_audio",
      label: "Rust Audio Engine",
      required: false,
      ok: Boolean(rustPath),
      version: rustPath ? "storyai-audio" : "",
      path: rustPath,
      canAutoInstall: hasCargo,
      downloadUrl: "https://rustup.rs/",
    },
    {
      id: "three",
      label: "Three.js",
      required: true,
      ok: threeOk,
      version: threeOk ? "WebGL" : "",
      path: threeOk ? threePath : "",
      canAutoInstall: false,
      downloadUrl: "https://threejs.org/",
    },
  ];
  cachedDeps = items;
  cachedDepsAt = Date.now();
  return items;
}

function runSync(cmd: string, args: string[], timeoutMs = 180_000): { ok: boolean; err?: string } {
  const res = spawnSync(cmd, args, { encoding: "utf8", timeout: timeoutMs, shell: process.platform === "win32" });
  if (res.status === 0) return { ok: true };
  return { ok: false, err: (res.stderr || res.stdout || `${cmd} exited ${res.status}`).slice(-300).trim() };
}

function installBlenderMac(): { ok: boolean; err?: string } {
  const brewPath = findInPaths("brew", getExtraDirs());
  if (brewPath) return runSync(brewPath, ["install", "--cask", "blender"], 300_000);

  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const url = `https://download.blender.org/release/Blender4.5/blender-4.5.18-macos-${arch}.dmg`;
  const tmpDmg = path.join(os.tmpdir(), `blender-4.5.18-${arch}.dmg`);
  const mntDir = fs.mkdtempSync(path.join(os.tmpdir(), "blender_mnt_"));

  try {
    const dl = runSync("curl", ["-fSL", "-o", tmpDmg, url], 300_000);
    if (!dl.ok) return dl;
    const mount = runSync("hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mntDir, tmpDmg], 60_000);
    if (!mount.ok) return mount;
    const appSrc = path.join(mntDir, "Blender.app");
    if (!fs.existsSync(appSrc)) return { ok: false, err: "Blender.app not found in DMG." };
    fs.rmSync("/Applications/Blender.app", { recursive: true, force: true });
    const copy = runSync("ditto", [appSrc, "/Applications/Blender.app"], 120_000);
    if (!copy.ok) return copy;
    const localBin = path.join(os.homedir(), ".local", "bin");
    fs.mkdirSync(localBin, { recursive: true });
    try {
      const linkPath = path.join(localBin, "blender");
      fs.rmSync(linkPath, { force: true });
      fs.symlinkSync("/Applications/Blender.app/Contents/MacOS/Blender", linkPath);
    } catch {
      // Optional symlink
    }
    return { ok: true };
  } finally {
    spawnSync("hdiutil", ["detach", mntDir, "-force", "-quiet"]);
    fs.rmSync(mntDir, { recursive: true, force: true });
    fs.rmSync(tmpDmg, { force: true });
  }
}

function installOne(id: DepId): { ok: boolean; err?: string } {
  const isMac = process.platform === "darwin";
  const isWin = process.platform === "win32";
  const brewPath = isMac ? findInPaths("brew", getExtraDirs()) : "";
  const wingetPath = isWin ? findInPaths("winget", getExtraDirs()) : "";

  if (id === "nodejs") {
    if (brewPath) return runSync(brewPath, ["install", "node"], 240_000);
    if (wingetPath) return runSync(wingetPath, ["install", "-e", "--id", "OpenJS.NodeJS.LTS"], 240_000);
    return { ok: false, err: "No Homebrew / winget found. Download manually from nodejs.org." };
  }
  if (id === "ffmpeg" || id === "ffprobe") {
    if (brewPath) return runSync(brewPath, ["install", "ffmpeg"], 240_000);
    if (wingetPath) return runSync(wingetPath, ["install", "-e", "--id", "Gyan.FFmpeg"], 240_000);
    return { ok: false, err: "No Homebrew / winget found. Download manually from ffmpeg.org." };
  }
  if (id === "blender") {
    if (isMac) return installBlenderMac();
    if (wingetPath) return runSync(wingetPath, ["install", "-e", "--id", "BlenderFoundation.Blender"], 300_000);
    return { ok: false, err: "Download Blender manually from blender.org." };
  }
  if (id === "chrome") {
    return runSync("npx", ["playwright-core", "install", "chromium"], 240_000);
  }
  if (id === "rust_audio") {
    const cargoPath = findInPaths("cargo", getExtraDirs());
    if (!cargoPath) return { ok: false, err: "Rust cargo not found." };
    return runSync(cargoPath, ["build", "--release", "--manifest-path", "tools/storyai-audio/Cargo.toml"], 240_000);
  }
  return { ok: false, err: "Auto-install not supported for this item." };
}

export async function GET(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);
  const force = new URL(request.url).searchParams.get("force") === "1";
  return respond({ platform: process.platform, arch: process.arch, items: await checkDependencies(force) });
}

export async function POST(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);

  const body = await request.json().catch(() => ({}));
  const target = String(body?.id || "");
  const validIds: DepId[] = ["nodejs", "ffmpeg", "ffprobe", "blender", "chrome", "rust_audio", "three"];

  if (target === "all") {
    const current = await checkDependencies(true);
    const installedFfmpeg = new Set<string>();
    const errors: string[] = [];
    for (const item of current) {
      if (item.ok || !item.canAutoInstall) continue;
      if ((item.id === "ffmpeg" || item.id === "ffprobe") && installedFfmpeg.has("ffmpeg")) continue;
      const res = installOne(item.id);
      if (item.id === "ffmpeg" || item.id === "ffprobe") installedFfmpeg.add("ffmpeg");
      if (!res.ok) errors.push(`${item.label}: ${res.err}`);
    }
    const items = await checkDependencies(true);
    return respond({
      ok: errors.length === 0,
      message: errors.length ? errors.join(" | ") : "Đã hoàn tất cài đặt các phần mềm.",
      items,
    }, errors.length ? 500 : 200);
  }

  if (!validIds.includes(target as DepId)) {
    return respond({ message: "Mã phần mềm không hợp lệ." }, 400);
  }

  const res = installOne(target as DepId);
  const items = await checkDependencies(true);
  return respond({
    ok: res.ok,
    message: res.ok ? `Đã cài đặt ${target}.` : (res.err || `Không cài được ${target}.`),
    items,
  }, res.ok ? 200 : 500);
}
