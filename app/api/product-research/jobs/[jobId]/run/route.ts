import { after, NextResponse } from "next/server";
import { getProductResearchJob, saveProductResearchJob } from "../../../../../lib/product-research-storage";
import { runProductResearchWithCodeAgent } from "../../../../../lib/product-research-worker";
import { resolveConfiguredCodingAgent } from "../../../../../lib/script-provider";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const { jobId } = await context.params;
  const job = await getProductResearchJob(userId, jobId);
  if (!job) return NextResponse.json({ message: "Không tìm thấy đợt research." }, { status: 404 });

  const targetAgent = await resolveConfiguredCodingAgent(userId);
  if (!targetAgent) {
    return NextResponse.json(
      { message: "Chưa kết nối Code Agent CLI (Codex / Claude Code / Antigravity) trong Cài đặt (/settings)." },
      { status: 503 },
    );
  }

  const agentDisplay = targetAgent.model ? `${targetAgent.agent} · ${targetAgent.model}` : targetAgent.agent;
  const updated = {
    ...job,
    status: "in_progress" as const,
    phase: "crawling" as const,
    codingAgent: agentDisplay,
    error: undefined,
    updatedAt: new Date().toISOString(),
  };
  await saveProductResearchJob(userId, updated);

  after(async () => {
    await runProductResearchWithCodeAgent({ userId, jobId: job.id });
  });

  return NextResponse.json({ ok: true, job: updated }, { status: 202 });
}
