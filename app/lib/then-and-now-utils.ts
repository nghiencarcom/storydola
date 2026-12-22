const ZIP_UTF8_FLAG = 0x0800;
const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let entry = value;
  for (let bit = 0; bit < 8; bit += 1) {
    entry = (entry >>> 1) ^ (0xedb88320 & -(entry & 1));
  }
  return entry >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ bytes[index]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export async function createStoredZip(entries: Array<{ name: string; blob: Blob }>): Promise<Blob> {
  if (entries.length > 0xffff) {
    throw new Error("ZIP chỉ hỗ trợ tối đa 65.535 video trong một lần tải.");
  }
  const encoder = new TextEncoder();
  const fileParts: BlobPart[] = [];
  const centralParts: Uint8Array<ArrayBuffer>[] = [];
  let localOffset = 0;
  let centralSize = 0;

  for (const entry of entries) {
    const filename = String(entry.name || "video.mp4").replace(/[\\/]+/g, "-");
    const nameBytes = encoder.encode(filename);
    if (nameBytes.length > 0xffff) {
      throw new Error(`Tên file quá dài để đưa vào ZIP: ${filename}`);
    }
    const size = entry.blob.size;
    if (size > 0xffffffff || localOffset > 0xffffffff) {
      throw new Error("Video vượt giới hạn 4 GB của định dạng ZIP thông thường.");
    }
    const contents = new Uint8Array(await entry.blob.arrayBuffer());
    const checksum = crc32(contents);
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, ZIP_UTF8_FLAG, true);
    localView.setUint16(8, 0, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, size, true);
    localView.setUint32(22, size, true);
    localView.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);
    fileParts.push(localHeader, entry.blob);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, ZIP_UTF8_FLAG, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, size, true);
    centralView.setUint32(24, size, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint32(42, localOffset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);
    centralSize += centralHeader.length;
    localOffset += localHeader.length + size;
    if (localOffset > 0xffffffff || centralSize > 0xffffffff) {
      throw new Error("Tổng dung lượng vượt giới hạn 4 GB của định dạng ZIP thông thường.");
    }
  }

  const endRecord = new Uint8Array(22);
  const endView = new DataView(endRecord.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, localOffset, true);
  return new Blob([...fileParts, ...centralParts, endRecord], { type: "application/zip" });
}

export async function copyTextToClipboard(value: unknown): Promise<boolean> {
  const text = String(value ?? "");
  if (!text) return false;

  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for browsers or contexts without Clipboard API access.
  }

  if (typeof document === "undefined") return false;
  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea?.remove();
  }
}

export function buildAuthenticatedStaticUrl(apiBase: string, fileName: string): string {
  if (!fileName) return "";

  let raw = String(fileName).trim();
  if (!raw) return "";
  if (raw.startsWith("data:") || raw.startsWith("blob:")) {
    return raw;
  }

  const normalizedApiBase = String(apiBase || "").trim().replace(/\/+$/, "");
  if (normalizedApiBase && (raw.startsWith(`${normalizedApiBase}/static/`) || raw.startsWith(`${normalizedApiBase}/gateway-image?`) || raw.startsWith(`${normalizedApiBase}/gateway-video?`))) {
    return raw;
  }

  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      const parsedUrl = new URL(raw);
      if (normalizedApiBase && parsedUrl.pathname.startsWith(`${normalizedApiBase}/static/`)) {
        return raw;
      }
      if (parsedUrl.pathname.startsWith("/static/")) {
        raw = parsedUrl.pathname + parsedUrl.search;
      } else {
        return raw;
      }
    } catch {
      // Fallback to relative path parsing below.
    }
  }

  let pathname = raw;
  let existingQuery = "";
  const queryIndex = raw.indexOf("?");
  if (queryIndex !== -1) {
    pathname = raw.slice(0, queryIndex);
    existingQuery = raw.slice(queryIndex + 1);
  }

  pathname = pathname.replace(/^\/?static\//, "").replace(/^\/+/, "");
  const encodedPath = pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return encodeURIComponent(decodeURIComponent(segment));
      } catch {
        return encodeURIComponent(segment);
      }
    })
    .join("/");
  const staticUrl = normalizedApiBase ? `${normalizedApiBase}/static/${encodedPath}` : `/static/${encodedPath}`;
  if (!existingQuery) return staticUrl;

  const params = new URLSearchParams(existingQuery);
  params.delete("session_id");
  params.delete("auth_token");
  params.delete("token");
  const query = params.toString();
  return query ? `${staticUrl}?${query}` : staticUrl;
}

