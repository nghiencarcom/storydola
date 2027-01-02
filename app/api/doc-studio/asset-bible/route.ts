import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../lib/auth-server";
import type { DocStudioAssetBibleEntry } from "../../../lib/doc-studio";
import {
  buildLibraryAssetFromImage,
  type DocStudio3dEngine,
  type DocStudioAssetCategory,
} from "../../../lib/doc-studio-3d-assets";
import { generateWithScriptProvider } from "../../../lib/script-provider";

export const runtime = "nodejs";

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  const text = String(raw ?? "").trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    }
    return {};
  }
}

function normalizeCategory(raw: unknown): DocStudioAssetCategory {
  const s = String(raw || "").toLowerCase();
  if (s === "prop" || s === "environment") return s;
  return "character";
}

function fallbackExtractItems(topic: string, durationSec: number): DocStudioAssetBibleEntry[] {
  const cleanTopic = topic.trim() || "Documentary subject";
  const base: DocStudioAssetBibleEntry[] = [
    {
      id: "hero-char-1",
      name: cleanTopic.slice(0, 40),
      category: "character",
      imagePrompt: `Main historical or documentary character representing ${cleanTopic}, full-body, detailed period attire`,
      sourceImageUrl: "",
      libraryAssetId: "",
      glbFile: "",
      previewFile: "",
      previewUrl: "",
      mode: "glb_3d",
    },
    {
      id: "hero-prop-1",
      name: `${cleanTopic.slice(0, 26)} (Prop)`,
      category: "prop",
      imagePrompt: `Signature hero object or artifact central to ${cleanTopic}, detailed PBR materials`,
      sourceImageUrl: "",
      libraryAssetId: "",
      glbFile: "",
      previewFile: "",
      previewUrl: "",
      mode: "glb_3d",
    },
    {
      id: "env-stage-1",
      name: `${cleanTopic.slice(0, 26)} (Scene)`,
      category: "environment",
      imagePrompt: `Wide establishing documentary setting for ${cleanTopic}, atmospheric lighting and depth`,
      sourceImageUrl: "",
      libraryAssetId: "",
      glbFile: "",
      previewFile: "",
      previewUrl: "",
      mode: "depth_stage",
    },
  ];
  if (durationSec >= 600) {
    base.push({
      id: "env-stage-2",
      name: `${cleanTopic.slice(0, 24)} (Act 2)`,
      category: "environment",
      imagePrompt: `Secondary dramatic location for mid-story turning point of ${cleanTopic}, cinematic wide shot`,
      sourceImageUrl: "",
      libraryAssetId: "",
      glbFile: "",
      previewFile: "",
      previewUrl: "",
      mode: "depth_stage",
    });
  }
  return base;
}

