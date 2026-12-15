import { createHash } from "node:crypto";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { homedir } from "node:os";
import { buildProceduralOverlayFilter, buildRandomPanZoomFilter, DEFAULT_RENDER_SETTINGS, normalizeRenderSettings } from "./render-effects";
import { estimateDialogueDurationMs, hasExplicitDialogueSegments, isTemplateDialogueText, readDialogueSegments } from "./dialogue-segments";
import { resolveProjectDialogueVoice } from "./project-tts-voice";
import { episodeFilePrefix } from "./omnivoice";
import { normalizeAiDramaSceneDuration } from "./ai-drama-scene-timing";
import { getAiDramaSceneVideoIssue, isAiDramaSceneMediaJobSuperseded } from "./ai-drama-video-readiness";
import type { RenderSettings, StoryProject } from "./project-types";
import { readProjectScenes, sceneMediaLocalPath, type StoredScene } from "./scene-store";
import { DATA_DIR, resolveStoredDataPath } from "./data-directory";
import { measureWavSpeechBoundsFile, type WavSpeechBounds } from "./wav-duration";

const OUTPUT_DIR = path.join(DATA_DIR, "outputs");
const RENDER_DIR = path.join(DATA_DIR, "renders");
const sourceAudioProbeCache = new Map<string, Promise<boolean>>();

export type RenderManifestScene = {
  index: number;
  sceneId: string;
  chunkId: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  mediaKind: "image" | "video" | "color";
  mediaPath?: string;
  source: "scene_media" | "hold_previous" | "color";
  fallback?: boolean;
  provider?: string;
  voiceover: string;
  audioPath?: string;
  sourceHasAudio?: boolean;
  audioCues?: RenderManifestAudioCue[];
};

export type RenderManifestAudioCue = {
  id: string;
  text: string;
  speakerName?: string;
  startMs: number;
  endMs?: number;
  durationMs?: number;
  audioPath?: string;
};

export type RenderManifest = {
  schema: "storyai-render.v1";
  projectSlug: string;
  title: string;
  generatedAt: string;
  settings?: RenderSettings;
  language?: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  audio: { ready: boolean; available: boolean; note: string };
  /** Legacy field name: scenes rendered with fallback/hold/color media. */
  missingMedia: number;
  scenes: RenderManifestScene[];
};

