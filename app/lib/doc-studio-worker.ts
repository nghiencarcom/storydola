import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { generateWithCodingAgent } from "./coding-agent-cli";
import { getCodingAgentPreference } from "./coding-agent-preferences";
import { dataPath } from "./data-directory";
import {
  dimensionsForDocStudioAspect,
  type DocStudioJob,
  type DocStudioJobSummary,
  type DocStudioOptions,
  type DocStudioShot,
  type DocStudioVisualStyle,
  slugifyDocStudio,
} from "./doc-studio";
import { synthesizeOmniVoice } from "./omnivoice-tts-server";

const execFileAsync = promisify(execFile);
const ROOT = dataPath("doc-studio");
const runningJobs = new Set<string>();

function ownerFolder(ownerId: string): string {
  return createHash("sha256").update(ownerId).digest("hex");
}

function safeJobId(id: string): string {
  if (!/^[a-zA-Z0-9_-]{3,80}$/.test(id)) {
    throw new Error("Mã dự án Studio 2D/3D không hợp lệ.");
  }
  return id;
}

export function docStudioJobDir(ownerId: string, jobId: string): string {
  return path.join(ROOT, ownerFolder(ownerId), safeJobId(jobId));
}

function jobJsonPath(ownerId: string, jobId: string): string {
  return path.join(docStudioJobDir(ownerId, jobId), "job.json");
}

export function getDocStudioOutputPath(ownerId: string, jobId: string): string {
  return path.join(docStudioJobDir(ownerId, jobId), "output", "final.mp4");
}

function toSummary(job: DocStudioJob): DocStudioJobSummary {
  const { shots, ...rest } = job;
  return { ...rest, shotCount: shots.length };
}

async function writeJob(job: DocStudioJob): Promise<DocStudioJob> {
  job.updatedAt = new Date().toISOString();
  const dir = docStudioJobDir(job.ownerId, job.id);
  await fsp.mkdir(dir, { recursive: true });
  const target = path.join(dir, "job.json");
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(job, null, 2), "utf8");
  await fsp.rename(tmp, target);
  return job;
}

export async function getDocStudioJob(ownerId: string, jobId: string): Promise<DocStudioJob | null> {
  try {
    const raw = await fsp.readFile(jobJsonPath(ownerId, jobId), "utf8");
    const parsed = JSON.parse(raw) as DocStudioJob;
    return parsed.ownerId === ownerId ? parsed : null;
  } catch {
    return null;
  }
}

