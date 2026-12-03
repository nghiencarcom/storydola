import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { POST as createSalesUgcVideo } from "../api/sales-video/ugc/route";
import {
  getPresenterProfile,
  getProductResearchJob,
  listPresenterProfiles,
  presenterImagePath,
  researchProductImagePath,
  saveProductResearchJob,
  saveResearchProductImage,
  type ProductResearchItem,
  type ProductResearchJob,
} from "./product-research-storage";
import { downloadPublicImageBuffer } from "./public-product-page";
import { salesVideoHookStyles, salesVideoTargetAudiences, salesVideoTemplates } from "./sales-video-templates";
import type { SalesVideoProject } from "./sales-video-storage";

const DEFAULT_MODEL_FALLBACK = "maivideo:seedance-2.0-fast";

export type AgentResearchProductInput = {
  source?: "shopee_analytics" | "tiktok_shop" | "manual";
  name: string;
  productUrl?: string;
  affiliateUrl?: string;
  priceText?: string;
  salesMetric?: string;
  trendReason?: string;
  templateId?: string;
  targetAudience?: string;
  hookStyle?: string;
  facts?: string;
  painPoint?: string;
  heroBenefit?: string;
  minorFlaw?: string;
  imageUrls?: string[];
  imageFallbackUrls?: string[];
  imagesBase64?: string[];
};

function decodeBase64Image(raw: string): Buffer {
  const match = raw.trim().match(/^data:image\/[a-z0-9.+-]+;base64,(.+)$/i);
  const b64 = match ? match[1] : raw.trim();
  const buf = Buffer.from(b64, "base64");
  if (!buf.length) throw new Error("Empty base64 image");
  return buf;
}

export async function applyAgentResearchResults(
  userId: string,
  job: ProductResearchJob,
  input: {
    status: "in_progress" | "completed" | "failed";
    agentNote?: string;
    error?: string;
    products?: AgentResearchProductInput[];
  },
  signal: AbortSignal,
): Promise<{ job: ProductResearchJob; imageWarnings: string[] }> {
  const now = new Date().toISOString();
  const imageWarnings: string[] = [];

  if (input.status === "in_progress") {
    const updated: ProductResearchJob = {
      ...job,
      status: "in_progress",
      ...(input.agentNote !== undefined ? { agentNote: input.agentNote } : {}),
      updatedAt: now,
    };
    await saveProductResearchJob(userId, updated);
    return { job: updated, imageWarnings };
  }

  if (input.status === "failed") {
    const updated: ProductResearchJob = {
      ...job,
      status: "failed",
      error: input.error || "Agent không thể hoàn thành research.",
      ...(input.agentNote !== undefined ? { agentNote: input.agentNote } : {}),
      updatedAt: now,
    };
    await saveProductResearchJob(userId, updated);
    return { job: updated, imageWarnings };
  }

  const validTemplates = new Set<string>(salesVideoTemplates.map((item) => item.id));
  const validAudiences = new Set<string>(salesVideoTargetAudiences.map((item) => item.id));
  const validHooks = new Set<string>(salesVideoHookStyles.map((item) => item.id));

  const incoming = Array.isArray(input.products) ? input.products : [];
  const items: ProductResearchItem[] = [];

  for (const product of incoming) {
    const productId = randomUUID();
    const savedCount = { value: 0 };
    const sourceUrls = Array.isArray(product.imageUrls)
      ? product.imageUrls.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 5)
      : [];
    const fallbackUrls = Array.isArray(product.imageFallbackUrls)
      ? product.imageFallbackUrls.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 5)
      : [];
    const base64Images = Array.isArray(product.imagesBase64)
      ? product.imagesBase64.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 5)
      : [];

    for (const rawBase64 of base64Images) {
      if (savedCount.value >= 5) break;
      try {
        const bytes = decodeBase64Image(rawBase64);
        await saveResearchProductImage(userId, job.id, productId, savedCount.value, bytes);
        savedCount.value += 1;
      } catch (err) {
        imageWarnings.push(`${product.name}: ảnh base64 không hợp lệ (${err instanceof Error ? err.message : "lỗi"})`);
      }
    }

    for (const imageUrl of sourceUrls) {
      if (savedCount.value >= 5) break;
      try {
        const bytes = await downloadPublicImageBuffer(imageUrl, signal);
        await saveResearchProductImage(userId, job.id, productId, savedCount.value, bytes);
        savedCount.value += 1;
      } catch (err) {
        imageWarnings.push(`${product.name}: không tải được ảnh ${imageUrl.slice(0, 80)} (${err instanceof Error ? err.message : "lỗi"})`);
      }
    }

    if (savedCount.value === 0 && fallbackUrls.length > 0) {
      for (const fallbackUrl of fallbackUrls) {
        try {
          const bytes = await downloadPublicImageBuffer(fallbackUrl, signal);
          await saveResearchProductImage(userId, job.id, productId, savedCount.value, bytes);
          savedCount.value += 1;
          break;
        } catch {
          // Try next fallback mirror URL.
        }
      }
    }

    items.push({
      id: productId,
      source: product.source || "shopee_analytics",
      name: product.name.trim().slice(0, 240),
      productUrl: (product.productUrl || "").trim().slice(0, 2000),
      affiliateUrl: (product.affiliateUrl || product.productUrl || "").trim().slice(0, 2000),
      priceText: (product.priceText || "").trim().slice(0, 120),
      salesMetric: (product.salesMetric || "").trim().slice(0, 240),
      trendReason: (product.trendReason || "").trim().slice(0, 500),
      templateId: product.templateId && validTemplates.has(product.templateId) ? product.templateId : "general",
      targetAudience: product.targetAudience && validAudiences.has(product.targetAudience) ? product.targetAudience : "general",
      hookStyle: product.hookStyle && validHooks.has(product.hookStyle) ? product.hookStyle : "pain",
      facts: (product.facts || "").trim().slice(0, 1000),
      painPoint: (product.painPoint || "").trim().slice(0, 300),
      heroBenefit: (product.heroBenefit || "").trim().slice(0, 300),
      minorFlaw: (product.minorFlaw || "").trim().slice(0, 300),
      imageCount: savedCount.value,
      sourceImageUrls: sourceUrls,
      approvalStatus: "pending",
      createdAt: now,
      updatedAt: now,
    });
  }

  const updated: ProductResearchJob = {
    ...job,
    status: "completed",
    error: undefined,
    ...(input.agentNote !== undefined ? { agentNote: input.agentNote } : {}),
    products: items,
    updatedAt: now,
    completedAt: now,
  };
  await saveProductResearchJob(userId, updated);
  return { job: updated, imageWarnings };
}

