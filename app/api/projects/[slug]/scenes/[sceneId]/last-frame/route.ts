import { access } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { dataPath, relativeDataPath } from "../../../../../../lib/data-directory";
import { isRemakeProject, resolveMediaGenerationSettings } from "../../../../../../lib/media-generation-settings";
import type { SceneMediaAsset } from "../../../../../../lib/project-types";
import { extractVideoLastFrameToPng } from "../../../../../../lib/scene-last-frame";
import { saveGeneratedSceneReferenceImage } from "../../../../../../lib/scene-media-output";
import { chunkForScene, findProjectScene } from "../../../../../../lib/scene-store";
import { now, readData } from "../../../../../../lib/server-store";

export const runtime = "nodejs";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function safeSegment(value: string, fallback: string) {
  return value.trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || fallback;
}

export async function POST(request: Request, context: { params: Promise<{ slug: string; sceneId: string }> }) {
  const { slug, sceneId } = await context.params;
  const body = asRecord(await request.json().catch(() => ({}))) || {};
  const data = await readData();
  const project = data.projects.find((item) => item.slug === slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });

  const { scene, scenes } = await findProjectScene(project, sceneId);
  if (!scene) return NextResponse.json({ message: "Không tìm thấy cảnh." }, { status: 404 });
  const chunk = chunkForScene(project, scene);
  if (!chunk?.outputPath) return NextResponse.json({ message: "Chunk của cảnh chưa có output." }, { status: 409 });

  const requestedSourceId = typeof body.sourceSceneId === "string" ? body.sourceSceneId.trim() : "";
  const sourceScene = requestedSourceId
    ? scenes.find((item) => item.id === requestedSourceId)
    : scenes.find((item) => item.sceneIndex === scene.sceneIndex - 1);
  if (!sourceScene) {
    return NextResponse.json({ message: "Không có cảnh trước để trích frame cuối." }, { status: 404 });
  }
  const sourceMedia = asRecord(sourceScene.media);
  const sourceLocalPath = typeof sourceMedia?.localPath === "string" ? sourceMedia.localPath.trim() : "";
  if (!sourceMedia || sourceMedia.kind !== "video" || sourceMedia.status !== "ready" || !sourceLocalPath) {
    return NextResponse.json({ message: `Cảnh ${sourceScene.id} chưa có video sẵn sàng để trích frame cuối.` }, { status: 409 });
  }

  const safeSlug = safeSegment(project.slug, "project");
  const mediaRoot = dataPath("media", safeSlug);
  const videoAbsolutePath = path.resolve(process.cwd(), sourceLocalPath);
  if (!videoAbsolutePath.startsWith(`${mediaRoot}${path.sep}`)) {
    return NextResponse.json({ message: "Video cảnh trước không thuộc project này." }, { status: 403 });
  }
  try {
    await access(videoAbsolutePath);
  } catch {
    return NextResponse.json({ message: `Không tìm thấy file video của cảnh ${sourceScene.id}.` }, { status: 404 });
  }

  const relativeOutput = relativeDataPath(
    "media",
    safeSlug,
    safeSegment(chunk.id, "chunk"),
    `${safeSegment(sceneId, "scene")}-prev-last-frame-${Date.now()}.png`,
  );
  const absoluteOutput = path.resolve(process.cwd(), relativeOutput);

  try {
    await extractVideoLastFrameToPng(videoAbsolutePath, absoluteOutput);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Không thể trích frame cuối bằng FFmpeg.";
    return NextResponse.json({ message }, { status: 500 });
  }

  const sceneSettings = asRecord(scene.mediaGeneration || scene.media_generation);
  const enableSceneRef = body.enableSceneReference !== false;
  const mediaGeneration = resolveMediaGenerationSettings({
    ...project.mediaGeneration,
    ...(sceneSettings || {}),
    ...(enableSceneRef ? { videoUseSceneImageReference: true } : {}),
  }, { remake: isRemakeProject(project) });

  const media: SceneMediaAsset = {
    kind: "image",
    provider: "prev-video-last-frame",
    status: "ready",
    localPath: relativeOutput,
    sceneImageLayout: "single",
    generatedAt: now(),
    query: `Last frame from ${sourceScene.id}`,
  };

  const saved = await saveGeneratedSceneReferenceImage({
    projectSlug: slug,
    sceneId,
    media,
    mediaGeneration,
  });

  return NextResponse.json({
    ok: true,
    ...saved,
    media,
    sourceSceneId: sourceScene.id,
  });
}
