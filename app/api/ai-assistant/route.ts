import { after, NextResponse } from "next/server";
import { getCurrentUserId } from "../../lib/auth-server";
import { docStudioOptionsSchema, slugifyDocStudio } from "../../lib/doc-studio";
import { createDocStudioJob, enqueueDocStudioJob, listDocStudioJobs } from "../../lib/doc-studio-worker";
import { getOmniVoiceCatalog } from "../../lib/omnivoice-server";
import { createProjectResponse } from "../../lib/project-creation";
import { generateWithScriptProvider, getCodeAgentProviderSummary } from "../../lib/script-provider";
import { readDataForUser } from "../../lib/server-store";

export const runtime = "nodejs";

type HistoryItem = { role: "user" | "assistant"; content: string };

type UiCommand = {
  theme?: "light" | "dark";
  lang?: "vi" | "en";
};

type ExecutedAction = {
  type: "none" | "create_doc_studio" | "create_project" | "navigate" | "list_projects" | "change_ui";
  label: string;
  ok: boolean;
  detail?: string;
};

type AssistantModelOutput = {
  reply?: string;
  action?: {
    type?: string;
    params?: Record<string, unknown>;
  };
};

const ALLOWED_STATIC_PATHS = new Set([
  "/ai-drama",
  "/story",
  "/projects",
  "/projects/new",
  "/projects/new/ai-drama",
  "/projects/new/ai-story",
  "/projects/new/audio-story",
  "/sales-video",
  "/product-research",
  "/motion-video",
  "/doc-studio",
  "/auto-edit",
  "/video-remake",
  "/timelapse",
  "/then-and-now",
  "/then-and-now-2",
  "/settings",
  "/help",
]);

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function sanitizeInternalPath(rawPath: string): string | undefined {
  const cleaned = String(rawPath || "").trim().split("?")[0]?.split("#")[0] || "";
  if (!cleaned.startsWith("/")) return undefined;
  if (ALLOWED_STATIC_PATHS.has(cleaned)) return cleaned;
  if (/^\/projects\/[a-z0-9-]+(?:\/settings)?$/i.test(cleaned)) return cleaned;
  if (/^\/(?:auto-edit|motion-video|video-remake|product-research)\/[a-z0-9_-]+$/i.test(cleaned)) return cleaned;
  return undefined;
}

function parseJsonResponse(raw: unknown): AssistantModelOutput {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as AssistantModelOutput;
  }
  const text = String(raw ?? "").trim();
  if (!text) return {};
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate) as AssistantModelOutput;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as AssistantModelOutput;
      } catch {
        return { reply: text };
      }
    }
    return { reply: text };
  }
}

