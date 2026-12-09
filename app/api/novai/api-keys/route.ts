import { NextResponse } from "next/server";
import { listNovAiApiKeyStatus, novAiApiKeyEncryptionReady, saveNovAiApiKey, verifyNovAiApiKey } from "../../../lib/novai-api-keys";

export const runtime = "nodejs";

function errorResponse(cause: unknown) {
  const code = cause instanceof Error ? cause.message : "NOVAI_CONNECTION_FAILED";
  const serviceStatus = code.match(/^NOVAI_SERVICE_UNAVAILABLE_(\d{3})$/)?.[1];
  const rejectedStatus = code.match(/^NOVAI_API_KEY_REJECTED_(\d{3})$/)?.[1];
  const messages: Record<string, string> = {
    NOVAI_CREDENTIALS_ENCRYPTION_KEY_REQUIRED: "Máy chủ chưa cấu hình khóa mã hóa API key. Cần STORYAI_CREDENTIALS_ENCRYPTION_KEY hoặc SEEDANCE_CREDENTIALS_ENCRYPTION_KEY dài ít nhất 32 ký tự.",
    NOVAI_API_KEY_INVALID: "API key Nov AI không hợp lệ hoặc đã bị thu hồi. Hãy kiểm tra key trong nov.ai.vn.",
    NOVAI_API_KEY_INPUT_REQUIRED: "Hãy nhập API key Nov AI.",
    NOVAI_RATE_LIMITED: "Nov AI đang giới hạn số lần kiểm tra. Vui lòng thử lại sau.",
    NOVAI_CONNECTION_FAILED: "Không kết nối được Nov AI để xác thực API key.",
    NOVAI_API_KEY_STORE_UNAVAILABLE: "Không thể đọc hoặc lưu API key Nov AI.",
  };
  const message = messages[code]
    || (serviceStatus ? `Nov AI đang lỗi (HTTP ${serviceStatus}). Thử lại sau.` : "")
    || (rejectedStatus ? `Nov AI từ chối yêu cầu xác thực (HTTP ${rejectedStatus}).` : "")
    || "Không thể lưu API key Nov AI.";
  const status = code === "NOVAI_CREDENTIALS_ENCRYPTION_KEY_REQUIRED" ? 503
    : code === "NOVAI_RATE_LIMITED" ? 429
      : code === "NOVAI_CONNECTION_FAILED" || serviceStatus ? 502
        : code === "NOVAI_API_KEY_STORE_UNAVAILABLE" ? 500
          : 400;
  return NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  try {
    return NextResponse.json(await listNovAiApiKeyStatus(), { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return errorResponse(cause);
  }
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => ({})) as { apiKey?: unknown };
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (!apiKey) return errorResponse(new Error("NOVAI_API_KEY_INPUT_REQUIRED"));
  if (apiKey.length > 1_000) return NextResponse.json({ message: "API key không hợp lệ." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  if (!novAiApiKeyEncryptionReady()) return errorResponse(new Error("NOVAI_CREDENTIALS_ENCRYPTION_KEY_REQUIRED"));
  try {
    await verifyNovAiApiKey(apiKey);
    const saved = await saveNovAiApiKey(apiKey);
    return NextResponse.json({ saved, ...(await listNovAiApiKeyStatus()) }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return errorResponse(cause);
  }
}
