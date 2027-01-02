import path from "node:path";
import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../../lib/auth-server";
import {
  buildLibraryAssetFromImage,
  deleteLibraryAsset,
  type DocStudio3dEngine,
  type DocStudioAssetCategory,
} from "../../../../lib/doc-studio-3d-assets";

export const runtime = "nodejs";

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function normalizeCategory(raw: unknown): DocStudioAssetCategory {
  const s = String(raw || "").toLowerCase();
  if (s === "prop" || s === "environment") return s;
  return "character";
}

function normalizeEngine(raw: unknown): DocStudio3dEngine {
  const s = String(raw || "").toLowerCase();
  if (s === "blender_standee" || s === "cutout_25d" || s === "fal_trellis" || s === "fal_hunyuan3d") {
    return s;
  }
  return "auto";
}

export async function POST(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ ok: false, message: "Vui lòng đăng nhập lại." }, 401);

  try {
    const contentType = (request.headers.get("content-type") || "").toLowerCase();

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return respond({ ok: false, message: "Thiếu tệp ảnh tải lên." }, 400);
      }
      const name = String(form.get("name") || path.basename(file.name, path.extname(file.name)) || "asset").trim();
      const category = normalizeCategory(form.get("category"));
      const engine = normalizeEngine(form.get("engine"));
      const uploadBuffer = Buffer.from(await file.arrayBuffer());
      const uploadExt = path.extname(file.name || ".png").toLowerCase() || ".png";

      const item = await buildLibraryAssetFromImage(owner, {
        name,
        category,
        sourceType: "upload",
        uploadBuffer,
        uploadExt,
        engine,
      });
      return respond({ ok: true, item }, 201);
    }

    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return respond({ ok: false, message: "Dữ liệu yêu cầu không hợp lệ." }, 400);

    const sourceType = body.sourceType === "url" ? "url" : "ai";
    const name = String(body.name || "").trim() || (sourceType === "url" ? "web-asset" : "ai-asset");
    const category = normalizeCategory(body.category);
    const engine = normalizeEngine(body.engine);

    const item = await buildLibraryAssetFromImage(owner, {
      name,
      category,
      sourceType,
      imageUrl: typeof body.imageUrl === "string" ? body.imageUrl : undefined,
      imagePrompt: typeof body.imagePrompt === "string" ? body.imagePrompt : undefined,
      engine,
    });
    return respond({ ok: true, item }, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Không thể dựng tài sản 3D.";
    return respond({ ok: false, message }, 500);
  }
}

export async function DELETE(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ ok: false, message: "Vui lòng đăng nhập lại." }, 401);

  const id = new URL(request.url).searchParams.get("id") || "";
  if (!id) return respond({ ok: false, message: "Thiếu mã tài sản." }, 400);

  const deleted = await deleteLibraryAsset(owner, id);
  return respond({ ok: deleted }, deleted ? 200 : 404);
}
