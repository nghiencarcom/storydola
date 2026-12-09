import { NextResponse } from "next/server";
import { readMaiVideoAuthCookie, resolveMaiVideoAuthBaseUrl } from "./maivideo-auth-shared";

const JOB_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const UPSTREAM_TIMEOUT_MS = 120_000;
const STATIC_ALLOWED_QUERY_KEYS = new Set(["thumb", "download"]);

function isValidJobId(segment: string): boolean {
  return JOB_ID_PATTERN.test(segment) && segment !== "." && segment !== ".." && !segment.includes("..");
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

export async function proxyMaiVideoThenAndNowApi(request: Request, segments: string[]): Promise<NextResponse> {
  if (!isAllowedThenAndNowApiRequest(request.method, segments)) {
    return NextResponse.json({ detail: "Endpoint không được hỗ trợ." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const token = readMaiVideoAuthCookie(request.headers.get("cookie"));
  if (!token) {
    return NextResponse.json(
      { detail: "Phiên MaiVideo đã hết hạn. Vui lòng đăng nhập lại." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const incomingUrl = new URL(request.url);
  const baseUrl = resolveMaiVideoAuthBaseUrl(request);
  const encodedPath = segments.map((segment) => encodeURIComponent(segment)).join("/");
  const upstreamUrl = `${baseUrl}/api/${encodedPath}${incomingUrl.search}`;

  const upstreamHeaders = buildAuthHeaders(token, request, ["content-type", "accept"]);
  let body: Buffer | undefined;
  if (request.method.toUpperCase() === "POST") {
    try {
      const rawBody = await request.arrayBuffer();
      if (rawBody.byteLength > 0) {
        body = Buffer.from(rawBody);
      }
    } catch {
      return NextResponse.json(
        { detail: "Không đọc được nội dung yêu cầu gửi lên." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: request.method.toUpperCase(),
      headers: upstreamHeaders,
      body: body ? new Uint8Array(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return NextResponse.json(
      { detail: "Không thể kết nối máy chủ MaiVideo. Vui lòng thử lại." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }

  const responseHeaders = new Headers();
  for (const name of ["content-type", "content-disposition", "x-request-id"]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.set("X-Content-Type-Options", "nosniff");

  return new NextResponse(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export async function proxyMaiVideoThenAndNowStatic(request: Request, segments: string[]): Promise<NextResponse> {
  const safeSegments = sanitizeStaticPathSegments(segments);
  if (!safeSegments) {
    return NextResponse.json({ detail: "Đường dẫn tệp không hợp lệ." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const token = readMaiVideoAuthCookie(request.headers.get("cookie"));
  if (!token) {
    return NextResponse.json(
      { detail: "Phiên MaiVideo đã hết hạn. Vui lòng đăng nhập lại." },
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
  const baseUrl = resolveMaiVideoAuthBaseUrl(request);
  const encodedPath = safeSegments.map((segment) => encodeURIComponent(segment)).join("/");
  const upstreamUrl = `${baseUrl}/static/${encodedPath}${query ? `?${query}` : ""}`;

  const upstreamHeaders = buildAuthHeaders(token, request, ["range", "if-none-match", "if-modified-since", "accept"]);
  const verb = request.method.toUpperCase() === "HEAD" ? "HEAD" : "GET";

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: verb,
      headers: upstreamHeaders,
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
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
