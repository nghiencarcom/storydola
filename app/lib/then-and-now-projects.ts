export type ThenAndNowProjectWorkflowId = "then-and-now" | "then-and-now-2";

export type ThenAndNowProjectSummary = {
  sourceCount: number;
  referenceCount: number;
  pairCount: number;
  readyImageCount: number;
  readyVideoCount: number;
  activeJobCount: number;
  imageModel: string;
  videoModel: string;
};

export type ThenAndNowProjectRecord = {
  id: string;
  name: string;
  workflowId: ThenAndNowProjectWorkflowId;
  storageKey: string;
  databaseName: string;
  createdAt: string;
  updatedAt: string;
  isLegacy?: boolean;
  summary: ThenAndNowProjectSummary;
};

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const WORKFLOW_FILES_STORE = "files";

const LEGACY_STORAGE_KEYS: Record<ThenAndNowProjectWorkflowId, string> = {
  "then-and-now": "storyai:then-and-now:v1",
  "then-and-now-2": "storyai:then-and-now-2:v1",
};

const LEGACY_DATABASE_NAMES: Record<ThenAndNowProjectWorkflowId, string> = {
  "then-and-now": "storyai-then-and-now",
  "then-and-now-2": "storyai-then-and-now-2",
};

const PROJECT_INDEX_PREFIX: Record<ThenAndNowProjectWorkflowId, string> = {
  "then-and-now": "storyai:then-and-now:projects:v1",
  "then-and-now-2": "storyai:then-and-now-2:projects:v1",
};

const WORKFLOW_LABELS: Record<ThenAndNowProjectWorkflowId, string> = {
  "then-and-now": "Then And Now",
  "then-and-now-2": "Then And Now 2",
};

const ACTIVE_STATUS_SET = new Set(["queued", "running", "pending", "processing", "submitting"]);
const NON_READY_STATUS_SET = new Set(["idle", "error", "failed", "canceled", "cancelled"]);
const DELETE_DATABASE_TIMEOUT_MS = 2_000;

const workflowDatabasePromises = new Map<string, Promise<IDBDatabase>>();

/** Opens or reuses a workflow IndexedDB database handle for storing local browser blobs. */
export function openWorkflowDatabase(databaseName = LEGACY_DATABASE_NAMES["then-and-now"]): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Trình duyệt không hỗ trợ lưu file workflow."));
  }
  const existing = workflowDatabasePromises.get(databaseName);
  if (existing) return existing;

  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(WORKFLOW_FILES_STORE)) {
        request.result.createObjectStore(WORKFLOW_FILES_STORE);
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        if (workflowDatabasePromises.get(databaseName) === promise) {
          workflowDatabasePromises.delete(databaseName);
        }
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error || new Error("Không mở được kho file workflow."));
  }).catch((error: unknown) => {
    workflowDatabasePromises.delete(databaseName);
    throw error;
  });
  workflowDatabasePromises.set(databaseName, promise);
  return promise;
}

/** Reads a file or blob stored under `key` in the specified workflow database. */
export function getWorkflowFile(key: string, databaseName: string): Promise<Blob | File | null> {
  return openWorkflowDatabase(databaseName).then((database) => new Promise((resolve, reject) => {
    const request = database.transaction(WORKFLOW_FILES_STORE, "readonly").objectStore(WORKFLOW_FILES_STORE).get(key);
    request.onsuccess = () => resolve((request.result as Blob | File | undefined) || null);
    request.onerror = () => reject(request.error || new Error("Không đọc được file workflow."));
  }));
}

/** Writes a file or blob under `key` into the specified workflow database. */
export function putWorkflowFile(key: string, file: Blob, databaseName: string): Promise<void> {
  return openWorkflowDatabase(databaseName).then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(WORKFLOW_FILES_STORE, "readwrite");
    transaction.objectStore(WORKFLOW_FILES_STORE).put(file, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Không lưu được file workflow."));
    transaction.onabort = () => reject(transaction.error || new Error("Không lưu được file workflow."));
  }));
}

