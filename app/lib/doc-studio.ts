import { z } from "zod";

export const docStudioRenderModeSchema = z.enum(["3d_doc", "2d_animation", "hybrid_2d_3d"]);
export type DocStudioRenderMode = z.infer<typeof docStudioRenderModeSchema>;

export const docStudioVisualStyleSchema = z.enum([
  "cinematic_night",
  "kurzgesagt_flat",
  "paper_cutout",
  "tech_blueprint",
  "warm_heritage",
]);
export type DocStudioVisualStyle = z.infer<typeof docStudioVisualStyleSchema>;

export const docStudioAspectRatioSchema = z.enum(["16:9", "9:16", "1:1"]);
export type DocStudioAspectRatio = z.infer<typeof docStudioAspectRatioSchema>;

export const docStudioMusicBedSchema = z.enum([
  "hue_pentatonic",
  "ambient_doc",
  "upbeat_2d",
  "epic_pulse",
  "comedy_pizzicato",
  "none",
]);
export type DocStudioMusicBed = z.infer<typeof docStudioMusicBedSchema>;

export const docStudioOverlayStyleSchema = z.enum(["editorial", "cinematic_minimal"]);
export type DocStudioOverlayStyle = z.infer<typeof docStudioOverlayStyleSchema>;

export const docStudioCameraRigSchema = z.enum([
  "chase_wide",
  "low_angle_scale",
  "cockpit_closeup",
  "macro_detail",
  "pov_barrel",
  "missile_track",
  "orbital_hero",
  "static_silhouette",
]);
export type DocStudioCameraRig = z.infer<typeof docStudioCameraRigSchema>;

export const docStudioVfxSchema = z.enum([
  "none",
  "afterburner",
  "tracers",
  "smoke_trail",
  "explosion",
  "frost_hud",
  "dust_puff",
  "impact_ring",
  "steam_ears",
  "smoke_poof",
  "flow_particles",
]);
export type DocStudioVfx = z.infer<typeof docStudioVfxSchema>;

export const docStudioGenreSchema = z.enum([
  "documentary_3d",
  "science_2d",
  "finance_data",
  "map_history",
  "true_crime",
  "shorts_viral",
  "comedy_silent",
]);
export type DocStudioGenre = z.infer<typeof docStudioGenreSchema>;

export const docStudioVisualSourceSchema = z.enum(["code_fast", "ai_cinematic"]);
export type DocStudioVisualSource = z.infer<typeof docStudioVisualSourceSchema>;

export const docStudioSceneTypeSchema = z.enum([
  "ai_scene",
  "hero_3d",
  "character_2d",
  "chart_data",
  "paper_highlight",
  "map_route",
  "compare_split",
  "timeline_era",
  "evidence_board",
  "live_counter",
  "radial_hub",
]);
export type DocStudioSceneType = z.infer<typeof docStudioSceneTypeSchema>;

export const docStudioMotionMoveSchema = z.enum([
  "push_in",
  "pull_out",
  "pan_left",
  "pan_right",
  "dolly_tilt",
  "handheld_tense",
  "squash_bounce",
  "snap_zoom",
  "zip_pan",
  "tip_toe",
  "recoil_shake",
  "deadpan_push",
]);
export type DocStudioMotionMove = z.infer<typeof docStudioMotionMoveSchema>;

export type DocStudioStatus =
  | "queued"
  | "scripting"
  | "generating_visuals"
  | "synthesizing_voice"
  | "mastering_audio"
  | "rendering"
  | "ready"
  | "failed";

export function slugifyDocStudio(text: string): string {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
}

export const docStudioAssetBibleEntrySchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(100),
  category: z.enum(["character", "prop", "environment"]),
  imagePrompt: z.string().trim().max(500).optional().default(""),
  sourceImageUrl: z.string().trim().max(800).optional().default(""),
  libraryAssetId: z.string().trim().max(120).optional().default(""),
  glbFile: z.string().trim().max(200).optional().default(""),
  previewFile: z.string().trim().max(200).optional().default(""),
  previewUrl: z.string().trim().max(400).optional().default(""),
  mode: z.enum(["glb_3d", "cutout_25d", "depth_stage"]).optional().default("glb_3d"),
});
export type DocStudioAssetBibleEntry = z.infer<typeof docStudioAssetBibleEntrySchema>;

