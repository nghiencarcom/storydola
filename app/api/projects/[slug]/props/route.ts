import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import type { ProjectProp, PropCategory, StoryProject } from "../../../../lib/project-types";
import { propReferencePrompt } from "../../../../lib/ai-drama-reference-prompts";
import { normalizeEntityName } from "../../../../lib/entity-name";
import { downloadMaiVideoLibraryImage, MaiVideoLibraryError } from "../../../../lib/maivideo-media-library";
import { readMaiVideoAuthCookie, resolveMaiVideoAuthBaseUrl } from "../../../../lib/maivideo-auth-shared";
import { readProjectScenes, sceneMediaLocalPath } from "../../../../lib/scene-store";
import { makeActivity, markRenderStale, now, readChunkOutput, readData, saveChunkOutput, updateData } from "../../../../lib/server-store";
import { sceneReferencePropIds } from "../../../../lib/scene-reference-assignments";
import { dataPath, relativeDataPath } from "../../../../lib/data-directory";

export const runtime = "nodejs";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const VALID_CATEGORIES = new Set<PropCategory>(["handheld", "wearable", "weapon", "vehicle", "evidence", "creature_gear", "other"]);

function normalizeCategory(value: unknown): PropCategory | undefined {
  const raw = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return VALID_CATEGORIES.has(raw as PropCategory) ? raw as PropCategory : undefined;
}

function parseAliases(value: unknown): string[] {
  if (Array.isArray(value)) {
    return [...new Set(value.map((item) => String(item || "").trim()).filter(Boolean).map((item) => item.slice(0, 100)))].slice(0, 20);
  }
  return [...new Set(String(value || "").split(/[,;\n]+/).map((alias) => alias.trim()).filter(Boolean).map((alias) => alias.slice(0, 100)))].slice(0, 20);
}

function imageType(bytes: Buffer) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { mime: "image/png", extension: "png" };
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: "image/jpeg", extension: "jpg" };
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return { mime: "image/webp", extension: "webp" };
  return undefined;
}

function safeSlug(slug: string) {
  return slug.trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "project";
}

function previewUrl(slug: string, propId: string) {
  return `/api/projects/${encodeURIComponent(slug)}/props/${encodeURIComponent(propId)}/image`;
}

async function invalidatePropScenes(project: StoryProject, slug: string, propId: string, removeAssignment = false) {
  for (const chunk of project.chunks) {
    if (!chunk.outputPath) continue;
    const output = await readChunkOutput(chunk) as Record<string, unknown> | null;
    if (!output || !Array.isArray(output.scenes)) continue;
    let changed = false;
    const scenes = output.scenes.map((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return value;
      const scene = { ...value } as Record<string, unknown>;
      const assigned = sceneReferencePropIds(scene, "image").includes(propId)
        || sceneReferencePropIds(scene, "video").includes(propId)
        || (Array.isArray(scene.prop_ids) && scene.prop_ids.some((id) => String(id).trim() === propId))
        || (Array.isArray(scene.propIds) && scene.propIds.some((id) => String(id).trim() === propId));
      if (!assigned) return scene;
      changed = true;
      if (removeAssignment) {
        for (const arrayKey of ["prop_ids", "propIds", "image_reference_prop_ids", "imageReferencePropIds", "video_reference_prop_ids", "videoReferencePropIds"]) {
          if (Array.isArray(scene[arrayKey])) {
            scene[arrayKey] = (scene[arrayKey] as unknown[]).filter((id) => String(id).trim() !== propId);
          }
        }
      }
      if (scene.media && typeof scene.media === "object" && !Array.isArray(scene.media)) {
        scene.media = { ...(scene.media as Record<string, unknown>), stale: true };
      }
      const reference = scene.videoReferenceImage || scene.video_reference_image;
      if (reference && typeof reference === "object" && !Array.isArray(reference) && (reference as Record<string, unknown>).kind === "image") {
        scene.videoReferenceImage = { ...(reference as Record<string, unknown>), stale: true };
      }
      scene.review_status = "unreviewed";
      scene.review_note = "";
      scene.ai_review = {
        status: "pending",
        score: 0,
        summary: "Ảnh tham chiếu đạo cụ đã đổi; cần kiểm tra lại media.",
        issues: ["Media hiện tại được tạo trước khi cập nhật hồ sơ đạo cụ."],
        checks: {},
        createdAt: now(),
      };
      return scene;
    });
    if (changed) {
      chunk.outputPath = await saveChunkOutput(slug, chunk.id, { ...output, scenes });
      chunk.render = markRenderStale(chunk.render);
      project.render = markRenderStale(project.render);
    }
  }
}