export async function listDocStudioJobs(ownerId: string): Promise<DocStudioJobSummary[]> {
  const dir = path.join(ROOT, ownerFolder(ownerId));
  let entries: string[] = [];
  try {
    entries = await fsp.readdir(dir);
  } catch {
    return [];
  }
  const jobs: DocStudioJobSummary[] = [];
  for (const entry of entries) {
    try {
      const raw = await fsp.readFile(path.join(dir, entry, "job.json"), "utf8");
      const job = JSON.parse(raw) as DocStudioJob;
      if (job.ownerId === ownerId) jobs.push(toSummary(job));
    } catch {
      // ignore corrupted entry
    }
  }
  const queued = jobs
    .filter((job) => job.status === "queued")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  queued.forEach((job, index) => { job.queuePosition = index + 1; });
  return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createDocStudioJob(ownerId: string, options: DocStudioOptions): Promise<DocStudioJob> {
  const now = new Date().toISOString();
  let base = options.slug || slugifyDocStudio(options.topic);
  if (base.length < 3) base = `video-${randomUUID().slice(0, 6)}`;
  let id = base;
  for (let n = 2; fs.existsSync(docStudioJobDir(ownerId, id)); n += 1) {
    const suffix = `-${n}`;
    id = `${base.slice(0, 48 - suffix.length)}${suffix}`;
  }
  const job: DocStudioJob = {
    id,
    slug: id,
    ownerId,
    status: "queued",
    progress: 5,
    statusMessage: "Đang xếp hàng chờ AI dựng...",
    title: options.topic.slice(0, 80),
    subtitle: options.renderMode === "2d_animation" ? "Hoạt hình 2D Vector" : options.renderMode === "3d_doc" ? "3D Phân Tích" : "Kết hợp 2D + 3D",
    options,
    shots: [],
    createdAt: now,
    updatedAt: now,
  };
  return writeJob(job);
}

export async function deleteDocStudioJob(ownerId: string, jobId: string): Promise<boolean> {
  const existing = await getDocStudioJob(ownerId, jobId);
  if (!existing) return false;
  await fsp.rm(docStudioJobDir(ownerId, jobId), { recursive: true, force: true });
  return true;
}

const agentScriptSchema = z.object({
  title: z.string().min(2).max(100),
  subtitle: z.string().min(2).max(120),
  shots: z.array(z.object({
    title: z.string().min(2).max(80),
    tag: z.string().min(2).max(40),
    narration: z.string().min(10).max(400),
    motif: z.enum(["heritage", "cosmos", "timeline", "nature", "science", "city", "celebration"]).default("heritage"),
    calloutLabel: z.string().max(40).optional(),
    calloutValue: z.string().max(60).optional(),
    sfxType: z.enum(["imperial_drum", "temple_bell", "firework_burst", "none"]).optional(),
  })).min(3).max(20),
});

function buildFallbackScript(options: DocStudioOptions): { title: string; subtitle: string; shots: DocStudioShot[] } {
  const targetCount = Math.max(3, Math.min(20, Math.round(options.durationSec / 9)));
  const cleanTopic = options.topic.trim();
  const isEn = options.language.toLowerCase().startsWith("en");
  const noteLines = (options.scriptNotes || "")
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter((line) => line.length >= 12);

  if (noteLines.length >= 3) {
    const motifs: DocStudioShot["motif"][] = ["heritage", "timeline", "science", "nature", "city", "celebration"];
    return {
      title: cleanTopic.slice(0, 72),
      subtitle: isEn ? "Animated Story & Analysis" : "Kể chuyện & Phân tích trực quan",
      shots: noteLines.slice(0, targetCount).map((line, idx) => ({
        id: `S${String(idx + 1).padStart(2, "0")}`,
        title: `${isEn ? "Chapter" : "Chương"} ${idx + 1}`,
        tag: idx === 0 ? (isEn ? "OPENING" : "MỞ ĐẦU") : idx === Math.min(noteLines.length, targetCount) - 1 ? (isEn ? "FINALE" : "KẾT LẠI") : `0${idx + 1}`,
        narration: line,
        motif: motifs[idx % motifs.length],
        calloutLabel: cleanTopic.slice(0, 26),
        calloutValue: `${isEn ? "Scene" : "Cảnh"} ${idx + 1}`,
        sfxType: idx === 0 ? "imperial_drum" : idx === Math.min(noteLines.length, targetCount) - 1 ? "temple_bell" : "none",
      })),
    };
  }

  const viTemplates: Array<{ title: string; tag: string; motif: DocStudioShot["motif"]; text: string; sfxType: DocStudioShot["sfxType"] }> = [
    {
      title: "Mở Đầu",
      tag: "KHỞI NGUỒN",
      motif: "heritage",
      text: `Hôm nay chúng ta cùng khám phá ${cleanTopic}, một câu chuyện giàu chiều sâu và nhiều điều bất ngờ ít ai để ý.`,
      sfxType: "imperial_drum",
    },
    {
      title: "Bối Cảnh & Lịch Sử",
      tag: "DÒNG THỜI GIAN",
      motif: "timeline",
      text: `Mỗi chi tiết trong ${cleanTopic} đều phản ánh bối cảnh, tư duy và dấu ấn sáng tạo được bồi đắp qua nhiều giai đoạn.`,
      sfxType: "temple_bell",
    },
    {
      title: "Điểm Nhấn Quan Trọng",
      tag: "PHÂN TÍCH",
      motif: "science",
      text: `Khi nhìn kỹ hơn, ta sẽ thấy cơ chế và quy luật đứng sau ${cleanTopic} tạo nên sức hút đặc biệt bền bỉ theo thời gian.`,
      sfxType: "none",
    },
    {
      title: "Góc Nhìn Thực Tế",
      tag: "ĐỜI SỐNG",
      motif: "city",
      text: `Trong đời sống hôm nay, ${cleanTopic} vẫn tiếp tục được tái hiện theo nhiều cách mới mẻ và gần gũi với mọi người.`,
      sfxType: "none",
    },
    {
      title: "Giá Trị Cốt Lõi",
      tag: "CHIỀU SÂU",
      motif: "nature",
      text: `Chính sự giao thoa giữa truyền thống và hiện đại đã giúp ${cleanTopic} giữ trọn giá trị độc đáo giữa dòng chảy thay đổi.`,
      sfxType: "temple_bell",
    },
    {
      title: "Kết Luận",
      tag: "TỔNG KẾT",
      motif: "celebration",
      text: `Hy vọng góc nhìn trực quan này giúp bạn hiểu trọn hơn về ${cleanTopic}. Cảm ơn bạn đã theo dõi đến cuối video.`,
      sfxType: "firework_burst",
    },
  ];

  const enTemplates: Array<{ title: string; tag: string; motif: DocStudioShot["motif"]; text: string; sfxType: DocStudioShot["sfxType"] }> = [
    {
      title: "The Hook",
      tag: "OPENING",
      motif: "cosmos",
      text: `Today we explore ${cleanTopic}, uncovering the hidden story and key ideas that make it truly remarkable.`,
      sfxType: "imperial_drum",
    },
    {
      title: "Origins",
      tag: "TIMELINE",
      motif: "timeline",
      text: `Every part of ${cleanTopic} began with real challenges, creative decisions, and lessons shaped across generations.`,
      sfxType: "temple_bell",
    },
    {
      title: "How It Works",
      tag: "ANALYSIS",
      motif: "science",
      text: `Looking closer reveals the structure and mechanics behind ${cleanTopic} that keep it relevant and unforgettable.`,
      sfxType: "none",
    },
    {
      title: "Real-World Impact",
      tag: "IMPACT",
      motif: "city",
      text: `Even today, ${cleanTopic} continues to influence how people think, design, and experience the world around them.`,
      sfxType: "none",
    },
    {
      title: "Takeaway",
      tag: "FINALE",
      motif: "celebration",
      text: `In the end, ${cleanTopic} reminds us why clear storytelling and lasting curiosity matter. Thanks for watching.`,
      sfxType: "firework_burst",
    },
  ];

  const viExtra: typeof viTemplates = [
    { title: "Chi Tiết Thú Vị", tag: "ĐIỀU ÍT AI BIẾT", motif: "science", text: `Có một chi tiết nhỏ trong ${cleanTopic} mà rất ít người để ý, nhưng lại thay đổi hoàn toàn cách ta nhìn vấn đề.`, sfxType: "none" },
    { title: "Con Người Phía Sau", tag: "NHÂN VẬT", motif: "heritage", text: `Phía sau ${cleanTopic} là những con người đã kiên trì bền bỉ để tạo nên giá trị mà chúng ta thấy hôm nay.`, sfxType: "none" },
    { title: "Thay Đổi Theo Thời Gian", tag: "BIẾN ĐỔI", motif: "timeline", text: `Qua từng thời kỳ, ${cleanTopic} đã thích nghi và biến đổi để phù hợp với nhu cầu mới của cuộc sống.`, sfxType: "none" },
    { title: "Bài Học Rút Ra", tag: "GÓC NHÌN", motif: "nature", text: `Từ câu chuyện về ${cleanTopic}, ta có thể rút ra những bài học thiết thực cho chính mình.`, sfxType: "none" },
  ];
  const enExtra: typeof enTemplates = [
    { title: "A Hidden Detail", tag: "DID YOU KNOW", motif: "science", text: `There is one small detail in ${cleanTopic} that most people miss, yet it changes how we understand the whole story.`, sfxType: "none" },
    { title: "The People Behind It", tag: "PEOPLE", motif: "heritage", text: `Behind ${cleanTopic} are people whose patience and persistence shaped the value we see today.`, sfxType: "none" },
    { title: "Change Over Time", tag: "EVOLUTION", motif: "timeline", text: `Across every era, ${cleanTopic} adapted and evolved to meet the new needs of daily life.`, sfxType: "none" },
    { title: "Lessons Learned", tag: "INSIGHT", motif: "nature", text: `The story of ${cleanTopic} offers practical lessons we can apply to our own lives.`, sfxType: "none" },
  ];
  const pool = isEn ? enTemplates : viTemplates;
  const extraPool = isEn ? enExtra : viExtra;
  const wanted = Math.max(3, targetCount);
  const middles: typeof pool = [];
  const baseMiddles = [...pool.slice(1, -1), ...extraPool];
  for (let i = 0; i < wanted - 2; i += 1) middles.push(baseMiddles[i % baseMiddles.length]);
  const selected = [pool[0], ...middles, pool[pool.length - 1]];
  return {
    title: cleanTopic.slice(0, 72),
    subtitle: isEn ? "Animated Visual Explainer" : "Video Phân Tích & Hoạt Hình",
    shots: selected.map((item, idx) => ({
      id: `S${String(idx + 1).padStart(2, "0")}`,
      title: item.title,
      tag: item.tag,
      narration: item.text,
      motif: item.motif,
      calloutLabel: item.tag,
      calloutValue: item.title,
      sfxType: item.sfxType,
    })),
  };
}

async function generateScript(ownerId: string, options: DocStudioOptions) {
  const pref = await getCodingAgentPreference(ownerId).catch(() => undefined);
  if (pref?.agent) {
    const targetShots = Math.max(3, Math.min(20, Math.round(options.durationSec / 9)));
    const langLabel = options.language.toLowerCase().startsWith("en") ? "US English" : "Tiếng Việt tự nhiên";
    const prompt = [
      `Bạn là biên kịch video ${options.renderMode === "2d_animation" ? "hoạt hình 2D giải thích (Kurzgesagt/Infographics)" : "tài liệu phân tích 3D"}.`,
      `Hãy viết kịch bản ngắn sắc nét gồm đúng ${targetShots} cảnh (tổng thời lượng khoảng ${options.durationSec} giây) bằng ${langLabel}.`,
      `Chủ đề: ${options.topic}`,
      options.scriptNotes ? `Ghi chú người dùng: ${options.scriptNotes}` : "",
      `Quy tắc lời thoại TTS: câu tự nhiên, viết chữ thay số/ký hiệu (vd "hai mươi ba", "một nghìn"), không nhét ghi chú diễn xuất, mỗi cảnh khoảng 18–35 từ.`,
      `Chỉ trả duy nhất 1 object JSON hợp lệ theo schema sau (không giải thích, không markdown):`,
      JSON.stringify(z.toJSONSchema(agentScriptSchema)),
    ].filter(Boolean).join("\n\n");

    try {
      const { result } = await generateWithCodingAgent(pref.agent, prompt, {
        model: pref.model,
        quality: "low",
        speed: "fast",
        promptOnlyJson: true,
      });
      const parsed = agentScriptSchema.safeParse(result);
      if (parsed.success) {
        return {
          title: parsed.data.title,
          subtitle: parsed.data.subtitle,
          shots: parsed.data.shots.map((shot, idx) => ({
            ...shot,
            id: `S${String(idx + 1).padStart(2, "0")}`,
          })),
        };
      }
    } catch {
      // Fall through to deterministic fallback script
    }
  }
  return buildFallbackScript(options);
}

async function probeDurationSec(filePath: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1", filePath,
  ]);
  const val = Number(stdout.trim());
  return Number.isFinite(val) && val > 0 ? Number(val.toFixed(3)) : 5.0;
}

