import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createFalClient } from "@fal-ai/client";
import { dataPath } from "./data-directory";
import { generateDocStudioImage } from "./media-provider";

const execFileAsync = promisify(execFile);
const ROOT = dataPath("doc-studio");
const MAX_IMG_BYTES = 10 * 1024 * 1024;
const LIBRARY_FILE = "library.json";

export type DocStudioAssetCategory = "character" | "prop" | "environment";
export type DocStudioAssetMode = "glb_3d" | "cutout_25d" | "depth_stage";
export type DocStudio3dEngine = "auto" | "blender_standee" | "cutout_25d" | "fal_trellis" | "fal_hunyuan3d";

export type DocStudioLibraryAsset = {
  id: string;
  name: string;
  category: DocStudioAssetCategory;
  mode: DocStudioAssetMode;
  previewFile: string;
  previewUrl: string;
  glbFile?: string;
  sourceType: "url" | "upload" | "ai";
  sourcePrompt?: string;
  sourceImageUrl?: string;
  engine: string;
  sizeBytes: number;
  createdAt: string;
};

export function userDocStudioAssetsDir(ownerId: string): string {
  const hash = createHash("sha256").update(ownerId).digest("hex");
  return path.join(ROOT, hash, "assets");
}

function libraryPath(ownerId: string): string {
  return path.join(userDocStudioAssetsDir(ownerId), LIBRARY_FILE);
}

