import { NextResponse } from "next/server";
import { claimLegacySeedanceAccounts } from "./seedance-accounts";
import { claimLegacyWorkspace } from "./server-store";
import { AUTH_TIMEOUT_MS, clearLegacyMaiVideoAuthCookie, normalizeAuthUser, readMaiVideoAuthCookie, resolveMaiVideoAuthBaseUrl, serializeMaiVideoAuthCookie } from "./maivideo-auth-shared";

function upstreamMessage(payload: unknown, status: number) {
  if (payload && typeof payload === "object") {
    const body = payload as Record<string, unknown>;
    const message = typeof body.detail === "string" ? body.detail : typeof body.error === "string" ? body.error : "";
    if (message.trim()) return message.trim().slice(0, 300);
  }
  return status === 401 ? "Email hoặc mật khẩu MaiVideo không đúng." : `MaiVideo từ chối yêu cầu (${status}).`;
}

async function claimWorkspace(userId: string) {
  await claimLegacyWorkspace(userId);
  await claimLegacySeedanceAccounts(userId);
}

export async function proxyMaiVideoPasswordAuth(
  request: Request,
  route: "login" | "register",
  payload: Record<string, string>,
) {
  const baseUrl = resolveMaiVideoAuthBaseUrl(request);
  const signal = AbortSignal.timeout(AUTH_TIMEOUT_MS);
  let upstream: Response;
  let body: Record<string, unknown>;
  try {
    upstream = await fetch(`${baseUrl}/api/auth/${route}`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal,
    });
    // Keep the deadline active until the complete response has arrived.
    const raw = await upstream.text();
    try { body = JSON.parse(raw) ?? {}; }
    catch { body = {}; }
  } catch {
    if (signal.aborted) {
      return NextResponse.json({ code: "MAIVIDEO_AUTH_TIMEOUT", message: "MaiVideo phản hồi quá chậm. Vui lòng thử lại sau ít phút." }, { status: 504 });
    }
    return NextResponse.json({ code: "MAIVIDEO_AUTH_UNAVAILABLE", message: "StoryAI không kết nối được với máy chủ đăng nhập MaiVideo. Vui lòng thử lại sau ít phút." }, { status: 502 });
  }

  if (upstream.status >= 500) {
    return NextResponse.json({ code: "MAIVIDEO_AUTH_UNAVAILABLE", message: "Máy chủ đăng nhập MaiVideo đang gặp sự cố. Vui lòng thử lại sau ít phút." }, { status: 503 });
  }
  if (!upstream.ok) {
    return NextResponse.json({ code: "MAIVIDEO_AUTH_FAILED", message: upstreamMessage(body, upstream.status) }, { status: upstream.status });
  }

  const token = typeof body.token === "string" ? body.token.trim() : "";
  const user = normalizeAuthUser(body.user);
  if (!token || token.length > 4_096 || !user) {
    return NextResponse.json({ code: "MAIVIDEO_AUTH_INVALID_RESPONSE", message: "MaiVideo chưa trả về phiên đăng nhập hợp lệ. Vui lòng thử lại." }, { status: 502 });
  }

  try {
    await claimWorkspace(user.id);
  } catch {
    return NextResponse.json({ code: "STORYAI_WORKSPACE_UNAVAILABLE", message: "Không thể khởi tạo dữ liệu project cho tài khoản này. Vui lòng thử lại." }, { status: 503 });
  }

  const response = NextResponse.json({ success: true, user }, {
    status: route === "register" ? 201 : upstream.status,
    headers: { "Cache-Control": "no-store" },
  });
  response.headers.append("Set-Cookie", serializeMaiVideoAuthCookie(request, token, 30 * 24 * 60 * 60));
  response.headers.append("Set-Cookie", clearLegacyMaiVideoAuthCookie(request));
  response.headers.append("Set-Cookie", `storyai_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`);
  return response;
}

export async function logoutMaiVideoSession(request: Request) {
  const token = readMaiVideoAuthCookie(request.headers.get("cookie"));
  if (token) {
    const baseUrl = resolveMaiVideoAuthBaseUrl(request);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(10_000, AUTH_TIMEOUT_MS));
    try {
      await fetch(`${baseUrl}/api/auth/logout`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-Auth-Token": token },
        body: "{}",
        cache: "no-store",
        signal: controller.signal,
      });
    } catch {
      // Clear the local browser session even when MaiVideo is temporarily unavailable.
    } finally {
      clearTimeout(timeout);
    }
  }

  const response = new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  response.headers.append("Set-Cookie", serializeMaiVideoAuthCookie(request, "", 0));
  response.headers.append("Set-Cookie", clearLegacyMaiVideoAuthCookie(request));
  response.headers.append("Set-Cookie", `storyai_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`);
  return response;
}
