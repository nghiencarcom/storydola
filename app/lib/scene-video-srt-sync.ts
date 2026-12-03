import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { transcribeWavWithWhisper } from "./auto-edit-media";
import { DATA_DIR, resolveStoredDataPath } from "./data-directory";
import { hasExplicitDialogueSegments, readDialogueSegments } from "./dialogue-segments";
import type { DialogueSegment, StoryProject } from "./project-types";
import { findFirstActiveSpeechMsInRange, findLastActiveSpeechMsInRange } from "./wav-duration";

const exec = promisify(execFile);

export type WhisperWordTiming = {
  text: string;
  startMs: number;
  endMs: number;
};

type GroupedCue = {
  text: string;
  startMs: number;
  endMs: number;
};

function resolveFfmpegExecutable() {
  const candidates = [
    process.env.STORYAI_FFMPEG_PATH?.trim(),
    process.env.VIBE_FFMPEG_PATH?.trim(),
    path.join(homedir(), ".local", "bin", "ffmpeg"),
    "/opt/homebrew/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
  ].filter((value): value is string => Boolean(value));
  return candidates.find((candidate) => existsSync(candidate)) || "ffmpeg";
}

function formatSrtTimestamp(ms: number) {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

function normalizeToken(value: string) {
  const cleaned = value
    .normalize("NFC")
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const ascii = cleaned
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/đ/g, "d");
  const base = ascii.split(/['’]/u)[0] || ascii;
  return { norm: cleaned, ascii, base };
}

function tokenizeText(text: string) {
  return text
    .trim()
    .split(/\s+/u)
    .map(normalizeToken)
    .filter((token) => token.norm.length > 0 || token.ascii.length > 0);
}

function tokenMatchScore(
  a: { norm: string; ascii: string; base: string },
  b: { norm: string; ascii: string; base: string },
) {
  if (!a.norm || !b.norm) return -1;
  if (a.norm === b.norm) return 4;
  if (a.ascii && a.ascii === b.ascii) return 3;
  if (
    a.ascii.length >= 3
    && b.ascii.length >= 3
    && (a.ascii.startsWith(b.ascii) || b.ascii.startsWith(a.ascii))
  ) {
    return 3;
  }
  if (a.base.length >= 2 && b.base.length >= 2 && a.base === b.base) {
    return 2;
  }
  return -1;
}

function groupWordsIntoCues(words: readonly WhisperWordTiming[], durationMs: number): GroupedCue[] {
  const validWords = words
    .map((word) => ({
      text: word.text.trim(),
      startMs: Math.max(0, Math.min(durationMs - 40, Math.round(word.startMs))),
      endMs: Math.max(40, Math.min(durationMs, Math.round(word.endMs))),
    }))
    .filter((word) => word.text.length > 0 && word.endMs > word.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  if (!validWords.length) return [];

  const cues: GroupedCue[] = [];
  let bucket: typeof validWords = [];

  const flush = () => {
    if (!bucket.length) return;
    const text = bucket.map((item) => item.text).join(" ").replace(/\s+([,.!?;:…])/gu, "$1").trim();
    const startMs = bucket[0].startMs;
    const endMs = Math.max(startMs + 150, Math.min(durationMs, bucket[bucket.length - 1].endMs));
    if (text) cues.push({ text, startMs, endMs });
    bucket = [];
  };

  for (let index = 0; index < validWords.length; index += 1) {
    const word = validWords[index];
    const previous = bucket[bucket.length - 1];
    if (previous && word.startMs - previous.endMs >= 350) {
      flush();
    }
    bucket.push(word);
    const spanMs = word.endMs - bucket[0].startMs;
    const endsSentence = /[.!?…]$/u.test(word.text);
    if ((endsSentence && spanMs >= 900) || bucket.length >= 16) {
      flush();
    }
  }
  flush();

  for (let index = 0; index < cues.length; index += 1) {
    const cue = cues[index];
    if (index > 0 && cue.startMs < cues[index - 1].endMs) {
      const prev = cues[index - 1];
      if (cue.startMs - prev.startMs >= 150) {
        prev.endMs = cue.startMs;
      } else {
        cue.startMs = Math.min(durationMs - 150, prev.endMs);
      }
    }
    cue.endMs = Math.max(cue.startMs + 150, Math.min(durationMs, cue.endMs));
  }

  return cues;
}

function formatCuesAsSrt(cues: readonly GroupedCue[]) {
  return cues
    .map((cue, index) => `${index + 1}\n${formatSrtTimestamp(cue.startMs)} --> ${formatSrtTimestamp(cue.endMs)}\n${cue.text}`)
    .join("\n\n");
}

function enforceMonotonicSegments(segments: DialogueSegment[], durationMs: number): DialogueSegment[] {
  const safeDuration = Math.max(300, Math.round(durationMs));
  const result = segments.map((segment) => ({ ...segment }));
  const count = result.length;
  if (!count) return result;

  for (let index = 0; index < count; index += 1) {
    const minStart = index === 0 ? 0 : Math.min(safeDuration - (count - index) * 150, result[index - 1].endMs ?? 0);
    const maxStart = Math.max(0, safeDuration - (count - index) * 150);
    const startMs = Math.max(minStart, Math.min(maxStart, Math.round(result[index].startMs)));
    const rawEnd = result[index].endMs ?? startMs + 1_500;
    const maxEnd = safeDuration - (count - 1 - index) * 150;
    const endMs = Math.max(startMs + 150, Math.min(maxEnd, Math.round(rawEnd)));
    result[index] = { ...result[index], startMs, endMs };
  }

  return result;
}

export function alignSegmentsToWhisperWords(input: {
  existingSegments: DialogueSegment[];
  words: readonly WhisperWordTiming[];
  durationMs: number;
}): { segments: DialogueSegment[]; matchedCount: number; srt: string } {
  const safeDurationMs = Math.max(500, Math.round(input.durationMs));
  const normalizedWords = input.words
    .map((word) => ({
      text: word.text.trim(),
      startMs: Math.max(0, Math.min(safeDurationMs - 40, Math.round(word.startMs))),
      endMs: Math.max(40, Math.min(safeDurationMs, Math.round(word.endMs))),
      token: normalizeToken(word.text),
    }))
    .filter((word) => word.text.length > 0 && word.endMs > word.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  const groupedCues = groupWordsIntoCues(normalizedWords, safeDurationMs);
  const srt = formatCuesAsSrt(groupedCues);

  if (!input.existingSegments.length) {
    const segments: DialogueSegment[] = groupedCues.map((cue, index) => ({
      id: `line-${index + 1}`,
      text: cue.text,
      startMs: cue.startMs,
      endMs: cue.endMs,
    }));
    return { segments, matchedCount: segments.length, srt };
  }

  const scriptTokens: Array<{ segmentIndex: number; norm: string; ascii: string; base: string }> = [];
  const segmentTokenCounts = new Array<number>(input.existingSegments.length).fill(0);
  input.existingSegments.forEach((segment, segmentIndex) => {
    const tokens = tokenizeText(segment.text);
    segmentTokenCounts[segmentIndex] = tokens.length;
    tokens.forEach((token) => {
      scriptTokens.push({ segmentIndex, norm: token.norm, ascii: token.ascii, base: token.base });
    });
  });

  const n = scriptTokens.length;
  const m = normalizedWords.length;
  const matchedWordsBySegment = new Map<number, number[]>();

  if (n > 0 && m > 0) {
    const cols = m + 1;
    const dp = new Int32Array((n + 1) * cols);
    const trace = new Uint8Array((n + 1) * cols); // 1: diag, 2: up (skip script), 3: left (skip whisper)
    const gapPenalty = -1;

    for (let i = 1; i <= n; i += 1) {
      dp[i * cols] = dp[(i - 1) * cols] + gapPenalty;
      trace[i * cols] = 2;
    }
    for (let j = 1; j <= m; j += 1) {
      dp[j] = dp[j - 1] + gapPenalty;
      trace[j] = 3;
    }

    for (let i = 1; i <= n; i += 1) {
      const sToken = scriptTokens[i - 1];
      for (let j = 1; j <= m; j += 1) {
        const wToken = normalizedWords[j - 1].token;
        const diag = dp[(i - 1) * cols + (j - 1)] + tokenMatchScore(sToken, wToken);
        const up = dp[(i - 1) * cols + j] + gapPenalty;
        const left = dp[i * cols + (j - 1)] + gapPenalty;
        const idx = i * cols + j;
        if (diag >= up && diag >= left) {
          dp[idx] = diag;
          trace[idx] = 1;
        } else if (up >= left) {
          dp[idx] = up;
          trace[idx] = 2;
        } else {
          dp[idx] = left;
          trace[idx] = 3;
        }
      }
    }

    let i = n;
    let j = m;
    const pairs: Array<[number, number]> = [];
    while (i > 0 || j > 0) {
      const op = trace[i * cols + j];
      if (i > 0 && j > 0 && op === 1) {
        if (tokenMatchScore(scriptTokens[i - 1], normalizedWords[j - 1].token) > 0) {
          pairs.push([scriptTokens[i - 1].segmentIndex, j - 1]);
        }
        i -= 1;
        j -= 1;
      } else if (i > 0 && (j === 0 || op === 2)) {
        i -= 1;
      } else {
        j -= 1;
      }
    }
    pairs.reverse();
    for (const [segIdx, wordIdx] of pairs) {
      const list = matchedWordsBySegment.get(segIdx) ?? [];
      list.push(wordIdx);
      matchedWordsBySegment.set(segIdx, list);
    }

    // Tighten repeated/stuttered phrases onto the earlier contiguous delivery before a pause
    for (const [segIdx, matched] of matchedWordsBySegment.entries()) {
      for (let k = 0; k < matched.length - 1; k += 1) {
        const leftIdx = matched[k];
        const rightIdx = matched[k + 1];
        if (rightIdx - leftIdx <= 1) continue;
        if (normalizedWords[rightIdx].startMs - normalizedWords[leftIdx].endMs < 300) continue;

        const tail = matched.slice(k + 1);
        const earlier: number[] = [];
        let cursor = leftIdx + 1;
        for (const tailWordIdx of tail) {
          const targetToken = normalizedWords[tailWordIdx].token;
          let found = -1;
          for (let cand = cursor; cand < rightIdx; cand += 1) {
            if (tokenMatchScore(normalizedWords[cand].token, targetToken) > 0) {
              found = cand;
              break;
            }
          }
          if (found < 0) break;
          earlier.push(found);
          cursor = found + 1;
        }
        if (earlier.length === tail.length && earlier.length > 0) {
          matchedWordsBySegment.set(segIdx, [...matched.slice(0, k + 1), ...earlier]);
          break;
        }
      }
    }
  }

  const wordSpans: Array<{ startIdx: number; endIdx: number } | undefined> = input.existingSegments.map((_segment, index) => {
    const matched = matchedWordsBySegment.get(index);
    if (!matched || !matched.length) return undefined;
    return { startIdx: matched[0], endIdx: matched[matched.length - 1] };
  });

  if (m > 0) {
    const segCount = wordSpans.length;
    // Case A: split unmatched words between adjacent matched segments at the strongest pause/sentence boundary.
    for (let index = 1; index < segCount; index += 1) {
      const prev = wordSpans[index - 1];
      const curr = wordSpans[index];
      if (!prev || !curr || curr.startIdx <= prev.endIdx + 1) continue;
      const prevTokenCount = segmentTokenCounts[index - 1] || 0;
      const prevMatchedCount = matchedWordsBySegment.get(index - 1)?.length ?? 0;
      const prevWellMatched = prevTokenCount > 0 && prevMatchedCount >= Math.ceil(prevTokenCount * 0.75);
      const gapAfterPrevMs = normalizedWords[prev.endIdx + 1].startMs - normalizedWords[prev.endIdx].endMs;
      if (prevWellMatched && gapAfterPrevMs >= 300) {
        // Keep prev before its pause/stutter boundary; only pull curr earlier if continuous (< 300ms gap)
        let cursor = curr.startIdx;
        while (cursor > prev.endIdx + 1) {
          const gapBeforeCurr = normalizedWords[cursor].startMs - normalizedWords[cursor - 1].endMs;
          if (gapBeforeCurr >= 300 || /[.!?…]$/u.test(normalizedWords[cursor - 1].text)) break;
          cursor -= 1;
        }
        curr.startIdx = cursor;
        continue;
      }
      let bestSplit = prev.endIdx;
      let bestScore = Number.NEGATIVE_INFINITY;
      for (let k = prev.endIdx; k < curr.startIdx; k += 1) {
        const gapMs = Math.max(0, normalizedWords[k + 1].startMs - normalizedWords[k].endMs);
        const punctBonus = /[.!?…]$/u.test(normalizedWords[k].text) ? 250 : 0;
        const score = gapMs + punctBonus;
        if (score > bestScore) {
          bestScore = score;
          bestSplit = k;
        }
      }
      prev.endIdx = bestSplit;
      curr.startIdx = bestSplit + 1;
    }

    // Case B: absorb leading unmatched words belonging to the first matched segment.
    const firstMatchedSeg = wordSpans.findIndex(Boolean);
    if (firstMatchedSeg === 0 && wordSpans[0] && wordSpans[0].startIdx > 0) {
      const firstGapMs = normalizedWords[wordSpans[0].startIdx].startMs - normalizedWords[wordSpans[0].startIdx - 1].endMs;
      if (firstGapMs < 600 || (matchedWordsBySegment.get(0)?.length ?? 0) < segmentTokenCounts[0]) {
        wordSpans[0].startIdx = 0;
      }
    } else if (firstMatchedSeg > 0 && wordSpans[firstMatchedSeg]) {
      const span = wordSpans[firstMatchedSeg]!;
      let cursor = span.startIdx;
      while (cursor > 1) {
        const prevWord = normalizedWords[cursor - 1];
        const currWord = normalizedWords[cursor];
        const gapMs = currWord.startMs - prevWord.endMs;
        if (gapMs >= 250 || /[.!?…]$/u.test(prevWord.text)) break;
        cursor -= 1;
      }
      if (cursor > 0 && cursor < span.startIdx) {
        span.startIdx = cursor;
      }
    }

    // Case C: absorb trailing unmatched words belonging to the last matched segment.
    let lastMatchedSeg = -1;
    for (let index = segCount - 1; index >= 0; index -= 1) {
      if (wordSpans[index]) {
        lastMatchedSeg = index;
        break;
      }
    }
    if (lastMatchedSeg === segCount - 1 && wordSpans[lastMatchedSeg]) {
      const span = wordSpans[lastMatchedSeg]!;
      if (span.endIdx < m - 1) {
        const trailingGapMs = normalizedWords[span.endIdx + 1].startMs - normalizedWords[span.endIdx].endMs;
        if (trailingGapMs <= 2_000 || (matchedWordsBySegment.get(lastMatchedSeg)?.length ?? 0) < segmentTokenCounts[lastMatchedSeg]) {
          span.endIdx = m - 1;
        }
      }
    }
  }

  const rawRanges = wordSpans.map((span) => {
    if (!span) return undefined;
    const firstWord = normalizedWords[span.startIdx];
    const lastWord = normalizedWords[span.endIdx];
    return {
      startMs: firstWord.startMs,
      endMs: Math.max(firstWord.startMs + 150, lastWord.endMs),
    };
  });

  const matchedCount = rawRanges.filter(Boolean).length;
  const firstSpeechMs = normalizedWords.length ? normalizedWords[0].startMs : 0;
  const lastSpeechMs = normalizedWords.length ? normalizedWords[normalizedWords.length - 1].endMs : safeDurationMs;
  const filledRanges = rawRanges.map((range, index) => {
    if (range) return range;
    let prevIndex = index - 1;
    while (prevIndex >= 0 && !rawRanges[prevIndex]) prevIndex -= 1;
    let nextIndex = index + 1;
    while (nextIndex < rawRanges.length && !rawRanges[nextIndex]) nextIndex += 1;

    const prevEndWordIdx = prevIndex >= 0 ? wordSpans[prevIndex]!.endIdx : -1;
    const nextStartWordIdx = nextIndex < rawRanges.length ? wordSpans[nextIndex]!.startIdx : m;
    const orphanStartIdx = prevEndWordIdx + 1;
    const orphanEndIdx = nextStartWordIdx - 1;

    const windowStart = orphanStartIdx <= orphanEndIdx && orphanStartIdx < m
      ? normalizedWords[orphanStartIdx].startMs
      : prevIndex >= 0
        ? rawRanges[prevIndex]!.endMs
        : firstSpeechMs;
    const windowEnd = orphanStartIdx <= orphanEndIdx && orphanEndIdx >= 0
      ? normalizedWords[orphanEndIdx].endMs
      : nextIndex < rawRanges.length
        ? rawRanges[nextIndex]!.startMs
        : lastSpeechMs;
    const spanCount = nextIndex - prevIndex - 1;
    const offsetInSpan = index - prevIndex - 1;
    const weights = Array.from({ length: spanCount }, (_, offset) => Math.max(1, segmentTokenCounts[prevIndex + 1 + offset] || 1));
    const totalWeight = weights.reduce((sum, w) => sum + w, 0);
    const prefixWeight = weights.slice(0, offsetInSpan).reduce((sum, w) => sum + w, 0);
    const available = Math.max(spanCount * 150, windowEnd - windowStart);
    const startMs = Math.round(windowStart + (available * prefixWeight) / totalWeight);
    const endMs = Math.round(windowStart + (available * (prefixWeight + weights[offsetInSpan])) / totalWeight);
    return {
      startMs: Math.max(0, Math.min(safeDurationMs - 150, startMs)),
      endMs: Math.max(startMs + 150, Math.min(safeDurationMs, endMs)),
    };
  });

  const updated = input.existingSegments.map((segment, index) => ({
    ...segment,
    startMs: filledRanges[index].startMs,
    endMs: filledRanges[index].endMs,
  }));

  return {
    segments: enforceMonotonicSegments(updated, safeDurationMs),
    matchedCount,
    srt,
  };
}

export function refineSegmentOnsetsFromWavBuffer(
  segments: DialogueSegment[],
  wavBytes: Buffer,
  durationMs: number,
): DialogueSegment[] {
  const safeDuration = Math.max(500, Math.round(durationMs));
  const refined = segments.map((segment) => {
    const endMs = segment.endMs ?? Math.min(safeDuration, segment.startMs + 2_000);
    const onsetMs = findFirstActiveSpeechMsInRange(wavBytes, segment.startMs, endMs);
    const nextStartMs = onsetMs !== undefined && onsetMs < endMs - 150 ? onsetMs : segment.startMs;
    const offsetMs = findLastActiveSpeechMsInRange(wavBytes, nextStartMs, endMs);
    const nextEndMs = offsetMs !== undefined && offsetMs > nextStartMs + 150 ? offsetMs : endMs;
    if (nextStartMs !== segment.startMs || nextEndMs !== endMs) {
      return { ...segment, startMs: nextStartMs, endMs: nextEndMs };
    }
    return segment;
  });
  return enforceMonotonicSegments(refined, safeDuration);
}

export async function syncDialogueSegmentsFromSceneVideo(input: {
  videoPath: string;
  durationMs: number;
  language: string;
  existingSegments: DialogueSegment[];
}) {
  const ffmpeg = resolveFfmpegExecutable();
  const workDir = await mkdtemp(path.join(tmpdir(), "storyai-scene-srt-"));
  const wavPath = path.join(workDir, "scene-audio.wav");
  const safeDurationMs = Math.max(500, Math.round(input.durationMs));
  try {
    try {
      await exec(
        ffmpeg,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          "-i",
          input.videoPath,
          "-map",
          "0:a:0",
          "-vn",
          "-ac",
          "1",
          "-ar",
          "16000",
          "-c:a",
          "pcm_s16le",
          wavPath,
        ],
        { timeout: 60_000, maxBuffer: 2_000_000 },
      );
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") throw new Error("FFMPEG_NOT_AVAILABLE");
      const stderr = String((cause as { stderr?: unknown })?.stderr || (cause instanceof Error ? cause.message : ""));
      if (/matches no streams|does not contain any stream|no audio/iu.test(stderr)) {
        throw new Error("VIDEO_NO_AUDIO");
      }
      throw new Error(stderr.trim() || "VIDEO_AUDIO_EXTRACT_FAILED");
    }

    const result = await transcribeWavWithWhisper(wavPath, "scene", input.language || "vi", workDir, safeDurationMs);
    if (!result.words.length) {
      throw new Error("WHISPER_NO_SPEECH");
    }
    const aligned = alignSegmentsToWhisperWords({
      existingSegments: input.existingSegments,
      words: result.words,
      durationMs: safeDurationMs,
    });
    const wavBytes = await readFile(wavPath).catch(() => undefined);
    const segments = wavBytes
      ? refineSegmentOnsetsFromWavBuffer(aligned.segments, wavBytes, safeDurationMs)
      : aligned.segments;
    return {
      ...aligned,
      segments,
      backend: result.backend || result.kind,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function sceneRecordDurationMs(scene: Record<string, unknown>) {
  const start = Number(scene.start_sec ?? scene.startSec);
  const end = Number(scene.end_sec ?? scene.endSec);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    return Math.min(15_000, Math.round((end - start) * 1000));
  }
  const declared = Number(scene.duration_sec ?? scene.durationSec);
  return Number.isFinite(declared) && declared > 0 ? Math.min(15_000, Math.round(declared * 1000)) : 15_000;
}

/**
 * Best-effort automatic sync of AI Drama dialogue timestamps against a scene's
 * ready AI video right before TTS synthesis. Never blocks TTS on silent videos
 * or missing Whisper, and skips scenes already synced or manually edited.
 */
export async function maybeAutoSyncSceneDialogueFromVideo(
  sceneRecord: Record<string, unknown>,
  project: Pick<StoryProject, "presetId" | "language" | "characters">,
  slug: string,
): Promise<boolean> {
  if (project.presetId !== "ai-drama" || !hasExplicitDialogueSegments(sceneRecord)) return false;
  const media = sceneRecord.media && typeof sceneRecord.media === "object" && !Array.isArray(sceneRecord.media)
    ? sceneRecord.media as Record<string, unknown>
    : undefined;
  if (!media || media.kind !== "video" || media.status !== "ready" || typeof media.localPath !== "string") {
    return false;
  }
  const localPath = media.localPath.trim();
  if (!localPath) return false;
  if (sceneRecord.dialogueSyncedVideoPath === "manual") return false;

  const resolvedPath = resolveStoredDataPath(localPath);
  const projectMediaRoot = path.resolve(DATA_DIR, "media", slug);
  if (!resolvedPath || (resolvedPath !== projectMediaRoot && !resolvedPath.startsWith(`${projectMediaRoot}${path.sep}`))) {
    return false;
  }
  const details = await stat(resolvedPath).catch(() => undefined);
  if (!details?.isFile()) return false;

  const syncKey = `${localPath}:${Math.round(details.mtimeMs)}`;
  if (sceneRecord.dialogueSyncedVideoPath === syncKey) return false;

  const existingSegments = readDialogueSegments(sceneRecord, project.characters || []);
  if (!existingSegments.length) return false;

  try {
    const synced = await syncDialogueSegmentsFromSceneVideo({
      videoPath: resolvedPath,
      durationMs: sceneRecordDurationMs(sceneRecord),
      language: project.language || "vi",
      existingSegments,
    });
    if (synced.matchedCount > 0 && synced.segments.length === existingSegments.length) {
      sceneRecord.dialogueSegments = synced.segments;
      sceneRecord.dialogueSyncedVideoPath = syncKey;
      return true;
    }
  } catch {
    // Best-effort auto-sync: fall back to existing timestamps if video has no speech or Whisper is unavailable.
  }
  return false;
}
