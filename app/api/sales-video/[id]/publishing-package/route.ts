import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../../lib/auth-server";
import { generateWithCodingAgent, getCodingAgentCliStatuses, type CodingAgent } from "../../../../lib/coding-agent-cli";
import { isCodingAgentId } from "../../../../lib/coding-agent-models";
import { getCodingAgentPreference } from "../../../../lib/coding-agent-preferences";
import { readMaiVideoAuthCookie } from "../../../../lib/maivideo-auth-shared";
import { buildSalesVideoPublishingPrompt, normalizeSalesVideoPublishingSet } from "../../../../lib/publishing-package";
import { salesVideoWorkerId } from "../../../../lib/sales-video-runtime";
import { getSalesVideoProject, saveSalesVideoProject, type SalesVideoPublishingSet } from "../../../../lib/sales-video-storage";
import { resolveConfiguredCodingAgent } from "../../../../lib/script-provider";

export const runtime = "nodejs";

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim() || await getCurrentUserId().catch(() => "");
  if (!userId || !readMaiVideoAuthCookie(request.headers.get("cookie") || "")) {
    return NextResponse.json({ message: "Vui lòng đăng nhập MaiVideo." }, { status: 401 });
  }

  const { id } = await context.params;
  const project = await getSalesVideoProject(userId, id, salesVideoWorkerId);
  if (!project || !project.details) {
    return NextResponse.json({ message: "Không tìm thấy video bán hàng hoặc dự án chưa có chi tiết kịch bản." }, { status: 404 });
  }

  const body = asRecord(await request.json().catch(() => ({})));
  const rawAgent = body.agent;
  if (rawAgent !== undefined && !isCodingAgentId(rawAgent)) {
    return NextResponse.json({ message: "Hãy chọn coding agent hợp lệ." }, { status: 400 });
  }
  const agent: CodingAgent | undefined = rawAgent;
  const savedPreference = await getCodingAgentPreference(userId).catch(() => undefined);

  let targetAgent;
  if (agent) {
    const statuses = await getCodingAgentCliStatuses({ includeModels: false }).catch(() => []);
    if (!statuses.some((item) => item.id === agent && item.available)) {
      return NextResponse.json({
        message: "Chưa tìm thấy Code Agent CLI đã chọn trên máy đang chạy StoryAI. Hãy kiểm tra trong Cài đặt.",
      }, { status: 503 });
    }
    targetAgent = savedPreference?.agent === agent
      ? savedPreference
      : { agent, model: "", quality: "auto" as const, speed: "standard" as const };
  } else {
    targetAgent = await resolveConfiguredCodingAgent(userId);
  }

  if (!targetAgent) {
    return NextResponse.json({
      message: "Chưa kết nối Code Agent CLI (Codex / Claude Code / Antigravity) trong Cài đặt để tạo gợi ý.",
    }, { status: 503 });
  }

  try {
    const prompt = buildSalesVideoPublishingPrompt(project);
    const generated = await generateWithCodingAgent(targetAgent.agent, prompt, {
      promptOnlyJson: true,
      model: targetAgent.model,
      quality: targetAgent.quality,
      speed: targetAgent.speed,
    });
    const packageSet = normalizeSalesVideoPublishingSet(generated.result);
    if (!packageSet) {
      return NextResponse.json({ message: "AI trả về gói title/thumbnail chưa đủ cấu trúc. Hãy thử lại." }, { status: 502 });
    }
    const savedSet: SalesVideoPublishingSet = {
      ...packageSet,
      updatedAt: new Date().toISOString(),
      source: "ai",
    };

    const latest = (await getSalesVideoProject(userId, id, salesVideoWorkerId)) || project;
    const updated = {
      ...latest,
      publishingPackage: savedSet,
    };
    await saveSalesVideoProject(userId, updated);
    return NextResponse.json({ ok: true, project: updated, package: savedSet, model: generated.model });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Không tạo được gợi ý title và thumbnail.";
    return NextResponse.json({ message }, { status: 502 });
  }
}
