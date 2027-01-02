import { createHash } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../../../lib/auth-server";
import { evaluateAiDramaEpisodeReadiness } from "../../../../../lib/ai-drama-video-readiness";
import { dataPath, relativeDataPath, resolveStoredDataPath } from "../../../../../lib/data-directory";
import { isLocalRevealRequest, revealLocalPathResponse } from "../../../../../lib/local-file-reveal";
import { resolveMaiVideoAuthToken } from "../../../../../lib/maivideo-api-keys";
import { resolveMediaGenerationSettings } from "../../../../../lib/media-generation-settings";
import { generateMaiVideoVideoForScene } from "../../../../../lib/media-provider";
import { synthesizeOmniVoice } from "../../../../../lib/omnivoice-tts-server";
import { resolveProjectSceneVoice } from "../../../../../lib/project-tts-voice";
import type {
  MediaGenerationSettings,
  PublishingMediaPendingJob,
  ShortHighlightAudioAsset,
  ShortHighlightAudioMode,
  ShortHighlightFramingMode,
  ShortHighlightVideoAsset,
  StoryProject,
  VideoPublishingSet,
} from "../../../../../lib/project-types";
import {
  assignVideoProviderJobId,
  causeMessage,
  getActivePublishingRunner,
  hasProviderJobId,
  isResumablePendingCause,
  isTransientNetworkCause,
  MAX_PUBLISHING_RESUME_ATTEMPTS,
  newPublishingJobId,
  outroRunnerKey,
  pendingProviderIdFromCause,
  PublishingJobStillPendingError,
  PublishingJobSupersededError,
  settlePublishingRunner,
  startPublishingRunner,
} from "../../../../../lib/publishing-media-jobs";
import { renderFileResponse } from "../../../../../lib/render-file-response";
import { readProjectScenes, sceneMediaLocalPath } from "../../../../../lib/scene-store";
import { makeActivity, now, readData, readProjectForMedia, updateData } from "../../../../../lib/server-store";
import { probeVideoStreamInfo, renderShortHighlightVideo } from "../../../../../lib/short-highlight-render";
import { wavDurationMs } from "../../../../../lib/wav-duration";

export const runtime = "nodejs";

function safeSegment(value: string, fallback: string) {
  return value.trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || fallback;
}

function safeShortRoot(projectSlug: string) {
  return dataPath("media", safeSegment(projectSlug, "project"), "shorts");
}

function resolvePublishingSet(project: StoryProject, scope: string): VideoPublishingSet | undefined {
  return scope === "series"
    ? project.publishingPackage?.series
    : project.publishingPackage?.episodes?.[scope];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asMediaSettingsRecord(value: unknown): Partial<MediaGenerationSettings> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Partial<MediaGenerationSettings>
    : {};
}

function shortMediaApiUrl(slug: string, scope: string, index: number, kind: "final" | "outro" | "tts") {
  const params = new URLSearchParams({
    scope,
    index: String(index),
    kind,
  });
  return `/api/projects/${encodeURIComponent(slug)}/publishing-package/short?${params.toString()}`;
}

async function isReadableFile(filePath: string | undefined) {
  if (!filePath) return false;
  try {
    const info = await stat(filePath);
    return info.isFile() && info.size >= 44;
  } catch {
    return false;
  }
}

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const url = new URL(request.url);
  const scope = (url.searchParams.get("scope") || "").trim();
  const index = Number(url.searchParams.get("index"));
  const kindRaw = (url.searchParams.get("kind") || "final").trim();
  const kind = kindRaw === "outro" || kindRaw === "tts" ? kindRaw : "final";
  const download = url.searchParams.get("download") === "1";

  if (!scope) {
    return NextResponse.json({ message: "Hãy chọn phạm vi đóng gói hợp lệ (toàn dự án hoặc tập cụ thể)." }, { status: 400 });
  }
  if (!Number.isInteger(index) || index < 0) {
    return NextResponse.json({ message: "Chỉ số Short Highlight không hợp lệ." }, { status: 400 });
  }

  const project = await readProjectForMedia(slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });
  const set = resolvePublishingSet(project, scope);
  const short = set?.shorts?.[index];
  if (!short) {
    return NextResponse.json({ message: "Không tìm thấy phương án Short Highlight đã chọn." }, { status: 404 });
  }

  const outputRoot = safeShortRoot(slug);
  if (kind === "final" || kind === "outro") {
    const localPath = kind === "outro" ? short.outroVideo?.localPath : short.renderedVideo?.localPath;
    return renderFileResponse(request, {
      localPath,
      outputRoot,
      kind: "video",
      filenameBase: `${slug}-${scope}-short-${index + 1}-${kind}`,
      missingMessage: kind === "outro" ? "Short này chưa có Video Outro 5s." : "Short này chưa được ghép MP4.",
    });
  }

  const localPath = short.ttsAudio?.localPath;
  if (!localPath) return NextResponse.json({ message: "Short này chưa có Voice TTS." }, { status: 404 });
  const resolvedRoot = path.resolve(outputRoot);
  const resolvedPath = resolveStoredDataPath(localPath) || path.resolve(process.cwd(), localPath);
  if (resolvedPath !== resolvedRoot && !resolvedPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    return NextResponse.json({ message: "File audio không thuộc thư mục Short của project này." }, { status: 403 });
  }
  const revealTarget = isLocalRevealRequest(request);
  if (revealTarget) {
    return revealLocalPathResponse(resolvedPath, revealTarget, "Không đọc được file Voice TTS.");
  }
  try {
    const bytes = await readFile(resolvedPath);
    const filename = `${safeSegment(slug, "project")}-${safeSegment(scope, "ep")}-short-${index + 1}-tts.wav`;
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": "audio/wav",
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ message: "Không đọc được file Voice TTS." }, { status: 404 });
  }
}