const STYLE_PALETTES: Record<DocStudioVisualStyle, { bgTop: string; bgBot: string; primary: string; secondary: string; accent: string; ink: string; cardBg: string; cardInk: string; isLight: boolean }> = {
  kurzgesagt_flat: { bgTop: "#0e133b", bgBot: "#2a1654", primary: "#38bdf8", secondary: "#a855f7", accent: "#facc15", ink: "#f8fafc", cardBg: "#f8f4e8", cardInk: "#1d1838", isLight: false },
  cinematic_night: { bgTop: "#060917", bgBot: "#2d171c", primary: "#f5c451", secondary: "#c0392b", accent: "#fb923c", ink: "#faf3e3", cardBg: "#f5ecd8", cardInk: "#2b1610", isLight: false },
  paper_cutout: { bgTop: "#f4ead5", bgBot: "#e3d1b0", primary: "#c85a32", secondary: "#2d6a6a", accent: "#d97706", ink: "#2b2118", cardBg: "#fffaf0", cardInk: "#2b2118", isLight: true },
  tech_blueprint: { bgTop: "#041428", bgBot: "#0c2b4a", primary: "#22d3ee", secondary: "#3b82f6", accent: "#fbbf24", ink: "#e2f1ff", cardBg: "#eaf6ff", cardInk: "#072038", isLight: false },
  warm_heritage: { bgTop: "#1f0b09", bgBot: "#471915", primary: "#f5c758", secondary: "#c83226", accent: "#ff8c42", ink: "#fff4de", cardBg: "#f7ecd4", cardInk: "#36130f", isLight: false },
};

const MOTIF_JS = `
  function drawMotif(ctx, motif, t, p, cx, cy, U) {
    ctx.save();
    ctx.translate(cx, cy);
    const bob = Math.sin(t * 2.1) * 10;
    const scale = 0.86 + 0.14 * smooth(0, 0.35, p);
    ctx.scale(scale, scale);

    // Outer orbital ring
    ctx.strokeStyle = PAL.primary;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 4;
    ctx.setLineDash([18, 12]);
    ctx.beginPath();
    ctx.arc(0, bob, U * 0.24, t * 0.35, t * 0.35 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Inner glowing disc
    ctx.beginPath();
    ctx.arc(0, bob, U * 0.175, 0, Math.PI * 2);
    ctx.fillStyle = PAL.secondary;
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = PAL.accent;
    ctx.stroke();

    // Motif-specific crisp 2D vector illustration
    const S = U * 0.12;
    ctx.translate(0, bob);
    if (motif === "cosmos" || motif === "science") {
      ctx.fillStyle = PAL.accent;
      ctx.beginPath(); ctx.arc(0, 0, S * 0.45, 0, Math.PI * 2); ctx.fill();
      for (let k = 0; k < 3; k++) {
        ctx.save(); ctx.rotate(t * (0.6 + k * 0.22) + k * 1.05);
        ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(0, 0, S * 1.15, S * 0.42, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = PAL.primary;
        ctx.beginPath(); ctx.arc(S * 1.15, 0, 12, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    } else if (motif === "timeline" || motif === "city") {
      const bars = [0.45, 0.78, 0.62, 1.0, 0.85];
      bars.forEach((bh, idx) => {
        const grow = smooth(idx * 0.08, idx * 0.08 + 0.35, p);
        const w = S * 0.26, x = (idx - 2) * (w + 14) - w / 2, h = S * 1.35 * bh * grow;
        ctx.fillStyle = idx % 2 === 0 ? PAL.accent : "#ffffff";
        ctx.beginPath(); ctx.roundRect(x, S * 0.62 - h, w, h, 8); ctx.fill();
      });
    } else if (motif === "celebration") {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + t * 0.45;
        const dist = S * (0.55 + 0.55 * ((t * 0.55 + i * 0.1) % 1));
        ctx.fillStyle = i % 2 === 0 ? PAL.accent : PAL.primary;
        ctx.beginPath(); ctx.arc(Math.cos(a) * dist, Math.sin(a) * dist, 11, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = PAL.accent;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? S * 0.62 : S * 0.28;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        i === 0 ? ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r) : ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath(); ctx.fill();
    } else {
      // Stylized layered architectural pagoda / heritage emblem
      ctx.fillStyle = PAL.accent;
      ctx.beginPath(); ctx.moveTo(-S * 0.95, S * 0.15); ctx.lineTo(0, -S * 0.62); ctx.lineTo(S * 0.95, S * 0.15); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(-S * 0.68, S * 0.15, S * 1.36, S * 0.55);
      ctx.fillStyle = PAL.bgTop;
      ctx.fillRect(-S * 0.2, S * 0.30, S * 0.4, S * 0.4);
    }
    ctx.restore();
  }

`;