function readDataTransferValue(dataTransfer: DataTransfer | null | undefined, type: string): string {
  try {
    return dataTransfer?.getData?.(type) || "";
  } catch {
    return "";
  }
}

function normalizeHttpUrl(value: string): string {
  const candidate = String(value || "").trim();
  if (!candidate) return "";
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

function collectHtmlImageUrls(html: string): string[] {
  if (!html) return [];
  const urls: string[] = [];
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      doc.querySelectorAll("img[src], source[src]").forEach((element) => {
        const url = normalizeHttpUrl(element.getAttribute("src") || "");
        if (url) urls.push(url);
      });
    } catch {
      // Fall back to the small attribute parser below.
    }
  }

  if (!urls.length) {
    const attributePattern = /\b(?:src|data-src)\s*=\s*["']([^"']+)["']/gi;
    let match = attributePattern.exec(html);
    while (match) {
      const url = normalizeHttpUrl(match[1]);
      if (url) urls.push(url);
      match = attributePattern.exec(html);
    }
  }
  return urls;
}

export function collectDroppedImageFiles(dataTransfer: DataTransfer | null | undefined): File[] {
  const files: File[] = [];
  const seen = new Set<string>();
  const add = (file: File | null | undefined) => {
    if (!file || typeof file !== "object") return;
    const key = `${file.name || ""}:${file.size || 0}:${file.lastModified || 0}`;
    if (seen.has(key)) return;
    seen.add(key);
    files.push(file);
  };

  const fileList = Array.from(dataTransfer?.files || []);
  if (fileList.length) {
    fileList.forEach(add);
    return files;
  }

  Array.from(dataTransfer?.items || []).forEach((item) => {
    if (item?.kind !== "file") return;
    try {
      add(item.getAsFile?.());
    } catch {
      // Ignore an item the browser no longer exposes at drop time.
    }
  });
  return files;
}

export function collectDroppedImageUrls(dataTransfer: DataTransfer | null | undefined): string[] {
  const htmlUrls = collectHtmlImageUrls(readDataTransferValue(dataTransfer, "text/html"));
  const uriUrls = readDataTransferValue(dataTransfer, "text/uri-list")
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.trim().startsWith("#"))
    .map(normalizeHttpUrl)
    .filter(Boolean);
  const plainUrl = normalizeHttpUrl(readDataTransferValue(dataTransfer, "text/plain"));

  return Array.from(new Set([...htmlUrls, ...uriUrls, plainUrl].filter(Boolean)));
}

export function createReferenceImageFile(blob: Blob, prefix: string, index = 1): File {
  const mimeType = String(blob?.type || "image/png").split(";", 1)[0].toLowerCase();
  const extensionByMime: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/bmp": "bmp",
    "image/avif": "avif",
  };
  const extension = extensionByMime[mimeType] || "png";
  return new File([blob], `${prefix}-${Date.now()}-${index}.${extension}`, {
    type: mimeType,
    lastModified: Date.now(),
  });
}

export type PixVerseProviderQueue = {
  status?: string;
  queue_count?: number | string | null;
  queue_time_seconds?: number | string | null;
  estimated_gen_time_seconds?: number | string | null;
  estimated_total_seconds?: number | string | null;
  slow_queue?: boolean;
  reason?: string;
  updated_at?: string | null;
};

export type PixVerseQueueInput = {
  status?: string;
  display_phase?: string;
  provider_status_observed?: boolean;
  provider_queue?: PixVerseProviderQueue | null;
};