function detectFastPathCommand(
  message: string,
  lang: "vi" | "en",
): { reply: string; uiCommand?: UiCommand; navigateTo?: string; executedAction: ExecutedAction } | null {
  const norm = message.trim().toLowerCase();
  if (!norm || norm.length > 90) return null;

  if (/^(?:bật |chuyển sang |switch to |enable )?(?:dark mode|giao diện tối|chế độ tối|nền tối)$/.test(norm)) {
    return {
      reply: lang === "en" ? "Switched to dark mode." : "Đã chuyển sang giao diện tối.",
      uiCommand: { theme: "dark" },
      executedAction: {
        type: "change_ui",
        label: lang === "en" ? "Dark mode enabled" : "Đã bật giao diện tối",
        ok: true,
      },
    };
  }
  if (/^(?:bật |chuyển sang |switch to |enable )?(?:light mode|giao diện sáng|chế độ sáng|nền sáng)$/.test(norm)) {
    return {
      reply: lang === "en" ? "Switched to light mode." : "Đã chuyển sang giao diện sáng.",
      uiCommand: { theme: "light" },
      executedAction: {
        type: "change_ui",
        label: lang === "en" ? "Light mode enabled" : "Đã bật giao diện sáng",
        ok: true,
      },
    };
  }
  if (/^(?:đổi sang |chuyển sang |switch to |change to )?(?:english|tiếng anh|en)$/.test(norm)) {
    return {
      reply: "Switched interface language to English.",
      uiCommand: { lang: "en" },
      executedAction: { type: "change_ui", label: "Language: English", ok: true },
    };
  }
  if (/^(?:đổi sang |chuyển sang |switch to |change to )?(?:vietnamese|tiếng việt|vi)$/.test(norm)) {
    return {
      reply: "Đã chuyển ngôn ngữ giao diện sang Tiếng Việt.",
      uiCommand: { lang: "vi" },
      executedAction: { type: "change_ui", label: "Ngôn ngữ: Tiếng Việt", ok: true },
    };
  }

  const navMatch: Array<{ re: RegExp; path: string; labelVi: string; labelEn: string }> = [
    { re: /^(?:mở |open |go to |đi tới )?(?:cài đặt|settings|cài đặt phần mềm)$/, path: "/settings", labelVi: "Mở trang Cài đặt", labelEn: "Opened Settings" },
    { re: /^(?:mở |open |go to |đi tới )?(?:studio 2d|studio 3d|studio 2d\/3d|doc studio|doc-studio)$/, path: "/doc-studio", labelVi: "Mở Studio 2D / 3D", labelEn: "Opened 2D & 3D Studio" },
    { re: /^(?:mở |open |go to |đi tới )?(?:phim ai|ai drama)$/, path: "/ai-drama", labelVi: "Mở Phim AI", labelEn: "Opened AI Drama" },
    { re: /^(?:mở |open |go to |đi tới )?(?:auto edit|auto edit video)$/, path: "/auto-edit", labelVi: "Mở Auto Edit Video", labelEn: "Opened Auto Edit Video" },
    { re: /^(?:mở |open |go to |đi tới )?(?:motion video)$/, path: "/motion-video", labelVi: "Mở Motion Video", labelEn: "Opened Motion Video" },
    { re: /^(?:mở |open |go to |đi tới )?(?:remake|remake video|video remake)$/, path: "/video-remake", labelVi: "Mở Remake video", labelEn: "Opened Video Remake" },
  ];
  for (const item of navMatch) {
    if (item.re.test(norm)) {
      const label = lang === "en" ? item.labelEn : item.labelVi;
      return {
        reply: label + ".",
        navigateTo: item.path,
        executedAction: { type: "navigate", label, ok: true, detail: item.path },
      };
    }
  }
  return null;
}

async function resolveDefaultVoice(lang: string): Promise<{ voiceId: string; voiceName: string }> {
  try {
    const catalog = await getOmniVoiceCatalog();
    const voices = Array.isArray(catalog?.voices) ? catalog.voices : [];
    const targetPrefix = lang.toLowerCase().startsWith("en") ? "en" : "vi";
    const matched = voices.find((v) => String(v.language || "").toLowerCase().startsWith(targetPrefix)) || voices[0];
    if (matched) return { voiceId: matched.id, voiceName: matched.name || "" };
  } catch {
    // Fallback below if catalog is temporarily unavailable
  }
  return { voiceId: "mai_thanh", voiceName: "Mai Thanh" };
}

function formatProjectsSummary(
  projects: Array<{ slug: string; title: string; presetId?: string; status?: string }>,
  jobs: Array<{ slug: string; title: string; status: string; progress: number }>,
  lang: "vi" | "en",
) {
  const lines: string[] = [];
  if (projects.length) {
    lines.push(lang === "en" ? `Projects (${projects.length}):` : `Dự án (${projects.length}):`);
    for (const p of projects.slice(0, 8)) {
      lines.push(`- ${p.title} [${p.presetId || "story"}] (${p.status || "active"})`);
    }
  } else {
    lines.push(lang === "en" ? "No projects yet." : "Chưa có dự án nào.");
  }
  if (jobs.length) {
    lines.push("");
    lines.push(lang === "en" ? `2D/3D Studio Queue (${jobs.length}):` : `Hàng đợi Studio 2D/3D (${jobs.length}):`);
    for (const j of jobs.slice(0, 6)) {
      lines.push(`- ${j.title}: ${j.status} (${Math.round(j.progress || 0)}%)`);
    }
  }
  return lines.join("\n");
}

