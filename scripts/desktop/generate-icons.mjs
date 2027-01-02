#!/usr/bin/env node
/**
 * Generate Tauri v2 desktop app icons (PNG, ICNS on macOS, ICO) for Mai Video Tool
 * from the official synchronized Mai Login / MaiVideo logo.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const OUT_DIR = path.resolve(process.cwd(), "src-tauri", "icons");
fs.mkdirSync(OUT_DIR, { recursive: true });

const primaryLogo = path.resolve(process.cwd(), "public", "branding", "mai-video-tool-icon.png");
const fallbackLogo = path.resolve(process.cwd(), "public", "branding", "maivideo-icon-exact.png");
const sourcePath = fs.existsSync(primaryLogo) ? primaryLogo : fallbackLogo;
if (!fs.existsSync(sourcePath)) {
  throw new Error(`Missing brand logo at ${primaryLogo} or ${fallbackLogo}`);
}

const sourceBuf = await sharp(sourcePath)
  .resize(1024, 1024, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toBuffer();

await sharp(sourceBuf).resize(1024, 1024).png().toFile(path.join(OUT_DIR, "icon.png"));
await sharp(sourceBuf).resize(32, 32).png().toFile(path.join(OUT_DIR, "32x32.png"));
await sharp(sourceBuf).resize(128, 128).png().toFile(path.join(OUT_DIR, "128x128.png"));
await sharp(sourceBuf).resize(256, 256).png().toFile(path.join(OUT_DIR, "128x128@2x.png"));

// Minimal valid ICO wrapping 256x256 PNG (supported on Windows Vista+ and Tauri bundler)
const png256 = await sharp(sourceBuf).resize(256, 256).png().toBuffer();
const icoHeader = Buffer.alloc(6 + 16);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(1, 4);
icoHeader.writeUInt8(0, 6);
icoHeader.writeUInt8(0, 7);
icoHeader.writeUInt8(0, 8);
icoHeader.writeUInt8(0, 9);
icoHeader.writeUInt16LE(1, 10);
icoHeader.writeUInt16LE(32, 12);
icoHeader.writeUInt32LE(png256.byteLength, 14);
icoHeader.writeUInt32LE(icoHeader.byteLength, 18);
fs.writeFileSync(path.join(OUT_DIR, "icon.ico"), Buffer.concat([icoHeader, png256]));

// macOS .icns using built-in iconutil when available
if (process.platform === "darwin") {
  const iconset = path.join(OUT_DIR, "MaiVideoTool.iconset");
  fs.rmSync(iconset, { recursive: true, force: true });
  fs.mkdirSync(iconset, { recursive: true });
  const sizes = [
    ["icon_16x16.png", 16],
    ["icon_16x16@2x.png", 32],
    ["icon_32x32.png", 32],
    ["icon_32x32@2x.png", 64],
    ["icon_128x128.png", 128],
    ["icon_128x128@2x.png", 256],
    ["icon_256x256.png", 256],
    ["icon_256x256@2x.png", 512],
    ["icon_512x512.png", 512],
    ["icon_512x512@2x.png", 1024],
  ];
  for (const [name, sz] of sizes) {
    await sharp(sourceBuf).resize(sz, sz).png().toFile(path.join(iconset, name));
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", path.join(OUT_DIR, "icon.icns")]);
  fs.rmSync(iconset, { recursive: true, force: true });
} else {
  fs.copyFileSync(path.join(OUT_DIR, "icon.png"), path.join(OUT_DIR, "icon.icns"));
}

console.log(`[ICONS] Generated Mai Video Tool icons from ${sourcePath}`);
