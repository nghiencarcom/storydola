import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../../lib/auth-server";
import { userDocStudioAssetsDir } from "../../../../lib/doc-studio-3d-assets";

export const runtime = "nodejs";

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".glb": "model/gltf-binary",
};

export async function GET(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) {
    return NextResponse.json({ message: "Vui lòng đăng nhập lại." }, { status: 401 });
  }

  const name = new URL(request.url).searchParams.get("name") || "";
  if (!name || path.basename(name) !== name || name.includes("..")) {
    return NextResponse.json({ message: "Tên tệp không hợp lệ." }, { status: 400 });
  }

  const ext = path.extname(name).toLowerCase();
  const contentType = MIME_BY_EXT[ext];
  if (!contentType) {
    return NextResponse.json({ message: "Định dạng tệp không được hỗ trợ." }, { status: 400 });
  }

  const target = path.join(userDocStudioAssetsDir(owner), name);
  if (!fs.existsSync(target)) {
    return NextResponse.json({ message: "Không tìm thấy tệp." }, { status: 404 });
  }

  const data = await fsp.readFile(target);
  return new NextResponse(data, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