/** Removes obsolete file keys from the specified workflow database. */
export function deleteWorkflowFiles(keys: string[], databaseName: string): Promise<void> {
  if (!keys.length) return Promise.resolve();
  return openWorkflowDatabase(databaseName).then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(WORKFLOW_FILES_STORE, "readwrite");
    const store = transaction.objectStore(WORKFLOW_FILES_STORE);
    keys.forEach((key) => store.delete(key));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Không dọn được file workflow đã xoá."));
    transaction.onabort = () => reject(transaction.error || new Error("Không dọn được file workflow đã xoá."));
  }));
}

/** Lists all stored keys in the specified workflow database. */
export function listWorkflowFileKeys(databaseName: string): Promise<string[]> {
  return openWorkflowDatabase(databaseName).then((database) => new Promise((resolve, reject) => {
    const request = database.transaction(WORKFLOW_FILES_STORE, "readonly").objectStore(WORKFLOW_FILES_STORE).getAllKeys();
    request.onsuccess = () => resolve((request.result || []).map((item) => String(item)));
    request.onerror = () => reject(request.error || new Error("Không đọc được danh sách file workflow."));
  }));
}

/** Closes any cached IndexedDB connection so database deletion is not blocked. */
export async function closeWorkflowDatabase(databaseName: string): Promise<void> {
  const existing = workflowDatabasePromises.get(databaseName);
  workflowDatabasePromises.delete(databaseName);
  if (!existing) return;
  try {
    const database = await existing;
    database.close();
  } catch {
    // Ignore errors on already-failed database handles.
  }
}

/** Closes open connections and deletes the IndexedDB database for a deleted project. */
export async function deleteWorkflowDatabase(databaseName: string): Promise<void> {
  await closeWorkflowDatabase(databaseName);
  if (typeof indexedDB === "undefined") return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(finish, DELETE_DATABASE_TIMEOUT_MS);
    try {
      const request = indexedDB.deleteDatabase(databaseName);
      request.onsuccess = () => {
        clearTimeout(timer);
        finish();
      };
      request.onerror = () => {
        clearTimeout(timer);
        finish();
      };
      request.onblocked = () => {
        // Wait up to DELETE_DATABASE_TIMEOUT_MS for browser to release handles.
      };
    } catch {
      clearTimeout(timer);
      finish();
    }
  });
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage) return storage;
  if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  return null;
}

