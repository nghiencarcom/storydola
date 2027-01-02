import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { headers } from "next/headers";
import { MAX_SCENE_DURATION_SEC, normalizeProjectChunkSize, type Activity, type CreateProjectInput, type DurationMode, type ProjectChunk, type RenderState, type ScriptFormat, type ScriptMode, type StoryAIData, type StoryProject, type UpdateProjectInput } from "./project-types";
import { isRemakeProject, NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID, resolveMediaGenerationSettings } from "./media-generation-settings";
import { isFlowStoryOnlyPreset } from "./story-presets";
import { getManualScriptMetrics } from "./script-utils";
import { continuityContextFromOutput } from "./story-context";
import { DEFAULT_IMAGE_STYLE, DEFAULT_VISUAL_STYLE, normalizeProjectStyleSettings } from "./visual-styles";
import { DEFAULT_CONTENT_GENRE, DEFAULT_STORY_SETTING, normalizeContentGenre, normalizeSecondaryGenres, normalizeStorySetting } from "./content-genres";
import { DATA_DIR, resolveStoredDataPath } from "./data-directory";
import { resolveLocalDefaultUser } from "./local-user";

const DATA_FILE = path.join(DATA_DIR, "storyai.json");
const OUTPUT_DIR = path.join(DATA_DIR, "outputs");
const EMPTY_DATA: StoryAIData = { projects: [], activities: [] };
let mutationQueue: Promise<unknown> = Promise.resolve();
let partitionedWorkspaceSeen = false;
let workspaceFileCache: {
  version: string;
  data: StoredWorkspaceFile | (StoryAIData & { legacyDataOwnerId?: string });
} | undefined;
let workspaceReadInFlight: Promise<StoredWorkspaceFile | (StoryAIData & { legacyDataOwnerId?: string })> | undefined;

function normalizeProjectAspectRatio(value: unknown) {
  const ratio = typeof value === "string" ? value.trim() : "";
  return /^\d{1,3}:\d{1,3}$/.test(ratio) && ratio.split(":").every((part) => Number(part) > 0) ? ratio : "16:9";
}

type StoredWorkspaceFile = {
  version: 2;
  legacyDataOwnerId?: string;
  userData: Record<string, StoryAIData>;
};

function normalizeWorkspaceData(value: unknown): StoryAIData {
  const parsed = value && typeof value === "object" ? value as Partial<StoryAIData> : {};
  const projects = Array.isArray(parsed.projects) ? parsed.projects : [];
  return {
    projects: projects.map((project) => {
      const styles = normalizeProjectStyleSettings(project.visualStyle, project.imageStyle);
      const legacyAnime = project.contentGenre === "anime";
      const contentGenre = normalizeContentGenre(project.contentGenre);
      return {
        ...project,
        aspectRatio: normalizeProjectAspectRatio(project.aspectRatio),
        contentGenre,
        secondaryGenres: normalizeSecondaryGenres(project.secondaryGenres, contentGenre),
        storySetting: normalizeStorySetting(project.storySetting || DEFAULT_STORY_SETTING),
        settingNotes: typeof project.settingNotes === "string" ? project.settingNotes : "",
        ...styles,
        imageStyle: legacyAnime && (!project.imageStyle || project.imageStyle === DEFAULT_IMAGE_STYLE) ? "2D anime" : styles.imageStyle,
        mediaGeneration: resolveMediaGenerationSettings({
          ...project.mediaGeneration,
          ...(isFlowStoryOnlyPreset(project.presetId) ? { flowReferenceMode: "ingredients" as const } : {}),
        }, { remake: isRemakeProject(project) }),
      };
    }),
    activities: Array.isArray(parsed.activities) ? parsed.activities : [],
  };
}

function workspaceFileVersion(info: { ino: number; mtimeMs: number; size: number }) {
  return `${info.ino}:${info.mtimeMs}:${info.size}`;
}