export const docStudioOptionsSchema = z.object({
  slug: z.union([z.literal(""), z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug chỉ gồm a-z, 0-9 và dấu gạch ngang.").min(3, "Slug tối thiểu 3 ký tự.").max(48)]).default(""),
  topic: z.string().trim().min(3, "Nhập chủ đề tối thiểu 3 ký tự.").max(300),
  scriptNotes: z.string().trim().max(4000).optional().default(""),
  renderMode: docStudioRenderModeSchema.default("2d_animation"),
  visualStyle: docStudioVisualStyleSchema.default("kurzgesagt_flat"),
  aspectRatio: docStudioAspectRatioSchema.default("16:9"),
  durationSec: z.number().int().min(15).max(1800).default(60),
  language: z.string().trim().min(2).max(16).default("vi"),
  voiceMode: z.enum(["narration", "silent_sfx"]).default("narration"),
  voiceId: z.string().trim().default(""),
  voiceName: z.string().trim().max(120).optional().default(""),
  voiceSpeed: z.number().min(0.75).max(1.35).default(1.0),
  musicBed: docStudioMusicBedSchema.default("hue_pentatonic"),
  autoSfx: z.boolean().default(true),
  voiceDucking: z.boolean().default(true),
  showCaptions: z.boolean().default(true),
  showHud: z.boolean().default(true),
  showPolaroid: z.boolean().default(true),
  showCallouts: z.boolean().default(true),
  showEndcard: z.boolean().default(true),
  showMiniHost: z.boolean().default(false),
  overlayStyle: docStudioOverlayStyleSchema.default("editorial"),
  contentGenre: docStudioGenreSchema.default("documentary_3d"),
  visualSource: docStudioVisualSourceSchema.default("code_fast"),
  cinematicVfx: z.boolean().default(true),
  assetPreset: z.string().trim().max(120).default("auto"),
  assetBible: z.array(docStudioAssetBibleEntrySchema).max(40).optional().default([]),
  polaroidImage: z.string().trim().max(260).default(""),
  sfxVolume: z.number().min(0.2).max(1.5).default(1),
  captionScale: z.number().min(0.7).max(2).default(1),
  captionColor: z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/)]).default(""),
  accentColor: z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/)]).default(""),
}).superRefine((val, ctx) => {
  if (val.voiceMode !== "silent_sfx" && val.contentGenre !== "comedy_silent" && !val.voiceId.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["voiceId"],
      message: "Vui lòng chọn giọng đọc MaiVideo OmniVoice.",
    });
  }
});

export type DocStudioOptions = z.infer<typeof docStudioOptionsSchema>;

export type DocStudioShot = {
  id: string;
  title: string;
  tag: string;
  narration: string;
  motif: "heritage" | "cosmos" | "timeline" | "nature" | "science" | "city" | "celebration";
  calloutLabel?: string;
  calloutValue?: string;
  sfxCues?: Array<{ id: string; at: number }>;
  sfxType?: "imperial_drum" | "temple_bell" | "firework_burst" | "none";
  cameraRig?: DocStudioCameraRig;
  cameraShake?: number;
  vfx?: DocStudioVfx;
  pauseAfterSec?: number;
  voiceStyle?: "narrator" | "radio";
  voiceEmotion?: string;
  pauseCommaMs?: number;
  pausePeriodMs?: number;
  polaroidCaption?: string;
  sceneType?: DocStudioSceneType;
  imagePrompt?: string;
  usesCharacterRef?: boolean;
  sceneImage?: string;
  assetGlb?: string;
  assetId?: string;
  environmentAssetId?: string;
  cutoutImage?: string;
  motionMove?: DocStudioMotionMove;
  dataPoints?: Array<{ label: string; value: number }>;
  highlightQuote?: string;
  sourceCitation?: string;
  speechBubble?: string;
  eventBadge?: string;
  evidenceImages?: string[];
  transitionStyle?: "zoom_cut" | "curtain_wipe" | "flash_cut";
  durationSec?: number;
  musicDropAtSec?: number;
  topHeadline?: string;
  disclaimerText?: string;
  miniHost?: boolean;
  counterSpec?: {
    from: number;
    to: number;
    unit?: string;
    mode?: "circle" | "bar";
    startLabel?: string;
    endLabel?: string;
  };
  radialItems?: Array<{ label: string; value?: string }>;
  mapRoute?: { from: string; to: string; via?: string };
  yearLabel?: string;
  characterMood?: "calm" | "curious" | "tense" | "excited";
  startSec?: number;
  endSec?: number;
  voiceStartSec?: number;
  voiceEndSec?: number;
};