function normalizeUserScope(userScope?: string): string {
  const cleaned = String(userScope || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return cleaned || "guest";
}

/** Returns the localStorage key holding the project index for a workflow and user. */
export function getProjectIndexStorageKey(workflowId: ThenAndNowProjectWorkflowId, userScope?: string): string {
  return `${PROJECT_INDEX_PREFIX[workflowId]}:${normalizeUserScope(userScope)}`;
}

/** Returns the legacy pre-project storageKey and databaseName for a workflow and user. */
export function getLegacyWorkflowKeys(
  workflowId: ThenAndNowProjectWorkflowId,
  userScope?: string,
): { storageKey: string; databaseName: string } {
  const scope = normalizeUserScope(userScope);
  return {
    storageKey: `${LEGACY_STORAGE_KEYS[workflowId]}:${scope}`,
    databaseName: `${LEGACY_DATABASE_NAMES[workflowId]}-${scope}`,
  };
}

/** Builds isolated per-project localStorage and IndexedDB identifiers. */
export function buildProjectStorageKeys(
  workflowId: ThenAndNowProjectWorkflowId,
  userScope: string | undefined,
  projectId: string,
): { storageKey: string; databaseName: string } {
  const legacy = getLegacyWorkflowKeys(workflowId, userScope);
  return {
    storageKey: `${legacy.storageKey}:project:${projectId}`,
    databaseName: `${legacy.databaseName}-project-${projectId}`,
  };
}

/** Trims, collapses whitespace, and caps a project name at 120 characters. */
export function sanitizeProjectName(rawName: unknown, fallbackName = "Project mới"): string {
  const collapsed = String(rawName || "").replace(/\s+/g, " ").trim().slice(0, 120);
  return collapsed || fallbackName;
}

function createEmptyProjectSummary(imageModel = "", videoModel = ""): ThenAndNowProjectSummary {
  return {
    sourceCount: 0,
    referenceCount: 0,
    pairCount: 0,
    readyImageCount: 0,
    readyVideoCount: 0,
    activeJobCount: 0,
    imageModel,
    videoModel,
  };
}

function isOutputReady(output: unknown): boolean {
  if (!output || typeof output !== "object") return false;
  const record = output as Record<string, unknown>;
  const status = String(record.status || "idle").trim().toLowerCase();
  if (ACTIVE_STATUS_SET.has(status) || NON_READY_STATUS_SET.has(status)) return false;
  return Boolean(record.fileKey || record.fileUrl || record.url);
}

function isOutputActive(output: unknown): boolean {
  if (!output || typeof output !== "object") return false;
  const status = String((output as Record<string, unknown>).status || "").trim().toLowerCase();
  return ACTIVE_STATUS_SET.has(status);
}

/** Computes counts and model metadata from a persisted Then And Now workflow snapshot. */
export function summarizeWorkflowSnapshot(rawSnapshot: unknown): ThenAndNowProjectSummary {
  if (!rawSnapshot || typeof rawSnapshot !== "object") {
    return createEmptyProjectSummary();
  }
  const snapshot = rawSnapshot as Record<string, unknown>;
  const settings = snapshot.settings && typeof snapshot.settings === "object"
    ? (snapshot.settings as Record<string, unknown>)
    : {};
  const sources = Array.isArray(snapshot.sources) ? snapshot.sources : [];
  const videoStates = snapshot.videoStates && typeof snapshot.videoStates === "object"
    ? Object.values(snapshot.videoStates as Record<string, unknown>)
    : [];

  let sourceCount = 0;
  let referenceCount = 0;
  let maxSlotIndex = -1;
  let readyImageCount = 0;
  let activeJobCount = 0;

  sources.forEach((entry, index) => {
    if (!entry || typeof entry !== "object") return;
    const source = entry as Record<string, unknown>;
    const slotIndex = Number.isInteger(source.slotIndex) && Number(source.slotIndex) >= 0
      ? Number(source.slotIndex)
      : index;
    if (slotIndex > maxSlotIndex) maxSlotIndex = slotIndex;

    const hasPrimary = Boolean(source.fileKey || source.fileUrl || source.url);
    const reference2 = source.reference2 && typeof source.reference2 === "object"
      ? (source.reference2 as Record<string, unknown>)
      : null;
    const hasSecondary = Boolean(reference2 && (reference2.fileKey || reference2.fileUrl || reference2.url || reference2.name));
    if (hasPrimary || hasSecondary) {
      sourceCount += 1;
    }
    if (hasPrimary) referenceCount += 1;
    if (hasSecondary) referenceCount += 1;

    if (isOutputReady(source.then)) readyImageCount += 1;
    else if (isOutputActive(source.then)) activeJobCount += 1;

    if (isOutputReady(source.now)) readyImageCount += 1;
    else if (isOutputActive(source.now)) activeJobCount += 1;
  });

  let readyVideoCount = 0;
  for (const video of videoStates) {
    if (!video || typeof video !== "object") continue;
    const record = video as Record<string, unknown>;
    const status = String(record.status || "idle").trim().toLowerCase();
    if (ACTIVE_STATUS_SET.has(status)) {
      activeJobCount += 1;
    } else if (!NON_READY_STATUS_SET.has(status) && (record.fileKey || record.fileUrl || record.url)) {
      readyVideoCount += 1;
    }
  }

  return {
    sourceCount,
    referenceCount,
    pairCount: maxSlotIndex >= 0 ? Math.ceil((maxSlotIndex + 1) / 2) : 0,
    readyImageCount,
    readyVideoCount,
    activeJobCount,
    imageModel: typeof settings.imageModel === "string" ? settings.imageModel : "",
    videoModel: typeof settings.videoModel === "string" ? settings.videoModel : "",
  };
}

/** Returns true when a legacy snapshot holds saved sources, videos, or user-authored prompts. */
export function hasMeaningfulLegacySnapshot(rawSnapshot: unknown): boolean {
  if (!rawSnapshot || typeof rawSnapshot !== "object") return false;
  const snapshot = rawSnapshot as Record<string, unknown>;
  if (Array.isArray(snapshot.sources) && snapshot.sources.length > 0) return true;
  if (snapshot.videoStates && typeof snapshot.videoStates === "object" && Object.keys(snapshot.videoStates).length > 0) {
    return true;
  }
  return ["thenPrompt", "nowPrompt", "transitionPrompt", "crossTransitionPrompt"].some(
    (key) => typeof snapshot[key] === "string" && String(snapshot[key]).trim().length > 0,
  );
}

function readSnapshot(storageKey: string, storage: StorageLike | null): Record<string, unknown> | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function generateProjectId(): string {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID().replace(/-/g, "").slice(0, 10)
    : Math.random().toString(36).slice(2, 12);
  return `proj_${Date.now().toString(36)}_${random}`;
}

function normalizeProjectRecord(
  entry: unknown,
  workflowId: ThenAndNowProjectWorkflowId,
  userScope: string,
  storage: StorageLike | null,
): ThenAndNowProjectRecord | null {
  if (!entry || typeof entry !== "object") return null;
  const raw = entry as Record<string, unknown>;
  const id = String(raw.id || "").trim();
  if (!id) return null;
  const fallbackKeys = raw.isLegacy
    ? getLegacyWorkflowKeys(workflowId, userScope)
    : buildProjectStorageKeys(workflowId, userScope, id);
  const storageKey = typeof raw.storageKey === "string" && raw.storageKey.trim()
    ? raw.storageKey.trim()
    : fallbackKeys.storageKey;
  const databaseName = typeof raw.databaseName === "string" && raw.databaseName.trim()
    ? raw.databaseName.trim()
    : fallbackKeys.databaseName;
  const snapshot = readSnapshot(storageKey, storage);
  const summary = snapshot ? summarizeWorkflowSnapshot(snapshot) : (
    raw.summary && typeof raw.summary === "object"
      ? { ...createEmptyProjectSummary(), ...(raw.summary as Partial<ThenAndNowProjectSummary>) }
      : createEmptyProjectSummary()
  );
  const nowIso = new Date().toISOString();
  return {
    id,
    name: sanitizeProjectName(raw.name, WORKFLOW_LABELS[workflowId]),
    workflowId,
    storageKey,
    databaseName,
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : nowIso,
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : nowIso,
    ...(raw.isLegacy ? { isLegacy: true } : {}),
    summary,
  };
}

/** Persists the project list index into localStorage. */
export function saveThenAndNowProjects(
  workflowId: ThenAndNowProjectWorkflowId,
  userScope: string | undefined,
  projects: ThenAndNowProjectRecord[],
  storageInput?: StorageLike | null,
): ThenAndNowProjectRecord[] {
  const storage = resolveStorage(storageInput);
  const indexKey = getProjectIndexStorageKey(workflowId, userScope);
  if (storage) {
    storage.setItem(indexKey, JSON.stringify({ version: 1, projects }));
  }
  return projects;
}

/** Loads the project list for a workflow and user, migrating legacy saved state once if present. */
export function loadThenAndNowProjects(
  workflowId: ThenAndNowProjectWorkflowId,
  userScope?: string,
  storageInput?: StorageLike | null,
): ThenAndNowProjectRecord[] {
  const storage = resolveStorage(storageInput);
  const scope = normalizeUserScope(userScope);
  const indexKey = getProjectIndexStorageKey(workflowId, scope);
  if (!storage) return [];

  const rawIndex = storage.getItem(indexKey);
  if (rawIndex === null) {
    const legacyKeys = getLegacyWorkflowKeys(workflowId, scope);
    const legacySnapshot = readSnapshot(legacyKeys.storageKey, storage);
    if (legacySnapshot && hasMeaningfulLegacySnapshot(legacySnapshot)) {
      const nowIso = new Date().toISOString();
      const migrated: ThenAndNowProjectRecord = {
        id: "legacy-default",
        name: `${WORKFLOW_LABELS[workflowId]} · Project đã lưu`,
        workflowId,
        storageKey: legacyKeys.storageKey,
        databaseName: legacyKeys.databaseName,
        createdAt: nowIso,
        updatedAt: nowIso,
        isLegacy: true,
        summary: summarizeWorkflowSnapshot(legacySnapshot),
      };
      return saveThenAndNowProjects(workflowId, scope, [migrated], storage);
    }
    return [];
  }

  try {
    const parsed = JSON.parse(rawIndex) as { projects?: unknown } | unknown[];
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.projects) ? parsed.projects : [];
    const seen = new Set<string>();
    const normalized: ThenAndNowProjectRecord[] = [];
    for (const item of list) {
      const record = normalizeProjectRecord(item, workflowId, scope, storage);
      if (!record || seen.has(record.id)) continue;
      seen.add(record.id);
      normalized.push(record);
    }
    return normalized;
  } catch {
    return [];
  }
}

