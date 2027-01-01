#!/usr/bin/env node
/**
 * Cross-platform dependency checker & optional installer for Studio 2D / 3D
 * (Three.js, Playwright/Chrome, FFmpeg, Python 3, and optional Blender).
 *
 * Usage:
 *   node scripts/doc3d/setup-doc3d-deps.mjs            # Check status only
 *   node scripts/doc3d/setup-doc3d-deps.mjs --install  # Auto-install missing tools when possible
 */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const doInstall = process.argv.includes("--install");
const platform = process.platform;
const repoRoot = process.cwd();

function hasCommand(cmd, args = ["--version"]) {
  try {
    execFileSync(cmd, args, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function findChrome() {
  const candidates = [
    process.env.STORYAI_BROWSER_PATH || "",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return hasCommand("google-chrome") || hasCommand("chromium") ? "PATH" : null;
}

function findBlender() {
  if (hasCommand("blender")) return "PATH";
  const candidates = [
    "/Applications/Blender.app/Contents/MacOS/Blender",
    "C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe",
    "C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe",
    "C:\\Program Files\\Blender Foundation\\Blender 4.1\\blender.exe",
    "C:\\Program Files\\Blender Foundation\\Blender 4.0\\blender.exe",
    "/usr/bin/blender",
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function checkStatus() {
  return [
    {
      id: "three",
      label: "Three.js (npm)",
      ok: fs.existsSync(path.join(repoRoot, "node_modules", "three", "build", "three.module.js")),
      required: true,
      installHint: "npm install",
    },
    {
      id: "playwright",
      label: "playwright-core (npm)",
      ok: fs.existsSync(path.join(repoRoot, "node_modules", "playwright-core")),
      required: true,
      installHint: "npm install",
    },
    {
      id: "chrome",
      label: "Google Chrome / Chromium",
      ok: Boolean(findChrome()),
      required: true,
      installHint:
        platform === "darwin" ? "brew install --cask google-chrome"
          : platform === "win32" ? "winget install Google.Chrome"
            : "npx playwright-core install chromium",
    },
    {
      id: "ffmpeg",
      label: "FFmpeg + FFprobe",
      ok: hasCommand("ffmpeg", ["-version"]) && hasCommand("ffprobe", ["-version"]),
      required: true,
      installHint:
        platform === "darwin" ? "brew install ffmpeg"
          : platform === "win32" ? "winget install Gyan.FFmpeg"
            : "sudo apt install -y ffmpeg",
    },
    {
      id: "python",
      label: "Python 3",
      ok: hasCommand("python3") || hasCommand("python"),
      required: true,
      installHint:
        platform === "darwin" ? "brew install python"
          : platform === "win32" ? "winget install Python.Python.3.12"
            : "sudo apt install -y python3",
    },
    {
      id: "blender",
      label: "Blender (tùy chọn cho .glb)",
      ok: Boolean(findBlender()),
      required: false,
      installHint:
        platform === "darwin" ? "brew install --cask blender  (hoặc https://www.blender.org/download/)"
          : platform === "win32" ? "winget install BlenderFoundation.Blender  (hoặc https://www.blender.org/download/)"
            : "sudo apt install -y blender  (hoặc https://www.blender.org/download/)",
    },
  ];
}

function runInstall(cmd, args) {
  console.log(`\n> ${cmd} ${args.join(" ")}`);
  const res = spawnSync(cmd, args, { stdio: "inherit", shell: platform === "win32" });
  return res.status === 0;
}

function printTable(items) {
  console.log("\n=== StoryAI Studio 2D / 3D — Kiểm tra môi trường ===");
  for (const item of items) {
    const tag = item.ok ? "[OK]     " : item.required ? "[MISSING]" : "[OPTION] ";
    console.log(`${tag} ${item.label}`);
    if (!item.ok) {
      console.log(`          -> Cài đặt: ${item.installHint}`);
    }
  }
}

let items = checkStatus();
printTable(items);

if (doInstall) {
  const needNpm = items.some((i) => (i.id === "three" || i.id === "playwright") && !i.ok);
  if (needNpm) {
    runInstall("npm", ["install"]);
  }

  const hasBrew = platform === "darwin" && hasCommand("brew");
  const hasWinget = platform === "win32" && hasCommand("winget");

  if (hasBrew) {
    if (!items.find((i) => i.id === "ffmpeg")?.ok) runInstall("brew", ["install", "ffmpeg"]);
    if (!items.find((i) => i.id === "python")?.ok) runInstall("brew", ["install", "python"]);
    if (!items.find((i) => i.id === "chrome")?.ok) runInstall("brew", ["install", "--cask", "google-chrome"]);
    if (!items.find((i) => i.id === "blender")?.ok) runInstall("brew", ["install", "--cask", "blender"]);
  } else if (hasWinget) {
    if (!items.find((i) => i.id === "ffmpeg")?.ok) runInstall("winget", ["install", "-e", "--id", "Gyan.FFmpeg"]);
    if (!items.find((i) => i.id === "python")?.ok) runInstall("winget", ["install", "-e", "--id", "Python.Python.3.12"]);
    if (!items.find((i) => i.id === "chrome")?.ok) runInstall("winget", ["install", "-e", "--id", "Google.Chrome"]);
    if (!items.find((i) => i.id === "blender")?.ok) runInstall("winget", ["install", "-e", "--id", "BlenderFoundation.Blender"]);
  } else {
    const missingSys = items.filter((i) => !i.ok && i.id !== "three" && i.id !== "playwright");
    if (missingSys.length > 0) {
      console.log("\nKhông tìm thấy Homebrew/winget để tự cài phần mềm hệ thống. Hãy chạy thủ công các lệnh gợi ý ở trên.");
    }
  }

  items = checkStatus();
  console.log("\n--- Trạng thái sau khi cài ---");
  printTable(items);
}

const missingRequired = items.filter((i) => i.required && !i.ok);
if (missingRequired.length > 0 && doInstall) {
  process.exit(1);
}
console.log("\nHoàn tất kiểm tra. Để tự động cài các mục còn thiếu, chạy: npm run setup:doc3d -- --install\n");
