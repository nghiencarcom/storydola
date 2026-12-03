import { randomUUID } from "node:crypto";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { getCodingAgentCliStatuses } from "../../../lib/coding-agent-cli";
import {
  listPresenterProfiles,
  listProductResearchJobs,
  saveProductResearchJob,
  type ProductResearchJob,
} from "../../../lib/product-research-storage";
import { runProductResearchWithCodeAgent } from "../../../lib/product-research-worker";
import { salesVideoWorkerId } from "../../../lib/sales-video-runtime";
import { listSalesVideoProjects, type SalesVideoProject } from "../../../lib/sales-video-storage";
import { salesVideoLanguages, salesVideoRatios } from "../../../lib/sales-video-templates";
import { resolveConfiguredCodingAgent } from "../../../lib/script-provider";

export const runtime = "nodejs";

const DEFAULT_SHOPEE_URL = "https://www.shopeeanalytics.com/vn/search/trends?time=7d&cat=100017";
const DEFAULT_TIKTOK_URL = "https://shop.tiktok.com";

const createJobSchema = z.object({
  title: z.string().trim().max(160).optional(),
  sources: z.array(z.enum(["shopee_analytics", "tiktok_shop"])).min(1).default(["shopee_analytics", "tiktok_shop"]),
  shopeeUrl: z.string().trim().max(2000).optional(),
  tiktokUrl: z.string().trim().max(2000).optional(),
  categoryHint: z.string().trim().max(200).default(""),
  maxProducts: z.number().int().min(1).max(20).default(5),
  criteria: z.string().trim().max(2000).default(""),
  presenterProfileId: z.string().uuid().optional(),
  runImmediately: z.boolean().default(true),
  defaultVideoSettings: z.object({
    ratio: z.enum(salesVideoRatios).default("9:16"),
    duration: z.number().int().min(5).max(60).default(15),
    language: z.enum(salesVideoLanguages).default("Tiếng Việt"),
    model: z.string().trim().max(200).default("maivideo:seedance-2.0-fast"),
    postProcessTextOverlayEnabled: z.boolean().default(true),
  }).optional(),
});

function safeHttpsOrDefault(value: string | undefined, fallback: string) {
  const trimmed = (value || "").trim();
  if (!trimmed) return fallback;
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new Error("URL nguồn research phải là địa chỉ HTTPS hợp lệ.");
  }
  return parsed.toString();
}

function linkedSalesVideosMap(projects: SalesVideoProject[]) {
  const map: Record<string, SalesVideoProject> = {};
  for (const project of projects) {
    if (project.details?.researchJobId || project.details?.researchProductId) {
      map[project.id] = project;
    }
  }
  return map;
}

async function resolveActiveCodingAgentSummary(userId: string) {
  const [resolved, statuses] = await Promise.all([
    resolveConfiguredCodingAgent(userId).catch(() => undefined),
    getCodingAgentCliStatuses({ includeModels: false }).catch(() => []),
  ]);
  if (!resolved) return null;
  const matched = statuses.find((item) => item.id === resolved.agent);
  if (!matched?.available) return null;
  return {
    id: matched.id,
    label: matched.label,
    model: resolved.model || "",
    quality: resolved.quality,
    speed: resolved.speed,
    available: true,
  };
}

export async function GET(request: Request) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const [jobs, profiles, salesProjects, codingAgent] = await Promise.all([
    listProductResearchJobs(userId),
    listPresenterProfiles(userId),
    listSalesVideoProjects(userId, salesVideoWorkerId),
    resolveActiveCodingAgentSummary(userId),
  ]);

  return NextResponse.json(
    {
      jobs,
      profiles,
      salesVideos: linkedSalesVideosMap(salesProjects),
      codingAgent,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const parsed = createJobSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "Cấu hình yêu cầu research không hợp lệ." }, { status: 400 });
  }

  let shopeeUrl: string;
  let tiktokUrl: string;
  try {
    shopeeUrl = safeHttpsOrDefault(parsed.data.shopeeUrl, DEFAULT_SHOPEE_URL);
    tiktokUrl = safeHttpsOrDefault(parsed.data.tiktokUrl, DEFAULT_TIKTOK_URL);
  } catch (cause) {
    return NextResponse.json({ message: cause instanceof Error ? cause.message : "URL không hợp lệ." }, { status: 400 });
  }

  const runImmediately = parsed.data.runImmediately;
  let codingAgentLabel: string | undefined;
  if (runImmediately) {
    const activeAgent = await resolveActiveCodingAgentSummary(userId);
    if (!activeAgent) {
      return NextResponse.json(
        {
          message: "Chưa có Code Agent CLI (Codex / Claude Code / Antigravity) khả dụng trong Cài đặt (/settings).",
        },
        { status: 503 },
      );
    }
    codingAgentLabel = activeAgent.model ? `${activeAgent.id} · ${activeAgent.model}` : activeAgent.id;
  }

  const now = new Date().toISOString();
  const title = parsed.data.title
    || (parsed.data.categoryHint
      ? `Research ${parsed.data.categoryHint}`
      : `Research SP bán chạy · ${new Date().toLocaleDateString("vi-VN")}`);

  const job: ProductResearchJob = {
    id: randomUUID(),
    title: title.slice(0, 160),
    status: runImmediately ? "in_progress" : "pending",
    ...(runImmediately ? { phase: "crawling" as const, codingAgent: codingAgentLabel } : {}),
    config: {
      sources: [...new Set(parsed.data.sources)],
      shopeeUrl,
      tiktokUrl,
      categoryHint: parsed.data.categoryHint,
      maxProducts: parsed.data.maxProducts,
      criteria: parsed.data.criteria,
      ...(parsed.data.presenterProfileId ? { presenterProfileId: parsed.data.presenterProfileId } : {}),
      defaultVideoSettings: {
        ratio: parsed.data.defaultVideoSettings?.ratio || "9:16",
        duration: parsed.data.defaultVideoSettings?.duration || 15,
        language: parsed.data.defaultVideoSettings?.language || "Tiếng Việt",
        model: parsed.data.defaultVideoSettings?.model || "maivideo:seedance-2.0-fast",
        postProcessTextOverlayEnabled: parsed.data.defaultVideoSettings?.postProcessTextOverlayEnabled ?? true,
      },
    },
    products: [],
    createdAt: now,
    updatedAt: now,
  };

  await saveProductResearchJob(userId, job);

  if (runImmediately) {
    after(async () => {
      await runProductResearchWithCodeAgent({ userId, jobId: job.id });
    });
  }

  return NextResponse.json({ ok: true, job }, { status: runImmediately ? 202 : 201 });
}