export type RenderEpisodeTarget = {
  chunkId: string;
  episodeNumber: number;
  renderId: string;
  language?: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function textValue(scene: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = scene[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function numberValue(scene: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = Number(scene[key]);
    if (Number.isFinite(value)) return value;
  }
  return undefined;
}

export const FULL_HD_SHORT_SIDE = 1080;

export function renderDimensions(aspectRatio: string): { width: number; height: number } {
  const [rawWidth, rawHeight] = String(aspectRatio || "16:9").split(":").map(Number);
  const ratio = rawWidth > 0 && rawHeight > 0 ? rawWidth / rawHeight : 16 / 9;
  if (ratio < 1) {
    const width = FULL_HD_SHORT_SIDE;
    const height = Math.max(FULL_HD_SHORT_SIDE, Math.round((FULL_HD_SHORT_SIDE / ratio) / 2) * 2);
    return { width, height };
  }
  const height = FULL_HD_SHORT_SIDE;
  const width = Math.max(FULL_HD_SHORT_SIDE, Math.round((FULL_HD_SHORT_SIDE * ratio) / 2) * 2);
  return { width, height };
}

function safeProjectPath(project: StoryProject, localPath: string) {
  if (!localPath) return undefined;
  const resolved = resolveStoredDataPath(localPath);
  if (!resolved) return undefined;
  const projectRoot = path.resolve(DATA_DIR, "media", project.slug);
  if (resolved !== projectRoot && !resolved.startsWith(`${projectRoot}${path.sep}`)) return undefined;
  return resolved;
}

function safeDataPath(localPath: string) {
  return resolveStoredDataPath(localPath);
}

async function existingProjectMedia(project: StoryProject, localPath: string | undefined) {
  const resolved = safeProjectPath(project, localPath || "");
  if (!resolved) return undefined;
  try {
    const details = await stat(resolved);
    return details.isFile() && details.size > 0 ? resolved : undefined;
  } catch {
    return undefined;
  }
}

export class RenderMediaPreflightError extends Error {
  readonly code = "AI_DRAMA_VIDEO_MEDIA_INVALID";
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Chưa thể ghép video Phim AI: ${issues.join(" · ")}`);
    this.name = "RenderMediaPreflightError";
    this.issues = issues;
  }
}

export async function assertAiDramaVideosReady(
  project: StoryProject,
  scenes: StoredScene[],
  expectedSceneCount?: number,
  options?: { chunkId?: string },
) {
  if (project.presetId !== "ai-drama") return;
  const issues: string[] = [];
  if (!scenes.length) {
    issues.push("Chưa có cảnh đã lưu để ghép video.");
  }
  if (expectedSceneCount !== undefined && scenes.length !== expectedSceneCount) {
    issues.push(`Thiếu cảnh trong kịch bản: có ${scenes.length}/${expectedSceneCount} cảnh.`);
  }

  const targetChunkId = options?.chunkId;
  if (targetChunkId) {
    const chunk = project.chunks.find((item) => item.id === targetChunkId);
    if (!chunk?.outputPath) {
      issues.push("Tập này chưa có kịch bản cảnh để ghép video.");
    } else if (chunk.status === "processing") {
      issues.push("Kịch bản tập đang được xử lý.");
    }
  } else if (project.chunks.length > 0) {
    project.chunks.forEach((chunk, index) => {
      const label = `Tập ${String(index + 1).padStart(2, "0")} (${chunk.id})`;
      if (!chunk.outputPath) {
        issues.push(`${label}: chưa có kịch bản cảnh để ghép video.`);
        return;
      }
      if (chunk.status === "processing") {
        issues.push(`${label}: kịch bản tập đang được xử lý.`);
        return;
      }
      const expected = Math.max(0, chunk.sceneEnd - chunk.sceneStart + 1);
      const chunkScenes = scenes.filter((scene) => scene.chunkId === chunk.id);
      if (expected > 0 && chunkScenes.length !== expected) {
        issues.push(`${label}: thiếu cảnh trong kịch bản (${chunkScenes.length}/${expected} cảnh).`);
      }
    });
  }

  const checkedSceneIds = new Set<string>();
  for (const scene of scenes) {
    const id = String(scene.id || scene.scene_id || `S${String(scene.sceneIndex + 1).padStart(3, "0")}`);
    checkedSceneIds.add(id);
    const syncIssue = getAiDramaSceneVideoIssue(scene, project);
    if (syncIssue) {
      issues.push(syncIssue);
      continue;
    }
    const media = asRecord(scene.media);
    const mediaPath = typeof media.localPath === "string" ? media.localPath.trim() : "";
    if (!mediaPath || !await existingProjectMedia(project, mediaPath)) {
      issues.push(`${id}: không tìm thấy file video hợp lệ trong thư mục project.`);
    }
  }

  const sceneMediaJobs = project.sceneMediaJobs || [];
  for (const job of sceneMediaJobs) {
    if (targetChunkId && job.chunkId !== targetChunkId) continue;
    if (checkedSceneIds.has(job.sceneId)) continue;
    if (job.kind === "video" && (job.status === "queued" || job.status === "running") && !isAiDramaSceneMediaJobSuperseded(job, undefined, sceneMediaJobs)) {
      issues.push(`${job.sceneId}: video đang tạo chưa hoàn thành.`);
    }
  }

  for (const job of project.videoQueue?.jobs || []) {
    if (targetChunkId && job.chunkId !== targetChunkId) continue;
    if (checkedSceneIds.has(job.sceneId)) continue;
    if (job.status === "queued" || job.status === "running" || job.status === "paused") {
      issues.push(`${job.sceneId}: video trong hàng đợi chưa hoàn thành.`);
    }
  }

  if (issues.length) throw new RenderMediaPreflightError(issues);
}

async function existingDataFile(localPath: string | undefined) {
  const resolved = safeDataPath(localPath || "");
  if (!resolved) return undefined;
  try {
    const details = await stat(resolved);
    return details.isFile() ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function ffprobePath() {
  return process.env.STORYAI_FFPROBE_PATH || process.env.VIBE_FFPROBE_PATH || "ffprobe";
}

function hasAudioStream(filePath: string) {
  const cached = sourceAudioProbeCache.get(filePath);
  if (cached) return cached;
  const result = new Promise<boolean>((resolve) => {
    let stdout = "";
    let settled = false;
    const finish = (hasAudio: boolean) => {
      if (settled) return;
      settled = true;
      resolve(hasAudio);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(ffprobePath(), ["-v", "error", "-show_streams", "-of", "json", filePath], { stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      finish(false);
      return;
    }
    child.stdout?.on("data", (chunk) => {
      if (stdout.length < 1_000_000) stdout += String(chunk);
    });
    child.once("error", () => finish(false));
    child.once("close", (code) => {
      if (code !== 0) return finish(false);
      try {
        const payload = JSON.parse(stdout) as { streams?: Array<{ codec_type?: string }> };
        finish(Boolean(payload.streams?.some((stream) => stream.codec_type === "audio")));
      } catch {
        finish(false);
      }
    });
  });
  sourceAudioProbeCache.set(filePath, result);
  return result;
}

function localAudioPath(scene: StoredScene) {
  const audio = asRecord(scene.audio || scene.voice || scene.tts);
  const candidate = textValue(audio, "localPath", "path", "filePath", "file_path") || textValue(scene, "audio_path", "audioPath", "voice_path", "voicePath");
  return safeDataPath(candidate);
}

function localRelative(value: string) {
  return path.relative(process.cwd(), value).split(path.sep).join("/");
}

function subtitleTime(seconds: number) {
  const milliseconds = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const secs = Math.floor((milliseconds % 60_000) / 1000);
  const ms = milliseconds % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function srtText(value: string) {
  return value.replace(/\r?\n/g, " ").trim();
}

function writeSrt(scenes: RenderManifestScene[], speed = 1, reverse = false, trimStart = 0, trimEnd: number | null = null) {
  const timelineSpeed = Math.max(0.01, Number(speed) || 1);
  const fullDuration = Math.max(0, ...scenes.map((scene) => scene.endSec / timelineSpeed));
  const safeTrimStart = Math.min(fullDuration, Math.max(0, Number(trimStart) || 0));
  const safeTrimEnd = trimEnd !== null && Number.isFinite(Number(trimEnd))
    ? Math.min(fullDuration, Math.max(safeTrimStart, Number(trimEnd)))
    : fullDuration;
  const outputDuration = Math.max(0, safeTrimEnd - safeTrimStart);
  const sourceCues = scenes.flatMap((scene) => {
    if (scene.audioCues?.length) return scene.audioCues.map((cue) => {
      const startSec = scene.startSec + (cue.startMs / 1000);
      const durationMs = cue.durationMs || estimateDialogueDurationMs(cue.text);
      const endSec = scene.startSec + ((cue.endMs ?? cue.startMs + durationMs) / 1000);
      return { startSec, endSec: Math.min(scene.endSec, endSec), text: cue.text };
    });
    return scene.voiceover ? [{ startSec: scene.startSec, endSec: scene.endSec, text: scene.voiceover }] : [];
  });
  const cues = sourceCues
    .map((cue) => {
      const sceneStart = cue.startSec / timelineSpeed;
      const sceneEnd = cue.endSec / timelineSpeed;
      const timelineStart = reverse ? fullDuration - sceneEnd : sceneStart;
      const timelineEnd = reverse ? fullDuration - sceneStart : sceneEnd;
      const clippedStart = Math.max(safeTrimStart, timelineStart);
      const clippedEnd = Math.min(safeTrimEnd, timelineEnd);
      return {
        subtitleStart: clippedStart - safeTrimStart,
        subtitleEnd: clippedEnd - safeTrimStart,
        text: srtText(cue.text),
      };
    })
    .filter((cue) => cue.subtitleEnd > cue.subtitleStart);
  if (reverse) cues.reverse();
  return cues.map((cue, index) => `${index + 1}\n${subtitleTime(Math.max(0, cue.subtitleStart))} --> ${subtitleTime(Math.max(0, cue.subtitleEnd))}\n${cue.text}\n`).join("\n");
}

export function calculateRenderDuration(manifest: RenderManifest, settings: RenderSettings) {
  return outputTimelineDuration(manifest, settings);
}

export async function buildRenderManifest(project: StoryProject, scenes?: StoredScene[], options: { dialogueLanguage?: string } = {}): Promise<RenderManifest> {
  const sourceScenes = scenes || await readProjectScenes(project);
  const dialogueLanguage = options.dialogueLanguage?.trim();
  const { width, height } = renderDimensions(project.aspectRatio);
  const manifestScenes: RenderManifestScene[] = [];
  let cursor = 0;
  let previousMedia: { kind: "image" | "video"; path: string; provider?: string } | undefined;

  for (let index = 0; index < sourceScenes.length; index += 1) {
    const scene = sourceScenes[index];
    const record = asRecord(scene);
    const originalStart = numberValue(record, "start_sec", "startSec");
    const originalEnd = numberValue(record, "end_sec", "endSec");
    const requestedDuration = originalStart !== undefined && originalEnd !== undefined ? originalEnd - originalStart : Number(project.sceneDurationSec) || 15;
    const durationSec = project.presetId === "ai-drama"
      ? (requestedDuration > 15
        ? Math.min(60, Math.max(1, requestedDuration))
        : normalizeAiDramaSceneDuration(requestedDuration))
      : Math.max(1, Math.min(60, Number.isFinite(requestedDuration) && requestedDuration > 0 ? requestedDuration : 15));
    const media = asRecord(scene.media);
    const requestedKind = String(media.kind || record.media_type || record.mediaType || "image").toLowerCase() === "video" ? "video" : "image";
    const mediaIsUsable = (media.kind === "image" || media.kind === "video") && media.status === "ready";
    const currentPath = mediaIsUsable ? await existingProjectMedia(project, sceneMediaLocalPath(scene)) : undefined;
    const provider = media.provider ? String(media.provider) : undefined;
    const sceneAudio = asRecord(record.audio);
    let audioPath = !dialogueLanguage && (!sceneAudio.language || sceneAudio.language === project.language)
      ? await existingDataFile(localAudioPath(scene))
      : undefined;
    let audioCues: RenderManifestAudioCue[] | undefined;
    const rawVoiceover = textValue(record, "dialogue_or_voiceover", "voiceText", "voiceover");
    let voiceover = isTemplateDialogueText(rawVoiceover) ? "" : rawVoiceover;
    if (project.presetId === "ai-drama" && hasExplicitDialogueSegments(record)) {
      audioPath = undefined;
      const dialogueSegments = readDialogueSegments(record, project.characters || []);
      const lineProject = {
        ...project,
        voiceId: String(record.ttsVoiceId || record.tts_voice_id || project.voiceId || ""),
        voiceName: String(record.ttsVoiceName || record.tts_voice_name || project.voiceName || ""),
        voiceLanguage: String(record.ttsVoiceLanguage || record.tts_voice_language || project.voiceLanguage || project.language),
      };
      audioCues = [];
      for (const segment of dialogueSegments) {
        const voice = resolveProjectDialogueVoice(segment, lineProject);
        const lineText = dialogueLanguage ? String(segment.translations?.[dialogueLanguage] || "").trim() : segment.text;
        const audio = asRecord(dialogueLanguage ? segment.translatedAudio?.[dialogueLanguage] : segment.audio);
        const textHash = createHash("sha256").update(lineText).digest("hex");
        const expectedLanguage = dialogueLanguage || voice.language;
        const validLanguage = dialogueLanguage ? audio.language === dialogueLanguage : !audio.language || audio.language === expectedLanguage;
        const validAudio = Boolean(lineText) && audio.voiceId === voice.voiceId && audio.textHash === textHash && validLanguage
          ? await existingDataFile(String(audio.localPath || ""))
          : undefined;
        audioCues.push({
          id: segment.id,
          text: lineText,
          speakerName: segment.speakerName || project.characters?.find((character) => character.id === segment.speakerCharacterId)?.name,
          startMs: Math.max(0, segment.startMs),
          ...(segment.endMs !== undefined ? { endMs: segment.endMs } : {}),
          ...(Number(audio.durationMs) > 0 ? { durationMs: Number(audio.durationMs) } : {}),
          audioPath: validAudio ? localRelative(validAudio) : undefined,
        });
      }
      voiceover = dialogueSegments.map((segment) => dialogueLanguage ? String(segment.translations?.[dialogueLanguage] || "").trim() : segment.text).join("\n");
    }
    let source: RenderManifestScene["source"] = "color";
    let mediaKind: RenderManifestScene["mediaKind"] = "color";
    let mediaPath: string | undefined;
    let resolvedProvider = provider;
    if (currentPath) {
      source = "scene_media";
      mediaKind = requestedKind;
      mediaPath = localRelative(currentPath);
      previousMedia = { kind: requestedKind, path: currentPath, provider };
    } else if (previousMedia) {
      source = "hold_previous";
      mediaKind = previousMedia.kind;
      mediaPath = localRelative(previousMedia.path);
      resolvedProvider = previousMedia.provider;
    }
    const sourceHasAudio = mediaKind === "video" && mediaPath
      ? await hasAudioStream(resolveStoredDataPath(mediaPath) || path.resolve(process.cwd(), mediaPath))
      : false;
    manifestScenes.push({
      index,
      sceneId: scene.id,
      chunkId: scene.chunkId,
      startSec: cursor,
      endSec: cursor + durationSec,
      durationSec,
      mediaKind,
      mediaPath,
      source,
      ...(record.mediaFallback === true || record.media_fallback === true ? { fallback: true } : {}),
      provider: resolvedProvider,
      voiceover,
      audioPath: audioPath && localRelative(audioPath),
      ...(sourceHasAudio ? { sourceHasAudio: true } : {}),
      ...(audioCues ? { audioCues } : {}),
    });
    cursor += durationSec;
  }

  const narratedAudio = manifestScenes.flatMap((scene) => scene.audioCues?.length
    ? scene.audioCues.filter((cue) => Boolean(cue.text)).map((cue) => cue.audioPath)
    : scene.voiceover ? [scene.audioPath] : []);
  const audioReady = narratedAudio.length > 0 && narratedAudio.every(Boolean);
  const audioAvailable = audioReady
    || manifestScenes.some((scene) => scene.sourceHasAudio || scene.audioPath || scene.audioCues?.some((cue) => cue.audioPath));
  return {
    schema: "storyai-render.v1",
    projectSlug: project.slug,
    title: project.title,
    ...(dialogueLanguage ? { language: dialogueLanguage } : {}),
    generatedAt: new Date().toISOString(),
    durationSec: Number(cursor.toFixed(3)),
    width,
    height,
    fps: 30,
    audio: {
      ready: audioReady,
      available: audioAvailable,
      note: audioReady
        ? "Audio TTS sẽ được ghép theo timeline; cảnh không có TTS sẽ dùng tiếng gốc nếu video có audio."
        : narratedAudio.length
          ? audioAvailable
            ? "Một số câu chưa có TTS; các cảnh đó sẽ dùng tiếng gốc nếu video có audio."
            : "Một số cảnh có lời đọc chưa có file TTS hoặc tiếng gốc để render."
          : audioAvailable
            ? "Không có TTS; sẽ dùng tiếng gốc từ các video có audio."
            : "Kịch bản chưa có TTS và video nguồn không có audio.",
    },
    missingMedia: manifestScenes.filter((scene) => scene.source !== "scene_media" || scene.fallback === true).length,
    scenes: manifestScenes,
  };
}

async function runProcess(command: string, args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let errorText = "";
    child.stderr?.on("data", (chunk) => { errorText = `${errorText}${String(chunk)}`.slice(-12_000); });
    child.once("error", (error) => reject(error));
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(errorText.trim() || `ffmpeg exited with code ${code}`)));
  });
}

export type DialogueCueMixPlan = {
  delayMs: number;
  trimStartSec?: number;
  trimEndSec?: number;
  speechDurationMs: number;
  fitSpeed: number;
  maxDurationMs: number;
};

/** Compute silence-trimmed bounds and bidirectional bounded tempo for a dialogue cue. */
export function computeDialogueCueMixPlan(input: {
  startMs: number;
  endMs?: number;
  nextStartMs?: number;
  sceneDurationMs: number;
  storedDurationMs?: number;
  bounds?: WavSpeechBounds;
}): DialogueCueMixPlan {
  const delayMs = Math.max(0, Math.round(input.startMs));
  const speechDurationMs = input.bounds
    ? input.bounds.speechDurationMs
    : Math.max(0, Number(input.storedDurationMs) || 0);
  const trimStartSec = input.bounds?.hasTrim ? input.bounds.trimStartMs / 1000 : undefined;
  const trimEndSec = input.bounds?.hasTrim ? input.bounds.trimEndMs / 1000 : undefined;
  const srtWindowMs = input.endMs !== undefined && input.endMs > delayMs ? input.endMs - delayMs : 0;
  const slotEndMs = input.nextStartMs !== undefined
    ? Math.max(delayMs + 100, input.nextStartMs - 40)
    : Math.max(delayMs + 100, input.sceneDurationMs);
  const slotCapMs = Math.max(100, slotEndMs - delayMs);

  let fitSpeed = 1;
  if (srtWindowMs > 0 && speechDurationMs > 0) {
    const rawRatio = speechDurationMs / srtWindowMs;
    if (rawRatio > 1.02) {
      fitSpeed = Math.min(1.45, rawRatio);
      if (speechDurationMs / fitSpeed > slotCapMs) {
        fitSpeed = Math.min(1.65, speechDurationMs / slotCapMs);
      }
    } else if (rawRatio < 0.92) {
      fitSpeed = Math.max(0.85, rawRatio);
    }
  } else if (speechDurationMs > slotCapMs && speechDurationMs > 0) {
    fitSpeed = Math.min(1.5, speechDurationMs / slotCapMs);
  }

  return {
    delayMs,
    ...(trimStartSec !== undefined && trimEndSec !== undefined ? { trimStartSec, trimEndSec } : {}),
    speechDurationMs,
    fitSpeed,
    maxDurationMs: slotCapMs,
  };
}

async function createDialogueMix(ffmpeg: string, scene: RenderManifestScene, tempDir: string) {
  const cues = (scene.audioCues || [])
    .filter((cue) => cue.audioPath)
    .map((cue, index) => ({ cue, index }))
    .sort((a, b) => (a.cue.startMs - b.cue.startMs) || (a.index - b.index))
    .map((entry) => entry.cue);
  if (!cues.length) return undefined;

  const outputPath = path.join(tempDir, `dialogue-mix-${String(scene.index + 1).padStart(4, "0")}.wav`);
  const duration = scene.durationSec.toFixed(3);
  const sceneDurationMs = Math.max(100, Math.round(scene.durationSec * 1000));
  const resolvedPaths = cues.map((cue) => resolveStoredDataPath(String(cue.audioPath)) || path.resolve(process.cwd(), String(cue.audioPath)));
  const measuredBounds = await Promise.all(resolvedPaths.map((filePath) => measureWavSpeechBoundsFile(filePath)));

  const args = ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-t", duration, "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"];
  resolvedPaths.forEach((filePath) => args.push("-i", filePath));
  const filters = cues.map((cue, index) => {
    const nextStartMs = cues[index + 1]?.startMs;
    const plan = computeDialogueCueMixPlan({
      startMs: cue.startMs,
      endMs: cue.endMs,
      nextStartMs,
      sceneDurationMs,
      storedDurationMs: cue.durationMs,
      bounds: measuredBounds[index],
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
  const labels = `[0:a]${cues.map((_cue, index) => `[line${index}]`).join("")}`;
  filters.push(`${labels}amix=inputs=${cues.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95,atrim=duration=${duration}[outa]`);
  args.push("-filter_complex", filters.join(";"), "-map", "[outa]", "-t", duration, "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", outputPath);
  await runProcess(ffmpeg, args);
  return outputPath;
}

function ffmpegPath() {
  return process.env.STORYAI_FFMPEG_PATH || process.env.VIBE_FFMPEG_PATH || "ffmpeg";
}

function escapeConcatPath(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function escapeFilterPath(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/:/g, "\\:");
}

function renderFontPath() {
  const winFontsDir = path.join(process.env.WINDIR || "C:\\Windows", "Fonts");
  const candidates = process.platform === "win32"
    ? [
      path.join(winFontsDir, "arial.ttf"),
      path.join(winFontsDir, "segoeui.ttf"),
      path.join(winFontsDir, "tahoma.ttf"),
    ]
    : process.platform === "darwin"
      ? [
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
        "/Library/Fonts/Arial Unicode.ttf",
        "/System/Library/Fonts/HelveticaNeue.ttc",
        "/System/Library/Fonts/Helvetica.ttc",
      ]
      : [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
      ];
  return candidates.find((candidate) => existsSync(candidate));
}

export function atempoChain(speed: number) {
  let remaining = Math.max(0.5, speed);
  const filters: string[] = [];
  while (remaining > 2) {
    filters.push("atempo=2");
    remaining /= 2;
  }
  while (remaining < 0.5) {
    filters.push("atempo=0.5");
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) > 0.005) filters.push(`atempo=${remaining.toFixed(4)}`);
  return filters.join(",");
}

function colorFilterChain(value: RenderSettings["colorFilter"]) {
  switch (value) {
    case "B&W":
      return "hue=s=0";
    case "Warm":
      return "colorbalance=rm=0.15:bm=-0.15";
    case "Cool":
      return "colorbalance=rm=-0.15:bm=0.15";
    case "Vintage":
      return "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131";
    default:
      return "";
  }
}

function timelineAudioFilterChain(settings: RenderSettings) {
  const filters: string[] = ["asetpts=PTS-STARTPTS"];
  if (settings.reverse) filters.push("areverse");

  const tempo = atempoChain(settings.speed);
  if (tempo) filters.push(tempo);

  if (settings.trimStart > 0 || settings.trimEnd !== null) {
    const end = settings.trimEnd !== null ? `:end=${settings.trimEnd.toFixed(3)}` : "";
    filters.push(`atrim=start=${settings.trimStart.toFixed(3)}${end}`, "asetpts=PTS-STARTPTS");
  }
  return filters.join(",");
}

function outputTimelineDuration(manifest: RenderManifest, settings: RenderSettings) {
  const speedAdjusted = Math.max(0, manifest.durationSec / settings.speed);
  const start = Math.min(speedAdjusted, Math.max(0, settings.trimStart));
  const end = settings.trimEnd === null ? speedAdjusted : Math.min(speedAdjusted, Math.max(start, settings.trimEnd));
  return Math.max(0.1, end - start);
}

function hasPostProcessing(settings: RenderSettings, logoAvailable: boolean) {
  return settings.enableRandomPanZoom || settings.mirror || settings.speed !== 1
    || settings.reverse
    || settings.colorFilter !== "None"
    || settings.trimStart > 0 || settings.trimEnd !== null
    || Boolean(settings.titleText) || Boolean(settings.watermarkText)
    || settings.visualEffect !== "none"
    || ((settings.logo === "maivideo" || settings.logo === "custom") && logoAvailable);
}

async function brandLogoPath() {
  const candidate = path.join(process.cwd(), "public", "branding", "maivideo-logo-accurate-header.png");
  try {
    return (await stat(candidate)).isFile() ? candidate : undefined;
  } catch {
    return undefined;
  }
}

async function customLogoPath(settings: RenderSettings) {
  if (settings.logo !== "custom" || !settings.logoPath) return undefined;
  const uploadsRoot = path.resolve(DATA_DIR, "uploads");
  const candidate = path.resolve(process.cwd(), settings.logoPath);
  if (candidate !== uploadsRoot && !candidate.startsWith(`${uploadsRoot}${path.sep}`)) return undefined;
  try {
    return (await stat(candidate)).isFile() ? candidate : undefined;
  } catch {
    return undefined;
  }
}

async function resolveLogoPath(settings: RenderSettings) {
  if (settings.logo === "maivideo") return brandLogoPath();
  if (settings.logo === "custom") return customLogoPath(settings);
  return undefined;
}

async function applyFinalRenderEffects({
  basePath,
  outputPath,
  manifest,
  settings,
  tempDir,
  logoPath,
}: {
  basePath: string;
  outputPath: string;
  manifest: RenderManifest;
  settings: RenderSettings;
  tempDir: string;
  logoPath?: string;
}) {
  const filterLines: string[] = [];
  const fontPath = renderFontPath();
  const outputDuration = outputTimelineDuration(manifest, settings);
  let current = "[0:v]";
  let labelIndex = 0;
  const nextLabel = (prefix: string) => `[${prefix}_${labelIndex++}]`;

  if (settings.enableRandomPanZoom) {
    const label = nextLabel("v_pan_zoom");
    filterLines.push(`${current}${buildRandomPanZoomFilter(settings, manifest.width, manifest.height, manifest.fps)}${label}`);
    current = label;
  }
  if (settings.mirror) {
    const label = nextLabel("v_mirror");
    filterLines.push(`${current}hflip${label}`);
    current = label;
  }
  const colorFilter = colorFilterChain(settings.colorFilter);
  if (colorFilter) {
    const label = nextLabel("v_color");
    filterLines.push(`${current}${colorFilter}${label}`);
    current = label;
  }
  if (settings.reverse) {
    const label = nextLabel("v_reverse");
    filterLines.push(`${current}reverse${label}`);
    current = label;
  }
  if (settings.visualEffect !== "none") {
    const label = nextLabel("v_effect");
    filterLines.push(...buildProceduralOverlayFilter(settings.visualEffect, current, label, manifest.width, manifest.height, outputDuration, manifest.fps, `[storyai_effect_${labelIndex}]`));
    current = label;
  }

  if (logoPath) {
    const logoLabel = nextLabel("logo");
    const outputLabel = nextLabel("v_logo");
    const logoWidth = Math.max(48, Math.round((manifest.width * settings.logoScale) / 2) * 2);
    const position = settings.logoPosition === "top-left" ? "x=20:y=20"
      : settings.logoPosition === "top-right" ? "x=main_w-w-20:y=20"
        : settings.logoPosition === "center" ? "x=(main_w-w)/2:y=(main_h-h)/2"
          : settings.logoPosition === "bottom-left" ? "x=20:y=main_h-h-20"
            : "x=main_w-w-20:y=main_h-h-20";
    filterLines.push(`[1:v]scale=${logoWidth}:-2,format=rgba,colorchannelmixer=aa=${settings.logoOpacity.toFixed(3)}${logoLabel}`);
    filterLines.push(`${current}${logoLabel}overlay=${position}:eof_action=repeat:format=auto${outputLabel}`);
    current = outputLabel;
  }

  if (settings.titleText) {
    const titlePath = path.join(tempDir, "render-title.txt");
    await writeFile(titlePath, settings.titleText, "utf8");
    const label = nextLabel("v_title");
    const color = settings.titleColor === "black" ? "black" : settings.titleColor;
    const y = settings.titlePosition === "center" ? "(h-text_h)/2" : settings.titlePosition === "bottom" ? "h-text_h-50" : "50";
    const fontOption = fontPath ? `:fontfile='${escapeFilterPath(fontPath)}'` : "";
    const drawtext = `drawtext=textfile='${escapeFilterPath(titlePath)}'${fontOption}:fontsize=${settings.titleFontSize}:fontcolor=${color}@0.96:bordercolor=black:borderw=2:box=1:boxcolor=black@0.28:boxborderw=18:x=(w-text_w)/2:y='${y}'`;
    filterLines.push(`${current}${drawtext}${label}`);
    current = label;
  }

  if (settings.watermarkText) {
    const watermarkPath = path.join(tempDir, "render-watermark.txt");
    await writeFile(watermarkPath, settings.watermarkText, "utf8");
    const label = nextLabel("v_watermark");
    const speed = Math.max(20, Math.min(400, settings.watermarkSpeed));
    const xRate = Math.max(0.02, speed / 1600 * (0.85 + Math.random() * 0.3));
    const yRate = Math.max(0.018, speed / 2100 * (0.85 + Math.random() * 0.3));
    const xPosition = `(0.5+0.34*sin(2*PI*t*${xRate.toFixed(6)}+${phaseValue()} )+0.12*sin(2*PI*t*${(xRate * 1.73).toFixed(6)}+${phaseValue()}))`;
    const yPosition = `(0.5+0.30*cos(2*PI*t*${yRate.toFixed(6)}+${phaseValue()} )+0.12*sin(2*PI*t*${(yRate * 1.61).toFixed(6)}+${phaseValue()}))`;
    const fontOption = fontPath ? `:fontfile='${escapeFilterPath(fontPath)}'` : "";
    const drawtext = `drawtext=textfile='${escapeFilterPath(watermarkPath)}'${fontOption}:fontsize=${settings.watermarkFontSize}:fontcolor=${settings.watermarkColor}@${settings.watermarkOpacity.toFixed(3)}:x='clip((W-tw)*${xPosition},0,max(0,W-tw))':y='clip((H-th)*${yPosition},0,max(0,H-th))':shadowx=2:shadowy=2:shadowcolor=black@0.7`;
    filterLines.push(`${current}${drawtext}${label}`);
    current = label;
  }

  if (settings.speed !== 1) {
    const label = nextLabel("v_speed");
    filterLines.push(`${current}setpts=(PTS-STARTPTS)/${settings.speed.toFixed(4)}${label}`);
    current = label;
  }

  // FastEdit trims the already speed-adjusted timeline inside the filter
  // graph.  Keeping this here avoids the timestamp jumps caused by output
  // level -ss/-t after a setpts transform.
  if (settings.trimStart > 0 || settings.trimEnd !== null) {
    const end = settings.trimEnd !== null ? `:end=${settings.trimEnd.toFixed(3)}` : "";
    const label = nextLabel("v_trim");
    filterLines.push(`${current}trim=start=${settings.trimStart.toFixed(3)}${end},setpts=PTS-STARTPTS${label}`);
    current = label;
  }

  filterLines.push(`${current}format=yuv420p[v_final]`);
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", basePath];
  // Image2's -loop option is not available in every FFmpeg build used by
  // StoryAI.  The overlay's eof_action=repeat keeps one logo frame alive for
  // the full main-video timeline, so no looping input is needed.
  if (logoPath) args.push("-i", logoPath);
  args.push("-filter_complex", filterLines.join(";"), "-map", "[v_final]");
  if (manifest.audio.available) {
    args.push("-map", "0:a:0", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2");
    args.push("-af", timelineAudioFilterChain(settings));
  } else {
    args.push("-an");
  }
  args.push("-shortest", "-fps_mode", "passthrough", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-t", outputDuration.toFixed(3), outputPath);
  await runProcess(ffmpegPath(), args);
}

function phaseValue() {
  return (Math.random() * Math.PI * 2).toFixed(6);
}

function safeOutputSegment(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "episode";
}

function renderOutputDirectory(project: StoryProject, target?: RenderEpisodeTarget) {
  if (!target) return path.join(OUTPUT_DIR, project.slug);
  return path.join(OUTPUT_DIR, project.slug, "episodes", safeOutputSegment(target.chunkId), safeOutputSegment(target.renderId));
}

export async function renderProjectVideo(project: StoryProject, manifest: RenderManifest, inputSettings?: Partial<RenderSettings>, target?: RenderEpisodeTarget) {
  const ffmpeg = ffmpegPath();
  try {
    await runProcess(ffmpeg, ["-version"]);
  } catch {
    throw new Error("FFMPEG_NOT_AVAILABLE");
  }
  const { width, height } = renderDimensions(project.aspectRatio);
  const effectiveManifest = manifest.width === width && manifest.height === height
    ? manifest
    : { ...manifest, width, height };
  if (!effectiveManifest.scenes.length) throw new Error("RENDER_NO_SCENES");

  const renderId = target?.renderId || `render-${Date.now()}`;
  const tempDir = path.join(RENDER_DIR, project.slug, target ? `${safeOutputSegment(target.chunkId)}-${safeOutputSegment(renderId)}` : renderId);
  const segmentDir = path.join(tempDir, "segments");
  const outputDir = renderOutputDirectory(project, target);
  const episodePrefix = episodeFilePrefix(target?.language || project.language);
  const outputFilename = target ? `${episodePrefix}-${String(target.episodeNumber).padStart(2, "0")}.mp4` : `${renderId}.mp4`;
  const outputPath = path.join(outputDir, outputFilename);
  const basePath = path.join(tempDir, "base.mp4");
  const concatPath = path.join(tempDir, "concat.txt");
  const settings = normalizeRenderSettings(inputSettings || DEFAULT_RENDER_SETTINGS);
  const logoPath = await resolveLogoPath(settings);
  const needsPostProcessing = hasPostProcessing(settings, Boolean(logoPath));
  await mkdir(segmentDir, { recursive: true });
  await mkdir(outputDir, { recursive: true });
  try {
    const baseFilter = `scale=${effectiveManifest.width}:${effectiveManifest.height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${effectiveManifest.width}:${effectiveManifest.height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${effectiveManifest.fps},format=yuv420p`;
    const segmentPaths: string[] = [];
    for (const scene of effectiveManifest.scenes) {
      const segmentPath = path.join(segmentDir, `${String(scene.index + 1).padStart(4, "0")}.mp4`);
      segmentPaths.push(segmentPath);
      const sourcePath = scene.mediaPath ? (resolveStoredDataPath(scene.mediaPath) || path.resolve(process.cwd(), scene.mediaPath)) : undefined;
      const validSource = sourcePath && await (async () => {
        try { return (await stat(sourcePath)).isFile(); } catch { return false; }
      })();
      const videoSource = Boolean(validSource && scene.mediaKind === "video");
      const inputArgs: string[] = validSource
        // Loop still images, but never loop short videos from their first frame.
        // Video scenes hold their last frame for the remaining scene duration.
        ? videoSource ? ["-i", sourcePath] : ["-stream_loop", "-1", "-i", sourcePath]
        : ["-f", "lavfi", "-i", `color=c=0x12131e:s=${effectiveManifest.width}x${effectiveManifest.height}:r=${effectiveManifest.fps}`];
      const filter = videoSource
        ? `tpad=stop_mode=clone:stop_duration=${scene.durationSec.toFixed(3)},${baseFilter}`
        : baseFilter;
      const audioAvailable = effectiveManifest.audio.available;
      let audioMap: string[] = [];
      if (audioAvailable) {
        const dialogueMixPath = scene.audioCues?.length ? await createDialogueMix(ffmpeg, scene, tempDir) : undefined;
        const sceneAudioPath = scene.audioPath ? await existingDataFile(scene.audioPath) : undefined;
        const ttsAudioPath = dialogueMixPath || sceneAudioPath;
        if (ttsAudioPath) {
          inputArgs.push("-i", ttsAudioPath);
          audioMap = ["-map", "1:a:0"];
        } else if (videoSource && scene.sourceHasAudio) {
          // Keep the provider video’s native soundtrack whenever this scene has
          // no TTS mix. Do not mix both tracks, since they may contain duplicate dialogue.
          audioMap = ["-map", "0:a:0"];
        } else {
          inputArgs.push("-f", "lavfi", "-t", scene.durationSec.toFixed(3), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
          audioMap = ["-map", "1:a:0"];
        }
      }
      const audioArgs = audioAvailable
        ? ["-map", "0:v:0", ...audioMap, "-af", `apad,atrim=duration=${scene.durationSec.toFixed(3)},aresample=async=1:first_pts=0`, "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2"]
        : ["-map", "0:v:0", "-an"];
      await runProcess(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...inputArgs, "-t", scene.durationSec.toFixed(3), "-vf", filter, ...audioArgs, "-c:v", "libx264", "-preset", "veryfast", "-crf", needsPostProcessing ? "18" : "19", "-pix_fmt", "yuv420p", "-movflags", "+faststart", segmentPath]);
    }
    await writeFile(concatPath, segmentPaths.map(escapeConcatPath).map((file) => `file ${file}`).join("\n"));
    const concatOutput = needsPostProcessing ? basePath : outputPath;
    await runProcess(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", concatPath, "-c", "copy", "-movflags", "+faststart", concatOutput]);
    if (concatOutput === basePath) {
      await applyFinalRenderEffects({ basePath, outputPath, manifest: effectiveManifest, settings, tempDir, logoPath });
    }
    return localRelative(outputPath);
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export type BlenderRenderOutput = {
  outputPath: string;
  blenderProjectPath: string;
  blenderScriptPath: string;
};

async function resolveBlenderExecutable() {
  const candidates = [
    process.env.STORYAI_BLENDER_PATH?.trim(),
    path.join(homedir(), "Applications", "Blender.app", "Contents", "MacOS", "Blender"),
    "/Applications/Blender.app/Contents/MacOS/Blender",
    "blender",
  ].filter((value): value is string => Boolean(value));
  let lastError: unknown;
  for (const candidate of candidates) {
    if (candidate !== "blender" && !existsSync(candidate)) continue;
    try {
      await runProcess(candidate, ["--version"]);
      return candidate;
    } catch (cause) {
      lastError = cause;
    }
  }
  throw new Error("BLENDER_NOT_AVAILABLE", { cause: lastError });
}

/** Runs the coding-agent-authored Blender scene inside the project's output folder. */
export async function renderProjectBlenderVideo(project: StoryProject, scenes: StoredScene[], manifest: RenderManifest): Promise<BlenderRenderOutput> {
  if (!scenes.length || !manifest.scenes.length) throw new Error("RENDER_NO_SCENES");
  const outputDir = renderOutputDirectory(project);
  const blenderDir = path.join(outputDir, "blender");
  const blenderScript = path.join(blenderDir, "scene.py");
  if (!existsSync(blenderScript)) throw new Error("BLENDER_SCENE_SCRIPT_NOT_FOUND");

  const blender = await resolveBlenderExecutable();
  const renderId = `blender-${Date.now()}`;
  const inputPath = path.join(blenderDir, `${renderId}.json`);
  const outputPath = path.join(outputDir, `${renderId}.mp4`);
  const blenderProjectPath = path.join(outputDir, `${renderId}.blend`);
  await mkdir(blenderDir, { recursive: true });
  await writeFile(inputPath, JSON.stringify({
    schema: "storyai-blender.v1",
    project: {
      slug: project.slug,
      title: project.title,
      videoTitle: project.videoTitle || project.title,
      durationMinutes: project.durationMinutes,
      durationSeconds: project.durationSeconds,
      aspectRatio: project.aspectRatio,
      language: project.language,
      imageStyle: project.imageStyle,
      visualStyle: project.visualStyle,
      contentGenre: project.contentGenre,
      storySetting: project.storySetting,
      settingNotes: project.settingNotes,
      characters: project.characters,
      locations: project.locations,
    },
    scenes,
  }, null, 2));

  const { width, height } = renderDimensions(project.aspectRatio);
  const threads = Math.max(1, Math.min(32, Number(process.env.STORYAI_BLENDER_THREADS) || 8));
  await runProcess(blender, [
    "--background", "--factory-startup", "--threads", String(threads),
    "--python", blenderScript, "--",
    "--input", inputPath,
    "--output", outputPath,
    "--blend", blenderProjectPath,
    "--width", String(width),
    "--height", String(height),
    "--fps", String(manifest.fps),
  ]);
  const output = await stat(outputPath).catch(() => null);
  const blend = await stat(blenderProjectPath).catch(() => null);
  if (!output?.isFile() || output.size === 0) throw new Error("BLENDER_OUTPUT_MISSING");
  if (!blend?.isFile() || blend.size === 0) throw new Error("BLENDER_PROJECT_MISSING");
  return {
    outputPath: localRelative(outputPath),
    blenderProjectPath: localRelative(blenderProjectPath),
    blenderScriptPath: localRelative(blenderScript),
  };
}

export async function writeRenderArtifacts(project: StoryProject, manifest: RenderManifest, inputSettings?: Partial<RenderSettings>, target?: RenderEpisodeTarget) {
  const settings = normalizeRenderSettings(inputSettings || DEFAULT_RENDER_SETTINGS);
  const outputDir = renderOutputDirectory(project, target);
  await mkdir(outputDir, { recursive: true });
  const episodePrefix = episodeFilePrefix(target?.language || project.language);
  const manifestFilename = target ? `${episodePrefix}-${String(target.episodeNumber).padStart(2, "0")}.json` : "render-manifest.json";
  const subtitleFilename = target ? `${episodePrefix}-${String(target.episodeNumber).padStart(2, "0")}.srt` : "render.srt";
  const manifestPath = path.join(outputDir, manifestFilename);
  const subtitlePath = path.join(outputDir, subtitleFilename);
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  await writeFile(subtitlePath, writeSrt(manifest.scenes, settings.speed, settings.reverse, settings.trimStart, settings.trimEnd));
  return { manifestPath: localRelative(manifestPath), subtitlePath: localRelative(subtitlePath) };
}
