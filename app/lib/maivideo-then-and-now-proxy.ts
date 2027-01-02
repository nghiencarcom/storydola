import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { getMaiVideoApiBaseUrl, getMaiVideoApiKey } from "./maivideo-api-keys";
import { readMaiVideoAuthCookie } from "./maivideo-auth-shared";
import { listMaiVideoLibraryImages, MaiVideoLibraryError } from "./maivideo-media-library";

const JOB_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const UPSTREAM_TIMEOUT_MS = 120_000;
const IMPORT_URL_TIMEOUT_MS = 30_000;
const MAX_IMAGE_REFERENCE_BYTES = 30 * 1024 * 1024;
const MAX_V1_MULTIPART_CONVERT_BYTES = 28 * 1024 * 1024;
const STATIC_ALLOWED_QUERY_KEYS = new Set(["thumb", "download"]);

const IMAGE_MIME_ALIASES: Record<string, string> = {
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "image/x-png": "image/png",
  "image/x-ms-bmp": "image/bmp",
};

const IMAGE_MIME_TO_EXTENSION: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/gif": ".gif",
  "image/bmp": ".bmp",
};

const VALID_IMAGE_EXTENSION_PATTERN = /\.(?:png|jpe?g|webp|avif|gif|bmp)$/i;
const VALID_BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

export type ParsedDataUrlImage = {
  bytes: Uint8Array;
  mimeType: string;
  filename: string;
  dataUrl: string;
};

export type JsonReferenceImageInput = {
  name?: unknown;
  type?: unknown;
  mime_type?: unknown;
  data_url?: unknown;
  dataUrl?: unknown;
  data?: unknown;
};

export type ImageBulkJsonInput = {
  prompts?: unknown;
  model?: unknown;
  resolution?: unknown;
  detail_level?: unknown;
  aspect_ratio?: unknown;
  relax_mode?: unknown;
  reference_images?: unknown;
};

export type TransitionBulkJsonInput = {
  prompt?: unknown;
  model?: unknown;
  quality?: unknown;
  duration?: unknown;
  count?: unknown;
  audio?: unknown;
  off_peak?: unknown;
  seed?: unknown;
  images?: unknown;
};

function resolveApiBaseUrl(): string {
  return getMaiVideoApiBaseUrl();
}

function resolveVideoApiPath(): string {
  const raw = (process.env.MAIVIDEO_TRANSITION_API_PATH || "/api/v1/video-transition")
    .trim()
    .replace(/\/+$/, "");
  return raw || "/api/v1/video-transition";
}

function resolveVideoStatusPath(): string {
  const raw = (process.env.MAIVIDEO_TRANSITION_STATUS_PATH || resolveVideoApiPath())
    .trim()
    .replace(/\/+$/, "");
  return raw || "/api/v1/video-transition";
}

function isValidJobId(segment: string): boolean {
  return JOB_ID_PATTERN.test(segment) && segment !== "." && segment !== ".." && !segment.includes("..");
}

function normalizeImageMimeType(rawMime: unknown): string {
  const base = String(rawMime || "").toLowerCase().split(";", 1)[0].trim();
  const mapped = IMAGE_MIME_ALIASES[base] || base;
  return Object.prototype.hasOwnProperty.call(IMAGE_MIME_TO_EXTENSION, mapped) ? mapped : "";
}

function sanitizeImageFilename(rawName: unknown, fallbackName: string, mimeType: string): string {
  const leaf = String(rawName || "").replace(/\\/g, "/").split("/").pop()?.trim() || "";
  const clean = leaf.replace(/[\x00-\x1f\x7f]/g, "");
  const candidate = clean || fallbackName || "image";
  if (VALID_IMAGE_EXTENSION_PATTERN.test(candidate)) return candidate;
  const base = candidate.replace(/\.+$/, "") || "image";
  return `${base}${IMAGE_MIME_TO_EXTENSION[mimeType] || ".png"}`;
}

export function parseDataUrlImage(
  dataUrl: string,
  fallbackName = "image.png",
  fallbackType?: string,
): ParsedDataUrlImage | null {
  const trimmed = String(dataUrl || "").trim();
  if (!trimmed.toLowerCase().startsWith("data:")) return null;
  const commaIndex = trimmed.indexOf(",");
  if (commaIndex === -1) return null;

  const header = trimmed.slice(5, commaIndex);
  const headerParts = header.split(";").map((part) => part.trim()).filter(Boolean);
  const hasBase64Flag = headerParts.slice(1).some((part) => part.toLowerCase() === "base64");
  if (!hasBase64Flag) return null;

  const mimeType = normalizeImageMimeType(headerParts[0] || fallbackType);
  if (!mimeType) return null;

  const cleanBase64 = trimmed.slice(commaIndex + 1).replace(/\s+/g, "");
  if (!cleanBase64 || !VALID_BASE64_PATTERN.test(cleanBase64)) return null;

  const padded = cleanBase64 + "=".repeat((4 - (cleanBase64.length % 4)) % 4);
  const decoded = Buffer.from(padded, "base64");
  if (!decoded.length || decoded.length > MAX_IMAGE_REFERENCE_BYTES) return null;

  const filename = sanitizeImageFilename(fallbackName, `image${IMAGE_MIME_TO_EXTENSION[mimeType] || ".png"}`, mimeType);
  return {
    bytes: new Uint8Array(decoded),
    mimeType,
    filename,
    dataUrl: `data:${mimeType};base64,${decoded.toString("base64")}`,
  };
}

