import { NextResponse } from "next/server";
import { z } from "zod";
import { enrichProductImagesToTarget, TARGET_PRODUCT_IMAGES } from "../../../../lib/product-research-service";
import {
  deleteProductResearchJob,
  getProductResearchJob,
  saveProductResearchJob,
  saveResearchProductImage,
  swapResearchProductPrimaryImage,
} from "../../../../lib/product-research-storage";
import { salesVideoWorkerId } from "../../../../lib/sales-video-runtime";
import { listSalesVideoProjects, type SalesVideoProject } from "../../../../lib/sales-video-storage";
import {
  salesVideoHookStyles,
  salesVideoImageLimit,
  salesVideoTargetAudiences,
  salesVideoTemplates,
} from "../../../../lib/sales-video-templates";

export const runtime = "nodejs";

const patchSchema = z.object({
  status: z.enum(["pending", "in_progress", "completed", "failed"]).optional(),
  productId: z.string().uuid().optional(),
  setPrimaryImageIndex: z.number().int().min(1).max(4).optional(),
  fetchMoreImages: z.boolean().optional(),
  productUpdate: z.object({
    name: z.string().trim().min(1).max(240).optional(),
    productUrl: z.string().trim().max(2000).optional(),
    affiliateUrl: z.string().trim().max(2000).optional(),
    priceText: z.string().trim().max(120).optional(),
    salesMetric: z.string().trim().max(240).optional(),
    trendReason: z.string().trim().max(500).optional(),
    templateId: z.string().trim().max(80).optional(),
    targetAudience: z.string().trim().max(80).optional(),
    hookStyle: z.string().trim().max(80).optional(),
    facts: z.string().trim().max(1000).optional(),
    painPoint: z.string().trim().max(300).optional(),
    heroBenefit: z.string().trim().max(300).optional(),
    minorFlaw: z.string().trim().max(300).optional(),
  }).optional(),
});