export async function GET() {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);

  const summary = await getCodeAgentProviderSummary(owner).catch(() => null);
  return respond({
    ready: Boolean(summary?.keyConfigured),
    providerLabel: summary?.primaryModel || "Chưa kết nối CLI",
    fallbackProviders: summary?.fallbackModels || [],
    quickHints: [
      {
        id: "doc_3d",
        labelVi: "Tạo video 3D 60s về lịch sử Hà Nội",
        labelEn: "Create a 60s 3D video about Hanoi history",
      },
      {
        id: "new_drama",
        labelVi: "Tạo Phim AI mới",
        labelEn: "Create a new AI Drama project",
      },
      {
        id: "list_projects",
        labelVi: "Xem danh sách dự án",
        labelEn: "List my projects",
      },
      {
        id: "open_settings",
        labelVi: "Mở cài đặt phần mềm",
        labelEn: "Open software settings",
      },
    ],
  });
}

export async function POST(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);

  const body = await request.json().catch(() => null) as {
    message?: unknown;
    history?: unknown;
    currentPath?: unknown;
    lang?: unknown;
  } | null;

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) return respond({ message: "Vui lòng nhập nội dung yêu cầu." }, 400);
  if (message.length > 8000) return respond({ message: "Nội dung tối đa 8000 ký tự." }, 400);

  const lang: "vi" | "en" = body?.lang === "en" ? "en" : "vi";
  const currentPath = typeof body?.currentPath === "string" ? body.currentPath.trim().slice(0, 120) : "/";
  const history: HistoryItem[] = Array.isArray(body?.history)
    ? body.history
        .filter((item): item is HistoryItem => (
          Boolean(item)
          && typeof item === "object"
          && ((item as HistoryItem).role === "user" || (item as HistoryItem).role === "assistant")
          && typeof (item as HistoryItem).content === "string"
        ))
        .slice(-6)
        .map((item) => ({ role: item.role, content: item.content.slice(0, 500) }))
    : [];

  const fastPath = detectFastPathCommand(message, lang);
  if (fastPath) {
    return respond({
      ok: true,
      reply: fastPath.reply,
      model: "instant",
      executedAction: fastPath.executedAction,
      navigateTo: fastPath.navigateTo,
      uiCommand: fastPath.uiCommand,
    });
  }

  const [workspaceData, docJobs] = await Promise.all([
    readDataForUser(owner).catch(() => ({ projects: [], activities: [] })),
    listDocStudioJobs(owner).catch(() => []),
  ]);

  const recentProjects = [...(workspaceData.projects || [])]
    .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
    .slice(0, 12)
    .map((p) => ({
      slug: p.slug,
      title: p.title,
      presetId: p.presetId,
      status: p.status,
      updatedAt: p.updatedAt,
    }));

  const recentDocJobs = docJobs.slice(0, 10).map((j) => ({
    id: j.id,
    slug: j.slug,
    title: j.title,
    status: j.status,
    progress: j.progress,
  }));

  const prompt = [
    "You are the built-in AI Assistant inside Mai Video Tool (desktop AI video production studio).",
    `Respond in ${lang === "en" ? "English" : "Vietnamese"}. Do NOT use any emojis.`,
    "Return ONLY valid JSON matching this exact schema (no markdown commentary):",
    JSON.stringify({
      reply: "Short helpful reply (1-2 sentences, no emojis)",
      action: {
        type: "none | create_doc_studio | create_project | navigate | list_projects | change_ui",
        params: {},
      },
    }),
    "",
    "Supported action schemas:",
    '1. create_doc_studio: { "topic": string, "renderMode"?: "2d_animation"|"3d_doc"|"hybrid_2d_3d", "contentGenre"?: "documentary_3d"|"science_2d"|"finance_data"|"map_history"|"true_crime"|"shorts_viral", "visualStyle"?: "cinematic_night"|"kurzgesagt_flat"|"paper_cutout"|"tech_blueprint"|"warm_heritage", "durationSeconds"?: number (30..300), "aspectRatio"?: "16:9"|"9:16"|"1:1", "language"?: "vi"|"en", "visualSource"?: "code_fast"|"ai_cinematic", "scriptNotes"?: string }',
    '2. create_project: { "presetId": "ai-drama"|"ai-story"|"audio-story", "title": string, "language"?: "vi"|"en", "aspectRatio"?: "16:9"|"9:16"|"1:1", "durationMinutes"?: number (1..120), "sourceText"?: string }',
    '3. navigate: { "path": one of ["/ai-drama","/story","/projects","/projects/new","/sales-video","/product-research","/motion-video","/doc-studio","/auto-edit","/video-remake","/timelapse","/then-and-now","/then-and-now-2","/settings","/help","/projects/<slug>"] }',
    '4. list_projects: {}',
    '5. change_ui: { "theme"?: "light"|"dark", "lang"?: "vi"|"en" }',
    '6. none: {}',
    "",
    "Workspace context:",
    `Current path: ${currentPath}`,
    `Recent projects: ${JSON.stringify(recentProjects)}`,
    `Recent 2D/3D Studio jobs: ${JSON.stringify(recentDocJobs)}`,
    history.length ? `Conversation history:\n${history.map((h) => `${h.role}: ${h.content}`).join("\n")}` : "",
    "",
    `User request: ${message}`,
  ].filter(Boolean).join("\n");

  let model = "";
  let parsed: AssistantModelOutput;
  try {
    const generated = await generateWithScriptProvider(prompt, { promptOnlyJson: true, userId: owner });
    model = generated.model;
    parsed = parseJsonResponse(generated.result ?? generated.raw);
  } catch (err) {
    const errName = err instanceof Error ? err.name : "";
    const errMsg = err instanceof Error ? err.message : "";
    if (errName === "SCRIPT_LLM_NOT_CONFIGURED" || errMsg.includes("SCRIPT_LLM_NOT_CONFIGURED")) {
      return respond({
        ok: true,
        reply: lang === "en"
          ? "No Code Agent CLI is connected yet. Connect Codex, Claude Code, or Antigravity in Settings to enable full AI actions."
          : "Chưa kết nối Code Agent CLI nào. Hãy mở Cài đặt để kết nối Codex, Claude Code hoặc Antigravity.",
        model: "unconfigured",
        executedAction: {
          type: "navigate",
          label: lang === "en" ? "Open Settings to connect AI" : "Mở Cài đặt để kết nối AI",
          ok: false,
          detail: "/settings",
        },
        navigateTo: undefined,
      });
    }
    return respond({
      ok: false,
      message: lang === "en"
        ? `AI Assistant error: ${errMsg || "Could not process request."}`
        : `Lỗi Trợ lý AI: ${errMsg || "Không xử lý được yêu cầu."}`,
    }, 500);
  }

  const actionType = String(parsed.action?.type || "none").trim();
  const params = (parsed.action?.params && typeof parsed.action.params === "object")
    ? parsed.action.params
    : {};
  let reply = String(parsed.reply || "").trim() || (lang === "en" ? "Done." : "Đã xử lý.");
  let executedAction: ExecutedAction | undefined;
  let navigateTo: string | undefined;
  let uiCommand: UiCommand | undefined;

  if (actionType === "create_doc_studio") {
    const topic = String(params.topic || "").trim();
    const targetLang = String(params.language || lang).trim().toLowerCase().startsWith("en") ? "en" : "vi";
    const voice = await resolveDefaultVoice(targetLang);
    const rawDuration = Number(params.durationSeconds ?? params.durationSec ?? 60);
    const durationSec = Number.isFinite(rawDuration) ? Math.min(300, Math.max(30, Math.round(rawDuration))) : 60;
    const renderMode = ["2d_animation", "3d_doc", "hybrid_2d_3d"].includes(String(params.renderMode))
      ? String(params.renderMode)
      : "hybrid_2d_3d";
    const candidate = {
      slug: slugifyDocStudio(topic).slice(0, 48),
      topic,
      scriptNotes: typeof params.scriptNotes === "string" ? params.scriptNotes : "",
      renderMode,
      visualStyle: params.visualStyle || (renderMode === "2d_animation" ? "kurzgesagt_flat" : "cinematic_night"),
      contentGenre: params.contentGenre || (renderMode === "2d_animation" ? "science_2d" : "documentary_3d"),
      aspectRatio: params.aspectRatio || "16:9",
      durationSec,
      language: targetLang,
      voiceId: voice.voiceId,
      voiceName: voice.voiceName,
      visualSource: params.visualSource || "code_fast",
    };
    const validated = docStudioOptionsSchema.safeParse(candidate);
    if (!validated.success) {
      const issue = validated.error.issues[0]?.message || (lang === "en" ? "Invalid Studio 2D/3D options." : "Cấu hình Studio 2D/3D chưa hợp lệ.");
      executedAction = {
        type: "create_doc_studio",
        label: lang === "en" ? "Could not create 2D/3D video" : "Không thể tạo video Studio 2D/3D",
        ok: false,
        detail: issue,
      };
    } else {
      const job = await createDocStudioJob(owner, validated.data);
      after(() => enqueueDocStudioJob(owner, job.id));
      navigateTo = "/doc-studio";
      executedAction = {
        type: "create_doc_studio",
        label: lang === "en" ? "Queued 2D/3D Studio video" : "Đã tạo & đưa vào hàng đợi Studio 2D/3D",
        ok: true,
        detail: `${validated.data.topic} · ${validated.data.durationSec}s`,
      };
    }
  } else if (actionType === "create_project") {
    const rawPreset = String(params.presetId || "ai-drama");
    const presetId = rawPreset === "ai-story" || rawPreset === "audio-story" ? rawPreset : "ai-drama";
    const title = String(params.title || "").trim();
    if (!title) {
      executedAction = {
        type: "create_project",
        label: lang === "en" ? "Missing project title" : "Thiếu tên dự án",
        ok: false,
      };
    } else {
      const projectBody = {
        title,
        language: typeof params.language === "string" ? params.language : lang,
        aspectRatio: typeof params.aspectRatio === "string" ? params.aspectRatio : "16:9",
        durationMinutes: Number(params.durationMinutes) > 0 ? Math.min(120, Number(params.durationMinutes)) : 5,
        sourceText: typeof params.sourceText === "string" ? params.sourceText : "",
      };
      const req = new Request(`http://local/api/projects/create/${presetId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(projectBody),
      });
      const res = await createProjectResponse(req, presetId);
      const payload = await res.json().catch(() => null) as { project?: { slug?: string; title?: string }; slug?: string; message?: string } | null;
      const slug = payload?.project?.slug || payload?.slug || "";
      if (res.ok && slug) {
        navigateTo = `/projects/${slug}`;
        executedAction = {
          type: "create_project",
          label: lang === "en" ? `Created ${presetId} project` : `Đã tạo dự án ${presetId}`,
          ok: true,
          detail: payload?.project?.title || title,
        };
      } else {
        executedAction = {
          type: "create_project",
          label: lang === "en" ? "Failed to create project" : "Tạo dự án thất bại",
          ok: false,
          detail: payload?.message || `HTTP ${res.status}`,
        };
      }
    }
  } else if (actionType === "navigate") {
    const target = sanitizeInternalPath(String(params.path || ""));
    if (target) {
      navigateTo = target;
      executedAction = {
        type: "navigate",
        label: lang === "en" ? `Navigated to ${target}` : `Đã chuyển tới ${target}`,
        ok: true,
        detail: target,
      };
    } else {
      executedAction = {
        type: "navigate",
        label: lang === "en" ? "Invalid destination path" : "Đường dẫn không hợp lệ",
        ok: false,
      };
    }
  } else if (actionType === "list_projects") {
    const detail = formatProjectsSummary(recentProjects, recentDocJobs, lang);
    executedAction = {
      type: "list_projects",
      label: lang === "en" ? `${recentProjects.length} projects · ${recentDocJobs.length} 2D/3D jobs` : `${recentProjects.length} dự án · ${recentDocJobs.length} video 2D/3D`,
      ok: true,
      detail,
    };
    if (!reply) reply = lang === "en" ? "Here is your current workspace summary." : "Dưới đây là danh sách dự án hiện tại.";
  } else if (actionType === "change_ui") {
    const nextTheme = params.theme === "dark" || params.theme === "light" ? params.theme : undefined;
    const nextLang = params.lang === "vi" || params.lang === "en" ? params.lang : undefined;
    if (nextTheme || nextLang) {
      uiCommand = { ...(nextTheme ? { theme: nextTheme } : {}), ...(nextLang ? { lang: nextLang } : {}) };
      executedAction = {
        type: "change_ui",
        label: lang === "en" ? "Updated interface preferences" : "Đã cập nhật giao diện",
        ok: true,
        detail: [nextTheme ? `theme=${nextTheme}` : "", nextLang ? `lang=${nextLang}` : ""].filter(Boolean).join(", "),
      };
    }
  }

  return respond({
    ok: true,
    reply,
    model,
    executedAction,
    navigateTo,
    uiCommand,
  });
}