function parsePromptsList(rawPrompts: unknown): string[] {
  if (Array.isArray(rawPrompts)) {
    return rawPrompts.map((item) => String(item || "").trim()).filter(Boolean);
  }
  if (typeof rawPrompts === "string") {
    const trimmed = rawPrompts.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item || "").trim()).filter(Boolean);
      }
    } catch {
      return [trimmed];
    }
  }
  return [];
}

function parseJsonImageEntries(
  rawImages: unknown,
  prefix: string,
): ParsedDataUrlImage[] {
  if (rawImages === undefined || rawImages === null) return [];
  if (!Array.isArray(rawImages)) {
    throw new Error("Danh sách ảnh tải lên không hợp lệ.");
  }
  const results: ParsedDataUrlImage[] = [];
  for (let index = 0; index < rawImages.length; index += 1) {
    const entry = rawImages[index];
    if (typeof entry === "string") {
      const parsed = parseDataUrlImage(entry, `${prefix}-${index + 1}.png`);
      if (!parsed) throw new Error(`Ảnh thứ ${index + 1} không hợp lệ hoặc vượt quá giới hạn dung lượng.`);
      results.push(parsed);
      continue;
    }
    if (!entry || typeof entry !== "object") {
      throw new Error(`Ảnh thứ ${index + 1} không đúng định dạng.`);
    }
    const item = entry as JsonReferenceImageInput;
    const rawDataUrl = String(item.data_url ?? item.dataUrl ?? item.data ?? "").trim();
    const rawName = String(item.name || `${prefix}-${index + 1}.png`);
    const rawType = typeof item.type === "string"
      ? item.type
      : typeof item.mime_type === "string"
        ? item.mime_type
        : undefined;
    const parsed = parseDataUrlImage(rawDataUrl, rawName, rawType);
    if (!parsed) throw new Error(`Ảnh thứ ${index + 1} không hợp lệ hoặc vượt quá giới hạn dung lượng.`);
    results.push(parsed);
  }
  return results;
}

export type V1ReferenceImageEntry = string | { data: string; filename: string; mime_type: string };

export type V1ImageRequestPayload = {
  prompt: string;
  model: string;
  resolution: string;
  detail_level?: string;
  aspect_ratio: string;
  n: number;
  relax_mode: boolean;
  reference_image_urls?: V1ReferenceImageEntry[];
};

export type V1VideoRequestPayload = {
  prompt: string;
  model: string;
  quality: string;
  duration: number;
  count: number;
  seed?: number;
  audio: boolean;
  off_peak: boolean;
  relax_mode: boolean;
  reference_image_urls: V1ReferenceImageEntry[];
};

export function buildV1ImagePayload(input: ImageBulkJsonInput): V1ImageRequestPayload {
  const prompts = parsePromptsList(input.prompts);
  if (prompts.length !== 1 || !prompts[0]) {
    throw new Error("MaiVideo Public API v1 tạo ảnh yêu cầu đúng 1 prompt hợp lệ.");
  }

  const parsedRefs = parseJsonImageEntries(input.reference_images, "reference");
  const model = String(input.model || "").trim() || "gpt-image-2.5-flare";
  const resolution = String(input.resolution || "").trim() || "1440p";
  const detailLevel = String(input.detail_level || "").trim();
  const aspectRatio = String(input.aspect_ratio || "").trim() || "9:16";
  const relaxMode = input.relax_mode !== false && String(input.relax_mode).toLowerCase() !== "false";

  return {
    prompt: prompts[0],
    model,
    resolution,
    ...(detailLevel ? { detail_level: detailLevel } : {}),
    aspect_ratio: aspectRatio,
    n: 1,
    relax_mode: relaxMode,
    ...(parsedRefs.length
      ? {
          reference_image_urls: parsedRefs.map((ref) => ({
            data: ref.dataUrl,
            filename: ref.filename,
            mime_type: ref.mimeType,
          })),
        }
      : {}),
  };
}