function buildStageHtml(job: DocStudioJob, width: number, height: number): string {
  const basePal = STYLE_PALETTES[job.options.visualStyle] || STYLE_PALETTES.kurzgesagt_flat;
  const pal = { ...basePal, accent: job.options.accentColor || basePal.accent };
  const capScale = job.options.captionScale || 1;
  const capColor = job.options.captionColor || pal.ink;
  const capBase = width >= 1500 ? 34 : 30;
  const is2D = job.options.renderMode === "2d_animation";
  const isHybrid = job.options.renderMode === "hybrid_2d_3d";
  const optsJson = JSON.stringify(job.options).replace(/</g, "\\u003c");
  const palJson = JSON.stringify(pal).replace(/</g, "\\u003c");

  const commonStyle = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: ${pal.bgTop}; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif; color: ${pal.ink}; }
  #stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
  canvas { position: absolute; inset: 0; width: ${width}px; height: ${height}px; display: block; }
  .vignette { position: absolute; inset: 0; pointer-events: none; background: ${pal.isLight ? "radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 58%, rgba(72,48,20,0.22) 100%)" : "radial-gradient(ellipse at 50% 46%, rgba(0,0,0,0) 48%, rgba(3,5,12,0.52) 100%), linear-gradient(180deg, rgba(0,0,0,0.24) 0%, rgba(0,0,0,0) 20%, rgba(0,0,0,0) 68%, rgba(0,0,0,0.68) 100%)"}; }
  .brand { position: absolute; top: 38px; left: 48px; display: flex; align-items: center; gap: 12px; font-size: 15px; letter-spacing: 0.2em; text-transform: uppercase; font-weight: 700; color: ${pal.primary}; text-shadow: ${pal.isLight ? "none" : "0 2px 10px rgba(0,0,0,0.55)"}; }
  .brand .bar { width: 30px; height: 3px; border-radius: 2px; background: ${pal.accent}; }
  .hud-pill { position: absolute; top: 34px; right: 48px; padding: 7px 15px; border-radius: 999px; border: 1.5px solid ${pal.primary}; background: ${pal.isLight ? "rgba(255,250,240,0.82)" : "rgba(8,12,24,0.62)"}; font-family: "SF Mono", Menlo, monospace; font-size: 14px; letter-spacing: 0.14em; color: ${pal.accent}; }
  .polaroid { position: absolute; top: 112px; left: 52px; width: 310px; padding: 14px 14px 20px; border-radius: 6px; background: ${pal.cardBg}; color: ${pal.cardInk}; box-shadow: 0 22px 50px rgba(0,0,0,0.36); opacity: 0; }
  .polaroid .p-art { height: 148px; border-radius: 4px; background: linear-gradient(135deg, ${pal.secondary}, ${pal.bgTop}); display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 800; font-size: 26px; letter-spacing: 0.12em; }
  .polaroid h4 { margin-top: 12px; font-size: 18px; font-weight: 700; }
  .polaroid p { margin-top: 4px; font-size: 13px; opacity: 0.78; }
  .callout { position: absolute; right: 56px; top: ${Math.round(height * 0.28)}px; padding: 12px 18px; border-left: 4px solid ${pal.accent}; background: ${pal.isLight ? "rgba(255,250,240,0.88)" : "rgba(8,12,24,0.72)"}; border-radius: 0 8px 8px 0; opacity: 0; }
  .callout .cl { font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase; color: ${pal.primary}; font-weight: 700; }
  .callout .cv { font-size: 22px; font-weight: 700; margin-top: 2px; color: ${pal.ink}; }
  .caption-wrap { position: absolute; left: 54px; right: 54px; bottom: 52px; }
  .caption-kicker { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; font-size: ${Math.round(capBase * 0.74 * capScale)}px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: ${pal.accent}; text-shadow: ${pal.isLight ? "none" : "0 2px 12px rgba(0,0,0,0.85)"}; }
  .caption-kicker .dot { width: 9px; height: 9px; border-radius: 50%; background: ${pal.accent}; }
  .caption-text { max-width: ${Math.round(width * 0.78)}px; font-size: ${Math.round(capBase * capScale)}px; line-height: 1.38; font-weight: 700; color: ${capColor}; text-shadow: ${pal.isLight ? "none" : "0 2px 14px rgba(0,0,0,0.9)"}; }
  .endcard { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; background: ${pal.isLight ? "rgba(244,234,213,0.86)" : "rgba(6,8,18,0.78)"}; text-align: center; padding: 60px; opacity: 0; }
  .endcard .eyebrow { font-family: "SF Mono", Menlo, monospace; font-size: 16px; letter-spacing: 0.3em; color: ${pal.primary}; text-transform: uppercase; }
  .endcard .line { width: 140px; height: 3px; border-radius: 2px; background: ${pal.accent}; margin: 20px 0; }
  .endcard h1 { font-size: ${width >= 1500 ? 72 : 52}px; font-weight: 800; line-height: 1.12; color: ${pal.ink}; }
  .endcard p { margin-top: 10px; font-size: ${width >= 1500 ? 28 : 22}px; color: ${pal.accent}; }
  .bar-bg { position: absolute; left: 0; right: 0; bottom: 0; height: 5px; background: rgba(255,255,255,0.16); }
  .bar-fill { height: 100%; width: 0%; background: linear-gradient(90deg, ${pal.secondary}, ${pal.primary}, ${pal.accent}); }
  .veil { position: absolute; inset: 0; background: ${pal.bgTop}; opacity: 0; pointer-events: none; }
  `;

  const commonDom = `
  <div id="stage">
    <canvas id="mainCanvas" width="${width}" height="${height}"></canvas>
    ${isHybrid ? `<canvas id="fxCanvas" width="${width}" height="${height}"></canvas>` : ""}
    <div class="vignette"></div>
    <div class="brand"><span class="bar"></span><span id="brandText">STORYAI STUDIO · ${is2D ? "2D VECTOR" : isHybrid ? "HYBRID 2D+3D" : "3D DOC"}</span></div>
    <div class="hud-pill" id="hudPill" style="${job.options.showHud ? "" : "display:none;"}"></div>
    <div class="polaroid" id="polaroid" style="${job.options.showPolaroid ? "" : "display:none;"}">
      <div class="p-art" id="polaroidBadge">01</div>
      <h4 id="polaroidTitle"></h4>
      <p id="polaroidMeta"></p>
    </div>
    <div class="callout" id="callout" style="${job.options.showCallouts ? "" : "display:none;"}">
      <div class="cl" id="calloutLabel"></div>
      <div class="cv" id="calloutValue"></div>
    </div>
    <div class="caption-wrap" id="captionWrap" style="${job.options.showCaptions ? "" : "display:none;"}">
      <div class="caption-kicker"><span class="dot"></span><span id="shotTitle"></span></div>
      <div class="caption-text" id="captionText"></div>
    </div>
    <div class="endcard" id="endcard" style="${job.options.showEndcard ? "" : "display:none;"}">
      <div class="eyebrow">${job.subtitle.replace(/</g, "&lt;")}</div>
      <div class="line"></div>
      <h1>${job.title.replace(/</g, "&lt;")}</h1>
      <div class="line"></div>
      <p>Made with StoryAI Studio</p>
    </div>
    <div class="veil" id="veil"></div>
    <div class="bar-bg"><div class="bar-fill" id="barFill"></div></div>
  </div>
  `;

  const overlayHelperJs = `
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const smooth = (a, b, t) => { const x = clamp((t - a) / Math.max(0.0001, b - a), 0, 1); return x * x * (3 - 2 * x); };
    const OPTS = ${optsJson};
    const PAL = ${palJson};
    function updateOverlays(timeline, t, shot, localT, dur, shotIdx) {
      document.getElementById("hudPill").textContent = shot.tag || ("SHOT " + (shotIdx + 1));
      document.getElementById("shotTitle").textContent = shot.title || "";
      document.getElementById("barFill").style.width = ((t / timeline.project.durationSec) * 100).toFixed(2) + "%";

      const pIn = smooth(0, 0.35, localT);
      const pOut = shotIdx === timeline.shots.length - 1 ? 1 : smooth(0, 0.3, dur - localT);
      document.getElementById("veil").style.opacity = String((1 - Math.min(pIn, pOut)).toFixed(3));

      if (OPTS.showPolaroid) {
        const pv = shotIdx === 1 ? smooth(0.5, 1.2, localT) * (1 - smooth(dur - 1.0, dur - 0.3, localT)) : 0;
        const el = document.getElementById("polaroid");
        el.style.opacity = String(pv.toFixed(3));
        el.style.transform = "translateY(" + ((1 - pv) * 20).toFixed(1) + "px) rotate(-2.5deg)";
        document.getElementById("polaroidBadge").textContent = shot.tag || "02";
        document.getElementById("polaroidTitle").textContent = shot.title || "";
        document.getElementById("polaroidMeta").textContent = timeline.project.title || "";
      }

      if (OPTS.showCallouts) {
        const cv = shot.calloutValue && shotIdx >= 2 && shotIdx < timeline.shots.length - 1
          ? smooth(0.6, 1.2, localT) * (1 - smooth(dur - 0.9, dur - 0.3, localT)) : 0;
        const el = document.getElementById("callout");
        el.style.opacity = String(cv.toFixed(3));
        el.style.transform = "translateX(" + ((1 - cv) * 24).toFixed(1) + "px)";
        document.getElementById("calloutLabel").textContent = shot.calloutLabel || shot.tag || "";
        document.getElementById("calloutValue").textContent = shot.calloutValue || shot.title || "";
      }

      if (OPTS.showCaptions) {
        const vStart = shot.voiceStartSec ?? shot.startSec + 0.4;
        const vEnd = shot.voiceEndSec ?? shot.endSec - 0.4;
        const nar = shot.narration || "";
        const prog = clamp((t - vStart) / Math.max(0.4, (vEnd - vStart) * 0.9), 0, 1);
        document.getElementById("captionText").textContent = t >= vStart - 0.08 ? nar.slice(0, Math.floor(nar.length * prog)) : "";
        document.getElementById("captionWrap").style.opacity = (OPTS.showEndcard && shotIdx === timeline.shots.length - 1 && localT > dur - 3.6)
          ? String((1 - smooth(dur - 3.6, dur - 3.0, localT)).toFixed(3)) : "1";
      }

      if (OPTS.showEndcard) {
        const ec = shotIdx === timeline.shots.length - 1 ? smooth(dur - 3.4, dur - 2.3, localT) : 0;
        document.getElementById("endcard").style.opacity = String(ec.toFixed(3));
      }
    }
  `;

  if (is2D) {
    return `<!DOCTYPE html>
