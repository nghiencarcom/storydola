import { NextResponse } from "next/server";
import { z } from "zod";
import { readMaiVideoAuthCookie } from "../../../../../lib/maivideo-auth-shared";
import { createSalesVideosFromResearchJob } from "../../../../../lib/product-research-service";
import { salesVideoLanguages, salesVideoRatios } from "../../../../../lib/sales-video-templates";

export const runtime = "nodejs";

const requestSchema = z.object({
  productIds: z.array(z.string().uuid()).min(1).max(15),
  presenterProfileId: z.string().uuid().optional(),
  model: z.string().trim().max(200).optional(),
  duration: z.number().int().min(5).max(60).optional(),
  ratio: z.enum(salesVideoRatios).optional(),
  language: z.enum(salesVideoLanguages).optional(),
  postProcessTextOverlayEnabled: z.boolean().optional(),
  videoFormat: z.enum(["ugc", "tvc"]).optional(),
  tvcStyle: z.string().trim().max(80).optional(),
  tvcVoiceMode: z.enum(["voiceover", "talent_dialogue"]).optional(),
  includePresenter: z.boolean().optional(),
});

export async function POST(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  const cookie = request.headers.get("cookie") || "";
  if (!userId || !readMaiVideoAuthCookie(cookie)) {
    return NextResponse.json({ message: "Vui lòng đăng nhập MaiVideo." }, { status: 401 });
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "Danh sách sản phẩm hoặc cấu hình video không hợp lệ." }, { status: 400 });
  }

  const { jobId } = await context.params;
  const result = await createSalesVideosFromResearchJob({
    userId,
    cookie,
    jobId,
    ...parsed.data,
  });

  if (result.status !== 200) {
    return NextResponse.json(
      { message: result.message || result.errors?.[0]?.message || "Không tạo được video bán hàng.", errors: result.errors, job: result.job },
      { status: result.status },
    );
  }

  return NextResponse.json(
    { ok: true, created: result.created, errors: result.errors, job: result.job },
    { status: 202 },
  );
}
