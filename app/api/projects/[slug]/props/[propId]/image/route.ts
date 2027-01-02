import { ensurePropReference } from "../../../../../../lib/prop-reference-generation";
import { getCurrentUserId } from "../../../../../../lib/auth-server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { generateMaiVideoProfileImage } from "../../../../../../lib/media-provider";
import { isFlowImageModel, isMuseImageModel, resolveMediaGenerationSettings } from "../../../../../../lib/media-generation-settings";
import { resolveMaiVideoAuthToken } from "../../../../../../lib/maivideo-api-keys";
import type { MediaGenerationSettings } from "../../../../../../lib/project-types";
import { markRenderStale, now, readChunkOutput, readData, readProjectForMedia, saveChunkOutput, updateData } from "../../../../../../lib/server-store";
import { sceneReferencePropIds } from "../../../../../../lib/scene-reference-assignments";
import { dataPath } from "../../../../../../lib/data-directory";
import { imageThumbnailResponse } from "../../../../../../lib/image-thumbnail";

export const runtime = "nodejs";

function asRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function usesPropReference(scene: Record<string, unknown>, propId: string) {
  const media = asRecord(scene.media);
  const reference = asRecord(scene.videoReferenceImage || scene.video_reference_image);
  const mediaPropIds = Array.isArray(media?.referencePropIds) ? media.referencePropIds.map(String) : [];
  const refPropIds = Array.isArray(reference?.referencePropIds) ? reference.referencePropIds.map(String) : [];
  return sceneReferencePropIds(scene, "image").includes(propId)
    || sceneReferencePropIds(scene, "video").includes(propId)
    || (Array.isArray(scene.prop_ids) && scene.prop_ids.some((id) => String(id).trim() === propId))
    || mediaPropIds.includes(propId)
    || refPropIds.includes(propId);
}