<html lang="${job.options.language}">
<head><meta charset="UTF-8" /><link rel="icon" href="data:," /><style>${commonStyle}</style></head>
<body>${commonDom}
<script>
(async () => {
  ${overlayHelperJs}
  const timeline = await fetch("./timeline.json").then(r => r.json());
  const canvas = document.getElementById("mainCanvas");
  const ctx = canvas.getContext("2d");
  const W = ${width}, H = ${height};
  const cx = W / 2, cy = H * 0.46;

  function drawBackground(t, shotIdx) {
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, PAL.bgTop);
    grad.addColorStop(1, PAL.bgBot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle geometric sunburst or blueprint grid
    if (OPTS.visualStyle === "tech_blueprint") {
      ctx.strokeStyle = "rgba(34,211,238,0.12)";
      ctx.lineWidth = 1;
      for (let x = 0; x < W; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 0; y < H; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    } else {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.04 + shotIdx * 0.4);
      for (let i = 0; i < 12; i++) {
        ctx.rotate((Math.PI * 2) / 12);
        ctx.fillStyle = PAL.isLight ? "rgba(200,90,50,0.06)" : "rgba(255,255,255,0.03)";
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-42, -Math.max(W, H)); ctx.lineTo(42, -Math.max(W, H)); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    // Parallax hills / horizon layers
    for (let layer = 0; layer < 3; layer++) {
      ctx.beginPath();
      const baseH = H * (0.68 + layer * 0.08);
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 40) {
        const y = baseH + Math.sin(x * (0.004 + layer * 0.001) + t * (0.25 + layer * 0.12) + shotIdx) * (36 - layer * 8);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fillStyle = PAL.isLight
        ? ["rgba(45,106,106,0.18)", "rgba(200,90,50,0.16)", "rgba(43,33,24,0.12)"][layer]
        : ["rgba(255,255,255,0.05)", "rgba(0,0,0,0.20)", "rgba(0,0,0,0.34)"][layer];
      ctx.fill();
    }

    // Floating vector bokeh dots
    for (let i = 0; i < 36; i++) {
      const px = ((i * 197.3 + t * (12 + (i % 5) * 6)) % (W + 120)) - 60;
      const py = ((i * 113.7 + Math.sin(t * 0.9 + i) * 28) % (H * 0.8));
      const r = 4 + (i % 6) * 2.4;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 === 0 ? PAL.primary + "33" : PAL.accent + "38";
      ctx.fill();
    }
  }

  ${MOTIF_JS}

  window.__seekDoc3D = (timeSec) => {
    const t = clamp(Number(timeSec) || 0, 0, timeline.project.durationSec);
    let shotIdx = timeline.shots.findIndex(s => t >= s.startSec && t < s.endSec);
    if (shotIdx < 0) shotIdx = timeline.shots.length - 1;
    const shot = timeline.shots[shotIdx];
    const localT = t - shot.startSec;
    const dur = Math.max(0.01, shot.endSec - shot.startSec);
    const p = clamp(localT / dur, 0, 1);

    drawBackground(t, shotIdx);
    drawMotif(ctx, shot.motif || "heritage", t, p, cx, cy, Math.min(W, H));
    updateOverlays(timeline, t, shot, localT, dur, shotIdx);
  };

  window.__seekDoc3D(0);
  window.__doc3DReady = true;
})();
</script>
</body></html>`;
  }

  // 3D Doc or Hybrid 2D+3D Three.js stage
  return `<!DOCTYPE html>
<html lang="${job.options.language}">
<head>
<meta charset="UTF-8" /><link rel="icon" href="data:," />
<script type="importmap">
{ "imports": { "three": "/node_modules/three/build/three.module.js", "three/addons/": "/node_modules/three/examples/jsm/" } }
</script>
<style>${commonStyle}</style>
</head>
<body>${commonDom}
<script type="module">
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

${overlayHelperJs}
const timeline = await fetch("./timeline.json").then(r => r.json());
const canvas = document.getElementById("mainCanvas");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(${width}, ${height}, false);
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
scene.background = new THREE.Color(PAL.bgTop);
scene.fog = new THREE.FogExp2(PAL.bgBot, 0.022);
const camera = new THREE.PerspectiveCamera(45, ${width} / ${height}, 0.1, 200);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(${width}, ${height}), 0.42, 0.5, 0.72));
composer.addPass(new OutputPass());

