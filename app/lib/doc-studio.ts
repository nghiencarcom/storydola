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
  "none",
]);
export type DocStudioMusicBed = z.infer<typeof docStudioMusicBedSchema>;

export type DocStudioStatus =
  | "queued"
  | "scripting"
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

export const docStudioOptionsSchema = z.object({
  slug: z.union([z.literal(""), z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug chỉ gồm a-z, 0-9 và dấu gạch ngang.").min(3, "Slug tối thiểu 3 ký tự.").max(48)]).default(""),
  topic: z.string().trim().min(3, "Nhập chủ đề tối thiểu 3 ký tự.").max(300),
  scriptNotes: z.string().trim().max(4000).optional().default(""),
  renderMode: docStudioRenderModeSchema.default("2d_animation"),
  visualStyle: docStudioVisualStyleSchema.default("kurzgesagt_flat"),
  aspectRatio: docStudioAspectRatioSchema.default("16:9"),
  durationSec: z.number().int().min(15).max(600).default(60),
  language: z.string().trim().min(2).max(16).default("vi"),
  voiceId: z.string().trim().min(1, "Vui lòng chọn giọng đọc MaiVideo OmniVoice."),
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
  captionScale: z.number().min(0.7).max(2).default(1),
  captionColor: z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/)]).default(""),
  accentColor: z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/)]).default(""),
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
  sfxType?: "imperial_drum" | "temple_bell" | "firework_burst" | "none";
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

export const DOC_STUDIO_MODE_META: Record<DocStudioRenderMode, { label: string; badge: string; description: string }> = {
  "2d_animation": {
    label: "Hoạt Hình 2D Vector",
    badge: "Nhanh · Sắc nét",
    description: "Phong cách Kurzgesagt / Infographics: hình khối vector, parallax nhiều lớp, chuyển động mượt deterministic.",
  },
  "3d_doc": {
    label: "3D Phân Tích",
    badge: "Điện ảnh · Sâu",
    description: "Three.js WebGL + PBR texture + Bloom + bầu trời/mây/ánh sáng chiều sâu kiểu tài liệu lịch sử & kỹ thuật.",
  },
  "hybrid_2d_3d": {
    label: "Kết Hợp 2D + 3D",
    badge: "Khuyên dùng",
    description: "Nền cảnh 3D có chiều sâu kết hợp lớp nhân vật/biểu tượng vector 2D, callout và thẻ tư liệu sắc nét.",
  },
};

export const DOC_STUDIO_STYLE_META: Record<DocStudioVisualStyle, { label: string; description: string; previewColors: [string, string, string] }> = {
  kurzgesagt_flat: {
    label: "Kurzgesagt Vector (Rực rỡ)",
    description: "Xanh tím đêm + vàng cam + ngọc lam tương phản cao, cực hợp giải thích kiến thức & kể chuyện 2D.",
    previewColors: ["#1b1640", "#38bdf8", "#facc15"],
  },
  cinematic_night: {
    label: "Điện Ảnh Đêm (Cổ đô / Lịch sử)",
    description: "Xanh chàm sâu, đèn lồng ấm, sương mờ và viền vàng hoàng kim.",
    previewColors: ["#090d1f", "#b83b2a", "#f5c451"],
  },
  paper_cutout: {
    label: "Cắt Giấy Thủ Công (Warm Paper)",
    description: "Nền giấy kem ấm, các lớp giấy nổi bóng đổ mềm, phù hợp văn hóa & giáo dục.",
    previewColors: ["#f4ead5", "#c85a32", "#2d6a6a"],
  },
  tech_blueprint: {
    label: "Kỹ Thuật / Blueprint (Khoa học)",
    description: "Nền xanh hải quân có lưới tọa độ, đường nét cyan chính xác kiểu giải mã kỹ thuật.",
    previewColors: ["#06192e", "#22d3ee", "#94a3b8"],
  },
  warm_heritage: {
    label: "Di Sản Ấm Áp (Sơn mài & Vàng son)",
    description: "Đỏ son trầm, vàng ánh kim và nền nâu gỗ sang trọng cho lễ hội & lịch sử Việt Nam.",
    previewColors: ["#2a100c", "#c83226", "#f5c758"],
  },
};