async function loadWorkspaceFileFromDisk(version: string): Promise<StoredWorkspaceFile | (StoryAIData & { legacyDataOwnerId?: string })> {
  try {
    const raw = await readFile(DATA_FILE, "utf8");
    const stored = JSON.parse(raw) as StoredWorkspaceFile | (StoryAIData & { legacyDataOwnerId?: string });
    partitionedWorkspaceSeen = isPartitionedFile(stored);
    workspaceFileCache = { version, data: stored };
    return stored;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new Error("STORYAI_DATA_FILE_CORRUPT: Workspace data could not be read safely.", { cause });
    }
    await mkdir(DATA_DIR, { recursive: true });
    return { version: 2 as const, userData: {} };
  }
}

async function readWorkspaceFile(): Promise<StoredWorkspaceFile | (StoryAIData & { legacyDataOwnerId?: string })> {
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(DATA_FILE);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new Error("STORYAI_DATA_FILE_CORRUPT: Workspace data could not be read safely.", { cause });
    }
    await mkdir(DATA_DIR, { recursive: true });
    return { version: 2 as const, userData: {} };
  }
  const version = workspaceFileVersion(info);
  if (workspaceFileCache?.version === version) return workspaceFileCache.data;
  if (workspaceReadInFlight) return workspaceReadInFlight;
  const pending = loadWorkspaceFileFromDisk(version).finally(() => {
    if (workspaceReadInFlight === pending) workspaceReadInFlight = undefined;
  });
  workspaceReadInFlight = pending;
  return pending;
}

async function writeWorkspaceFile(value: StoredWorkspaceFile | (StoryAIData & { legacyDataOwnerId?: string })) {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const temporaryPath = path.join(DATA_DIR, `.storyai.json.${randomUUID()}.tmp`);
  await writeFile(temporaryPath, JSON.stringify(value), { flag: "wx", mode: 0o600 });
  await chmod(temporaryPath, 0o600);
  await rename(temporaryPath, DATA_FILE);
  await chmod(DATA_FILE, 0o600);
  const info = await stat(DATA_FILE).catch(() => null);
  workspaceFileCache = info ? { version: workspaceFileVersion(info), data: value } : undefined;
  partitionedWorkspaceSeen = isPartitionedFile(value);
}

function isPartitionedFile(value: StoredWorkspaceFile | (StoryAIData & { legacyDataOwnerId?: string })): value is StoredWorkspaceFile {
  return (value as StoredWorkspaceFile).version === 2 && Boolean((value as StoredWorkspaceFile).userData);
}

async function readUserPartition(userId: string): Promise<StoryAIData> {
  const stored = await readWorkspaceFile();
  if (isPartitionedFile(stored)) return normalizeWorkspaceData(structuredClone(stored.userData[userId] || EMPTY_DATA));
  if (stored.legacyDataOwnerId === userId) return normalizeWorkspaceData(structuredClone(stored));
  return structuredClone(EMPTY_DATA);
}

export async function readDataForUser(userId: string): Promise<StoryAIData> {
  return readUserPartition(userId);
}

async function currentUserId() {
  const userId = (await headers()).get("x-storyai-user-id")?.trim();
  return userId || resolveLocalDefaultUser().id;
}

// Media reads share an immutable, file-versioned snapshot, without copying the activity log.
let mediaSnapshot: { version: string; pending: Promise<StoredWorkspaceFile | (StoryAIData & { legacyDataOwnerId?: string })> } | undefined;

export async function readProjectForMedia(slug: string): Promise<StoryProject | undefined> {
  const userId = await currentUserId();
  const info = await stat(DATA_FILE);
  const version = `${info.ino}:${info.mtimeMs}:${info.size}`;
  if (!mediaSnapshot || mediaSnapshot.version !== version) {
    const pending = readWorkspaceFile();
    const entry = { version, pending };
    mediaSnapshot = entry;
    pending.catch(() => { if (mediaSnapshot === entry) mediaSnapshot = undefined; });
  }
  const stored = await mediaSnapshot.pending;
  const partition = isPartitionedFile(stored) ? stored.userData[userId] : stored.legacyDataOwnerId === userId ? stored : undefined;
  const project = partition?.projects.find((item) => item.slug === slug);
  return project ? structuredClone(project) : undefined;
}

