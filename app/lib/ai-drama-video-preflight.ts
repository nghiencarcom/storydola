import { normalizeAiDramaSceneDuration } from "./ai-drama-scene-timing";
import { validateDialoguePacing } from "./dialogue-pacing";
import { estimateDialogueDurationMs, readDialogueSegments } from "./dialogue-segments";
import { detectDialogueSpokenRisks, MAX_RECOMMENDED_CUE_WORDS } from "./dialogue-spoken-normalize";
import { normalizeEntityName } from "./entity-name";
import { evaluateDialogueSpeechRate } from "./speech-rate";
import {
  FLOW_VIDEO_MODEL_OPTION,
  HIGGSFIELD_HAPPY_WAN_MODEL_ID,
  HIGGSFIELD_MAGI_2_MODEL_ID,
  isFlowImageModel,
  isMaiVideoSeedanceModel,
  isPixverseV7VideoModel,
  MAXH3_MINIMAX_H3_MAX_MODEL_OPTION,
  MUSE_VIDEO_MODEL_OPTION,
  novAiVideoModelOption,
  SEEDANCE_DIRECT_MAX_REFERENCE_IMAGES,
  SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_OPTION,
  shouldUseVideoLocationReference,
} from "./media-generation-settings";
import type { MediaGenerationSettings, StoryProject, VideoGenerationModelOption } from "./project-types";
import {
  filterImplicitOnScreenSceneCharacters,
  filterImplicitOnScreenSceneProps,
  hasExplicitSceneReferenceCharacterIds,
  hasExplicitSceneReferencePropIds,
  sceneReferenceCharacterIds,
  sceneReferenceLocationIds,
  sceneReferencePropIds,
} from "./scene-reference-assignments";

export type VideoPreflightIssue = {
  code: string;
  severity: "error" | "warning";
  message: string;
};

export type VideoPreflightReport = {
  ok: boolean;
  errors: VideoPreflightIssue[];
  warnings: VideoPreflightIssue[];
  referenceCount: number;
  referenceLimit: number;
  breakdown: {
    sceneFrame: number;
    characters: number;
    locations: number;
    props: number;
  };
  durationSec: number;
  promptLength?: number;
  promptMaxLength?: number;
};

function resolveSceneDurationSec(scene: Record<string, unknown>) {
  const start = Number(scene.start_sec ?? scene.startSec);
  const end = Number(scene.end_sec ?? scene.endSec);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    return Math.round((end - start) * 10) / 10;
  }
  return normalizeAiDramaSceneDuration(Number(scene.duration_sec ?? scene.durationSec));
}