export async function GET(_request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const data = await readData();
  const project = data.projects.find((item) => item.slug === slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });
  return NextResponse.json({ props: (project.props || []).map((prop) => ({ ...prop, previewUrl: previewUrl(slug, prop.id) })) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const data = await readData();
  const project = data.projects.find((item) => item.slug === slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });
  if (request.headers.get("content-type")?.includes("application/json")) {
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const name = String(body.name || "").trim().slice(0, 100);
    if (!name) return NextResponse.json({ message: "Hãy nhập tên đạo cụ." }, { status: 400 });
    if ((project.props || []).some((item) => normalizeEntityName(item.name) === normalizeEntityName(name))) {
      return NextResponse.json({ message: "Đạo cụ này đã có hồ sơ." }, { status: 409 });
    }
    const category = normalizeCategory(body.category);
    const scaleNote = String(body.scaleNote || "").trim().slice(0, 300) || undefined;
    const aliases = parseAliases(body.aliases);
    const description = String(body.description || "").trim().slice(0, 1200);
    const rawPrompt = String(body.imagePrompt || description || "").trim();
    const timestamp = now();
    const prop: ProjectProp = {
      id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      ...(aliases.length ? { aliases } : {}),
      ...(category ? { category } : {}),
      ...(scaleNote ? { scaleNote } : {}),
      description,
      imagePrompt: propReferencePrompt(name, rawPrompt, undefined, { imageStyle: project.imageStyle, category, scaleNote }),
      referenceImagePath: "",
      referenceImageName: "",
      referenceImageMimeType: "",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await updateData((current) => {
      const target = current.projects.find((item) => item.slug === slug);
      if (!target) throw new Error("PROJECT_NOT_FOUND");
      target.props = [...(target.props || []), prop];
      target.updatedAt = timestamp;
    });
    return NextResponse.json({ ok: true, prop: { ...prop, previewUrl: previewUrl(slug, prop.id) } });
  }

  const formData = await request.formData().catch(() => null);
  if (!formData) return NextResponse.json({ message: "Không đọc được thông tin đạo cụ." }, { status: 400 });
  const name = String(formData.get("name") || "").trim().slice(0, 100);
  const description = String(formData.get("description") || "").trim().slice(0, 1200);
  const imagePromptInput = String(formData.get("imagePrompt") || "").trim().slice(0, 8000);
  const category = normalizeCategory(formData.get("category"));
  const scaleNote = String(formData.get("scaleNote") || "").trim().slice(0, 300) || undefined;
  const aliases = parseAliases(formData.get("aliases"));
  const file = formData.get("file");
  const sourceSceneId = String(formData.get("sourceSceneId") || "").trim();
  const maivideoMediaId = String(formData.get("maivideoMediaId") || "").trim();
  if (!name) return NextResponse.json({ message: "Hãy nhập tên đạo cụ." }, { status: 400 });
  const sourceCount = Number(Boolean(sourceSceneId)) + Number(Boolean(maivideoMediaId)) + Number(file instanceof File && file.size > 0);
  if (sourceCount === 0) {
    // Allow creating a metadata-only prop profile via FormData so users can generate its AI image next.
    const existingProp = (project.props || []).find((item) => normalizeEntityName(item.name) === normalizeEntityName(name));
    if (existingProp) return NextResponse.json({ message: "Đạo cụ này đã có hồ sơ." }, { status: 409 });
    const timestamp = now();
    const id = `prop-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const prop: ProjectProp = {
      id,
      name,
      ...(aliases.length ? { aliases } : {}),
      ...(category ? { category } : {}),
      ...(scaleNote ? { scaleNote } : {}),
      description,
      imagePrompt: propReferencePrompt(name, imagePromptInput || description, undefined, { imageStyle: project.imageStyle, category, scaleNote }),
      referenceImagePath: "",
      referenceImageName: "",
      referenceImageMimeType: "",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await updateData(async (currentData) => {
      const currentProject = currentData.projects.find((item) => item.slug === slug);
      if (!currentProject) throw new Error("PROJECT_NOT_FOUND");
      currentProject.props = [...(currentProject.props || []), prop];
      currentProject.updatedAt = timestamp;
      currentData.activities.unshift(makeActivity({ projectSlug: slug, kind: "project", title: `Đã thêm hồ sơ đạo cụ ${name}`, detail: "Chưa có ảnh; có thể tạo ảnh AI hoặc tải ảnh lên.", status: "success" }));
    });
    return NextResponse.json({ ok: true, prop: { ...prop, previewUrl: previewUrl(slug, id) } });
  }
  if (sourceCount !== 1) return NextResponse.json({ message: "Chọn tối đa một ảnh đạo cụ từ máy, project hoặc thư viện MaiVideo." }, { status: 400 });

  let bytes: Buffer;
  let imageName: string;
  if (maivideoMediaId) {
    try {
      const downloaded = await downloadMaiVideoLibraryImage(maivideoMediaId, { token: readMaiVideoAuthCookie(request.headers.get("cookie")), baseUrl: resolveMaiVideoAuthBaseUrl(request) });
      bytes = downloaded.bytes;
      imageName = downloaded.image.fileName || downloaded.image.name;
    } catch (cause) {
      const error = cause instanceof MaiVideoLibraryError ? cause : new MaiVideoLibraryError("Không tải được ảnh từ thư viện MaiVideo.");
      return NextResponse.json({ message: error.message }, { status: error.status });
    }
  } else if (sourceSceneId) {
    const scene = (await readProjectScenes(project)).find((item) => item.id === sourceSceneId);
    const media = scene?.media && typeof scene.media === "object" ? scene.media as Record<string, unknown> : {};
    const localPath = scene ? sceneMediaLocalPath(scene) : "";
    if (!scene || media.kind !== "image" || media.status !== "ready" || !localPath) return NextResponse.json({ message: "Ảnh cảnh đã chọn không còn khả dụng." }, { status: 400 });
    const mediaRoot = dataPath("media", safeSlug(project.slug));
    const sourcePath = path.resolve(process.cwd(), localPath);
    if (!sourcePath.startsWith(`${mediaRoot}${path.sep}`)) return NextResponse.json({ message: "Ảnh cảnh không thuộc project này." }, { status: 403 });
    try { bytes = await readFile(sourcePath); } catch { return NextResponse.json({ message: "Không đọc được ảnh cảnh đã chọn." }, { status: 404 }); }
    imageName = `${sourceSceneId} · media`;
  } else {
    if (!(file instanceof File) || file.size <= 0 || file.size > MAX_IMAGE_BYTES) return NextResponse.json({ message: "Ảnh đạo cụ phải lớn hơn 0 và không vượt quá 8 MB." }, { status: 413 });
    bytes = Buffer.from(await file.arrayBuffer());
    imageName = file.name.slice(0, 160) || "prop-reference";
  }
  if (bytes.length <= 0 || bytes.length > MAX_IMAGE_BYTES) return NextResponse.json({ message: "Ảnh đạo cụ phải lớn hơn 0 và không vượt quá 8 MB." }, { status: 413 });
  const detected = imageType(bytes);
  if (!detected) return NextResponse.json({ message: "Ảnh đạo cụ chỉ hỗ trợ PNG, JPG hoặc WebP." }, { status: 415 });

  const existingProp = (project.props || []).find((item) => normalizeEntityName(item.name) === normalizeEntityName(name));
  const id = existingProp?.id || `prop-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const relativePath = relativeDataPath("media", safeSlug(project.slug), "props", `${id}.${detected.extension}`);
  const absolutePath = path.join(process.cwd(), relativePath);
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, bytes);
  const timestamp = now();
  const prop: ProjectProp = {
    ...existingProp,
    id,
    name,
    ...(aliases.length ? { aliases } : {}),
    ...(category ? { category } : {}),
    ...(scaleNote ? { scaleNote } : {}),
    description: description || existingProp?.description || "",
    imagePrompt: propReferencePrompt(name, imagePromptInput || existingProp?.imagePrompt || description, undefined, { imageStyle: project.imageStyle, category: category || existingProp?.category, scaleNote: scaleNote || existingProp?.scaleNote }),
    referenceImagePath: relativePath,
    referenceImageName: imageName,
    referenceImageMimeType: detected.mime,
    createdAt: existingProp?.createdAt || timestamp,
    updatedAt: timestamp,
  };
  await updateData(async (currentData) => {
    const currentProject = currentData.projects.find((item) => item.slug === slug);
    if (!currentProject) throw new Error("PROJECT_NOT_FOUND");
    currentProject.props = existingProp
      ? (currentProject.props || []).map((item) => item.id === id ? prop : item)
      : [...(currentProject.props || []), prop];
    if (existingProp) await invalidatePropScenes(currentProject, slug, id);
    currentProject.updatedAt = timestamp;
    currentData.activities.unshift(makeActivity({ projectSlug: slug, kind: "project", title: `Đã thêm hồ sơ đạo cụ ${name}`, detail: "Ảnh tham chiếu đạo cụ đã lưu trong project.", status: "success" }));
  });
  return NextResponse.json({ ok: true, prop: { ...prop, previewUrl: previewUrl(slug, id) } });
}

export async function PATCH(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const propId = String(body.propId || "").trim();
  const result = await updateData(async (data) => {
    const project = data.projects.find((item) => item.slug === slug);
    if (!project) return null;
    const prop = project.props?.find((item) => item.id === propId);
    if (!prop) return null;
    const previous = {
      name: prop.name,
      category: prop.category,
      scaleNote: prop.scaleNote,
      description: prop.description,
      imagePrompt: propReferencePrompt(prop.name, prop.imagePrompt || prop.description, undefined, { imageStyle: project.imageStyle, category: prop.category, scaleNote: prop.scaleNote }),
    };
    if (typeof body.name === "string" && body.name.trim()) prop.name = body.name.trim().slice(0, 100);
    if (Object.prototype.hasOwnProperty.call(body, "aliases")) prop.aliases = parseAliases(body.aliases);
    if (Object.prototype.hasOwnProperty.call(body, "category")) prop.category = normalizeCategory(body.category);
    if (Object.prototype.hasOwnProperty.call(body, "scaleNote")) prop.scaleNote = String(body.scaleNote || "").trim().slice(0, 300) || undefined;
    if (typeof body.description === "string") prop.description = body.description.trim().slice(0, 1200);
    if (typeof body.imagePrompt === "string") {
      prop.imagePrompt = propReferencePrompt(prop.name, body.imagePrompt || prop.description, undefined, { imageStyle: project.imageStyle, category: prop.category, scaleNote: prop.scaleNote });
    }
    const referenceChanged = previous.name !== prop.name
      || previous.category !== prop.category
      || previous.scaleNote !== prop.scaleNote
      || previous.description !== prop.description
      || previous.imagePrompt !== prop.imagePrompt;
    if (referenceChanged) await invalidatePropScenes(project, slug, propId);
    prop.updatedAt = now();
    project.updatedAt = now();
    return prop;
  });
  return result ? NextResponse.json({ ok: true, prop: result }) : NextResponse.json({ message: "Không tìm thấy đạo cụ." }, { status: 404 });
}

export async function DELETE(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const propId = String(body.propId || "").trim();
  const result = await updateData(async (data) => {
    const project = data.projects.find((item) => item.slug === slug);
    if (!project) return false;
    const exists = project.props?.some((item) => item.id === propId);
    if (!exists) return false;
    project.props = project.props?.filter((item) => item.id !== propId);
    await invalidatePropScenes(project, slug, propId, true);
    project.updatedAt = now();
    return true;
  });
  return result ? NextResponse.json({ ok: true }) : NextResponse.json({ message: "Không tìm thấy đạo cụ." }, { status: 404 });
}
