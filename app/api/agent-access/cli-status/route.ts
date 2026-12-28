import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { getAgentMcpTargetAvailability, getCodingAgentCliStatuses } from "../../../lib/coding-agent-cli";
import { getCurrentUserId } from "../../../lib/auth-server";

export const runtime = "nodejs";
const execFileAsync = promisify(execFile);

export async function GET() {
  try {
    await getCurrentUserId();
    const agents = await getCodingAgentCliStatuses();
    const mcpTargets = await getAgentMcpTargetAvailability(agents);
    return NextResponse.json({ agents, mcpTargets }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để kiểm tra Code Agent." }, { status: 401 });
  }
}

export async function POST(request: Request) {
  try {
    await getCurrentUserId();
  } catch {
    return NextResponse.json({ message: "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để cài đặt Code Agent." }, { status: 401 });
  }

  const body = await request.json().catch(() => ({})) as { agent?: unknown };
  if (body.agent !== "antigravity" && body.agent !== "gemini") {
    return NextResponse.json({ message: "Hiện chỉ hỗ trợ cài đặt tự động CLI cho Antigravity và Gemini." }, { status: 400 });
  }

  try {
    if (body.agent === "antigravity") {
      if (process.platform === "win32") {
        await execFileAsync(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "irm https://antigravity.google/cli/install.ps1 | iex"],
          { timeout: 180_000, windowsHide: true },
        );
      } else {
        await execFileAsync(
          "/bin/bash",
          ["-c", "curl -fsSL https://antigravity.google/cli/install.sh | bash"],
          { timeout: 180_000 },
        );
      }
    } else {
      const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
      await execFileAsync(
        npmBin,
        ["install", "-g", "@google/gemini-cli"],
        { timeout: 180_000, windowsHide: true, shell: process.platform === "win32" },
      );
    }

    const agents = await getCodingAgentCliStatuses();
    const mcpTargets = await getAgentMcpTargetAvailability(agents);
    const installed = Boolean(agents.find((item) => item.id === body.agent)?.available);
    if (!installed) {
      const cliName = body.agent === "antigravity" ? "agy" : "gemini";
      return NextResponse.json(
        { message: `Đã chạy bộ cài nhưng chưa tìm thấy lệnh ${cliName}. Hãy kiểm tra kết nối mạng hoặc chạy lệnh cài trong Terminal.` },
        { status: 500 },
      );
    }
    return NextResponse.json({ installed: true, agents, mcpTargets }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    const cliName = body.agent === "antigravity" ? "agy CLI" : "Gemini CLI";
    return NextResponse.json(
      { message: cause instanceof Error ? cause.message : `Không thể tự cài ${cliName}. Hãy thử chạy lệnh cài trực tiếp trong Terminal/PowerShell.` },
      { status: 500 },
    );
  }
}
