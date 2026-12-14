import { execFile, spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { DATA_DIR } from "./data-directory";

const execFileAsync = promisify(execFile);

export type LocalRevealTarget = "file" | "dir";

export function isLocalRevealRequest(request: Request): LocalRevealTarget | null {
  if (request.headers.get("x-storyai-local-action") !== "reveal") return null;
  const value = new URL(request.url).searchParams.get("reveal");
  if (value === "dir") return "dir";
  if (value === "1" || value === "file") return "file";
  return null;
}

export async function launchLocalFileReveal(
  resolvedPath: string,
  target: LocalRevealTarget = "file",
  isDirectory = false,
): Promise<void> {
  if (process.env.STORYAI_DISABLE_OS_OPEN === "1") return;
  const openDir = target === "dir" || isDirectory;
  const dirPath = isDirectory ? resolvedPath : path.dirname(resolvedPath);

  if (process.platform === "darwin") {
    await execFileAsync("open", openDir ? [dirPath] : ["-R", resolvedPath]);
    return;
  }

  if (process.platform === "win32") {
    const args = openDir ? [dirPath] : [`/select,${resolvedPath}`];
    await new Promise<void>((resolve, reject) => {
      const child = spawn("explorer.exe", args, {
        detached: true,
        stdio: "ignore",
        windowsVerbatimArguments: true,
      });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const child = spawn("xdg-open", [dirPath], {
      detached: true,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export async function revealLocalPathResponse(
  resolvedPath: string,
  target: LocalRevealTarget = "file",
  missingMessage = "Không tìm thấy file trên máy.",
): Promise<NextResponse> {
  const normalizedDataDir = path.resolve(DATA_DIR);
  const normalizedPath = path.resolve(resolvedPath);
  if (normalizedPath !== normalizedDataDir && !normalizedPath.startsWith(`${normalizedDataDir}${path.sep}`)) {
    return NextResponse.json({ message: "Đường dẫn nằm ngoài thư mục dữ liệu StoryAI." }, { status: 403 });
  }

  let details;
  try {
    details = await stat(normalizedPath);
  } catch {
    return NextResponse.json({ message: missingMessage }, { status: 404 });
  }

  try {
    await launchLocalFileReveal(normalizedPath, target, details.isDirectory());
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Không thể mở trình quản lý tệp trên máy.";
    return NextResponse.json({ message: `Không mở được file trên máy: ${detail}` }, { status: 500 });
  }

  const directory = details.isDirectory() ? normalizedPath : path.dirname(normalizedPath);
  return NextResponse.json(
    { ok: true, path: normalizedPath, directory },
    { headers: { "Cache-Control": "no-store" } },
  );
}