export async function GET(request: Request, context: { params: Promise<{ slug: string; propId: string }> }) {
  const { slug, propId } = await context.params;
  const project = await readProjectForMedia(slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });
  const prop = (project.props || []).find((item) => item.id === propId);
  if (!prop?.referenceImagePath) return NextResponse.json({ message: "Không tìm thấy ảnh đạo cụ." }, { status: 404 });
  const safeSlug = project.slug.trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "project";
  const propRoot = dataPath("media", safeSlug, "props");
  const resolvedPath = path.resolve(process.cwd(), prop.referenceImagePath);
  if (!resolvedPath.startsWith(`${propRoot}${path.sep}`)) return NextResponse.json({ message: "Ảnh đạo cụ không thuộc project này." }, { status: 403 });
  try {
    if (new URL(request.url).searchParams.get("thumbnail") === "1") {
      return await imageThumbnailResponse(request, resolvedPath);
    }
    const image = await readFile(resolvedPath);
    return new NextResponse(image, { headers: { "Content-Type": prop.referenceImageMimeType || "application/octet-stream", "Content-Length": String(image.byteLength), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch {
    return NextResponse.json({ message: "Không đọc được ảnh đạo cụ." }, { status: 404 });
  }
}

export async function POST(request: Request, context: { params: Promise<{ slug: string; propId: string }> }) {
  const { slug, propId } = await context.params;
  const body = await request.json().catch(() => ({})) as { mediaGeneration?: Partial<MediaGenerationSettings> };
  const data = await readData();
  const project = data.projects.find((item) => item.slug === slug);
  const prop = project?.props?.find((item) => item.id === propId);
  if (!project || !prop) return NextResponse.json({ message: "Không tìm thấy hồ sơ đạo cụ." }, { status: 404 });
  const prompt = prop.imagePrompt?.trim() || prop.description.trim();
  if (!prompt) return NextResponse.json({ message: "Đạo cụ cần có prompt hoặc mô tả để tạo ảnh." }, { status: 400 });
  try {
    const mediaGeneration = resolveMediaGenerationSettings({ ...project.mediaGeneration, ...body.mediaGeneration });
    const providerAuthToken = isMuseImageModel(mediaGeneration.imageModel) || isFlowImageModel(mediaGeneration.imageModel) ? await resolveMaiVideoAuthToken(request.headers.get("cookie")) : "";
    if ((isMuseImageModel(mediaGeneration.imageModel) || isFlowImageModel(mediaGeneration.imageModel)) && !providerAuthToken) {
      return NextResponse.json({ code: "PROVIDER_SESSION_REQUIRED", message: "Hãy đăng nhập MaiVideo để dùng API ảnh Muse.ai hoặc Flow." }, { status: 401 });
    }
    if (!prop.referenceImagePath) {
      await ensurePropReference(await getCurrentUserId(), slug, propId, providerAuthToken, mediaGeneration);
      const fresh = (await readData()).projects.find((item) => item.slug === slug)?.props?.find((item) => item.id === propId);
      return NextResponse.json({ ok: true, prop: fresh });
    }
    const image = await generateMaiVideoProfileImage({
      projectSlug: slug,
      profileKind: "props",
      profileId: propId,
      prompt,
      propCategory: prop.category,
      propScaleNote: prop.scaleNote,
      aspectRatio: project.aspectRatio,
      mediaGeneration,
      providerAuthToken,
      contentGenre: project.contentGenre,
      secondaryGenres: project.secondaryGenres,
      storySetting: project.storySetting,
      settingNotes: project.settingNotes,
      visualStyle: project.visualStyle,
      imageStyle: project.imageStyle,
    });
    const updated = await updateData(async (current) => {
      const targetProject = current.projects.find((item) => item.slug === slug);
      const profile = targetProject?.props?.find((item) => item.id === propId);
      if (!profile) throw new Error("PROP_NOT_FOUND");
      profile.referenceImagePath = image.localPath || "";
      profile.referenceImageName = `${profile.name}-ai.png`;
      profile.referenceImageMimeType = "image/png";
      const timestamp = now();
      profile.updatedAt = timestamp;
      if (targetProject) {
        for (const chunk of targetProject.chunks) {
          if (!chunk.outputPath) continue;
          const output = asRecord(await readChunkOutput(chunk));
          if (!output || !Array.isArray(output.scenes)) continue;
          let changed = false;
          const scenes = output.scenes.map((value) => {
            const scene = asRecord(value);
            if (!scene || !usesPropReference(scene, propId)) return value;
            const media = asRecord(scene.media);
            const reference = asRecord(scene.videoReferenceImage || scene.video_reference_image);
            if (!media && !reference) return value;
            changed = true;
            return {
              ...scene,
              ...(media ? { media: { ...media, stale: true } } : {}),
              ...(reference ? { videoReferenceImage: { ...reference, stale: true } } : {}),
              review_status: "unreviewed",
              review_note: "",
              ai_review: {
                status: "pending",
                score: 0,
                summary: "Ảnh tham chiếu đạo cụ đã được tạo hoặc cập nhật; cần tạo lại media.",
                issues: ["Media hiện tại được tạo trước ảnh tham chiếu đạo cụ mới."],
                checks: {},
                createdAt: timestamp,
              },
            };
          });
          if (changed) {
            chunk.outputPath = await saveChunkOutput(slug, chunk.id, { ...output, scenes });
            chunk.render = markRenderStale(chunk.render);
            targetProject.render = markRenderStale(targetProject.render);
          }
        }
        targetProject.updatedAt = timestamp;
      }
      return profile;
    });
    return NextResponse.json({ ok: true, prop: updated });
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "Không thể tạo ảnh đạo cụ.";
    const needsApiKey = code === "MAIVIDEO_IMAGE_API_KEY_REQUIRED" || code === "MAIVIDEO_CREDENTIALS_ENCRYPTION_KEY_REQUIRED";
    const message = code === "MAIVIDEO_IMAGE_API_KEY_REQUIRED"
      ? "Hãy thêm API key tạo ảnh MaiVideo trong Cài đặt."
      : code === "MAIVIDEO_CREDENTIALS_ENCRYPTION_KEY_REQUIRED"
        ? "Máy chủ chưa cấu hình khóa mã hóa API key MaiVideo."
        : code;
    return NextResponse.json({ code, message }, { status: needsApiKey ? 503 : 502 });
  }
}