export const DOC_STUDIO_MUSIC_META: Record<DocStudioMusicBed, { label: string; description: string }> = {
  hue_pentatonic: { label: "Ngũ cung Việt / Huế", description: "Đàn tranh + pad ấm áp cho văn hóa, lễ hội, lịch sử." },
  ambient_doc: { label: "Ambient Tài Liệu", description: "Dịu nhẹ, có chiều sâu cho khoa học & giải thích kiến thức." },
  upbeat_2d: { label: "Tươi sáng 2D", description: "Nhịp nhẹ hiện đại cho hoạt hình infographics & giáo dục." },
  epic_pulse: { label: "Kịch tính / Sử thi", description: "Âm trầm dồn dập cho chiến trận, bước ngoặt, cao trào." },
  none: { label: "Không nhạc nền", description: "Chỉ giữ giọng đọc MaiVideo và SFX." },
};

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
  const overlays = [
    options.showCaptions ? "phụ đề đánh máy (typewriter)" : null,
    options.showHud ? "HUD / tọa độ" : null,
    options.showPolaroid ? "thẻ tư liệu Polaroid" : null,
    options.showCallouts ? "callout chú thích" : null,
    options.showEndcard ? "endcard kết phim" : null,
  ].filter(Boolean);

  return [
    `Đọc skill \`.agents/skills/3d-doc-explainer/SKILL.md\`.`,
    `Tạo video **${modeLabel}** dài **${options.durationSec} giây**, tỷ lệ **${options.aspectRatio} (${dims.width}×${dims.height}, 30fps)** về chủ đề:`,
    `> ${options.topic}`,
    options.scriptNotes.trim() ? `\nGhi chú kịch bản / ý chính cần có:\n${options.scriptNotes.trim()}` : "",
    `\nCấu hình đã chọn từ Studio 2D / 3D:`,
    `- Phong cách hình ảnh: ${styleLabel} (\`${options.visualStyle}\`)`,
    `- Chế độ dựng: ${modeLabel} (\`${options.renderMode}\`) — mọi chuyển động phải deterministic theo \`window.__seekDoc3D(timeSec)\``,
    `- Voiceover (MaiVideo OmniVoice API): \`voice_id: "${options.voiceId}"\`${options.voiceName ? ` (${options.voiceName})` : ""}, ngôn ngữ \`${options.language}\`, tốc độ \`${options.voiceSpeed}x\``,
    `- Âm thanh: Nhạc nền **${musicLabel}** (\`${options.musicBed}\`), SFX tự động: **${options.autoSfx ? "Bật" : "Tắt"}**, Ducking nhạc khi nói: **${options.voiceDucking ? "Bật" : "Tắt"}** (-14 LUFS)`,
    `- Lớp đồ họa 2D: ${overlays.length ? overlays.join(", ") : "Tối giản không overlay phụ"}`,
    `- Phụ đề: cỡ chữ ${Math.round(options.captionScale * 100)}% so với mặc định, màu ${options.captionColor || "tự động theo phong cách"}; màu nhấn ${options.accentColor || "tự động theo phong cách"}`,
    `\nQuy trình bắt buộc:`,
    `1. Viết kịch bản ngắn sắc nét (đánh vần số/ký hiệu tự nhiên cho TTS) và gọi \`maivideo_tts.mjs\` để lấy file WAV + timestamp.`,
    `2. Dựng scene ${options.renderMode === "2d_animation" ? "2D Vector SVG/Canvas parallax mượt" : "Three.js + PBR/shader (nạp .glb qua asset-loader.mjs nếu có)"} + overlay 2D đã chọn.`,
    `3. Xuất ảnh tĩnh \`--stills\` qua \`scripts/doc3d/render_doc3d.mjs\` và tự kiểm duyệt bằng mắt (màu sắc, bố cục, dấu tiếng Việt, không lỗi blank frame) trước khi render full MP4.`,
  ].filter(Boolean).join("\n");
}