function slugId(name: string): string {
  const base = String(name || "asset")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "asset";
  return `${base}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function isFal3dConfigured(): boolean {
  return Boolean(process.env.FAL_KEY?.trim());
}

export function findBlenderBinary(): string {
  const candidates: string[] = [];
  if (process.env.BLENDER_BIN?.trim()) candidates.push(process.env.BLENDER_BIN.trim());
  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const exe = process.platform === "win32" ? "blender.exe" : "blender";
  for (const dir of pathDirs) {
    candidates.push(path.join(dir, exe));
  }
  if (process.platform === "darwin") {
    candidates.push(
      path.join(os.homedir(), ".local", "bin", "blender"),
      "/opt/homebrew/bin/blender",
      "/Applications/Blender.app/Contents/MacOS/Blender",
    );
  } else if (process.platform === "win32") {
    candidates.push(
      "C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe",
      "C:\\Program Files\\Blender Foundation\\Blender 4.4\\blender.exe",
      "C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe",
      "C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe",
    );
  }
  return candidates.find((cand) => cand && fs.existsSync(cand)) || "";
}

function resolveDoc3dScript(filename: string): string {
  const projectRoot = process.env.STORYAI_PROJECT_ROOT?.trim() || process.cwd();
  const candidates = [
    path.join(projectRoot, "scripts", "doc3d", filename),
    path.join(process.cwd(), "scripts", "doc3d", filename),
  ];
  return candidates.find((cand) => fs.existsSync(cand)) || candidates[0];
}

export async function listLibraryAssets(ownerId: string): Promise<DocStudioLibraryAsset[]> {
  try {
    const raw = await fsp.readFile(libraryPath(ownerId), "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DocStudioLibraryAsset[]) : [];
  } catch {
    return [];
  }
}

export async function saveLibraryAssets(ownerId: string, items: DocStudioLibraryAsset[]): Promise<void> {
  const dir = userDocStudioAssetsDir(ownerId);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(libraryPath(ownerId), JSON.stringify(items, null, 2), "utf8");
}

export async function deleteLibraryAsset(ownerId: string, assetId: string): Promise<boolean> {
  const items = await listLibraryAssets(ownerId);
  const target = items.find((item) => item.id === assetId);
  if (!target) return false;
  const dir = userDocStudioAssetsDir(ownerId);
  if (target.previewFile) {
    await fsp.rm(path.join(dir, path.basename(target.previewFile)), { force: true }).catch(() => undefined);
  }
  if (target.glbFile) {
    await fsp.rm(path.join(dir, path.basename(target.glbFile)), { force: true }).catch(() => undefined);
  }
  await saveLibraryAssets(ownerId, items.filter((item) => item.id !== assetId));
  return true;
}

function extFromMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes("webp")) return ".webp";
  if (m.includes("jpeg") || m.includes("jpg")) return ".jpg";
  return ".png";
}

function mimeFromExt(ext: string): string {
  const e = ext.toLowerCase();
  if (e === ".webp") return "image/webp";
  if (e === ".jpg" || e === ".jpeg") return "image/jpeg";
  return "image/png";
}

async function downloadImageFromUrl(url: string): Promise<{ buffer: Buffer; ext: string; mime: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("URL ảnh không hợp lệ.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Chỉ hỗ trợ URL http:// hoặc https://.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch(parsed.toString(), { signal: controller.signal, redirect: "follow" });
    if (!res.ok) throw new Error(`Không tải được ảnh (HTTP ${res.status}).`);
    const contentType = res.headers.get("content-type") || "";
    if (contentType && !contentType.toLowerCase().startsWith("image/")) {
      throw new Error("Link không trả về tệp hình ảnh.");
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0) throw new Error("Tệp ảnh rỗng.");
    if (buf.byteLength > MAX_IMG_BYTES) throw new Error("Ảnh vượt quá 10 MB.");
    const ext = contentType ? extFromMime(contentType) : (path.extname(parsed.pathname).toLowerCase() || ".png");
    const safeExt = [".png", ".jpg", ".jpeg", ".webp"].includes(ext) ? ext : ".png";
    return { buffer: buf, ext: safeExt, mime: mimeFromExt(safeExt) };
  } finally {
    clearTimeout(timer);
  }
}

async function runBlenderScript(scriptName: string, args: string[], timeoutMs = 120_000): Promise<boolean> {
  const blenderBin = findBlenderBinary();
  const scriptPath = resolveDoc3dScript(scriptName);
  if (!blenderBin || !fs.existsSync(scriptPath)) return false;
  try {
    await execFileAsync(
      blenderBin,
      ["--background", "--python", scriptPath, "--", ...args],
      { timeout: timeoutMs },
    );
    return true;
  } catch (err) {
    console.warn(`[doc-studio-3d] Blender ${scriptName} failed:`, err instanceof Error ? err.message : err);
    return false;
  }
}

export async function buildLibraryAssetFromImage(
  ownerId: string,
  input: {
    name: string;
    category: DocStudioAssetCategory;
    sourceType: "url" | "upload" | "ai";
    imageUrl?: string;
    imagePrompt?: string;
    uploadBuffer?: Buffer;
    uploadExt?: string;
    engine?: DocStudio3dEngine;
  },
): Promise<DocStudioLibraryAsset> {
  const dir = userDocStudioAssetsDir(ownerId);
  await fsp.mkdir(dir, { recursive: true });

  const id = slugId(input.name);
  let imgBuffer: Buffer;
  let imgExt = ".png";
  let imgMime = "image/png";
  const category = input.category;
  const requestedEngine: DocStudio3dEngine = input.engine || "auto";

  if (input.sourceType === "url") {
    const dl = await downloadImageFromUrl(String(input.imageUrl || "").trim());
    imgBuffer = dl.buffer;
    imgExt = dl.ext;
    imgMime = dl.mime;
  } else if (input.sourceType === "upload") {
    if (!input.uploadBuffer || input.uploadBuffer.byteLength === 0) {
      throw new Error("Thiếu dữ liệu ảnh tải lên.");
    }
    if (input.uploadBuffer.byteLength > MAX_IMG_BYTES) {
      throw new Error("Ảnh vượt quá 10 MB.");
    }
    const rawExt = (input.uploadExt || ".png").toLowerCase();
    imgExt = [".png", ".jpg", ".jpeg", ".webp"].includes(rawExt) ? rawExt : ".png";
    imgMime = mimeFromExt(imgExt);
    imgBuffer = input.uploadBuffer;
  } else {
    const promptBase = String(input.imagePrompt || input.name || "").trim();
    if (!promptBase) throw new Error("Nhập mô tả để tạo ảnh AI (Banana 3).");
    const studioPrompt = category === "environment"
      ? `Wide cinematic establishing shot, documentary environment backdrop: ${promptBase}. Rich atmospheric depth, volumetric lighting, no people blocking foreground, no text, no watermark.`
      : `Isolated ${category === "character" ? "full-body character" : "hero 3D prop"}: ${promptBase}. Centered three-quarter view, clean solid neutral studio background for easy cutout and 3D reconstruction, crisp edges, PBR lighting, no text, no watermark.`;
    const tempOut = path.join(dir, `${id}_ai.png`);
    await generateDocStudioImage({
      prompt: studioPrompt,
      outputPath: tempOut,
      aspectRatio: category === "environment" ? "16:9" : "1:1",
      userId: ownerId,
    });
    imgBuffer = await fsp.readFile(tempOut);
    await fsp.rm(tempOut, { force: true }).catch(() => undefined);
    imgExt = ".png";
    imgMime = "image/png";
  }

  const previewFile = `${id}${imgExt}`;
  const previewAbsPath = path.join(dir, previewFile);
  await fsp.writeFile(previewAbsPath, imgBuffer);

  let mode: DocStudioAssetMode = "cutout_25d";
  let effectiveEngine = "cutout_25d";
  let glbFile: string | undefined;
  let totalBytes = imgBuffer.byteLength;

  if (category === "environment") {
    mode = "depth_stage";
    effectiveEngine = "depth_stage_25d";
  } else {
    const wantsFal = requestedEngine === "fal_trellis"
      || requestedEngine === "fal_hunyuan3d"
      || (requestedEngine === "auto" && isFal3dConfigured());

    if (wantsFal && isFal3dConfigured()) {
      const modelId = requestedEngine === "fal_hunyuan3d" ? "fal-ai/hunyuan3d/v2" : "fal-ai/trellis";
      const fal = createFalClient({ credentials: process.env.FAL_KEY!.trim() });
      const blob = new Blob([new Uint8Array(imgBuffer)], { type: imgMime });
      const uploadedUrl = await fal.storage.upload(blob);
      const result = requestedEngine === "fal_hunyuan3d"
        ? await fal.subscribe("fal-ai/hunyuan3d/v2", { input: { input_image_url: uploadedUrl } })
        : await fal.subscribe("fal-ai/trellis", { input: { image_url: uploadedUrl } });
      const modelMesh = result?.data?.model_mesh as { url?: string } | undefined;
      const glbUrl = typeof modelMesh?.url === "string" ? modelMesh.url : "";
      if (!glbUrl) {
        throw new Error(`Fal.ai (${modelId}) không trả về tệp .glb.`);
      }
      const glbRes = await fetch(glbUrl);
      if (!glbRes.ok) throw new Error(`Không tải được .glb từ Fal.ai (HTTP ${glbRes.status}).`);
      const rawGlbBuf = Buffer.from(await glbRes.arrayBuffer());
      const rawGlbPath = path.join(dir, `${id}.raw.glb`);
      const finalGlbName = `${id}.glb`;
      const finalGlbPath = path.join(dir, finalGlbName);
      await fsp.writeFile(rawGlbPath, rawGlbBuf);

      const normalized = await runBlenderScript("normalize_glb.py", [rawGlbPath, finalGlbPath, "2.0", "25000"]);
      if (normalized && fs.existsSync(finalGlbPath)) {
        await fsp.rm(rawGlbPath, { force: true }).catch(() => undefined);
      } else {
        await fsp.rename(rawGlbPath, finalGlbPath);
      }
      const stat = await fsp.stat(finalGlbPath);
      glbFile = finalGlbName;
      totalBytes += stat.size;
      mode = "glb_3d";
      effectiveEngine = requestedEngine === "fal_hunyuan3d" ? "fal_hunyuan3d" : "fal_trellis";
    } else if (requestedEngine === "blender_standee" || requestedEngine === "auto") {
      // Free local Blender 4.5 PBR standee .glb (uses Banana 3 / uploaded / URL image directly)
      const finalGlbName = `${id}.glb`;
      const finalGlbPath = path.join(dir, finalGlbName);
      const built = await runBlenderScript("image_to_glb_blender.py", [previewAbsPath, finalGlbPath, "2.0", "0.06"], 60_000);
      if (built && fs.existsSync(finalGlbPath)) {
        const stat = await fsp.stat(finalGlbPath);
        glbFile = finalGlbName;
        totalBytes += stat.size;
        mode = "glb_3d";
        effectiveEngine = "blender_standee";
      } else {
        mode = "cutout_25d";
        effectiveEngine = "cutout_25d";
      }
    }
  }

  const item: DocStudioLibraryAsset = {
    id,
    name: input.name.trim().slice(0, 80) || id,
    category,
    mode,
    previewFile,
    previewUrl: `/api/doc-studio/assets/file?name=${encodeURIComponent(previewFile)}`,
    ...(glbFile ? { glbFile } : {}),
    sourceType: input.sourceType,
    ...(input.imagePrompt ? { sourcePrompt: input.imagePrompt.slice(0, 500) } : {}),
    ...(input.imageUrl ? { sourceImageUrl: input.imageUrl.slice(0, 800) } : {}),
    engine: effectiveEngine,
    sizeBytes: totalBytes,
    createdAt: new Date().toISOString(),
  };

  const existing = await listLibraryAssets(ownerId);
  await saveLibraryAssets(ownerId, [item, ...existing.filter((x) => x.id !== item.id)]);
  return item;
}