export type PixVerseQueueSummary = {
  phase: string;
  isQueued: boolean;
  isGenerating: boolean;
  queueCount: number | null;
  queueTimeSeconds: number | null;
  estimatedGenTimeSeconds: number | null;
  estimatedTotalSeconds: number | null;
  etaLabel: string;
  estimatedCompletionLabel: string;
  hasQueueMetrics: boolean;
  pendingEtaText: string;
  slowQueue: boolean;
  reasonLabel: string;
  isLongWait: boolean;
  compactText: string;
  detailText: string;
};

export function formatPixVerseWaitDuration(seconds: number | string | null | undefined): string {
  const numeric = Number(seconds);
  if (!Number.isFinite(numeric) || numeric <= 0) return "";
  const totalSeconds = Math.round(numeric);
  if (totalSeconds < 60) return `~${totalSeconds} giây`;
  const totalMinutes = Math.round(totalSeconds / 60);
  if (totalMinutes < 60) return `~${totalMinutes} phút`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) {
    return minutes > 0 ? `~${hours} giờ ${minutes} phút` : `~${hours} giờ`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0
    ? `~${days} ngày ${remHours} giờ (~${hours} giờ)`
    : `~${days} ngày (~${hours} giờ)`;
}

export function formatPixVerseEstimatedCompletionTime(
  seconds: number | string | null | undefined,
  updatedAt: string | null = null,
  nowMs = Date.now(),
): string {
  const numeric = Number(seconds);
  if (!Number.isFinite(numeric) || numeric <= 0) return "";
  let baseMs = nowMs;
  if (updatedAt) {
    const parsed = Date.parse(updatedAt);
    if (Number.isFinite(parsed) && parsed + numeric * 1000 > nowMs) {
      baseMs = parsed;
    }
  }
  const target = new Date(baseMs + Math.round(numeric) * 1000);
  const now = new Date(nowMs);
  const timeStr = target.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const sameDay = (
    target.getFullYear() === now.getFullYear()
    && target.getMonth() === now.getMonth()
    && target.getDate() === now.getDate()
  );
  if (sameDay) {
    return `~${timeStr} hôm nay`;
  }
  const dateStr = target.toLocaleDateString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
  });
  return `~${timeStr} ${dateStr}`;
}

export function pixVerseQueueReasonLabel(reason: string | null | undefined, slowQueue = false): string {
  const normalized = String(reason || "").trim().toLowerCase();
  if (normalized === "daily_limit_exceeded") return "Hàng đợi chậm (vượt hạn mức ngày)";
  if (normalized === "hourly_limit_exceeded") return "Hàng đợi chậm (vượt hạn mức giờ)";
  if (slowQueue) return "Hàng đợi chậm (Relax)";
  if (normalized) return `Hàng đợi chậm (${reason})`;
  return "";
}

