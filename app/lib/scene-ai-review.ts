import { validateDialogueBoundary, validateDialoguePacing } from "./dialogue-pacing";
import { isAiDramaSceneDuration } from "./ai-drama-scene-timing";
import { generateWithScriptProvider } from "./script-provider";
import { countScriptWords, MAX_TTS_WORDS_PER_SECOND } from "./script-utils";
import { dialogueSegmentsText, readDialogueSegments } from "./dialogue-segments";
import type { ProjectChunk, SceneAiCheckStatus, SceneAiReview, StoryProject } from "./project-types";
import { contentGenresLabel, storySettingLabel } from "./content-genres";

type SceneRecord = Record<string, unknown>;

type ModelReview = {
  status: "passed" | "needs_changes";
  score: number;
  summary: string;
  issues: string[];
  checks: Record<string, SceneAiCheckStatus>;
};

export type ChunkAiReviewSummary = {
  requested: number;
  passed: number;
  needsChanges: number;
  errors: number;
  model?: string;
  error?: string;
};

function asRecord(value: unknown): SceneRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as SceneRecord : null;
}

function textValue(record: SceneRecord, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function numberValue(record: SceneRecord, ...keys: string[]) {
  for (const key of keys) {
    const value = Number(record[key]);
    if (Number.isFinite(value)) return value;
  }
  return undefined;
}

function sceneId(scene: SceneRecord, fallback: string) {
  return textValue(scene, "id", "scene_id") || fallback;
}

function wordCount(value: string) {
  return countScriptWords(value);
}

function dialogueInfo(scene: SceneRecord) {
  const segments = readDialogueSegments(scene);
  const voice = dialogueSegmentsText(segments) || textValue(scene, "dialogue_or_voiceover", "voiceText", "voiceover");
  const mode = textValue(scene, "dialogue_mode", "dialogueMode").toLowerCase().replace(/[\s-]+/g, "_");
  const speakers = new Set(segments.map((segment) => String(segment.speakerName || segment.speakerCharacterId || "").trim()).filter(Boolean));
  return { voice, mode, dialogueLed: mode === "dialogue_led" || (!mode && speakers.size >= 2), words: wordCount(voice) };
}

function clampScore(value: unknown, fallback = 0) {
  const score = Number(value);
  return Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : fallback;
}

function normalizeCheck(value: unknown): SceneAiCheckStatus | undefined {
  const normalized = String(value || "").trim().toLowerCase();
  if (["pass", "passed", "ok", "good", "đạt"].includes(normalized)) return "pass";
  if (["warning", "warn", "caution", "cảnh báo"].includes(normalized)) return "warning";
  if (["fail", "failed", "error", "needs_changes", "needs change", "cần sửa"].includes(normalized)) return "fail";
  return undefined;
}

function normalizeModelStatus(value: unknown): "passed" | "needs_changes" | undefined {
  const normalized = String(value || "").trim().toLowerCase();
  if (["pass", "passed", "ok", "approved", "đạt"].includes(normalized)) return "passed";
  if (["needs_changes", "needs change", "fail", "failed", "warning", "cần sửa", "sửa"].includes(normalized)) return "needs_changes";
  return undefined;
}

function uniqueStrings(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].slice(0, 8);
}

