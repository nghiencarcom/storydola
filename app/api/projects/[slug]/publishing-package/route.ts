import { getCurrentUserId } from "../../../../lib/auth-server";
import { generateWithCodingAgent, getCodingAgentCliStatuses, type CodingAgent } from "../../../../lib/coding-agent-cli";
import { getCodingAgentPreference } from "../../../../lib/coding-agent-preferences";
import { NextResponse } from "next/server";
import { resolveConfiguredCodingAgent } from "../../../../lib/script-provider";
import { readProjectScenes } from "../../../../lib/scene-store";
import { makeActivity, now, readChunkOutput, readData, updateData } from "../../../../lib/server-store";
import type { ProjectChunk, ThumbnailAspectRatio, VideoPublishingSet } from "../../../../lib/project-types";
import { buildProjectPublishingPrompt, normalizeProjectPublishingSet, selectPublishingTarget } from "../../../../lib/project-publishing-package";

export const runtime = "nodejs";

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function text(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

async function chunkBrief(chunk: ProjectChunk, episodeNumber: number, allScenes: Record<string, unknown>[], maxScenesPerChunk: number) {
  const output = asRecord(await readChunkOutput(chunk));
  const scenes = allScenes.filter((scene) => String(scene.chunkId || scene.chunk_id || "") === chunk.id);
  const sceneBeats = scenes.slice(0, maxScenesPerChunk).map((scene) => {
    const item = asRecord(scene);
    return {
      id: text(item.id ?? item.scene_id, 16),
      beat: text(item.beat_summary ?? item.purpose, 240),
      narration: text(item.dialogue_or_voiceover ?? item.voiceover, 200),
      visual: text(item.image_prompt ?? item.video_prompt, 200),
    };
  });
  return {
    episode: chunk.id,
    episodeNumber,
    summary: text(output.chunk_summary ?? output.chunkSummary, 1200),
    scenes: sceneBeats,
  };
}

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const body = asRecord(await request.json().catch(() => ({})));
  const scope = text(body.scope, 80) || "series";
  const data = await readData();
  const project = data.projects.find((item) => item.slug === slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });

  const selection = selectPublishingTarget(project, scope);
  if ("error" in selection) {
    return NextResponse.json({ message: selection.error }, { status: selection.status });
  }
  const { target, chunks } = selection;

  const rawAgent = body.agent;
  if (rawAgent !== undefined && rawAgent !== "codex" && rawAgent !== "claude" && rawAgent !== "antigravity") {
    return NextResponse.json({ message: "Hãy chọn coding agent hợp lệ." }, { status: 400 });
  }
  const rawThumbnailRatio = body.thumbnailAspectRatio ?? body.aspectRatio;
  if (rawThumbnailRatio !== undefined && rawThumbnailRatio !== null && String(rawThumbnailRatio).trim() !== "") {
    const cleanRatio = String(rawThumbnailRatio).trim();
    if (cleanRatio !== "16:9" && cleanRatio !== "9:16") {
      return NextResponse.json({ message: "Tỷ lệ ảnh thumbnail chỉ hỗ trợ 16:9 hoặc 9:16." }, { status: 400 });
    }
  }
  const thumbnailAspectRatio: ThumbnailAspectRatio =
    typeof rawThumbnailRatio === "string" && (rawThumbnailRatio.trim() === "16:9" || rawThumbnailRatio.trim() === "9:16")
      ? (rawThumbnailRatio.trim() as ThumbnailAspectRatio)
      : project.aspectRatio === "9:16" ? "9:16" : "16:9";
  const agent: CodingAgent | undefined = rawAgent;
  const userId = request.headers.get("x-storyai-user-id")?.trim() || await getCurrentUserId().catch(() => "");
  const savedPreference = userId ? await getCodingAgentPreference(userId).catch(() => undefined) : undefined;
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
    const sceneRecords = await readProjectScenes(project) as Record<string, unknown>[];
    const maxScenesPerChunk = target === "series" ? (chunks.length > 4 ? 3 : 5) : 8;
    const briefs = await Promise.all(
      chunks.map((chunk) => chunkBrief(chunk, project.chunks.findIndex((item) => item.id === chunk.id) + 1, sceneRecords, maxScenesPerChunk)),
    );
    const prompt = buildProjectPublishingPrompt(project, target, briefs, thumbnailAspectRatio);
    const generated = await generateWithCodingAgent(targetAgent.agent, prompt, {
      promptOnlyJson: true,
      model: targetAgent.model,
      quality: targetAgent.quality,
      speed: targetAgent.speed,
    });
    const packageSet = normalizeProjectPublishingSet(generated.result);
    if (!packageSet) return NextResponse.json({ message: "AI trả về gói title/thumbnail chưa đủ cấu trúc. Hãy thử lại." }, { status: 502 });
    const savedSet: VideoPublishingSet = { ...packageSet, thumbnailAspectRatio, updatedAt: now(), source: "ai" };

    const updated = await updateData((workspace) => {
      const current = workspace.projects.find((item) => item.slug === slug);
      if (!current) throw new Error("PROJECT_NOT_FOUND");
      const previous = current.publishingPackage || {};
      current.publishingPackage = target === "series"
        ? { ...previous, series: savedSet }
        : { ...previous, episodes: { ...(previous.episodes || {}), [target]: savedSet } };
      current.updatedAt = now();
      workspace.activities.unshift(makeActivity({
        projectSlug: slug,
        kind: "project",
        title: "Đã tạo gói title & thumbnail",
        detail: target === "series"
          ? `Video toàn dự án · ${savedSet.titles.length} title · ${savedSet.thumbnails.length} prompt thumbnail ${thumbnailAspectRatio}`
          : `${target} · ${savedSet.titles.length} title · ${savedSet.thumbnails.length} prompt thumbnail ${thumbnailAspectRatio}`,
        status: "success",
      }));
      return current;
    });
    return NextResponse.json({ ok: true, project: updated, package: savedSet, thumbnailAspectRatio, model: generated.model });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Không tạo được gợi ý title và thumbnail.";
    return NextResponse.json({ message }, { status: message === "PROJECT_NOT_FOUND" ? 404 : 502 });
  }
}
