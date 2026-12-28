import { NextResponse } from "next/server";
import { listCodingAgentSessions } from "../../../lib/coding-agent-cli";
import { isCodingAgentId } from "../../../lib/coding-agent-models";
import { getCurrentUserId } from "../../../lib/auth-server";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await getCurrentUserId();
  } catch {
    return NextResponse.json({ message: "Vui lòng đăng nhập để tải danh sách hội thoại." }, { status: 401 });
  }

  const url = new URL(request.url);
  const agent = url.searchParams.get("agent") || "";
  if (!isCodingAgentId(agent)) {
    return NextResponse.json({ message: "Chọn Codex, Claude Code, Antigravity hoặc Gemini CLI." }, { status: 400 });
  }

  const sessions = await listCodingAgentSessions(agent, 30);
  return NextResponse.json({ agent, sessions }, { headers: { "Cache-Control": "no-store" } });
}
