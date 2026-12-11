import { createHash } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../../../lib/auth-server";
import { evaluateAiDramaEpisodeReadiness } from "../../../../../lib/ai-drama-video-readiness";
import { dataPath, relativeDataPath, resolveStoredDataPath } from "../../../../../lib/data-directory";
import { readMaiVideoAuthCookie } from "../../../../../lib/maivideo-auth-shared";
import { resolveMediaGenerationSettings } from "../../../../../lib/media-generation-settings";
import { generateMaiVideoVideoForScene } from "../../../../../lib/media-provider";
import { synthesizeOmniVoice } from "../../../../../lib/omnivoice-tts-server";
import { resolveProjectSceneVoice } from "../../../../../lib/project-tts-voice";
import type {
  MediaGenerationSettings,
  ShortHighlightAudioAsset,
  ShortHighlightAudioMode,
  ShortHighlightFramingMode,
  ShortHighlightVideoAsset,
  StoryProject,
  VideoPublishingSet,
} from "../../../../../lib/project-types";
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
    const providerAuthToken = needsGatewaySession ? readMaiVideoAuthCookie(request.headers.get("cookie")) : "";
    if (needsGatewaySession && !providerAuthToken) {
      return NextResponse.json({
        code: "PROVIDER_SESSION_REQUIRED",
        message: "Hãy đăng nhập MaiVideo để tạo Video Outro 5s với provider đã chọn.",
      }, { status: 401 });
    }

    const outroSceneId = `${safeScope}-short-${index + 1}-outro`;
    const spokenLanguage = set.shortLanguage && set.shortLanguage !== "project"
      ? set.shortLanguage
      : (project.language || "vi");
    const outroDurationSec = mediaGeneration.videoDurationSec || 5;
    const outroScene: Record<string, unknown> = {
      id: outroSceneId,
      scene_id: outroSceneId,
      sceneNumber: index + 1,
      video_prompt: outroPrompt,
      videoPrompt: outroPrompt,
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

    try {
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
        videoSpokenLanguage: spokenLanguage,
        projectVoiceId: project.voiceId,
        projectVoiceName: project.voiceName,
        projectVoiceLanguage: project.voiceLanguage,
        userId: userId || undefined,
        providerAuthToken,
        higgsfieldAuthToken: providerAuthToken,
        outputVersionTag: `short-${index + 1}-${Date.now()}`,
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

      const result = await updateData((workspace) => {
        const current = workspace.projects.find((item) => item.slug === slug);
        if (!current) throw new Error("PROJECT_NOT_FOUND");
        const targetSet = resolvePublishingSet(current, scope);
        const targetShort = targetSet?.shorts?.[index];
        if (!targetSet || !targetShort) throw new Error("SHORT_NOT_FOUND");
        targetShort.outroVideo = outroAsset;
        if (villainCharacter) {
          targetShort.outroCharacterId = villainCharacter.id;
          targetShort.outroCharacterName = villainCharacter.name;
        } else if (requestedCharId === "") {
          delete targetShort.outroCharacterId;
        }
        targetSet.updatedAt = outroAsset.generatedAt;
        current.updatedAt = outroAsset.generatedAt;
        workspace.activities.unshift(makeActivity({
          projectSlug: slug,
          kind: "project",
          title: "Đã tạo Video Outro 5s cho Short",
          detail: `${scope} · Short #${index + 1} · 9:16${villainCharacter ? ` · ${villainCharacter.name}` : ""}`,
          status: "success",
        }));
        return { project: current, short: targetShort };
      });

      return NextResponse.json({
        ok: true,
        project: result.project,
        short: result.short,
        videoUrl: shortMediaApiUrl(slug, scope, index, "outro"),
      });
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "Không thể tạo Video Outro 5s.";
      const status = code === "PROVIDER_SESSION_REQUIRED" || code === "HIGGSFIELD_SESSION_REQUIRED" ? 401 : 502;
      return NextResponse.json({ code, message: code }, { status });
    }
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
