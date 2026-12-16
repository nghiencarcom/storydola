export type SpeechRateConfig = {
  maxRate: number;
  unitLabel: string;
};

const DEFAULT_SPEECH_RATE_CONFIG: SpeechRateConfig = {
  maxRate: 3.0,
  unitLabel: "từ",
};

/**
 * Practical maximum aloud reading speed (TTS / dubbing / voiceover) per language.
 * Calibrated lower than extreme human fast-talk so voiceover stays intelligible
 * and fits within dialogue cue windows without clipped/rushed audio.
 */
export const LANGUAGE_MAX_ALOUD_RATES: Record<string, SpeechRateConfig> = {
  vi: { maxRate: 3.8, unitLabel: "chữ" },
  en: { maxRate: 3.5, unitLabel: "từ" },
  zh: { maxRate: 4.5, unitLabel: "chữ" },
  ja: { maxRate: 4.5, unitLabel: "ký tự" },
  ko: { maxRate: 4.5, unitLabel: "âm tiết" },
  fr: { maxRate: 3.2, unitLabel: "từ" },
  de: { maxRate: 2.6, unitLabel: "từ" },
  es: { maxRate: 3.4, unitLabel: "từ" },
  pt: { maxRate: 3.2, unitLabel: "từ" },
  id: { maxRate: 2.8, unitLabel: "từ" },
  hi: { maxRate: 3.2, unitLabel: "từ" },
  ar: { maxRate: 2.7, unitLabel: "từ" },
  th: { maxRate: 3.5, unitLabel: "từ" },
  it: { maxRate: 3.2, unitLabel: "từ" },
  ru: { maxRate: 2.6, unitLabel: "từ" },
  tr: { maxRate: 2.5, unitLabel: "từ" },
};

const DEFAULT_WORD_REGEX = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;
const CJK_UNIT_REGEX = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;
const HANGUL_UNIT_REGEX = /[\p{Script=Hangul}]|[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;

/** Normalize a language code or display label to its base ISO code. */
export function normalizeSpeechLanguage(language?: string): string {
  const raw = String(language || "").trim().toLowerCase().replace(/_/g, "-");
  if (!raw) return "en";
  const ascii = raw.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/g, "d");
  if (raw === "vi" || raw.startsWith("vi-") || ascii.includes("viet")) return "vi";
  if (raw === "en" || raw.startsWith("en-") || ascii.includes("english")) return "en";
  if (raw === "zh" || raw.startsWith("zh-") || ascii.includes("chinese") || ascii.includes("trung") || raw.includes("中文")) return "zh";
  if (raw === "ja" || raw.startsWith("ja-") || ascii.includes("japanese") || ascii.includes("nhat") || raw.includes("日本語")) return "ja";
  if (raw === "ko" || raw.startsWith("ko-") || ascii.includes("korean") || ascii.includes("han") || raw.includes("한국")) return "ko";
  if (raw === "fr" || raw.startsWith("fr-") || ascii.includes("french") || ascii.includes("phap") || ascii.includes("francais")) return "fr";
  if (raw === "de" || raw.startsWith("de-") || ascii.includes("german") || ascii.includes("duc") || ascii.includes("deutsch")) return "de";
  if (raw === "es" || raw.startsWith("es-") || ascii.includes("spanish") || ascii.includes("tay ban nha") || ascii.includes("espanol")) return "es";
  if (raw === "pt" || raw.startsWith("pt-") || ascii.includes("portuguese") || ascii.includes("bo dao nha")) return "pt";
  if (raw === "id" || raw.startsWith("id-") || ascii.includes("indonesia")) return "id";
  if (raw === "hi" || raw.startsWith("hi-") || ascii.includes("hindi") || raw.includes("हिन्दी")) return "hi";
  if (raw === "ar" || raw.startsWith("ar-") || ascii.includes("arabic") || ascii.includes("a rap")) return "ar";
  if (raw === "th" || raw.startsWith("th-") || ascii.includes("thai") || raw.includes("ไทย")) return "th";
  if (raw === "it" || raw.startsWith("it-") || ascii.includes("italian") || ascii === "tieng y") return "it";
  if (raw === "ru" || raw.startsWith("ru-") || ascii.includes("russian") || ascii.includes("nga") || raw.includes("русский")) return "ru";
  if (raw === "tr" || raw.startsWith("tr-") || ascii.includes("turkish") || ascii.includes("tho nhi ky") || ascii.includes("turkce")) return "tr";
  return raw.split("-")[0] || "en";
}

/** Return the max aloud reading rate configuration for a language. */
export function getLanguageMaxAloudRate(language?: string): {
  code: string;
  maxRate: number;
  unitLabel: string;
} {
  const code = normalizeSpeechLanguage(language);
  const config = LANGUAGE_MAX_ALOUD_RATES[code] || DEFAULT_SPEECH_RATE_CONFIG;
  return {
    code,
    maxRate: config.maxRate,
    unitLabel: config.unitLabel,
  };
}

/** Count spoken units (words, Han/Kana characters, or Hangul syllables) for a language. */
export function countSpokenUnits(text: string, language?: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const code = normalizeSpeechLanguage(language);
  if (code === "zh" || code === "ja") {
    return trimmed.match(CJK_UNIT_REGEX)?.length || 0;
  }
  if (code === "ko") {
    return trimmed.match(HANGUL_UNIT_REGEX)?.length || 0;
  }
  if (code === "th") {
    try {
      const segmenter = new Intl.Segmenter("th", { granularity: "word" });
      let count = 0;
      for (const segment of segmenter.segment(trimmed)) {
        if (segment.isWordLike) count += 1;
      }
      return count;
    } catch {
      return trimmed.match(DEFAULT_WORD_REGEX)?.length || 0;
    }
  }
  return trimmed.match(DEFAULT_WORD_REGEX)?.length || 0;
}

export type DialogueSpeechRateEvaluation = {
  code: string;
  units: number;
  durationSec: number;
  rate: number;
  maxRate: number;
  unitLabel: string;
  isOverLimit: boolean;
};

/** Evaluate whether a dialogue cue strictly exceeds the allowed max aloud reading speed (<= maxRate is allowed). */
export function evaluateDialogueSpeechRate(
  text: string,
  durationSec: number,
  language?: string,
): DialogueSpeechRateEvaluation {
  const { code, maxRate, unitLabel } = getLanguageMaxAloudRate(language);
  const units = countSpokenUnits(text, code);
  const safeDuration = Math.max(0, durationSec);
  const rate = units > 0 && safeDuration > 0 ? units / safeDuration : 0;
  const isOverLimit = units > 0 && safeDuration > 0 && rate > maxRate + 1e-6;
  return {
    code,
    units,
    durationSec: safeDuration,
    rate,
    maxRate,
    unitLabel,
    isOverLimit,
  };
}
