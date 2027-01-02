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
  DOC_STUDIO_GENRE_META,
  buildDocStudioStylePrompt,
  dimensionsForDocStudioAspect,
  type DocStudioJob,
  type DocStudioJobSummary,
  type DocStudioOptions,
  type DocStudioShot,
  type DocStudioVisualStyle,
  slugifyDocStudio,
} from "./doc-studio";
import { generateDocStudioImage } from "./media-provider";
import { synthesizeOmniVoice } from "./omnivoice-tts-server";
import { planSfxEvents } from "./doc-studio-sfx";
import sfxCatalog from "../../assets/sfx/catalog.json";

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
  characterBible: z.object({
    name: z.string().min(1).max(60),
    appearancePrompt: z.string().min(10).max(400),
  }).optional(),
  shots: z.array(z.object({
    title: z.string().min(2).max(80),
    tag: z.string().min(2).max(40),
    narration: z.string().max(400).default(""),
    durationSec: z.number().min(1.2).max(15).optional(),
    musicDropAtSec: z.number().min(0).max(15).optional(),
    motif: z.enum(["heritage", "cosmos", "timeline", "nature", "science", "city", "celebration"]).default("heritage"),
    calloutLabel: z.string().max(40).optional(),
    calloutValue: z.string().max(60).optional(),
    sfxType: z.enum(["imperial_drum", "temple_bell", "firework_burst", "none"]).optional(),
    sfx: z.array(z.object({ id: z.string(), at: z.number().min(0).max(1) })).max(5).optional(),
    cameraRig: z.enum(["chase_wide", "low_angle_scale", "cockpit_closeup", "macro_detail", "pov_barrel", "missile_track", "orbital_hero", "static_silhouette"]).optional(),
    cameraShake: z.number().min(0).max(1).optional(),
    vfx: z.enum(["none", "afterburner", "tracers", "smoke_trail", "explosion", "frost_hud", "dust_puff", "impact_ring", "steam_ears", "smoke_poof", "flow_particles"]).optional(),
    pauseAfterSec: z.number().min(0).max(4.5).optional(),
    voiceStyle: z.enum(["narrator", "radio"]).optional(),
    voiceEmotion: z.string().max(120).optional(),
    pauseCommaMs: z.number().int().min(0).max(1500).optional(),
    pausePeriodMs: z.number().int().min(0).max(2000).optional(),
    polaroidCaption: z.string().max(80).optional(),
    sceneType: z.enum(["ai_scene", "hero_3d", "character_2d", "chart_data", "paper_highlight", "map_route", "compare_split", "timeline_era", "evidence_board", "live_counter", "radial_hub"]).optional(),
    imagePrompt: z.string().max(600).optional(),
    usesCharacterRef: z.boolean().optional(),
    motionMove: z.enum(["push_in", "pull_out", "pan_left", "pan_right", "dolly_tilt", "handheld_tense", "squash_bounce", "snap_zoom", "zip_pan", "tip_toe", "recoil_shake", "deadpan_push"]).optional(),
    topHeadline: z.string().max(60).optional(),
    disclaimerText: z.string().max(180).optional(),
    miniHost: z.boolean().optional(),
    counterSpec: z.object({
      from: z.number(),
      to: z.number(),
      unit: z.string().max(20).optional(),
      mode: z.enum(["circle", "bar"]).optional(),
      startLabel: z.string().max(20).optional(),
      endLabel: z.string().max(20).optional(),
    }).optional(),
    radialItems: z.array(z.object({ label: z.string().max(30), value: z.string().max(30).optional() })).max(4).optional(),
    dataPoints: z.array(z.object({ label: z.string().max(20), value: z.number() })).max(6).optional(),
    highlightQuote: z.string().max(180).optional(),
    sourceCitation: z.string().max(140).optional(),
    speechBubble: z.string().max(60).optional(),
    eventBadge: z.string().max(40).optional(),
    evidenceImages: z.array(z.string().max(260)).max(3).optional(),
    transitionStyle: z.enum(["zoom_cut", "curtain_wipe", "flash_cut"]).optional(),
    mapRoute: z.object({ from: z.string().max(40), to: z.string().max(40), via: z.string().max(40).optional() }).optional(),
    yearLabel: z.string().max(24).optional(),
    characterMood: z.enum(["calm", "curious", "tense", "excited"]).optional(),
  })).min(3).max(20),
});

const FALLBACK_SCENE_TYPES: Record<DocStudioOptions["contentGenre"], NonNullable<DocStudioShot["sceneType"]>[]> = {
  documentary_3d: ["hero_3d", "paper_highlight", "map_route", "hero_3d", "evidence_board", "timeline_era"],
  science_2d: ["character_2d", "chart_data", "compare_split", "character_2d", "timeline_era", "character_2d"],
  finance_data: ["chart_data", "paper_highlight", "compare_split", "chart_data", "timeline_era", "character_2d"],
  map_history: ["map_route", "timeline_era", "paper_highlight", "map_route", "evidence_board", "hero_3d"],
  true_crime: ["evidence_board", "paper_highlight", "map_route", "timeline_era", "evidence_board", "hero_3d"],
  shorts_viral: ["character_2d", "chart_data", "compare_split", "paper_highlight", "hero_3d", "character_2d"],
  comedy_silent: ["ai_scene", "ai_scene", "ai_scene", "ai_scene", "ai_scene", "ai_scene"],
};
const FALLBACK_MOVES: NonNullable<DocStudioShot["motionMove"]>[] = ["push_in", "pan_right", "pull_out", "dolly_tilt", "pan_left", "handheld_tense"];

const FALLBACK_RIGS: NonNullable<DocStudioShot["cameraRig"]>[] = [
  "chase_wide",
  "low_angle_scale",
  "cockpit_closeup",
  "macro_detail",
  "pov_barrel",
  "missile_track",
  "static_silhouette",
];
const FALLBACK_VFX: NonNullable<DocStudioShot["vfx"]>[] = [
  "afterburner",
  "frost_hud",
  "afterburner",
  "tracers",
  "smoke_trail",
  "explosion",
];

