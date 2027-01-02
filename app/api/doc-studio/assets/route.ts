import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../lib/auth-server";
import { dataPath } from "../../../lib/data-directory";
import { slugifyDocStudio } from "../../../lib/doc-studio";
import { isFal3dConfigured, listLibraryAssets } from "../../../lib/doc-studio-3d-assets";

export const runtime = "nodejs";

const ROOT = dataPath("doc-studio");
const MAX_GLB_BYTES = 25 * 1024 * 1024;
const MAX_IMG_BYTES = 10 * 1024 * 1024;
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function userAssetsDir(ownerId: string): string {
  const hash = createHash("sha256").update(ownerId).digest("hex");
  return path.join(ROOT, hash, "assets");
}

type BuiltInCatalogItem = {
  id: string;
  labelVi: string;
  labelEn: string;
  glb: string;
  manifest?: string;
  sizeBytes?: number;
};

export async function GET() {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);

  let builtInGlbs: BuiltInCatalogItem[] = [];
  try {
    const catalogPath = path.join(process.cwd(), "assets", "3d", "catalog.json");
    if (fs.existsSync(catalogPath)) {
      const parsed = JSON.parse(await fsp.readFile(catalogPath, "utf8")) as { items?: BuiltInCatalogItem[] };
      builtInGlbs = Array.isArray(parsed.items) ? parsed.items : [];
    }
  } catch {
    builtInGlbs = [];
  }

  const dir = userAssetsDir(owner);
  const userGlbs: Array<{ id: string; name: string; sizeBytes: number }> = [];
  const userImages: Array<{ id: string; name: string; sizeBytes: number }> = [];
  try {
    const entries = await fsp.readdir(dir);
    for (const entry of entries) {
      const full = path.join(dir, entry);
      const stat = await fsp.stat(full).catch(() => null);
      if (!stat || !stat.isFile()) continue;
      const ext = path.extname(entry).toLowerCase();
      if (ext === ".glb") {
        userGlbs.push({ id: `user:${entry}`, name: entry, sizeBytes: stat.size });
      } else if (IMAGE_EXTS.has(ext)) {
        userImages.push({ id: `user:${entry}`, name: entry, sizeBytes: stat.size });
      }
    }
  } catch {
    // User has not uploaded any assets yet
  }

  const libraryItems = await listLibraryAssets(owner);
  return respond({
    builtInGlbs,
    userGlbs,
    userImages,
    libraryItems,
    falConfigured: isFal3dConfigured(),
  });
}

export async function POST(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);

  const form = await request.formData().catch(() => null);
  if (!form) return respond({ message: "Dữ liệu tải lên không hợp lệ." }, 400);

  const file = form.get("file");
  const kind = String(form.get("kind") || "").toLowerCase();
  if (!(file instanceof File)) return respond({ message: "Thiếu tệp tải lên." }, 400);

  const origExt = path.extname(file.name || "").toLowerCase();
  if (kind === "glb") {
    if (origExt !== ".glb") return respond({ message: "Chỉ hỗ trợ định dạng .glb." }, 400);
    if (file.size > MAX_GLB_BYTES) return respond({ message: "Tệp .glb vượt quá 25 MB." }, 400);
  } else if (kind === "image") {
    if (!IMAGE_EXTS.has(origExt)) return respond({ message: "Chỉ hỗ trợ ảnh .png, .jpg, .jpeg, .webp." }, 400);
    if (file.size > MAX_IMG_BYTES) return respond({ message: "Ảnh vượt quá 10 MB." }, 400);
  } else {
    return respond({ message: "Loại tài sản không hợp lệ." }, 400);
  }

  const baseRaw = path.basename(file.name || "asset", origExt);
  const safeBase = slugifyDocStudio(baseRaw) || `asset-${Date.now()}`;
  const dir = userAssetsDir(owner);
  await fsp.mkdir(dir, { recursive: true });

  let filename = `${safeBase}${origExt}`;
  for (let n = 2; fs.existsSync(path.join(dir, filename)); n += 1) {
    filename = `${safeBase}-${n}${origExt}`;
  }

  const buf = Buffer.from(await file.arrayBuffer());
  await fsp.writeFile(path.join(dir, filename), buf);

  return respond({
    asset: {
      id: `user:${filename}`,
      name: filename,
      kind,
      sizeBytes: buf.byteLength,
    },
  }, 201);
}