export type DocStudioJob = {
  id: string;
  slug: string;
  ownerId: string;
  status: DocStudioStatus;
  progress: number;
  statusMessage: string;
  title: string;
  subtitle: string;
  options: DocStudioOptions;
  shots: DocStudioShot[];
  durationSec?: number;
  sizeBytes?: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

export type DocStudioJobSummary = Omit<DocStudioJob, "shots"> & {
  shotCount: number;
  queuePosition?: number;
};

export const DOC_STUDIO_MODE_META: Record<DocStudioRenderMode, { label: string; badge: string; description: string; modePrompt: string }> = {
  "2d_animation": {
    label: "Hoạt Hình 2D Vector",
    badge: "Nhanh · Sắc nét",
    description: "Phong cách Kurzgesagt / Infographics: hình khối vector, parallax nhiều lớp, chuyển động mượt deterministic.",
    modePrompt: "Pure 2D flat vector animation frame, clean bold geometric shapes, crisp vector outlines, zero 3D photorealism",
  },
  "3d_doc": {
    label: "3D Phân Tích",
    badge: "Điện ảnh · Sâu",
    description: "Three.js WebGL + PBR texture + Bloom + bầu trời/mây/ánh sáng chiều sâu kiểu tài liệu lịch sử & kỹ thuật.",
    modePrompt: "3D Blender Cycles / Three.js PBR rendered documentary film frame, realistic volumetric lighting, physical depth of field, cinematic 3D camera",
  },
  "hybrid_2d_3d": {
    label: "Kết Hợp 2D + 3D",
    badge: "Khuyên dùng",
    description: "Nền cảnh 3D có chiều sâu kết hợp lớp nhân vật/biểu tượng vector 2D, callout và thẻ tư liệu sắc nét.",
    modePrompt: "Hybrid 3D atmospheric stage with crisp 2D editorial vector accents and clean graphic contrast",
  },
};

export const DOC_STUDIO_STYLE_META: Record<DocStudioVisualStyle, { label: string; description: string; previewColors: [string, string, string]; stylePrompt: string }> = {
  kurzgesagt_flat: {
    label: "Kurzgesagt Vector (Rực rỡ)",
    description: "Xanh tím đêm + vàng cam + ngọc lam tương phản cao, cực hợp giải thích kiến thức & kể chuyện 2D.",
    previewColors: ["#1b1640", "#38bdf8", "#facc15"],
    stylePrompt: "Kurzgesagt inspired flat vector illustration, deep cosmic indigo sky, vibrant cyan and warm gold gradients, crisp clean edges, educational science art direction",
  },
  cinematic_night: {
    label: "Điện Ảnh Đêm (Cổ đô / Lịch sử)",
    description: "Xanh chàm sâu, đèn lồng ấm, sương mờ và viền vàng hoàng kim.",
    previewColors: ["#090d1f", "#b83b2a", "#f5c451"],
    stylePrompt: "Moody cinematic night documentary look, deep midnight blue shadows, volumetric mist, warm amber spotlight rim light, photorealistic PBR contrast",
  },
  paper_cutout: {
    label: "Cắt Giấy Thủ Công (Warm Paper)",
    description: "Nền giấy kem ấm, các lớp giấy nổi bóng đổ mềm, phù hợp văn hóa & giáo dục.",
    previewColors: ["#f4ead5", "#c85a32", "#2d6a6a"],
    stylePrompt: "Tactile multi-layered craft paper cutout diorama, warm cream terracotta and muted teal textured paper, soft physical drop shadows between layers, gentle studio daylight",
  },
  tech_blueprint: {
    label: "Kỹ Thuật / Blueprint (Khoa học)",
    description: "Nền xanh hải quân có lưới tọa độ, đường nét cyan chính xác kiểu giải mã kỹ thuật.",
    previewColors: ["#06192e", "#22d3ee", "#94a3b8"],
    stylePrompt: "Precision engineering blueprint and glowing cyan wireframe cutaway on deep navy coordinate grid, crisp CAD lines, slate technical highlights",
  },
  warm_heritage: {
    label: "Di Sản Ấm Áp (Sơn mài & Vàng son)",
    description: "Đỏ son trầm, vàng ánh kim và nền nâu gỗ sang trọng cho lễ hội & lịch sử Việt Nam.",
    previewColors: ["#2a100c", "#c83226", "#f5c758"],
    stylePrompt: "Rich Vietnamese lacquerware and golden heritage matte painting, glowing warm red lanterns, vermilion and antique gold palette, deep espresso dusk shadows",
  },
};

export const DOC_STUDIO_MUSIC_META: Record<DocStudioMusicBed, { label: string; description: string }> = {
  hue_pentatonic: { label: "Ngũ cung Việt / Huế", description: "Đàn tranh + pad ấm áp cho văn hóa, lễ hội, lịch sử." },
  ambient_doc: { label: "Ambient Tài Liệu", description: "Dịu nhẹ, có chiều sâu cho khoa học & giải thích kiến thức." },
  upbeat_2d: { label: "Tươi sáng 2D", description: "Nhịp nhẹ hiện đại cho hoạt hình infographics & giáo dục." },
  epic_pulse: { label: "Kịch tính / Sử thi", description: "Âm trầm dồn dập cho chiến trận, bước ngoặt, cao trào." },
  comedy_pizzicato: { label: "Hài Pizzicato", description: "Nhịp pizzicato & marimba vui nhộn cho hoạt hình hài không thoại." },
  none: { label: "Không nhạc nền", description: "Chỉ giữ giọng đọc MaiVideo và SFX." },
};

export const DOC_STUDIO_GENRE_META: Record<
  DocStudioGenre,
  {
    renderMode: DocStudioRenderMode;
    visualStyle: DocStudioVisualStyle;
    overlayStyle: DocStudioOverlayStyle;
    musicBed: DocStudioMusicBed;
    aspectRatio: DocStudioAspectRatio;
    visualSource: DocStudioVisualSource;
    showCaptions: boolean;
    cinematicVfx: boolean;
    styleLockPrompt: string;
  }
> = {
  documentary_3d: {
    renderMode: "3d_doc",
    visualStyle: "cinematic_night",
    overlayStyle: "cinematic_minimal",
    musicBed: "epic_pulse",
    aspectRatio: "16:9",
    visualSource: "ai_cinematic",
    showCaptions: false,
    cinematicVfx: true,
    styleLockPrompt: "3D Blender Cycles stylized documentary film frame, dramatic volumetric lighting, rich dark moody atmosphere, ultra-detailed realistic materials, cinematic depth of field, high contrast rim light, no text, no subtitles, no watermark",
  },
  science_2d: {
    renderMode: "2d_animation",
    visualStyle: "kurzgesagt_flat",
    overlayStyle: "editorial",
    musicBed: "upbeat_2d",
    aspectRatio: "16:9",
    visualSource: "code_fast",
    showCaptions: true,
    cinematicVfx: false,
    styleLockPrompt: "Kurzgesagt inspired flat vector 2D editorial illustration, bold clean geometric silhouettes, vibrant deep navy and neon cyan gold gradients, soft atmospheric glow, educational science art direction, no text, no letters, no watermark",
  },
  finance_data: {
    renderMode: "hybrid_2d_3d",
    visualStyle: "tech_blueprint",
    overlayStyle: "editorial",
    musicBed: "ambient_doc",
    aspectRatio: "16:9",
    visualSource: "code_fast",
    showCaptions: true,
    cinematicVfx: false,
    styleLockPrompt: "Modern financial documentary collage aesthetic, MagnatesMedia and Vox inspired, crisp dark slate backdrop, gold and cyan editorial accents, subtle halftone grain, dramatic studio contrast, no text, no watermark",
  },
  map_history: {
    renderMode: "hybrid_2d_3d",
    visualStyle: "warm_heritage",
    overlayStyle: "editorial",
    musicBed: "hue_pentatonic",
    aspectRatio: "16:9",
    visualSource: "ai_cinematic",
    showCaptions: true,
    cinematicVfx: true,
    styleLockPrompt: "Historical documentary matte painting, warm amber lantern light, textured archival parchment and stone atmosphere, painterly cinematic realism, authentic period costume and architecture, no text, no watermark",
  },
  true_crime: {
    renderMode: "3d_doc",
    visualStyle: "cinematic_night",
    overlayStyle: "cinematic_minimal",
    musicBed: "epic_pulse",
    aspectRatio: "16:9",
    visualSource: "ai_cinematic",
    showCaptions: false,
    cinematicVfx: true,
    styleLockPrompt: "Moody 3D true crime investigation film frame, single overhead spotlight, deep noir shadows, desaturated cold blue and warm tungsten highlights, tense documentary atmosphere, no text, no watermark",
  },
  shorts_viral: {
    renderMode: "hybrid_2d_3d",
    visualStyle: "kurzgesagt_flat",
    overlayStyle: "editorial",
    musicBed: "epic_pulse",
    aspectRatio: "9:16",
    visualSource: "ai_cinematic",
    showCaptions: true,
    cinematicVfx: true,
    styleLockPrompt: "High-impact vertical 9:16 cinematic 3D explainer frame, bold centered subject, dramatic rim lighting, vivid contrast designed for mobile feed, dynamic camera energy, no text, no watermark",
  },
  comedy_silent: {
    renderMode: "2d_animation",
    visualStyle: "kurzgesagt_flat",
    overlayStyle: "cinematic_minimal",
    musicBed: "comedy_pizzicato",
    aspectRatio: "9:16",
    visualSource: "ai_cinematic",
    showCaptions: false,
    cinematicVfx: false,
    styleLockPrompt: "Bright expressive stylized 2D flat-vector slapstick cartoon illustration, thick crisp dark outlines, vibrant cozy colors, closed silent mouths, anatomical comedy poses, clean dust puffs and motion trails, zero text, zero captions, zero speech bubbles, zero watermarks",
  },
};

export function buildDocStudioStylePrompt(
  options: Pick<DocStudioOptions, "renderMode" | "visualStyle" | "contentGenre">,
): string {
  const modePrompt = DOC_STUDIO_MODE_META[options.renderMode].modePrompt;
  const stylePrompt = DOC_STUDIO_STYLE_META[options.visualStyle].stylePrompt;
  const genrePrompt = DOC_STUDIO_GENRE_META[options.contentGenre].styleLockPrompt;
  return `${modePrompt}. ${stylePrompt}. ${genrePrompt}`;
}

export function dimensionsForDocStudioAspect(aspectRatio: DocStudioAspectRatio): { width: number; height: number } {
  if (aspectRatio === "9:16") return { width: 1080, height: 1920 };
  if (aspectRatio === "1:1") return { width: 1080, height: 1080 };
  return { width: 1920, height: 1080 };
}

export function buildDocStudioAgentPrompt(options: DocStudioOptions): string {
  const dims = dimensionsForDocStudioAspect(options.aspectRatio);
  const modeLabel = DOC_STUDIO_MODE_META[options.renderMode].label;
  const styleLabel = DOC_STUDIO_STYLE_META[options.visualStyle].label;
  const musicLabel = DOC_STUDIO_MUSIC_META[options.musicBed].label;
  const genreMeta = DOC_STUDIO_GENRE_META[options.contentGenre];
  const overlays = [
    options.showCaptions ? "phụ đề đánh máy (typewriter)" : null,
    options.showHud ? "HUD / tọa độ" : null,
    options.showPolaroid ? "thẻ tư liệu Polaroid" : null,
    options.showCallouts ? "callout chú thích" : null,
    options.showEndcard ? "endcard kết phim" : null,
  ].filter(Boolean);

  return [
    `Đọc skill \`.agents/skills/3d-doc-explainer/SKILL.md\`.`,
    `Bạn là Đạo diễn phim tài liệu điện ảnh kiêm Kỹ sư 2D/3D. Hãy dựng video **${modeLabel}** thể loại **${options.contentGenre}** dài **${options.durationSec} giây**, tỷ lệ **${options.aspectRatio} (${dims.width}×${dims.height}, 30fps)** về chủ đề:`,
    `> ${options.topic}`,
    options.scriptNotes.trim() ? `\nGhi chú kịch bản / ý chính cần có:\n${options.scriptNotes.trim()}` : "",
    `\nCấu hình từ Studio 2D / 3D:`,
    `- Nguồn hình ảnh: **${options.visualSource === "ai_cinematic" ? "Điện ảnh AI (tạo nhân vật tham chiếu + ảnh từng cảnh)" : "Tự động nhanh (Code 2D/3D & Khối đồ họa)"}**`,
    `- Phong cách hình ảnh: ${styleLabel} (\`${options.visualStyle}\`)`,
    `- Khóa phong cách AI (Style Lock — gắn vào MỌI prompt ảnh): \`${genreMeta.styleLockPrompt}\``,
    `- Voiceover (MaiVideo OmniVoice API): \`voice_id: "${options.voiceId}"\`${options.voiceName ? ` (${options.voiceName})` : ""}, ngôn ngữ \`${options.language}\`, tốc độ \`${options.voiceSpeed}x\``,
    `- Âm thanh: Nhạc nền **${musicLabel}** (\`${options.musicBed}\`), SFX tự động (thư viện 59 âm thật \`assets/sfx/\`): **${options.autoSfx ? "Bật" : "Tắt"}**, Ducking: **${options.voiceDucking ? "Bật" : "Tắt"}** (-14 LUFS)`,
    `- Hiển thị 2D: **${options.overlayStyle === "cinematic_minimal" ? "Điện ảnh sạch (Cinematic Minimal)" : "Biên tập đầy đủ (Editorial)"}**${overlays.length ? ` — ${overlays.join(", ")}` : ""}`,
    `- Đạo diễn 3D & VFX: hiệu ứng mây/ánh sáng/VFX **${options.cinematicVfx ? "Bật" : "Tắt"}**, model 3D \`.glb\`: \`${options.assetPreset || "auto"}\``,
    `\nQuy trình bắt buộc để đạt chất lượng điện ảnh như phim không chiến Phạm Tuân:`,
    `1. **Lập Visual Bible trước khi chia cảnh:** khóa cứng ngoại hình nhân vật chính (\`characterBible\`), bối cảnh và vật thể biểu tượng. Sinh 1 ảnh chuẩn \`character_ref.png\` và truyền làm \`@Image1\` cho MỌI cảnh có nhân vật đó để không đổi mặt.`,
    `2. **Viết kịch bản câu ngắn, nhịp căng (3–5s/cảnh):** 5–12 từ/câu, đánh vần số/ký hiệu tự nhiên cho TTS. Chèn **1.5–3s khoảng lặng** (\`pauseAfterSec\`) ở cao trào và **1–2 câu lệnh/đối thoại hiệu ứng bộ đàm** (\`voiceStyle: "radio"\`).`,
    `3. **Đa dạng khối cảnh (\`sceneType\`) — không lặp 2 cảnh liền kề:** kết hợp \`ai_scene\` (cận mắt, macro bàn tay gạt chốt đỏ, toàn cảnh bối cảnh + camera 2.5D + VFX đạn/khói/nổ), \`hero_3d\` (\`.glb\` + 8 camera rig), \`character_2d\` (nhân vật vector có khớp), \`chart_data\`, \`paper_highlight\` (gạch bút dạ quang Vox), \`map_route\`, \`compare_split\`, \`timeline_era\`, \`evidence_board\`.`,
    `4. **Tiết chế 2D ở chế độ điện ảnh:** giữ màn hình sạch, chỉ dùng HUD khóa mục tiêu, thẻ Polaroid trắng-đen và chữ máy đánh chữ ở đúng 3 khoảnh khắc đắt giá.`,
    `5. **QA bằng mắt bắt buộc:** xuất ảnh tĩnh \`--stills\` qua \`scripts/doc3d/render_doc3d.mjs\`, đọc kiểm tra từng frame (không cháy sáng, không viền đa giác cứng, không mất dấu tiếng Việt, không trùng bố cục) rồi mới render full MP4.`,
  ].filter(Boolean).join("\n");
}