export async function readData(): Promise<StoryAIData> {
  const userId = await currentUserId();
  await claimLegacyWorkspace(userId);
  return readUserPartition(userId);
}

/** Assigns the pre-account workspace to the first authenticated MaiVideo user. */
export async function claimLegacyWorkspace(userId: string) {
  // A partitioned workspace needs no legacy migration or wait for unrelated writes.
  if (partitionedWorkspaceSeen) return;
  mutationQueue = mutationQueue.catch(() => undefined).then(async () => {
    const stored = await readWorkspaceFile();
    if (isPartitionedFile(stored)) {
      partitionedWorkspaceSeen = true;
      return;
    }
    const legacyData = normalizeWorkspaceData(structuredClone(stored));
    const next: StoredWorkspaceFile = {
      version: 2,
      legacyDataOwnerId: userId,
      userData: { [userId]: legacyData },
    };
    await writeWorkspaceFile(next);
  });
  await mutationQueue;
}

type PendingMutation = {
  userId: string;
  mutator: (data: StoryAIData) => Promise<unknown> | unknown;
  coalesce: boolean;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
};

const pendingMutations: PendingMutation[] = [];
let flushScheduled = false;

async function runSingleMutation(entry: PendingMutation) {
  try {
    const stored = await readWorkspaceFile();
    const rawUserData = isPartitionedFile(stored) ? stored.userData[entry.userId] || EMPTY_DATA : stored.legacyDataOwnerId === entry.userId ? stored : EMPTY_DATA;
    const data = normalizeWorkspaceData(structuredClone(rawUserData));
    const value = await entry.mutator(data);
    const current: StoredWorkspaceFile = isPartitionedFile(stored)
      ? { ...stored, userData: { ...stored.userData, [entry.userId]: data } }
      : { version: 2 as const, legacyDataOwnerId: stored.legacyDataOwnerId, userData: { [entry.userId]: data } };
    await writeWorkspaceFile(current);
    entry.resolve(value);
  } catch (cause) {
    entry.reject(cause);
  }
}

async function runCoalescedMutations(entries: PendingMutation[]) {
  let stored: StoredWorkspaceFile | (StoryAIData & { legacyDataOwnerId?: string });
  try {
    stored = await readWorkspaceFile();
  } catch (cause) {
    for (const entry of entries) entry.reject(cause);
    return;
  }

  const workingPartitions = new Map<string, StoryAIData>();
  const outcomes: Array<{ entry: PendingMutation; ok: true; value: unknown } | { entry: PendingMutation; ok: false; error: unknown }> = [];
  const succeededUsers = new Set<string>();

  for (const entry of entries) {
    try {
      let userData = workingPartitions.get(entry.userId);
      if (!userData) {
        const rawUserData = isPartitionedFile(stored)
          ? stored.userData[entry.userId] || EMPTY_DATA
          : stored.legacyDataOwnerId === entry.userId ? stored : EMPTY_DATA;
        userData = normalizeWorkspaceData(structuredClone(rawUserData));
        workingPartitions.set(entry.userId, userData);
      }
      const value = await entry.mutator(userData);
      succeededUsers.add(entry.userId);
      outcomes.push({ entry, ok: true, value });
    } catch (cause) {
      outcomes.push({ entry, ok: false, error: cause });
    }
  }

  if (succeededUsers.size > 0) {
    const updatedUserData: Record<string, StoryAIData> = isPartitionedFile(stored)
      ? { ...stored.userData }
      : {};
    for (const uid of succeededUsers) {
      const partition = workingPartitions.get(uid);
      if (partition) updatedUserData[uid] = partition;
    }
    const current: StoredWorkspaceFile = {
      version: 2 as const,
      ...(stored.legacyDataOwnerId ? { legacyDataOwnerId: stored.legacyDataOwnerId } : {}),
      userData: updatedUserData,
    };
    try {
      await writeWorkspaceFile(current);
    } catch (cause) {
      for (const outcome of outcomes) {
        outcome.entry.reject(outcome.ok ? cause : outcome.error);
      }
      return;
    }
  }

  for (const outcome of outcomes) {
    if (outcome.ok) outcome.entry.resolve(outcome.value);
    else outcome.entry.reject(outcome.error);
  }
}

