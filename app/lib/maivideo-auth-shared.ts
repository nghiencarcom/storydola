export type MaiVideoAuthUser = {
  id: string;
  email: string;
  name: string;
  role?: string;
};

export const MAIVIDEO_AUTH_COOKIE = process.env.MAIVIDEO_AUTH_COOKIE?.trim() || "maivideo_auth";

const REMOTE_AUTH_BASE_URL = (process.env.MAIVIDEO_AUTH_BASE_URL?.trim() || "https://maivideo.top").replace(/\/$/, "");
// Local StoryAI should authenticate against the same production MaiVideo
// identity that owns public Seedance API keys. Set this explicitly to a local
// MaiVideo URL only when developing against a separate local account store.
const LOCAL_AUTH_BASE_URL = (process.env.MAIVIDEO_AUTH_LOCAL_BASE_URL?.trim() || REMOTE_AUTH_BASE_URL).replace(/\/$/, "");
export const AUTH_TIMEOUT_MS = Math.max(2_000, Number(process.env.MAIVIDEO_AUTH_TIMEOUT_MS) || 90_000);
const AUTH_CACHE_TTL_MS = Math.max(0, Number(process.env.MAIVIDEO_AUTH_CACHE_TTL_MS) || 30_000);
const authUserCache = new Map<string, { user: MaiVideoAuthUser | null; expiresAt: number }>();

function hostnameFromHeader(value: string) {
  const first = value.split(",", 1)[0]?.trim();
  if (!first) return "";
  try {
    return new URL(`http://${first}`).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return first.toLowerCase().split(":", 1)[0];
  }
}

export function resolveMaiVideoAuthBaseUrl(request: Pick<Request, "url" | "headers">) {
  const forwardedHost = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  const host = hostnameFromHeader(forwardedHost) || hostnameFromHeader(new URL(request.url).host);
  return ["localhost", "127.0.0.1", "::1"].includes(host) ? LOCAL_AUTH_BASE_URL : REMOTE_AUTH_BASE_URL;
}

export function readMaiVideoAuthCookie(cookieHeader: string | null | undefined) {
  for (const part of (cookieHeader || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== MAIVIDEO_AUTH_COOKIE) continue;
    const rawValue = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return "";
}

export function normalizeAuthUser(value: unknown): MaiVideoAuthUser | null {
  if (!value || typeof value !== "object") return null;
  const user = value as Record<string, unknown>;
  const id = String(user.id || "").trim();
  const email = String(user.email || "").trim().toLowerCase();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const displayName = String(user.name || user.display_name || user.displayName || "").trim();
  const name = Array.from(displayName).slice(0, 120).join("") || email.split("@")[0];
  const role = typeof user.role === "string" ? user.role.slice(0, 40) : undefined;
  return { id, email, name, ...(role ? { role } : {}) };
}

// Match the proxy's Retry-After so parallel tabs cannot hammer /auth/me on overload.
const authBusyUntil = new Map<string, number>();
const authChecksInFlight = new Map<string, Promise<MaiVideoAuthUser | null>>();

export class MaiVideoAuthUnavailable extends Error {
  static readonly userMessage = "Chưa thể xác minh phiên đăng nhập với MaiVideo. Vui lòng thử lại sau ít phút.";

  constructor() {
    super(MaiVideoAuthUnavailable.userMessage);
  }
}

async function cacheKey(baseUrl: string, token: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${baseUrl}:${token}`));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyMaiVideoAuthToken(token: string, baseUrl: string): Promise<MaiVideoAuthUser | null> {
  const rawToken = token.trim();
  if (!rawToken || rawToken.length > 4_096) return null;
  const key = await cacheKey(baseUrl, rawToken);
  const cached = authUserCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.user;
  if (cached) authUserCache.delete(key);

  if ((authBusyUntil.get(key) ?? 0) > Date.now()) throw new MaiVideoAuthUnavailable();
  authBusyUntil.delete(key);
  const existingCheck = authChecksInFlight.get(key);
  if (existingCheck) return existingCheck;
  const pending = fetchAuthUser(rawToken, baseUrl, key).then(user => {
    // Cache only verified identities and explicit rejections, never outages.
    if (authUserCache.size > 1_000) authUserCache.clear();
    const ttl = user ? AUTH_CACHE_TTL_MS : Math.min(AUTH_CACHE_TTL_MS, 2_000);
    authUserCache.set(key, { user, expiresAt: Date.now() + ttl });
    return user;
  });
  authChecksInFlight.set(key, pending);
  try { return await pending; }
  finally { if (authChecksInFlight.get(key) === pending) authChecksInFlight.delete(key); }
}

async function fetchAuthUser(rawToken: string, baseUrl: string, key: string): Promise<MaiVideoAuthUser | null> {
  const signal = AbortSignal.timeout(AUTH_TIMEOUT_MS);
  // Only retry the read-only session check, within a single timeout budget.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 300));
    if (signal.aborted) break;
    try {
      const response = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Accept: "application/json", Authorization: `Bearer ${rawToken}`, "X-Auth-Token": rawToken },
        cache: "no-store",
        signal,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        if (response.status === 401 || response.status === 403) return null;
        if (response.status === 503) {
          if (authBusyUntil.size >= 1_000) authBusyUntil.clear();
          authBusyUntil.set(key, Date.now() + 5_000);
          break;
        }
        if (response.status >= 500) continue;
        break;
      }
      const payload = await response.json();
      const user = normalizeAuthUser(payload?.user);
      if (user) return user;
      break;
    } catch {
      if (signal.aborted) break;
    }
  }
  throw new MaiVideoAuthUnavailable();
}

export function serializeMaiVideoAuthCookie(request: Pick<Request, "url" | "headers">, token: string, maxAge: number) {
  const url = new URL(request.url);
  const secure = url.protocol === "https:" || request.headers.get("x-forwarded-proto")?.split(",", 1)[0]?.trim() === "https";
  return `${MAIVIDEO_AUTH_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAge))}${secure ? "; Secure" : ""}`;
}

export function clearLegacyMaiVideoAuthCookie(request: Pick<Request, "url" | "headers">) {
  const url = new URL(request.url);
  const secure = url.protocol === "https:" || request.headers.get("x-forwarded-proto")?.split(",", 1)[0]?.trim() === "https";
  return `${MAIVIDEO_AUTH_COOKIE}=; Domain=.maivideo.top; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}
