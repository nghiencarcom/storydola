import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  listPresenterProfiles,
  savePresenterProfile,
  type AffiliatePresenterProfile,
} from "../../../lib/product-research-storage";
import { salesVideoHookStyles, salesVideoImageLimit, salesVideoTargetAudiences } from "../../../lib/sales-video-templates";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });
  const profiles = await listPresenterProfiles(userId);
  return NextResponse.json({ profiles }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ message: "Không đọc được dữ liệu biểu mẫu." }, { status: 400 });

  const name = typeof form.get("name") === "string" ? String(form.get("name")).trim().slice(0, 80) : "";
  const targetAudienceRaw = typeof form.get("targetAudience") === "string" ? String(form.get("targetAudience")).trim() : "general";
  const hookStyleRaw = typeof form.get("hookStyle") === "string" ? String(form.get("hookStyle")).trim() : "pain";
  const notes = typeof form.get("notes") === "string" ? String(form.get("notes")).trim().slice(0, 500) : "";
  const isDefault = String(form.get("isDefault") || "") === "1" || String(form.get("isDefault") || "") === "true";
  const imageEntry = form.get("image");
  const imageFile = imageEntry instanceof File ? imageEntry : undefined;

  if (!name) {
    return NextResponse.json({ message: "Nhập tên hồ sơ nhân vật." }, { status: 400 });
  }
  if (!imageFile || !imageFile.size || imageFile.size > salesVideoImageLimit) {
    return NextResponse.json({ message: "Hãy tải ảnh nhân vật (JPG, PNG, WebP hoặc AVIF, tối đa 50 MB)." }, { status: 400 });
  }

  const targetAudience = salesVideoTargetAudiences.some((a) => a.id === targetAudienceRaw) ? targetAudienceRaw : "general";
  const hookStyle = salesVideoHookStyles.some((h) => h.id === hookStyleRaw) ? hookStyleRaw : "pain";
  const now = new Date().toISOString();
  const profile: AffiliatePresenterProfile = {
    id: randomUUID(),
    name,
    isDefault,
    targetAudience,
    hookStyle,
    notes,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const rawBytes = Buffer.from(await imageFile.arrayBuffer());
    const saved = await savePresenterProfile(userId, profile, rawBytes);
    return NextResponse.json({ ok: true, profile: saved }, { status: 201 });
  } catch (cause) {
    return NextResponse.json(
      { message: cause instanceof Error ? cause.message : "Không lưu được ảnh nhân vật." },
      { status: 400 },
    );
  }
}
