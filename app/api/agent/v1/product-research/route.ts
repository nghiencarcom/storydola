import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "../../../../lib/auth-server";
import { applyAgentResearchResults } from "../../../../lib/product-research-service";
import {
  getLatestPendingResearchJob,
  getProductResearchJob,
  listPresenterProfiles,
  listProductResearchJobs,
} from "../../../../lib/product-research-storage";
import { salesVideoHookStyles, salesVideoTargetAudiences, salesVideoTemplates } from "../../../../lib/sales-video-templates";

export const runtime = "nodejs";

const productInputSchema = z.object({
  source: z.enum(["shopee_analytics", "tiktok_shop", "manual"]).default("shopee_analytics"),
  name: z.string().trim().min(1).max(240),
  productUrl: z.string().trim().max(2000).default(""),
  affiliateUrl: z.string().trim().max(2000).default(""),
  priceText: z.string().trim().max(120).default(""),
  salesMetric: z.string().trim().max(240).default(""),
  trendReason: z.string().trim().max(500).default(""),
  templateId: z.string().trim().max(80).default("general"),
  targetAudience: z.string().trim().max(80).default("general"),
  hookStyle: z.string().trim().max(80).default("pain"),
  facts: z.string().trim().max(1000).default(""),
  painPoint: z.string().trim().max(300).default(""),
  heroBenefit: z.string().trim().max(300).default(""),
  minorFlaw: z.string().trim().max(300).default(""),
  imageUrls: z.array(z.string().trim().max(2000)).max(5).default([]),
  imagesBase64: z.array(z.string().max(15_000_000)).max(5).default([]),
});

const submitSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["in_progress", "completed", "failed"]),
  agentNote: z.string().trim().max(2000).optional(),
  error: z.string().trim().max(1000).optional(),
  products: z.array(productInputSchema).max(20).optional(),
});

export async function GET(request: Request) {
  const userId = request.headers.get("x-storyai-user-id")?.trim() || await getCurrentUserId().catch(() => "");
  if (!userId) return NextResponse.json({ message: "Chưa xác thực người dùng StoryAI." }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const jobId = searchParams.get("jobId")?.trim() || "";

  const [allJobs, profiles] = await Promise.all([
    listProductResearchJobs(userId),
    listPresenterProfiles(userId),
  ]);

  const targetJob = jobId
    ? await getProductResearchJob(userId, jobId)
    : await getLatestPendingResearchJob(userId);

  return NextResponse.json(
    {
      job: targetJob || null,
      pendingCount: allJobs.filter((item) => item.status === "pending" || item.status === "in_progress").length,
      presenterProfiles: profiles,
      templates: salesVideoTemplates.map(({ id, name }) => ({ id, name })),
      targetAudiences: salesVideoTargetAudiences.map(({ id, label, pronoun }) => ({ id, label, pronoun })),
      hookStyles: salesVideoHookStyles.map(({ id, label }) => ({ id, label })),
      guidePath: "prompts/product-research-agent-guide.md",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  const userId = request.headers.get("x-storyai-user-id")?.trim() || await getCurrentUserId().catch(() => "");
  if (!userId) return NextResponse.json({ message: "Chưa xác thực người dùng StoryAI." }, { status: 401 });

  const parsed = submitSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "Dữ liệu kết quả research không đúng định dạng." }, { status: 400 });
  }

  const job = await getProductResearchJob(userId, parsed.data.id);
  if (!job) return NextResponse.json({ message: "Không tìm thấy yêu cầu research với ID đã gửi." }, { status: 404 });

  if (parsed.data.status === "completed" && (!parsed.data.products || !parsed.data.products.length)) {
    return NextResponse.json({ message: "Cần ít nhất 1 sản phẩm khi đánh dấu hoàn thành research." }, { status: 400 });
  }

  const { job: updated, imageWarnings } = await applyAgentResearchResults(
    userId,
    job,
    parsed.data,
    request.signal,
  );

  return NextResponse.json({ ok: true, job: updated, imageWarnings });
}