function buildFallbackScript(options: DocStudioOptions): { title: string; subtitle: string; characterBible?: { name: string; appearancePrompt: string }; shots: DocStudioShot[] } {
  const targetCount = Math.max(3, Math.min(20, Math.round(options.durationSec / 9)));
  const cleanTopic = options.topic.trim();
  const isEn = options.language.toLowerCase().startsWith("en");
  const sceneCycle = FALLBACK_SCENE_TYPES[options.contentGenre] || FALLBACK_SCENE_TYPES.documentary_3d;
  if (options.voiceMode === "silent_sfx" || options.contentGenre === "comedy_silent") {
    const beats: Array<{ title: string; dur: number; move: DocStudioShot["motionMove"]; vfx: DocStudioShot["vfx"]; sfx: string; prompt: string; drop?: number }> = [
      { title: "Setup", dur: 3.1, move: "tip_toe", vfx: "none", sfx: "pop_comic", prompt: `Establishing flat-vector cartoon scene of ${cleanTopic}, mischievous closed-mouth expressions, clear silhouette, warm clean background` },
      { title: "Trigger", dur: 3.0, move: "squash_bounce", vfx: "none", sfx: "slide_whistle_up", prompt: `Comedic sneaky setup moment in ${cleanTopic}, exaggerated body posture, closed silent mouths, zero text` },
      { title: "Impact", dur: 3.2, move: "recoil_shake", vfx: "impact_ring", sfx: "bonk", drop: 0.4, prompt: `Peak slapstick impact beat in ${cleanTopic}, dynamic motion lines, closed mouths, bright crisp cartoon lighting` },
      { title: "Chase", dur: 3.0, move: "zip_pan", vfx: "dust_puff", sfx: "zip_whoosh", prompt: `Fast horizontal comedic chase beat in ${cleanTopic}, dust trail, exaggerated squash-and-stretch legs, closed mouths` },
      { title: "Reaction", dur: 3.1, move: "deadpan_push", vfx: "steam_ears", sfx: "record_scratch", drop: 0.25, prompt: `Deadpan reaction close-up ending for ${cleanTopic}, wide expressive eyes, closed straight mouth, zero text` },
    ];
    return {
      title: cleanTopic.slice(0, 72),
      subtitle: "",
      characterBible: {
        name: "Lead Character",
        appearancePrompt: `Expressive flat-vector slapstick cartoon protagonist for ${cleanTopic}, crisp dark ink outlines, vibrant flat colors, closed silent mouth, consistent proportions`,
      },
      shots: beats.slice(0, Math.max(3, Math.min(beats.length, Math.round(options.durationSec / 3.1)))).map((b, idx) => ({
        id: `S${String(idx + 1).padStart(2, "0")}`,
        title: b.title,
        tag: "",
        narration: "",
        durationSec: b.dur,
        motif: "city",
        calloutLabel: "",
        calloutValue: "",
        sceneType: "ai_scene",
        motionMove: b.move,
        vfx: b.vfx,
        sfxType: "none",
        sfxCues: [{ id: b.sfx, at: 0.45 }],
        ...(typeof b.drop === "number" ? { musicDropAtSec: b.drop } : {}),
        usesCharacterRef: idx > 0,
        imagePrompt: b.prompt,
      })),
    };
  }
  const characterBible = options.visualSource === "ai_cinematic"
    ? {
        name: "Main Subject",
        appearancePrompt: `Lead protagonist for ${cleanTopic}, expressive determined eyes, authentic clothing and lighting matching the historical or scientific setting, sharp detailed face`,
      }
    : undefined;
  const decorateShot = (shot: DocStudioShot, idx: number): DocStudioShot => {
    const rawType = sceneCycle[idx % sceneCycle.length];
    const sceneType: DocStudioShot["sceneType"] = options.visualSource === "ai_cinematic" && (idx === 0 || idx === 2 || idx === 4) ? "ai_scene" : rawType;
    return {
      ...shot,
      sceneType,
      motionMove: FALLBACK_MOVES[idx % FALLBACK_MOVES.length],
      characterMood: idx === 0 ? "curious" : idx === 2 ? "tense" : idx >= targetCount - 1 ? "excited" : "calm",
      usesCharacterRef: sceneType === "ai_scene" && idx > 0,
      imagePrompt: sceneType === "ai_scene"
        ? (idx === 0
          ? `Dramatic wide establishing shot introducing ${cleanTopic}, atmospheric depth, compelling human presence`
          : idx === 2
            ? `Intense close-up portrait of @Image1 eyes and face illuminated by warm dramatic rim light during the turning point of ${cleanTopic}`
            : `Macro cinematic close-up of gloved or weathered hands taking decisive action in the climax of ${cleanTopic}`)
        : undefined,
      dataPoints: sceneType === "chart_data" ? [
        { label: isEn ? "Start" : "Mốc 1", value: 24 },
        { label: isEn ? "Phase 2" : "Mốc 2", value: 48 },
        { label: isEn ? "Peak" : "Cao trào", value: 89 },
        { label: isEn ? "Now" : "Hiện tại", value: 76 },
      ] : undefined,
      highlightQuote: sceneType === "paper_highlight" ? shot.narration.slice(0, 96) : undefined,
      mapRoute: sceneType === "map_route" ? { from: isEn ? "Origin" : "Điểm xuất phát", to: isEn ? "Target" : "Mục tiêu", via: isEn ? "Key point" : "Trung chuyển" } : undefined,
      yearLabel: sceneType === "timeline_era" ? `${1970 + idx * 12}` : undefined,
    };
  };
  const noteLines = (options.scriptNotes || "")
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter((line) => line.length >= 12);

  if (noteLines.length >= 3) {
    const motifs: DocStudioShot["motif"][] = ["heritage", "timeline", "science", "nature", "city", "celebration"];
    return {
      title: cleanTopic.slice(0, 72),
      subtitle: isEn ? "Animated Story & Analysis" : "Kể chuyện & Phân tích trực quan",
      characterBible,
      shots: noteLines.slice(0, targetCount).map((line, idx) => decorateShot({
        id: `S${String(idx + 1).padStart(2, "0")}`,
        title: `${isEn ? "Chapter" : "Chương"} ${idx + 1}`,
        tag: idx === 0 ? (isEn ? "OPENING" : "MỞ ĐẦU") : idx === Math.min(noteLines.length, targetCount) - 1 ? (isEn ? "FINALE" : "KẾT LẠI") : `0${idx + 1}`,
        narration: line,
        motif: motifs[idx % motifs.length],
        calloutLabel: cleanTopic.slice(0, 26),
        calloutValue: `${isEn ? "Scene" : "Cảnh"} ${idx + 1}`,
        sfxType: idx === 0 ? "imperial_drum" : idx === Math.min(noteLines.length, targetCount) - 1 ? "temple_bell" : "none",
        cameraRig: FALLBACK_RIGS[idx % FALLBACK_RIGS.length],
        vfx: FALLBACK_VFX[idx % FALLBACK_VFX.length],
      }, idx)),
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
    characterBible,
    shots: selected.map((item, idx) => decorateShot({
      id: `S${String(idx + 1).padStart(2, "0")}`,
      title: item.title,
      tag: item.tag,
      narration: item.text,
      motif: item.motif,
      calloutLabel: item.tag,
      calloutValue: item.title,
      sfxType: item.sfxType,
      cameraRig: idx === selected.length - 1 ? "static_silhouette" : FALLBACK_RIGS[idx % FALLBACK_RIGS.length],
      vfx: idx === selected.length - 1 ? "smoke_trail" : FALLBACK_VFX[idx % FALLBACK_VFX.length],
      pauseAfterSec: idx === selected.length - 2 ? 1.5 : 0,
    }, idx)),
  };
}

const sfxMenu = sfxCatalog.items.filter((item) => item.durationMs <= 5000 && item.category !== "reaction_glitch");
const validSfxIds = new Set(sfxMenu.map((item) => item.id));

async function generateScript(ownerId: string, options: DocStudioOptions) {
  const pref = await getCodingAgentPreference(ownerId).catch(() => undefined);
  if (pref?.agent) {
    const targetShots = Math.max(3, Math.min(20, Math.round(options.durationSec / 9)));
    const langLabel = options.language.toLowerCase().startsWith("en") ? "US English" : "Tiếng Việt tự nhiên";
    const prompt = [
      `Bạn là biên kịch & đạo diễn video thể loại **${options.contentGenre}** (${options.renderMode === "2d_animation" ? "hoạt hình 2D giải thích" : "tài liệu điện ảnh 3D / Hybrid"}).`,
      `Hãy viết kịch bản ngắn sắc nét gồm đúng ${targetShots} cảnh (tổng thời lượng khoảng ${options.durationSec} giây) bằng ${langLabel}.`,
      `Chủ đề: ${options.topic}`,
      options.scriptNotes ? `Ghi chú người dùng: ${options.scriptNotes}` : "",
      `Hồ sơ nhân vật (\`characterBible\`): nếu câu chuyện có con người/phi công/nhân vật lịch sử/người dẫn chuyện, hãy mô tả ngoại hình cố định bằng tiếng Anh (tuổi, khuôn mặt, trang phục, mũ/kính nếu có) để giữ đồng nhất nhân vật.`,
      `Đa dạng khối cảnh (\`sceneType\`): luân phiên chọn đúng loại hình cho từng câu nói — không lặp 2 cảnh liên tiếp: \`ai_scene\` (ảnh AI khớp kịch bản + camera 2.5D + VFX), \`hero_3d\` (model 3D .glb + 8 góc máy), \`character_2d\` (nhân vật 2D có khớp), \`chart_data\` (kèm \`dataPoints\`), \`paper_highlight\` (kèm \`highlightQuote\`), \`map_route\` (kèm \`mapRoute\`), \`compare_split\`, \`timeline_era\` (kèm \`yearLabel\`), \`evidence_board\`.`,
      `Trích dẫn nguồn (\`sourceCitation\`): với mọi cảnh nêu số liệu, nghiên cứu, trích dẫn báo chí hoặc sự kiện lịch sử, ghi rõ nguồn ngắn gọn (tối đa 60 ký tự, vd "Nguồn: NASA SDO", "Nguồn: Đại Nam Thực Lục", "Nguồn: Miller & Byers, 2004").`,
      `Kể chuyện viral: dùng \`speechBubble\` (câu thoại ngắn 2–6 từ bật nảy), \`eventBadge\` (nhãn sự kiện ngắn 2–4 từ in hoa như "TỐI HÔM SAU", "CAO TRÀO"), và \`transitionStyle\` ("zoom_cut" | "curtain_wipe" | "flash_cut") để đổi nhịp mượt giữa các hồi.`,
      `Cảm xúc & ngắt nghỉ giọng đọc OmniVoice: đặt \`voiceEmotion\` ngắn bằng tiếng Anh cho từng cảnh (vd "dramatic, tense", "curious, energetic", "mysterious, low suspenseful", "urgent, intense", "proud, warm"), và đặt \`pauseCommaMs\` (60–120ms), \`pausePeriodMs\` (140–240ms) để đọc tự nhiên, liền mạch.`,
      (options.contentGenre === "comedy_silent" || options.voiceMode === "silent_sfx")
        ? `CHẾ ĐỘ HOẠT HÌNH HÀI KHÔNG THOẠI (chuẩn ai-drama visual_led): đặt \`narration: ""\` cho mọi cảnh, KHÔNG tạo chữ/phụ đề/bong bóng thoại/HUD. Chạy tốc độ thật 1x linh hoạt (NO slow motion, NO freeze-frame). Theo trình tự nhân quả chặt chẽ: Setup -> Trigger -> Impact -> Reaction -> Result. Giữ nhân vật khép miệng tự nhiên, khóa hướng nhìn (Interaction Facing) về phía đối tượng/nguồn âm thanh, cường điệu giải phẫu tự nhiên (không vật thể rời). Đặt \`durationSec\` (2.0–4.2s/cảnh), \`motionMove\` slapstick (\`tip_toe\`, \`squash_bounce\`, \`snap_zoom\`, \`zip_pan\`, \`recoil_shake\`, \`deadpan_push\`), \`vfx\` (\`dust_puff\`, \`impact_ring\`, \`steam_ears\`, \`smoke_poof\`), \`musicDropAtSec\` ngay trước cú punchline, và \`sfx\` foley hoạt hình (\`boing\`, \`bonk\`, \`slide_whistle_up\`, \`slide_whistle_down\`, \`zip_whoosh\`, \`pop_comic\`, \`record_scratch\`, \`crickets\`).`
        : `Nâng cấp Explainer (học từ video triệu view 1AE7GqQCzh): đặt \`topHeadline\` (tiêu đề ngắn 3–5 từ ở đỉnh khung hình) cho mỗi cảnh; xen kẽ ví dụ so sánh đời thường mỗi 3–4 cảnh; dùng \`live_counter\` (kèm \`counterSpec\` vòng đếm giây hoặc thanh thời gian) và \`radial_hub\` (kèm \`radialItems\` 3–4 vệ tinh mũi tên vàng); đặt \`miniHost: true\` ở các cảnh biểu đồ/sơ đồ; đặt \`disclaimerText\` ngắn ở cảnh đầu nếu chủ đề sức khỏe/tài chính.`,
      options.visualSource === "ai_cinematic"
        ? `Chế độ Điện ảnh AI đang BẬT: với ít nhất 60% số cảnh (đặc biệt cảnh mở đầu, cận mắt nhân vật, cận bàn tay hành động, cao trào), đặt \`sceneType: "ai_scene"\`, viết \`imagePrompt\` chi tiết bằng tiếng Anh (không chữ, không watermark) và đặt \`usesCharacterRef: true\` kèm token \`@Image1\` khi có mặt nhân vật chính.`
        : `Chế độ Tự động nhanh đang BẬT: ưu tiên \`character_2d\`, \`chart_data\`, \`paper_highlight\`, \`map_route\`, \`compare_split\`, \`timeline_era\`, \`evidence_board\`, \`hero_3d\`.`,
      options.renderMode === "2d_animation"
        ? `Quy tắc lời thoại TTS: câu tự nhiên, viết chữ thay số/ký hiệu (vd "hai mươi ba", "một nghìn"), không nhét ghi chú diễn xuất, mỗi cảnh khoảng 16–30 từ.`
        : `Quy tắc điện ảnh 3D: viết câu ngắn, dồn dập (8–22 từ/cảnh), viết chữ thay số/ký hiệu cho TTS. Luân phiên \`cameraRig\` giữa 8 góc máy (\`chase_wide\`, \`low_angle_scale\`, \`cockpit_closeup\`, \`macro_detail\`, \`pov_barrel\`, \`missile_track\`, \`orbital_hero\`, \`static_silhouette\`). Chọn \`vfx\` phù hợp (\`afterburner\`, \`tracers\`, \`smoke_trail\`, \`explosion\`, \`frost_hud\`, \`none\`). Đặt \`pauseAfterSec\` từ 1.5–3.0 giây ở cảnh cao trào và \`voiceStyle: "radio"\` cho 1–2 câu lệnh bộ đàm ngắn.`,
      `Âm thanh SFX: với mỗi cảnh chọn 2–4 âm từ thư viện (trường sfx: [{id, at}]), at là vị trí 0..1 trong lúc đọc lời cảnh đó. Không lặp cùng id liên tiếp. Thư viện: ${sfxMenu.map((item) => `${item.id}: ${item.category}, ${(item.durationMs / 1000).toFixed(1)}s`).join("; ")}`,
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
          characterBible: parsed.data.characterBible,
          shots: parsed.data.shots.map(({ sfx, ...shot }, idx) => ({
            ...shot,
            id: `S${String(idx + 1).padStart(2, "0")}`,
            sfxCues: (sfx || []).filter((cue) => validSfxIds.has(cue.id)).slice(0, 4),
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
  const isMinimal = job.options.overlayStyle === "cinematic_minimal";
  const isPortrait = height > width;
  const isViralCap = is2D || isPortrait;
  const optsJson = JSON.stringify(job.options).replace(/</g, "\\u003c");
  const palJson = JSON.stringify(pal).replace(/</g, "\\u003c");

  const commonStyle = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: ${pal.bgTop}; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif; color: ${pal.ink}; }
  #stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: ${pal.bgTop}; }
  #aiBackdrop { position: absolute; inset: 0; width: ${width}px; height: ${height}px; object-fit: cover; opacity: 0; transform-origin: center center; will-change: transform, opacity; pointer-events: none; }
  canvas { position: absolute; inset: 0; width: ${width}px; height: ${height}px; display: block; transition: none; transform-origin: center center; will-change: transform, opacity; }
  #blockCanvas { pointer-events: none; }
  .vignette { position: absolute; inset: 0; pointer-events: none; background: ${pal.isLight ? "radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 58%, rgba(72,48,20,0.22) 100%)" : "radial-gradient(ellipse at 50% 46%, rgba(0,0,0,0) 44%, rgba(3,5,12,0.58) 100%), linear-gradient(180deg, rgba(0,0,0,0.28) 0%, rgba(0,0,0,0) 20%, rgba(0,0,0,0) 68%, rgba(0,0,0,0.68) 100%)"}; }
  .frost-overlay { position: absolute; inset: 0; pointer-events: none; opacity: 0; background: radial-gradient(ellipse at 50% 50%, rgba(200,235,255,0) 52%, rgba(190,225,250,0.28) 82%, rgba(220,242,255,0.52) 100%); box-shadow: inset 0 0 110px rgba(170,220,255,0.45); }
  .hud-reticle { position: absolute; inset: 0; pointer-events: none; display: flex; align-items: center; justify-content: center; opacity: 0; }
  .hud-reticle svg { width: ${Math.round(Math.min(width, height) * 0.42)}px; height: ${Math.round(Math.min(width, height) * 0.42)}px; filter: drop-shadow(0 0 12px rgba(251,146,60,0.65)); }
  .brand { position: absolute; top: 38px; left: 48px; display: flex; align-items: center; gap: 12px; font-size: 15px; letter-spacing: 0.2em; text-transform: uppercase; font-weight: 700; color: ${pal.primary}; text-shadow: ${pal.isLight ? "none" : "0 2px 10px rgba(0,0,0,0.55)"}; }
  .brand .bar { width: 30px; height: 3px; border-radius: 2px; background: ${pal.accent}; }
  .hud-pill { position: absolute; top: 34px; right: 48px; padding: 7px 15px; border-radius: 999px; border: 1.5px solid ${pal.primary}; background: ${pal.isLight ? "rgba(255,250,240,0.82)" : "rgba(8,12,24,0.62)"}; font-family: "SF Mono", Menlo, monospace; font-size: 14px; letter-spacing: 0.14em; color: ${pal.accent}; }
  .polaroid { position: absolute; top: 96px; left: 68px; width: 320px; padding: 14px 14px 20px; border-radius: 6px; background: ${pal.cardBg}; color: ${pal.cardInk}; box-shadow: 0 26px 60px rgba(0,0,0,0.56); opacity: 0; }
  .polaroid .p-art { height: 196px; border-radius: 4px; background: linear-gradient(135deg, ${pal.secondary}, ${pal.bgTop}); display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 800; font-size: 26px; letter-spacing: 0.12em; overflow: hidden; }
  .polaroid .p-art img { width: 100%; height: 100%; object-fit: cover; filter: grayscale(0.55) sepia(0.22) contrast(1.08); }
  .polaroid h4 { margin-top: 12px; font-size: 18px; font-weight: 700; }
  .polaroid p { margin-top: 4px; font-size: 13px; opacity: 0.78; }
  .callout { position: absolute; right: 56px; top: ${Math.round(height * 0.28)}px; padding: 12px 18px; border-left: 4px solid ${pal.accent}; background: ${pal.isLight ? "rgba(255,250,240,0.88)" : "rgba(8,12,24,0.72)"}; border-radius: 0 8px 8px 0; opacity: 0; }
  .callout .cl { font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase; color: ${pal.primary}; font-weight: 700; }
  .callout .cv { font-size: 22px; font-weight: 700; margin-top: 2px; color: ${pal.ink}; }
  .source-badge { position: absolute; ${isMinimal ? `bottom: 46px; right: 56px;` : `top: 84px; right: 48px;`} max-width: ${Math.round(width * 0.44)}px; padding: 7px 14px; border-radius: 999px; border: 1.5px solid ${pal.isLight ? "rgba(30,41,59,0.28)" : "rgba(255,255,255,0.28)"}; background: ${pal.isLight ? "rgba(255,255,255,0.92)" : "rgba(10,15,28,0.82)"}; color: ${pal.isLight ? "#0f172a" : "#f1f5f9"}; font-size: ${width >= 1500 ? 15 : 14}px; font-weight: 600; letter-spacing: 0.02em; display: flex; align-items: center; gap: 8px; box-shadow: 0 8px 24px rgba(0,0,0,0.24); opacity: 0; pointer-events: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .source-badge::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: ${pal.accent}; flex-shrink: 0; }
  .caption-wrap { position: absolute; left: ${isViralCap ? "44px" : "54px"}; right: ${isViralCap ? "44px" : "54px"}; bottom: ${isPortrait ? "96px" : "52px"}; text-align: ${isViralCap ? "center" : "left"}; }
  .caption-kicker { display: ${isViralCap ? "inline-flex" : "flex"}; align-items: center; gap: 10px; margin-bottom: 8px; font-size: ${Math.round(capBase * 0.72 * capScale)}px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: ${pal.accent}; text-shadow: ${pal.isLight ? "none" : "0 2px 12px rgba(0,0,0,0.85)"}; }
  .caption-kicker .dot { width: 9px; height: 9px; border-radius: 50%; background: ${pal.accent}; }
  .caption-text { max-width: ${isViralCap ? Math.round(width * 0.90) : Math.round(width * 0.78)}px; ${isViralCap ? "margin: 0 auto;" : ""} font-size: ${Math.round(capBase * (isViralCap ? 1.18 : 1) * capScale)}px; line-height: 1.3; font-weight: ${isViralCap ? "900" : "700"}; color: ${isViralCap ? "#ffffff" : capColor}; text-shadow: ${isViralCap ? "-2.5px -2.5px 0 #0f172a, 2.5px -2.5px 0 #0f172a, -2.5px 2.5px 0 #0f172a, 2.5px 2.5px 0 #0f172a, 0 6px 18px rgba(0,0,0,0.72)" : (pal.isLight ? "none" : "0 2px 14px rgba(0,0,0,0.9)")}; }
  .cap-active { color: #fde047; display: inline-block; transform: scale(1.06); }
  .speech-bubble { position: absolute; left: 50%; top: ${isPortrait ? "15%" : "12%"}; transform: translate(-50%, 0) scale(0.7); max-width: ${Math.round(width * 0.76)}px; padding: 14px 26px; border-radius: 24px; border: 3.5px solid #0f172a; background: #ffffff; color: #0f172a; font-size: ${Math.round((isPortrait ? 34 : 30) * capScale)}px; font-weight: 900; line-height: 1.2; text-align: center; box-shadow: 0 10px 28px rgba(0,0,0,0.34); opacity: 0; pointer-events: none; z-index: 18; }
  .speech-bubble::after { content: ""; position: absolute; bottom: -16px; left: 50%; transform: translateX(-50%); width: 0; height: 0; border-left: 14px solid transparent; border-right: 14px solid transparent; border-top: 16px solid #0f172a; }
  .speech-bubble::before { content: ""; position: absolute; bottom: -11px; left: 50%; transform: translateX(-50%); width: 0; height: 0; border-left: 11px solid transparent; border-right: 11px solid transparent; border-top: 13px solid #ffffff; z-index: 1; }
  .event-badge { position: absolute; left: 50%; bottom: ${isPortrait ? "21%" : "19%"}; transform: translate(-50%, 0) scale(0.7); padding: 9px 24px; border-radius: 14px; border: 3px solid #0f172a; background: ${pal.accent}; color: #0f172a; font-size: ${isPortrait ? 26 : 22}px; font-weight: 900; letter-spacing: 0.06em; text-transform: uppercase; box-shadow: 0 8px 22px rgba(0,0,0,0.36); opacity: 0; pointer-events: none; z-index: 18; white-space: nowrap; }
  .top-headline { position: absolute; left: 48px; right: 48px; top: ${isPortrait ? "7.5%" : "6.5%"}; text-align: center; font-size: ${isPortrait ? 46 : 44}px; font-weight: 900; line-height: 1.15; letter-spacing: -0.01em; color: #ffffff; text-shadow: -3px -3px 0 #0f172a, 3px -3px 0 #0f172a, -3px 3px 0 #0f172a, 3px 3px 0 #0f172a, 0 8px 22px rgba(0,0,0,0.58); opacity: 0; pointer-events: none; z-index: 17; }
  .disclaimer-bar { position: absolute; left: 50%; bottom: ${isPortrait ? "19%" : "17%"}; transform: translateX(-50%); max-width: ${Math.round(width * 0.86)}px; padding: 9px 18px; border-radius: 12px; border: 2px solid #facc15; background: rgba(15,23,42,0.88); color: #f8fafc; font-size: ${isPortrait ? 19 : 17}px; font-weight: 600; text-align: center; opacity: 0; pointer-events: none; z-index: 19; }
  .curtain-wipe { position: absolute; inset: 0; pointer-events: none; z-index: 30; transform: translateY(-110%); background-color: #6366f1; background-image: radial-gradient(circle at 20% 25%, #fde047 6px, transparent 7px), radial-gradient(circle at 78% 18%, #fde047 5px, transparent 6px), radial-gradient(circle at 46% 62%, #fde047 7px, transparent 8px), radial-gradient(circle at 82% 74%, #fde047 6px, transparent 7px), radial-gradient(circle at 18% 78%, #fde047 5px, transparent 6px); background-size: 240px 240px; border-bottom: 12px solid #ffffff; box-shadow: 0 18px 46px rgba(15,23,42,0.55); }
  .cinematic-type { position: absolute; left: 72px; bottom: 68px; font-family: "SF Mono", Menlo, monospace; font-size: ${width >= 1500 ? 28 : 22}px; line-height: 1.5; letter-spacing: 0.06em; color: #f5ecd8; text-shadow: 0 2px 18px rgba(0,0,0,0.92); opacity: 0; max-width: ${Math.round(width * 0.62)}px; }
  .endcard { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; background: ${pal.isLight ? "rgba(244,234,213,0.86)" : "rgba(6,8,18,0.78)"}; text-align: center; padding: 60px; opacity: 0; }
  .endcard .eyebrow { font-family: "SF Mono", Menlo, monospace; font-size: 16px; letter-spacing: 0.3em; color: ${pal.primary}; text-transform: uppercase; }
  .endcard .line { width: 140px; height: 3px; border-radius: 2px; background: ${pal.accent}; margin: 20px 0; }
  .endcard h1 { font-size: ${width >= 1500 ? 72 : 52}px; font-weight: 800; line-height: 1.12; color: ${pal.ink}; }
  .endcard p { margin-top: 10px; font-size: ${width >= 1500 ? 28 : 22}px; color: ${pal.accent}; }
  .bar-bg { position: absolute; left: 0; right: 0; bottom: 0; height: 5px; background: rgba(255,255,255,0.16); }
  .bar-fill { height: 100%; width: 0%; background: linear-gradient(90deg, ${pal.secondary}, ${pal.primary}, ${pal.accent}); }
  .seam-flash { position: absolute; inset: 0; pointer-events: none; opacity: 0; mix-blend-mode: screen; background: radial-gradient(circle at 50% 50%, rgba(255,244,214,0.85), rgba(251,146,60,0.28) 55%, rgba(0,0,0,0) 80%); }
  .veil { position: absolute; inset: 0; background: #04060d; opacity: 0; pointer-events: none; }
  `;

  const commonDom = `
  <div id="stage">
    <img id="aiBackdrop" alt="" />
    <canvas id="mainCanvas" width="${width}" height="${height}"></canvas>
    <canvas id="blockCanvas" width="${width}" height="${height}"></canvas>
    ${isHybrid ? `<canvas id="fxCanvas" width="${width}" height="${height}"></canvas>` : ""}
    <div class="vignette"></div>
    <div class="frost-overlay" id="frostOverlay"></div>
    <div class="hud-reticle" id="hudReticle">
      <svg viewBox="0 0 240 240" fill="none" stroke="#fb923c" stroke-width="2">
        <circle cx="120" cy="120" r="88" stroke-dasharray="10 8" opacity="0.82"/>
        <circle cx="120" cy="120" r="56" stroke-width="1.5" opacity="0.68"/>
        <line x1="120" y1="16" x2="120" y2="52"/><line x1="120" y1="188" x2="120" y2="224"/>
        <line x1="16" y1="120" x2="52" y2="120"/><line x1="188" y1="120" x2="224" y2="120"/>
        <circle cx="120" cy="120" r="4" fill="#fb923c"/>
        <path d="M52 52 L68 52 M52 52 L52 68 M188 52 L172 52 M188 52 L188 68 M52 188 L68 188 M52 188 L52 172 M188 188 L172 188 M188 188 L188 172" stroke-width="2.5"/>
        <text x="120" y="26" text-anchor="middle" fill="#fb923c" stroke="none" font-family="SF Mono, Menlo, monospace" font-size="11" letter-spacing="2">LOCK</text>
      </svg>
    </div>
    <div class="brand" style="${isMinimal ? "display:none;" : ""}"><span class="bar"></span><span id="brandText">STORYAI STUDIO · ${is2D ? "2D VECTOR" : isHybrid ? "HYBRID 2D+3D" : "3D DOC"}</span></div>
    <div class="hud-pill" id="hudPill" style="${!isMinimal && job.options.showHud ? "" : "display:none;"}"></div>
    <div class="polaroid" id="polaroid" style="${job.options.showPolaroid ? "" : "display:none;"}">
      <div class="p-art" id="polaroidArt"><span id="polaroidBadge">01</span></div>
      <h4 id="polaroidTitle"></h4>
      <p id="polaroidMeta"></p>
    </div>
    <div class="callout" id="callout" style="${!isMinimal && job.options.showCallouts ? "" : "display:none;"}">
      <div class="cl" id="calloutLabel"></div>
      <div class="cv" id="calloutValue"></div>
    </div>
    <div class="source-badge" id="sourceBadge"></div>
    <div class="speech-bubble" id="speechBubble"></div>
    <div class="event-badge" id="eventBadge"></div>
    <div class="top-headline" id="topHeadline"></div>
    <div class="disclaimer-bar" id="disclaimerBar"></div>
    <div class="caption-wrap" id="captionWrap" style="${!isMinimal && job.options.showCaptions ? "" : "display:none;"}">
      <div class="caption-kicker"><span class="dot"></span><span id="shotTitle"></span></div>
      <div class="caption-text" id="captionText"></div>
    </div>
    <div class="cinematic-type" id="cinematicType"></div>
    <div class="endcard" id="endcard" style="${job.options.showEndcard ? "" : "display:none;"}">
      <div class="eyebrow">${job.subtitle.replace(/</g, "&lt;")}</div>
      <div class="line"></div>
      <h1>${job.title.replace(/</g, "&lt;")}</h1>
      <div class="line"></div>
      <p>Made with StoryAI Studio</p>
    </div>
    <div class="curtain-wipe" id="curtainWipe"></div>
    <div class="seam-flash" id="seamFlash"></div>
    <div class="veil" id="veil"></div>
    <div class="bar-bg" style="${isMinimal ? "display:none;" : ""}"><div class="bar-fill" id="barFill"></div></div>
  </div>
  `;

  const overlayHelperJs = `
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const smooth = (a, b, t) => { const x = clamp((t - a) / Math.max(0.0001, b - a), 0, 1); return x * x * (3 - 2 * x); };
    const easeOutExpo = (x) => { const c = clamp(x, 0, 1); return c >= 1 ? 1 : 1 - Math.pow(2, -10 * c); };
    const easeOutQuint = (x) => { const c = clamp(x, 0, 1); return 1 - Math.pow(1 - c, 5); };
    const easeInQuart = (x) => { const c = clamp(x, 0, 1); return c * c * c * c; };
    const easeOutBack = (x, s = 1.55) => { const c = clamp(x, 0, 1) - 1; return 1 + (s + 1) * c * c * c + s * c * c; };
    const easeInOutCubic = (x) => { const c = clamp(x, 0, 1); return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2; };
    const inSec = (localT, delay, dur) => clamp((localT - delay) / Math.max(0.001, dur), 0, 1);
    const OPTS = ${optsJson};
    const PAL = ${palJson};
    const IS_MINIMAL = OPTS.overlayStyle === "cinematic_minimal";
    let polaroidImgMounted = false;
    let currentAiSrc = "";
    window.__imgCache = {};
    async function preloadStageAssets(tl) {
      const urls = new Set();
      if (tl?.assets?.polaroidImage) urls.add("./" + tl.assets.polaroidImage.replace(/^\\/+/, ""));
      for (const s of (tl?.shots || [])) {
        if (s.sceneImage) urls.add("./" + s.sceneImage.replace(/^\\/+/, ""));
        if (Array.isArray(s.evidenceImages)) {
          for (const u of s.evidenceImages) {
            if (u) urls.add("./" + u.replace(/^\\/+/, ""));
          }
        }
      }
      await Promise.all(Array.from(urls).map((url) => new Promise((resolve) => {
        const img = new Image();
        img.onload = () => { window.__imgCache[url] = img; resolve(); };
        img.onerror = () => resolve();
        img.src = url;
      })));
    }
    function drawImageCover(ctx, img, x, y, w, h) {
      const iw = img.naturalWidth || img.width || 1;
      const ih = img.naturalHeight || img.height || 1;
      const ir = iw / ih;
      const dr = w / h;
      let sx = 0, sy = 0, sw = iw, sh = ih;
      if (ir > dr) {
        sw = ih * dr;
        sx = (iw - sw) * 0.5;
      } else {
        sh = iw / dr;
        sy = (ih - sh) * 0.5;
      }
      ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    }

    function wrapText(ctx, text, maxW, maxLines) {
      const words = String(text || "").split(/\\s+/).filter(Boolean);
      const lines = [];
      let line = "";
      for (const w of words) {
        const test = line ? line + " " + w : w;
        if (ctx.measureText(test).width > maxW && line) {
          lines.push(line);
          line = w;
          if (maxLines && lines.length >= maxLines) return lines;
        } else {
          line = test;
        }
      }
      if (line) lines.push(line);
      return lines;
    }

    function updateAiBackdrop(shot, t, p, localT, dur) {
      const el = document.getElementById("aiBackdrop");
      if (!el) return false;
      if (!shot.sceneImage) {
        el.style.opacity = "0";
        return false;
      }
      const nextSrc = "./" + shot.sceneImage.replace(/^\\/+/, "");
      if (currentAiSrc !== nextSrc) {
        currentAiSrc = nextSrc;
        el.src = nextSrc;
      }
      const move = shot.motionMove || "push_in";
      const kick = 1 - easeOutExpo(inSec(localT, 0, 0.36));
      let scale = 1.08, sx = 1, sy = 1, tx = 0, ty = 0, rot = 0;
      if (move === "push_in") { scale = 1.04 + p * 0.18 + kick * 0.08; ty = -p * 2.2; }
      else if (move === "pull_out") { scale = 1.24 - p * 0.18 + kick * 0.05; }
      else if (move === "pan_left") { scale = 1.15 + kick * 0.06; tx = 4.8 - p * 9.6; }
      else if (move === "pan_right") { scale = 1.15 + kick * 0.06; tx = -4.8 + p * 9.6; }
      else if (move === "dolly_tilt") { scale = 1.12 + p * 0.10 + kick * 0.06; ty = 3.8 - p * 7.6; }
      else if (move === "handheld_tense") { scale = 1.12 + p * 0.10 + kick * 0.06; tx = Math.sin(t * 10.5) * 0.85; ty = Math.cos(t * 8.4) * 0.65; }
      // 1x real-time slapstick moves (no freeze-frames, no slow-motion)
      else if (move === "squash_bounce") {
        const b = Math.abs(Math.sin(localT * 6.5)) * Math.exp(-localT * 0.7);
        scale = 1.06 + p * 0.08;
        sx = 1 + b * 0.06;
        sy = 1 - b * 0.06;
        ty = -Math.abs(Math.sin(localT * 6.5)) * 2.2;
      } else if (move === "snap_zoom") {
        const step = Math.floor(clamp(p, 0, 0.99) * 3);
        const stepP = (clamp(p, 0, 0.99) * 3) - step;
        scale = 1.04 + step * 0.085 + easeOutExpo(stepP * 2.6) * 0.04;
      } else if (move === "zip_pan") {
        scale = 1.18;
        tx = 6.5 - easeInOutCubic(p) * 13.0;
        rot = Math.sin(p * Math.PI) * -1.8;
      } else if (move === "tip_toe") {
        const stepBounce = Math.abs(Math.sin(localT * 5.2));
        scale = 1.05 + p * 0.08;
        ty = -stepBounce * 1.4;
        tx = Math.sin(localT * 2.6) * 1.4;
      } else if (move === "recoil_shake") {
        const hit = Math.exp(-localT * 4.2);
        scale = 1.08 + hit * 0.08 + p * 0.06;
        tx = Math.sin(localT * 48) * hit * 2.8;
        ty = Math.cos(localT * 41) * hit * 2.2;
        rot = Math.sin(localT * 36) * hit * 2.4;
      } else if (move === "deadpan_push") {
        scale = 1.02 + p * 0.05;
      }
      el.style.opacity = "1";
      el.style.transform = "translate(" + tx.toFixed(2) + "%, " + ty.toFixed(2) + "%) rotate(" + rot.toFixed(2) + "deg) scale(" + (scale * sx).toFixed(3) + ", " + (scale * sy).toFixed(3) + ")";
      return true;
    }

    // 7 Modular Deterministic Scene Block Renderers
    function drawCharacter2D(ctx, t, p, localT, mood, speaking, cx, cy, U) {
      ctx.save();
      ctx.translate(cx, cy);
      const bob = Math.sin(t * (speaking ? 4.2 : 2.8)) * (speaking ? 8 : 5);
      const enter = easeOutBack(inSec(localT, 0, 0.42), 1.6);
      const sway = Math.sin(t * 1.9) * 0.035;
      ctx.scale(0.68 + 0.32 * enter, 0.68 + 0.32 * enter);
      ctx.rotate(sway);
      ctx.translate(0, bob + (1 - easeOutExpo(inSec(localT, 0, 0.35))) * 34);

      // Soft studio halo + expanding pulse rings
      const halo = ctx.createRadialGradient(0, -U * 0.06, 12, 0, -U * 0.06, U * 0.38);
      halo.addColorStop(0, PAL.primary + "55");
      halo.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(0, -U * 0.06, U * 0.38, 0, Math.PI * 2); ctx.fill();

      for (let r = 0; r < 2; r++) {
        const rp = (t * 0.65 + r * 0.5) % 1;
        ctx.strokeStyle = (r === 0 ? PAL.accent : PAL.primary) + Math.round((1 - rp) * 140).toString(16).padStart(2, "0");
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, -U * 0.06, U * (0.20 + rp * 0.24), 0, Math.PI * 2); ctx.stroke();
      }

      // Drifting accent sparks
      for (let i = 0; i < 10; i++) {
        const a = i * 0.628 + t * (0.55 + (i % 3) * 0.18);
        const d = U * (0.24 + 0.09 * Math.sin(t * 2.1 + i));
        ctx.fillStyle = i % 2 === 0 ? PAL.accent : PAL.primary;
        ctx.beginPath(); ctx.arc(Math.cos(a) * d, -U * 0.05 + Math.sin(a) * d * 0.72, 4 + (i % 3) * 2.5, 0, Math.PI * 2); ctx.fill();
      }

      // Torso
      ctx.fillStyle = PAL.secondary;
      ctx.beginPath(); ctx.roundRect(-U * 0.13, U * 0.03, U * 0.26, U * 0.24, [U * 0.09, U * 0.09, 18, 18]); ctx.fill();
      ctx.fillStyle = PAL.accent;
      ctx.beginPath(); ctx.moveTo(-U * 0.03, U * 0.03); ctx.lineTo(U * 0.03, U * 0.03); ctx.lineTo(0, U * 0.13); ctx.closePath(); ctx.fill();

      // Expressive waving/pointing arm
      const armAng = -0.38 + Math.sin(t * 5.2) * (mood === "excited" ? 0.38 : 0.20) - easeOutBack(inSec(localT, 0.1, 0.36)) * 0.26;
      ctx.save();
      ctx.translate(U * 0.11, U * 0.08);
      ctx.rotate(armAng);
      ctx.fillStyle = PAL.secondary;
      ctx.beginPath(); ctx.roundRect(0, -14, U * 0.14, 28, 14); ctx.fill();
      ctx.fillStyle = "#f2c6a0";
      ctx.beginPath(); ctx.arc(U * 0.14, 0, 16, 0, Math.PI * 2); ctx.fill();
      ctx.restore();

      // Neck & head
      ctx.fillStyle = "#e0af88";
      ctx.fillRect(-U * 0.032, -U * 0.02, U * 0.064, U * 0.07);
      ctx.fillStyle = "#f2c6a0";
      ctx.beginPath(); ctx.arc(0, -U * 0.11, U * 0.11, 0, Math.PI * 2); ctx.fill();

      // Hair / stylized cap
      ctx.fillStyle = PAL.isLight ? "#2b2118" : "#111626";
      ctx.beginPath(); ctx.arc(0, -U * 0.13, U * 0.112, Math.PI * 1.05, Math.PI * 1.98); ctx.fill();

      // Eyes with deterministic blink
      const blink = ((t * 0.85) % 3.2) < 0.10 ? 0.12 : 1;
      const eyeLook = Math.sin(t * 2.1) * 5;
      for (const side of [-1, 1]) {
        ctx.fillStyle = "#ffffff";
        ctx.beginPath(); ctx.ellipse(side * U * 0.042, -U * 0.115, 13, 13 * blink, 0, 0, Math.PI * 2); ctx.fill();
        if (blink > 0.3) {
          ctx.fillStyle = "#111626";
          ctx.beginPath(); ctx.arc(side * U * 0.042 + eyeLook, -U * 0.115, 6.5, 0, Math.PI * 2); ctx.fill();
        }
        // Eyebrows based on mood
        ctx.strokeStyle = "#111626"; ctx.lineWidth = 4; ctx.lineCap = "round";
        const tilt = mood === "tense" ? side * 6 : mood === "curious" ? (side === 1 ? -5 : 2) : 0;
        ctx.beginPath();
        ctx.moveTo(side * U * 0.042 - 12, -U * 0.145 - tilt);
        ctx.lineTo(side * U * 0.042 + 12, -U * 0.145 + tilt);
        ctx.stroke();
      }

      // Speaking animated mouth
      const mouthOpen = speaking ? (0.35 + 0.65 * Math.abs(Math.sin(t * 15.5))) : 0.12;
      ctx.fillStyle = "#7a2e2e";
      ctx.beginPath();
      if (mood === "tense") {
        ctx.roundRect(-14, -U * 0.068, 28, 4 + mouthOpen * 10, 4);
      } else {
        ctx.ellipse(0, -U * 0.065, 14, 4 + mouthOpen * 11, 0, 0, Math.PI);
      }
      ctx.fill();
      ctx.restore();
    }

    function drawChartData(ctx, shot, t, p, localT, W, H) {
      const pts = (Array.isArray(shot.dataPoints) && shot.dataPoints.length >= 2)
        ? shot.dataPoints
        : [{ label: "Q1", value: 28 }, { label: "Q2", value: 52 }, { label: "Q3", value: 89 }, { label: "Q4", value: 74 }];
      const maxV = Math.max(...pts.map(d => d.value), 1);
      const padX = W * 0.16, padY = H * 0.24, plotW = W - padX * 2, plotH = H * 0.48;
      const baseY = padY + plotH;

      const panelEnter = easeOutBack(inSec(localT, 0, 0.32), 1.35);
      ctx.save();
      ctx.translate(W / 2, padY + plotH / 2);
      ctx.scale(0.86 + 0.14 * panelEnter, 0.86 + 0.14 * panelEnter);
      ctx.translate(-W / 2, -(padY + plotH / 2));

      ctx.fillStyle = PAL.isLight ? "rgba(255,250,240,0.94)" : "rgba(7,12,24,0.88)";
      ctx.strokeStyle = PAL.primary + "88";
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.roundRect(padX - 42, padY - 56, plotW + 84, plotH + 124, 18); ctx.fill(); ctx.stroke();

      // Grid lines
      ctx.strokeStyle = "rgba(255,255,255,0.14)";
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        const y = baseY - (plotH * i) / 4;
        ctx.beginPath(); ctx.moveTo(padX, y); ctx.lineTo(padX + plotW, y); ctx.stroke();
      }

      const step = plotW / pts.length;
      const barW = Math.min(118, step * 0.54);
      const lineCoords = [];
      pts.forEach((d, idx) => {
        const grow = easeOutBack(inSec(localT, 0.14 + idx * 0.09, 0.42), 1.45);
        const cx = padX + step * idx + step * 0.5;
        const h = Math.max(0, (d.value / maxV) * (plotH * 0.88) * grow);
        const isLast = idx === pts.length - 1;
        ctx.save();
        if (isLast) {
          ctx.shadowColor = PAL.accent;
          ctx.shadowBlur = 18 + Math.sin(t * 7.5) * 10;
        }
        ctx.fillStyle = isLast ? PAL.accent : PAL.primary;
        ctx.beginPath(); ctx.roundRect(cx - barW / 2, baseY - h, barW, h, [10, 10, 0, 0]); ctx.fill();
        ctx.restore();
        lineCoords.push([cx, baseY - h]);

        ctx.fillStyle = PAL.ink;
        ctx.font = "800 30px -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(String(Math.round(d.value * clamp(grow, 0, 1))), cx, baseY - h - 14);
        ctx.fillStyle = PAL.primary;
        ctx.font = "700 22px -apple-system, sans-serif";
        ctx.fillText(d.label, cx, baseY + 38);
      });

      // Fast animated trend line + glowing tip dot
      const lp = easeOutExpo(inSec(localT, 0.24, 0.65));
      if (lineCoords.length >= 2 && lp > 0.01) {
        ctx.strokeStyle = PAL.accent;
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        const segTotal = lineCoords.length - 1;
        const targetF = lp * segTotal;
        let tipX = lineCoords[0][0], tipY = lineCoords[0][1];
        ctx.moveTo(tipX, tipY);
        for (let i = 0; i < segTotal; i++) {
          if (targetF <= i) break;
          const k = clamp(targetF - i, 0, 1);
          tipX = lineCoords[i][0] + (lineCoords[i + 1][0] - lineCoords[i][0]) * k;
          tipY = lineCoords[i][1] + (lineCoords[i + 1][1] - lineCoords[i][1]) * k;
          ctx.lineTo(tipX, tipY);
        }
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.shadowColor = PAL.accent; ctx.shadowBlur = 18;
        ctx.beginPath(); ctx.arc(tipX, tipY, 8 + Math.sin(t * 9) * 2, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.restore();
    }

    function drawPaperHighlight(ctx, shot, t, p, localT, W, H) {
      const cardW = Math.min(W * 0.72, 1100), cardH = Math.min(H * 0.50, 480);
      const cx = W / 2, cy = H * 0.45;
      const enter = easeOutBack(inSec(localT, 0, 0.34), 1.45);
      const rot = -0.08 + 0.06 * easeOutExpo(inSec(localT, 0, 0.38)) + Math.sin(t * 1.1) * 0.006;
      ctx.save();
      ctx.translate(cx, cy + (1 - enter) * 62);
      ctx.rotate(rot);
      ctx.scale(0.86 + 0.14 * enter, 0.86 + 0.14 * enter);
      ctx.fillStyle = "#f4efe2";
      ctx.shadowColor = "rgba(0,0,0,0.48)";
      ctx.shadowBlur = 46;
      ctx.beginPath(); ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 10); ctx.fill();
      ctx.shadowBlur = 0;

      // Newspaper masthead + authentic archival stamp & footer citation
      ctx.fillStyle = "#2b2520";
      ctx.font = "800 20px Georgia, serif";
      ctx.textAlign = "left";
      ctx.fillText((shot.tag || "ARCHIVE REPORT").toUpperCase(), -cardW / 2 + 54, -cardH / 2 + 56);
      ctx.save();
      ctx.translate(cardW / 2 - 140, -cardH / 2 + 48);
      ctx.rotate(0.06);
      ctx.strokeStyle = "#b91c1c";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-72, -18, 144, 34);
      ctx.fillStyle = "#b91c1c";
      ctx.font = "800 13px SF Mono, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.fillText(shot.yearLabel || "ARCHIVE DOC", 0, 4);
      ctx.restore();
      ctx.fillStyle = "#2b2520";
      ctx.fillRect(-cardW / 2 + 54, -cardH / 2 + 72, cardW - 108, 3);
      ctx.fillStyle = "rgba(43,37,32,0.22)";
      ctx.fillRect(-cardW / 2 + 54, -cardH / 2 + 79, cardW - 108, 1);

      // Subtle ruled document background lines
      ctx.strokeStyle = "rgba(43,37,32,0.08)";
      ctx.lineWidth = 1;
      for (let ry = -cardH / 2 + 122; ry < cardH / 2 - 64; ry += 42) {
        ctx.beginPath(); ctx.moveTo(-cardW / 2 + 54, ry); ctx.lineTo(cardW / 2 - 54, ry); ctx.stroke();
      }

      // Quote with brisk animated Vox neon highlighter brush
      const quote = shot.highlightQuote || shot.narration || shot.title || "";
      ctx.font = "700 " + (W >= 1500 ? 40 : 30) + "px Georgia, serif";
      const lines = wrapText(ctx, quote, cardW - 120, 4);
      const sweep = easeOutExpo(inSec(localT, 0.25, 1.35));
      const lh = W >= 1500 ? 64 : 48;
      const startY = -((lines.length - 1) * lh) / 2 + 4;

      lines.forEach((ln, idx) => {
        const ly = startY + idx * lh;
        const lw = ctx.measureText(ln).width;
        const lp = clamp(sweep * lines.length - idx, 0, 1);
        if (lp > 0) {
          ctx.fillStyle = "rgba(250, 204, 21, 0.82)";
          ctx.beginPath(); ctx.roundRect(-cardW / 2 + 50, ly - lh * 0.62, (lw + 18) * lp, lh * 0.78, 6); ctx.fill();
        }
        ctx.fillStyle = "#181512";
        ctx.fillText(ln, -cardW / 2 + 58, ly);
      });

      // Archival footer citation rule
      ctx.fillStyle = "rgba(43,37,32,0.22)";
      ctx.fillRect(-cardW / 2 + 54, cardH / 2 - 52, cardW - 108, 1.5);
      ctx.fillStyle = "#57534e";
      ctx.font = "600 17px -apple-system, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(shot.sourceCitation || ("Tư liệu tham chiếu · " + (shot.tag || "ARCHIVE")), -cardW / 2 + 54, cardH / 2 - 24);
      ctx.restore();
    }

    function drawMapRoute(ctx, shot, t, p, localT, W, H) {
      const from = shot.mapRoute?.from || "A";
      const to = shot.mapRoute?.to || "B";
      const mx = W * 0.14, my = H * 0.18, mw = W * 0.72, mh = H * 0.54;
      const enter = easeOutBack(inSec(localT, 0, 0.30), 1.3);
      ctx.save();
      ctx.translate(W / 2, my + mh / 2);
      ctx.scale(0.88 + 0.12 * enter, 0.88 + 0.12 * enter);
      ctx.translate(-W / 2, -(my + mh / 2));

      ctx.fillStyle = PAL.isLight ? "rgba(240,232,214,0.92)" : "rgba(7,15,28,0.90)";
      ctx.strokeStyle = PAL.primary + "88";
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.roundRect(mx, my, mw, mh, 18); ctx.fill(); ctx.stroke();

      // Tactical coordinate grid
      ctx.strokeStyle = PAL.primary + "24";
      ctx.lineWidth = 1;
      for (let x = mx + 60; x < mx + mw; x += 64) { ctx.beginPath(); ctx.moveTo(x, my); ctx.lineTo(x, my + mh); ctx.stroke(); }
      for (let y = my + 60; y < my + mh; y += 64) { ctx.beginPath(); ctx.moveTo(mx, y); ctx.lineTo(mx + mw, y); ctx.stroke(); }

      // Stylized landmass silhouettes
      ctx.fillStyle = PAL.secondary + "44";
      ctx.beginPath(); ctx.ellipse(mx + mw * 0.25, my + mh * 0.55, mw * 0.2, mh * 0.3, -0.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(mx + mw * 0.73, my + mh * 0.42, mw * 0.19, mh * 0.26, 0.15, 0, Math.PI * 2); ctx.fill();

      const p1 = [mx + mw * 0.22, my + mh * 0.64];
      const p2 = [mx + mw * 0.76, my + mh * 0.34];
      const ctrl = [mx + mw * 0.48, my + mh * 0.14];
      const prog = easeInOutCubic(inSec(localT, 0.22, 1.55));

      // Animated dashed arc
      ctx.strokeStyle = PAL.accent;
      ctx.lineWidth = 5.5;
      ctx.setLineDash([14, 10]);
      ctx.lineDashOffset = -t * 42;
      ctx.beginPath();
      for (let i = 0; i <= 44; i++) {
        const u = (i / 44) * prog;
        const x = (1 - u) * (1 - u) * p1[0] + 2 * (1 - u) * u * ctrl[0] + u * u * p2[0];
        const y = (1 - u) * (1 - u) * p1[1] + 2 * (1 - u) * u * ctrl[1] + u * u * p2[1];
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Moving arrow head + glow trail
      const hx = (1 - prog) * (1 - prog) * p1[0] + 2 * (1 - prog) * prog * ctrl[0] + prog * prog * p2[0];
      const hy = (1 - prog) * (1 - prog) * p1[1] + 2 * (1 - prog) * prog * ctrl[1] + prog * prog * p2[1];
      const dx = 2 * (1 - prog) * (ctrl[0] - p1[0]) + 2 * prog * (p2[0] - ctrl[0]);
      const dy = 2 * (1 - prog) * (ctrl[1] - p1[1]) + 2 * prog * (p2[1] - ctrl[1]);
      const ang = Math.atan2(dy, dx);
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(ang);
      ctx.fillStyle = PAL.accent;
      ctx.shadowColor = PAL.accent; ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-10, -10); ctx.lineTo(-5, 0); ctx.lineTo(-10, 10); ctx.closePath(); ctx.fill();
      ctx.restore();

      // Pulsing radar rings & pins
      for (const [pt, label, color] of [[p1, from, PAL.primary], [p2, to, "#ef4444"]]) {
        const rp = (t * 0.95) % 1;
        ctx.strokeStyle = color + Math.round((1 - rp) * 180).toString(16).padStart(2, "0");
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(pt[0], pt[1], 16 + rp * 42, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(pt[0], pt[1], 14, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "#fff"; ctx.lineWidth = 3; ctx.stroke();
        ctx.fillStyle = PAL.ink;
        ctx.font = "800 26px -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(label, pt[0], pt[1] + 46);
      }
      ctx.restore();
    }

    function drawCompareSplit(ctx, shot, t, p, localT, W, H) {
      const enter = easeOutBack(inSec(localT, 0.05, 0.38), 1.5);
      ctx.save();
      const boxW = W * 0.36, boxH = H * 0.44, cy = H * 0.45;
      const gap = 36;
      const drawPane = (cx, title, value, color, dir) => {
        ctx.save();
        ctx.translate(cx + dir * (1 - enter) * 140, cy);
        ctx.fillStyle = PAL.isLight ? "rgba(255,250,240,0.95)" : "rgba(10,16,30,0.88)";
        ctx.strokeStyle = color;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.roundRect(-boxW / 2, -boxH / 2, boxW, boxH, 18); ctx.fill(); ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = "800 22px -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(title, 0, -48);
        ctx.fillStyle = PAL.ink;
        ctx.font = "800 42px -apple-system, sans-serif";
        ctx.fillText(value, 0, 24);
        ctx.restore();
      };
      drawPane(W / 2 - boxW / 2 - gap / 2, shot.calloutLabel || "TRƯỚC / A", shot.title || "Điểm A", PAL.primary, -1);
      drawPane(W / 2 + boxW / 2 + gap / 2, shot.tag || "SAU / B", shot.calloutValue || "Điểm B", PAL.accent, 1);

      const vsPop = easeOutBack(inSec(localT, 0.18, 0.32), 2.1);
      const shock = inSec(localT, 0.18, 0.55);
      if (shock > 0 && shock < 1) {
        ctx.strokeStyle = PAL.accent + Math.round((1 - shock) * 200).toString(16).padStart(2, "0");
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(W / 2, cy, 34 + shock * 82, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.save();
      ctx.translate(W / 2, cy);
      ctx.scale(vsPop, vsPop);
      ctx.fillStyle = PAL.accent;
      ctx.beginPath(); ctx.arc(0, 0, 36, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#111";
      ctx.font = "900 24px -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("VS", 0, 8);
      ctx.restore();
      ctx.restore();
    }

    function drawTimelineEra(ctx, shot, t, p, localT, W, H) {
      const y = H * 0.48, startX = W * 0.12, endX = W * 0.88;
      const prog = easeOutExpo(inSec(localT, 0.12, 0.95));
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.25)";
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(startX, y); ctx.lineTo(endX, y); ctx.stroke();

      ctx.strokeStyle = PAL.accent;
      ctx.shadowColor = PAL.accent; ctx.shadowBlur = 12;
      ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(startX, y); ctx.lineTo(startX + (endX - startX) * prog, y); ctx.stroke();
      ctx.shadowBlur = 0;

      const year = shot.yearLabel || "1972";
      const count = 4;
      for (let i = 0; i < count; i++) {
        const nx = startX + ((endX - startX) * i) / (count - 1);
        const nodePop = easeOutBack(inSec(localT, 0.16 + i * 0.12, 0.30), 1.8);
        const active = prog >= i / (count - 1) - 0.05;
        if (active && i === 1) {
          const rp = (t * 0.9) % 1;
          ctx.strokeStyle = PAL.accent + Math.round((1 - rp) * 190).toString(16).padStart(2, "0");
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(nx, y, 22 + rp * 38, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.fillStyle = active ? PAL.accent : PAL.secondary;
        ctx.beginPath(); ctx.arc(nx, y, (i === 1 ? 22 : 12) * Math.max(0.2, nodePop), 0, Math.PI * 2); ctx.fill();
        if (i === 1) {
          const yPop = easeOutBack(inSec(localT, 0.18, 0.38), 1.7);
          const yScale = 1.4 - 0.4 * yPop;
          ctx.save();
          ctx.translate(nx, y - 62);
          ctx.scale(yScale, yScale);
          ctx.fillStyle = PAL.accent;
          ctx.font = "900 " + (W >= 1500 ? 82 : 56) + "px SF Mono, Menlo, monospace";
          ctx.textAlign = "center";
          ctx.fillText(year, 0, 0);
          ctx.restore();
          ctx.fillStyle = PAL.ink;
          ctx.font = "700 30px -apple-system, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(shot.title || "", nx, y + 68);
        }
      }
      ctx.restore();
    }

    function drawEvidenceBoard(ctx, shot, t, p, localT, W, H) {
      const cards = [
        [W * 0.25, H * 0.34, -0.08, shot.tag || "MANH MỐI 1"],
        [W * 0.50, H * 0.52, 0.04, shot.title || "TRUNG TÂM"],
        [W * 0.75, H * 0.32, 0.09, shot.calloutValue || "KẾT LUẬN"],
      ];
      ctx.save();
      ctx.fillStyle = "rgba(10,12,18,0.88)";
      ctx.fillRect(0, 0, W, H);

      // Pulsing target ring around center clue
      const rp = (t * 0.85) % 1;
      ctx.strokeStyle = "rgba(239,68,68," + ((1 - rp) * 0.72).toFixed(2) + ")";
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cards[1][0], cards[1][1], 130 + rp * 80, 0, Math.PI * 2); ctx.stroke();

      // Animated red yarn strings whipping taut
      const lineP = easeOutExpo(inSec(localT, 0.38, 0.85));
      ctx.strokeStyle = "#dc2626";
      ctx.lineWidth = 4.5;
      const drawString = (a, b, k) => {
        if (k <= 0.01) return;
        ctx.beginPath(); ctx.moveTo(a[0], a[1] - 90);
        ctx.lineTo(a[0] + (b[0] - a[0]) * k, (a[1] - 90) + ((b[1] - 90) - (a[1] - 90)) * k);
        ctx.stroke();
      };
      drawString(cards[0], cards[1], clamp(lineP * 1.4, 0, 1));
      drawString(cards[1], cards[2], clamp(lineP * 1.4 - 0.35, 0, 1));

      cards.forEach(([x, y, rot, label], idx) => {
        const pop = easeOutBack(inSec(localT, idx * 0.14, 0.32), 1.65);
        ctx.save();
        ctx.translate(x, y + (1 - easeOutExpo(inSec(localT, idx * 0.14, 0.32))) * -38);
        ctx.rotate(rot + (1 - pop) * 0.12);
        ctx.scale(0.68 + 0.32 * pop, 0.68 + 0.32 * pop);
        ctx.fillStyle = "#f4efe2";
        ctx.shadowColor = "rgba(0,0,0,0.58)"; ctx.shadowBlur = 32;
        ctx.beginPath(); ctx.roundRect(-125, -100, 250, 220, 6); ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = idx === 1 ? "#2b1610" : "#1f2937";
        ctx.fillRect(-108, -82, 216, 140);
        const evRel = (Array.isArray(shot.evidenceImages) && shot.evidenceImages[idx]) || (idx === 1 && window.__polaroidRel) || "";
        const evUrl = evRel ? ("./" + evRel.replace(/^\\/+/, "")) : "";
        const evImg = evUrl ? window.__imgCache[evUrl] : null;
        if (evImg && evImg.complete && evImg.naturalWidth > 0) {
          ctx.save();
          ctx.beginPath(); ctx.rect(-108, -82, 216, 140); ctx.clip();
          drawImageCover(ctx, evImg, -108, -82, 216, 140);
          ctx.fillStyle = "rgba(18,12,8,0.16)";
          ctx.fillRect(-108, -82, 216, 140);
          ctx.restore();
        }
        ctx.fillStyle = "#1a1715";
        ctx.font = "800 20px -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(label.slice(0, 18), 0, 92);
        // Red thumbtack pin
        ctx.fillStyle = "#c92a2a";
        ctx.beginPath(); ctx.arc(0, -90, 9, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      });

      // Rounded archival citation pill below evidence board
      if (shot.sourceCitation) {
        const pillText = shot.sourceCitation;
        ctx.font = "700 18px -apple-system, sans-serif";
        const pw = Math.min(W * 0.76, ctx.measureText(pillText).width + 44);
        const py = H * 0.78;
        const pillEnter = easeOutExpo(inSec(localT, 0.35, 0.36));
        ctx.save();
        ctx.globalAlpha = pillEnter;
        ctx.translate(W / 2, py + (1 - pillEnter) * 18);
        ctx.fillStyle = "#f8fafc";
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.roundRect(-pw / 2, -20, pw, 40, 20); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#0f172a";
        ctx.textAlign = "center";
        ctx.fillText(pillText, 0, 6);
        ctx.restore();
      }
      ctx.restore();
    }

    function drawLiveCounter(ctx, shot, t, p, localT, W, H) {
      const spec = shot.counterSpec || { from: 0, to: 30, unit: "giây", mode: "circle" };
      const prog = easeInOutCubic(clamp(p * 1.12, 0, 1));
      const val = Math.round(spec.from + (spec.to - spec.from) * prog);
      const unit = spec.unit || "giây";
      ctx.save();
      if (spec.mode === "bar") {
        const bw = W * 0.72, bh = Math.min(82, H * 0.08), bx = (W - bw) / 2, by = H * 0.44;
        ctx.fillStyle = "rgba(15,23,42,0.78)";
        ctx.strokeStyle = "#f8fafc";
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, bh / 2); ctx.fill(); ctx.stroke();
        const fw = Math.max(bh, bw * prog);
        const grad = ctx.createLinearGradient(bx, by, bx + bw, by);
        grad.addColorStop(0, PAL.primary);
        grad.addColorStop(1, PAL.accent);
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.roundRect(bx + 4, by + 4, fw - 8, bh - 8, (bh - 8) / 2); ctx.fill();
        ctx.fillStyle = "#fde047";
        ctx.shadowColor = "#fde047"; ctx.shadowBlur = 18;
        ctx.beginPath(); ctx.roundRect(bx + fw - 12, by - 12, 10, bh + 24, 5); ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = "#ffffff";
        ctx.font = "800 " + (W >= 1500 ? 32 : 28) + "px -apple-system, sans-serif";
        ctx.textAlign = "left";
        ctx.fillText(spec.startLabel || (spec.from + " " + unit), bx, by + bh + 44);
        ctx.textAlign = "right";
        ctx.fillText(spec.endLabel || (spec.to + " " + unit), bx + bw, by + bh + 44);
      } else {
        const r = Math.min(W, H) * 0.165;
        const cx = W * 0.5, cy = H * 0.46;
        const enter = easeOutBack(inSec(localT, 0, 0.34), 1.6);
        ctx.translate(cx, cy);
        ctx.scale(0.75 + 0.25 * enter, 0.75 + 0.25 * enter);
        ctx.fillStyle = "rgba(15,23,42,0.88)";
        ctx.beginPath(); ctx.arc(0, 0, r + 18, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.2)";
        ctx.lineWidth = 18;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = prog > 0.72 ? "#ef4444" : PAL.accent;
        ctx.lineWidth = 18;
        ctx.lineCap = "round";
        ctx.beginPath(); ctx.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog); ctx.stroke();
        ctx.fillStyle = "#fde047";
        ctx.font = "900 " + Math.round(r * 0.62) + "px -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(String(val), 0, r * 0.12);
        ctx.fillStyle = "#f8fafc";
        ctx.font = "800 " + Math.round(r * 0.26) + "px -apple-system, sans-serif";
        ctx.fillText(unit, 0, r * 0.46);
      }
      ctx.restore();
    }

    function drawRadialHub(ctx, shot, t, p, localT, W, H) {
      const items = (Array.isArray(shot.radialItems) && shot.radialItems.length > 0)
        ? shot.radialItems
        : [{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }];
      const cx = W * 0.5, cy = H * 0.47;
      const radX = Math.min(W * 0.30, 360), radY = Math.min(H * 0.22, 240);
      const hubPop = easeOutBack(inSec(localT, 0, 0.36), 1.6);
      ctx.save();
      items.forEach((item, idx) => {
        const ang = (idx / items.length) * Math.PI * 2 - Math.PI * 0.75;
        const ix = cx + Math.cos(ang) * radX;
        const iy = cy + Math.sin(ang) * radY;
        const ap = easeOutExpo(inSec(localT, 0.12 + idx * 0.10, 0.34));
        ctx.strokeStyle = PAL.accent;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(cx + (ix - cx) * 0.28, cy + (iy - cy) * 0.28);
        ctx.lineTo(cx + (ix - cx) * (0.28 + 0.46 * ap), cy + (iy - cy) * (0.28 + 0.46 * ap));
        ctx.stroke();

        const pop = easeOutBack(inSec(localT, 0.16 + idx * 0.10, 0.34), 1.7);
        ctx.save();
        ctx.translate(ix, iy);
        ctx.scale(0.65 + 0.35 * pop, 0.65 + 0.35 * pop);
        ctx.fillStyle = "rgba(15,23,42,0.92)";
        ctx.strokeStyle = PAL.primary;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(0, 0, 74, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.font = "800 22px -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(String(item.label || "").slice(0, 14), 0, item.value ? -4 : 8);
        if (item.value) {
          ctx.fillStyle = PAL.accent;
          ctx.font = "700 18px -apple-system, sans-serif";
          ctx.fillText(String(item.value).slice(0, 14), 0, 24);
        }
        ctx.restore();
      });
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(0.7 + 0.3 * hubPop, 0.7 + 0.3 * hubPop);
      ctx.fillStyle = PAL.accent;
      ctx.shadowColor = PAL.accent; ctx.shadowBlur = 26;
      ctx.beginPath(); ctx.arc(0, 0, 88, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#0f172a";
      ctx.font = "900 24px -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(String(shot.tag || "TÂM").slice(0, 12), 0, 8);
      ctx.restore();
      ctx.restore();
    }

    function drawMiniHost(ctx, t, localT, speaking, W, H) {
      const enter = easeOutBack(inSec(localT, 0.08, 0.36), 1.6);
      const scale = Math.min(W, H) / 1080 * 0.72;
      const hx = W > H ? 116 : 96;
      const hy = H - (W > H ? 168 : 290);
      ctx.save();
      ctx.translate(hx, hy + (1 - enter) * 40 + Math.sin(t * (speaking ? 5.2 : 2.6)) * 5);
      ctx.scale(scale * (0.7 + 0.3 * enter), scale * (0.7 + 0.3 * enter));
      ctx.fillStyle = "#f59e0b";
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.roundRect(-34, -8, 68, 80, [24, 24, 12, 12]); ctx.fill(); ctx.stroke();
      const ang = -0.35 + Math.sin(t * 4.5) * 0.14;
      ctx.save();
      ctx.translate(28, 12);
      ctx.rotate(ang);
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath(); ctx.roundRect(0, -10, 56, 20, 10); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#f3c6a0";
      ctx.beginPath(); ctx.arc(58, 0, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = "#f3c6a0";
      ctx.beginPath(); ctx.arc(0, -46, 40, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#1e293b";
      ctx.beginPath(); ctx.arc(0, -52, 41, Math.PI * 1.05, Math.PI * 1.96); ctx.fill();
      ctx.fillStyle = "#0f172a";
      ctx.beginPath(); ctx.arc(-14, -44, 5, 0, Math.PI * 2); ctx.arc(14, -44, 5, 0, Math.PI * 2); ctx.fill();
      const mo = speaking ? (0.3 + 0.7 * Math.abs(Math.sin(t * 14))) : 0.12;
      ctx.fillStyle = "#7f1d1d";
      ctx.beginPath(); ctx.ellipse(0, -26, 9, 2 + mo * 7, 0, 0, Math.PI); ctx.fill();
      ctx.restore();
    }

    function drawComicVfx(ctx, shot, t, localT, W, H) {
      const vfx = shot.vfx || "none";
      if (vfx === "dust_puff" || vfx === "smoke_poof") {
        const dp = clamp(localT / 0.85, 0, 1);
        ctx.save();
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2;
          const dist = 28 + dp * (vfx === "smoke_poof" ? 190 : 120);
          const r = (vfx === "smoke_poof" ? 44 : 26) * (1 - dp * 0.55);
          ctx.fillStyle = "rgba(255,255,255," + ((1 - dp) * 0.78).toFixed(2) + ")";
          ctx.beginPath();
          ctx.arc(W * 0.5 + Math.cos(a) * dist, H * 0.62 + Math.sin(a) * dist * 0.55, Math.max(4, r), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else if (vfx === "impact_ring") {
        const ip = clamp(localT / 0.55, 0, 1);
        if (ip < 1) {
          ctx.save();
          ctx.strokeStyle = "rgba(253,224,71," + ((1 - ip) * 0.9).toFixed(2) + ")";
          ctx.lineWidth = Math.max(2, 14 * (1 - ip));
          ctx.beginPath(); ctx.arc(W * 0.5, H * 0.5, 42 + easeOutExpo(ip) * 260, 0, Math.PI * 2); ctx.stroke();
          ctx.restore();
        }
      } else if (vfx === "steam_ears") {
        ctx.save();
        for (const side of [-1, 1]) {
          for (let k = 0; k < 3; k++) {
            const sp = (t * 2.2 + k * 0.33) % 1;
            ctx.fillStyle = "rgba(255,255,255," + ((1 - sp) * 0.75).toFixed(2) + ")";
            ctx.beginPath();
            ctx.arc(W * 0.5 + side * (110 + sp * 95), H * 0.42 - sp * 45, 10 + sp * 16, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }
    }

    function renderSceneBlock(shot, t, p, localT, dur, W, H, speaking) {
      const bc = document.getElementById("blockCanvas");
      if (!bc) return false;
      const bctx = bc.getContext("2d");
      bctx.clearRect(0, 0, W, H);
      const st = shot.sceneType || "";
      const isSilentMode = OPTS.voiceMode === "silent_sfx" || OPTS.contentGenre === "comedy_silent";
      if (shot.vfx === "flow_particles") {
        bctx.save();
        bctx.globalAlpha = 0.72;
        for (let i = 0; i < 24; i++) {
          const u = ((t * (0.42 + (i % 4) * 0.1) + i / 24) % 1);
          const x = W * (0.08 + u * 0.84);
          const y = H * (0.42 + Math.sin(u * Math.PI * 2 + i * 0.7) * 0.10 + ((i % 3) - 1) * 0.03);
          bctx.fillStyle = i % 3 === 0 ? "#fde047" : "#38bdf8";
          bctx.shadowColor = bctx.fillStyle; bctx.shadowBlur = 10;
          bctx.beginPath(); bctx.arc(x, y, 5 + (i % 3) * 2.2, 0, Math.PI * 2); bctx.fill();
        }
        bctx.restore();
      }
      let drew = false;
      if (["character_2d", "chart_data", "paper_highlight", "map_route", "compare_split", "timeline_era", "evidence_board", "live_counter", "radial_hub"].includes(st)) {
        drew = true;
        const camScale = 1.0 + p * 0.075 + (1 - easeOutExpo(inSec(localT, 0, 0.30))) * 0.08;
        const camSwayX = Math.sin(t * 1.4) * 5;
        const camTilt = Math.sin(t * 0.9) * 0.008;
        bctx.save();
        bctx.translate(W / 2 + camSwayX, H / 2);
        bctx.rotate(camTilt);
        bctx.scale(camScale, camScale);
        bctx.translate(-W / 2, -H / 2);

        if (st === "character_2d") drawCharacter2D(bctx, t, p, localT, shot.characterMood || "calm", speaking, W * 0.5, H * 0.48, Math.min(W, H));
        else if (st === "chart_data") drawChartData(bctx, shot, t, p, localT, W, H);
        else if (st === "paper_highlight") drawPaperHighlight(bctx, shot, t, p, localT, W, H);
        else if (st === "map_route") drawMapRoute(bctx, shot, t, p, localT, W, H);
        else if (st === "compare_split") drawCompareSplit(bctx, shot, t, p, localT, W, H);
        else if (st === "timeline_era") drawTimelineEra(bctx, shot, t, p, localT, W, H);
        else if (st === "evidence_board") drawEvidenceBoard(bctx, shot, t, p, localT, W, H);
        else if (st === "live_counter") drawLiveCounter(bctx, shot, t, p, localT, W, H);
        else if (st === "radial_hub") drawRadialHub(bctx, shot, t, p, localT, W, H);
        bctx.restore();
      }
      drawComicVfx(bctx, shot, t, localT, W, H);
      if (!isSilentMode && (shot.miniHost || (OPTS.showMiniHost && drew && st !== "character_2d"))) {
        drawMiniHost(bctx, t, localT, speaking, W, H);
      }
      return drew;
    }

    function updateOverlays(timeline, t, shot, localT, dur, shotIdx) {
      const hudPill = document.getElementById("hudPill");
      if (hudPill) hudPill.textContent = shot.tag || ("SHOT " + (shotIdx + 1));
      const shotTitle = document.getElementById("shotTitle");
      if (shotTitle) shotTitle.textContent = shot.title || "";
      const barFill = document.getElementById("barFill");
      if (barFill) barFill.style.width = ((t / timeline.project.durationSec) * 100).toFixed(2) + "%";

      // Crisp opening veil only on shot 0 (0.12s); zero sluggish black fades between shots
      const veilEl = document.getElementById("veil");
      if (veilEl) {
        const openFade = shotIdx === 0 ? (1 - easeOutExpo(inSec(localT, 0, 0.14))) : 0;
        veilEl.style.opacity = String(openFade.toFixed(3));
      }

      // Velocity-matched cut-the-curve seam zoom & whip-pan applied to world canvases
      let seamScale = 1;
      let seamShiftX = 0;
      if (localT < 0.28) {
        const eIn = easeOutExpo(localT / 0.28);
        seamScale *= 1 + (1 - eIn) * 0.11;
        seamShiftX += (shotIdx % 2 === 0 ? 1 : -1) * 26 * (1 - eIn);
      }
      if (shotIdx < timeline.shots.length - 1 && dur - localT < 0.16) {
        const eOut = easeInQuart(1 - (dur - localT) / 0.16);
        seamScale *= 1 + eOut * 0.07;
      }
      const worldTf = "translateX(" + seamShiftX.toFixed(1) + "px) scale(" + seamScale.toFixed(4) + ")";
      for (const cid of ["mainCanvas", "blockCanvas", "fxCanvas"]) {
        const cel = document.getElementById(cid);
        if (cel) cel.style.transform = worldTf;
      }

      // Brief energetic shutter/seam flash on shot cuts
      const flashEl = document.getElementById("seamFlash");
      if (flashEl) {
        if (shotIdx > 0 && localT < 0.18) {
          const peak = (shot.vfx === "explosion" || shot.vfx === "tracers" || shot.cameraRig === "missile_track") ? 0.42 : 0.18;
          flashEl.style.opacity = String(((1 - easeOutExpo(localT / 0.18)) * peak).toFixed(3));
        } else {
          flashEl.style.opacity = "0";
        }
      }

      // Orange target-lock HUD reticle (never over 2D editorial/graphic blocks or Polaroid)
      const isPolaroidShot = Boolean(OPTS.showPolaroid) && (shotIdx === 1 || Boolean(shot.polaroidCaption));
      const BLOCK_2D_TYPES = ["evidence_board", "paper_highlight", "chart_data", "compare_split", "timeline_era", "map_route", "character_2d", "live_counter", "radial_hub"];
      const reticleEl = document.getElementById("hudReticle");
      if (reticleEl) {
        const isBlock2D = OPTS.renderMode === "2d_animation" || BLOCK_2D_TYPES.includes(shot.sceneType || "");
        const showReticle = !isPolaroidShot && !isBlock2D && (IS_MINIMAL || OPTS.showHud) && (
          (shotIdx === 0 && localT < 2.8) ||
          shot.vfx === "frost_hud" ||
          shot.cameraRig === "missile_track"
        );
        const rv = showReticle ? easeOutExpo(inSec(localT, 0, 0.22)) * (1 - smooth(dur - 0.35, dur - 0.08, localT)) * (shotIdx === 0 ? (1 - smooth(2.0, 2.75, localT)) : 1) : 0;
        reticleEl.style.opacity = String(rv.toFixed(3));
        const scale = 1.24 - 0.24 * easeOutBack(inSec(localT, 0, 0.24), 1.4);
        reticleEl.style.transform = "scale(" + scale.toFixed(3) + ") rotate(" + (t * 18).toFixed(2) + "deg)";
      }

      // Canopy frost vignette during frost_hud or cockpit_closeup
      const frostEl = document.getElementById("frostOverlay");
      if (frostEl) {
        const wantFrost = OPTS.cinematicVfx !== false && (shot.vfx === "frost_hud" || shot.cameraRig === "cockpit_closeup");
        const fv = wantFrost ? easeOutExpo(inSec(localT, 0.05, 0.45)) * (1 - smooth(dur - 0.35, dur - 0.08, localT)) : 0;
        frostEl.style.opacity = String((fv * 0.92).toFixed(3));
      }

      // Archival Polaroid moment (with B&W canvas desaturation)
      const pv = isPolaroidShot ? easeOutBack(inSec(localT, 0.14, 0.34), 1.4) * (1 - smooth(dur - 0.45, dur - 0.12, localT)) : 0;
      const mainCanvas = document.getElementById("mainCanvas");
      if (mainCanvas) {
        if (pv > 0.02) {
          mainCanvas.style.filter = "grayscale(" + (clamp(pv, 0, 1) * 0.92).toFixed(2) + ") contrast(" + (1 + clamp(pv, 0, 1) * 0.16).toFixed(2) + ")";
        } else {
          mainCanvas.style.filter = "none";
        }
      }
      if (OPTS.showPolaroid) {
        const el = document.getElementById("polaroid");
        el.style.opacity = String(clamp(pv, 0, 1).toFixed(3));
        el.style.transform = "translateY(" + ((1 - pv) * 32).toFixed(1) + "px) rotate(-2.5deg) scale(" + (0.88 + 0.12 * pv).toFixed(3) + ")";
        if (!polaroidImgMounted && timeline.assets && timeline.assets.polaroidImage) {
          polaroidImgMounted = true;
          const art = document.getElementById("polaroidArt");
          art.innerHTML = '<img src="./' + timeline.assets.polaroidImage.replace(/^\\/+/, "") + '" alt="archive" />';
        }
        const badge = document.getElementById("polaroidBadge");
        if (badge) badge.textContent = shot.tag || "02";
        document.getElementById("polaroidTitle").textContent = shot.polaroidCaption || shot.title || "";
        document.getElementById("polaroidMeta").textContent = timeline.project.title || "";
      }

      if (!IS_MINIMAL && OPTS.showCallouts) {
        const cIn = shot.calloutValue && shotIdx >= 1 && shotIdx < timeline.shots.length - 1
          ? easeOutBack(inSec(localT, 0.18, 0.36), 1.55) : 0;
        const cOut = 1 - smooth(dur - 0.35, dur - 0.08, localT);
        const cv = clamp(cIn, 0, 1) * cOut;
        const el = document.getElementById("callout");
        el.style.opacity = String(cv.toFixed(3));
        el.style.transform = "translateX(" + ((1 - cIn) * 42).toFixed(1) + "px) scale(" + (0.9 + 0.1 * cIn).toFixed(3) + ")";
        document.getElementById("calloutLabel").textContent = shot.calloutLabel || shot.tag || "";
        document.getElementById("calloutValue").textContent = shot.calloutValue || shot.title || "";
      }

      if (!IS_MINIMAL && OPTS.showCaptions) {
        const vStart = shot.voiceStartSec ?? shot.startSec + 0.22;
        const vEnd = shot.voiceEndSec ?? shot.endSec - 0.28;
        const nar = shot.narration || "";
        const prog = clamp((t - vStart) / Math.max(0.35, (vEnd - vStart) * 0.92), 0, 1);
        const capEl = document.getElementById("captionText");
        if (capEl) {
          if (t < vStart - 0.06) {
            capEl.innerHTML = "";
          } else {
            const words = nar.split(/\\s+/).filter(Boolean);
            const isViral = OPTS.renderMode === "2d_animation" || (timeline.project.height > timeline.project.width);
            if (isViral && words.length > 0) {
              const chunkSize = timeline.project.height > timeline.project.width ? 5 : 7;
              const wIdx = Math.min(words.length - 1, Math.floor(prog * words.length));
              const chunkStart = Math.floor(wIdx / chunkSize) * chunkSize;
              const chunk = words.slice(chunkStart, chunkStart + chunkSize);
              capEl.innerHTML = chunk.map((w, idx) => {
                const safe = w.replace(/&/g, "&amp;").replace(/</g, "&lt;");
                return (chunkStart + idx === wIdx) ? '<span class="cap-active">' + safe + '</span>' : safe;
              }).join(" ");
            } else {
              capEl.textContent = nar.slice(0, Math.floor(nar.length * prog));
            }
          }
        }
        document.getElementById("captionWrap").style.opacity = (OPTS.showEndcard && shotIdx === timeline.shots.length - 1 && localT > dur - 1.75)
          ? String((1 - smooth(dur - 1.75, dur - 1.35, localT)).toFixed(3)) : "1";
      }

      // Speech bubble pop-in (2D viral storytelling)
      const sbEl = document.getElementById("speechBubble");
      if (sbEl) {
        const sbText = shot.speechBubble || "";
        if (sbText) {
          sbEl.textContent = sbText;
          const sIn = easeOutBack(inSec(localT, 0.22, 0.34), 1.9);
          const sOut = 1 - smooth(dur - 0.32, dur - 0.08, localT);
          sbEl.style.opacity = String((clamp(sIn, 0, 1) * sOut).toFixed(3));
          sbEl.style.transform = "translate(-50%, " + ((1 - sIn) * 18).toFixed(1) + "px) scale(" + (0.68 + 0.32 * sIn).toFixed(3) + ")";
        } else {
          sbEl.style.opacity = "0";
        }
      }

      // Event badge pop-in
      const ebEl = document.getElementById("eventBadge");
      if (ebEl) {
        const ebText = shot.eventBadge || "";
        if (ebText && !(OPTS.showEndcard && shotIdx === timeline.shots.length - 1 && localT > dur - 1.7)) {
          ebEl.textContent = ebText;
          const eIn = easeOutBack(inSec(localT, 0.14, 0.30), 1.8);
          const eOut = 1 - smooth(dur - 0.30, dur - 0.08, localT);
          ebEl.style.opacity = String((clamp(eIn, 0, 1) * eOut).toFixed(3));
          ebEl.style.transform = "translate(-50%, " + ((1 - eIn) * 20).toFixed(1) + "px) scale(" + (0.7 + 0.3 * eIn).toFixed(3) + ")";
        } else {
          ebEl.style.opacity = "0";
        }
      }

      // Top headline chapter title (from 1AE7GqQCzh analysis)
      const thEl = document.getElementById("topHeadline");
      if (thEl) {
        const isSilentMode = OPTS.voiceMode === "silent_sfx" || OPTS.contentGenre === "comedy_silent";
        const thText = (!isSilentMode && shot.topHeadline) ? shot.topHeadline : "";
        if (thText && !(OPTS.showEndcard && shotIdx === timeline.shots.length - 1 && localT > dur - 1.7)) {
          thEl.textContent = thText;
          const hIn = easeOutBack(inSec(localT, 0.05, 0.28), 1.5);
          const hOut = 1 - smooth(dur - 0.26, dur - 0.06, localT);
          thEl.style.opacity = String((clamp(hIn, 0, 1) * hOut).toFixed(3));
          thEl.style.transform = "translateY(" + ((1 - hIn) * -18).toFixed(1) + "px)";
        } else {
          thEl.style.opacity = "0";
        }
      }

      // Disclaimer notice bar on opening shot (health/finance)
      const dbEl = document.getElementById("disclaimerBar");
      if (dbEl) {
        const isSilentMode = OPTS.voiceMode === "silent_sfx" || OPTS.contentGenre === "comedy_silent";
        const dText = (!isSilentMode && shotIdx === 0 && shot.disclaimerText) ? shot.disclaimerText : "";
        if (dText) {
          dbEl.textContent = dText;
          const dIn = easeOutExpo(inSec(localT, 0.12, 0.32));
          const dOut = 1 - smooth(dur - 0.35, dur - 0.08, localT);
          dbEl.style.opacity = String((dIn * dOut).toFixed(3));
        } else {
          dbEl.style.opacity = "0";
        }
      }

      // Curtain wipe transition between acts
      const cwEl = document.getElementById("curtainWipe");
      if (cwEl) {
        const nextShot = timeline.shots[shotIdx + 1];
        if (shot.transitionStyle === "curtain_wipe" && localT < 0.38) {
          const k = easeOutExpo(localT / 0.38);
          cwEl.style.transform = "translateY(" + (-k * 112).toFixed(2) + "%)";
        } else if (nextShot && nextShot.transitionStyle === "curtain_wipe" && dur - localT < 0.22) {
          const k = easeInQuart(1 - (dur - localT) / 0.22);
          cwEl.style.transform = "translateY(" + (108 - k * 108).toFixed(2) + "%)";
        } else {
          cwEl.style.transform = "translateY(-115%)";
        }
      }

      // Sparse typewriter line for cinematic minimal mode on final shot
      const ctEl = document.getElementById("cinematicType");
      if (ctEl) {
        if (IS_MINIMAL && shotIdx === timeline.shots.length - 1) {
          const vStart = shot.voiceStartSec ?? shot.startSec + 0.22;
          const nar = shot.narration || "";
          const prog = clamp((t - vStart) / Math.max(0.5, dur * 0.52), 0, 1);
          ctEl.textContent = nar.slice(0, Math.floor(nar.length * prog));
          const fadeOut = OPTS.showEndcard ? (1 - smooth(dur - 1.7, dur - 1.25, localT)) : 1;
          ctEl.style.opacity = String((easeOutExpo(inSec(localT, 0.1, 0.35)) * fadeOut).toFixed(3));
        } else {
          ctEl.style.opacity = "0";
        }
      }

      if (OPTS.showEndcard) {
        const ec = shotIdx === timeline.shots.length - 1 ? smooth(dur - 1.65, dur - 1.05, localT) : 0;
        document.getElementById("endcard").style.opacity = String(ec.toFixed(3));
      }

      // Editorial source citation badge (auto-hidden when card already renders its own citation)
      const srcEl = document.getElementById("sourceBadge");
      if (srcEl) {
        const cite = shot.sourceCitation || "";
        const hasInlineCite = shot.sceneType === "paper_highlight" || shot.sceneType === "evidence_board";
        if (cite && !hasInlineCite && !(OPTS.showEndcard && shotIdx === timeline.shots.length - 1 && localT > dur - 1.7)) {
          srcEl.textContent = cite;
          const sIn = easeOutExpo(inSec(localT, 0.16, 0.32));
          const sOut = 1 - smooth(dur - 0.32, dur - 0.08, localT);
          srcEl.style.opacity = String((sIn * sOut).toFixed(3));
          srcEl.style.transform = "translateY(" + ((1 - sIn) * 10).toFixed(1) + "px)";
        } else {
          srcEl.style.opacity = "0";
        }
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
  window.__polaroidRel = (timeline.assets && timeline.assets.polaroidImage) || "";
  await preloadStageAssets(timeline);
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
      ctx.rotate(t * 0.14 + shotIdx * 0.55);
      for (let i = 0; i < 12; i++) {
        ctx.rotate((Math.PI * 2) / 12);
        ctx.fillStyle = PAL.isLight ? "rgba(200,90,50,0.08)" : "rgba(255,255,255,0.045)";
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-46, -Math.max(W, H)); ctx.lineTo(46, -Math.max(W, H)); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    // Parallax hills / horizon layers
    for (let layer = 0; layer < 3; layer++) {
      ctx.beginPath();
      const baseH = H * (0.68 + layer * 0.08);
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 40) {
        const y = baseH + Math.sin(x * (0.004 + layer * 0.001) + t * (0.85 + layer * 0.35) + shotIdx) * (40 - layer * 8);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fillStyle = PAL.isLight
        ? ["rgba(45,106,106,0.18)", "rgba(200,90,50,0.16)", "rgba(43,33,24,0.12)"][layer]
        : ["rgba(255,255,255,0.05)", "rgba(0,0,0,0.20)", "rgba(0,0,0,0.34)"][layer];
      ctx.fill();
    }

    // Subtle diagonal speed-lines for kinetic energy
    ctx.save();
    ctx.strokeStyle = PAL.isLight ? "rgba(200,90,50,0.12)" : "rgba(255,255,255,0.08)";
    ctx.lineWidth = 2;
    for (let i = 0; i < 16; i++) {
      const sp = 260 + (i % 4) * 140;
      const lx = ((i * 211.7 - t * sp) % (W + 300) + (W + 300)) % (W + 300) - 150;
      const ly = ((i * 89.3 + t * sp * 0.25) % (H + 200)) - 100;
      const len = 70 + (i % 5) * 35;
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx - len, ly + len * 0.28); ctx.stroke();
    }
    ctx.restore();

    // Floating vector bokeh dots
    for (let i = 0; i < 42; i++) {
      const px = ((i * 197.3 + t * (38 + (i % 5) * 18)) % (W + 120)) - 60;
      const py = ((i * 113.7 + Math.sin(t * 2.1 + i) * 34) % (H * 0.82));
      const r = 4 + (i % 6) * 2.4;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 === 0 ? PAL.primary + "3d" : PAL.accent + "44";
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
    const hasAi = updateAiBackdrop(shot, t, p, localT, dur);
    const speaking = t >= (shot.voiceStartSec ?? shot.startSec) && t <= (shot.voiceEndSec ?? shot.endSec);
    if (hasAi) ctx.clearRect(0, 0, W, H);
    const drewBlock = renderSceneBlock(shot, t, p, localT, dur, W, H, speaking);
    if (!hasAi && !drewBlock) {
      drawMotif(ctx, shot.motif || "heritage", t, p, cx, cy, Math.min(W, H));
    }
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
import { loadGlbWithManifest } from "/scripts/doc3d/asset-loader.mjs";

${overlayHelperJs}
const timeline = await fetch("./timeline.json").then(r => r.json());
window.__polaroidRel = (timeline.assets && timeline.assets.polaroidImage) || "";
await preloadStageAssets(timeline);
const canvas = document.getElementById("mainCanvas");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setSize(${width}, ${height}, false);
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;

const scene = new THREE.Scene();
scene.background = new THREE.Color(PAL.bgTop);
scene.fog = new THREE.FogExp2(PAL.bgBot, 0.015);
const camera = new THREE.PerspectiveCamera(45, ${width} / ${height}, 0.1, 260);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(${width}, ${height}), 0.28, 0.45, 0.85));
composer.addPass(new OutputPass());

// Base cinematic lighting (crisp contrast, no white washout on metallic hulls)
scene.add(new THREE.HemisphereLight("#6b8ec9", "#0f1422", 0.72));
const key = new THREE.DirectionalLight("#ffd9a0", 1.15); key.position.set(12, 16, 14); scene.add(key);
const rim = new THREE.DirectionalLight(PAL.primary, 1.25); rim.position.set(-14, 7, -12); scene.add(rim);

const matPrimary = new THREE.MeshStandardMaterial({ color: PAL.primary, roughness: 0.28, metalness: 0.55, emissive: PAL.primary, emissiveIntensity: 0.2 });
const matSecondary = new THREE.MeshStandardMaterial({ color: PAL.secondary, roughness: 0.35, metalness: 0.45 });
const matAccent = new THREE.MeshStandardMaterial({ color: PAL.accent, roughness: 0.22, metalness: 0.75, emissive: PAL.accent, emissiveIntensity: 0.35 });

// Geometric fallback hero (hidden when a .glb asset loads)
const hero = new THREE.Group();
const fallbackGroup = new THREE.Group();
const core = new THREE.Mesh(new THREE.IcosahedronGeometry(2.1, 1), matPrimary);
fallbackGroup.add(core);
const ring1 = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.08, 12, 64), matAccent);
ring1.rotation.x = Math.PI * 0.36;
fallbackGroup.add(ring1);
const ring2 = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.05, 10, 64), matSecondary);
ring2.rotation.y = Math.PI * 0.28;
fallbackGroup.add(ring2);
hero.add(fallbackGroup);
scene.add(hero);

const grid = new THREE.GridHelper(60, 30, PAL.primary, PAL.secondary);
grid.position.y = -3.4;
scene.add(grid);

const pillars = [];
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * Math.PI * 2;
  const h = 1.6 + (i % 3) * 1.1;
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.75, h, 0.75), i % 2 === 0 ? matSecondary : matAccent);
  m.position.set(Math.cos(a) * 6.8, -3.4 + h * 0.5, Math.sin(a) * 6.8);
  scene.add(m);
  pillars.push(m);
}

// Starfield dome
const pCount = 420;
const pos = new Float32Array(pCount * 3);
for (let i = 0; i < pCount; i++) {
  const theta = (i * 2.39996) % (Math.PI * 2);
  const phi = Math.acos(1 - 2 * ((i + 0.5) / pCount));
  const r = 68 + (i % 5) * 9;
  pos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
  pos[i * 3 + 1] = Math.abs(Math.cos(phi)) * r * 0.7 + 1.5;
  pos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
}
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: "#dbeafe", size: 0.34, transparent: true, opacity: 0.85 }));
scene.add(pts);

// Layered volumetric-style cloud sea
const ENABLE_VFX = OPTS.cinematicVfx !== false;
function createCloudTexture() {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 256;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(128, 128, 10, 128, 128, 122);
  grad.addColorStop(0, "rgba(210, 222, 240, 0.42)");
  grad.addColorStop(0.45, "rgba(120, 138, 168, 0.24)");
  grad.addColorStop(1, "rgba(20, 28, 48, 0.0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}
const cloudGroup = new THREE.Group();
const cloudItems = [];
if (ENABLE_VFX) {
  const cloudTex = createCloudTexture();
  for (let i = 0; i < 42; i++) {
    const spMat = new THREE.SpriteMaterial({
      map: cloudTex,
      color: i % 4 === 0 ? "#8da2c4" : "#56647d",
      transparent: true,
      opacity: 0.34 + (i % 5) * 0.08,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(spMat);
    const bx = ((i * 19.3) % 72) - 36;
    const by = -6.2 + (i % 5) * 0.95;
    const bz = ((i * 13.7) % 64) - 36;
    const sc = 11 + (i % 4) * 5.2;
    sp.position.set(bx, by, bz);
    sp.scale.set(sc * 1.45, sc * 0.62, 1);
    cloudGroup.add(sp);
    cloudItems.push({ sp, bx, by, bz, spd: 2.2 + (i % 5) * 0.65 });
  }
  scene.add(cloudGroup);
}

// Dynamic reactive point lights
const afterburnerLight = new THREE.PointLight("#ff5a1f", 0, 16, 1.5);
const cockpitLight = new THREE.PointLight("#ff2020", 0, 6, 2.0);
const explosionLight = new THREE.PointLight("#ffaa33", 0, 28, 1.2);
hero.add(afterburnerLight);
hero.add(cockpitLight);
hero.add(explosionLight);

// Afterburner plume (nested additive cones pointing +Z behind jet)
const afterburnerGroup = new THREE.Group();
const abOuter = new THREE.Mesh(
  new THREE.ConeGeometry(0.42, 3.2, 16),
  new THREE.MeshBasicMaterial({ color: "#ff5a1f", transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false })
);
abOuter.rotation.x = Math.PI / 2;
abOuter.position.z = 1.6;
const abInner = new THREE.Mesh(
  new THREE.ConeGeometry(0.22, 1.85, 14),
  new THREE.MeshBasicMaterial({ color: "#fff3c4", transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false })
);
abInner.rotation.x = Math.PI / 2;
abInner.position.z = 0.92;
afterburnerGroup.add(abOuter, abInner);
afterburnerGroup.position.set(0, 0, 3.2);
afterburnerGroup.visible = false;
hero.add(afterburnerGroup);

// Tracer bolts
const tracerGroup = new THREE.Group();
const tracers = [];
for (let i = 0; i < 14; i++) {
  const m = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.035, 2.6, 6),
    new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? "#ffd166" : "#ff6b35", transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  m.rotation.x = Math.PI / 2;
  tracerGroup.add(m);
  tracers.push({ m, x: ((i * 3.7) % 10) - 5, y: ((i * 1.9) % 5) - 2.2, phase: (i * 0.17) % 1 });
}
tracerGroup.visible = false;
scene.add(tracerGroup);

// High-speed 3D wind / speed-streak lines
const speedStreakGroup = new THREE.Group();
const speedStreaks = [];
const streakGeo = new THREE.CylinderGeometry(0.015, 0.015, 3.8, 4);
for (let i = 0; i < 48; i++) {
  const mat = new THREE.MeshBasicMaterial({
    color: i % 3 === 0 ? "#dbeafe" : i % 3 === 1 ? "#fbbf24" : "#93c5fd",
    transparent: true,
    opacity: 0.38 + (i % 4) * 0.12,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const m = new THREE.Mesh(streakGeo, mat);
  m.rotation.x = Math.PI / 2;
  const ang = (i / 48) * Math.PI * 2 * 3.1;
  const rad = 3.2 + (i % 7) * 1.45;
  speedStreakGroup.add(m);
  speedStreaks.push({
    m,
    x: Math.cos(ang) * rad,
    y: Math.sin(ang) * rad * 0.7 + 0.3,
    phase: (i * 0.217) % 1,
    spd: 55 + (i % 5) * 14,
  });
}
speedStreakGroup.visible = false;
scene.add(speedStreakGroup);

// Animated twin 3D missiles for missile_track / explosion beats
const missileGroup = new THREE.Group();
const missiles = [];
for (const side of [-1, 1]) {
  const mg = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.075, 0.085, 1.85, 8),
    new THREE.MeshStandardMaterial({ color: "#e5e7eb", roughness: 0.25, metalness: 0.65 })
  );
  body.rotation.x = Math.PI / 2;
  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(0.075, 0.45, 8),
    new THREE.MeshStandardMaterial({ color: "#ef4444", roughness: 0.3, metalness: 0.4, emissive: "#7f1d1d", emissiveIntensity: 0.35 })
  );
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -1.15;
  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.11, 1.35, 8),
    new THREE.MeshBasicMaterial({ color: "#ff7b24", transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  flame.rotation.x = Math.PI / 2;
  flame.position.z = 1.55;
  const flameCore = new THREE.Mesh(
    new THREE.ConeGeometry(0.055, 0.75, 6),
    new THREE.MeshBasicMaterial({ color: "#fff6c2", transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  flameCore.rotation.x = Math.PI / 2;
  flameCore.position.z = 1.25;
  mg.add(body, nose, flame, flameCore);
  missileGroup.add(mg);
  missiles.push({ mg, flame, side });
}
missileGroup.visible = false;
scene.add(missileGroup);

// Soft volumetric-style smoke trail sprites
const softPuffTex = (() => {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 128;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, "rgba(255,255,255,0.95)");
  grad.addColorStop(0.38, "rgba(220,220,220,0.48)");
  grad.addColorStop(1, "rgba(255,255,255,0.0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
const smokeGroup = new THREE.Group();
const smokePuffs = [];
for (let i = 0; i < 22; i++) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({
    map: softPuffTex,
    color: "#333c4c",
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  }));
  smokeGroup.add(sp);
  smokePuffs.push(sp);
}
smokeGroup.visible = false;
scene.add(smokeGroup);

// Volumetric-style fiery explosion sprite cluster (zero hard sphere edges)
const explosionGroup = new THREE.Group();
const expSprites = [];
const expColors = ["#fff6c2", "#ffbe3b", "#ff771c", "#ff4500", "#c92a2a"];
for (let i = 0; i < 14; i++) {
  const isCore = i < 3;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({
    map: softPuffTex,
    color: expColors[i % expColors.length],
    transparent: true,
    opacity: isCore ? 0.92 : 0.68,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  const a = (i / 14) * Math.PI * 2;
  const r = isCore ? 0.35 : 0.9 + (i % 3) * 0.55;
  sp.position.set(Math.cos(a) * r, Math.sin(a * 1.3) * r * 0.65, Math.sin(a) * r * 0.5);
  sp.userData = { baseScale: isCore ? 2.6 : 2.1 + (i % 4) * 0.7 };
  explosionGroup.add(sp);
  expSprites.push(sp);
}
explosionGroup.visible = false;
hero.add(explosionGroup);

// Attempt to load topic .glb asset
let hasGlb = false;
let glbWrapper = null;
let cockpitLocalPos = new THREE.Vector3(0, 0.55, -1.1);
let exhaustLocalPos = new THREE.Vector3(0, 0, 3.3);
if (timeline.assets && Array.isArray(timeline.assets.glb) && timeline.assets.glb.length > 0) {
  try {
    const glbUrl = "./" + timeline.assets.glb[0].replace(/^\\/+/, "");
    const manifestUrl = timeline.assets.manifest ? ("./" + timeline.assets.manifest.replace(/^\\/+/, "")) : "";
    const loaded = await loadGlbWithManifest(glbUrl, manifestUrl);
    const box = new THREE.Box3().setFromObject(loaded.root);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const s = 6.8 / maxDim;
    loaded.root.position.sub(center);
    const wrapper = new THREE.Group();
    wrapper.add(loaded.root);
    wrapper.scale.setScalar(s);
    hero.add(wrapper);
    glbWrapper = wrapper;

    fallbackGroup.visible = false;
    grid.visible = false;
    pillars.forEach(p => { p.visible = false; });
    hasGlb = true;

    if (loaded.sockets?.sock_exhaust_main) {
      const ep = new THREE.Vector3();
      loaded.sockets.sock_exhaust_main.getWorldPosition(ep);
      exhaustLocalPos.copy(ep.sub(center).multiplyScalar(s));
    }
    if (loaded.sockets?.sock_cockpit) {
      const cp = new THREE.Vector3();
      loaded.sockets.sock_cockpit.getWorldPosition(cp);
      cockpitLocalPos.copy(cp.sub(center).multiplyScalar(s));
    }
    afterburnerGroup.position.copy(exhaustLocalPos);
    afterburnerLight.position.copy(exhaustLocalPos).add(new THREE.Vector3(0, 0, 1.2));
    cockpitLight.position.copy(cockpitLocalPos).add(new THREE.Vector3(0, 0.35, 0.3));
  } catch (err) {
    console.warn("[doc3d] GLB fallback to geometric hero:", err?.message || err);
  }
}

function applyCameraRig(rig, t, localT, dur, shotIdx) {
  const p = clamp(localT / Math.max(0.01, dur), 0, 1);
  const pc = easeInOutCubic(p);
  const eIn = easeOutExpo(inSec(localT, 0, 0.42));
  let roll = 0;
  if (rig === "chase_wide") {
    camera.fov = 45 + pc * 13 + (1 - eIn) * 6;
    camera.position.set(4.2 - pc * 5.6 + Math.sin(t * 1.4) * 0.6, 2.5 - pc * 0.9 + Math.sin(t * 1.1) * 0.35, 13.0 - pc * 6.2);
    camera.lookAt(hero.position.x, hero.position.y + 0.1, hero.position.z - 2.2);
    roll = -hero.rotation.z * 0.55 + Math.sin(t * 1.6) * 0.04;
  } else if (rig === "low_angle_scale") {
    camera.fov = 52 + pc * 10 + (1 - eIn) * 5;
    camera.position.set(-6.8 + pc * 9.2, -2.6 + pc * 1.4 + Math.sin(t * 0.9) * 0.18, 6.2 - pc * 7.4);
    camera.lookAt(hero.position.x, hero.position.y + 0.45, hero.position.z - 0.8);
    roll = -0.09 + pc * 0.14;
  } else if (rig === "cockpit_closeup") {
    camera.fov = 44 - pc * 9 + (1 - eIn) * 4;
    camera.position.set(hero.position.x + 3.2 - pc * 1.6, hero.position.y + cockpitLocalPos.y + 1.05 - pc * 0.25, hero.position.z + cockpitLocalPos.z - 3.6 + pc * 1.4);
    camera.lookAt(hero.position.x, hero.position.y + cockpitLocalPos.y, hero.position.z + cockpitLocalPos.z + 0.45);
    roll = hero.rotation.z * 0.45;
  } else if (rig === "macro_detail") {
    camera.fov = 42 - pc * 9 + (1 - eIn) * 4;
    camera.position.set(hero.position.x - 3.8 + pc * 6.0, hero.position.y + 0.75 - pc * 0.25, hero.position.z + 2.2 - pc * 2.6);
    camera.lookAt(hero.position.x + 0.15, hero.position.y + 0.15, hero.position.z - 0.2);
    roll = -0.04 + pc * 0.08;
  } else if (rig === "pov_barrel") {
    camera.fov = 56 + pc * 10 + (1 - eIn) * 6;
    camera.position.set(hero.position.x + 1.35 + Math.sin(t * 2.2) * 0.28, hero.position.y - 0.18 + Math.cos(t * 1.9) * 0.16, hero.position.z + 2.5 - pc * 1.4);
    camera.lookAt(hero.position.x + Math.sin(t * 2.6) * 0.9, hero.position.y + Math.cos(t * 1.8) * 0.3, hero.position.z - 16.0);
    roll = Math.sin(t * 2.4) * 0.09;
  } else if (rig === "missile_track") {
    camera.fov = 50 + pc * 16 + (1 - eIn) * 6;
    const jolt = localT > 1.25 ? Math.sin((localT - 1.25) * 42) * 0.32 * Math.exp(-(localT - 1.25) * 3.5) : 0;
    camera.position.set(hero.position.x + 3.4 - pc * 3.8 + jolt, hero.position.y - 0.2 + Math.sin(t * 2.1) * 0.3 + jolt * 0.6, hero.position.z + 9.8 - pc * 6.6);
    camera.lookAt(hero.position.x + 0.6 * pc, hero.position.y + 0.15, hero.position.z - 2.5 - pc * 4.5);
    roll = -hero.rotation.z * 0.5 + 0.05 * Math.sin(t * 2.8) + jolt * 0.18;
  } else if (rig === "static_silhouette") {
    camera.fov = 48 - pc * 10 + (1 - eIn) * 4;
    camera.position.set(-11.5 + pc * 4.2, 0.95 - pc * 0.35, 4.8 - pc * 2.2);
    camera.lookAt(hero.position.x, hero.position.y, hero.position.z);
    roll = -0.02 + pc * 0.04;
  } else {
    // orbital_hero
    camera.fov = 48 - pc * 6 + (1 - eIn) * 4;
    const ang = shotIdx * 1.15 + pc * 1.45;
    const dist = 11.4 - pc * 3.6;
    camera.position.set(Math.sin(ang) * dist, 2.6 + Math.sin(pc * Math.PI) * 1.4, Math.cos(ang) * dist);
    camera.lookAt(hero.position.x, hero.position.y + 0.1, hero.position.z);
    roll = Math.sin(pc * Math.PI) * 0.035;
  }
  // Apply banking roll strictly AFTER lookAt
  camera.rotation.z += roll;
  camera.updateProjectionMatrix();
}

${MOTIF_JS}
const IS_HYBRID = ${isHybrid ? "true" : "false"};
const VW = ${width}, VH = ${height};
const PORTRAIT = VH > VW;
const fx = document.getElementById("fxCanvas");
const fxCtx = fx ? fx.getContext("2d") : null;
const shotColors = [PAL.primary, PAL.secondary, PAL.accent];
const RIG_CYCLE = ["chase_wide", "low_angle_scale", "cockpit_closeup", "macro_detail", "pov_barrel", "missile_track", "static_silhouette", "orbital_hero"];

window.__seekDoc3D = (timeSec) => {
  const t = clamp(Number(timeSec) || 0, 0, timeline.project.durationSec);
  let shotIdx = timeline.shots.findIndex(s => t >= s.startSec && t < s.endSec);
  if (shotIdx < 0) shotIdx = timeline.shots.length - 1;
  const shot = timeline.shots[shotIdx];
  const localT = t - shot.startSec;
  const dur = Math.max(0.01, shot.endSec - shot.startSec);
  const p = clamp(localT / dur, 0, 1);

  const rig = shot.cameraRig || RIG_CYCLE[shotIdx % RIG_CYCLE.length];
  const vfx = shot.vfx || (ENABLE_VFX ? "afterburner" : "none");
  const hasAi = updateAiBackdrop(shot, t, p, localT, dur);
  const speaking = t >= (shot.voiceStartSec ?? shot.startSec) && t <= (shot.voiceEndSec ?? shot.endSec);
  const drewBlock = renderSceneBlock(shot, t, p, localT, dur, VW, VH, speaking);

  // Transparent background on AI scene shots so Three.js clouds/VFX composite live over AI artwork
  scene.background = hasAi ? null : new THREE.Color(PAL.bgTop);
  hero.visible = !drewBlock;
  if (glbWrapper) glbWrapper.visible = !hasAi && !drewBlock;
  fallbackGroup.visible = !hasGlb && !hasAi && !drewBlock;
  if (!hasGlb) {
    grid.visible = !hasAi && !drewBlock;
    pillars.forEach(pl => { pl.visible = !hasAi && !drewBlock; });
  }
  pts.visible = !drewBlock;
  cloudGroup.visible = ENABLE_VFX && !drewBlock;

  if (hasGlb) {
    // Dynamic flight banking, weave & climb/dive pitch
    hero.position.x = IS_HYBRID && !PORTRAIT ? -3.0 + Math.sin(t * 0.9) * 0.65 : Math.sin(t * 1.05 + shotIdx * 0.8) * 1.15;
    hero.position.y = Math.sin(t * 1.55 + shotIdx) * 0.55 + (IS_HYBRID && PORTRAIT ? -1.8 : 0.28);
    hero.rotation.y = Math.sin(t * 0.85 + shotIdx) * 0.14 + (rig === "static_silhouette" ? -0.22 : 0);
    hero.rotation.z = Math.sin(t * 1.35 + shotIdx) * 0.28;
    hero.rotation.x = Math.cos(t * 1.1) * 0.10;
  } else {
    hero.rotation.y = t * 0.72 + shotIdx * 0.85;
    hero.position.y = Math.sin(t * 1.9) * 0.48 + (IS_HYBRID && PORTRAIT ? -2.2 : 0);
    hero.position.x = IS_HYBRID && !PORTRAIT ? -4.2 : Math.sin(t * 0.9) * 0.5;
    matPrimary.color.set(shotColors[shotIdx % 3]);
    matPrimary.emissive.set(shotColors[shotIdx % 3]);
    ring1.rotation.z = t * 1.15;
    ring2.rotation.x = -t * 0.82;
    pillars.forEach((pl, idx) => { pl.scale.y = 0.7 + 0.65 * Math.abs(Math.sin(t * 2.1 + idx * 0.7)); });
  }

  const isFlightRig = ["chase_wide", "low_angle_scale", "cockpit_closeup", "pov_barrel", "missile_track"].includes(rig);

  // Cloud sea deterministic drift (Mach-2 fast on flight rigs, dignified on monument rigs)
  if (ENABLE_VFX) {
    const cloudMult = isFlightRig ? 6.0 : 1.9;
    for (const c of cloudItems) {
      c.sp.position.z = ((c.bz + t * c.spd * cloudMult + 36) % 64) - 36;
    }
  }

  // High-speed 3D wind / speed-streak lines
  speedStreakGroup.visible = ENABLE_VFX && !drewBlock && isFlightRig;
  if (speedStreakGroup.visible) {
    for (const st of speedStreaks) {
      const k = (t * (st.spd / 60) + st.phase) % 1;
      st.m.position.set(hero.position.x + st.x, hero.position.y + st.y, -38 + k * 58);
    }
  }

  // Animated twin 3D missiles launching into explosion (only on pure 3D hero shots)
  const showMissiles = ENABLE_VFX && !drewBlock && !hasAi && (vfx === "explosion" || rig === "missile_track");
  missileGroup.visible = showMissiles;
  if (showMissiles) {
    const launchP = clamp((localT - 0.15) / 1.35, 0, 1);
    const travel = easeInQuart(launchP) * 28;
    const hit = launchP >= 0.96;
    for (const ms of missiles) {
      ms.mg.visible = !hit;
      ms.mg.position.set(
        hero.position.x + ms.side * (1.1 + launchP * 0.5),
        hero.position.y - 0.35 + launchP * 0.45,
        hero.position.z + 0.5 - travel
      );
      ms.flame.scale.set(1 + Math.sin(t * 48) * 0.2, 0.9 + Math.cos(t * 54) * 0.3, 1);
    }
  }

  // Dynamic lights & VFX (hide procedural cone/blob flames over photorealistic AI renders)
  const showAB = ENABLE_VFX && !hasAi && !drewBlock && (vfx === "afterburner" || vfx === "tracers" || vfx === "missile_track" || rig === "chase_wide");
  afterburnerGroup.visible = showAB;
  if (showAB) {
    const flicker = 0.92 + 0.30 * Math.sin(t * 44.0) + 0.16 * Math.sin(t * 67.0);
    afterburnerGroup.scale.set(0.95 + 0.12 * Math.sin(t * 46.0), 0.95 + 0.12 * Math.cos(t * 41.0), flicker * 1.18);
    afterburnerLight.intensity = 6.5 * flicker;
  } else {
    afterburnerLight.intensity = 0;
  }

  cockpitLight.intensity = (rig === "cockpit_closeup" || rig === "macro_detail") ? (3.2 + 0.8 * Math.sin(t * 7.5)) : 0;

  tracerGroup.visible = ENABLE_VFX && vfx === "tracers";
  if (tracerGroup.visible) {
    for (const tr of tracers) {
      const k = ((t * 3.4 + tr.phase) % 1);
      tr.m.position.set(tr.x, tr.y, -30 + k * 50);
    }
  }

  smokeGroup.visible = ENABLE_VFX && !hasAi && !drewBlock && (vfx === "smoke_trail" || vfx === "explosion");
  if (smokeGroup.visible) {
    for (let i = 0; i < smokePuffs.length; i++) {
      const k = ((t * 1.35 + i / smokePuffs.length) % 1);
      const puff = smokePuffs[i];
      puff.position.set(
        hero.position.x + Math.sin(i * 2.1 + t * 2.8) * (0.22 + k * 1.05),
        hero.position.y + k * 0.95,
        hero.position.z + 3.2 + k * 16.0
      );
      puff.scale.setScalar(0.55 + k * 2.4);
      puff.material.opacity = (1 - k) * 0.58;
    }
  }

  const showExp = ENABLE_VFX && !hasAi && !drewBlock && vfx === "explosion";
  explosionGroup.visible = showExp;
  if (showExp) {
    const ep = clamp((localT - 1.15) / Math.max(0.9, dur - 1.25), 0, 1);
    const burst = ep > 0 ? Math.sin(ep * Math.PI) : 0;
    explosionGroup.position.set(2.2, 0.35, -6.5);
    const grow = 0.6 + ep * 2.35;
    for (let i = 0; i < expSprites.length; i++) {
      const sp = expSprites[i];
      sp.scale.setScalar(sp.userData.baseScale * grow);
      sp.material.opacity = burst * (i < 3 ? 0.96 : 0.68);
    }
    explosionLight.position.copy(explosionGroup.position);
    explosionLight.intensity = burst * 14.0;
  } else {
    explosionLight.intensity = 0;
  }

  pts.rotation.y = -t * 0.045;
  applyCameraRig(rig, t, localT, dur, shotIdx);

  // Dynamic deterministic camera shake on intense beats
  const shakeAmt = shot.cameraShake ?? (vfx === "explosion" ? 0.24 : vfx === "tracers" ? 0.13 : isFlightRig ? 0.035 : 0.015);
  if (shakeAmt > 0) {
    const expBoost = (vfx === "explosion" && localT > 1.15 && localT < 2.2) ? 1.85 : 1.0;
    camera.position.x += Math.sin(t * 34.7) * shakeAmt * expBoost;
    camera.position.y += Math.cos(t * 27.3) * shakeAmt * 0.78 * expBoost;
  }

  if (fxCtx) {
    fxCtx.clearRect(0, 0, VW, VH);
    if (!hasAi && !drewBlock) {
      if (PORTRAIT) drawMotif(fxCtx, shot.motif || "heritage", t, p, VW * 0.5, VH * 0.27, Math.min(VW, VH) * 0.8);
      else drawMotif(fxCtx, shot.motif || "heritage", t, p, VW * 0.76, VH * 0.42, Math.min(VW, VH) * 0.7);
    }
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

async function resolveDocStudioAssets(
  ownerId: string,
  options: DocStudioOptions,
  jobDir: string,
): Promise<{ glb: string[]; manifest?: string; polaroidImage?: string; audioMaster: string }> {
  const result: { glb: string[]; manifest?: string; polaroidImage?: string; audioMaster: string } = {
    glb: [],
    audioMaster: "audio/master.wav",
  };
  if (options.renderMode === "2d_animation") return result;

  const jobAssetsDir = path.join(jobDir, "assets");
  const preset = (options.assetPreset || "auto").trim();
  const userAssetsDir = path.join(ROOT, ownerFolder(ownerId), "assets");

  // 1. Resolve .glb model (built-in catalog or user upload)
  if (preset !== "none") {
    try {
      let srcGlb = "";
      let srcManifest = "";
      if (preset.startsWith("user:")) {
        const fname = path.basename(preset.slice(5));
        const candidate = path.join(userAssetsDir, fname);
        if (fs.existsSync(candidate) && fname.toLowerCase().endsWith(".glb")) srcGlb = candidate;
      } else {
        const catalogPath = path.join(process.cwd(), "assets", "3d", "catalog.json");
        if (fs.existsSync(catalogPath)) {
          const catalog = JSON.parse(await fsp.readFile(catalogPath, "utf8")) as {
            items: Array<{ id: string; glb: string; manifest?: string; keywords?: string[] }>;
          };
          let match = catalog.items.find((item) => item.id === preset);
          if (!match && preset === "auto") {
            const hay = `${options.topic} ${options.scriptNotes || ""}`.toLowerCase();
            match = catalog.items.find((item) => (item.keywords || []).some((kw) => hay.includes(kw.toLowerCase())));
          }
          if (match) {
            const glbCand = path.join(process.cwd(), match.glb);
            if (fs.existsSync(glbCand)) srcGlb = glbCand;
            if (match.manifest) {
              const manCand = path.join(process.cwd(), match.manifest);
              if (fs.existsSync(manCand)) srcManifest = manCand;
            }
          }
        }
      }
      if (srcGlb) {
        await fsp.mkdir(jobAssetsDir, { recursive: true });
        const glbName = path.basename(srcGlb);
        await fsp.copyFile(srcGlb, path.join(jobAssetsDir, glbName));
        result.glb.push(`assets/${glbName}`);
        if (srcManifest) {
          const manName = path.basename(srcManifest);
          await fsp.copyFile(srcManifest, path.join(jobAssetsDir, manName));
          result.manifest = `assets/${manName}`;
        }
      }
    } catch {
      // Optional .glb asset; fall back to geometric hero silently
    }
  }

  // 1.5. Stage reusable Asset Bible .glb & 2.5D images (for 15-30 min videos)
  if (Array.isArray(options.assetBible) && options.assetBible.length > 0) {
    await fsp.mkdir(jobAssetsDir, { recursive: true });
    for (const entry of options.assetBible) {
      if (entry.glbFile) {
        const glbName = path.basename(entry.glbFile);
        const src = path.join(userAssetsDir, glbName);
        if (fs.existsSync(src)) {
          await fsp.copyFile(src, path.join(jobAssetsDir, glbName)).catch(() => undefined);
          const rel = `assets/${glbName}`;
          if (!result.glb.includes(rel)) result.glb.push(rel);
        }
      }
      if (entry.previewFile) {
        const prevName = path.basename(entry.previewFile);
        const src = path.join(userAssetsDir, prevName);
        if (fs.existsSync(src)) {
          await fsp.copyFile(src, path.join(jobAssetsDir, prevName)).catch(() => undefined);
        }
      }
    }
  }

  // 2. Resolve optional archival Polaroid image
  if (options.polaroidImage && options.polaroidImage.trim()) {
    try {
      const rawName = options.polaroidImage.startsWith("user:") ? options.polaroidImage.slice(5) : options.polaroidImage;
      const fname = path.basename(rawName);
      const userCand = path.join(userAssetsDir, fname);
      if (fs.existsSync(userCand) && /\.(png|jpe?g|webp|svg)$/i.test(fname)) {
        await fsp.mkdir(jobAssetsDir, { recursive: true });
        await fsp.copyFile(userCand, path.join(jobAssetsDir, fname));
        result.polaroidImage = `assets/${fname}`;
      }
    } catch {
      // Optional photo fallback
    }
  }

  return result;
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

    // 1. Script generation (checkpoint: reuse existing script on retry for long 15-30m jobs)
    let script: Awaited<ReturnType<typeof generateScript>>;
    if (Array.isArray(job.shots) && job.shots.length > 0 && job.title) {
      script = {
        title: job.title,
        subtitle: job.subtitle || "",
        shots: job.shots,
      };
      job.statusMessage = `Tiếp tục từ checkpoint (${job.shots.length} cảnh)...`;
      job.progress = Math.max(job.progress, 18);
      await writeJob(job);
    } else {
      job.status = "scripting";
      job.progress = 12;
      job.statusMessage = "Đang lên kịch bản & chia cảnh...";
      await writeJob(job);

      script = await generateScript(ownerId, job.options);
      job.title = script.title;
      job.subtitle = script.subtitle;
      job.shots = script.shots;
      await writeJob(job);
    }

    // 1.2. Stage Asset Bible previews/GLBs onto shots (2.5D backdrops & cutouts)
    if (Array.isArray(job.options.assetBible) && job.options.assetBible.length > 0) {
      const assetsDir = path.join(jobDir, "assets");
      const userAssetsDir = path.join(ROOT, ownerFolder(ownerId), "assets");
      await fsp.mkdir(assetsDir, { recursive: true });
      const envEntries = job.options.assetBible.filter((e) => e.category === "environment" && e.previewFile);
      const heroEntries = job.options.assetBible.filter((e) => e.category !== "environment" && (e.glbFile || e.previewFile));
      for (const e of [...envEntries, ...heroEntries]) {
        if (e.previewFile) {
          const fname = path.basename(e.previewFile);
          const src = path.join(userAssetsDir, fname);
          if (fs.existsSync(src)) await fsp.copyFile(src, path.join(assetsDir, fname)).catch(() => undefined);
        }
        if (e.glbFile) {
          const fname = path.basename(e.glbFile);
          const src = path.join(userAssetsDir, fname);
          if (fs.existsSync(src)) await fsp.copyFile(src, path.join(assetsDir, fname)).catch(() => undefined);
        }
      }
      job.shots = job.shots.map((shot, idx) => {
        const env = envEntries.length ? envEntries[idx % envEntries.length] : undefined;
        const hero = heroEntries.length ? heroEntries[idx % heroEntries.length] : undefined;
        return {
          ...shot,
          ...(hero?.glbFile ? { assetGlb: `assets/${path.basename(hero.glbFile)}`, assetId: hero.id } : {}),
          ...(hero?.previewFile && !hero.glbFile ? { cutoutImage: `assets/${path.basename(hero.previewFile)}`, assetId: hero.id } : {}),
          ...(env?.previewFile && !shot.sceneImage ? { environmentAssetId: env.id, sceneImage: `assets/${path.basename(env.previewFile)}` } : {}),
        };
      });
      await writeJob(job);
    }

    // 1.5. Optional AI Visual Bible + per-shot character-consistent images
    if (job.options.visualSource === "ai_cinematic") {
      job.status = "generating_visuals";
      job.progress = 20;
      job.statusMessage = "Đang tạo nhân vật tham chiếu & hình ảnh AI từng cảnh...";
      await writeJob(job);

      const assetsDir = path.join(jobDir, "assets");
      await fsp.mkdir(assetsDir, { recursive: true });
      const styleLock = buildDocStudioStylePrompt(job.options);
      let charRefPath = "";

      if (script.characterBible?.appearancePrompt) {
        try {
          const targetRef = path.join(assetsDir, "character_ref.png");
          const existingRef = await fsp.stat(targetRef).catch(() => null);
          if (!existingRef || existingRef.size <= 1024) {
            await generateDocStudioImage({
              prompt: `${styleLock}. Character reference portrait: ${script.characterBible.appearancePrompt}. Clean centered portrait, sharp facial features, consistent costume, neutral moody backdrop, no text, no watermark.`,
              outputPath: targetRef,
              aspectRatio: job.options.aspectRatio,
              userId: ownerId,
            });
          }
          if (fs.existsSync(targetRef)) charRefPath = targetRef;
        } catch (err) {
          console.warn("[doc-studio] Character ref skipped:", err instanceof Error ? err.message : err);
        }
      }

      const aiShots = job.shots.filter((s) => s.imagePrompt && s.sceneType === "ai_scene");
      for (let i = 0; i < aiShots.length; i += 1) {
        const shot = aiShots[i];
        try {
          const outName = `shot_${shot.id}.png`;
          const outPath = path.join(assetsDir, outName);
          const existingShot = await fsp.stat(outPath).catch(() => null);
          if (!existingShot || existingShot.size <= 1024) {
            const useRef = Boolean(charRefPath && shot.usesCharacterRef !== false);
            await generateDocStudioImage({
              prompt: `${styleLock}. ${shot.imagePrompt}. No text, no subtitles, no watermark.`,
              outputPath: outPath,
              aspectRatio: job.options.aspectRatio,
              referenceImagePaths: useRef ? [charRefPath] : [],
              referenceImageNames: useRef ? ["Main Character"] : [],
              userId: ownerId,
            });
          }
          if (fs.existsSync(outPath)) {
            shot.sceneImage = `assets/${outName}`;
          }
        } catch (err) {
          console.warn(`[doc-studio] AI shot ${shot.id} fallback:`, err instanceof Error ? err.message : err);
        }
        job.progress = Math.round(20 + ((i + 1) / Math.max(1, aiShots.length)) * 8);
        await writeJob(job);
      }
    }

    // 2. MaiVideo OmniVoice TTS (skipped for silent_sfx comedy mode)
    const isSilentMode = job.options.voiceMode === "silent_sfx" || job.options.contentGenre === "comedy_silent";
    const dims = dimensionsForDocStudioAspect(job.options.aspectRatio);
    const voiceCues: Array<{ id: string; file: string; path: string; text: string; voiceId: string; language: string; durationSec: number }> = [];
    const musicDrops: number[] = [];
    let totalDurationSec = 0;

    if (isSilentMode) {
      let cursor = 0;
      job.shots = job.shots.map((shot) => {
        const shotDur = Number(Math.max(1.2, Math.min(10, Number(shot.durationSec || 3.2))).toFixed(2));
        const startSec = Number(cursor.toFixed(2));
        const endSec = Number((cursor + shotDur).toFixed(2));
        if (typeof shot.musicDropAtSec === "number" && shot.musicDropAtSec >= 0) {
          musicDrops.push(Number((startSec + Math.min(shotDur, shot.musicDropAtSec)).toFixed(2)));
        }
        cursor = endSec;
        return { ...shot, startSec, endSec, voiceStartSec: startSec, voiceEndSec: startSec };
      });
      totalDurationSec = Number(cursor.toFixed(2));
      const sfxEvents = planSfxEvents(job.shots, job.options, sfxCatalog.items, path.join(process.cwd(), "assets", "sfx"));
      const resolvedAssets = await resolveDocStudioAssets(ownerId, job.options, jobDir);
      const voiceManifestPath = path.join(audioDir, "voice_manifest.json");
      await fsp.writeFile(voiceManifestPath, JSON.stringify({ provider: "silent_sfx", cues: [] }, null, 2), "utf8");
      const timelinePath = path.join(jobDir, "timeline.json");
      const musicVol = job.options.musicBed === "none" ? 0 : job.options.musicBed === "comedy_pizzicato" ? 0.42 : 0.26;
      await fsp.writeFile(timelinePath, JSON.stringify({
        schema: "doc3d-timeline.v1",
        project: { title: job.title, subtitle: job.subtitle, width: dims.width, height: dims.height, fps: 30, durationSec: totalDurationSec },
        assets: resolvedAssets,
        audioMix: { musicBed: job.options.musicBed, musicVolume: musicVol, duckRatio: 1.0, musicDrops, sfxEvents },
        shots: job.shots,
      }, null, 2), "utf8");
    } else {
      job.status = "synthesizing_voice";
      job.progress = 28;
      job.statusMessage = `Đang tạo giọng đọc MaiVideo OmniVoice (${job.shots.length} cảnh)...`;
      await writeJob(job);

      const resolveShotVoiceInstruct = (shot: DocStudioShot, opts: DocStudioOptions): string => {
        if (shot.voiceEmotion?.trim()) return shot.voiceEmotion.trim();
        if (shot.voiceStyle === "radio") return "urgent, intense, clipped";
        if (shot.vfx === "explosion") return "dramatic, intense, powerful";
        if (shot.characterMood === "excited") return "excited, bright, energetic";
        if (shot.characterMood === "tense") return "tense, serious, suspenseful";
        if (shot.characterMood === "curious") return "curious, friendly, engaging";
        if (opts.contentGenre === "true_crime") return "mysterious, calm, suspenseful";
        if (opts.contentGenre === "documentary_3d") return "cinematic, authoritative, dramatic";
        if (opts.contentGenre === "shorts_viral") return "energetic, expressive, lively";
        return "";
      };

      for (let i = 0; i < job.shots.length; i += 1) {
        const shot = job.shots[i];
        const wavPath = path.join(audioDir, `${shot.id}.wav`);
        const existingWav = await fsp.stat(wavPath).catch(() => null);
        if (!existingWav || existingWav.size <= 1024) {
          const instruct = resolveShotVoiceInstruct(shot, job.options);
          await synthesizeOmniVoice(
            shot.narration,
            job.options.voiceId,
            job.options.language,
            wavPath,
            ownerId,
            undefined,
            {
              speed: job.options.voiceSpeed,
              ...(instruct ? { instruct } : {}),
              pauseComma: shot.pauseCommaMs ?? 80,
              pausePeriod: shot.pausePeriodMs ?? 180,
              trimSilence: true,
            },
          );
          const cleanPath = path.join(audioDir, `${shot.id}.clean.wav`);
          await execFileAsync("ffmpeg", ["-y", "-v", "error", "-i", wavPath, "-af", "aresample=48000", "-ac", "1", "-c:a", "pcm_s16le", cleanPath]);
          await fsp.rename(cleanPath, wavPath);
        }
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

      let cursor = 0;
      job.shots = job.shots.map((shot, idx) => {
        const cue = voiceCues[idx];
        const headPad = idx === 0 ? 0.25 : 0.14;
        const pausePad = Math.max(0, Math.min(1.8, Number(shot.pauseAfterSec || 0)));
        const tailPad = (idx === job.shots.length - 1 ? 1.45 : 0.20) + pausePad;
        const shotDur = Number(Math.max(1.8, headPad + cue.durationSec + tailPad).toFixed(2));
        const startSec = Number(cursor.toFixed(2));
        const endSec = Number((cursor + shotDur).toFixed(2));
        const voiceStartSec = Number((startSec + headPad).toFixed(2));
        const voiceEndSec = Number((voiceStartSec + cue.durationSec).toFixed(2));
        if (typeof shot.musicDropAtSec === "number" && shot.musicDropAtSec >= 0) {
          musicDrops.push(Number((startSec + Math.min(shotDur, shot.musicDropAtSec)).toFixed(2)));
        }
        cursor = endSec;
        return { ...shot, startSec, endSec, voiceStartSec, voiceEndSec };
      });

      totalDurationSec = Number(cursor.toFixed(2));
      const sfxEvents = planSfxEvents(job.shots, job.options, sfxCatalog.items, path.join(process.cwd(), "assets", "sfx"));
      const resolvedAssets = await resolveDocStudioAssets(ownerId, job.options, jobDir);
      const voiceManifestPath = path.join(audioDir, "voice_manifest.json");
      await fsp.writeFile(voiceManifestPath, JSON.stringify({
        provider: "maivideo-omnivoice",
        voiceId: job.options.voiceId,
        language: job.options.language,
        cues: voiceCues,
      }, null, 2), "utf8");

      const timelinePath = path.join(jobDir, "timeline.json");
      const musicVol = job.options.musicBed === "none" ? 0 : job.options.musicBed === "comedy_pizzicato" ? 0.42 : job.options.musicBed === "epic_pulse" ? 0.34 : 0.26;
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
        assets: resolvedAssets,
        audioMix: {
          musicBed: job.options.musicBed,
          musicVolume: musicVol,
          duckRatio: job.options.voiceDucking ? 0.32 : 1.0,
          musicDrops,
          sfxEvents,
        },
        shots: job.shots,
      }, null, 2), "utf8");
    }

    const voiceManifestPath = path.join(audioDir, "voice_manifest.json");
    const timelinePath = path.join(jobDir, "timeline.json");

    // 3. Master audio track (prefer Rust storyai-audio binary, fallback to Python)
    job.status = "mastering_audio";
    job.progress = 64;
    job.statusMessage = "Đang phối âm thanh, nhạc nền & ducking...";
    await writeJob(job);

    const masterWav = path.join(audioDir, "master.wav");
    const rustBinName = process.platform === "win32" ? "storyai-audio.exe" : "storyai-audio";
    const rustAudioCandidates = [
      process.env.STORYAI_AUDIO_BIN || "",
      path.join(process.cwd(), "tools", "storyai-audio", "target", "release", rustBinName),
    ].filter(Boolean);
    const rustAudioBin = rustAudioCandidates.find((p) => fs.existsSync(p));
    if (rustAudioBin) {
      await runCommandAsync(rustAudioBin, [
        "--timeline", timelinePath,
        "--voice-manifest", voiceManifestPath,
        "--output", masterWav,
      ], process.cwd());
    } else {
      await runCommandAsync("python3", [
        ".agents/skills/3d-doc-explainer/scripts/audio_master.py",
        "--timeline", timelinePath,
        "--voice-manifest", voiceManifestPath,
        "--output", masterWav,
      ], process.cwd());
    }

    // 4. Write deterministic 2D / 3D stage HTML
    await fsp.writeFile(path.join(jobDir, "index.html"), buildStageHtml(job, dims.width, dims.height), "utf8");

    // 5. Render final MP4
    job.status = "rendering";
    job.progress = 76;
    job.statusMessage = `Đang xuất MP4 (${dims.width}×${dims.height} @ 30fps)...`;
    await writeJob(job);

    const outputPath = getDocStudioOutputPath(ownerId, jobId);
    await fsp.mkdir(path.dirname(outputPath), { recursive: true });

    const findBlenderExecutable = (): string | undefined => {
      const candidates = [
        process.env.BLENDER_BIN || "",
        "/Applications/Blender.app/Contents/MacOS/Blender",
        path.join(process.env.HOME || "", ".local", "bin", "blender"),
      ].filter(Boolean);
      const found = candidates.find((p) => fs.existsSync(p));
      if (!found) return undefined;
      try {
        return fs.realpathSync(found);
      } catch {
        return found;
      }
    };

    const nlaConfigPath = path.join(jobDir, "nla_scene.json");
    const nlaScriptPath = path.join(process.cwd(), "scripts", "doc3d", "render_nla_blender.py");
    let useNlaBlender = false;
    const blenderBin = findBlenderExecutable();
    if (blenderBin && fs.existsSync(nlaConfigPath) && fs.existsSync(nlaScriptPath)) {
      try {
        const nlaCfg = JSON.parse(await fsp.readFile(nlaConfigPath, "utf8")) as { characters?: Array<{ file?: string }> };
        useNlaBlender = Array.isArray(nlaCfg.characters) && nlaCfg.characters.some((c) => {
          if (!c?.file) return false;
          const resolved = path.isAbsolute(c.file) ? c.file : path.resolve(jobDir, c.file);
          return fs.existsSync(resolved) || fs.existsSync(path.resolve(process.cwd(), c.file));
        });
      } catch {
        useNlaBlender = false;
      }
    }

    if (useNlaBlender && blenderBin) {
      const videoOnly = path.join(jobDir, "nla_video.mp4");
      const rw = dims.width > dims.height ? 1280 : 720;
      const rh = dims.width > dims.height ? 720 : 1280;
      job.statusMessage = `Đang dựng hoạt hình 3D NLA bằng Blender (${rw}×${rh} @ 30fps)...`;
      await writeJob(job);
      await runCommandAsync(blenderBin, [
        "--background",
        "--python", nlaScriptPath,
        "--",
        "--config", nlaConfigPath,
        "--output", videoOnly,
        "--width", String(rw),
        "--height", String(rh),
        "--fps", "30",
      ], process.cwd());
      await runCommandAsync("ffmpeg", [
        "-y", "-v", "error",
        "-i", videoOnly,
        "-i", masterWav,
        "-c:v", "copy",
        "-c:a", "aac", "-b:a", "192k",
        "-shortest",
        "-movflags", "+faststart",
        outputPath,
      ], process.cwd());
    } else {
      await runCommandAsync("node", [
        "scripts/doc3d/render_doc3d.mjs",
        "--project", jobDir,
        "--output", outputPath,
      ], process.cwd());
    }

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
  "demo-documentary-3d": path.join("doc3d", "samples", "genre-documentary-3d", "output", "final.mp4"),
  "demo-science-2d": path.join("doc3d", "samples", "genre-science-2d", "output", "final.mp4"),
  "demo-finance-data": path.join("doc3d", "samples", "genre-finance-data", "output", "final.mp4"),
  "demo-map-history": path.join("doc3d", "samples", "genre-map-history", "output", "final.mp4"),
  "demo-true-crime": path.join("doc3d", "samples", "genre-true-crime", "output", "final.mp4"),
  "demo-shorts-viral": path.join("doc3d", "samples", "genre-shorts-viral", "output", "final.mp4"),
  "demo-comedy-silent": path.join("doc3d", "samples", "genre-comedy-silent", "output", "final.mp4"),
  "demo-2d-vector": path.join("doc3d", "samples", "2d-vector", "output", "final.mp4"),
  "demo-cinematic-3d": path.join("doc3d", "samples", "cinematic-3d", "output", "final.mp4"),
  "demo-hue-tet": path.join("doc3d", "hue-tet", "output", "le-tet-hue-3d-doc.mp4"),
  "demo-hybrid": path.join("doc3d", "samples", "hybrid", "output", "final.mp4"),
};

export const DOC_STUDIO_REMOTE_DEMO_BASE_URL = (
  process.env.DOC_STUDIO_DEMO_BASE_URL || "https://maivideo.top/demos/doc-studio"
).replace(/\/+$/, "");

export const DOC_STUDIO_REMOTE_DEMO_URLS: Record<string, string> = {
  "demo-documentary-3d": `${DOC_STUDIO_REMOTE_DEMO_BASE_URL}/demo-documentary-3d.mp4`,
  "demo-science-2d": `${DOC_STUDIO_REMOTE_DEMO_BASE_URL}/demo-science-2d.mp4`,
  "demo-finance-data": `${DOC_STUDIO_REMOTE_DEMO_BASE_URL}/demo-finance-data.mp4`,
  "demo-map-history": `${DOC_STUDIO_REMOTE_DEMO_BASE_URL}/demo-map-history.mp4`,
  "demo-true-crime": `${DOC_STUDIO_REMOTE_DEMO_BASE_URL}/demo-true-crime.mp4`,
  "demo-shorts-viral": `${DOC_STUDIO_REMOTE_DEMO_BASE_URL}/demo-shorts-viral.mp4`,
  "demo-comedy-silent": `${DOC_STUDIO_REMOTE_DEMO_BASE_URL}/demo-comedy-silent.mp4`,
  "demo-2d-vector": `${DOC_STUDIO_REMOTE_DEMO_BASE_URL}/demo-science-2d.mp4`,
  "demo-cinematic-3d": `${DOC_STUDIO_REMOTE_DEMO_BASE_URL}/demo-documentary-3d.mp4`,
  "demo-hybrid": `${DOC_STUDIO_REMOTE_DEMO_BASE_URL}/demo-map-history.mp4`,
};

export function listAvailableDemos(): string[] {
  return Object.entries(DOC_STUDIO_DEMO_FILES)
    .filter(([id, file]) => fs.existsSync(path.join(process.cwd(), file)) || Boolean(DOC_STUDIO_REMOTE_DEMO_URLS[id]))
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
    else if (["scripting", "generating_visuals", "synthesizing_voice", "mastering_audio", "rendering"].includes(job.status)) {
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
