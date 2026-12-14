import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { readMaiVideoAuthCookie } from "../../../../../lib/maivideo-auth-shared";
import { isLocalRevealRequest, revealLocalPathResponse } from "../../../../../lib/local-file-reveal";
import { isFlowImageModel, isMuseImageModel, resolveMediaGenerationSettings } from "../../../../../lib/media-generation-settings";
import { generateMaiVideoSalesThumbnailImage } from "../../../../../lib/media-provider";
import type { MediaGenerationSettings, ThumbnailImageAsset } from "../../../../../lib/project-types";
import { salesVideoWorkerId } from "../../../../../lib/sales-video-runtime";
import {
  getSalesVideoProject,
  salesVideoReferencePath,
  salesVideoThumbnailDirectory,
  salesVideoThumbnailPath,
  saveSalesVideoProject,
} from "../../../../../lib/sales-video-storage";
import { renderThumbnailOverlay } from "../../../../../lib/thumbnail-overlay";

export const runtime = "nodejs";

function safeSegment(value: string, fallback: string) {
  return value.trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || fallback;
}

function asMediaSettingsRecord(value: unknown): Partial<MediaGenerationSettings> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Partial<MediaGenerationSettings>)
    : {};
}

function salesThumbnailUrl(id: string, index: number, variant: "final" | "base" = "final") {
  return `/api/sales-video/${encodeURIComponent(id)}/publishing-package/thumbnail?index=${index}&variant=${variant}`;
}