export function buildV1VideoPayload(input: TransitionBulkJsonInput): V1VideoRequestPayload {
  const prompt = String(input.prompt || "").trim();
  if (!prompt) {
    throw new Error("Cần nhập prompt trước khi tạo video qua MaiVideo API.");
  }
  const parsedImages = parseJsonImageEntries(input.images, "transition-frame");
  if (parsedImages.length !== 2) {
    throw new Error("Transition cần đúng 2 ảnh: khung đầu và khung cuối.");
  }

  const parsedDuration = Number(input.duration);
  const parsedCount = Number(input.count);
  const hasSeed = input.seed !== undefined && input.seed !== null && String(input.seed).trim() !== "";
  const parsedSeed = hasSeed ? Number(input.seed) : undefined;

  return {
    prompt,
    model: String(input.model || "pixverse-c1").trim() || "pixverse-c1",
    quality: String(input.quality || "1080p").trim() || "1080p",
    duration: Number.isFinite(parsedDuration) && parsedDuration > 0 ? Math.round(parsedDuration) : 5,
    count: Number.isFinite(parsedCount) && parsedCount >= 1 ? Math.round(parsedCount) : 1,
    ...(parsedSeed !== undefined && Number.isFinite(parsedSeed) ? { seed: Math.round(parsedSeed) } : {}),
    audio: Boolean(input.audio),
    off_peak: input.off_peak !== false && String(input.off_peak).toLowerCase() !== "false",
    relax_mode: true,
    reference_image_urls: parsedImages.map((image) => ({
      data: image.dataUrl,
      filename: image.filename,
      mime_type: image.mimeType,
    })),
  };
}

export function normalizeV1ImageModelsStatus(v1Payload: Record<string, unknown> | null): Record<string, unknown> {
  const payload = v1Payload && typeof v1Payload === "object" ? v1Payload : {};
  const promptMaxLength = payload.prompt_max_length ?? payload.max_prompt_length ?? 9999;
  const quota = payload.image_quota ?? payload.quota ?? null;
  return {
    ...payload,
    success: payload.success ?? true,
    relax_mode_policy: payload.relax_mode_policy ?? "unlocked",
    prompt_max_length: promptMaxLength,
    ...(quota && typeof quota === "object" ? { image_quota: quota } : {}),
    auth_mode: "api_key",
  };
}

export function normalizeV1VideoModelsStatus(v1Payload: Record<string, unknown> | null): Record<string, unknown> {
  const payload = v1Payload && typeof v1Payload === "object" ? v1Payload : {};
  const promptMaxLength = payload.prompt_max_length ?? payload.max_prompt_length ?? 5000;
  const quota = payload.video_quota ?? payload.quota ?? null;
  return {
    ...payload,
    success: payload.success ?? true,
    prompt_max_length: promptMaxLength,
    ...(quota && typeof quota === "object" ? { video_quota: quota } : {}),
    auth_mode: "api_key",
  };
}

