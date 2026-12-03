import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { synthesizeOmniVoice, synthesizeOmniVoiceFromSrt } from "./omnivoice-tts-server";
import type { DialogueSegment } from "./project-types";
import { atempoChain, computeDialogueCueMixPlan } from "./render-service";
import { salesVideoOriginalAudioPath, salesVideoPath, salesVideoSegmentPath } from "./sales-video-storage";
import { syncDialogueSegmentsFromSceneVideo } from "./scene-video-srt-sync";
import { measureWavSpeechBoundsFile } from "./wav-duration";

const exec = promisify(execFile);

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

const ffmpeg = resolveFfmpegExecutable;

export type SubtitleCue = { start: number; end: number; text: string };

const LANGUAGE_LABEL_MAP: Array<[RegExp, string]> = [
  [/tiếng\s*việt|vietnamese|\bvi\b/iu, "vi"],
  [/english|tiếng\s*anh|\ben\b/iu, "en"],
  [/japanese|tiếng\s*nhật|\bja\b/iu, "ja"],
  [/korean|tiếng\s*hàn|\bko\b/iu, "ko"],
  [/chinese|mandarin|tiếng\s*trung|\bzh\b/iu, "zh"],
  [/french|tiếng\s*pháp|\bfr\b/iu, "fr"],
  [/german|tiếng\s*đức|\bde\b/iu, "de"],
  [/spanish|tiếng\s*tây\s*ban\s*nha|\bes\b/iu, "es"],
  [/russian|tiếng\s*nga|\bru\b/iu, "ru"],
];

export function normalizeSalesVideoLanguageCode(language: string): string {
  const raw = String(language || "").trim();
  if (!raw) return "vi";
  for (const [pattern, code] of LANGUAGE_LABEL_MAP) {
    if (pattern.test(raw)) return code;
  }
  const iso = raw.replace(/_/g, "-").split("-")[0]?.toLowerCase() || "";
  return /^[a-z]{2,3}$/.test(iso) ? iso : "vi";
}

function timeToSeconds(value: string) {
  const match = value.trim().match(/^(\d{2,}):(\d{2}):(\d{2})[,.](\d{3})$/u);
  if (!match || Number(match[2]) > 59 || Number(match[3]) > 59) return Number.NaN;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
}

function formatSrtSeconds(seconds: number) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  const millis = ms % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

export function formatSalesVideoSrt(cues: readonly SubtitleCue[]): string {
  return cues
    .map((cue, index) => `${index + 1}\n${formatSrtSeconds(cue.start)} --> ${formatSrtSeconds(cue.end)}\n${cue.text}`)
    .join("\n\n");
}

const SPEAKER_PREFIX_RE = /^((?:Người hỏi(?:\s*\(ngoài khung hình\))?|Người trả lời|Người giới thiệu)\s*:\s*)(.*)$/iu;

function splitSpeakerPrefix(text: string) {
  const match = text.trim().match(SPEAKER_PREFIX_RE);
  return {
    prefix: match?.[1] || "",
    body: (match?.[2] ?? text).trim(),
  };
}

function spokenLineText(text: string) {
  return splitSpeakerPrefix(text).body;
}

function countWords(text: string) {
  return text.trim().split(/\s+/u).filter(Boolean).length;
}

export function splitSalesCueTextIntoClauses(text: string): string[] {
  const { prefix, body } = splitSpeakerPrefix(text);
  if (!body) return text.trim() ? [text.trim()] : [];
  const rawParts = body
    .split(/(?<=[,;:.!?…])\s+/u)
    .map((part) => part.trim())
    .filter(Boolean);
  if (rawParts.length <= 1) return [`${prefix}${body}`.trim()];

  const merged: string[] = [];
  for (let index = 0; index < rawParts.length; index += 1) {
    const part = rawParts[index];
    if (countWords(part) < 3) {
      if (merged.length > 0) {
        merged[merged.length - 1] = `${merged[merged.length - 1]} ${part}`.trim();
      } else if (index + 1 < rawParts.length) {
        rawParts[index + 1] = `${part} ${rawParts[index + 1]}`.trim();
      } else {
        merged.push(part);
      }
    } else {
      merged.push(part);
    }
  }
  if (prefix && merged.length > 0) {
    merged[0] = `${prefix}${merged[0]}`.trim();
  }
  return merged;
}