scene.add(new THREE.HemisphereLight(PAL.primary, PAL.bgBot, 1.0));
const key = new THREE.DirectionalLight(PAL.accent, 2.2); key.position.set(10, 14, 12); scene.add(key);
const rim = new THREE.DirectionalLight(PAL.primary, 1.4); rim.position.set(-12, 8, -10); scene.add(rim);

const matPrimary = new THREE.MeshStandardMaterial({ color: PAL.primary, roughness: 0.28, metalness: 0.55, emissive: PAL.primary, emissiveIntensity: 0.2 });
const matSecondary = new THREE.MeshStandardMaterial({ color: PAL.secondary, roughness: 0.35, metalness: 0.45 });
const matAccent = new THREE.MeshStandardMaterial({ color: PAL.accent, roughness: 0.22, metalness: 0.75, emissive: PAL.accent, emissiveIntensity: 0.35 });

// Ground grid
const grid = new THREE.GridHelper(60, 30, PAL.primary, PAL.secondary);
grid.position.y = -3.4;
scene.add(grid);

// Hero cluster
const hero = new THREE.Group();
const core = new THREE.Mesh(new THREE.IcosahedronGeometry(2.1, 1), matPrimary);
hero.add(core);
const ring1 = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.08, 12, 64), matAccent);
ring1.rotation.x = Math.PI * 0.36;
hero.add(ring1);
const ring2 = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.05, 10, 64), matSecondary);
ring2.rotation.y = Math.PI * 0.28;
hero.add(ring2);
scene.add(hero);

// Floating satellites / heritage pillars
const pillars = [];
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * Math.PI * 2;
  const h = 1.6 + (i % 3) * 1.1;
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.75, h, 0.75), i % 2 === 0 ? matSecondary : matAccent);
  m.position.set(Math.cos(a) * 6.8, -3.4 + h * 0.5, Math.sin(a) * 6.8);
  scene.add(m);
  pillars.push(m);
}

// Star / spark particles
const pCount = 240;
const pos = new Float32Array(pCount * 3);
for (let i = 0; i < pCount; i++) {
  pos[i * 3] = Math.sin(i * 12.7) * 18;
  pos[i * 3 + 1] = ((i * 1.9) % 16) - 3;
  pos[i * 3 + 2] = Math.cos(i * 9.3) * 18;
}
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: PAL.accent, size: 0.16, transparent: true, opacity: 0.85 }));
scene.add(pts);

${MOTIF_JS}
const IS_HYBRID = ${isHybrid ? "true" : "false"};
const VW = ${width}, VH = ${height};
const PORTRAIT = VH > VW;
const fx = document.getElementById("fxCanvas");
const fxCtx = fx ? fx.getContext("2d") : null;
const shotColors = [PAL.primary, PAL.secondary, PAL.accent];

