import { stat } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { DATA_DIR, resolveStoredDataPath } from "../../../../../../../lib/data-directory";
import { dialogueSegmentsText, readDialogueSegments } from "../../../../../../../lib/dialogue-segments";
import { isProjectRenderActive } from "../../../../../../../lib/render-lock";
import { chunkForScene, findProjectScene, sceneMediaLocalPath } from "../../../../../../../lib/scene-store";
import { syncDialogueSegmentsFromSceneVideo } from "../../../../../../../lib/scene-video-srt-sync";
import { getProjectOrThrow, makeActivity, markLocalizedRendersStale, markRenderStale, now, readChunkOutput, readData, saveChunkOutput, updateData } from "../../../../../../../lib/server-store";
import { isProjectTtsActive } from "../../../../../../../lib/tts-lock";

export const runtime = "nodejs";

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function sceneDurationMs(scene: JsonRecord) {
  const start = Number(scene.start_sec ?? scene.startSec);
  const end = Number(scene.end_sec ?? scene.endSec);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    return Math.min(15_000, Math.round((end - start) * 1000));
  }
  const declared = Number(scene.duration_sec ?? scene.durationSec);
  return Number.isFinite(declared) && declared > 0 ? Math.min(15_000, Math.round(declared * 1000)) : 15_000;
}

export async function POST(_request: Request, context: { params: Promise<{ slug: string; sceneId: string }> }) {
  const { slug, sceneId } = await context.params;
  if (isProjectRenderActive(slug) || isProjectTtsActive(slug)) {
    return NextResponse.json({ message: "Project đang tạo TTS hoặc ghép video. Hãy đợi tác vụ hoàn tất rồi đồng bộ." }, { status: 409 });
  }

  const snapshot = await readData();
  const project = snapshot.projects.find((item) => item.slug === slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });
  if (project.presetId !== "ai-drama") return NextResponse.json({ message: "Đồng bộ thoại từ video AI chỉ áp dụng cho Phim AI." }, { status: 409 });

  const { scene } = await findProjectScene(project, sceneId);
  if (!scene) return NextResponse.json({ message: "Không tìm thấy cảnh." }, { status: 404 });
  const chunk = chunkForScene(project, scene);
  if (!chunk?.outputPath) return NextResponse.json({ message: "Tập của cảnh chưa có kịch bản." }, { status: 409 });

  const media = asRecord(scene.media);
  if (media.kind !== "video" || media.status !== "ready") {
    return NextResponse.json({ message: "Cảnh này chưa có video AI sẵn sàng để tách SRT." }, { status: 409 });
  }

  const localPath = sceneMediaLocalPath(scene);
  const resolvedPath = localPath ? resolveStoredDataPath(localPath) : undefined;
  const projectMediaRoot = path.resolve(DATA_DIR, "media", project.slug);
  if (!resolvedPath || (resolvedPath !== projectMediaRoot && !resolvedPath.startsWith(`${projectMediaRoot}${path.sep}`))) {
    return NextResponse.json({ message: "Không tìm thấy file video hợp lệ trong thư mục project." }, { status: 409 });
  }
  const details = await stat(resolvedPath).catch(() => undefined);
  if (!details?.isFile()) {
    return NextResponse.json({ message: "Không tìm thấy file video cảnh trên đĩa." }, { status: 409 });
  }
  const syncKey = `${localPath}:${Math.round(details.mtimeMs)}`;

  try {
    const payload = asRecord(await readChunkOutput(chunk));
    const rawScenes = Array.isArray(payload.scenes) ? payload.scenes : [];
    const targetIndex = rawScenes.findIndex((value) => String(asRecord(value).id || asRecord(value).scene_id || "").trim() === scene.id);
    if (targetIndex < 0) return NextResponse.json({ message: "Không tìm thấy cảnh trong file kịch bản của tập." }, { status: 409 });

    const targetRecord = asRecord(rawScenes[targetIndex]);
    const existingSegments = readDialogueSegments(targetRecord, project.characters || []);
    const durationMs = sceneDurationMs(targetRecord);

    const synced = await syncDialogueSegmentsFromSceneVideo({
      videoPath: resolvedPath,
      durationMs,
      language: project.language || "vi",
      existingSegments,
    });

    const updatedScenes = rawScenes.map((value, index) => index === targetIndex ? {
      ...targetRecord,
      dialogueSegments: synced.segments,
      dialogueSyncedVideoPath: syncKey,
      dialogue_or_voiceover: dialogueSegmentsText(synced.segments) || targetRecord.dialogue_or_voiceover,
    } : value);
    const outputPath = await saveChunkOutput(slug, chunk.id, { ...payload, scenes: updatedScenes });
    const updatedTarget = asRecord(updatedScenes[targetIndex]);

    await updateData((data) => {
      const current = getProjectOrThrow(data, slug);
      const currentChunk = current.chunks.find((item) => item.id === chunk.id);
      if (currentChunk) {
        currentChunk.outputPath = outputPath;
        currentChunk.render = markLocalizedRendersStale(markRenderStale(currentChunk.render));
      }
      current.render = markRenderStale(current.render);
      current.updatedAt = now();
      data.activities.unshift(makeActivity({
        projectSlug: slug,
        kind: "chunk",
        title: `Đã đồng bộ timecode thoại từ video ${scene.id}`,
        detail: `${chunk.id} · ${synced.matchedCount}/${synced.segments.length} câu khớp Whisper (${synced.backend})`,
        status: "success",
      }));
    });

    return NextResponse.json({
      ok: true,
      backend: synced.backend,
      matchedCount: synced.matchedCount,
      totalCount: synced.segments.length,
      srt: synced.srt,
      scene: { ...scene, ...updatedTarget, dialogueSegments: synced.segments },
    });
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "VIDEO_SYNC_FAILED";
    const messages: Record<string, string> = {
      FFMPEG_NOT_AVAILABLE: "Không tìm thấy ffmpeg trên máy để tách audio từ video.",
      VIDEO_NO_AUDIO: "Video cảnh này không có track âm thanh gốc để tách SRT.",
      WHISPER_NO_SPEECH: "Whisper không nhận diện được lời thoại rõ ràng trong video này. Kiểm tra lại Whisper hoặc dán SRT thủ công.",
    };
    const status = code === "FFMPEG_NOT_AVAILABLE" ? 503 : code === "VIDEO_NO_AUDIO" || code === "WHISPER_NO_SPEECH" ? 409 : 500;
    return NextResponse.json({ code, message: messages[code] || (cause instanceof Error ? cause.message : "Không thể đồng bộ timecode từ video AI.") }, { status });
  }
}