function structuralReview(scene: SceneRecord, index: number, chunk: ProjectChunk, aiDrama: boolean) {
  const fallbackId = `S${String(chunk.sceneStart + index).padStart(3, "0")}`;
  const id = sceneId(scene, fallbackId);
  const checks: Record<string, SceneAiCheckStatus> = {};
  const issues: string[] = [];
  const dialogue = dialogueInfo(scene);
  const voice = dialogue.voice;
  const targetDurationValue = numberValue(scene, "voiceover_target_sec", "voiceoverTargetSec");
  const silentHold = !voice && targetDurationValue === 0;

  const requiredFields: Array<[string, string[]]> = [
    ["narrative", ["purpose", "beat_summary"]],
    ["voiceover", ["dialogue_or_voiceover", "voiceText", "voiceover"]],
    ["prompt", aiDrama ? ["video_prompt", "videoPrompt"] : ["video_prompt", "videoPrompt", "image_prompt", "imagePrompt"]],
  ];
  for (const [check, keys] of requiredFields) {
    if (check === "voiceover" && silentHold) {
      checks[check] = "pass";
      continue;
    }
    if ((check === "voiceover" ? voice : textValue(scene, ...keys))) checks[check] = "pass";
    else {
      checks[check] = "fail";
      issues.push(`${id}: thiếu ${check === "narrative" ? "mô tả beat/purpose" : check === "prompt" && aiDrama ? "prompt video" : check}.`);
    }
  }

  if (aiDrama && checks.prompt === "pass") {
    const prompt = textValue(scene, "video_prompt", "videoPrompt");
    const ranges = [...prompt.matchAll(/(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*(?:s|sec)?\s*:/gi)]
      .map((match) => ({ start: Number(match[1]), end: Number(match[2]) }))
      .filter((range) => Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start);
    const startSec = numberValue(scene, "start_sec", "startSec");
    const endSec = numberValue(scene, "end_sec", "endSec");
    const expectedDuration = numberValue(scene, "duration_sec", "durationSec")
      ?? (startSec !== undefined && endSec !== undefined && endSec > startSec ? endSec - startSec : 15);
    // Time ranges are optional event cues, not a required camera grid.
    const outOfBounds = ranges.some((range) => range.start < 0 || range.end > expectedDuration + 0.05);
    if (outOfBounds) {
      checks.camera = "fail";
      checks.prompt = "fail";
      issues.push(`${id}: timecode sự kiện vượt thời lượng cảnh ${expectedDuration}s.`);
    } else checks.camera = "pass";
  }

  const continuityIn = textValue(scene, "continuity_in", "continuityIn");
  const continuityOut = textValue(scene, "continuity_out", "continuityOut");
  if (continuityIn && continuityOut) checks.continuity = "pass";
  else {
    checks.continuity = "fail";
    issues.push(`${id}: thiếu continuity_in hoặc continuity_out.`);
  }

  const start = numberValue(scene, "start_sec", "startSec");
  const end = numberValue(scene, "end_sec", "endSec");
  const duration = start !== undefined && end !== undefined ? end - start : undefined;
  const targetDuration = targetDurationValue;
  if (duration === undefined || duration <= 0) {
    checks.timing = "fail";
    issues.push(`${id}: timecode start/end không hợp lệ.`);
  } else if (aiDrama && !isAiDramaSceneDuration(duration)) {
    checks.timing = "fail";
    issues.push(`${id}: thời lượng ${duration.toFixed(1)}s phải là số giây nguyên từ 5 đến 15. Cảnh dài có thể dùng 30 hoặc 60 giây.`);
  } else if (duration > 60) {
    checks.timing = "fail";
    issues.push(`${id}: thời lượng ${duration.toFixed(1)}s vượt giới hạn 60s.`);
  } else {
    checks.timing = "pass";
  }
  const words = dialogue.words;
  if (aiDrama && dialogue.dialogueLed && duration !== undefined) {
    const pacing = validateDialoguePacing(scene, duration);
    if (pacing.errors.length) {
      checks.voiceover = "fail";
      issues.push(...pacing.errors.map(issue => `${id}: ${issue}`));
    }
    if (pacing.warnings.length) {
      if (checks.voiceover !== "fail") checks.voiceover = "warning";
      issues.push(...pacing.warnings.map(issue => `${id}: ${issue}`));
    }
  }
  if (targetDuration !== undefined && ((targetDuration <= 0 && !silentHold) || targetDuration > 15)) {
    if (checks.voiceover !== "fail") checks.voiceover = aiDrama ? "warning" : "fail";
    issues.push(`${id}: voiceover_target_sec phải nằm trong 1–15s.`);
  }

  const speakingRate = words / Math.max(0.001, duration || 0.001);
  if (!aiDrama && voice && speakingRate > MAX_TTS_WORDS_PER_SECOND + 0.01) {
    if (checks.voiceover !== "fail") checks.voiceover = aiDrama ? "warning" : "fail";
    issues.push(`${id}: tốc độ đọc dự kiến ${speakingRate.toFixed(2)} từ/giây, vượt giới hạn ${MAX_TTS_WORDS_PER_SECOND} từ/giây.`);
  }
  if (!aiDrama && words > 60) {
    if (checks.voiceover !== "fail") checks.voiceover = aiDrama ? "warning" : "fail";
    issues.push(`${id}: voice-over có khoảng ${words} từ, dễ vượt nhịp 15s.`);
  } else if (!aiDrama && words > 45 && checks.voiceover !== "fail") {
    checks.voiceover = "warning";
    issues.push(`${id}: voice-over hơi dài (${words} từ), cần nghe lại khi render.`);
  }

  const media = asRecord(scene.media);
  if (!media || String(media.status || "") !== "ready" || media.stale === true) {
    checks.media = "fail";
    issues.push(`${id}: media ${media?.stale === true ? "đã stale" : "chưa sẵn sàng"}${media?.error ? ` (${String(media.error).slice(0, 120)})` : ""}.`);
  } else {
    checks.media = "pass";
    const requestedType = textValue(scene, "media_type", "mediaType").toLowerCase();
    const actualType = String(media.kind || "").toLowerCase();
    if (aiDrama && actualType !== "video") {
      checks.media = "fail";
      issues.push(`${id}: Phim AI cần media video nhưng hiện tại là ${actualType || "chưa xác định"}.`);
    } else if (requestedType && actualType && requestedType !== actualType) {
      checks.media = "warning";
      issues.push(`${id}: scene yêu cầu ${requestedType} nhưng media hiện tại là ${actualType}; cần người dùng xác nhận.`);
    }
  }

  const failCount = Object.values(checks).filter((value) => value === "fail").length;
  const warningCount = Object.values(checks).filter((value) => value === "warning").length;
  const score = Math.max(0, 100 - failCount * 20 - warningCount * 7);
  return { id, checks, issues: uniqueStrings(issues), score };
}

function reviewInput(scene: SceneRecord, index: number, chunk: ProjectChunk) {
  const media = asRecord(scene.media);
  const dialogue = dialogueInfo(scene);
  const dialogueCues = readDialogueSegments(scene).slice(0, 40).map((cue) => ({
    speaker: cue.speakerName || cue.speakerCharacterId || "unknown",
    addressee: cue.addresseeName || cue.addresseeCharacterId || "not_set",
    addressee_kind: cue.addresseeKind || "not_set",
    start_sec: Number((cue.startMs / 1000).toFixed(3)),
    end_sec: cue.endMs === undefined ? null : Number((cue.endMs / 1000).toFixed(3)),
  }));
  const fallbackId = `S${String(chunk.sceneStart + index).padStart(3, "0")}`;
  return {
    id: sceneId(scene, fallbackId),
    start_sec: numberValue(scene, "start_sec", "startSec"),
    end_sec: numberValue(scene, "end_sec", "endSec"),
    duration_sec: numberValue(scene, "duration_sec", "durationSec"),
    voiceover_target_sec: numberValue(scene, "voiceover_target_sec", "voiceoverTargetSec"),
    media_type: textValue(scene, "media_type", "mediaType"),
    purpose: textValue(scene, "purpose"),
    beat_summary: textValue(scene, "beat_summary", "beatSummary"),
    dialogue_mode: dialogue.mode || undefined,
    dialogue_or_voiceover: dialogue.voice,
    dialogue_cues: dialogueCues,
    continuity_in: textValue(scene, "continuity_in", "continuityIn"),
    continuity_out: textValue(scene, "continuity_out", "continuityOut"),
    image_keyword: textValue(scene, "image_keyword", "imageKeyword"),
    video_keyword: textValue(scene, "video_keyword", "videoKeyword"),
    image_prompt: textValue(scene, "image_prompt", "imagePrompt").slice(0, 700),
    video_prompt: textValue(scene, "video_prompt", "videoPrompt").slice(0, 2_200),
    media: media ? {
      kind: String(media.kind || ""),
      provider: String(media.provider || ""),
      status: String(media.status || ""),
      stale: media.stale === true,
      query: String(media.query || "").slice(0, 180),
      error: String(media.error || "").slice(0, 180),
    } : null,
  };
}

function buildReviewPrompt(project: StoryProject, chunk: ProjectChunk, scenes: SceneRecord[]) {
  const safeScenes = scenes.map((scene, index) => reviewInput(scene, index, chunk));
  const openingSceneId = `S${String(chunk.sceneStart).padStart(3, "0")}`;
  const closingSceneId = `S${String(chunk.sceneEnd).padStart(3, "0")}`;
  const isFinalChunk = project.chunks.length > 0 && project.chunks[project.chunks.length - 1]?.id === chunk.id;
  return `Bạn là AI pre-check cho pipeline StoryAI. Hãy kiểm tra các cảnh dưới đây trước khi người dùng xem.

Mục tiêu: phát hiện lỗi có thể sửa được trong kịch bản và metadata sản xuất: timecode và thời lượng cảnh, voiceover_target_sec và cue thoại có hợp lệ trong cảnh không, nhịp camera, beat/narrative có rõ không, continuity_in/out có nhất quán trong chunk không, prompt có đủ cụ thể không, keyword có dùng được cho stock/AI không, và media đã sẵn sàng chưa. Không suy diễn tốc độ đọc từ số từ. Với AI Drama, mỗi duration_sec phải là số nguyên từ 5 đến 15, timecode phải khớp duration_sec, không có khoảng đuôi rỗng bị kéo dài, video_prompt và media video là bắt buộc; không dùng image_prompt để thay thế video_prompt.

TIÊU CHÍ CHẤT LƯỢNG KỂ CHUYỆN:
- narrative: beat có mục tiêu/xung đột/thay đổi/hậu quả rõ không; cảnh kế tiếp có phát triển hoặc trả lời cảnh trước bằng quan hệ nhân quả không; có lặp beat, recap, twist vô cớ, hay hành động không được chuẩn bị không. Cảnh nên thay đổi ít nhất một yếu tố: mục tiêu, thông tin, quan hệ, rủi ro hoặc quyền chủ động.
- Hook mở tập (3–5 giây): với cảnh mở tập ${openingSceneId}, kiểm tra 0–5s đầu trong video_prompt và lời thoại đầu tiên (nếu có). Va chạm phải bắt đầu ngay; hook có thể rõ trong 3 giây hoặc dùng tới 5 giây khi cần để người xem hiểu stakes. Không kéo dài chỉ để đủ mốc. Dùng hành động/hình ảnh/câu hỏi/manh mối/xung đột/cứu giúp/hài hước phù hợp, gắn với nội dung thật và tạo câu hỏi tức thì; không intro, recap hay teaser chung chung. Chỉ đánh narrative fail nếu không có hook rõ trong 5 giây đầu hoặc mở đầu giải thích chậm. Chọn một cách mở phù hợp, không ép đủ mọi kiểu và không ép hài vào cảnh nghiêm túc.
- Kết tập & Payoff (${closingSceneId}): ${isFinalChunk ? "Đây là tập cuối của dự án — kiểm tra các cảnh cuối đã chốt trọn vẹn kết quả câu chuyện chưa, tránh mở teaser thừa." : "kiểm tra các cảnh cuối tập đã chốt được kết quả/payoff rõ ràng cho xung đột hoặc câu hỏi chính của tập này TRƯỚC KHI mở teaser/end hook sang tập tiếp theo chưa."} Nếu kết quả tập hơi gấp, ghi warning góp ý chỉnh câu thoại/nhịp kết; chỉ đánh fail/needs_changes khi tập bị cắt cụt vô lý hoàn toàn chưa giải quyết câu hỏi/xung đột chính mà đã nhảy thẳng sang teaser tập sau.
- continuity & physics_logic: đối chiếu continuity_in/out của các cảnh liền nhau; trạng thái hành động, thời gian/địa điểm, đồ vật, kiến thức và cảm xúc phải tiếp nối hoặc có transition hợp lý. BẮT BUỘC đánh fail/needs_changes nếu phát hiện lỗi logic dựng video: (a) đạo cụ tự sinh vô cớ không rõ nguồn gốc hoặc không xóa sau khi buông/nuốt; (b) cơ cấu bẫy/ná/cầu phi vật lý (ná 1 cọc tự bay, cầu ván lơ lửng không chạm bờ đối diện, nhồi 5+ bước lắp ráp trong 5–7s); (c) đảo nhịp vẫy tay/trêu chọc trước khi nhân vật kịp tiếp đất bên bờ mới, hoặc để kẻ đuổi đứng sát cạnh lúc gài bẫy; (d) xuyên thấu qua túi mỏ/vách kín thay vì ló qua khe hở thực tế, hoặc xe cộ tự mọc lại sau khi đã ngã khỏi xe; (e) biến hình/đổi màu không qua màn khói/ánh sáng đục; (f) nhảy bối cảnh từ giữa mặt băng/mặt nước sang đồng khô không qua bờ/rặng cây, tự bịa cầu thang/cầu vòm ngoài ảnh tham chiếu, hoặc thiếu mốc giây tắt vết sưng/đỏ mặt/bùn bẩn tạm thời. Đánh dấu lỗi khi có mâu thuẫn/hard reset rõ ràng, không chỉ vì cách chuyển cảnh mang tính lựa chọn phong cách.
   - voiceover: Với AI Drama, lời thoại cần tự nhiên khi nói, đúng ngôn ngữ đã chọn, có ý đồ/subtext phù hợp nhân vật và làm thay đổi nhịp trao đổi; tránh giải thích điều khán giả vừa thấy, nhắc lại thông tin hoặc câu sáo rỗng. Không áp số từ tối thiểu/tối đa hay tốc độ từ/giây; không cảnh báo hoặc yêu cầu sửa chỉ vì độ dài, số từ hoặc tốc độ đọc ước tính, và không suy diễn tốc độ đọc từ văn bản. Chỉ kiểm tra cue có timecode hợp lệ, đúng thứ tự và nằm trong cảnh. Với dialogue_led, khoảng nghỉ bắt buộc: mỗi khoảng nghỉ liên tục <=4s, tổng nghỉ <=5s/cảnh 10s và <=6.5s/cảnh 15s; vượt ngưỡng là fail/needs_changes. Tính cả đầu, giữa và cuối cảnh, gộp các cue chồng lấn trước khi tính. Phim hài hình ảnh hoặc im lặng không cần lời thoại. visual_led hoặc im lặng có chủ đích được miễn giới hạn nghỉ; dùng dialogue_mode visual_led cho cảnh im lặng. Chỉ yêu cầu sửa khi có lỗi rõ; dùng warning cho nhận xét chủ quan.
- action_clarity (mọi thể loại): với bất kỳ cảnh nào có va chạm/lực thể chất (đánh, đá, tát, đẩy, ném, ngã, tông) hoặc ném vật/phóng đòn, video_prompt phải nêu AI dùng bộ phận/vật nào, trúng CHỖ NÀO, phản ứng cơ thể, vật ném có đủ 3 điểm (buông tay có ngắm → quỹ đạo bay → điểm trúng/rơi), kết quả có quỹ đạo và khoảng cách (mét) ĐÚNG LOGIC VẬT LÝ của tác động (hướng bay theo hướng lực, khoảng cách tỷ lệ với lực/khối lượng/điểm trúng/bề mặt, không đường cong hay khoảng cách bất khả thi), điểm dừng, kèm mốc thời gian; chỉ gọi tên chiêu hoặc viết chung chung ('đánh bay', 'knock out') là cần sửa. Không được yêu cầu/cho phép slow motion, speed ramp, bullet time hay đóng băng khung hình; nếu có thì đánh needs_changes. Cảnh visual_led hoặc người đang nghe phải khép miệng (không mấp máy nhép lời).
- eyeline (mọi thể loại): với MỖI cue thoại có người nghe, video_prompt/eye_line_action phải nêu người nói đang nói với ai (addressee) và rằng mắt/đầu người nói hướng đúng vị trí người nghe suốt cue. MIỄN TRỪ (không đánh lỗi): cue có addressee_kind none (độc thoại/nói một mình thành tiếng), camera (cố ý nhìn ống kính), group (nói với cả nhóm: mắt quét qua người nghe), other (người/vật ngoài khung hình: mắt hướng về nơi đối tượng đó đang ở theo mô tả), thoại người dẫn/voice-over, và cảnh chỉ có 1 nhân vật (cảnh từ 3 người trở lên phải nói rõ người nhận và phía khung hình); chỉ được nhìn chỗ khác khi có beat diễn xuất nêu rõ giờ bắt đầu/kết thúc. Với cảnh hành động/va chạm, người thực hiện phải hướng thân, đầu và mắt về nhân vật/vật thể/con vật là mục tiêu trước và trong lúc tác động. Cảnh funny/slapstick KHÔNG thoại và mọi tương tác không va chạm (rình, né, giật mình, rượt đuổi, đưa/nhận đồ, phản ứng đồng loạt) cũng phải nêu rõ các nhân vật hướng thân, đầu và mắt về đối tượng của gag trước và trong lúc hành động, và phản ứng quay về nguồn gây ra nó; chỉ nhìn đi chỗ khác khi việc né tránh chính là điểm hài và có nêu thời điểm. Thiếu người nhận, hướng nhìn mơ hồ hoặc người thực hiện nhìn lệch mục tiêu mà không có lý do → needs_changes.
- dialogue_timing (chỉ warning, không fail): cue đầu bắt đầu trước 0.2s (cần ≥0.2s); cue cuối kết thúc sát hết cảnh (cần chừa ≥0.5s); khung cue kéo dài so với lượng chữ (dưới ~2 từ/giây trong khung từ 2.5s trở lên) hoặc cue bị kéo cho đầy cảnh; câu cuối quá dài (>~12 từ) sau các lượt khác; hai cue cách nhau dưới 0.2s. Đề xuất rút khung cue theo thời gian đọc tự nhiên, chọn cảnh ngắn hơn hoặc dùng visual_led thay vì kéo cue.
- camera: cảnh 5–15 giây có nhịp tự nhiên theo hành động, thoại, phản ứng và thể loại. Cho phép một cú máy liên tục; không yêu cầu giữ hình đầu 0.5 giây, lưới thời gian cố định, đổi góc định kỳ hay giới hạn độ dài shot. Kiểm tra tính khả thi của camera (khóa trục dọc hành lang khi rẽ nước/lối hẹp, giữ wide/medium-wide cho pha chạy nhảy/mối đe dọa phía sau thay vì cận cảnh cắt chân/che mối đe dọa, chỉ cận mặt 3/4 ngắn lúc payoff biểu cảm), screen direction, eyeline, continuity và thời điểm sự kiện quan trọng. Giữ camera/VFX cần thiết và timing của chúng. Không đánh lỗi chỉ vì thiếu các khoảng timecode hoặc shot dài hơn 3 giây. Với ảnh nhân vật tham chiếu, cấm mô tả tuổi/đặc điểm khuôn mặt cụ thể; giữ và cho phép REFERENCE RULES khoá face, apparent age, skin tone, hair, proportions, costume theo ảnh và khoá layout/materials theo ảnh bối cảnh. Cho phép diễn xuất, biểu cảm và hướng nhìn.
- Chỉ dùng fail/needs_changes cho lỗi nghiêm trọng, mâu thuẫn hoặc lặp lại có bằng chứng trong dữ liệu; không phạt kịch bản chỉ vì khác sở thích thể loại. Không tự bịa chi tiết nguồn để đánh giá.

Giới hạn quan trọng: bạn chỉ được đánh giá dữ liệu văn bản và metadata được cung cấp. Bạn không được khẳng định chất lượng hình ảnh thực tế, chuyển động, phát âm hay độ khớp pixel nếu không có dữ liệu âm thanh/hình ảnh để xem. Những điểm đó phải ghi là cần người dùng kiểm tra.

Trả về JSON duy nhất theo cấu trúc:
{
  "reviews": [
    {
      "id": "S001",
      "status": "passed" hoặc "needs_changes",
      "score": 0-100,
      "summary": "một câu ngắn",
      "issues": ["..."],
      "checks": {"timing":"pass|warning|fail","voiceover":"pass|warning|fail","narrative":"pass|warning|fail","continuity":"pass|warning|fail","prompt":"pass|warning|fail","camera":"pass|warning|fail","media":"pass|warning|fail"}
    }
  ]
}

Quy tắc: phải trả đủ đúng một review cho mỗi id; không tự thêm cảnh; nếu có một lỗi nghiêm trọng thì status là needs_changes. Viết summary/issues bằng tiếng Việt.

PROJECT:
- title: ${project.title}
- language: ${project.language}
- chunk: ${chunk.id} · S${String(chunk.sceneStart).padStart(3, "0")}–S${String(chunk.sceneEnd).padStart(3, "0")}
- episode_opening_scene: ${openingSceneId} (hook bắt buộc trong 0–5s đầu)
- story_genres: ${contentGenresLabel(project.contentGenre, project.secondaryGenres)}
- story_setting: ${storySettingLabel(project.storySetting)}${project.settingNotes ? ` · ${project.settingNotes}` : ""}
- image_style (rendering medium and material treatment): ${project.imageStyle}
- aspect_ratio: ${project.aspectRatio}

SCENES:
${JSON.stringify(safeScenes, null, 2)}
`;
}

function parseModelReviews(value: unknown) {
  const root = asRecord(value);
  const list = root && Array.isArray(root.reviews) ? root.reviews : root && Array.isArray(root.scenes) ? root.scenes : [];
  const reviews = new Map<string, ModelReview>();
  for (const item of list) {
    const record = asRecord(item);
    if (!record) continue;
    const id = textValue(record, "id", "scene_id");
    const status = normalizeModelStatus(record.status || record.result || record.recommendation);
    if (!id || !status) continue;
    const rawChecks = asRecord(record.checks);
    const checks: Record<string, SceneAiCheckStatus> = {};
    if (rawChecks) {
      for (const [key, check] of Object.entries(rawChecks)) {
        const normalized = normalizeCheck(check);
        if (normalized) checks[key] = normalized;
      }
    }
    const rawIssues = Array.isArray(record.issues) ? record.issues.map((issue) => String(issue)) : [];
    reviews.set(id, {
      status,
      score: clampScore(record.score, status === "passed" ? 90 : 55),
      summary: textValue(record, "summary", "reason") || (status === "passed" ? "AI pre-check không phát hiện lỗi nghiêm trọng." : "AI phát hiện điểm cần người dùng kiểm tra."),
      issues: uniqueStrings(rawIssues),
      checks,
    });
  }
  return reviews;
}

function combineReview(structural: ReturnType<typeof structuralReview>, modelReview: ModelReview | undefined, model: string, modelError: string, scene: SceneRecord): SceneRecord {
  const checks = { ...structural.checks, ...(modelReview?.checks || {}) };
  for (const [key, value] of Object.entries(structural.checks)) {
    if (value === "fail") checks[key] = "fail";
  }
  const structuralHasFailure = Object.values(structural.checks).some((value) => value === "fail");
  const status: SceneAiReview["status"] = modelError
    ? "error"
    : structuralHasFailure || modelReview?.status === "needs_changes"
      ? "needs_changes"
      : modelReview
        ? "passed"
        : "passed";
  const issues = uniqueStrings([
    ...structural.issues,
    ...(modelReview?.issues || []),
    ...(modelError ? [`AI pre-check chưa hoàn tất: ${modelError}`] : []),
  ]);
  const score = modelReview ? Math.min(structural.score, modelReview.score) : structural.score;
  const review: SceneAiReview = {
    status,
    score,
    summary: modelReview?.summary || (modelError ? "Chưa có kết quả AI; cần chạy lại pre-check." : "AI pre-check đã kiểm tra cấu trúc cảnh."),
    issues,
    checks,
    model: model || undefined,
    createdAt: new Date().toISOString(),
    error: modelError || undefined,
  };
  return { ...scene, ai_review: review };
}

export async function evaluateChunkScenes({
  project,
  chunk,
  scenes,
  useModel = true,
}: {
  project: StoryProject;
  chunk: ProjectChunk;
  scenes: unknown[];
  useModel?: boolean;
}) {
  const normalizedScenes = scenes.map((value, index) => {
    const record = asRecord(value) || {};
    const fallbackId = `S${String(chunk.sceneStart + index).padStart(3, "0")}`;
    return { ...record, id: sceneId(record, fallbackId) };
  });
  let model = "";
  let modelError = "";
  let modelReviews = new Map<string, ModelReview>();
  if (useModel) {
    try {
      const generated = await generateWithScriptProvider(buildReviewPrompt(project, chunk, normalizedScenes));
      model = generated.model;
      modelReviews = parseModelReviews(generated.result);
      if (!modelReviews.size) modelError = "Model không trả về review hợp lệ cho các cảnh.";
    } catch (cause) {
      modelError = cause instanceof Error ? cause.message : String(cause);
    }
  }

  const evaluatedScenes = normalizedScenes.map((scene, index) => {
    const structural = structuralReview(scene, index, chunk, project.presetId === "ai-drama");
    if (project.presetId === "ai-drama" && index > 0) {
      const boundaryErrors = validateDialogueBoundary(normalizedScenes[index - 1], scene);
      if (boundaryErrors.length) {
        structural.checks.voiceover = "fail";
        structural.issues.push(...boundaryErrors);
      }
    }
    const id = sceneId(scene, `S${String(chunk.sceneStart + index).padStart(3, "0")}`);
    return combineReview(structural, modelReviews.get(id), model, modelError, scene);
  });
  const reviews = evaluatedScenes.map((scene) => asRecord(scene.ai_review)).filter(Boolean) as SceneRecord[];
  const summary: ChunkAiReviewSummary = {
    requested: evaluatedScenes.length,
    passed: reviews.filter((review) => review.status === "passed").length,
    needsChanges: reviews.filter((review) => review.status === "needs_changes").length,
    errors: reviews.filter((review) => review.status === "error").length,
    model: model || undefined,
    error: modelError || undefined,
  };
  return { scenes: evaluatedScenes, summary, model, error: modelError || undefined };
}