async function flushPendingMutations() {
  flushScheduled = false;
  while (pendingMutations.length > 0) {
    const head = pendingMutations[0];
    if (!head.coalesce) {
      pendingMutations.shift();
      await runSingleMutation(head);
      continue;
    }
    let batchEnd = 1;
    while (batchEnd < pendingMutations.length && pendingMutations[batchEnd].coalesce) {
      batchEnd += 1;
    }
    const batch = pendingMutations.splice(0, batchEnd);
    if (batch.length === 1) {
      await runSingleMutation(batch[0]);
    } else {
      await runCoalescedMutations(batch);
    }
  }
}

function scheduleMutationFlush() {
  if (flushScheduled) return;
  flushScheduled = true;
  mutationQueue = mutationQueue.catch(() => undefined).then(() => flushPendingMutations());
}

/**
 * Serializes per-workspace mutations. When `options.coalesce` is true, consecutive
 * coalesced mutators share one read/write cycle; coalesced mutators should not
 * throw after mutating `data` in place.
 */
export async function updateDataForUser<T>(
  userId: string,
  mutator: (data: StoryAIData) => Promise<T> | T,
  options?: { coalesce?: boolean },
): Promise<T> {
  await claimLegacyWorkspace(userId);
  return new Promise<T>((resolve, reject) => {
    pendingMutations.push({
      userId,
      mutator,
      coalesce: options?.coalesce === true,
      resolve: resolve as (value: unknown) => void,
      reject,
    });
    scheduleMutationFlush();
  });
}

export async function updateData<T>(mutator: (data: StoryAIData) => Promise<T> | T): Promise<T> {
  return updateDataForUser(await currentUserId(), mutator);
}

export function now() {
  return new Date().toISOString();
}

export function markRenderStale(render?: RenderState): RenderState | undefined {
  if (!render) return render;
  const hasArtifact = Boolean(render.outputPath || render.manifestPath || render.subtitlePath)
    || Object.values(render.localizedRenders || {}).some((localized) => Boolean(localized.outputPath || localized.manifestPath || localized.subtitlePath || localized.status === "running"));
  if (!hasArtifact && render.status !== "running") return render;
  const localizedRenders = render.localizedRenders
    ? Object.fromEntries(Object.entries(render.localizedRenders).map(([language, localized]) => [language, markRenderStale(localized)])) as Record<string, RenderState>
    : undefined;
  return { ...render, status: render.status === "running" ? "running" : "idle", stale: true, ...(localizedRenders ? { localizedRenders } : {}), updatedAt: now() };
}

export function markLocalizedRendersStale(render?: RenderState): RenderState | undefined {
  if (!render?.localizedRenders) return render;
  return {
    ...render,
    localizedRenders: Object.fromEntries(Object.entries(render.localizedRenders).map(([language, localized]) => [language, markRenderStale(localized)])) as Record<string, RenderState>,
  };
}

export function calculateScenes(durationMinutes: number, sceneDurationSec = 15) {
  const boundedSceneDuration = Math.min(MAX_SCENE_DURATION_SEC, Math.max(1, Number(sceneDurationSec) || MAX_SCENE_DURATION_SEC));
  return Math.max(1, Math.ceil((durationMinutes * 60) / boundedSceneDuration));
}

export function createChunks(totalScenes: number, chunkSize: number): ProjectChunk[] {
  const timestamp = now();
  return Array.from({ length: Math.ceil(totalScenes / chunkSize) }, (_, index) => {
    const sceneStart = index * chunkSize + 1;
    const sceneEnd = Math.min(totalScenes, sceneStart + chunkSize - 1);
    return { id: `A${String(index + 1).padStart(2, "0")}`, sceneStart, sceneEnd, generatedScenes: 0, status: "queued", updatedAt: timestamp };
  });
}