type OutroJobRequest = {
  outroPrompt: string;
  characterId: string;
  clearCharacter: boolean;
  mediaGeneration: MediaGenerationSettings;
  spokenLanguage: string;
  outputVersionTag: string;
};

function readOutroJobRequest(value: unknown): OutroJobRequest | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.outroPrompt !== "string" || !record.outroPrompt.trim()) return undefined;
  if (!record.mediaGeneration || typeof record.mediaGeneration !== "object") return undefined;
  const saved = asMediaSettingsRecord(record.mediaGeneration);
  return {
    outroPrompt: record.outroPrompt,
    characterId: typeof record.characterId === "string" ? record.characterId : "",
    clearCharacter: record.clearCharacter === true,
    // Keep the exact saved settings (provider/model) so the resume polls the job on the provider it was created on.
    mediaGeneration: { ...resolveMediaGenerationSettings(saved), ...saved } as MediaGenerationSettings,
    spokenLanguage: typeof record.spokenLanguage === "string" && record.spokenLanguage ? record.spokenLanguage : "vi",
    outputVersionTag: typeof record.outputVersionTag === "string" && record.outputVersionTag ? record.outputVersionTag : `short-outro-${Date.now()}`,
  };
}

type OutroJobResult = {
  project: StoryProject;
  short: NonNullable<VideoPublishingSet["shorts"]>[number];
};

async function patchOutroPendingJob(
  slug: string,
  scope: string,
  index: number,
  jobId: string,
  patch: (job: PublishingMediaPendingJob) => void,
) {
  await updateData((workspace) => {
    const current = workspace.projects.find((item) => item.slug === slug);
    const targetShort = current ? resolvePublishingSet(current, scope)?.shorts?.[index] : undefined;
    const job = targetShort?.outroPendingJob;
    if (!job || job.jobId !== jobId) return;
    patch(job);
    job.updatedAt = now();
  });
}