export function getPixVerseQueueSummary(
  item: PixVerseQueueInput | null | undefined,
  job: PixVerseQueueInput | null = null,
): PixVerseQueueSummary | null {
  const itemStatus = String(item?.status || "").trim().toLowerCase();
  const jobStatus = String(job?.status || "").trim().toLowerCase();
  const activeStatuses = new Set(["queued", "running"]);
  if (itemStatus && !activeStatuses.has(itemStatus)) return null;
  if (!itemStatus && jobStatus && !activeStatuses.has(jobStatus)) return null;

  const queue = item?.provider_queue || job?.provider_queue || null;
  const phase = String(item?.display_phase || job?.display_phase || "").trim().toLowerCase();
  const rawQueueStatus = String(queue?.status || "").trim().toLowerCase();

  const parseOptionalInt = (value: unknown): number | null => {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
  };

  const queueCount = parseOptionalInt(queue?.queue_count);
  const queueTimeSeconds = parseOptionalInt(queue?.queue_time_seconds);
  const estimatedGenTimeSeconds = parseOptionalInt(queue?.estimated_gen_time_seconds);
  let estimatedTotalSeconds = parseOptionalInt(queue?.estimated_total_seconds);
  if (estimatedTotalSeconds === null) {
    if (queueTimeSeconds && queueTimeSeconds > 0) {
      estimatedTotalSeconds = queueTimeSeconds + (estimatedGenTimeSeconds || 0);
    } else if (estimatedGenTimeSeconds && estimatedGenTimeSeconds > 0) {
      estimatedTotalSeconds = estimatedGenTimeSeconds;
    } else if (queueTimeSeconds !== null) {
      estimatedTotalSeconds = queueTimeSeconds;
    }
  }

  const statusObserved = Boolean(queue)
    || item?.provider_status_observed === true
    || job?.provider_status_observed === true;
  const isGenerating = (phase === "running" && statusObserved)
    || rawQueueStatus === "running"
    || rawQueueStatus === "generating"
    || (queueCount === 0 && (estimatedGenTimeSeconds || 0) > 0);
  const isQueued = !isGenerating && (
    phase === "provider_queue"
    || rawQueueStatus === "queued"
    || rawQueueStatus === "in queue"
    || (queueCount !== null && queueCount > 0)
  );
  const slowQueue = Boolean(queue?.slow_queue);
  const reasonLabel = pixVerseQueueReasonLabel(queue?.reason, slowQueue);
  const isLongWait = estimatedTotalSeconds !== null && estimatedTotalSeconds >= 1800;

  if (!queue && !phase) return null;

  const parts: string[] = [];
  if (isQueued && queueCount !== null && queueCount > 0) {
    parts.push(`Hàng đợi #${queueCount.toLocaleString("vi-VN")}`);
  } else if (isGenerating) {
    parts.push("Đang render trên PixVerse");
  } else if (isQueued) {
    parts.push("Đang xếp hàng trên PixVerse");
  }

  const etaLabel = formatPixVerseWaitDuration(estimatedTotalSeconds);
  if (etaLabel) {
    parts.push(`Ước tính ${etaLabel}`);
  }
  const estimatedCompletionLabel = etaLabel
    ? formatPixVerseEstimatedCompletionTime(estimatedTotalSeconds, queue?.updated_at ?? null)
    : "";
  const hasQueueMetrics = Boolean((isQueued && queueCount !== null && queueCount > 0) || etaLabel);
  const pendingEtaText = !hasQueueMetrics && (isQueued || isGenerating)
    ? "Đang lấy vị trí hàng đợi & thời gian ước tính từ PixVerse..."
    : "";

  const compactText = parts.join(" · ");
  const detailText = [compactText, reasonLabel].filter(Boolean).join(" · ");
  if (!detailText && !isGenerating && !isQueued) return null;

  return {
    phase,
    isQueued,
    isGenerating,
    queueCount,
    queueTimeSeconds,
    estimatedGenTimeSeconds,
    estimatedTotalSeconds,
    etaLabel,
    estimatedCompletionLabel,
    hasQueueMetrics,
    pendingEtaText,
    slowQueue,
    reasonLabel,
    isLongWait,
    compactText,
    detailText,
  };
}

export type TransitionJob = {
  id: string;
  status?: string;
  created_at?: string;
  timeout_deadline_at?: string;
  display_phase?: string;
  provider_status_observed?: boolean;
  provider_queue?: PixVerseProviderQueue | null;
  waiting_reason?: string;
  model_label?: string;
  model?: string;
  error?: string;
  cancel_message?: string;
  items?: Array<{
    status?: string;
    display_phase?: string;
    provider_status_observed?: boolean;
    provider_queue?: PixVerseProviderQueue | null;
    error?: string;
    result?: { file_url?: string; video_url?: string; filename?: string; model_label?: string };
  }>;
};

export const IMAGE_POLL_INTERVAL_MS = 20_000;
export const TRANSITION_POLL_INTERVAL_MS = 60_000;
const TRANSITION_BATCH_SIZE = 100;

