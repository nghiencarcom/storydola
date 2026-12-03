import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "../../../../../lib/auth-server";
import { readMaiVideoAuthCookie } from "../../../../../lib/maivideo-auth-shared";
import { createSalesVideosFromResearchJob } from "../../../../../lib/product-research-service";
import { salesVideoLanguages, salesVideoRatios } from "../../../../../lib/sales-video-templates";

export const runtime = "nodejs";

const requestSchema = z.object({
  jobId: z.string().uuid(),
  productIds: z.array(z.string().uuid()).min(1).max(15),
  presenterProfileId: z.string().uuid().optional(),
  model: z.string().trim().max(200).optional(),
  duration: z.number().int().min(5).max(60).optional(),
  ratio: z.enum(salesVideoRatios).optional(),
  language: z.enum(salesVideoLanguages).optional(),
  postProcessTextOverlayEnabled: z.boolean().optional(),
});

export async function POST(request: Request) {
  const userId = request.headers.get("x-storyai-user-id")?.trim() || await getCurrentUserId().catch(() => "");
  const cookie = request.headers.get("cookie") || "";
  if (!userId || !readMaiVideoAuthCookie(cookie)) {
    return NextResponse.json({ message: "Phiên MaiVideo chưa sẵn sàng hoặc đã hết hạn." }, { status: 401 });
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "Tham số tạo video từ research không hợp lệ." }, { status: 400 });
  }

  const result = await createSalesVideosFromResearchJob({
    userId,
    cookie,
    ...parsed.data,
  });

  if (result.status !== 200) {
    return NextResponse.json(
      { message: result.message || result.errors?.[0]?.message || "Không tạo được video bán hàng.", errors: result.errors, job: result.job },
      { status: result.status },
    );
  }

  return NextResponse.json({
    ok: true,
    created: result.created.map((item) => ({
      productId: item.productId,
      salesVideoId: item.salesVideoProject.id,
      status: item.salesVideoProject.status,
      phase: item.salesVideoProject.phase,
    })),
    errors: result.errors,
  });
}
