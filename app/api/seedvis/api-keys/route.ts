import { NextResponse } from "next/server";
import { listSeedvisApiKeyStatus, seedvisApiKeyEncryptionReady, saveSeedvisApiKey, verifySeedvisApiKey } from "../../../lib/seedvis-api-keys";

export const runtime = "nodejs";

function errorResponse(cause: unknown) {
  const code = cause instanceof Error ? cause.message : "SEEDVIS_CONNECTION_FAILED";
  const serviceStatus = code.match(/^SEEDVIS_SERVICE_UNAVAILABLE_(\d{3})$/)?.[1];
  const rejectedStatus = code.match(/^SEEDVIS_API_KEY_REJECTED_(\d{3})$/)?.[1];
  const messages: Record<string, string> = {
    SEEDVIS_CREDENTIALS_ENCRYPTION_KEY_REQUIRED: "Máy chủ chưa cấu hình khóa mã hóa API key. Cần STORYAI_CREDENTIALS_ENCRYPTION_KEY hoặc SEEDANCE_CREDENTIALS_ENCRYPTION_KEY dài ít nhất 32 ký tự.",
    SEEDVIS_API_KEY_INVALID: "API key Seedvis không hợp lệ hoặc đã bị thu hồi. Hãy kiểm tra key tại seedvis.com/api-docs.",
    SEEDVIS_API_ACCESS_FORBIDDEN: "Gói hoặc API key Seedvis hiện tại chưa có quyền gọi API.",
    SEEDVIS_API_KEY_INPUT_REQUIRED: "Hãy nhập API key Seedvis.",
    SEEDVIS_RATE_LIMITED: "Seedvis đang giới hạn số lần kiểm tra. Vui lòng thử lại sau.",
    SEEDVIS_CONNECTION_FAILED: "Không kết nối được Seedvis để xác thực API key.",
    SEEDVIS_API_KEY_STORE_UNAVAILABLE: "Không thể đọc hoặc lưu API key Seedvis.",
  };
  const message = messages[code]
    || (serviceStatus ? `Seedvis đang lỗi (HTTP ${serviceStatus}). Thử lại sau.` : "")
    || (rejectedStatus ? `Seedvis từ chối yêu cầu xác thực (HTTP ${rejectedStatus}).` : "")
    || "Không thể lưu API key Seedvis.";
  const status = code === "SEEDVIS_CREDENTIALS_ENCRYPTION_KEY_REQUIRED" ? 503
    : code === "SEEDVIS_RATE_LIMITED" ? 429
      : code === "SEEDVIS_CONNECTION_FAILED" || serviceStatus ? 502
        : code === "SEEDVIS_API_KEY_STORE_UNAVAILABLE" ? 500
          : code === "SEEDVIS_API_ACCESS_FORBIDDEN" ? 403
            : 400;
  return NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  try {
    return NextResponse.json(await listSeedvisApiKeyStatus(), { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return errorResponse(cause);
  }
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => ({})) as { apiKey?: unknown };
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (!apiKey) return errorResponse(new Error("SEEDVIS_API_KEY_INPUT_REQUIRED"));
  if (apiKey.length > 1_000) return NextResponse.json({ message: "API key không hợp lệ." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  if (!seedvisApiKeyEncryptionReady()) return errorResponse(new Error("SEEDVIS_CREDENTIALS_ENCRYPTION_KEY_REQUIRED"));
  try {
    await verifySeedvisApiKey(apiKey);
    const saved = await saveSeedvisApiKey(apiKey);
    return NextResponse.json({ saved, ...(await listSeedvisApiKeyStatus()) }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return errorResponse(cause);
  }
}
