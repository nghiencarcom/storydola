import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { getPresenterProfile, presenterImagePath } from "../../../../../lib/product-research-storage";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const { id } = await context.params;
  const profile = await getPresenterProfile(userId, id);
  if (!profile) return NextResponse.json({ message: "Không tìm thấy hồ sơ." }, { status: 404 });

  try {
    const bytes = await readFile(presenterImagePath(userId, id));
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ message: "Không tìm thấy ảnh nhân vật." }, { status: 404 });
  }
}
