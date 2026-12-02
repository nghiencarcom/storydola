import { createTikTokStyleCaptions } from "@remotion/captions";
import type {
  AutoEditCaptionStyle,
  AutoEditHighlightColor,
  ComputedTimelineSegment,
  ComputedTimelineWord,
} from "./auto-edit";

export interface AutoEditCaptionToken {
  text: string;
  fromMs: number;
  toMs: number;
  color?: string;
  emoji?: string;
}

export interface AutoEditCaptionPage {
  startMs: number;
  endMs: number;
  tokens: AutoEditCaptionToken[];
}

export function buildSegmentedCaptionPages(
  words: ComputedTimelineWord[],
  segments: ReadonlyArray<Pick<ComputedTimelineSegment, "timelineStartMs" | "timelineEndMs" | "captionStyle">>,
  defaultStyle: AutoEditCaptionStyle,
  resolveColor: (color: AutoEditHighlightColor) => string,
): AutoEditCaptionPage[] {
  const hasPerSegStyle = segments.some((s) => s.captionStyle && s.captionStyle !== defaultStyle);
  if (!hasPerSegStyle || !segments.length) {
    return buildAutoEditCaptionPages(words, defaultStyle, resolveColor);
  }

  const allPages: AutoEditCaptionPage[] = [];
  for (const seg of segments) {
    const segWords = words.filter(
      (w) => w.startMs >= seg.timelineStartMs - 20 && w.startMs < seg.timelineEndMs,
    );
    if (!segWords.length) continue;
    const style = seg.captionStyle || defaultStyle;
    const pages = buildAutoEditCaptionPages(segWords, style, resolveColor);
    for (const p of pages) {
      allPages.push({
        ...p,
        endMs: Math.min(seg.timelineEndMs, p.endMs),
      });
    }
  }
  return allPages.sort((a, b) => a.startMs - b.startMs);
}

export function buildAutoEditCaptionPages(
  words: ComputedTimelineWord[],
  style: AutoEditCaptionStyle,
  resolveColor: (color: AutoEditHighlightColor) => string,
): AutoEditCaptionPage[] {
  if (style !== "emphasis-pill") {
    const wordMeta = new Map(words.map((word) => [`${word.startMs}:${word.text.trim()}`, word]));
    const { pages } = createTikTokStyleCaptions({
      captions: words.map((word) => ({
        text: word.text,
        startMs: word.startMs,
        endMs: word.endMs,
        timestampMs: Math.round((word.startMs + word.endMs) / 2),
        confidence: word.confidence,
      })),
      combineTokensWithinMilliseconds: style === "hormozi-box" ? 650 : 1050,
    });
    return pages.map((page) => ({
      startMs: page.startMs,
      endMs: page.startMs + page.durationMs,
      tokens: page.tokens.map((token) => {
        const meta = wordMeta.get(`${token.fromMs}:${token.text.trim()}`);
        return {
          ...token,
          color: meta?.highlightColor ? resolveColor(meta.highlightColor) : undefined,
          emoji: meta?.emoji,
        };
      }),
    }));
  }

  const phrases: ComputedTimelineWord[][] = [];
  let phrase: ComputedTimelineWord[] = [];
  let characters = 0;
  for (const word of words) {
    const previous = phrase.at(-1);
    const length = word.text.trim().length;
    if (previous && (/[.!?;:…]$/u.test(previous.text.trim()) ||
      word.startMs - previous.endMs >= 350 || word.startMs - phrase[0].startMs >= 2_300 ||
      phrase.length >= 8 || characters + length + 1 > 46)) {
      phrases.push(phrase);
      phrase = [];
      characters = 0;
    }
    phrase.push(word);
    characters += length + 1;
  }
  if (phrase.length) phrases.push(phrase);

  return phrases.map((group, index) => {
    const keyword = group.find((word) => word.highlightColor) ??
      group.find((word) => /^\s*\d/u.test(word.text));
    return {
      startMs: group[0].startMs,
      endMs: Math.min(phrases[index + 1]?.[0].startMs ?? Infinity, group.at(-1)!.endMs + 180),
      tokens: group.map((word) => ({
        text: word.text,
        fromMs: word.startMs,
        toMs: word.endMs,
        color: word === keyword ? resolveColor(word.highlightColor ?? "amber") : undefined,
        emoji: undefined,
      })),
    };
  });
}
