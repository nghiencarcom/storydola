import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { researchJobImagesDirectory } from "../../../../../../lib/product-research-storage";

export const runtime = "nodejs";

const safeFilePattern = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-([0-4])\.webp$/i;

export async function GET(request: Request, context: { params: Promise<{ jobId: string; file: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const { jobId, file } = await context.params;
  if (!safeFilePattern.test(file)) {
    return NextResponse.json({ message: "Tên tệp ảnh không hợp lệ." }, { status: 400 });
  }

  try {
    const root = path.resolve(researchJobImagesDirectory(userId, jobId));
    const resolved = path.resolve(root, file);
    if (!resolved.startsWith(`${root}${path.sep}`)) {
      return NextResponse.json({ message: "Không có quyền truy cập ảnh này." }, { status: 403 });
    }
    const bytes = await readFile(resolved);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ message: "Không tìm thấy ảnh sản phẩm." }, { status: 404 });
  }
}