export function makeActivity(input: Omit<Activity, "id" | "createdAt">): Activity {
  return { ...input, id: `activity-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, createdAt: now() };
}

function resolveProjectTiming(input: {
  scriptMode?: ScriptMode;
  scriptFormat?: ScriptFormat;
  durationMode?: DurationMode;
  durationMinutes?: number;
  sourceText?: string;
  presetId?: StoryProject["presetId"];
}) {
  const scriptMode = input.scriptMode || "ai";
  const requestedMinutes = Math.max(1, Number(input.durationMinutes) || 60);
  const durationMode = scriptMode === "manual"
    ? input.durationMode || "auto"
    : "manual";
  const requestedSeconds = requestedMinutes * 60;

  // AI Drama sourceText stores a series bible and episode outline, not a spoken
  // transcript. Counting those words as narration inflates the requested runtime.
  if (scriptMode === "manual" && input.presetId !== "ai-drama" && input.sourceText?.trim()) {
    const metrics = getManualScriptMetrics({
      text: input.sourceText,
      format: input.scriptFormat || "plain_text",
      durationMode,
      targetDurationSeconds: requestedSeconds,
    });
    if (metrics.durationSeconds > 0) {
      return {
        durationMode,
        durationMinutes: Number((metrics.durationSeconds / 60).toFixed(3)),
        durationSeconds: metrics.durationSeconds,
        totalScenes: metrics.sceneCount,
      };
    }
  }

  return {
    durationMode,
    durationMinutes: requestedMinutes,
    durationSeconds: requestedSeconds,
    totalScenes: calculateScenes(requestedMinutes, MAX_SCENE_DURATION_SEC),
  };
}

export function makeProject(input: CreateProjectInput, slug: string): StoryProject {
  const timing = resolveProjectTiming({ ...input, presetId: input.presetId });
  const { deferSourceIngest: _deferSourceIngest, ...projectInput } = input;
  const chunkSize = normalizeProjectChunkSize(input.chunkSize);
  return {
    ...projectInput,
    id: `project-${randomUUID()}`,
    slug,
    title: input.title.trim(),
    sourceUrl: input.sourceUrl?.trim() || "",
    sourceText: input.sourceText?.trim() || "",
    sourceStatus: input.sourceText?.trim() ? "ready" : "missing",
    scriptMode: input.scriptMode || "ai",
    scriptFormat: input.scriptFormat || "plain_text",
    durationMode: timing.durationMode,
    durationSeconds: timing.durationSeconds,
    durationMinutes: timing.durationMinutes,
    sceneDurationSec: MAX_SCENE_DURATION_SEC,
    chunkSize,
    mediaSource: input.presetId === "ai-drama" ? "maivideo-video" : input.mediaSource || "stock-mixed",
    mediaGeneration: resolveMediaGenerationSettings({
      // New AI Drama projects default to Nov AI unless a video model was chosen explicitly (API/agent creation).
      ...(input.presetId === "ai-drama" && !input.remakeJobId && !input.mediaGeneration?.videoProvider && !input.mediaGeneration?.videoModel
        ? { videoProvider: "novai" as const, videoModel: NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID }
        : {}),
      ...input.mediaGeneration,
      ...(isFlowStoryOnlyPreset(input.presetId) ? { flowReferenceMode: "ingredients" as const } : {}),
    }, { remake: isRemakeProject({ slug, remakeJobId: input.remakeJobId }) }),
    voiceProvider: input.voiceProvider || "omnivoice",
    voiceId: input.voiceId || "",
    voiceName: input.voiceName || "",
    voiceLanguage: input.voiceLanguage || input.language || "vi",
    contentGenre: normalizeContentGenre(input.contentGenre || DEFAULT_CONTENT_GENRE),
    secondaryGenres: normalizeSecondaryGenres(input.secondaryGenres, input.contentGenre),
    storySetting: normalizeStorySetting(input.storySetting || DEFAULT_STORY_SETTING),
    settingNotes: input.settingNotes?.trim() || "",
    visualStyle: input.visualStyle || DEFAULT_VISUAL_STYLE,
    imageStyle: input.imageStyle || DEFAULT_IMAGE_STYLE,
    scriptProvider: "Code Agent CLI",
    scriptModel: "Code Agent CLI",
    status: "draft",
    totalScenes: timing.totalScenes,
    completedScenes: 0,
    totalChunks: Math.ceil(timing.totalScenes / chunkSize),
    completedChunks: 0,
    reviewCount: 0,
    aiReviewCount: 0,
    videoQueue: { status: "idle", concurrency: 20, jobs: [], updatedAt: now() },
    render: { status: "idle", updatedAt: now() },
    chunks: createChunks(timing.totalScenes, chunkSize),
    characters: [],
    locations: [],
    createdAt: now(),
    updatedAt: now(),
  };
}

export function updateProjectRecord(project: StoryProject, patch: UpdateProjectInput): StoryProject {
  const shouldForceDramaVideoSource = project.presetId === "ai-drama" && patch.mediaSource !== undefined;
  const next = {
    ...project,
    ...patch,
    presetId: project.presetId,
    ...(shouldForceDramaVideoSource ? { mediaSource: "maivideo-video" as const } : {}),
    ...(patch.mediaGeneration ? {
      mediaGeneration: resolveMediaGenerationSettings({
        ...project.mediaGeneration,
        ...patch.mediaGeneration,
        ...(isFlowStoryOnlyPreset(project.presetId) ? { flowReferenceMode: "ingredients" as const } : {}),
      }, { remake: isRemakeProject(project) }),
    } : {}),
  };
  const durationChanged = patch.durationMinutes !== undefined && patch.durationMinutes !== project.durationMinutes;
  const chunkSizeChanged = patch.chunkSize !== undefined && normalizeProjectChunkSize(patch.chunkSize) !== project.chunkSize;
  const sourceUrlChanged = patch.sourceUrl !== undefined && patch.sourceUrl.trim() !== project.sourceUrl.trim();
  if (sourceUrlChanged && (patch.sourceText === undefined || patch.sourceText.trim() === project.sourceText.trim())) next.sourceText = "";
  const sourceChanged = (patch.sourceText !== undefined && patch.sourceText.trim() !== project.sourceText.trim()) || sourceUrlChanged;
  const dramaPlanChanged = patch.dramaPlan !== undefined && JSON.stringify(patch.dramaPlan) !== JSON.stringify(project.dramaPlan);
  const hasChunkOutputs = project.chunks.some((chunk) => Boolean(chunk.outputPath));
  if (sourceChanged) {
    const versions = [...(project.scriptStudio?.versions || [])];
    if ((project.scriptMode || "ai") === "manual" && project.sourceText.trim() && !versions.some((version) => version.sourceText === project.sourceText)) {
      versions.push({
        id: `script-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        label: `Bản trước chỉnh sửa · ${new Date().toLocaleString("vi-VN")}`,
        sourceText: project.sourceText,
        scriptFormat: project.scriptFormat || "plain_text",
        durationMode: project.durationMode || "auto",
        durationMinutes: project.durationMinutes,
        createdAt: now(),
      });
    }
    next.scriptStudio = {
      ...project.scriptStudio,
      analysis: undefined,
      draftText: undefined,
      draftBaseHash: undefined,
      draftUpdatedAt: undefined,
      versions,
    };
  }
  const presetChanged = next.presetId !== project.presetId;
  const nonPresetFormatChanged = ["language", "contentGenre", "storySetting", "settingNotes", "visualStyle", "imageStyle", "aspectRatio"].some((key) => {
    const field = key as keyof UpdateProjectInput;
    return next[field] !== project[field];
  });
  const secondaryGenresChanged = JSON.stringify(next.secondaryGenres || []) !== JSON.stringify(project.secondaryGenres || []);
  const mediaSourceChanged = next.mediaSource !== project.mediaSource;
  const formatChanged = presetChanged || nonPresetFormatChanged || mediaSourceChanged || secondaryGenresChanged;
  const scriptConfigChanged = ["scriptMode", "scriptFormat", "durationMode"].some((key) => {
    const field = key as keyof UpdateProjectInput;
    return patch[field] !== undefined && patch[field] !== project[field];
  });
  const shouldRebuildTimeline = durationChanged
    || chunkSizeChanged
    || sourceChanged
    || scriptConfigChanged
    || (!hasChunkOutputs && (dramaPlanChanged || formatChanged));
  if (shouldRebuildTimeline) {
    const timing = resolveProjectTiming({
      scriptMode: next.scriptMode,
      scriptFormat: next.scriptFormat,
      durationMode: next.durationMode,
      durationMinutes: next.durationMinutes,
      sourceText: next.sourceText,
      presetId: next.presetId,
    });
    next.durationMode = timing.durationMode;
    next.durationMinutes = timing.durationMinutes;
    next.durationSeconds = timing.durationSeconds;
    const totalScenes = timing.totalScenes;
    const chunkSize = normalizeProjectChunkSize(next.chunkSize);
    next.totalScenes = totalScenes;
    next.chunkSize = chunkSize;
    next.totalChunks = Math.ceil(totalScenes / chunkSize);
    next.completedScenes = 0;
    next.completedChunks = 0;
    next.reviewCount = 0;
    next.aiReviewCount = 0;
    next.continuityQa = undefined;
    next.videoQueue = { status: "idle", concurrency: 20, jobs: [], updatedAt: now() };
    next.render = { status: "idle", updatedAt: now() };
    next.chunks = createChunks(totalScenes, chunkSize);
    next.status = "draft";
  } else if (hasChunkOutputs && (dramaPlanChanged || formatChanged)) {
    next.render = markRenderStale(project.render);
  }
  if (shouldRebuildTimeline && (sourceChanged || dramaPlanChanged || formatChanged)) next.continuityContext = undefined;
  next.sourceStatus = next.sourceText?.trim() ? "ready" : "missing";
  next.updatedAt = now();
  return next;
}