export function parseSalesVideoSrt(srt: string, duration: number): SubtitleCue[] {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Thời lượng video không hợp lệ.");
  const cues = srt.replace(/^\uFEFF/u, "").split(/\r?\n\s*\r?\n/u).flatMap((block) => {
    const lines = block.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
    const timeIndex = lines.findIndex((line) => line.includes("-->"));
    if (timeIndex < 0) throw new Error("SRT có khối thiếu mốc thời gian.");
    const [startText, endText] = lines[timeIndex].split("-->").map((value) => value.trim().split(/\s+/u)[0]);
    const start = timeToSeconds(startText || "");
    const end = timeToSeconds(endText || "");
    const text = lines.slice(timeIndex + 1).join(" ").replace(/<[^>]*>/gu, "").replace(/&nbsp;/giu, " ").trim();
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || start >= duration || end > duration + 0.05) throw new Error("SRT có cue lỗi hoặc vượt thời lượng video.");
    return [{ start, end: Math.min(end, duration), text }];
  });
  if (!cues.length || cues.length > 120) throw new Error("SRT không có cue hợp lệ hoặc vượt quá 120 câu thoại.");
  for (let index = 1; index < cues.length; index++) {
    if (cues[index].start < cues[index - 1].end) throw new Error("Các cue SRT bị chồng thời gian hoặc sai thứ tự.");
  }
  return cues;
}

export async function syncSalesVideoSrtWithAudio(input: {
  audioSourcePath: string;
  srt: string;
  durationSec: number;
  language: string;
}): Promise<{ srt: string; cues: SubtitleCue[]; synced: boolean; backend?: string; matchedCount: number }> {
  const parsedCues = parseSalesVideoSrt(input.srt, input.durationSec);
  const durationMs = Math.max(500, Math.round(input.durationSec * 1000));
  const languageCode = normalizeSalesVideoLanguageCode(input.language);
  const clauseEntries: Array<{ parentIndex: number; rawText: string; segment: DialogueSegment }> = [];
  parsedCues.forEach((cue, parentIndex) => {
    const parts = splitSalesCueTextIntoClauses(cue.text);
    const totalChars = Math.max(1, parts.reduce((sum, part) => sum + spokenLineText(part).length, 0));
    const cueStartMs = Math.round(cue.start * 1000);
    const cueEndMs = Math.max(cueStartMs + parts.length * 150, Math.round(cue.end * 1000));
    const cueSpanMs = cueEndMs - cueStartMs;
    let cursorMs = cueStartMs;
    parts.forEach((part, partIndex) => {
      const charShare = Math.max(1, spokenLineText(part).length);
      const proportionalEnd = Math.round(cursorMs + (cueSpanMs * charShare) / totalChars);
      const endMs = partIndex === parts.length - 1
        ? cueEndMs
        : Math.min(cueEndMs - (parts.length - 1 - partIndex) * 150, Math.max(cursorMs + 150, proportionalEnd));
      clauseEntries.push({
        parentIndex,
        rawText: part,
        segment: {
          id: `cue-${parentIndex + 1}-${partIndex + 1}`,
          text: spokenLineText(part),
          startMs: cursorMs,
          endMs: Math.max(cursorMs + 150, endMs),
        },
      });
      cursorMs = Math.max(cursorMs + 150, endMs);
    });
  });

  try {
    const synced = await syncDialogueSegmentsFromSceneVideo({
      videoPath: input.audioSourcePath,
      durationMs,
      language: languageCode,
      existingSegments: clauseEntries.map((entry) => entry.segment),
    });
    if (!synced.matchedCount || synced.segments.length !== clauseEntries.length) {
      return { srt: input.srt, cues: parsedCues, synced: false, backend: synced.backend, matchedCount: synced.matchedCount };
    }

    const mergedItems: Array<{ parentIndex: number; startMs: number; endMs: number; text: string }> = [];
    for (let index = 0; index < synced.segments.length; index += 1) {
      const segment = synced.segments[index];
      const entry = clauseEntries[index];
      const startMs = Math.max(0, Math.round(segment.startMs));
      const endMs = Math.min(durationMs, Math.max(startMs + 150, Math.round(segment.endMs ?? startMs + 1500)));
      const prev = mergedItems[mergedItems.length - 1];
      if (prev && prev.parentIndex === entry.parentIndex) {
        const gapMs = startMs - prev.endMs;
        const combinedWords = countWords(spokenLineText(prev.text)) + countWords(spokenLineText(entry.rawText));
        const combinedSpanMs = endMs - prev.startMs;
        if (gapMs < 160 && combinedWords < 18 && combinedSpanMs < 4_500) {
          prev.endMs = Math.max(prev.endMs, endMs);
          prev.text = `${prev.text} ${spokenLineText(entry.rawText)}`.trim();
          continue;
        }
      }
      mergedItems.push({ parentIndex: entry.parentIndex, startMs, endMs, text: entry.rawText });
    }

    const syncedCues: SubtitleCue[] = [];
    const safeDurationSec = Number(input.durationSec.toFixed(3));
    for (let index = 0; index < mergedItems.length; index += 1) {
      const item = mergedItems[index];
      const minStart = index === 0 ? 0 : syncedCues[index - 1].end;
      const maxStart = Math.max(minStart, Number((safeDurationSec - (mergedItems.length - index) * 0.15).toFixed(3)));
      const start = Math.max(minStart, Math.min(maxStart, Number((item.startMs / 1000).toFixed(3))));
      const maxEnd = Number((safeDurationSec - (mergedItems.length - 1 - index) * 0.15).toFixed(3));
      const end = Math.max(
        Number((start + 0.15).toFixed(3)),
        Math.min(maxEnd, Number((item.endMs / 1000).toFixed(3))),
      );
      syncedCues.push({
        start: Number(start.toFixed(3)),
        end: Number(end.toFixed(3)),
        text: item.text,
      });
    }
    return {
      srt: formatSalesVideoSrt(syncedCues),
      cues: syncedCues,
      synced: true,
      backend: synced.backend,
      matchedCount: synced.matchedCount,
    };
  } catch {
    return { srt: input.srt, cues: parsedCues, synced: false, matchedCount: 0 };
  }
}