export async function POST(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ ok: false, message: "Vui lòng đăng nhập lại." }, 401);

  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return respond({ ok: false, message: "Dữ liệu không hợp lệ." }, 400);

  const action = String(body.action || "");

  if (action === "extract") {
    const topic = String(body.topic || "").trim();
    const scriptNotes = String(body.scriptNotes || "").trim();
    const contentGenre = String(body.contentGenre || "documentary_3d").trim();
    const durationSec = Math.max(30, Math.min(1800, Number(body.durationSec) || 60));
    const language = String(body.language || "vi").toLowerCase().startsWith("en") ? "en" : "vi";
    if (!topic && !scriptNotes) {
      return respond({ ok: false, message: "Nhập chủ đề hoặc kịch bản trước khi tách tài sản." }, 400);
    }

    const targetCount = durationSec >= 1200 ? 10 : durationSec >= 600 ? 7 : durationSec >= 180 ? 5 : 3;
    const prompt = [
      "Extract a deduplicated reusable 3D/2.5D Asset Bible for a documentary video.",
      `Target count: ${targetCount} distinct assets (mix of character, prop, and environment).`,
      `Asset names in ${language === "en" ? "English" : "Vietnamese"}. imagePrompt ALWAYS in English.`,
      "Do NOT use emojis. Return ONLY valid JSON matching:",
      '{"items":[{"id":"slug","name":"Short name","category":"character|prop|environment","imagePrompt":"Detailed English prompt for clean studio/establishing image"}]}',
      `Genre: ${contentGenre}`,
      `Duration: ${durationSec}s`,
      `Topic: ${topic}`,
      scriptNotes ? `Script notes:\n${scriptNotes.slice(0, 3000)}` : "",
    ].filter(Boolean).join("\n");

    let items: DocStudioAssetBibleEntry[] = [];
    try {
      const generated = await generateWithScriptProvider(prompt, { promptOnlyJson: true, userId: owner });
      const parsed = parseJsonObject(generated.result ?? generated.raw);
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      items = rawItems.slice(0, 20).map((raw, idx) => {
        const obj = raw as Record<string, unknown>;
        const category = normalizeCategory(obj.category);
        return {
          id: String(obj.id || `asset-${idx + 1}`).replace(/[^a-z0-9_-]/gi, "-").slice(0, 48) || `asset-${idx + 1}`,
          name: String(obj.name || `Asset ${idx + 1}`).trim().slice(0, 80),
          category,
          imagePrompt: String(obj.imagePrompt || "").trim().slice(0, 500),
          sourceImageUrl: "",
          libraryAssetId: "",
          glbFile: "",
          previewFile: "",
          previewUrl: "",
          mode: category === "environment" ? "depth_stage" : "glb_3d",
        };
      });
    } catch {
      items = fallbackExtractItems(topic || scriptNotes.slice(0, 60), durationSec);
    }

    if (!items.length) {
      items = fallbackExtractItems(topic || scriptNotes.slice(0, 60), durationSec);
    }

    return respond({ ok: true, items });
  }

  if (action === "build_batch") {
    const rawItems = Array.isArray(body.items) ? (body.items as DocStudioAssetBibleEntry[]) : [];
    if (!rawItems.length) {
      return respond({ ok: false, message: "Danh sách Asset Bible trống." }, 400);
    }
    const engineRaw = String(body.engine || "auto");
    const engine: DocStudio3dEngine = (
      engineRaw === "blender_standee"
      || engineRaw === "cutout_25d"
      || engineRaw === "fal_trellis"
      || engineRaw === "fal_hunyuan3d"
    ) ? engineRaw : "auto";

    const updated = rawItems.map((it) => ({ ...it }));
    const errors: string[] = [];
    let builtCount = 0;

    // Parallel worker pool (concurrency = 3)
    const pendingIndices = updated
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => !item.libraryAssetId || !item.previewUrl)
      .map(({ idx }) => idx);

    let cursor = 0;
    const worker = async () => {
      while (cursor < pendingIndices.length) {
        const currentIdx = pendingIndices[cursor];
        cursor += 1;
        const entry = updated[currentIdx];
        try {
          const useUrl = Boolean(entry.sourceImageUrl && /^https?:\/\//i.test(entry.sourceImageUrl.trim()));
          const built = await buildLibraryAssetFromImage(owner, {
            name: entry.name,
            category: normalizeCategory(entry.category),
            sourceType: useUrl ? "url" : "ai",
            imageUrl: useUrl ? entry.sourceImageUrl.trim() : undefined,
            imagePrompt: useUrl ? undefined : (entry.imagePrompt || entry.name),
            engine,
          });
          updated[currentIdx] = {
            ...entry,
            libraryAssetId: built.id,
            glbFile: built.glbFile || "",
            previewFile: built.previewFile,
            previewUrl: built.previewUrl,
            mode: built.mode,
          };
          builtCount += 1;
        } catch (err) {
          errors.push(`${entry.name}: ${err instanceof Error ? err.message : "Failed"}`);
        }
      }
    };

    const poolSize = Math.min(3, Math.max(1, pendingIndices.length));
    await Promise.all(Array.from({ length: poolSize }, () => worker()));

    return respond({
      ok: errors.length < pendingIndices.length || pendingIndices.length === 0,
      items: updated,
      builtCount,
      errors,
    });
  }

  return respond({ ok: false, message: "Hành động không hợp lệ." }, 400);
}