export type ImageBatchJob = Pick<TransitionJob, "id" | "status" | "error" | "cancel_message"> & {
  items?: Array<{
    index?: number;
    status?: string;
    error?: string;
    cancel_message?: string;
    waiting_for_previous?: boolean;
    model_label?: string;
    model?: string;
    result?: { file_url?: string; url?: string; filename?: string };
  }>;
};

export async function* fetchTransitionStatuses(apiBase: string, ids: string[], signal: AbortSignal) {
  const gatewayIds = [...new Set(ids.filter((id) => id.startsWith("tanv-")))];
  for (let start = 0; start < gatewayIds.length && !signal.aborted; start += 4) {
    const updates = new Map<string, TransitionJob | null>();
    await Promise.all(gatewayIds.slice(start, start + 4).map(async (id) => {
      try {
        const response = await fetch(`${apiBase}/gateway-video?id=${encodeURIComponent(id)}`, { cache: "no-store", signal });
        if (response.status === 401) throw new Error("MAIVIDEO_AUTH_REQUIRED");
        if (response.status === 404) updates.set(id, null);
        if (response.ok) updates.set(id, await response.json());
      } catch (error) {
        if (signal.aborted || (error instanceof Error && error.message === "MAIVIDEO_AUTH_REQUIRED")) throw error;
        // Keep the job pending across transient network failures.
      }
    }));
    yield updates;
  }
  yield* fetchJobStatuses<TransitionJob>(apiBase, "pixverse-transition", ids.filter((id) => !id.startsWith("tanv-")), signal);
}

export async function* fetchImageStatuses(apiBase: string, ids: string[], signal: AbortSignal) {
  const gatewayIds = [...new Set(ids.filter(id => id.startsWith("tan-")))];
  for (let start = 0; start < gatewayIds.length && !signal.aborted; start += 4) {
    const updates = new Map<string, ImageBatchJob | null>();
    await Promise.all(gatewayIds.slice(start, start + 4).map(async id => {
      try {
        const response = await fetch(`${apiBase}/gateway-image?id=${encodeURIComponent(id)}`, { cache: "no-store", signal });
        if (response.status === 401) throw new Error("MAIVIDEO_AUTH_REQUIRED");
        if (response.status === 404) updates.set(id, null);
        if (response.ok) updates.set(id, await response.json());
      } catch (error) {
        if (signal.aborted || (error instanceof Error && error.message === "MAIVIDEO_AUTH_REQUIRED")) throw error;
        // Keep the job pending across transient network failures.
      }
    }));
    yield updates;
  }
  yield* fetchJobStatuses<ImageBatchJob>(apiBase, "image-generation", ids.filter(id => !id.startsWith("tan-")), signal);
}

async function* fetchJobStatuses<T extends { id: string }>(apiBase: string, endpoint: string, ids: string[], signal: AbortSignal) {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  for (let start = 0; start < uniqueIds.length && !signal.aborted; start += TRANSITION_BATCH_SIZE) {
    const params = new URLSearchParams();
    const batch = uniqueIds.slice(start, start + TRANSITION_BATCH_SIZE);
    for (const id of batch) params.append("job_ids", id);
    const response = await fetch(`${apiBase}/api/${endpoint}/bulk/status?${params}`, {
      cache: "no-store", signal,
    });
    if (response.status === 401) throw new Error("MAIVIDEO_AUTH_REQUIRED");
    if (response.status === 503 || response.status === 429) return;
    if (!response.ok) continue;
    const data: { jobs?: { job_id?: string; job?: T }[]; missing_job_ids?: string[] } = await response.json();
    if (!Array.isArray(data?.jobs)) continue;
    const updates = new Map<string, T | null>();
    for (const { job_id, job } of data.jobs) {
      const id = job_id || job?.id;
      if (id && job && batch.includes(id)) updates.set(id, job);
    }
    // An omitted result can be temporary. Only explicit missing IDs end a job.
    if (Array.isArray(data.missing_job_ids)) {
      for (const id of data.missing_job_ids) {
        if (batch.includes(id) && !updates.has(id)) updates.set(id, null);
      }
    }
    yield updates;
  }
}
