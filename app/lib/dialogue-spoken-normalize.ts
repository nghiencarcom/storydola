import type { DialogueSegment } from "./project-types";
import { countSpokenUnits, normalizeSpeechLanguage } from "./speech-rate";

export const MAX_RECOMMENDED_CUE_WORDS = 18;
const HEAD_MARGIN_MS = 200;
const TAIL_MARGIN_MS = 500;
const DEFAULT_GAP_MS = 350;
const MIN_GAP_MS = 200;
const MIN_CUE_MS = 800;
const MAX_CUE_MS = 6500;
const CJK_PATTERN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u;

function formatVietnameseAmount(rawDigits: string): string {
  const num = Number(rawDigits);
  if (!Number.isFinite(num) || num < 0) return rawDigits;
  if (num >= 1_000_000_000 && num % 100_000_000 === 0) {
    const billions = num / 1_000_000_000;
    return `${String(billions).replace(".", " phẩy ")} tỷ`;
  }
  if (num >= 1_000_000 && num % 100_000 === 0) {
    const millions = num / 1_000_000;
    return `${String(millions).replace(".", " phẩy ")} triệu`;
  }
  if (num >= 1_000 && num % 1_000 === 0) {
    return `${num / 1_000} nghìn`;
  }
  return rawDigits;
}

/**
 * Normalize spoken dialogue specifically for AI video / TTS delivery:
 * - Preserves internal apostrophes for English contractions (don't, I'm, can't).
 * - Converts times (15:30), percentages (50%), Vietnamese currency/shorthand
 *   (100.000đ, 500k, 2tr), thousand-separated numbers (100.000), and decimals (3.5)
 *   into natural spoken text so models never pause or split mid-number.
 * - Keeps clean punctuation (, and .) without repeated symbols or stray quotes.
 */
