#!/usr/bin/env node
/**
 * Deterministic Three.js + 2D Editorial HTML/CSS renderer for 3d-doc-explainer.
 *
 * Serves the project + node_modules over a local ephemeral HTTP server so ES modules
 * (`three`, `EffectComposer`, `UnrealBloomPass`, etc.) load cleanly with zero CORS issues,
 * then drives `window.__seekDoc3D(timeSec)` frame-by-frame inside headless Chrome.
 *
 * Usage:
 *   node scripts/doc3d/render_doc3d.mjs --project doc3d/hue-tet --stills 3,13,23,33,44,54,58
 *   node scripts/doc3d/render_doc3d.mjs --project doc3d/hue-tet --output doc3d/hue-tet/output/final.mp4
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright-core";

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

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".woff2": "font/woff2",
};

function startStaticServer(repoRoot, projectDir) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        const pathname = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, "");
        let fullPath;
        if (pathname.startsWith("__project__/")) {
          const relProj = pathname.slice("__project__/".length);
          fullPath = path.resolve(projectDir, relProj);
          if (!fullPath.startsWith(projectDir + path.sep) && fullPath !== projectDir) {
            res.writeHead(403);
            res.end("Forbidden");
            return;
          }
        } else {
          fullPath = path.resolve(repoRoot, pathname);
          if (!fullPath.startsWith(repoRoot + path.sep) && fullPath !== repoRoot) {
            res.writeHead(403);
            res.end("Forbidden");
            return;
          }
        }
        const stat = await fsp.stat(fullPath);
        if (!stat.isFile()) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const ext = path.extname(fullPath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
        fs.createReadStream(fullPath).pipe(res);
      } catch {
        res.writeHead(404);
        res.end("Not found");
      }
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function findChrome() {
  let bundled = "";
  try {
    bundled = chromium.executablePath();
  } catch {
    // ignore
  }
  const candidates = [
    process.env.STORYAI_BROWSER_PATH || "",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    bundled,
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

async function launchBrowser() {
  const executablePath = findChrome();
  const baseArgs = [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu-sandbox",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--headless=new",
    "--hide-scrollbars",
  ];
  const attempts = process.platform === "darwin"
    ? [
      [...baseArgs, "--use-gl=angle", "--use-angle=metal"],
      [...baseArgs, "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    ]
    : [
      [...baseArgs, "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    ];

  let lastErr;
  for (const args of attempts) {
    try {
      const browser = await chromium.launch({ executablePath, headless: true, args });
      return browser;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.project) {
    console.error("Usage: node render_doc3d.mjs --project doc3d/hue-tet [--stills 3,13,...] [--output out.mp4]");
    process.exit(1);
  }
  const repoRoot = process.cwd();
  const projectDir = path.resolve(repoRoot, args.project);
  const timelinePath = path.join(projectDir, "timeline.json");
  const timeline = JSON.parse(await fsp.readFile(timelinePath, "utf8"));
  const { width, height, fps, durationSec } = timeline.project;

  const { server, port } = await startStaticServer(repoRoot, projectDir);
  const browser = await launchBrowser();

  try {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.on("pageerror", (err) => console.error("[PAGE ERROR]", err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") console.error("[CONSOLE ERROR]", msg.text());
    });

    const pageUrl = `http://127.0.0.1:${port}/__project__/index.html`;
    await page.goto(pageUrl, { waitUntil: "networkidle", timeout: 60_000 });
    await page.waitForFunction(() => window.__doc3DReady === true, { timeout: 60_000 });

    if (args.stills) {
      const qaDir = path.join(projectDir, "qa");
      await fsp.mkdir(qaDir, { recursive: true });
      const timestamps = args.stills.split(",").map((v) => Number(v.trim())).filter((n) => Number.isFinite(n));
      for (const sec of timestamps) {
        await page.evaluate((t) => window.__seekDoc3D(t), sec);
        // Let compositor flush the latest WebGL frame
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const outFile = path.join(qaDir, `still_${sec.toFixed(1).padStart(4, "0")}s.png`);
        await page.screenshot({ path: outFile, type: "png", animations: "allow" });
        console.log(`[QA] Captured ${outFile}`);
      }
      return;
    }

    if (!args.output) {
      throw new Error("Provide either --stills or --output.");
    }
    const outputPath = path.resolve(repoRoot, args.output);
    await fsp.mkdir(path.dirname(outputPath), { recursive: true });
    const audioPath = path.resolve(projectDir, timeline.assets?.audioMaster || "audio/master.wav");
    if (!fs.existsSync(audioPath)) {
      throw new Error(`Audio master not found: ${audioPath}`);
    }

    const totalFrames = Math.round(durationSec * fps);
    console.log(`[RENDER] ${width}x${height} @ ${fps}fps, ${durationSec}s (${totalFrames} frames) -> ${outputPath}`);

    const ffmpegArgs = [
      "-y", "-v", "warning",
      "-f", "image2pipe",
      "-vcodec", "mjpeg",
      "-framerate", String(fps),
      "-i", "-",
      "-i", audioPath,
      "-c:v", "libx264",
      "-preset", "medium",
      "-crf", "18",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-b:a", "192k",
      "-shortest",
      "-movflags", "+faststart",
      outputPath,
    ];
    const ffmpeg = spawn("ffmpeg", ffmpegArgs, { stdio: ["pipe", "inherit", "inherit"] });
    const ffmpegDone = new Promise((resolve, reject) => {
      ffmpeg.on("error", reject);
      ffmpeg.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
    });

    const tStart = Date.now();
    for (let frame = 0; frame < totalFrames; frame += 1) {
      const sec = frame / fps;
      await page.evaluate((t) => window.__seekDoc3D(t), sec);
      const buf = await page.screenshot({ type: "jpeg", quality: 93, animations: "allow" });
      if (!ffmpeg.stdin.write(buf)) {
        await new Promise((resolve) => ffmpeg.stdin.once("drain", resolve));
      }
      if ((frame + 1) % 150 === 0 || frame === totalFrames - 1) {
        const elapsed = (Date.now() - tStart) / 1000;
        const rate = (frame + 1) / Math.max(0.01, elapsed);
        console.log(`[RENDER] Frame ${frame + 1}/${totalFrames} (${(((frame + 1) / totalFrames) * 100).toFixed(1)}%, ${rate.toFixed(1)} fps)`);
      }
    }
    ffmpeg.stdin.end();
    await ffmpegDone;
    console.log(`[RENDER] Complete -> ${outputPath}`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error("[RENDER ERROR]", err?.message || err);
  process.exit(1);
});
