import { getCurrentUserId } from "../../../../lib/auth-server";
import { generateWithCodingAgent, getCodingAgentCliStatuses, type CodingAgent } from "../../../../lib/coding-agent-cli";
import { isCodingAgentId } from "../../../../lib/coding-agent-models";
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

function sceneDurationSec(scene: JsonRecord) {
  const raw = Number(scene.duration_sec ?? scene.durationSec ?? scene.duration);
  return Number.isFinite(raw) && raw > 0 ? Math.min(30, Math.max(1, Math.round(raw * 10) / 10)) : 5;
}

function sceneDialogueText(scene: JsonRecord) {
  const explicit = text(scene.dialogue_or_voiceover ?? scene.voiceover ?? scene.voiceText, 260);
  if (explicit) return explicit;
  const rawSegments = Array.isArray(scene.dialogueSegments)
    ? scene.dialogueSegments
    : Array.isArray(scene.dialogue_segments)
      ? scene.dialogue_segments
      : [];
  const joined = rawSegments
    .map((segment) => {
      const rec = asRecord(segment);
      const speaker = text(rec.speakerName ?? rec.speaker_name, 40);
      const line = text(rec.text, 160);
      return speaker && line ? `${speaker}: ${line}` : line;
    })
    .filter(Boolean)
    .join(" | ");
  return joined.slice(0, 260);
}

function sceneCharacterLabels(scene: JsonRecord, characterNameById: Map<string, string>) {
  const rawIds = scene.characterIds ?? scene.character_ids;
  if (!Array.isArray(rawIds)) return [];
  return rawIds
    .map((id) => {
      const cleanId = String(id || "").trim();
      return characterNameById.get(cleanId) || cleanId;
    })
    .filter(Boolean)
    .slice(0, 6);
}

async function chunkBrief(
  chunk: ProjectChunk,
  episodeNumber: number,
  allScenes: Record<string, unknown>[],
  maxScenesPerChunk: number | undefined,
  characterNameById: Map<string, string>,
) {
  const output = asRecord(await readChunkOutput(chunk));
  const chunkScenes = allScenes.filter((scene) => String(scene.chunkId || scene.chunk_id || "") === chunk.id);
  const selectedScenes = typeof maxScenesPerChunk === "number" ? chunkScenes.slice(0, maxScenesPerChunk) : chunkScenes;
  const compactEpisode = maxScenesPerChunk === undefined && selectedScenes.length > 12;
  let elapsedSec = 0;
  const sceneBeats = selectedScenes.map((scene) => {
    const item = asRecord(scene);
    const durationSec = sceneDurationSec(item);
    const startSec = Math.round(elapsedSec * 10) / 10;
    elapsedSec += durationSec;
    const endSec = Math.round(elapsedSec * 10) / 10;
    const characters = sceneCharacterLabels(item, characterNameById);
    return {
      id: text(item.id ?? item.scene_id, 16),
      durationSec,
      startSec,
      endSec,
      beat: text(item.beat_summary ?? item.purpose, compactEpisode ? 160 : 240),
      dialogue: sceneDialogueText(item),
      ...(characters.length ? { characters } : {}),
      ...(!compactEpisode ? { visual: text(item.image_prompt ?? item.video_prompt, 180) } : {}),
    };
  });
  return {
    episode: chunk.id,
    episodeNumber,
    summary: text(output.chunk_summary ?? output.chunkSummary, 1200),
    scenes: sceneBeats,
  };
}