async function runOutroJob(input: {
  slug: string;
  scope: string;
  index: number;
  request: OutroJobRequest;
  existing?: PublishingMediaPendingJob;
  userId?: string;
  providerAuthToken?: string;
}): Promise<OutroJobResult> {
  const { slug, scope, index, request } = input;
  const mediaGeneration = request.mediaGeneration;
  const videoProvider = mediaGeneration.videoProvider;
  const jobId = input.existing?.jobId || newPublishingJobId();
  const startedAt = input.existing?.startedAt || now();
  const resumeAttempts = input.existing ? (input.existing.resumeAttempts || 0) + 1 : 0;
  const tracked: PublishingMediaPendingJob = {
    jobId,
    status: "running",
    provider: videoProvider,
    ...(input.existing?.maiVideoJobId ? { maiVideoJobId: input.existing.maiVideoJobId } : {}),
    ...(input.existing?.higgsfieldJobId ? { higgsfieldJobId: input.existing.higgsfieldJobId } : {}),
    ...(input.existing?.seedanceTaskId ? { seedanceTaskId: input.existing.seedanceTaskId } : {}),
    ...(input.existing?.seedanceTaskCreatedAt ? { seedanceTaskCreatedAt: input.existing.seedanceTaskCreatedAt } : {}),
    startedAt,
    updatedAt: now(),
    ...(resumeAttempts ? { resumeAttempts } : {}),
    request: request as unknown as Record<string, unknown>,
  };

  await updateData((workspace) => {
    const current = workspace.projects.find((item) => item.slug === slug);
    if (!current) throw new Error("PROJECT_NOT_FOUND");
    const targetShort = resolvePublishingSet(current, scope)?.shorts?.[index];
    if (!targetShort) throw new Error("SHORT_NOT_FOUND");
    if (input.existing && targetShort.outroPendingJob?.jobId !== jobId) throw new PublishingJobSupersededError();
    targetShort.outroPendingJob = { ...tracked };
  });

  const recordProviderJobId = async (providerJobId: string, createdAt?: string) => {
    assignVideoProviderJobId(tracked, videoProvider, providerJobId, createdAt);
    await patchOutroPendingJob(slug, scope, index, jobId, (job) => {
      assignVideoProviderJobId(job, videoProvider, providerJobId, createdAt);
    });
  };

  try {
    const data = await readData();
    const project = data.projects.find((item) => item.slug === slug);
    const short = project ? resolvePublishingSet(project, scope)?.shorts?.[index] : undefined;
    if (!project || !short) throw new PublishingJobSupersededError();
    const villainCharacter = request.characterId
      ? (project.characters || []).find((char) => char.id === request.characterId)
      : undefined;
    const outroSceneId = `${safeSegment(scope, "ep")}-short-${index + 1}-outro`;
    const outroDurationSec = mediaGeneration.videoDurationSec || 5;
    const outroScene: Record<string, unknown> = {
      id: outroSceneId,
      scene_id: outroSceneId,
      sceneNumber: index + 1,
      video_prompt: request.outroPrompt,
      videoPrompt: request.outroPrompt,
      dialogue_or_voiceover: short.outroCtaLine || "",
      voiceover: short.outroCtaLine || "",
      duration_sec: outroDurationSec,
      durationSec: outroDurationSec,
      ...(villainCharacter
        ? {
          characterIds: [villainCharacter.id],
          character_ids: [villainCharacter.id],
          videoReferenceCharacterIds: [villainCharacter.id],
          video_reference_character_ids: [villainCharacter.id],
        }
        : {}),
    };

    const generatedMedia = await generateMaiVideoVideoForScene({
      projectSlug: slug,
      chunkId: "shorts",
      scene: outroScene,
      projectScenes: [outroScene],
      characters: project.characters || [],
      locations: [],
      sceneIndex: index,
      aspectRatio: "9:16",
      mediaGeneration,
      presetId: project.presetId,
      contentGenre: project.contentGenre,
      secondaryGenres: project.secondaryGenres,
      storySetting: project.storySetting,
      settingNotes: project.settingNotes,
      visualStyle: project.visualStyle,
      imageStyle: project.imageStyle,
      videoSpokenLanguage: request.spokenLanguage,
      projectVoiceId: project.voiceId,
      projectVoiceName: project.voiceName,
      projectVoiceLanguage: project.voiceLanguage,
      userId: input.userId,
      providerAuthToken: input.providerAuthToken,
      higgsfieldAuthToken: input.providerAuthToken,
      outputVersionTag: request.outputVersionTag,
      maiVideoJobId: tracked.maiVideoJobId,
      onMaiVideoJobCreated: (providerJobId) => recordProviderJobId(providerJobId),
      higgsfieldJobId: tracked.higgsfieldJobId,
      onHiggsfieldJobCreated: (providerJobId) => recordProviderJobId(providerJobId),
      seedanceTaskId: tracked.seedanceTaskId,
      seedanceTaskCreatedAt: tracked.seedanceTaskCreatedAt || startedAt,
      onSeedanceTaskCreated: (taskId, createdAt) => recordProviderJobId(taskId, createdAt),
    });

    if (!generatedMedia.localPath) {
      throw new Error("Provider không trả về file Video Outro 5s.");
    }

    const resolvedOutroPath = resolveStoredDataPath(generatedMedia.localPath) || path.resolve(process.cwd(), generatedMedia.localPath);
    const probed = await probeVideoStreamInfo(resolvedOutroPath).catch(() => ({ durationSec: 5, hasAudio: false, width: 1080, height: 1920 }));
    const outroAsset: ShortHighlightVideoAsset = {
      localPath: generatedMedia.localPath,
      durationSec: probed.durationSec > 0 ? Math.round(probed.durationSec * 10) / 10 : (generatedMedia.durationSec || 5),
      provider: generatedMedia.provider,
      model: generatedMedia.model || mediaGeneration.videoModel,
      quality: generatedMedia.quality || mediaGeneration.videoQuality,
      aspectRatio: "9:16",
      ...(villainCharacter ? { characterId: villainCharacter.id } : {}),
      generatedAt: now(),
    };

    return await updateData((workspace) => {
      const current = workspace.projects.find((item) => item.slug === slug);
      if (!current) throw new Error("PROJECT_NOT_FOUND");
      const targetSet = resolvePublishingSet(current, scope);
      const targetShort = targetSet?.shorts?.[index];
      if (!targetSet || !targetShort || targetShort.outroPendingJob?.jobId !== jobId) throw new PublishingJobSupersededError();
      targetShort.outroVideo = outroAsset;
      delete targetShort.outroPendingJob;
      if (villainCharacter) {
        targetShort.outroCharacterId = villainCharacter.id;
        targetShort.outroCharacterName = villainCharacter.name;
      } else if (request.clearCharacter) {
        delete targetShort.outroCharacterId;
      }
      targetSet.updatedAt = outroAsset.generatedAt;
      current.updatedAt = outroAsset.generatedAt;
      workspace.activities.unshift(makeActivity({
        projectSlug: slug,
        kind: "project",
        title: input.existing ? "Đã poll lại và lưu Video Outro 5s" : "Đã tạo Video Outro 5s cho Short",
        detail: `${scope} · Short #${index + 1} · 9:16${villainCharacter ? ` · ${villainCharacter.name}` : ""}`,
        status: "success",
      }));
      return { project: current, short: targetShort };
    });
  } catch (cause) {
    if (cause instanceof PublishingJobSupersededError) throw cause;
    const pendingId = pendingProviderIdFromCause(cause)
      || tracked.maiVideoJobId || tracked.higgsfieldJobId || tracked.seedanceTaskId;
    const keepPolling = Boolean(pendingId)
      && (isResumablePendingCause(cause) || isTransientNetworkCause(cause))
      && resumeAttempts < MAX_PUBLISHING_RESUME_ATTEMPTS;
    const message = causeMessage(cause, "Không thể tạo Video Outro 5s.");
    if (keepPolling && pendingId) {
      await patchOutroPendingJob(slug, scope, index, jobId, (job) => {
        job.status = "running";
        if (!hasProviderJobId(job)) assignVideoProviderJobId(job, videoProvider, pendingId);
        job.error = message;
      }).catch(() => undefined);
      throw new PublishingJobStillPendingError(`Video Outro 5s của Short #${index + 1} vẫn đang được provider xử lý (job ${pendingId}); hệ thống sẽ tự poll lại, không tạo job mới.`);
    }
    await patchOutroPendingJob(slug, scope, index, jobId, (job) => {
      job.status = "failed";
      job.error = message;
    }).catch(() => undefined);
    throw cause;
  }
}