function resolveVideoReferenceLimit(settings: MediaGenerationSettings, modelOption?: VideoGenerationModelOption): number {
  const configured = Number(process.env.MAIVIDEO_VIDEO_MAX_REFERENCE_IMAGES);
  let providerLimit: number = modelOption?.maxReferenceImages || 0;
  if (!providerLimit) {
    if (settings.videoProvider === "flow") providerLimit = FLOW_VIDEO_MODEL_OPTION.maxReferenceImages || 10;
    else if (settings.videoProvider === "muse") providerLimit = MUSE_VIDEO_MODEL_OPTION.maxReferenceImages || SEEDANCE_DIRECT_MAX_REFERENCE_IMAGES;
    else if (settings.videoProvider === "seedance") providerLimit = SEEDANCE_DIRECT_MAX_REFERENCE_IMAGES;
    else if (settings.videoProvider === "maxh3") providerLimit = MAXH3_MINIMAX_H3_MAX_MODEL_OPTION.maxReferenceImages || 9;
    else if (settings.videoProvider === "novai") providerLimit = novAiVideoModelOption(settings.videoModel).maxReferenceImages || 5;
    else if (settings.videoProvider === "seedvis") providerLimit = SEEDVIS_OMNI_FLASH_1_2_BASIC_MODEL_OPTION.maxReferenceImages || 3;
    else if (settings.videoProvider === "higgsfield") providerLimit = settings.videoModel === HIGGSFIELD_MAGI_2_MODEL_ID || settings.videoModel === HIGGSFIELD_HAPPY_WAN_MODEL_ID ? 9 : 9;
    else providerLimit = isMaiVideoSeedanceModel(settings.videoModel) ? 9 : isPixverseV7VideoModel(settings.videoModel) ? 15 : 7;
  }
  return Number.isInteger(configured) && configured > 0 ? Math.min(providerLimit, configured) : providerLimit;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function nameAppearsInText(text: string, name: string, aliases?: string[]): boolean {
  const padded = ` ${normalizeEntityName(text)} `;
  return [name, ...(aliases || [])].some((candidate) => {
    const norm = normalizeEntityName(candidate);
    return norm.length >= 2 && padded.includes(` ${norm} `);
  });
}

export function evaluateSceneVideoPreflight(input: {
  scene: Record<string, unknown>;
  project: Pick<StoryProject, "presetId" | "characters" | "locations" | "props">;
  mediaGeneration: MediaGenerationSettings;
  modelOption?: VideoGenerationModelOption;
  promptPreviewLength?: number;
  language?: string;
}): VideoPreflightReport {
  const { scene, project, mediaGeneration, modelOption, promptPreviewLength, language = "vi" } = input;
  const errors: VideoPreflightIssue[] = [];
  const warnings: VideoPreflightIssue[] = [];
  const characters = project.characters || [];
  const locations = project.locations || [];
  const props = project.props || [];
  const aiDrama = project.presetId === "ai-drama";
  const flowFramesMode = mediaGeneration.videoProvider === "flow" && mediaGeneration.flowReferenceMode === "frames";
  const videoPrompt = String(scene.video_prompt ?? scene.videoPrompt ?? "").trim();

  const rawCharIds = sceneReferenceCharacterIds(scene, "video");
  const rawChars = rawCharIds.map((id) => characters.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => Boolean(c));
  const selectedChars = mediaGeneration.videoUseCharacterReferences
    ? filterImplicitOnScreenSceneCharacters(scene, rawChars, hasExplicitSceneReferenceCharacterIds(scene, "video"))
    : [];
  const picturedChars = selectedChars.filter((c) => Boolean(c.referenceImagePath));

  const useLocationRef = shouldUseVideoLocationReference(mediaGeneration, aiDrama);
  const rawLocIds = sceneReferenceLocationIds(scene, "video");
  const selectedLocs = useLocationRef
    ? rawLocIds.map((id) => locations.find((l) => l.id === id)).filter((l): l is NonNullable<typeof l> => Boolean(l))
    : [];
  const picturedLocs = selectedLocs.filter((l) => Boolean(l.referenceImagePath));

  const rawPropIds = sceneReferencePropIds(scene, "video");
  const rawProps = rawPropIds.map((id) => props.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const selectedProps = mediaGeneration.videoUsePropReferences
    ? filterImplicitOnScreenSceneProps(scene, rawProps, hasExplicitSceneReferencePropIds(scene, "video"))
    : [];
  const picturedProps = selectedProps.filter((p) => Boolean(p.referenceImagePath));

  const sceneFrameCount = flowFramesMode ? 2 : Number(Boolean(mediaGeneration.videoUseSceneImageReference));
  const referenceLimit = resolveVideoReferenceLimit(mediaGeneration, modelOption);
  const referenceCount = flowFramesMode
    ? 2
    : sceneFrameCount + picturedChars.length + picturedLocs.length + picturedProps.length;
  const breakdown = {
    sceneFrame: sceneFrameCount,
    characters: picturedChars.length,
    locations: picturedLocs.length,
    props: picturedProps.length,
  };

  if (referenceCount > referenceLimit) {
    errors.push({
      code: "reference_limit_exceeded",
      severity: "error",
      message: `Vượt giới hạn ảnh tham chiếu: đang cần ${referenceCount}/${referenceLimit} ảnh (cảnh: ${breakdown.sceneFrame}, nhân vật: ${breakdown.characters}, bối cảnh: ${breakdown.locations}, đạo cụ: ${breakdown.props}). Hãy bật ảnh cảnh 1 ảnh để gộp bớt, hoặc bỏ bớt nhân vật/đạo cụ phụ.`,
    });
  }

  const missingImages: string[] = [
    ...selectedChars.filter((c) => !c.referenceImagePath).map((c) => `nhân vật "${c.name}"`),
    ...selectedLocs.filter((l) => !l.referenceImagePath).map((l) => `bối cảnh "${l.name}"`),
    ...selectedProps.filter((p) => !p.referenceImagePath).map((p) => `đạo cụ "${p.name}"`),
  ];
  if (missingImages.length) {
    warnings.push({
      code: "missing_reference_images",
      severity: "warning",
      message: `Chưa có ảnh tham chiếu cho ${missingImages.join(", ")} (sẽ chỉ mô tả bằng chữ).`,
    });
  }

  if (videoPrompt) {
    const assignedCharIds = new Set(rawCharIds);
    const assignedPropIds = new Set(rawPropIds);
    const unassignedProps = props.filter((p) => !assignedPropIds.has(p.id) && nameAppearsInText(videoPrompt, p.name, p.aliases));
    if (unassignedProps.length) {
      warnings.push({
        code: "unassigned_prop_mentioned",
        severity: "warning",
        message: `Prompt video nhắc tới đạo cụ chưa gắn vào cảnh: ${unassignedProps.map((p) => p.name).join(", ")}.`,
      });
    }
    const unassignedChars = characters.filter((c) => !assignedCharIds.has(c.id) && nameAppearsInText(videoPrompt, c.name));
    if (unassignedChars.length) {
      warnings.push({
        code: "unassigned_character_mentioned",
        severity: "warning",
        message: `Prompt video nhắc tới nhân vật chưa gắn vào cảnh: ${unassignedChars.map((c) => c.name).join(", ")}.`,
      });
    }
  }

  const durationSec = resolveSceneDurationSec(scene);
  if (modelOption) {
    const supported = modelOption.supportedDurationsSec;
    if (Array.isArray(supported) && supported.length > 0 && !supported.includes(Math.round(durationSec))) {
      warnings.push({
        code: "duration_mismatch",
        severity: "warning",
        message: `Cảnh dài ${durationSec}s nhưng model ${modelOption.label} hỗ trợ các mốc ${supported.join("/")}s.`,
      });
    } else if (durationSec < modelOption.minDurationSec || durationSec > modelOption.maxDurationSec) {
      warnings.push({
        code: "duration_out_of_range",
        severity: "warning",
        message: `Cảnh dài ${durationSec}s nằm ngoài khoảng ${modelOption.minDurationSec}–${modelOption.maxDurationSec}s của ${modelOption.label}.`,
      });
    }
  }

  if (aiDrama && mediaGeneration.videoUseSceneImageReference && !flowFramesMode) {
    const savedRef = asRecord(scene.videoReferenceImage || scene.video_reference_image);
    const mediaRef = asRecord(scene.media);
    const activeRef = (savedRef?.kind === "image" ? savedRef : undefined) || (mediaRef?.kind === "image" ? mediaRef : undefined);
    if (activeRef && activeRef.sceneImageLayout !== "single") {
      warnings.push({
        code: "storyboard_grid_risk",
        severity: "warning",
        message: "Đang gửi ảnh storyboard 2×2 (4 ô) làm khung tham chiếu. Nếu model hay bị lộ đường kẻ lưới hoặc chia ô, hãy chuyển sang Ảnh cảnh 1 ảnh hoặc lấy frame cuối video cảnh trước.",
      });
    }
  }

  const promptMaxLength = modelOption?.promptMaxLength;
  if (promptPreviewLength && promptMaxLength && promptPreviewLength > promptMaxLength) {
    warnings.push({
      code: "prompt_overflow",
      severity: "warning",
      message: `Prompt dài ${promptPreviewLength.toLocaleString("vi-VN")} ký tự, vượt trần ${promptMaxLength.toLocaleString("vi-VN")} của model (sẽ tự nén ưu tiên).`,
    });
  }

  // Dialogue quality checks (prevents stretched/long/special-char repetition & misreads).
  const dialogueSegments = readDialogueSegments(scene, characters);
  if (dialogueSegments.length) {
    const pacing = validateDialoguePacing(scene, durationSec);
    const hasCjk = (value: string) => /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u.test(value);
    const longCues: number[] = [];
    const stretchedCues: number[] = [];
    const tooFastCues: number[] = [];
    const riskSummary = new Set<string>();
    dialogueSegments.forEach((cue, idx) => {
      const words = cue.text.trim().split(/\s+/u).filter(Boolean).length;
      if (!hasCjk(cue.text) && words > MAX_RECOMMENDED_CUE_WORDS) {
        longCues.push(idx + 1);
      }
      const startSec = Math.max(0, cue.startMs / 1000);
      const endSec = cue.endMs !== undefined && cue.endMs > cue.startMs
        ? cue.endMs / 1000
        : startSec + estimateDialogueDurationMs(cue.text) / 1000;
      const cueDurationSec = Math.max(0.1, endSec - startSec);
      if (cueDurationSec >= 2.5 && !hasCjk(cue.text) && words / cueDurationSec < 2.0) {
        stretchedCues.push(idx + 1);
      }
      const speechRate = evaluateDialogueSpeechRate(cue.text, cueDurationSec, language);
      if (speechRate.isOverLimit) {
        tooFastCues.push(idx + 1);
      }
      for (const risk of detectDialogueSpokenRisks(cue.text, language)) {
        riskSummary.add(risk);
      }
    });
    if (longCues.length) {
      warnings.push({
        code: "dialogue_long_cue",
        severity: "warning",
        message: `Câu ${longCues.join(", ")} dài trên ${MAX_RECOMMENDED_CUE_WORDS} từ; model video dễ đọc lặp hoặc quên vế sau. Bấm "Tối ưu thoại" để tách gọn.`,
      });
    }
    if (stretchedCues.length) {
      warnings.push({
        code: "dialogue_stretched_cue",
        severity: "warning",
        message: `Câu ${stretchedCues.join(", ")} có khung thời gian quá rộng (< 2 từ/giây), dễ bị model đọc lặp từ cuối. Bấm "Tối ưu thoại" để co khung.`,
      });
    }
    if (tooFastCues.length) {
      warnings.push({
        code: "dialogue_too_fast",
        severity: "warning",
        message: `Câu ${tooFastCues.join(", ")} có tốc độ đọc vượt ngưỡng an toàn (dễ nuốt/sai từ). Hãy nới timecode hoặc rút gọn lời thoại.`,
      });
    }
    if (pacing.trailingSilenceSec !== undefined && pacing.trailingSilenceSec < 0.45) {
      warnings.push({
        code: "dialogue_tail_tight",
        severity: "warning",
        message: `Câu cuối sát mép hết cảnh (còn ${Math.max(0, pacing.trailingSilenceSec).toFixed(2)}s); nên chừa ≥ 0.5s để tránh đọc lặp câu cuối.`,
      });
    }
    if (riskSummary.size) {
      warnings.push({
        code: "dialogue_special_chars",
        severity: "warning",
        message: `Thoại chứa ${[...riskSummary].join(", ")} (khi gửi API sẽ tự chuyển sang dạng dễ đọc, nhưng nên kiểm tra kỹ hoặc bấm "Tối ưu thoại").`,
      });
    }
  }

  void isFlowImageModel;
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    referenceCount,
    referenceLimit,
    breakdown,
    durationSec,
    ...(promptPreviewLength !== undefined ? { promptLength: promptPreviewLength } : {}),
    ...(promptMaxLength !== undefined ? { promptMaxLength } : {}),
  };
}