function defaultHighlightFallbackIds(episodeScenes: Record<string, unknown>[]): string[] {
  if (!episodeScenes.length) return [];
  const startIndex = Math.max(0, Math.floor(episodeScenes.length * 0.4) - 1);
  const chosen: string[] = [];
  let accSec = 0;
  for (let i = startIndex; i < episodeScenes.length; i += 1) {
    const item = asRecord(episodeScenes[i]);
    const id = text(item.id ?? item.scene_id, 16);
    if (!id) continue;
    chosen.push(id);
    accSec += sceneDurationSec(item);
    if (accSec >= 32 || chosen.length >= 6) break;
  }
  return chosen;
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
  if (rawAgent !== undefined && !isCodingAgentId(rawAgent)) {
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
  if (body.shortLanguage !== undefined && body.shortLanguage !== null && (typeof body.shortLanguage !== "string" || body.shortLanguage.trim().length > 20)) {
    return NextResponse.json({ message: "Ngôn ngữ Short Highlight không hợp lệ." }, { status: 400 });
  }
  const effectiveShortLanguage = typeof body.shortLanguage === "string" && body.shortLanguage.trim()
    ? body.shortLanguage.trim()
    : undefined;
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
    const targetChunkIds = new Set(chunks.map((chunk) => chunk.id));
    const scopedScenes = sceneRecords.filter((scene) => targetChunkIds.has(String(scene.chunkId || scene.chunk_id || "")));
    const maxScenesPerChunk = target === "series"
      ? (scopedScenes.length <= 80 ? undefined : Math.max(5, Math.floor(80 / Math.max(1, chunks.length))))
      : undefined;
    const characterNameById = new Map((project.characters || []).map((char) => [char.id, char.name]));
    const briefs = await Promise.all(
      chunks.map((chunk) => chunkBrief(
        chunk,
        project.chunks.findIndex((item) => item.id === chunk.id) + 1,
        sceneRecords,
        maxScenesPerChunk,
        characterNameById,
      )),
    );
    const prompt = buildProjectPublishingPrompt(project, target, briefs, thumbnailAspectRatio, effectiveShortLanguage);
    const generated = await generateWithCodingAgent(targetAgent.agent, prompt, {
      promptOnlyJson: true,
      model: targetAgent.model,
      quality: targetAgent.quality,
      speed: targetAgent.speed,
    });
    const scopedSceneIds = scopedScenes
      .map((scene) => text(scene.id ?? scene.scene_id, 16))
      .filter(Boolean);
    const packageSet = normalizeProjectPublishingSet(generated.result, {
      validSceneIds: scopedSceneIds,
      characters: project.characters || [],
      fallbackSceneIds: defaultHighlightFallbackIds(scopedScenes),
    });
    if (!packageSet) return NextResponse.json({ message: "AI trả về gói title/thumbnail chưa đủ cấu trúc. Hãy thử lại." }, { status: 502 });
    const savedSet: VideoPublishingSet = {
      ...packageSet,
      thumbnailAspectRatio,
      ...(effectiveShortLanguage ? { shortLanguage: effectiveShortLanguage } : {}),
      updatedAt: now(),
      source: "ai",
    };

    const updated = await updateData((workspace) => {
      const current = workspace.projects.find((item) => item.slug === slug);
      if (!current) throw new Error("PROJECT_NOT_FOUND");
      const previous = current.publishingPackage || {};
      const nextMovieTitle = target === "series"
        ? (savedSet.thumbnailMovieTitle || previous.thumbnailMovieTitle)
        : (previous.thumbnailMovieTitle || savedSet.thumbnailMovieTitle);
      current.publishingPackage = target === "series"
        ? { ...previous, ...(nextMovieTitle ? { thumbnailMovieTitle: nextMovieTitle } : {}), series: savedSet }
        : { ...previous, ...(nextMovieTitle ? { thumbnailMovieTitle: nextMovieTitle } : {}), episodes: { ...(previous.episodes || {}), [target]: savedSet } };
      current.updatedAt = now();
      workspace.activities.unshift(makeActivity({
        projectSlug: slug,
        kind: "project",
        title: "Đã tạo gói title & thumbnail",
        detail: `${target === "series" ? "Video toàn dự án" : target} · ${savedSet.titles.length} title · ${savedSet.thumbnails.length} prompt thumbnail ${thumbnailAspectRatio}${savedSet.shorts?.length ? ` · ${savedSet.shorts.length} short highlight` : ""}`,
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