window.__seekDoc3D = (timeSec) => {
  const t = clamp(Number(timeSec) || 0, 0, timeline.project.durationSec);
  let shotIdx = timeline.shots.findIndex(s => t >= s.startSec && t < s.endSec);
  if (shotIdx < 0) shotIdx = timeline.shots.length - 1;
  const shot = timeline.shots[shotIdx];
  const localT = t - shot.startSec;
  const dur = Math.max(0.01, shot.endSec - shot.startSec);

  hero.rotation.y = t * 0.42 + shotIdx * 0.6;
  hero.position.y = Math.sin(t * 1.3) * 0.35 + (IS_HYBRID && PORTRAIT ? -2.2 : 0);
  hero.position.x = IS_HYBRID && !PORTRAIT ? -4.2 : 0;
  matPrimary.color.set(shotColors[shotIdx % 3]);
  matPrimary.emissive.set(shotColors[shotIdx % 3]);
  ring1.rotation.z = t * 0.55;
  ring2.rotation.x = -t * 0.38;
  pts.rotation.y = -t * 0.08;
  pillars.forEach((p, idx) => { p.scale.y = 0.7 + 0.45 * Math.abs(Math.sin(t * 1.1 + idx * 0.7)); });

  const ang = t * 0.18 + shotIdx * 0.9;
  const dist = 12.5 + Math.sin(localT * 0.45) * 1.8;
  camera.position.set(Math.sin(ang) * dist, 2.8 + Math.sin(t * 0.32) * 1.4, Math.cos(ang) * dist);
  camera.lookAt(0, 0.2, 0);

  if (fxCtx) {
    fxCtx.clearRect(0, 0, VW, VH);
    const p = clamp(localT / dur, 0, 1);
    if (PORTRAIT) drawMotif(fxCtx, shot.motif || "heritage", t, p, VW * 0.5, VH * 0.27, Math.min(VW, VH) * 0.8);
    else drawMotif(fxCtx, shot.motif || "heritage", t, p, VW * 0.76, VH * 0.42, Math.min(VW, VH) * 0.7);
  }
  updateOverlays(timeline, t, shot, localT, dur, shotIdx);
  composer.render();
};

window.__seekDoc3D(0);
window.__doc3DReady = true;
</script>
</body></html>`;
}

function runCommandAsync(cmd: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let errBuf = "";
    child.stderr.on("data", (chunk) => { errBuf += String(chunk); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited ${code}: ${errBuf.slice(-400)}`));
    });
  });
}

export async function runDocStudioJob(ownerId: string, jobId: string): Promise<void> {
  const key = `${ownerId}:${jobId}`;
  if (runningJobs.has(key)) return;
  runningJobs.add(key);

  try {
    const job = await getDocStudioJob(ownerId, jobId);
    if (!job) return;
    const jobDir = docStudioJobDir(ownerId, jobId);
    const audioDir = path.join(jobDir, "audio");
    await fsp.mkdir(audioDir, { recursive: true });

    // 1. Script generation
    job.status = "scripting";
    job.progress = 12;
    job.statusMessage = "Đang lên kịch bản & chia cảnh...";
    await writeJob(job);

    const script = await generateScript(ownerId, job.options);
    job.title = script.title;
    job.subtitle = script.subtitle;
    job.shots = script.shots;
    await writeJob(job);

    // 2. MaiVideo OmniVoice TTS
    job.status = "synthesizing_voice";
    job.progress = 28;
    job.statusMessage = `Đang tạo giọng đọc MaiVideo OmniVoice (${job.shots.length} cảnh)...`;
    await writeJob(job);

    const voiceCues: Array<{ id: string; file: string; path: string; text: string; voiceId: string; language: string; durationSec: number }> = [];
    for (let i = 0; i < job.shots.length; i += 1) {
      const shot = job.shots[i];
      const wavPath = path.join(audioDir, `${shot.id}.wav`);
      await synthesizeOmniVoice(
        shot.narration,
        job.options.voiceId,
        job.options.language,
        wavPath,
        ownerId,
        undefined,
        { speed: job.options.voiceSpeed, trimSilence: true },
      );
      const cleanPath = path.join(audioDir, `${shot.id}.clean.wav`);
      await execFileAsync("ffmpeg", ["-y", "-v", "error", "-i", wavPath, "-af", "aresample=48000", "-ac", "1", "-c:a", "pcm_s16le", cleanPath]);
      await fsp.rename(cleanPath, wavPath);
      const dur = await probeDurationSec(wavPath);
      voiceCues.push({
        id: shot.id,
        file: `${shot.id}.wav`,
        path: wavPath,
        text: shot.narration,
        voiceId: job.options.voiceId,
        language: job.options.language,
        durationSec: dur,
      });
      job.progress = Math.round(28 + ((i + 1) / job.shots.length) * 28);
      await writeJob(job);
    }

    // Build contiguous timeline locked to exact TTS durations
    const dims = dimensionsForDocStudioAspect(job.options.aspectRatio);
    const baseDurations = job.shots.map((_, idx) => {
      const headPad = idx === 0 ? 0.8 : 0.7;
      const tailPad = idx === job.shots.length - 1 ? 3.2 : 1.0;
      return Math.max(4.5, headPad + voiceCues[idx].durationSec + tailPad);
    });
    const baseTotal = baseDurations.reduce((sum, value) => sum + value, 0);
    const extraPad = Math.max(0, Math.min(8, (job.options.durationSec - baseTotal) / job.shots.length));
    let cursor = 0;
    const sfxEvents: Array<{ type: string; atSec: number; gain: number }> = [];
    job.shots = job.shots.map((shot, idx) => {
      const cue = voiceCues[idx];
      const headPad = idx === 0 ? 0.8 : 0.7;
      const tailPad = idx === job.shots.length - 1 ? 3.2 : 1.0;
      const shotDur = Number((Math.max(4.5, headPad + cue.durationSec + tailPad) + extraPad).toFixed(2));
      const startSec = Number(cursor.toFixed(2));
      const endSec = Number((cursor + shotDur).toFixed(2));
      const voiceStartSec = Number((startSec + headPad).toFixed(2));
      const voiceEndSec = Number((voiceStartSec + cue.durationSec).toFixed(2));
      cursor = endSec;
      if (job.options.autoSfx && shot.sfxType && shot.sfxType !== "none") {
        sfxEvents.push({ type: shot.sfxType, atSec: Number((startSec + 0.25).toFixed(2)), gain: shot.sfxType === "imperial_drum" ? 0.58 : 0.4 });
      }
      return { ...shot, startSec, endSec, voiceStartSec, voiceEndSec };
    });

    const totalDurationSec = Number(cursor.toFixed(2));
    const voiceManifestPath = path.join(audioDir, "voice_manifest.json");
    await fsp.writeFile(voiceManifestPath, JSON.stringify({
      provider: "maivideo-omnivoice",
      voiceId: job.options.voiceId,
      language: job.options.language,
      cues: voiceCues,
    }, null, 2), "utf8");

    const timelinePath = path.join(jobDir, "timeline.json");
    const musicVol = job.options.musicBed === "none" ? 0 : job.options.musicBed === "epic_pulse" ? 0.34 : 0.26;
    await fsp.writeFile(timelinePath, JSON.stringify({
      schema: "doc3d-timeline.v1",
      project: {
        title: job.title,
        subtitle: job.subtitle,
        width: dims.width,
        height: dims.height,
        fps: 30,
        durationSec: totalDurationSec,
      },
      assets: { glb: [], audioMaster: "audio/master.wav" },
      audioMix: {
        musicBed: job.options.musicBed,
        musicVolume: musicVol,
        duckRatio: job.options.voiceDucking ? 0.32 : 1.0,
        sfxEvents,
      },
      shots: job.shots,
    }, null, 2), "utf8");

    // 3. Master audio track
    job.status = "mastering_audio";
    job.progress = 64;
    job.statusMessage = "Đang phối âm thanh, nhạc nền & ducking...";
    await writeJob(job);

    const masterWav = path.join(audioDir, "master.wav");
    await runCommandAsync("python3", [
      ".agents/skills/3d-doc-explainer/scripts/audio_master.py",
      "--timeline", timelinePath,
      "--voice-manifest", voiceManifestPath,
      "--output", masterWav,
    ], process.cwd());

    // 4. Write deterministic 2D / 3D stage HTML
    await fsp.writeFile(path.join(jobDir, "index.html"), buildStageHtml(job, dims.width, dims.height), "utf8");

    // 5. Render final MP4
    job.status = "rendering";
    job.progress = 76;
    job.statusMessage = `Đang xuất MP4 (${dims.width}×${dims.height} @ 30fps)...`;
    await writeJob(job);

    const outputPath = getDocStudioOutputPath(ownerId, jobId);
    await fsp.mkdir(path.dirname(outputPath), { recursive: true });
    await runCommandAsync("node", [
      "scripts/doc3d/render_doc3d.mjs",
      "--project", jobDir,
      "--output", outputPath,
    ], process.cwd());

    const stat = await fsp.stat(outputPath);
    job.status = "ready";
    job.progress = 100;
    job.statusMessage = "Hoàn tất video!";
    job.durationSec = totalDurationSec;
    job.sizeBytes = stat.size;
    await writeJob(job);
  } catch (err) {
    const job = await getDocStudioJob(ownerId, jobId);
    if (job) {
      job.status = "failed";
      job.statusMessage = "Dựng video thất bại.";
      job.error = err instanceof Error ? err.message : String(err);
      await writeJob(job);
    }
  } finally {
    runningJobs.delete(key);
  }
}

