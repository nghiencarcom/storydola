import { NextResponse } from "next/server";
import { listMaxH3ApiKeyStatus, maxH3ApiKeyEncryptionReady, saveMaxH3ApiKey, verifyMaxH3ApiKey } from "../../../lib/maxh3-api-keys";

export const runtime = "nodejs";

function errorResponse(cause: unknown) {
  const code = cause instanceof Error ? cause.message : "MAXH3_CONNECTION_FAILED";
  const serviceStatus = code.match(/^MAXH3_SERVICE_UNAVAILABLE_(\d{3})$/)?.[1];
  const rejectedStatus = code.match(/^MAXH3_API_KEY_REJECTED_(\d{3})$/)?.[1];
  const messages: Record<string, string> = {
    MAXH3_CREDENTIALS_ENCRYPTION_KEY_REQUIRED: "Máy chủ chưa cấu hình khóa mã hóa API key. Cần STORYAI_CREDENTIALS_ENCRYPTION_KEY hoặc SEEDANCE_CREDENTIALS_ENCRYPTION_KEY dài ít nhất 32 ký tự.",
    MAXH3_API_KEY_INVALID: "API key MaxH3 không hợp lệ hoặc đã bị thu hồi. Hãy kiểm tra key trong maxh3.shop/api-keys.",
    MAXH3_API_KEY_INPUT_REQUIRED: "Hãy nhập API key MaxH3.",
    MAXH3_RATE_LIMITED: "MaxH3 đang giới hạn số lần kiểm tra. Vui lòng thử lại sau.",
    MAXH3_CONNECTION_FAILED: "Không kết nối được MaxH3 để xác thực API key.",
    MAXH3_API_KEY_STORE_UNAVAILABLE: "Không thể đọc hoặc lưu API key MaxH3.",
  };
  const message = messages[code]
    || (serviceStatus ? `MaxH3 đang lỗi (HTTP ${serviceStatus}). Thử lại sau.` : "")
    || (rejectedStatus ? `MaxH3 từ chối yêu cầu xác thực (HTTP ${rejectedStatus}).` : "")
    || "Không thể lưu API key MaxH3.";
  const status = code === "MAXH3_CREDENTIALS_ENCRYPTION_KEY_REQUIRED" ? 503
    : code === "MAXH3_RATE_LIMITED" ? 429
      : code === "MAXH3_CONNECTION_FAILED" || serviceStatus ? 502
        : code === "MAXH3_API_KEY_STORE_UNAVAILABLE" ? 500
          : 400;
  return NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  try {
    return NextResponse.json(await listMaxH3ApiKeyStatus(), { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return errorResponse(cause);
  }
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => ({})) as { apiKey?: unknown };
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (!apiKey) return errorResponse(new Error("MAXH3_API_KEY_INPUT_REQUIRED"));
  if (apiKey.length > 1_000) return NextResponse.json({ message: "API key không hợp lệ." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  if (!maxH3ApiKeyEncryptionReady()) return errorResponse(new Error("MAXH3_CREDENTIALS_ENCRYPTION_KEY_REQUIRED"));
  try {
    await verifyMaxH3ApiKey(apiKey);
    const saved = await saveMaxH3ApiKey(apiKey);
    return NextResponse.json({ saved, ...(await listMaxH3ApiKeyStatus()) }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return errorResponse(cause);
  }
}