export function normalizeSpokenDialogueForVideo(raw: string, language?: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const lang = normalizeSpeechLanguage(language);
  const isVi = lang === "vi";
  const isEn = lang === "en";

  const APOSTROPHE_PLACEHOLDER = "\uE000";
  const TIME_COLON_PLACEHOLDER = "\uE001";
  const NUMBER_SEP_PLACEHOLDER = "\uE002";

  let text = trimmed
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/[\u201C\u201D"]/gu, " ");

  if (isVi || isEn) {
    // 1. Time expressions (HH:MM) before ':' becomes ','.
    text = text.replace(/\b(\d{1,2})\s*:\s*(\d{2})\b/g, (_, h: string, m: string) => {
      const hour = String(Number(h));
      if (isVi) return m === "00" ? `${hour} giờ` : `${hour} giờ ${m}`;
      return m === "00" ? `${hour} o'clock` : `${hour} ${m}`;
    });

    // 2. Vietnamese currency & compact numeric suffixes (use Unicode boundary, not ASCII \b).
    if (isVi) {
      text = text.replace(/(?<![\p{L}\p{N}])(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:đồng|đ|vnd|vnđ)(?=$|[^\p{L}\p{N}])/giu, (_, numStr: string) => {
        const compact = numStr.replace(/[.,]/g, "");
        return `${formatVietnameseAmount(compact)} đồng`;
      });
      text = text.replace(/(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(tỷ|triệu|nghìn|ngàn)(?=$|[^\p{L}\p{N}])/giu, (_, numStr: string, unit: string) => {
        const spokenNum = numStr.replace(/[.,]/g, " phẩy ");
        return `${spokenNum} ${unit.toLowerCase()}`;
      });
      text = text.replace(/(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*tr(?=$|[^\p{L}\p{N}])/giu, (_, numStr: string) => `${numStr.replace(/[.,]/g, " phẩy ")} triệu`);
      text = text.replace(/(?<![\p{L}\p{N}])(\d+)\s*k(?=$|[^\p{L}\p{N}])/giu, (_, numStr: string) => `${numStr} nghìn`);
    }

    // 3. Percentages (supports decimals like 12.5% or 12,5%).
    text = text.replace(/\b(\d+)([.,])(\d+)\s*%/g, (_, intPart: string, _sep: string, fracPart: string) => {
      return isVi ? `${intPart} phẩy ${fracPart} phần trăm` : `${intPart} point ${fracPart} percent`;
    });
    text = text.replace(/\b(\d+)\s*%/g, (_, num: string) => {
      return isVi ? `${num} phần trăm` : `${num} percent`;
    });

    // 4. Currency symbols ($50, €20).
    text = text.replace(/\$\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/g, (_, intPart: string, frac?: string) => {
      const cleanInt = intPart.replace(/,/g, "");
      if (isVi) return frac ? `${cleanInt} phẩy ${frac} đô la` : `${cleanInt} đô la`;
      return frac ? `${cleanInt} point ${frac} dollars` : `${cleanInt} dollars`;
    });
    text = text.replace(/€\s*(\d{1,3}(?:[.,]\d{3})+|\d+)/g, (_, intPart: string) => {
      const cleanInt = intPart.replace(/[.,]/g, "");
      return isVi ? `${cleanInt} ơ rô` : `${cleanInt} euros`;
    });

    // 5. Collapse thousand-separator dots/commas (100.000 -> 100000; 100.000 in vi -> 100 nghìn if round).
    text = text.replace(/\b(\d{1,3})([.,]\d{3})+\b/g, (match) => {
      const digits = match.replace(/[.,]/g, "");
      return isVi ? formatVietnameseAmount(digits) : digits;
    });

    // 6. Decimal numbers (3.5 -> 3 phẩy 5 / 3 point 5) so '.' doesn't create a sentence pause.
    text = text.replace(/\b(\d+)\.(\d+)\b/g, (_, intPart: string, fracPart: string) => {
      return isVi ? `${intPart} phẩy ${fracPart}` : `${intPart} point ${fracPart}`;
    });
  } else {
    // Other languages: NEVER inject English words (percent/dollars/euros) or break HH:MM / decimals.
    // Protect times, thousand separators, and decimals so punctuation cleanup leaves them intact.
    text = text
      .replace(/(\d{1,2})\s*:\s*(\d{2})\b/g, `$1${TIME_COLON_PLACEHOLDER}$2`)
      .replace(/\b(\d{1,3})((?:[.,]\d{3})+)\b/g, (match) => match.replace(/[.,]/g, NUMBER_SEP_PLACEHOLDER))
      .replace(/(\d)\.(\d)/g, `$1${NUMBER_SEP_PLACEHOLDER}$2`);
  }

  // 7. Standardize punctuation while preserving internal apostrophes and protected numeric/currency tokens.
  text = text
    .replace(/(\p{L})'(?=\p{L})/gu, `$1${APOSTROPHE_PLACEHOLDER}`)
    .replace(/[?!…。！？؟．]/gu, ".")
    .replace(/[:;，、،；：]/gu, ",")
    .replace(isVi || isEn ? /[^\p{L}\p{M}\p{N}\s.,\uE000]/gu : /[^\p{L}\p{M}\p{N}\s.,%$€£¥₫\uE000\uE001\uE002]/gu, " ")
    .replace(/\s*[.,](?:\s*[.,])*/gu, (run) => (run.includes(".") ? "." : ","))
    .replace(/^[.,\s]+/u, "")
    .replace(/[^\S\n]+/gu, " ")
    .replaceAll(APOSTROPHE_PLACEHOLDER, "'")
    .replaceAll(TIME_COLON_PLACEHOLDER, ":")
    .replaceAll(NUMBER_SEP_PLACEHOLDER, ".")
    .trim();

  return /[\p{L}\p{N}]/u.test(text) ? text : "";
}

/** Detect remaining patterns in spoken dialogue that frequently cause AI video models to stumble or misread. */
export function detectDialogueSpokenRisks(raw: string, language?: string): string[] {
  const text = String(raw || "").trim();
  if (!text) return [];
  const lang = normalizeSpeechLanguage(language);
  const risks: string[] = [];

  if (/\b\d{1,2}\s*:\s*\d{2}\b/.test(text)) risks.push("giờ dạng HH:MM");
  if (/%/.test(text)) risks.push("ký hiệu %");
  if (/[$€£¥₫]|(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?\s*(?:đ|vnd|vnđ)(?=$|[^\p{L}\p{N}])/iu.test(text)) risks.push("ký hiệu tiền tệ");
  if (/\b\d{1,3}(?:[.,]\d{3})+\b/.test(text)) risks.push("số có dấu phân cách hàng nghìn");
  if (lang === "vi") {
    const acronyms = text.match(/\b[A-Z]{3,}\b/g);
    if (acronyms?.length) {
      risks.push(`từ viết tắt (${[...new Set(acronyms)].slice(0, 3).join(", ")})`);
    }
  }
  return risks;
}

function splitLongCueText(text: string, maxWords: number): string[] {
  const words = text.split(/\s+/u).filter(Boolean);
  if (words.length <= maxWords) return [text];

  const chunks: string[] = [];
  let remaining = text.trim();

  while (remaining) {
    const remWords = remaining.split(/\s+/u).filter(Boolean);
    if (remWords.length <= maxWords) {
      chunks.push(remaining);
      break;
    }

    // Prefer splitting at a sentence/clause boundary near the midpoint within maxWords.
    const ideal = Math.min(maxWords, Math.ceil(remWords.length / 2));
    let splitIdx = -1;

    // Scan punctuation boundaries up to maxWords tokens.
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = Math.max(3, Math.floor(ideal * 0.6)); i <= Math.min(remWords.length - 2, maxWords); i += 1) {
      const token = remWords[i - 1];
      if (/[.,]$/u.test(token)) {
        const dist = Math.abs(i - ideal);
        if (dist < bestDist) {
          bestDist = dist;
          splitIdx = i;
        }
      }
    }
    if (splitIdx < 0) splitIdx = ideal;

    const head = remWords.slice(0, splitIdx).join(" ").trim();
    const tail = remWords.slice(splitIdx).join(" ").trim();
    if (!head || !tail) {
      chunks.push(remaining);
      break;
    }
    chunks.push(head);
    remaining = tail;
  }

  return chunks;
}

/**
 * Normalize spoken dialogue text, split overly long cues (> 15 words) at natural
 * punctuation/midpoint boundaries, and recalculate tight non-overlapping startMs/endMs
 * respecting head (>= 0.2s) and tail (>= 0.5s) margins to prevent repetition.
 */
export function splitAndTightenDialogueSegments(
  segments: DialogueSegment[],
  sceneDurationSec: number,
  language?: string,
): DialogueSegment[] {
  if (!segments.length) return [];
  const lang = normalizeSpeechLanguage(language);
  const naturalRate = lang === "vi" ? 3.2 : lang === "zh" || lang === "ja" || lang === "ko" ? 4.0 : 3.0;
  const totalMs = Math.max(2000, Math.round(sceneDurationSec * 1000));
  const usableEndMs = Math.max(HEAD_MARGIN_MS + MIN_CUE_MS, totalMs - TAIL_MARGIN_MS);
  const usableSpanMs = usableEndMs - HEAD_MARGIN_MS;

  const expanded: DialogueSegment[] = [];
  for (const segment of segments) {
    const cleaned = normalizeSpokenDialogueForVideo(segment.text, language);
    if (!cleaned) continue;
    const isCjk = CJK_PATTERN.test(cleaned);
    const parts = isCjk ? [cleaned] : splitLongCueText(cleaned, MAX_RECOMMENDED_CUE_WORDS);
    const modified = parts.length > 1 || cleaned !== segment.text.trim();
    parts.forEach((part, partIdx) => {
      expanded.push({
        id: partIdx === 0 ? segment.id : `${segment.id}-p${partIdx + 1}-${Math.random().toString(36).slice(2, 6)}`,
        ...(segment.speakerCharacterId ? { speakerCharacterId: segment.speakerCharacterId } : {}),
        ...(segment.speakerName ? { speakerName: segment.speakerName } : {}),
        ...(segment.addresseeCharacterId ? { addresseeCharacterId: segment.addresseeCharacterId } : {}),
        ...(segment.addresseeName ? { addresseeName: segment.addresseeName } : {}),
        ...(segment.addresseeKind ? { addresseeKind: segment.addresseeKind } : {}),
        text: part,
        startMs: segment.startMs,
        endMs: segment.endMs,
        ...(modified ? {} : segment.audio ? { audio: segment.audio } : {}),
        ...(modified ? {} : segment.translations ? { translations: segment.translations } : {}),
        ...(modified ? {} : segment.translatedAudio ? { translatedAudio: segment.translatedAudio } : {}),
      });
    });
  }

  if (!expanded.length) return [];

  const desiredDurations = expanded.map((seg) => {
    const units = Math.max(1, countSpokenUnits(seg.text, lang));
    return Math.min(MAX_CUE_MS, Math.max(MIN_CUE_MS, Math.round((units / naturalRate + 0.3) * 1000)));
  });

  let gapMs = expanded.length > 1 ? DEFAULT_GAP_MS : 0;
  let totalCueMs = desiredDurations.reduce((sum, dur) => sum + dur, 0);
  let totalGapMs = gapMs * Math.max(0, expanded.length - 1);

  if (totalCueMs + totalGapMs > usableSpanMs && expanded.length > 1) {
    gapMs = MIN_GAP_MS;
    totalGapMs = gapMs * (expanded.length - 1);
  }

  const maxAllowedCueMs = Math.max(expanded.length * 400, usableSpanMs - totalGapMs);
  const scale = totalCueMs > maxAllowedCueMs ? maxAllowedCueMs / totalCueMs : 1;
  const scaledDurations = desiredDurations.map((dur) => Math.max(400, Math.round(dur * scale)));
  const totalNeededMs = scaledDurations.reduce((sum, dur) => sum + dur, 0) + totalGapMs;

  // Preserve intentional late opening silence (e.g. action beats before first line)
  // when the cues still fit before the tail margin; shift earlier only if needed.
  const originalFirstStart = Number(segments[0]?.startMs);
  const preferredStart = Number.isFinite(originalFirstStart) && originalFirstStart > HEAD_MARGIN_MS
    ? Math.min(originalFirstStart, Math.max(HEAD_MARGIN_MS, usableEndMs - totalNeededMs))
    : HEAD_MARGIN_MS;

  let cursor = Math.max(HEAD_MARGIN_MS, preferredStart);
  return expanded.map((seg, idx) => {
    const rawDuration = scaledDurations[idx];
    const startMs = Math.round(cursor);
    const maxEnd = idx === expanded.length - 1 ? usableEndMs : Math.min(usableEndMs, startMs + rawDuration);
    const endMs = Math.max(startMs + 300, Math.min(maxEnd, startMs + rawDuration));
    cursor = endMs + gapMs;
    return {
      ...seg,
      startMs,
      endMs,
    };
  });
}
