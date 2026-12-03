import { NextResponse } from "next/server";
import {
  deletePresenterProfile,
  getPresenterProfile,
  savePresenterProfile,
} from "../../../../lib/product-research-storage";
import { salesVideoHookStyles, salesVideoImageLimit, salesVideoTargetAudiences } from "../../../../lib/sales-video-templates";

export const runtime = "nodejs";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const { id } = await context.params;
  const existing = await getPresenterProfile(userId, id);
  if (!existing) return NextResponse.json({ message: "Không tìm thấy hồ sơ nhân vật." }, { status: 404 });

  const contentType = request.headers.get("content-type") || "";
  let name = existing.name;
  let targetAudience = existing.targetAudience;
  let hookStyle = existing.hookStyle;
  let notes = existing.notes;
  let isDefault = existing.isDefault;
  let rawBytes: Buffer | undefined;

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (!form) return NextResponse.json({ message: "Dữ liệu form không hợp lệ." }, { status: 400 });
    if (typeof form.get("name") === "string" && String(form.get("name")).trim()) {
      name = String(form.get("name")).trim().slice(0, 80);
    }
    if (typeof form.get("targetAudience") === "string") {
      const val = String(form.get("targetAudience")).trim();
      if (salesVideoTargetAudiences.some((a) => a.id === val)) targetAudience = val;
    }
    if (typeof form.get("hookStyle") === "string") {
      const val = String(form.get("hookStyle")).trim();
      if (salesVideoHookStyles.some((h) => h.id === val)) hookStyle = val;
    }
    if (typeof form.get("notes") === "string") {
      notes = String(form.get("notes")).trim().slice(0, 500);
    }
    if (form.get("isDefault") !== null) {
      isDefault = String(form.get("isDefault")) === "1" || String(form.get("isDefault")) === "true";
    }
    const img = form.get("image");
    if (img instanceof File && img.size > 0) {
      if (img.size > salesVideoImageLimit) return NextResponse.json({ message: "Ảnh tối đa 50 MB." }, { status: 400 });
      rawBytes = Buffer.from(await img.arrayBuffer());
    }
  } else {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if (typeof body.name === "string" && body.name.trim()) name = body.name.trim().slice(0, 80);
    if (typeof body.targetAudience === "string" && salesVideoTargetAudiences.some((a) => a.id === body.targetAudience)) {
      targetAudience = body.targetAudience;
    }
    if (typeof body.hookStyle === "string" && salesVideoHookStyles.some((h) => h.id === body.hookStyle)) {
      hookStyle = body.hookStyle;
    }
    if (typeof body.notes === "string") notes = body.notes.trim().slice(0, 500);
    if (typeof body.isDefault === "boolean") isDefault = body.isDefault;
  }

  try {
    const saved = await savePresenterProfile(
      userId,
      {
        ...existing,
        name,
        targetAudience,
        hookStyle,
        notes,
        isDefault,
        updatedAt: new Date().toISOString(),
      },
      rawBytes,
    );
    return NextResponse.json({ ok: true, profile: saved });
  } catch (cause) {
    return NextResponse.json({ message: cause instanceof Error ? cause.message : "Không cập nhật được hồ sơ." }, { status: 400 });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const { id } = await context.params;
  try {
    const deleted = await deletePresenterProfile(userId, id);
    if (!deleted) return NextResponse.json({ message: "Không tìm thấy hồ sơ nhân vật." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ message: "ID hồ sơ không hợp lệ." }, { status: 400 });
  }
}