type DiscoveredSegmentClip = { path: string; duration?: number; mtimeMs: number };

async function discoverSegmentClips(
  userId: string,
  projectId: string,
  segments?: Array<{ start?: number; duration?: number }>,
): Promise<DiscoveredSegmentClip[]> {
  const clips: DiscoveredSegmentClip[] = [];
  if (segments?.length) {
    for (let index = 0; index < segments.length; index += 1) {
      const clipPath = salesVideoSegmentPath(userId, projectId, index);
      const info = await stat(clipPath).catch(() => null);
      if (info?.isFile()) {
        const dur = Number(segments[index]?.duration);
        clips.push({ path: clipPath, duration: Number.isFinite(dur) && dur > 0 ? dur : undefined, mtimeMs: info.mtimeMs });
      }
    }
    return clips;
  }
  for (let index = 0; index < 16; index += 1) {
    const clipPath = salesVideoSegmentPath(userId, projectId, index);
    const info = await stat(clipPath).catch(() => null);
    if (!info?.isFile()) break;
    clips.push({ path: clipPath, mtimeMs: info.mtimeMs });
  }
  return clips;
}

async function ensureOriginalAudioBackup(
  sourceVideoPath: string,
  backupAudioPath: string,
  segmentClips: DiscoveredSegmentClip[],
  signal?: AbortSignal,
) {
  const existing = await stat(backupAudioPath).catch(() => null);
  const newestClipMtimeMs = segmentClips.reduce((max, clip) => Math.max(max, clip.mtimeMs || 0), 0);
  if (existing?.isFile() && newestClipMtimeMs <= existing.mtimeMs + 1_000) {
    return backupAudioPath;
  }
  await mkdir(path.dirname(backupAudioPath), { recursive: true, mode: 0o700 });
  const temp = `${backupAudioPath}.${Date.now()}.tmp.wav`;

  if (segmentClips.length > 0) {
    try {
      if (segmentClips.length === 1) {
        const clip = segmentClips[0];
        const args = ["-nostdin", "-y", "-hide_banner", "-loglevel", "error", "-i", clip.path,
          ...(clip.duration ? ["-t", String(clip.duration)] : []),
          "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", temp];
        await exec(ffmpeg(), args, { signal, timeout: 120_000 });
      } else {
        const args = ["-nostdin", "-y", "-hide_banner", "-loglevel", "error"];
        segmentClips.forEach((clip) => args.push("-i", clip.path));
        const trimStages = segmentClips.map((clip, index) => {
          const trim = clip.duration ? `atrim=0:${clip.duration},` : "";
          return `[${index}:a:0]${trim}asetpts=PTS-STARTPTS[a${index}]`;
        });
        const concatInputs = segmentClips.map((_clip, index) => `[a${index}]`).join("");
        const filter = `${trimStages.join(";")};${concatInputs}concat=n=${segmentClips.length}:v=0:a=1[outa]`;
        args.push("-filter_complex", filter, "-map", "[outa]", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", temp);
        await exec(ffmpeg(), args, { signal, timeout: 120_000 });
      }
      await rename(temp, backupAudioPath);
      return backupAudioPath;
    } catch (cause) {
      await rm(temp, { force: true }).catch(() => undefined);
      if (signal?.aborted) throw cause;
    }
  }

  try {
    await exec(
      ffmpeg(),
      ["-nostdin", "-y", "-hide_banner", "-loglevel", "error", "-i", sourceVideoPath, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", temp],
      { signal, timeout: 120_000 },
    );
    await rename(temp, backupAudioPath);
    return backupAudioPath;
  } catch (cause) {
    await rm(temp, { force: true }).catch(() => undefined);
    if (signal?.aborted) throw cause;
    return undefined;
  }
}

async function synthesizeAndMixSalesCues(input: {
  cues: readonly SubtitleCue[];
  durationSec: number;
  voiceId: string;
  languageCode: string;
  workDir: string;
  userId: string;
  signal?: AbortSignal;
}) {
  const cueWavPaths: string[] = [];
  for (let index = 0; index < input.cues.length; index += 1) {
    if (input.signal?.aborted) throw new Error("Đã hủy tạo lại voice.");
    const cue = input.cues[index];
    const cueWavPath = path.join(input.workDir, `cue-${String(index + 1).padStart(3, "0")}.wav`);
    await synthesizeOmniVoice(
      spokenLineText(cue.text),
      input.voiceId,
      input.languageCode,
      cueWavPath,
      input.userId,
      input.signal,
    );
    cueWavPaths.push(cueWavPath);
  }

  const boundsList = await Promise.all(cueWavPaths.map((filePath) => measureWavSpeechBoundsFile(filePath)));
  const totalMs = Math.max(500, Math.round(input.durationSec * 1000));
  const durationStr = input.durationSec.toFixed(3);
  const outputPath = path.join(input.workDir, "voice-track.wav");
  const args = ["-nostdin", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-t", durationStr, "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"];
  cueWavPaths.forEach((filePath) => args.push("-i", filePath));

  const filters = input.cues.map((cue, index) => {
    const nextStartMs = input.cues[index + 1] ? Math.round(input.cues[index + 1].start * 1000) : undefined;
    const plan = computeDialogueCueMixPlan({
      startMs: Math.round(cue.start * 1000),
      endMs: Math.round(cue.end * 1000),
      nextStartMs,
      sceneDurationMs: totalMs,
      storedDurationMs: boundsList[index]?.totalDurationMs,
      bounds: boundsList[index],
    });
    const stages: string[] = [];
    if (plan.trimStartSec !== undefined && plan.trimEndSec !== undefined) {
      stages.push(`atrim=start=${plan.trimStartSec.toFixed(3)}:end=${plan.trimEndSec.toFixed(3)},asetpts=PTS-STARTPTS`);
    }
    stages.push("aresample=48000", "aformat=sample_rates=48000:channel_layouts=stereo");
    const tempo = atempoChain(plan.fitSpeed);
    if (tempo) stages.push(tempo);
    const expectedOutMs = plan.speechDurationMs > 0 ? plan.speechDurationMs / plan.fitSpeed : 0;
    if (expectedOutMs > plan.maxDurationMs + 20) {
      stages.push(`atrim=duration=${(plan.maxDurationMs / 1000).toFixed(3)},asetpts=PTS-STARTPTS`);
    }
    stages.push(`adelay=delays=${plan.delayMs}|${plan.delayMs}`);
    return `[${index + 1}:a]${stages.join(",")}[line${index}]`;
  });
  const labels = `[0:a]${input.cues.map((_cue, index) => `[line${index}]`).join("")}`;
  filters.push(`${labels}amix=inputs=${input.cues.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95,atrim=duration=${durationStr}[outa]`);
  args.push("-filter_complex", filters.join(";"), "-map", "[outa]", "-t", durationStr, "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", outputPath);
  await exec(ffmpeg(), args, { signal: input.signal, timeout: 600_000 });
  return outputPath;
}

export async function regenerateSalesVideoVoice(input: {
  userId: string;
  projectId: string;
  srt: string;
  duration: number;
  language: string;
  voiceId: string;
  segments?: Array<{ start?: number; duration?: number }>;
  signal?: AbortSignal;
}): Promise<{ srt: string; synced: boolean; backend?: string }> {
  const source = salesVideoPath(input.userId, input.projectId);
  const sourceStat = await stat(source).catch(() => null);
  if (!sourceStat?.isFile()) throw new Error("Không tìm thấy MP4 hiện tại để thay voice.");
  parseSalesVideoSrt(input.srt, input.duration);

  const segmentClips = await discoverSegmentClips(input.userId, input.projectId, input.segments);
  const originalBackup = await ensureOriginalAudioBackup(
    source,
    salesVideoOriginalAudioPath(input.userId, input.projectId),
    segmentClips,
    input.signal,
  );
  const syncResult = await syncSalesVideoSrtWithAudio({
    audioSourcePath: originalBackup || source,
    srt: input.srt,
    durationSec: input.duration,
    language: input.language,
  });

  const languageCode = normalizeSalesVideoLanguageCode(input.language);
  const work = path.join(path.dirname(source), "voice", `regenerate-${Date.now()}`);
  await mkdir(work, { recursive: true, mode: 0o700 });
  try {
    if (input.signal?.aborted) throw new Error("Đã hủy tạo lại voice.");
    let targetAudio: string;
    try {
      targetAudio = await synthesizeAndMixSalesCues({
        cues: syncResult.cues,
        durationSec: input.duration,
        voiceId: input.voiceId,
        languageCode,
        workDir: work,
        userId: input.userId,
        signal: input.signal,
      });
    } catch (error) {
      if (input.signal?.aborted) throw error;
      const msg = error instanceof Error ? error.message : "";
      if (/API key|401|403/i.test(msg)) throw error;
      targetAudio = await synthesizeOmniVoiceFromSrt(
        syncResult.srt,
        input.voiceId,
        languageCode,
        path.join(work, "voice-track"),
        input.userId,
        input.signal,
      );
    }

    const temporaryVideo = `${source}.voice-${Date.now()}.tmp.mp4`;
    try {
      await exec(ffmpeg(), ["-nostdin", "-y", "-hide_banner", "-loglevel", "error", "-i", source, "-i", targetAudio,
        "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-ar", "48000", "-ac", "2", "-af", "apad", "-t", String(input.duration), "-movflags", "+faststart", temporaryVideo],
      { signal: input.signal, timeout: 600_000 });
      await rename(temporaryVideo, source);
    } catch (error) {
      await rm(temporaryVideo, { force: true }).catch(() => undefined);
      throw error;
    }
    return {
      srt: syncResult.srt,
      synced: syncResult.synced,
      backend: syncResult.backend,
    };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
}