export async function GET(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const { jobId } = await context.params;
  const job = await getProductResearchJob(userId, jobId);
  if (!job) return NextResponse.json({ message: "Không tìm thấy yêu cầu research." }, { status: 404 });

  const linkedIds = new Set(job.products.map((item) => item.salesVideoProjectId).filter((v): v is string => Boolean(v)));
  const allSales = linkedIds.size ? await listSalesVideoProjects(userId, salesVideoWorkerId) : [];
  const salesVideos: Record<string, SalesVideoProject> = {};
  for (const project of allSales) {
    if (linkedIds.has(project.id)) salesVideos[project.id] = project;
  }

  return NextResponse.json({ job, salesVideos }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const { jobId } = await context.params;
  const job = await getProductResearchJob(userId, jobId);
  if (!job) return NextResponse.json({ message: "Không tìm thấy yêu cầu research." }, { status: 404 });

  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (!form) return NextResponse.json({ message: "Không đọc được dữ liệu tải lên." }, { status: 400 });
    const productId = typeof form.get("productId") === "string" ? String(form.get("productId")).trim() : "";
    const imageEntry = form.get("image");
    const indexRaw = Number(form.get("index") ?? 0);
    const index = Number.isInteger(indexRaw) && indexRaw >= 0 && indexRaw < 5 ? indexRaw : 0;
    const imageFile = imageEntry instanceof File ? imageEntry : undefined;

    const targetIdx = job.products.findIndex((item) => item.id === productId);
    if (targetIdx < 0) return NextResponse.json({ message: "Không tìm thấy sản phẩm trong job." }, { status: 404 });
    if (!imageFile || !imageFile.size || imageFile.size > salesVideoImageLimit) {
      return NextResponse.json({ message: "Ảnh sản phẩm phải hợp lệ và tối đa 50 MB." }, { status: 400 });
    }

    try {
      const bytes = Buffer.from(await imageFile.arrayBuffer());
      await saveResearchProductImage(userId, jobId, productId, index, bytes);
      const nextProducts = job.products.map((item) =>
        item.id === productId
          ? {
              ...item,
              imageCount: Math.max(item.imageCount, index + 1),
              updatedAt: new Date().toISOString(),
            }
          : item,
      );
      const updated = { ...job, products: nextProducts, updatedAt: new Date().toISOString() };
      await saveProductResearchJob(userId, updated);
      return NextResponse.json({ ok: true, job: updated });
    } catch (cause) {
      return NextResponse.json({ message: cause instanceof Error ? cause.message : "Không lưu được ảnh." }, { status: 400 });
    }
  }

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "Dữ liệu cập nhật không hợp lệ." }, { status: 400 });
  }

  if (parsed.data.productId && parsed.data.setPrimaryImageIndex !== undefined) {
    const targetItem = job.products.find((item) => item.id === parsed.data.productId);
    if (!targetItem) {
      return NextResponse.json({ message: "Không tìm thấy sản phẩm trong job." }, { status: 404 });
    }
    if (parsed.data.setPrimaryImageIndex >= targetItem.imageCount) {
      return NextResponse.json({ message: "Vị trí ảnh chọn không hợp lệ." }, { status: 400 });
    }
    try {
      await swapResearchProductPrimaryImage(userId, jobId, targetItem.id, parsed.data.setPrimaryImageIndex);
      const now = new Date().toISOString();
      const swapIdx = parsed.data.setPrimaryImageIndex;
      const updated = {
        ...job,
        updatedAt: now,
        products: job.products.map((item) => {
          if (item.id !== targetItem.id) return item;
          const nextSourceUrls = [...item.sourceImageUrls];
          if (swapIdx < nextSourceUrls.length && nextSourceUrls.length > 0) {
            const prevZero = nextSourceUrls[0];
            nextSourceUrls[0] = nextSourceUrls[swapIdx];
            nextSourceUrls[swapIdx] = prevZero;
          }
          return {
            ...item,
            sourceImageUrls: nextSourceUrls,
            updatedAt: now,
          };
        }),
      };
      await saveProductResearchJob(userId, updated);
      return NextResponse.json({ ok: true, job: updated });
    } catch (cause) {
      return NextResponse.json(
        { message: cause instanceof Error ? cause.message : "Không đổi được ảnh chính." },
        { status: 400 },
      );
    }
  }

  if (parsed.data.productId && parsed.data.fetchMoreImages) {
    try {
      const { job: enrichedJob, addedCount } = await enrichProductImagesToTarget(
        userId,
        jobId,
        parsed.data.productId,
        TARGET_PRODUCT_IMAGES,
        request.signal,
      );
      return NextResponse.json({ ok: true, job: enrichedJob, addedCount });
    } catch (cause) {
      return NextResponse.json(
        { message: cause instanceof Error ? cause.message : "Không tìm thêm được ảnh sản phẩm." },
        { status: 400 },
      );
    }
  }

  const now = new Date().toISOString();
  let nextProducts = job.products;
  if (parsed.data.productId && parsed.data.productUpdate) {
    const upd = parsed.data.productUpdate;
    const validTemplate = upd.templateId && salesVideoTemplates.some((t) => t.id === upd.templateId) ? upd.templateId : undefined;
    const validAudience = upd.targetAudience && salesVideoTargetAudiences.some((a) => a.id === upd.targetAudience) ? upd.targetAudience : undefined;
    const validHook = upd.hookStyle && salesVideoHookStyles.some((h) => h.id === upd.hookStyle) ? upd.hookStyle : undefined;
    nextProducts = job.products.map((item) => {
      if (item.id !== parsed.data.productId) return item;
      return {
        ...item,
        ...(upd.name !== undefined ? { name: upd.name } : {}),
        ...(upd.productUrl !== undefined ? { productUrl: upd.productUrl } : {}),
        ...(upd.affiliateUrl !== undefined ? { affiliateUrl: upd.affiliateUrl } : {}),
        ...(upd.priceText !== undefined ? { priceText: upd.priceText } : {}),
        ...(upd.salesMetric !== undefined ? { salesMetric: upd.salesMetric } : {}),
        ...(upd.trendReason !== undefined ? { trendReason: upd.trendReason } : {}),
        ...(validTemplate ? { templateId: validTemplate } : {}),
        ...(validAudience ? { targetAudience: validAudience } : {}),
        ...(validHook ? { hookStyle: validHook } : {}),
        ...(upd.facts !== undefined ? { facts: upd.facts } : {}),
        ...(upd.painPoint !== undefined ? { painPoint: upd.painPoint } : {}),
        ...(upd.heroBenefit !== undefined ? { heroBenefit: upd.heroBenefit } : {}),
        ...(upd.minorFlaw !== undefined ? { minorFlaw: upd.minorFlaw } : {}),
        updatedAt: now,
      };
    });
  }

  const updated = {
    ...job,
    ...(parsed.data.status ? { status: parsed.data.status } : {}),
    products: nextProducts,
    updatedAt: now,
  };
  await saveProductResearchJob(userId, updated);
  return NextResponse.json({ ok: true, job: updated });
}

export async function DELETE(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const { jobId } = await context.params;
  try {
    const deleted = await deleteProductResearchJob(userId, jobId);
    if (!deleted) return NextResponse.json({ message: "Không tìm thấy job research." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ message: "ID job không hợp lệ." }, { status: 400 });
  }
}