export async function createSalesVideosFromResearchJob(input: {
  userId: string;
  cookie: string;
  jobId: string;
  productIds: string[];
  presenterProfileId?: string;
  model?: string;
  duration?: number;
  ratio?: "9:16" | "16:9";
  language?: string;
  postProcessTextOverlayEnabled?: boolean;
}) {
  const job = await getProductResearchJob(input.userId, input.jobId);
  if (!job) {
    return { status: 404 as const, message: "Không tìm thấy yêu cầu research." };
  }

  const profiles = await listPresenterProfiles(input.userId);
  const chosenProfile = (input.presenterProfileId
    ? await getPresenterProfile(input.userId, input.presenterProfileId)
    : undefined)
    || (job.config.presenterProfileId ? profiles.find((item) => item.id === job.config.presenterProfileId) : undefined)
    || profiles.find((item) => item.isDefault)
    || profiles[0];

  if (!chosenProfile) {
    return {
      status: 400 as const,
      message: "Bạn chưa tải ảnh nhân vật Affiliate. Hãy upload ảnh nhân vật ở mục Hồ sơ nhân vật trước khi tạo video.",
    };
  }

  let presenterBytes: Buffer;
  try {
    presenterBytes = await readFile(presenterImagePath(input.userId, chosenProfile.id));
  } catch {
    return {
      status: 400 as const,
      message: "Không đọc được file ảnh nhân vật đã lưu. Hãy tải lại ảnh nhân vật.",
    };
  }

  const defaults = job.config.defaultVideoSettings;
  const model = (input.model || defaults.model || DEFAULT_MODEL_FALLBACK).trim();
  const duration = input.duration || defaults.duration || 15;
  const ratio = input.ratio || defaults.ratio || "9:16";
  const language = input.language || defaults.language || "Tiếng Việt";
  const overlayEnabled = input.postProcessTextOverlayEnabled ?? defaults.postProcessTextOverlayEnabled ?? true;

  const targetIds = new Set(input.productIds);
  const selectedProducts = job.products.filter((item) => targetIds.has(item.id));
  if (!selectedProducts.length) {
    return { status: 400 as const, message: "Hãy chọn ít nhất 1 sản phẩm để tạo video." };
  }

  const created: Array<{ productId: string; salesVideoProject: SalesVideoProject }> = [];
  const errors: Array<{ productId: string; name: string; message: string }> = [];
  const updatedProducts = [...job.products];

  for (const item of selectedProducts) {
    if (item.imageCount < 1) {
      errors.push({ productId: item.id, name: item.name, message: "Sản phẩm chưa có ảnh để tạo video." });
      continue;
    }

    const productBuffers: Buffer[] = [];
    for (let idx = 0; idx < Math.min(item.imageCount, 5); idx++) {
      try {
        productBuffers.push(await readFile(researchProductImagePath(input.userId, job.id, item.id, idx)));
      } catch {
        // Ignore missing secondary image.
      }
    }
    if (!productBuffers.length) {
      errors.push({ productId: item.id, name: item.name, message: "Không đọc được ảnh sản phẩm đã lưu." });
      continue;
    }

    const form = new FormData();
    form.set("template", item.templateId || "general");
    form.set("title", item.name.slice(0, 120));
    form.set("product", item.name);
    form.set("productFacts", item.facts || "");
    if (item.productUrl && /^https:\/\//i.test(item.productUrl)) {
      form.set("productUrl", item.productUrl);
    }
    form.set("painPoint", item.painPoint || "");
    form.set("heroBenefit", item.heroBenefit || "");
    form.set("minorFlaw", item.minorFlaw || "");
    form.set("targetAudience", item.targetAudience || chosenProfile.targetAudience || "general");
    form.set("hookStyle", item.hookStyle || chosenProfile.hookStyle || "pain");
    form.set("language", language);
    form.set("ratio", ratio);
    form.set("duration", String(duration));
    form.set("model", model);
    form.set("postProcessTextOverlayEnabled", overlayEnabled ? "1" : "0");
    form.set("researchJobId", job.id);
    form.set("researchProductId", item.id);

    form.set("presenter", new File([new Uint8Array(presenterBytes)], "presenter.webp", { type: "image/webp" }));
    form.set("primaryProductImage", new File([new Uint8Array(productBuffers[0])], "product-1.webp", { type: "image/webp" }));
    for (let idx = 1; idx < productBuffers.length; idx++) {
      form.append("additionalProductImage", new File([new Uint8Array(productBuffers[idx])], `product-${idx + 1}.webp`, { type: "image/webp" }));
    }

    try {
      const syntheticRequest = new Request("http://127.0.0.1:3012/api/sales-video/ugc", {
        method: "POST",
        headers: {
          "x-storyai-user-id": input.userId,
          cookie: input.cookie,
        },
        body: form,
      });
      const response: NextResponse = await createSalesUgcVideo(syntheticRequest);
      const payload = (await response.json().catch(() => ({}))) as { project?: SalesVideoProject; message?: string };
      if (!response.ok || !payload.project) {
        errors.push({
          productId: item.id,
          name: item.name,
          message: payload.message || `Không tạo được video (HTTP ${response.status}).`,
        });
        continue;
      }

      created.push({ productId: item.id, salesVideoProject: payload.project });
      const idxInJob = updatedProducts.findIndex((p) => p.id === item.id);
      if (idxInJob >= 0) {
        updatedProducts[idxInJob] = {
          ...updatedProducts[idxInJob],
          salesVideoProjectId: payload.project.id,
          updatedAt: new Date().toISOString(),
        };
      }
    } catch (cause) {
      errors.push({
        productId: item.id,
        name: item.name,
        message: cause instanceof Error ? cause.message : "Lỗi khi đẩy sản phẩm sang /sales-video.",
      });
    }
  }

  const nextJob: ProductResearchJob = {
    ...job,
    products: updatedProducts,
    updatedAt: new Date().toISOString(),
  };
  await saveProductResearchJob(input.userId, nextJob);

  return {
    status: created.length ? (200 as const) : (400 as const),
    ok: created.length > 0,
    created,
    errors,
    job: nextJob,
  };
}