export async function saveChunkOutput(slug: string, chunkId: string, payload: unknown) {
  const outputDir = path.join(OUTPUT_DIR, slug);
  await mkdir(outputDir, { recursive: true });
  const outputPath = path.join(outputDir, `${chunkId}.json`);
  await writeFile(outputPath, JSON.stringify(payload, null, 2));
  return path.relative(process.cwd(), outputPath);
}

export async function readChunkOutput(chunk: ProjectChunk): Promise<unknown | undefined> {
  if (!chunk.outputPath) return undefined;
  const outputRoot = path.resolve(OUTPUT_DIR);
  const outputPath = resolveStoredDataPath(chunk.outputPath) || path.resolve(process.cwd(), chunk.outputPath);
  if (outputPath !== outputRoot && !outputPath.startsWith(`${outputRoot}${path.sep}`)) return undefined;
  try {
    return JSON.parse(await readFile(outputPath, "utf8")) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Find the most recent completed chunk immediately before the target and
 * recover its hand-off. This also lets projects created before continuity was
 * added resume from the context embedded in their saved chunk output.
 */
export async function getPreviousContinuityContext(project: StoryProject, targetChunk: ProjectChunk) {
  const previousChunk = project.chunks
    .filter((item) => item.status === "completed" && item.sceneEnd < targetChunk.sceneStart)
    .sort((left, right) => right.sceneEnd - left.sceneEnd)[0];
  if (!previousChunk) return undefined;

  if (project.continuityContext?.chunkId === previousChunk.id) return project.continuityContext;

  const payload = await readChunkOutput(previousChunk);
  return payload === undefined ? undefined : continuityContextFromOutput({
    payload,
    chunkId: previousChunk.id,
    sceneEnd: previousChunk.sceneEnd,
  });
}

export function getProjectOrThrow(data: StoryAIData, slug: string) {
  const project = data.projects.find((item) => item.slug === slug);
  if (!project) throw new Error("PROJECT_NOT_FOUND");
  return project;
}