function buildCopiedPromptSettingsSnapshot(sourceSnapshot: Record<string, unknown>): Record<string, unknown> {
  return {
    version: 1,
    sources: [],
    timelapsePromptJson: typeof sourceSnapshot.timelapsePromptJson === "string" ? sourceSnapshot.timelapsePromptJson : "",
    thenPrompt: typeof sourceSnapshot.thenPrompt === "string" ? sourceSnapshot.thenPrompt : "",
    nowPrompt: typeof sourceSnapshot.nowPrompt === "string" ? sourceSnapshot.nowPrompt : "",
    transitionPrompt: typeof sourceSnapshot.transitionPrompt === "string" ? sourceSnapshot.transitionPrompt : "",
    crossTransitionPrompt: typeof sourceSnapshot.crossTransitionPrompt === "string" ? sourceSnapshot.crossTransitionPrompt : "",
    videoPromptOverrides: {},
    imagePromptOverrides: {},
    ...(sourceSnapshot.settings && typeof sourceSnapshot.settings === "object"
      ? { settings: sourceSnapshot.settings }
      : {}),
    videoStates: {},
  };
}

/** Creates a new empty project (optionally inheriting prompts and model settings, never blobs). */
export function createThenAndNowProject(
  params: {
    workflowId: ThenAndNowProjectWorkflowId;
    userScope?: string;
    name?: string;
    copySettingsFromProjectId?: string;
  },
  storageInput?: StorageLike | null,
): { project: ThenAndNowProjectRecord; projects: ThenAndNowProjectRecord[] } {
  const storage = resolveStorage(storageInput);
  const scope = normalizeUserScope(params.userScope);
  const existing = loadThenAndNowProjects(params.workflowId, scope, storage);
  const id = generateProjectId();
  const keys = buildProjectStorageKeys(params.workflowId, scope, id);
  const fallbackName = `${WORKFLOW_LABELS[params.workflowId]} #${existing.length + 1}`;
  const name = sanitizeProjectName(params.name, fallbackName);
  const nowIso = new Date().toISOString();

  let initialSummary = createEmptyProjectSummary();
  if (params.copySettingsFromProjectId && storage) {
    const sourceProject = existing.find((item) => item.id === params.copySettingsFromProjectId);
    const sourceSnapshot = sourceProject ? readSnapshot(sourceProject.storageKey, storage) : null;
    if (sourceSnapshot) {
      const copiedSnapshot = buildCopiedPromptSettingsSnapshot(sourceSnapshot);
      storage.setItem(keys.storageKey, JSON.stringify(copiedSnapshot));
      initialSummary = summarizeWorkflowSnapshot(copiedSnapshot);
    }
  }

  const project: ThenAndNowProjectRecord = {
    id,
    name,
    workflowId: params.workflowId,
    storageKey: keys.storageKey,
    databaseName: keys.databaseName,
    createdAt: nowIso,
    updatedAt: nowIso,
    summary: initialSummary,
  };
  const projects = saveThenAndNowProjects(params.workflowId, scope, [project, ...existing], storage);
  return { project, projects };
}