function outroOutcomeResponse(
  outcome: Awaited<ReturnType<typeof settlePublishingRunner<OutroJobResult>>>,
  slug: string,
  scope: string,
  index: number,
) {
  if (outcome.ok) {
    return NextResponse.json({
      ok: true,
      project: outcome.value.project,
      short: outcome.value.short,
      videoUrl: shortMediaApiUrl(slug, scope, index, "outro"),
    });
  }
  const cause = outcome.error;
  if (cause instanceof PublishingJobStillPendingError) {
    return NextResponse.json({ ok: true, pending: true, message: cause.message }, { status: 202 });
  }
  if (cause instanceof PublishingJobSupersededError) {
    return NextResponse.json({ code: "OUTRO_JOB_SUPERSEDED", message: cause.message }, { status: 409 });
  }
  const code = causeMessage(cause, "Không thể tạo Video Outro 5s.");
  const status = code === "PROVIDER_SESSION_REQUIRED" || code === "HIGGSFIELD_SESSION_REQUIRED" ? 401 : 502;
  return NextResponse.json({ code, message: code }, { status });
}

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const body = asRecord(await request.json().catch(() => ({})));
  const action = typeof body.action === "string" ? body.action.trim() : "";
  const scope = typeof body.scope === "string" ? body.scope.trim() : "";
  const index = Number(body.index);

  if (action !== "generate-tts" && action !== "generate-outro" && action !== "render-short") {
    return NextResponse.json({ message: "Hành động Short Highlight không hợp lệ." }, { status: 400 });
  }
  if (!scope) {
    return NextResponse.json({ message: "Hãy chọn phạm vi đóng gói hợp lệ (toàn dự án hoặc tập cụ thể)." }, { status: 400 });
  }
  if (!Number.isInteger(index) || index < 0) {
    return NextResponse.json({ message: "Chỉ số Short Highlight không hợp lệ." }, { status: 400 });
  }

  const data = await readData();
  const project = data.projects.find((item) => item.slug === slug);
  if (!project) return NextResponse.json({ message: "Không tìm thấy project." }, { status: 404 });

  const set = resolvePublishingSet(project, scope);
  const short = set?.shorts?.[index];
  if (!set || !short) {
    return NextResponse.json({ message: "Không tìm thấy phương án Short Highlight đã chọn." }, { status: 404 });
  }

  const userId = request.headers.get("x-storyai-user-id")?.trim() || await getCurrentUserId().catch(() => "");
  const safeScope = safeSegment(scope, "ep");
  const safeSlug = safeSegment(slug, "project");
  const shortRoot = safeShortRoot(slug);
  await mkdir(shortRoot, { recursive: true });

  if (action === "generate-tts") {
    const scriptText = (typeof body.ttsScript === "string" ? body.ttsScript.trim() : "") || short.ttsScript;
    if (!scriptText) {
      return NextResponse.json({ message: "Kịch bản TTS cho Short đang trống." }, { status: 400 });
    }
    const baseVoice = resolveProjectSceneVoice({}, project);
    const requestedVoiceId = typeof body.voiceId === "string" ? body.voiceId.trim() : "";
    const requestedVoiceName = typeof body.voiceName === "string" ? body.voiceName.trim().slice(0, 120) : "";
    const voiceId = requestedVoiceId || baseVoice.voiceId;
    const voiceName = requestedVoiceId ? (requestedVoiceName || requestedVoiceId) : baseVoice.voiceName;
    if (!voiceId) {
      return NextResponse.json({ message: "Chưa có giọng đọc OmniVoice. Hãy chọn giọng ở mục \"Giọng đọc Voice TTS Short\" hoặc trong phần cài đặt dự án." }, { status: 409 });
    }
    const rawShortLang = set.shortLanguage && set.shortLanguage !== "project" ? set.shortLanguage : "";
    const language = (typeof body.language === "string" && body.language.trim() && body.language.trim() !== "project" ? body.language.trim() : "")
      || rawShortLang
      || project.language
      || baseVoice.language
      || "vi";

    const filename = `${safeScope}-short-${index + 1}-tts-${Date.now()}.wav`;
    const absolutePath = path.join(shortRoot, filename);
    const localPath = relativeDataPath("media", safeSlug, "shorts", filename);

    try {
      await synthesizeOmniVoice(scriptText, voiceId, language, absolutePath, userId || undefined);
      const durationMs = await wavDurationMs(absolutePath);
      const ttsAsset: ShortHighlightAudioAsset = {
        localPath,
        ...(durationMs ? { durationMs } : {}),
        voiceId,
        voiceName,
        language,
        textHash: createHash("sha256").update(scriptText).digest("hex").slice(0, 16),
        generatedAt: now(),
      };

      const result = await updateData((workspace) => {
        const current = workspace.projects.find((item) => item.slug === slug);
        if (!current) throw new Error("PROJECT_NOT_FOUND");
        const targetSet = resolvePublishingSet(current, scope);
        const targetShort = targetSet?.shorts?.[index];
        if (!targetSet || !targetShort) throw new Error("SHORT_NOT_FOUND");
        targetShort.ttsAudio = ttsAsset;
        if (typeof body.ttsScript === "string" && body.ttsScript.trim()) {
          targetShort.ttsScript = body.ttsScript.trim();
        }
        targetSet.updatedAt = ttsAsset.generatedAt;
        current.updatedAt = ttsAsset.generatedAt;
        workspace.activities.unshift(makeActivity({
          projectSlug: slug,
          kind: "project",
          title: "Đã tạo Voice TTS cho Short Highlight",
          detail: `${scope} · Short #${index + 1} · ${voiceName || voiceId} · ${language}${durationMs ? ` · ${(durationMs / 1000).toFixed(1)}s` : ""}`,
          status: "success",
        }));
        return { project: current, short: targetShort };
      });

      return NextResponse.json({
        ok: true,
        project: result.project,
        short: result.short,
        audioUrl: shortMediaApiUrl(slug, scope, index, "tts"),
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Không thể tạo Voice TTS cho Short Highlight.";
      return NextResponse.json({ message }, { status: 502 });
    }
  }

  if (action === "generate-outro") {
    const runnerKey = outroRunnerKey(slug, scope, index);
    const resumeOnly = body.resume === true;

    // 1) Same Outro already generating in this server process: join it instead of submitting a new job.
    const activeRunner = getActivePublishingRunner<OutroJobResult>(runnerKey);
    if (activeRunner) {
      return outroOutcomeResponse(await settlePublishingRunner(activeRunner), slug, scope, index);
    }

    // 2) A job was persisted earlier (browser reload / server restart): resume polling the same provider job.
    const pendingJob = short.outroPendingJob;
    if (pendingJob?.status === "running") {
      const savedRequest = readOutroJobRequest(pendingJob.request);
      if (savedRequest && hasProviderJobId(pendingJob)) {
        const needsSession = savedRequest.mediaGeneration.videoProvider === "higgsfield"
          || savedRequest.mediaGeneration.videoProvider === "muse"
          || savedRequest.mediaGeneration.videoProvider === "flow";
        const sessionToken = needsSession ? await resolveMaiVideoAuthToken(request.headers.get("cookie")) : "";
        if (needsSession && !sessionToken) {
          return NextResponse.json({
            code: "PROVIDER_SESSION_REQUIRED",
            message: "Hãy đăng nhập MaiVideo để tiếp tục poll job Video Outro 5s.",
          }, { status: 401 });
        }
        const runner = startPublishingRunner(runnerKey, () => runOutroJob({
          slug,
          scope,
          index,
          request: savedRequest,
          existing: pendingJob,
          userId: userId || undefined,
          providerAuthToken: sessionToken,
        }));
        return outroOutcomeResponse(await settlePublishingRunner(runner), slug, scope, index);
      }
      const interruptedMessage = "Job Video Outro 5s bị gián đoạn trước khi provider trả mã job (server đã khởi động lại). Hãy bấm tạo lại.";
      await patchOutroPendingJob(slug, scope, index, pendingJob.jobId, (job) => {
        job.status = "failed";
        job.error = interruptedMessage;
      });
      if (resumeOnly) {
        return NextResponse.json({ code: "OUTRO_JOB_INTERRUPTED", message: interruptedMessage }, { status: 409 });
      }
    }

    if (resumeOnly) {
      return NextResponse.json({ ok: true, idle: true, short });
    }

    // 3) Start a new job.
    const outroPrompt = (typeof body.outroVideoPrompt === "string" ? body.outroVideoPrompt.trim() : "") || short.outroVideoPrompt;
    if (!outroPrompt) {
      return NextResponse.json({ message: "Prompt Video Outro 5s đang trống." }, { status: 400 });
    }
    const requestedCharId = typeof body.characterId === "string" ? body.characterId.trim() : undefined;
    const characterId = requestedCharId !== undefined ? requestedCharId : (short.outroCharacterId || "");
    const villainCharacter = characterId
      ? (project.characters || []).find((char) => char.id === characterId)
      : undefined;
    if (characterId && !villainCharacter) {
      return NextResponse.json({ message: "Không tìm thấy nhân vật phản diện đã chọn trong project." }, { status: 404 });
    }

    const projectScenes = await readProjectScenes(project).catch(() => []);
    const sceneWithSettings = projectScenes.find((scene) => {
      const raw = scene.mediaGeneration || scene.media_generation;
      return raw && typeof raw === "object" && !Array.isArray(raw);
    });
    const sceneFallbackMediaGen = asMediaSettingsRecord(sceneWithSettings?.mediaGeneration || sceneWithSettings?.media_generation);
    const resolvedOutroSettings = resolveMediaGenerationSettings({
      ...sceneFallbackMediaGen,
      ...project.mediaGeneration,
      ...asMediaSettingsRecord(body.mediaGeneration),
      videoDurationMode: "fixed",
      videoDurationSec: 5,
      videoUseSceneImageReference: false,
      videoUseLocationReferences: false,
      videoUseCharacterReferences: Boolean(villainCharacter?.referenceImagePath),
      flowReferenceMode: "ingredients",
    });
    const mediaGeneration: MediaGenerationSettings = {
      ...resolvedOutroSettings,
      videoDurationMode: "fixed",
      videoUseSceneImageReference: false,
      videoUseLocationReferences: false,
      videoUseCharacterReferences: Boolean(villainCharacter?.referenceImagePath),
      flowReferenceMode: "ingredients",
    };

    const needsGatewaySession = mediaGeneration.videoProvider === "higgsfield"
      || mediaGeneration.videoProvider === "muse"
      || mediaGeneration.videoProvider === "flow";
    const providerAuthToken = needsGatewaySession ? await resolveMaiVideoAuthToken(request.headers.get("cookie")) : "";
    if (needsGatewaySession && !providerAuthToken) {
      return NextResponse.json({
        code: "PROVIDER_SESSION_REQUIRED",
        message: "Hãy đăng nhập MaiVideo để tạo Video Outro 5s với provider đã chọn.",
      }, { status: 401 });
    }

    const spokenLanguage = set.shortLanguage && set.shortLanguage !== "project"
      ? set.shortLanguage
      : (project.language || "vi");
    const jobRequest: OutroJobRequest = {
      outroPrompt,
      characterId: villainCharacter?.id || "",
      clearCharacter: requestedCharId === "",
      mediaGeneration,
      spokenLanguage,
      outputVersionTag: `short-${index + 1}-${Date.now()}`,
    };

    const runner = startPublishingRunner(runnerKey, () => runOutroJob({
      slug,
      scope,
      index,
      request: jobRequest,
      userId: userId || undefined,
      providerAuthToken,
    }));
    return outroOutcomeResponse(await settlePublishingRunner(runner), slug, scope, index);
  }

  // action === "render-short"
  const isSeriesScope = scope === "series";
  const targetChunk = isSeriesScope ? undefined : project.chunks.find((chunk) => chunk.id === scope);
  if (!isSeriesScope && !targetChunk) {
    return NextResponse.json({ message: "Không tìm thấy tập đã chọn trong project." }, { status: 404 });
  }

  const framingMode: ShortHighlightFramingMode = body.framingMode === "crop-fill" ? "crop-fill" : "blur-fit";
  const audioMode: ShortHighlightAudioMode = body.audioMode === "tts" ? "tts" : "original";
  const rawSceneIds = Array.isArray(body.sceneIds) ? body.sceneIds : short.sceneIds;
  const selectedSceneIds: string[] = [];
  const seenSceneIds = new Set<string>();
  for (const id of rawSceneIds) {
    const clean = typeof id === "string" ? id.trim() : "";
    if (!clean) continue;
    const key = clean.toUpperCase();
    if (seenSceneIds.has(key)) continue;
    seenSceneIds.add(key);
    selectedSceneIds.push(clean);
  }
  if (!selectedSceneIds.length) {
    return NextResponse.json({ message: "Hãy chọn ít nhất 1 cảnh highlight đã có video để ghép Short." }, { status: 400 });
  }

  const allScenes = await readProjectScenes(project);
  const targetChunks = isSeriesScope ? project.chunks : [targetChunk!];
  const scopedScenes = isSeriesScope ? allScenes : allScenes.filter((scene) => scene.chunkId === scope);

  const incompleteSceneIds: string[] = [];
  let diskReadyCount = 0;
  let aiReadyCount = 0;
  let totalExpectedCount = 0;
  let activeJobCount = 0;
  let allAiChunksReady = true;

  for (const chunk of targetChunks) {
    const chunkScenes = allScenes.filter((scene) => scene.chunkId === chunk.id);
    const chunkExpected = Math.max(0, chunk.sceneEnd - chunk.sceneStart + 1) || chunkScenes.length;
    totalExpectedCount += chunkExpected;

    let chunkDiskReady = 0;
    for (const sc of chunkScenes) {
      const epMedia = asRecord(sc.media);
      const epLocalPath = epMedia.kind === "video" && epMedia.status === "ready"
        ? sceneMediaLocalPath(sc)
        : undefined;
      const epResolvedPath = epLocalPath ? (resolveStoredDataPath(epLocalPath) || path.resolve(process.cwd(), epLocalPath)) : undefined;
      if (epResolvedPath && (await isReadableFile(epResolvedPath))) {
        chunkDiskReady += 1;
        diskReadyCount += 1;
      } else {
        incompleteSceneIds.push(sc.id);
      }
    }

    if (project.presetId === "ai-drama") {
      const readiness = evaluateAiDramaEpisodeReadiness(project, chunk, chunkScenes);
      aiReadyCount += Math.min(readiness.readyVideoCount, chunkDiskReady);
      activeJobCount += readiness.activeJobCount;
      if (!readiness.ready || chunkDiskReady !== chunkExpected || chunkScenes.length !== chunkExpected) {
        allAiChunksReady = false;
      }
    } else if (!chunk.outputPath || chunkDiskReady !== chunkExpected || chunkScenes.length !== chunkExpected) {
      allAiChunksReady = false;
    }
  }

  const expectedCount = totalExpectedCount || scopedScenes.length;
  const scopeComplete = targetChunks.length > 0
    && expectedCount > 0
    && scopedScenes.length === expectedCount
    && diskReadyCount === expectedCount
    && allAiChunksReady;

  if (!scopeComplete) {
    const readyCount = project.presetId === "ai-drama" ? Math.min(aiReadyCount, diskReadyCount) : diskReadyCount;
    const scopeLabel = isSeriesScope ? "Video toàn dự án" : `Tập ${scope}`;
    const requirementTarget = isSeriesScope ? "toàn bộ video trong dự án" : "toàn bộ video trong tập";
    return NextResponse.json({
      code: "EPISODE_VIDEOS_INCOMPLETE",
      message: `${scopeLabel} mới hoàn thành ${readyCount}/${expectedCount} video cảnh${activeJobCount ? ` (${activeJobCount} cảnh đang tạo)` : ""}. Chỉ ghép được video Short Highlight khi đã tạo đủ ${requirementTarget}.`,
      readyVideoCount: readyCount,
      expectedCount,
      activeJobCount,
      missingSceneIds: incompleteSceneIds,
    }, { status: 409 });
  }

  const scopedSceneById = new Map(scopedScenes.map((scene) => [scene.id.toUpperCase(), scene]));

  const missingVideoSceneIds: string[] = [];
  const highlightClips: Array<{ path: string; sceneId: string }> = [];
  const canonicalSceneIds: string[] = [];

  for (const rawId of selectedSceneIds) {
    const scene = scopedSceneById.get(rawId.toUpperCase());
    if (!scene) {
      missingVideoSceneIds.push(rawId);
      continue;
    }
    canonicalSceneIds.push(scene.id);
    const media = asRecord(scene.media);
    const localVideoPath = media.kind === "video" && media.status === "ready"
      ? sceneMediaLocalPath(scene)
      : undefined;
    const resolvedVideoPath = localVideoPath ? (resolveStoredDataPath(localVideoPath) || path.resolve(process.cwd(), localVideoPath)) : undefined;
    if (!resolvedVideoPath || !(await isReadableFile(resolvedVideoPath))) {
      missingVideoSceneIds.push(scene.id);
      continue;
    }
    highlightClips.push({ path: resolvedVideoPath, sceneId: scene.id });
  }

  if (missingVideoSceneIds.length) {
    return NextResponse.json({
      message: `Cảnh ${missingVideoSceneIds.join(", ")} chưa có video hoàn thành để ghép Short. Hãy tạo video các cảnh này trước hoặc bỏ chọn chúng.`,
      missingSceneIds: missingVideoSceneIds,
    }, { status: 409 });
  }

  let resolvedTtsPath: string | undefined;
  if (audioMode === "tts") {
    const ttsLocal = short.ttsAudio?.localPath;
    resolvedTtsPath = ttsLocal ? (resolveStoredDataPath(ttsLocal) || path.resolve(process.cwd(), ttsLocal)) : undefined;
    if (!resolvedTtsPath || !(await isReadableFile(resolvedTtsPath))) {
      return NextResponse.json({
        message: "Chưa có Voice TTS cho Short này. Hãy bấm \"Tạo Voice TTS\" trước hoặc chuyển sang chế độ \"Giữ âm gốc video\".",
      }, { status: 409 });
    }
  }

  const outroLocal = short.outroVideo?.localPath;
  const candidateOutroPath = outroLocal ? (resolveStoredDataPath(outroLocal) || path.resolve(process.cwd(), outroLocal)) : undefined;
  const outroReady = await isReadableFile(candidateOutroPath);
  if (body.includeOutro === true && !outroReady) {
    return NextResponse.json({
      message: "Chưa có Video Outro 5s. Hãy bấm \"Tạo Outro 5s (9:16)\" trước hoặc bỏ tùy chọn ghép Outro.",
    }, { status: 409 });
  }
  const includeOutro = body.includeOutro !== false && outroReady;

  const outputFilename = `${safeScope}-short-${index + 1}-final-${Date.now()}.mp4`;
  const outputAbsolutePath = path.join(shortRoot, outputFilename);
  const outputLocalPath = relativeDataPath("media", safeSlug, "shorts", outputFilename);

  try {
    const rendered = await renderShortHighlightVideo({
      outputPath: outputAbsolutePath,
      highlightClips,
      framingMode,
      audioMode,
      ttsAudioPath: resolvedTtsPath,
      outroVideoPath: includeOutro ? candidateOutroPath : undefined,
      maxTotalDurationSec: 45,
    });

    const renderedAsset: ShortHighlightVideoAsset = {
      localPath: outputLocalPath,
      durationSec: rendered.durationSec,
      aspectRatio: "9:16",
      framingMode,
      audioMode,
      sceneIds: canonicalSceneIds,
      includeOutro,
      generatedAt: now(),
    };

    const result = await updateData((workspace) => {
      const current = workspace.projects.find((item) => item.slug === slug);
      if (!current) throw new Error("PROJECT_NOT_FOUND");
      const targetSet = resolvePublishingSet(current, scope);
      const targetShort = targetSet?.shorts?.[index];
      if (!targetSet || !targetShort) throw new Error("SHORT_NOT_FOUND");
      targetShort.sceneIds = canonicalSceneIds;
      targetShort.renderedVideo = renderedAsset;
      targetSet.updatedAt = renderedAsset.generatedAt;
      current.updatedAt = renderedAsset.generatedAt;
      workspace.activities.unshift(makeActivity({
        projectSlug: slug,
        kind: "project",
        title: "Đã ghép Video Short Highlight",
        detail: `${scope} · Short #${index + 1} · ${rendered.durationSec}s · 9:16 (${framingMode}) · ${audioMode === "tts" ? "Voice TTS" : "Âm gốc"}${includeOutro ? " + Outro 5s" : ""}`,
        status: "success",
      }));
      return { project: current, short: targetShort };
    });

    return NextResponse.json({
      ok: true,
      project: result.project,
      short: result.short,
      videoUrl: shortMediaApiUrl(slug, scope, index, "final"),
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Không thể ghép Video Short Highlight.";
    return NextResponse.json({ message }, { status: 500 });
  }
}