export const DOC_STUDIO_DEMO_FILES: Record<string, string> = {
  "demo-2d-vector": path.join("doc3d", "samples", "2d-vector", "output", "final.mp4"),
  "demo-hue-tet": path.join("doc3d", "hue-tet", "output", "le-tet-hue-3d-doc.mp4"),
  "demo-hybrid": path.join("doc3d", "samples", "hybrid", "output", "final.mp4"),
};

export function listAvailableDemos(): string[] {
  return Object.entries(DOC_STUDIO_DEMO_FILES)
    .filter(([, file]) => fs.existsSync(path.join(process.cwd(), file)))
    .map(([id]) => id);
}

let jobQueueTail: Promise<void> = Promise.resolve();
const waitingJobs = new Set<string>();

/** Runs jobs one at a time so batch creation never renders several videos in parallel. */
export function enqueueDocStudioJob(ownerId: string, jobId: string): Promise<void> {
  const key = `${ownerId}:${jobId}`;
  if (waitingJobs.has(key) || runningJobs.has(key)) return jobQueueTail;
  waitingJobs.add(key);
  jobQueueTail = jobQueueTail
    .then(async () => {
      waitingJobs.delete(key);
      const job = await getDocStudioJob(ownerId, jobId);
      if (!job || job.status !== "queued") return;
      await runDocStudioJob(ownerId, jobId);
    })
    .catch((err) => console.error("[doc-studio] Job failed:", err instanceof Error ? err.message : err));
  return jobQueueTail;
}

/** Re-attaches jobs that were waiting or interrupted when the server last stopped. */
export async function resumeDocStudioQueue(ownerId: string): Promise<void> {
  const dir = path.join(ROOT, ownerFolder(ownerId));
  let entries: string[] = [];
  try { entries = await fsp.readdir(dir); } catch { return; }
  const pending: DocStudioJob[] = [];
  for (const entry of entries) {
    const job = await getDocStudioJob(ownerId, entry);
    if (!job) continue;
    const key = `${ownerId}:${job.id}`;
    if (runningJobs.has(key) || waitingJobs.has(key)) continue;
    if (job.status === "queued") pending.push(job);
    else if (["scripting", "synthesizing_voice", "mastering_audio", "rendering"].includes(job.status)) {
      job.status = "queued";
      job.progress = 5;
      job.statusMessage = "Đang xếp hàng chờ AI dựng...";
      await writeJob(job);
      pending.push(job);
    }
  }
  pending.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const job of pending) enqueueDocStudioJob(ownerId, job.id);
}

export async function retryDocStudioJob(ownerId: string, jobId: string): Promise<DocStudioJob | null> {
  const job = await getDocStudioJob(ownerId, jobId);
  if (!job || job.status !== "failed") return null;
  job.status = "queued";
  job.progress = 5;
  job.statusMessage = "Đang xếp hàng chờ AI dựng...";
  delete job.error;
  await writeJob(job);
  enqueueDocStudioJob(ownerId, jobId);
  return job;
}