function isBlockedIPv4(ip: string): boolean {
  const octets = ip.split(".").map((part) => Number(part));
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export function isBlockedPrivateIp(rawIp: string): boolean {
  const ip = String(rawIp || "").trim().toLowerCase().replace(/^\[|\]$/g, "").split("%", 1)[0];
  if (!ip) return true;
  const version = isIP(ip);
  if (version === 4) {
    return isBlockedIPv4(ip);
  }
  if (version === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice(7);
      if (isIP(mapped) === 4) return isBlockedIPv4(mapped);
      const hexParts = mapped.split(":");
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0], 16);
        const lo = Number.parseInt(hexParts[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          return isBlockedIPv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
        }
      }
      return true;
    }
    const firstWordHex = ip.split(":", 1)[0] || "0";
    const firstWord = Number.parseInt(firstWordHex, 16);
    if (!Number.isFinite(firstWord)) return true;
    if ((firstWord & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((firstWord & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstWord & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

function detectImageMimeFromBytes(bytes: Uint8Array): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (
    bytes.length >= 6
    && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
  ) {
    return "image/gif";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  if (
    bytes.length >= 12
    && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
    && ((bytes[8] === 0x61 && bytes[9] === 0x76 && bytes[10] === 0x69 && (bytes[11] === 0x66 || bytes[11] === 0x73)))
  ) {
    return "image/avif";
  }
  return "";
}

async function assertSafeExternalUrl(target: URL): Promise<void> {
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new Error("Chỉ hỗ trợ URL ảnh http:// hoặc https://.");
  }
  const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("Không cho phép tải ảnh từ địa chỉ mạng nội bộ.");
  }
  if (isIP(hostname)) {
    if (isBlockedPrivateIp(hostname)) {
      throw new Error("Không cho phép tải ảnh từ địa chỉ IP nội bộ.");
    }
    return;
  }
  const records = await lookup(hostname, { all: true });
  if (!records.length || records.some((record) => isBlockedPrivateIp(record.address))) {
    throw new Error("Tên miền ảnh trỏ tới địa chỉ IP nội bộ không được phép.");
  }
}

async function importExternalReferenceImage(request: Request): Promise<NextResponse> {
  let payload: { url?: unknown };
  try {
    payload = (await request.json()) as { url?: unknown };
  } catch {
    return NextResponse.json(
      { detail: "Nội dung JSON import URL không hợp lệ." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const rawUrl = String(payload?.url || "").trim();
  if (!rawUrl) {
    return NextResponse.json(
      { detail: "Thiếu đường dẫn URL ảnh cần tải." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  let currentUrl: URL;
  try {
    currentUrl = new URL(rawUrl);
    await assertSafeExternalUrl(currentUrl);
  } catch (validationError) {
    return NextResponse.json(
      { detail: validationError instanceof Error ? validationError.message : "URL ảnh không hợp lệ." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  let upstream: Response | null = null;
  for (let hop = 0; hop < 4; hop += 1) {
    try {
      upstream = await fetch(currentUrl.toString(), {
        method: "GET",
        headers: { Accept: "image/png,image/jpeg,image/webp,image/avif,image/gif,image/bmp,*/*;q=0.1" },
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(IMPORT_URL_TIMEOUT_MS),
      });
    } catch (error) {
      return upstreamFailureResponse(error, "Không tải được ảnh từ URL bên ngoài.");
    }

    if (upstream.status >= 300 && upstream.status < 400) {
      const location = upstream.headers.get("location");
      await safeCancelBody(upstream);
      upstream = null;
      if (!location || hop === 3) {
        return NextResponse.json(
          { detail: "URL ảnh chuyển hướng quá nhiều lần." },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }
      try {
        currentUrl = new URL(location, currentUrl);
        await assertSafeExternalUrl(currentUrl);
      } catch (redirectError) {
        return NextResponse.json(
          { detail: redirectError instanceof Error ? redirectError.message : "URL chuyển hướng không hợp lệ." },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }
      continue;
    }
    break;
  }

  if (!upstream || !upstream.ok) {
    await safeCancelBody(upstream);
    return NextResponse.json(
      { detail: `Không tải được ảnh từ URL (HTTP ${upstream?.status || 502}).` },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }

  const contentLength = Number(upstream.headers.get("content-length") || 0);
  if (contentLength > MAX_IMAGE_REFERENCE_BYTES) {
    await safeCancelBody(upstream);
    return NextResponse.json(
      { detail: "Ảnh từ URL vượt quá giới hạn 30 MB." },
      { status: 413, headers: { "Cache-Control": "no-store" } },
    );
  }

  const bytes = new Uint8Array(await upstream.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_IMAGE_REFERENCE_BYTES) {
    return NextResponse.json(
      { detail: "Ảnh từ URL rỗng hoặc vượt quá giới hạn 30 MB." },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }

  const headerMime = normalizeImageMimeType(upstream.headers.get("content-type"));
  const sniffedMime = detectImageMimeFromBytes(bytes);
  const resolvedMime = sniffedMime || headerMime;
  if (!resolvedMime) {
    return NextResponse.json(
      { detail: "URL không trả về ảnh JPG, PNG, WEBP, AVIF, GIF hoặc BMP hợp lệ." },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }

  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": resolvedMime,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function isAllowedThenAndNowApiRequest(method: string, segments: string[]): boolean {
  const verb = method.toUpperCase();
  if (!Array.isArray(segments) || !segments.length) return false;

  if (verb === "GET") {
    if (segments.length === 2 && segments[0] === "image-generation" && segments[1] === "status") return true;
    if (segments.length === 2 && segments[0] === "pixverse-transition" && segments[1] === "status") return true;
    if (segments.length === 2 && segments[0] === "media" && segments[1] === "images") return true;
    if (segments.length === 3 && segments[0] === "image-generation" && segments[1] === "bulk" && isValidJobId(segments[2])) {
      return true;
    }
    if (segments.length === 3 && segments[0] === "pixverse-transition" && segments[1] === "bulk" && isValidJobId(segments[2])) {
      return true;
    }
    return false;
  }

  if (verb === "POST") {
    if (segments.length === 2 && segments[0] === "image-generation" && segments[1] === "bulk") return true;
    if (segments.length === 2 && segments[0] === "image-generation" && segments[1] === "import-reference-url") return true;
    if (segments.length === 2 && segments[0] === "pixverse-transition" && segments[1] === "bulk") return true;
    if (
      segments.length === 4
      && segments[0] === "image-generation"
      && segments[1] === "bulk"
      && isValidJobId(segments[2])
      && segments[3] === "cancel"
    ) {
      return true;
    }
    if (
      segments.length === 4
      && segments[0] === "pixverse-transition"
      && segments[1] === "bulk"
      && isValidJobId(segments[2])
      && segments[3] === "cancel"
    ) {
      return true;
    }
    return false;
  }

  return false;
}

export function sanitizeStaticPathSegments(segments: string[]): string[] | null {
  if (!Array.isArray(segments) || !segments.length) return null;
  const normalized: string[] = [];
  for (const rawSegment of segments) {
    if (typeof rawSegment !== "string") return null;
    const segment = rawSegment;
    if (!segment || segment === "." || segment === "..") return null;
    if (segment.includes("/") || segment.includes("\\") || /[\x00-\x1f\x7f]/.test(segment)) return null;
    normalized.push(segment);
  }
  return normalized;
}

function buildAuthHeaders(token: string, request: Request, allowedHeaderNames: string[]): Headers {
  const headers = new Headers();
  headers.set("X-Auth-Token", token);
  headers.set("Authorization", `Bearer ${token}`);
  for (const name of allowedHeaderNames) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
}

function buildApiKeyHeaders(apiKey: string, extraHeaders: Record<string, string> = {}): Headers {
  const headers = new Headers();
  headers.set("X-API-Key", apiKey);
  headers.set("Accept", "application/json");
  for (const [name, value] of Object.entries(extraHeaders)) {
    if (value) headers.set(name, value);
  }
  return headers;
}

async function resolveMaiVideoApiKey(request: Request): Promise<string> {
  const userId = request.headers.get("x-storyai-user-id")?.trim() || "";
  try {
    return (await getMaiVideoApiKey(userId || undefined)).trim();
  } catch {
    return "";
  }
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

function upstreamFailureResponse(error: unknown, fallbackMessage = "Không thể kết nối máy chủ MaiVideo API. Vui lòng thử lại."): NextResponse {
  if (isTimeoutError(error)) {
    return NextResponse.json(
      { detail: "Máy chủ MaiVideo API phản hồi quá thời gian chờ. Vui lòng thử lại." },
      { status: 504, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json(
    { detail: fallbackMessage },
    { status: 502, headers: { "Cache-Control": "no-store" } },
  );
}

async function safeCancelBody(response: Response | null | undefined): Promise<void> {
  try {
    await response?.body?.cancel();
  } catch {
    // Ignore stream cancellation failures on fallback paths.
  }
}

function forwardUpstreamResponse(upstream: Response): NextResponse {
  const responseHeaders = new Headers();
  for (const name of ["content-type", "content-disposition", "x-request-id"]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.set("X-Content-Type-Options", "nosniff");

  const nullBodyStatus = [204, 205, 304].includes(upstream.status);
  return new NextResponse(nullBodyStatus ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

async function convertBlobEntryToDataUrlObject(value: Blob, fallbackName: string): Promise<{ data: string; filename: string; mime_type: string }> {
  if (value.size < 1 || value.size > MAX_V1_MULTIPART_CONVERT_BYTES) {
    throw new Error("Ảnh tải lên rỗng hoặc vượt quá giới hạn 28 MB.");
  }
  const mimeType = normalizeImageMimeType(value.type) || "image/png";
  const fileName = sanitizeImageFilename(
    "name" in value && typeof value.name === "string" ? value.name : "",
    fallbackName,
    mimeType,
  );
  const bytes = Buffer.from(await value.arrayBuffer());
  return {
    data: `data:${mimeType};base64,${bytes.toString("base64")}`,
    filename: fileName,
    mime_type: mimeType,
  };
}

export async function extractV1PayloadFromMultipart(rawBody: ArrayBuffer, contentType: string): Promise<V1ImageRequestPayload> {
  const formData = await new Response(rawBody, {
    headers: { "content-type": contentType },
  }).formData();
  const prompts = parsePromptsList(formData.get("prompts"));
  if (prompts.length !== 1 || !prompts[0]) {
    throw new Error("MaiVideo Public API v1 tạo ảnh yêu cầu đúng 1 prompt hợp lệ.");
  }

  const refEntries: V1ReferenceImageEntry[] = [];
  const candidateValues = [
    ...formData.getAll("reference_image_urls"),
    ...formData.getAll("reference_images"),
    ...formData.getAll("reference_images_base64"),
  ];
  for (const value of candidateValues) {
    if (typeof value === "string") {
      const clean = value.trim();
      if (clean) refEntries.push(clean);
      continue;
    }
    if (typeof Blob !== "undefined" && value instanceof Blob) {
      refEntries.push(
        await convertBlobEntryToDataUrlObject(value, `reference-${refEntries.length + 1}.png`),
      );
    }
  }

  const detailLevel = String(formData.get("detail_level") || "").trim();
  const relaxRaw = formData.get("relax_mode");
  return {
    prompt: prompts[0],
    model: String(formData.get("model") || "").trim() || "gpt-image-2.5-flare",
    resolution: String(formData.get("resolution") || "").trim() || "1440p",
    ...(detailLevel ? { detail_level: detailLevel } : {}),
    aspect_ratio: String(formData.get("aspect_ratio") || "").trim() || "9:16",
    n: 1,
    relax_mode: relaxRaw === null ? true : String(relaxRaw).toLowerCase() !== "false",
    ...(refEntries.length ? { reference_image_urls: refEntries } : {}),
  };
}

export async function extractV1VideoPayloadFromMultipart(rawBody: ArrayBuffer, contentType: string): Promise<V1VideoRequestPayload> {
  const formData = await new Response(rawBody, {
    headers: { "content-type": contentType },
  }).formData();
  const prompt = String(formData.get("prompt") || "").trim();
  if (!prompt) {
    throw new Error("Cần nhập prompt trước khi tạo video qua MaiVideo API.");
  }

  const frameEntries: V1ReferenceImageEntry[] = [];
  for (const value of formData.getAll("images")) {
    if (typeof value === "string") {
      const clean = value.trim();
      if (clean) frameEntries.push(clean);
      continue;
    }
    if (typeof Blob !== "undefined" && value instanceof Blob) {
      frameEntries.push(
        await convertBlobEntryToDataUrlObject(value, `transition-frame-${frameEntries.length + 1}.png`),
      );
    }
  }
  if (frameEntries.length !== 2) {
    throw new Error("Transition cần đúng 2 ảnh: khung đầu và khung cuối.");
  }

  const duration = Number(formData.get("duration") || 5);
  const count = Number(formData.get("count") || 1);
  const seedRaw = formData.get("seed");
  const seed = seedRaw !== null && String(seedRaw).trim() !== "" ? Number(seedRaw) : undefined;
  const audioRaw = formData.get("audio");
  const offPeakRaw = formData.get("off_peak");

  return {
    prompt,
    model: String(formData.get("model") || "pixverse-c1").trim() || "pixverse-c1",
    quality: String(formData.get("quality") || "1080p").trim() || "1080p",
    duration: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 5,
    count: Number.isFinite(count) && count >= 1 ? Math.round(count) : 1,
    ...(seed !== undefined && Number.isFinite(seed) ? { seed: Math.round(seed) } : {}),
    audio: audioRaw === null ? false : String(audioRaw).toLowerCase() === "true",
    off_peak: offPeakRaw === null ? true : String(offPeakRaw).toLowerCase() !== "false",
    relax_mode: true,
    reference_image_urls: frameEntries,
  };
}

export async function proxyMaiVideoThenAndNowApi(request: Request, segments: string[]): Promise<NextResponse> {
  if (!isAllowedThenAndNowApiRequest(request.method, segments)) {
    return NextResponse.json({ detail: "Endpoint không được hỗ trợ." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const method = request.method.toUpperCase();
  const incomingUrl = new URL(request.url);
  const apiBaseUrl = resolveApiBaseUrl();

  if (method === "POST" && segments.length === 2 && segments[0] === "image-generation" && segments[1] === "import-reference-url") {
    return importExternalReferenceImage(request);
  }

  if (method === "GET" && segments.length === 2 && segments[0] === "media" && segments[1] === "images") {
    const authToken = readMaiVideoAuthCookie(request.headers.get("cookie")) || await resolveMaiVideoApiKey(request);
    if (!authToken) {
      return NextResponse.json({ success: true, items: [] }, { status: 200, headers: { "Cache-Control": "no-store" } });
    }
    try {
      const images = await listMaiVideoLibraryImages({
        session: { token: authToken, baseUrl: apiBaseUrl },
      });
      return NextResponse.json(
        {
          success: true,
          items: images.map((item) => ({
            id: item.id,
            kind: "image",
            title: item.name,
            file_name: item.fileName,
            file_url: item.fileUrl,
          })),
        },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      const libError = error instanceof MaiVideoLibraryError ? error : undefined;
      return NextResponse.json(
        { detail: libError?.message || "Không tải được danh sách ảnh từ thư viện MaiVideo." },
        { status: libError?.status || 502, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  const apiKey = await resolveMaiVideoApiKey(request);
  if (!apiKey) {
    return NextResponse.json(
      {
        detail: "Chưa cấu hình API key MaiVideo. Vui lòng thêm API key trong mục Cài đặt của StoryAI để tạo ảnh và video.",
        code: "MAIVIDEO_API_KEY_REQUIRED",
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Image catalog status -> GET /api/v1/image-generation/models
  if (method === "GET" && segments.length === 2 && segments[0] === "image-generation" && segments[1] === "status") {
    try {
      const upstream = await fetch(`${apiBaseUrl}/api/v1/image-generation/models`, {
        method: "GET",
        headers: buildApiKeyHeaders(apiKey),
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!upstream.ok) return forwardUpstreamResponse(upstream);
      const data = (await upstream.json().catch(() => null)) as Record<string, unknown> | null;
      return NextResponse.json(normalizeV1ImageModelsStatus(data), {
        status: 200,
        headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
      });
    } catch (error) {
      return upstreamFailureResponse(error);
    }
  }

  // Create image job -> POST /api/v1/image-generation
  if (method === "POST" && segments.length === 2 && segments[0] === "image-generation" && segments[1] === "bulk") {
    const incomingContentType = (request.headers.get("content-type") || "").toLowerCase();
    let v1Body: ReturnType<typeof buildV1ImagePayload>;
    if (incomingContentType.includes("application/json")) {
      let payload: ImageBulkJsonInput;
      try {
        payload = (await request.json()) as ImageBulkJsonInput;
      } catch {
        return NextResponse.json(
          { detail: "Nội dung JSON tạo ảnh không hợp lệ." },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }
      try {
        v1Body = buildV1ImagePayload(payload);
      } catch (validationError) {
        return NextResponse.json(
          { detail: validationError instanceof Error ? validationError.message : "Dữ liệu tạo ảnh không hợp lệ." },
          { status: 422, headers: { "Cache-Control": "no-store" } },
        );
      }
    } else {
      let rawBody: ArrayBuffer;
      try {
        rawBody = await request.arrayBuffer();
      } catch {
        return NextResponse.json(
          { detail: "Không đọc được nội dung yêu cầu gửi lên." },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }
      try {
        v1Body = await extractV1PayloadFromMultipart(rawBody, request.headers.get("content-type") || "");
      } catch (validationError) {
        return NextResponse.json(
          { detail: validationError instanceof Error ? validationError.message : "Dữ liệu multipart tạo ảnh không hợp lệ." },
          { status: 422, headers: { "Cache-Control": "no-store" } },
        );
      }
    }

    try {
      const upstream = await fetch(`${apiBaseUrl}/api/v1/image-generation`, {
        method: "POST",
        headers: buildApiKeyHeaders(apiKey, { "Content-Type": "application/json" }),
        body: JSON.stringify(v1Body),
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      return forwardUpstreamResponse(upstream);
    } catch (error) {
      return upstreamFailureResponse(error);
    }
  }

  // Poll or cancel image job -> /api/v1/image-generation/{jobId}[/cancel]
  if (
    segments[0] === "image-generation"
    && segments[1] === "bulk"
    && ((method === "GET" && segments.length === 3) || (method === "POST" && segments.length === 4 && segments[3] === "cancel"))
  ) {
    const encodedJobId = encodeURIComponent(segments[2]);
    if (method === "GET" && encodedJobId === "status") {
      const ids = incomingUrl.searchParams.getAll("job_ids");
      if (!ids.length || ids.length > 100 || !ids.every(isValidJobId)) {
        return NextResponse.json({ detail: "Cần từ 1 đến 100 mã ảnh hợp lệ." }, { status: 400 });
      }
    }
    const subPath = method === "POST" ? `${encodedJobId}/cancel` : encodedJobId;
    try {
      const upstream = await fetch(`${apiBaseUrl}/api/v1/image-generation/${subPath}${incomingUrl.search}`, {
        method,
        headers: buildApiKeyHeaders(apiKey),
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      return forwardUpstreamResponse(upstream);
    } catch (error) {
      return upstreamFailureResponse(error);
    }
  }

  const videoApiPath = resolveVideoApiPath();
  const videoStatusPath = resolveVideoStatusPath();

  // Transition video catalog status -> GET /api/v1/video-transition/models
  if (method === "GET" && segments.length === 2 && segments[0] === "pixverse-transition" && segments[1] === "status") {
    try {
      const upstream = await fetch(`${apiBaseUrl}${videoApiPath}/models`, {
        method: "GET",
        headers: buildApiKeyHeaders(apiKey),
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (upstream.status === 404) {
        await safeCancelBody(upstream);
        return NextResponse.json(
          { detail: "Máy chủ MaiVideo chưa bật endpoint Public API /api/v1/video-transition. Hãy cập nhật và khởi động lại backend MaiVideo." },
          { status: 404, headers: { "Cache-Control": "no-store" } },
        );
      }
      if (!upstream.ok) return forwardUpstreamResponse(upstream);
      const data = (await upstream.json().catch(() => null)) as Record<string, unknown> | null;
      return NextResponse.json(normalizeV1VideoModelsStatus(data), {
        status: 200,
        headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
      });
    } catch (error) {
      return upstreamFailureResponse(error);
    }
  }

  // Create transition video job -> POST /api/v1/video-transition
  if (method === "POST" && segments.length === 2 && segments[0] === "pixverse-transition" && segments[1] === "bulk") {
    const incomingContentType = (request.headers.get("content-type") || "").toLowerCase();
    let v1VideoBody: ReturnType<typeof buildV1VideoPayload>;
    if (incomingContentType.includes("application/json")) {
      let payload: TransitionBulkJsonInput;
      try {
        payload = (await request.json()) as TransitionBulkJsonInput;
      } catch {
        return NextResponse.json(
          { detail: "Nội dung JSON tạo video không hợp lệ." },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }
      try {
        v1VideoBody = buildV1VideoPayload(payload);
      } catch (validationError) {
        return NextResponse.json(
          { detail: validationError instanceof Error ? validationError.message : "Dữ liệu tạo video không hợp lệ." },
          { status: 422, headers: { "Cache-Control": "no-store" } },
        );
      }
    } else {
      let rawBody: ArrayBuffer;
      try {
        rawBody = await request.arrayBuffer();
      } catch {
        return NextResponse.json(
          { detail: "Không đọc được nội dung yêu cầu gửi lên." },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }
      try {
        v1VideoBody = await extractV1VideoPayloadFromMultipart(rawBody, request.headers.get("content-type") || "");
      } catch (validationError) {
        return NextResponse.json(
          { detail: validationError instanceof Error ? validationError.message : "Dữ liệu multipart tạo video không hợp lệ." },
          { status: 422, headers: { "Cache-Control": "no-store" } },
        );
      }
    }

    try {
      const upstream = await fetch(`${apiBaseUrl}${videoApiPath}`, {
        method: "POST",
        headers: buildApiKeyHeaders(apiKey, { "Content-Type": "application/json" }),
        body: JSON.stringify(v1VideoBody),
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (upstream.status === 404) {
        await safeCancelBody(upstream);
        return NextResponse.json(
          { detail: "Máy chủ MaiVideo chưa bật endpoint Public API /api/v1/video-transition. Hãy cập nhật và khởi động lại backend MaiVideo." },
          { status: 404, headers: { "Cache-Control": "no-store" } },
        );
      }
      return forwardUpstreamResponse(upstream);
    } catch (error) {
      return upstreamFailureResponse(error);
    }
  }

  // Batch reads use /video-transition/status with repeated job_ids. Keep
  // the single-job path for clients with an older StoryAI page open.
  if (
    segments[0] === "pixverse-transition"
    && segments[1] === "bulk"
    && ((method === "GET" && segments.length === 3) || (method === "POST" && segments.length === 4 && segments[3] === "cancel"))
  ) {
    const encodedJobId = encodeURIComponent(segments[2]);
    if (method === "GET" && encodedJobId === "status") {
      const ids = incomingUrl.searchParams.getAll("job_ids");
      if (!ids.length || ids.length > 100 || !ids.every(isValidJobId)) {
        return NextResponse.json({ detail: "Cần từ 1 đến 100 mã video hợp lệ." }, { status: 400 });
      }
    }
    const subPath = method === "POST" ? `${encodedJobId}/cancel` : encodedJobId;
    try {
      const upstream = await fetch(`${apiBaseUrl}${videoStatusPath}/${subPath}${incomingUrl.search}`, {
        method,
        headers: buildApiKeyHeaders(apiKey),
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      return forwardUpstreamResponse(upstream);
    } catch (error) {
      return upstreamFailureResponse(error);
    }
  }

  return NextResponse.json({ detail: "Endpoint không được hỗ trợ." }, { status: 404, headers: { "Cache-Control": "no-store" } });
}

export async function proxyMaiVideoThenAndNowStatic(request: Request, segments: string[]): Promise<NextResponse> {
  const safeSegments = sanitizeStaticPathSegments(segments);
  if (!safeSegments) {
    return NextResponse.json({ detail: "Đường dẫn tệp không hợp lệ." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const apiKey = await resolveMaiVideoApiKey(request);
  const cookieToken = readMaiVideoAuthCookie(request.headers.get("cookie"));
  if (!apiKey && !cookieToken) {
    return NextResponse.json(
      { detail: "Chưa cấu hình API key MaiVideo. Vui lòng thêm API key trong mục Cài đặt của StoryAI." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const incomingUrl = new URL(request.url);
  const filteredSearchParams = new URLSearchParams();
  for (const key of STATIC_ALLOWED_QUERY_KEYS) {
    const value = incomingUrl.searchParams.get(key);
    if (value !== null) filteredSearchParams.set(key, value);
  }
  const query = filteredSearchParams.toString();
  const baseUrl = resolveApiBaseUrl();
  const encodedPath = safeSegments.map((segment) => encodeURIComponent(segment)).join("/");
  const upstreamUrl = `${baseUrl}/static/${encodedPath}${query ? `?${query}` : ""}`;
  const verb = request.method.toUpperCase() === "HEAD" ? "HEAD" : "GET";

  let upstream: Response | null = null;
  if (apiKey) {
    const apiKeyHeaders = new Headers();
    apiKeyHeaders.set("X-API-Key", apiKey);
    for (const name of ["range", "if-none-match", "if-modified-since", "accept"]) {
      const value = request.headers.get(name);
      if (value) apiKeyHeaders.set(name, value);
    }
    try {
      upstream = await fetch(upstreamUrl, {
        method: verb,
        headers: apiKeyHeaders,
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch (error) {
      if (!cookieToken) {
        return upstreamFailureResponse(error, "Không thể tải tệp media từ máy chủ MaiVideo.");
      }
      upstream = null;
    }
  }

  if (cookieToken && (!upstream || upstream.status === 401 || upstream.status === 403)) {
    await safeCancelBody(upstream);
    try {
      upstream = await fetch(upstreamUrl, {
        method: verb,
        headers: buildAuthHeaders(cookieToken, request, ["range", "if-none-match", "if-modified-since", "accept"]),
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch (error) {
      return upstreamFailureResponse(error, "Không thể tải tệp media từ máy chủ MaiVideo.");
    }
  }

  if (!upstream) {
    return NextResponse.json(
      { detail: "Không thể tải tệp media từ máy chủ MaiVideo." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }

  const responseHeaders = new Headers();
  for (const name of [
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
    "content-disposition",
    "etag",
    "last-modified",
  ]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  responseHeaders.set("Cache-Control", "private, max-age=300");
  responseHeaders.set("X-Content-Type-Options", "nosniff");

  const nullBodyStatus = verb === "HEAD" || [204, 205, 304].includes(upstream.status);
  return new NextResponse(nullBodyStatus ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}