/** Renames an existing project in the index. */
export function renameThenAndNowProject(
  workflowId: ThenAndNowProjectWorkflowId,
  userScope: string | undefined,
  projectId: string,
  newName: string,
  storageInput?: StorageLike | null,
): ThenAndNowProjectRecord[] {
  const storage = resolveStorage(storageInput);
  const scope = normalizeUserScope(userScope);
  const existing = loadThenAndNowProjects(workflowId, scope, storage);
  const nowIso = new Date().toISOString();
  const next = existing.map((project) => {
    if (project.id !== projectId) return project;
    return {
      ...project,
      name: sanitizeProjectName(newName, project.name),
      updatedAt: nowIso,
    };
  });
  return saveThenAndNowProjects(workflowId, scope, next, storage);
}

/** Duplicates a project's prompts and model settings into a fresh project without copying image blobs. */
export function duplicateThenAndNowProject(
  workflowId: ThenAndNowProjectWorkflowId,
  userScope: string | undefined,
  sourceProjectId: string,
  storageInput?: StorageLike | null,
): { project: ThenAndNowProjectRecord | null; projects: ThenAndNowProjectRecord[] } {
  const storage = resolveStorage(storageInput);
  const scope = normalizeUserScope(userScope);
  const existing = loadThenAndNowProjects(workflowId, scope, storage);
  const source = existing.find((item) => item.id === sourceProjectId);
  if (!source) return { project: null, projects: existing };
  return createThenAndNowProject(
    {
      workflowId,
      userScope: scope,
      name: `${source.name} (Bản sao)`,
      copySettingsFromProjectId: source.id,
    },
    storage,
  );
}