async function fileExists(target: string) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const { id } = await context.params;
  const { searchParams } = new URL(request.url);
  const index = Number(searchParams.get("index"));
  const variant = searchParams.get("variant") === "base" ? "base" : "final";
  const download = searchParams.get("download") === "1";

  if (!Number.isInteger(index) || index < 0 || index > 5) {
    return NextResponse.json({ message: "Chỉ số thumbnail không hợp lệ." }, { status: 400 });
  }

  const project = await getSalesVideoProject(userId, id, salesVideoWorkerId);
  if (!project) return NextResponse.json({ message: "Không tìm thấy video bán hàng." }, { status: 404 });

  const thumbnail = project.publishingPackage?.thumbnails?.[index];
  const targetRelativePath = variant === "base"
    ? (thumbnail?.image?.baseLocalPath || thumbnail?.image?.localPath)
    : thumbnail?.image?.localPath;
  if (!targetRelativePath) {
    return NextResponse.json({ message: "Chưa có ảnh thumbnail cho mục này." }, { status: 404 });
  }

  const root = path.resolve(salesVideoThumbnailDirectory(userId, id));
  const resolvedPath = path.resolve(process.cwd(), targetRelativePath);
  if (!resolvedPath.startsWith(`${root}${path.sep}`)) {
    return NextResponse.json({ message: "Ảnh thumbnail không thuộc video này." }, { status: 403 });
  }

  const revealTarget = isLocalRevealRequest(request);
  if (revealTarget) {
    return revealLocalPathResponse(resolvedPath, revealTarget, "Không đọc được file ảnh thumbnail.");
  }

  try {
    const bytes = await readFile(resolvedPath);
    const ext = path.extname(resolvedPath).toLowerCase();
    const mimeType = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
    const downloadExt = ext === ".jpg" || ext === ".jpeg" ? ".jpg" : ext === ".webp" ? ".webp" : ".png";
    const safeId = safeSegment(project.id, "sales-video");
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        ...(download
          ? {
              "Content-Disposition": `attachment; filename="${safeId}-thumbnail-${index + 1}${variant === "base" ? "-clean" : ""}${downloadExt}"`,
            }
          : {}),
      },
    });
  } catch {
    return NextResponse.json({ message: "Không đọc được file ảnh thumbnail." }, { status: 404 });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  const providerAuthToken = readMaiVideoAuthCookie(request.headers.get("cookie"));
  if (!userId || !providerAuthToken) {
    return NextResponse.json({ message: "Vui lòng đăng nhập MaiVideo." }, { status: 401 });
  }

  const { id } = await context.params;
  const body = await request.json().catch(() => ({})) as {
    index?: unknown;
    includeOverlayText?: unknown;
    mediaGeneration?: Partial<MediaGenerationSettings>;
  };
  const index = Number(body.index);
  const includeOverlayText = body.includeOverlayText !== false;
  if (!Number.isInteger(index) || index < 0 || index > 5) {
    return NextResponse.json({ message: "Chỉ số prompt thumbnail không hợp lệ." }, { status: 400 });
  }

  const project = await getSalesVideoProject(userId, id, salesVideoWorkerId);
  if (!project) return NextResponse.json({ message: "Không tìm thấy video bán hàng." }, { status: 404 });

  const thumbnail = project.publishingPackage?.thumbnails?.[index];
  if (!thumbnail || !thumbnail.prompt?.trim()) {
    return NextResponse.json({ message: "Không tìm thấy prompt thumbnail cho mục này." }, { status: 404 });
  }

  const mediaGeneration = resolveMediaGenerationSettings(asMediaSettingsRecord(body.mediaGeneration));
  const needsGatewaySession = isMuseImageModel(mediaGeneration.imageModel) || isFlowImageModel(mediaGeneration.imageModel);
  if (needsGatewaySession && !providerAuthToken) {
    return NextResponse.json({
      code: "PROVIDER_SESSION_REQUIRED",
      message: "Hãy đăng nhập MaiVideo để dùng API ảnh Muse.ai hoặc Flow.",
    }, { status: 401 });
  }

  const referenceFiles: Array<{ path: string; label: string }> = [];
  const presenterPath = salesVideoReferencePath(userId, id, "presenter");
  if (await fileExists(presenterPath)) {
    referenceFiles.push({ path: presenterPath, label: "Presenter (@Image1)" });
  }
  const productCount = Math.min(2, Math.max(1, project.details?.productImageCount || 1));
  for (let i = 0; i < productCount; i++) {
    const productPath = salesVideoReferencePath(userId, id, "product", i);
    if (await fileExists(productPath)) {
      referenceFiles.push({ path: productPath, label: i === 0 ? "Primary Product (@Image2)" : `Product Detail (${i + 1})` });
    }
  }

  const aspectRatio = project.details?.ratio || "9:16";
  const baseAbsPath = path.resolve(salesVideoThumbnailPath(userId, id, index, "base"));

  try {
    const baseMedia = await generateMaiVideoSalesThumbnailImage({
      userId,
      projectId: id,
      index,
      concept: thumbnail.concept,
      prompt: thumbnail.prompt,
      layoutNote: thumbnail.layoutNote,
      aspectRatio,
      outputPath: baseAbsPath,
      referenceFiles,
      mediaGeneration,
      providerAuthToken,
    });

    if (!baseMedia.localPath) {
      throw new Error("Provider không trả về file ảnh thumbnail.");
    }

    const resolvedBasePath = path.resolve(process.cwd(), baseMedia.localPath);
    const shouldCompositeOverlay = includeOverlayText && Boolean(thumbnail.overlayText?.trim());
    let finalLocalPath = baseMedia.localPath;

    if (shouldCompositeOverlay) {
      const finalAbsPath = path.resolve(salesVideoThumbnailPath(userId, id, index, "final"));
      await renderThumbnailOverlay({
        baseImagePath: resolvedBasePath,
        outputPath: finalAbsPath,
        overlayText: thumbnail.overlayText,
        layoutNote: thumbnail.layoutNote,
        prompt: thumbnail.prompt,
      });
      finalLocalPath = path.relative(process.cwd(), finalAbsPath).split(path.sep).join("/");
    }

    const imageAsset: ThumbnailImageAsset = {
      localPath: finalLocalPath,
      baseLocalPath: baseMedia.localPath,
      withOverlay: shouldCompositeOverlay,
      provider: baseMedia.provider,
      model: baseMedia.model || mediaGeneration.imageModel,
      quality: baseMedia.quality || mediaGeneration.imageQuality,
      aspectRatio,
      generatedAt: new Date().toISOString(),
    };

    const latest = (await getSalesVideoProject(userId, id, salesVideoWorkerId)) || project;
    const currentSet = latest.publishingPackage;
    if (!currentSet?.thumbnails?.[index]) {
      return NextResponse.json({ message: "Gói thumbnail của video đã thay đổi." }, { status: 409 });
    }

    const nextThumbnails = currentSet.thumbnails.map((item, idx) => (idx === index ? { ...item, image: imageAsset } : item));
    const updated = {
      ...latest,
      publishingPackage: {
        ...currentSet,
        thumbnails: nextThumbnails,
        updatedAt: new Date().toISOString(),
      },
    };
    await saveSalesVideoProject(userId, updated);

    return NextResponse.json({
      ok: true,
      project: updated,
      image: imageAsset,
      imageUrl: salesThumbnailUrl(id, index, "final"),
      baseImageUrl: salesThumbnailUrl(id, index, "base"),
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Không tạo được ảnh thumbnail.";
    return NextResponse.json({ message }, { status: 502 });
  }
}
