import { isTemplateDialogueText, readDialogueSegments } from "./dialogue-segments";

// Silence limits for dialogue_led scenes. Kept generous on purpose: tight limits push writers to stretch cue windows
// across the scene, and stretched windows make video models drag, stutter or repeat words.
export const MAX_CONTINUOUS_SILENCE_SEC = 4;
export const MAX_TOTAL_SILENCE_10S = 5;
export const MAX_TOTAL_SILENCE_15S = 6.5;
/** Recommended minimum distance between the last cue end and the scene end (any scene length). */
export const RECOMMENDED_TAIL_SEC = 0.5;
/** Recommended earliest start of the first cue (any scene length). */
export const RECOMMENDED_HEAD_SEC = 0.2;
export function recommendedTailSec(_duration: number) {
  return RECOMMENDED_TAIL_SEC;
}
/** Natural speaking pace used only to judge whether dialogue is too sparse for the scene (words per second). */
export const NATURAL_WORDS_PER_SEC = 3.2;
export const CUE_SLACK_SEC = 0.3;
export const MIN_CUE_WORDS_PER_SEC = 2.0;
export const MAX_FINAL_CUE_WORDS = 12;

/** Cue times are relative to the scene. Silence is the complement of their union. */
export function validateDialoguePacing(scene: Record<string, unknown>, duration: number) {
  const segments = readDialogueSegments(scene);
  const mode = String(scene.dialogue_mode ?? scene.dialogueMode ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["visual_led", "silent", "intentional_silence"].includes(mode)) return { errors: [] as string[], warnings: [] as string[], silenceSec: duration };
  const errors: string[] = [];
  const warnings: string[] = [];
  const intervals: Array<[number, number]> = [];
  const rawSegments = Array.isArray(scene.dialogueSegments) ? scene.dialogueSegments : Array.isArray(scene.dialogue_segments) ? scene.dialogue_segments : undefined;
  const missingStartCueIds = new Set<string>();
  rawSegments?.forEach((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const cue = value as Record<string, unknown>;
    const text = [cue.text, cue.dialogue, cue.line, cue.dialogue_or_voiceover, cue.voiceover]
      .find((item) => typeof item === "string" && item.trim()) as string | undefined;
    if (!text || isTemplateDialogueText(text)) return;
    const rawStart = cue.startMs ?? cue.start_ms ?? cue.start_sec ?? cue.startSec;
    const start = Number(rawStart);
    if (rawStart === undefined || rawStart === null || rawStart === "" || !Number.isFinite(start) || start < 0) {
      const providedId = [cue.id, cue.segmentId, cue.segment_id].find((item) => typeof item === "string" && item.trim()) as string | undefined;
      const id = providedId?.trim() || `line-${index + 1}`;
      missingStartCueIds.add(id);
      warnings.push(`cue ${index + 1}: thiếu start time hợp lệ; cue không được tính là thời lượng có thoại`);
    }
  });
  let previousCueStart = Number.NEGATIVE_INFINITY;
  for (const [index, cue] of segments.entries()) {
    if (missingStartCueIds.has(cue.id)) continue;
    const start = cue.startMs / 1000;
    const end = cue.endMs === undefined ? NaN : cue.endMs / 1000;
    if (Number.isFinite(start) && start >= 0) {
      if (start < previousCueStart - 0.001) warnings.push("cue thoại không theo thứ tự thời gian; kiểm tra lại thứ tự lượt nói");
      previousCueStart = start;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > duration + 0.001) {
      warnings.push(`cue ${index + 1}: cần start/end hợp lệ trong 0–${duration}s`);
      continue;
    }
    intervals.push([start, end]);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let previousEnd = 0;
  let longestGap = 0;
  for (const [start, end] of intervals) {
    if (start < previousEnd - 0.001) warnings.push("cue thoại chồng lấn; kiểm tra lại thời điểm diễn");
    longestGap = Math.max(longestGap, start - previousEnd);
    covered += Math.max(0, end - Math.max(start, previousEnd));
    previousEnd = Math.max(previousEnd, end);
  }
  longestGap = Math.max(longestGap, duration - previousEnd);
  if (longestGap > MAX_CONTINUOUS_SILENCE_SEC + 0.001) errors.push(`khoảng nghỉ liên tục ${longestGap.toFixed(2)}s vượt ${MAX_CONTINUOUS_SILENCE_SEC}s`);
  const silenceSec = Math.max(0, duration - covered);
  const maxSilenceSec = Math.abs(duration - 10) < 0.001 ? MAX_TOTAL_SILENCE_10S : Math.abs(duration - 15) < 0.001 ? MAX_TOTAL_SILENCE_15S : undefined;
  if (maxSilenceSec !== undefined && silenceSec > maxSilenceSec + 0.001) {
    // Sparse dialogue cannot reach the required coverage without stretching cue windows, and stretched windows make video
    // models drag, stutter or repeat. In that case this is advice (shorten the scene / visual_led), not a blocking error.
    const cueTexts = segments.filter((cue) => !missingStartCueIds.has(cue.id)).map((cue) => cue.text);
    const speechSec = cueTexts.reduce((sum, text) => sum + text.trim().split(/\s+/u).filter(Boolean).length / NATURAL_WORDS_PER_SEC, 0) + cueTexts.length * CUE_SLACK_SEC;
    const hasCjkText = cueTexts.some((text) => /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u.test(text));
    const sparse = cueTexts.length > 0 && !hasCjkText && speechSec < duration - maxSilenceSec;
    if (sparse) warnings.push(`tổng nghỉ ${silenceSec.toFixed(2)}s vượt ${maxSilenceSec}s nhưng thoại thưa (~${speechSec.toFixed(1)}s nói thật): đừng kéo cue cho đủ; hãy chọn cảnh ngắn hơn hoặc đánh dấu visual_led`);
    else errors.push(`tổng nghỉ ${silenceSec.toFixed(2)}s vượt ${maxSilenceSec}s cho cảnh ${duration}s`);
  }
  if (!segments.length) warnings.push("cảnh dialogue_led cần ít nhất một cue thoại có timecode");
  // Soft timing guidance (warnings only): head/tail margins, sparse cue windows and a long closing line make video
  // models drag, stutter or repeat words/lines.
  const timed = segments
    .filter((cue) => !missingStartCueIds.has(cue.id) && cue.endMs !== undefined && cue.endMs > cue.startMs && cue.endMs / 1000 <= duration + 0.001)
    .map((cue) => ({ start: cue.startMs / 1000, end: (cue.endMs as number) / 1000, text: cue.text }))
    .sort((x, y) => x.start - y.start);
  const wordsOf = (text: string) => text.trim().split(/\s+/u).filter(Boolean).length;
  const hasCjk = (text: string) => /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u.test(text);
  if (timed.length) {
    if (timed[0].start < RECOMMENDED_HEAD_SEC - 0.001) warnings.push(`cue đầu bắt đầu ở ${timed[0].start.toFixed(2)}s; nên bắt đầu từ ${RECOMMENDED_HEAD_SEC}s trở đi`);
    const tail = duration - timed[timed.length - 1].end;
    const wantedTail = recommendedTailSec(duration);
    if (tail < wantedTail - 0.05) warnings.push(`cue cuối kết thúc sát hết cảnh (còn ${Math.max(0, tail).toFixed(2)}s); nên chừa ít nhất ${wantedTail}s cho phản ứng/khoảng lặng, tránh model đọc lặp câu cuối`);
    const lastWords = wordsOf(timed[timed.length - 1].text);
    if (timed.length >= 2 && lastWords > MAX_FINAL_CUE_WORDS && !hasCjk(timed[timed.length - 1].text)) warnings.push(`câu cuối dài ${lastWords} từ; nên rút gọn còn khoảng ${MAX_FINAL_CUE_WORDS} từ hoặc chia nhỏ để tránh bị đọc lặp`);
    timed.forEach((cue, index) => {
      const window = cue.end - cue.start;
      const words = wordsOf(cue.text);
      if (window >= 2.5 && !hasCjk(cue.text) && words / window < MIN_CUE_WORDS_PER_SEC) {
        warnings.push(`cue ${index + 1}: khung ${window.toFixed(1)}s chỉ có ${words} từ (~${(words / window).toFixed(1)} từ/giây); rút ngắn khung theo thời gian đọc thật (không kéo cue cho đầy cảnh) để model không đọc chậm hoặc lặp`);
      }
      const next = timed[index + 1];
      if (next) {
        const gap = next.start - cue.end;
        if (gap >= 0 && gap < 0.2) warnings.push(`cue ${index + 1} và ${index + 2} cách nhau chỉ ${gap.toFixed(2)}s; nên chừa 0.3–0.8s giữa hai lượt nói`);
      }
    });
  }
  return { errors, warnings, silenceSec, leadingSilenceSec: intervals[0]?.[0] ?? duration, trailingSilenceSec: Math.max(0, duration - previousEnd) };
}

/** Only adjacent dialogue-led scenes participate; visual/silent scenes break the chain. */
export function validateDialogueBoundary(previous: Record<string, unknown>, current: Record<string, unknown>) {
  const isDialogueLed = (scene: Record<string, unknown>) => {
    const mode = String(scene.dialogue_mode ?? scene.dialogueMode ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (mode) return mode === "dialogue_led";
    return new Set(readDialogueSegments(scene).map(cue => cue.speakerName || cue.speakerCharacterId).filter(Boolean)).size >= 2;
  };
  if (!isDialogueLed(previous) || !isDialogueLed(current)) return [] as string[];
  const start = (scene: Record<string, unknown>) => Number(scene.start_sec ?? scene.startSec);
  const end = (scene: Record<string, unknown>) => Number(scene.end_sec ?? scene.endSec);
  const before = validateDialoguePacing(previous, end(previous) - start(previous));
  const after = validateDialoguePacing(current, end(current) - start(current));
  const timelineGap = Math.max(0, start(current) - end(previous));
  const gap = (before.trailingSilenceSec ?? 0) + timelineGap + (after.leadingSilenceSec ?? 0);
  return gap > 3.001 ? [`khoảng nghỉ nối cảnh ${gap.toFixed(2)}s vượt 3s (đuôi ${(before.trailingSilenceSec ?? 0).toFixed(2)}s + giữa cảnh ${timelineGap.toFixed(2)}s + đầu ${(after.leadingSilenceSec ?? 0).toFixed(2)}s)`] : [];
}