function areSummariesEqual(left: ThenAndNowProjectSummary, right: ThenAndNowProjectSummary): boolean {
  return left.sourceCount === right.sourceCount
    && left.referenceCount === right.referenceCount
    && left.pairCount === right.pairCount
    && left.readyImageCount === right.readyImageCount
    && left.readyVideoCount === right.readyVideoCount
    && left.activeJobCount === right.activeJobCount
    && left.imageModel === right.imageModel
    && left.videoModel === right.videoModel;
}

/** Updates a project's cached summary metrics and `updatedAt` timestamp in the index. */
export function updateThenAndNowProjectSummary(
  workflowId: ThenAndNowProjectWorkflowId,
  userScope: string | undefined,
  projectId: string,
  summary: ThenAndNowProjectSummary,
  storageInput?: StorageLike | null,
): ThenAndNowProjectRecord[] {
  const storage = resolveStorage(storageInput);
  const scope = normalizeUserScope(userScope);
  const existing = loadThenAndNowProjects(workflowId, scope, storage);
  const target = existing.find((item) => item.id === projectId);
  if (!target) return existing;
  const nowIso = new Date().toISOString();
  const changed = !areSummariesEqual(target.summary, summary);
  const next = existing.map((item) => (item.id === projectId
    ? {
        ...item,
        summary,
        updatedAt: changed ? nowIso : item.updatedAt,
      }
    : item));
  return saveThenAndNowProjects(workflowId, scope, next, storage);
}

/** Deletes one or more projects from the index, localStorage, and IndexedDB. */
export async function deleteThenAndNowProjects(
  workflowId: ThenAndNowProjectWorkflowId,
  userScope: string | undefined,
  projectIds: string[],
  options?: {
    storage?: StorageLike | null;
    deleteDatabase?: (databaseName: string) => Promise<void>;
  },
): Promise<{ deletedIds: string[]; projects: ThenAndNowProjectRecord[] }> {
  const storage = resolveStorage(options?.storage);
  const scope = normalizeUserScope(userScope);
  const existing = loadThenAndNowProjects(workflowId, scope, storage);
  const targetIds = new Set(projectIds);
  const toDelete = existing.filter((item) => targetIds.has(item.id));
  const remaining = existing.filter((item) => !targetIds.has(item.id));

  saveThenAndNowProjects(workflowId, scope, remaining, storage);
  const dbDeleter = options?.deleteDatabase || deleteWorkflowDatabase;
  for (const project of toDelete) {
    if (storage) {
      storage.removeItem(project.storageKey);
    }
    await dbDeleter(project.databaseName).catch(() => {});
  }
  return { deletedIds: toDelete.map((item) => item.id), projects: remaining };
}

/** Formats an ISO timestamp into a short Vietnamese relative time label. */
export function formatRelativeProjectTime(isoString: string): string {
  const timestamp = new Date(isoString).getTime();
  if (!Number.isFinite(timestamp)) return "vừa xong";
  const diffSeconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (diffSeconds < 60) return "vừa xong";
  if (diffSeconds < 3600) return `${Math.round(diffSeconds / 60)} phút trước`;
  if (diffSeconds < 86400) return `${Math.round(diffSeconds / 3600)} giờ trước`;
  const date = new Date(timestamp);
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${dd}/${mm} ${hh}:${min}`;
}
