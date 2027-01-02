import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../lib/auth-server";

export const runtime = "nodejs";

const execFileAsync = promisify(execFile);
const DEFAULT_REPO = "nghiencarcom/storydola";
const UPDATE_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedUpdateStatus: UpdateCheckResult | null = null;
let cachedUpdateAt = 0;

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function readCurrentVersion(): string {
  try {
    const pkgPath = path.join(process.cwd(), "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { version?: string };
    return String(pkg.version || "0.1.0").replace(/^v/i, "");
  } catch {
    return "0.1.0";
  }
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i += 1) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

type UpdateCheckResult = {
  mode: "github_release" | "git" | "up_to_date";
  hasUpdate: boolean;
  canAutoApply: boolean;
  currentVersion: string;
  latestVersion: string | null;
  commitsBehind: number;
  releaseUrl: string | null;
  assetUrl: string | null;
  assetName: string | null;
  note: string;
};

function selectReleaseAsset(assets: Array<{ name?: string; browser_download_url?: string }>) {
  const items = assets.filter((a) => typeof a?.name === "string" && typeof a?.browser_download_url === "string");
  if (process.platform === "darwin") {
    const isArm = process.arch === "arm64";
    const archRe = isArm ? /(aarch64|arm64)/i : /(x64|x86_64|intel)/i;
    return items.find((a) => /\.dmg$/i.test(a.name!) && archRe.test(a.name!))
      || items.find((a) => /\.dmg$/i.test(a.name!))
      || undefined;
  }
  if (process.platform === "win32") {
    const is32 = process.arch === "ia32";
    const archRe = is32 ? /(x86|32)/i : /(x64|amd64|64)/i;
    return items.find((a) => /\.exe$/i.test(a.name!) && /setup/i.test(a.name!) && archRe.test(a.name!))
      || items.find((a) => /\.exe$/i.test(a.name!) && archRe.test(a.name!))
      || items.find((a) => /\.msi$/i.test(a.name!) && archRe.test(a.name!))
      || items.find((a) => /\.(exe|msi)$/i.test(a.name!))
      || undefined;
  }
  return items.find((a) => {
    const n = String(a.name || "").toLowerCase();
    return n.endsWith(".appimage") || n.endsWith(".deb");
  });
}

async function checkForUpdates(force = false): Promise<UpdateCheckResult> {
  if (!force && cachedUpdateStatus && Date.now() - cachedUpdateAt < UPDATE_CACHE_TTL_MS) {
    return cachedUpdateStatus;
  }
  const currentVersion = readCurrentVersion();
  const repo = process.env.STORYAI_UPDATE_REPO?.trim() || DEFAULT_REPO;

  // 1. Check GitHub Releases (for packaged .dmg / .exe desktop app)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "MaiVideoTool" },
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json() as {
        tag_name?: string;
        html_url?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };
      const tag = String(data.tag_name || "").replace(/^v/i, "");
      if (tag && compareSemver(tag, currentVersion) > 0) {
        const assets = Array.isArray(data.assets) ? data.assets : [];
        const match = selectReleaseAsset(assets);
        return {
          mode: "github_release",
          hasUpdate: true,
          canAutoApply: Boolean(match?.browser_download_url),
          currentVersion,
          latestVersion: tag,
          commitsBehind: 0,
          releaseUrl: data.html_url || `https://github.com/${repo}/releases/latest`,
          assetUrl: match?.browser_download_url || null,
          assetName: match?.name || null,
          note: `Phiên bản mới v${tag} đã sẵn sàng.`,
        };
      }
    }
  } catch {
    // Offline or no published release yet — fall through to git check
  }

  // 2. Fallback: non-blocking async git check for local developer checkouts
  const gitDir = path.join(process.cwd(), ".git");
  if (fs.existsSync(gitDir)) {
    try {
      await execFileAsync("git", ["fetch", "--quiet", "origin", "main"], {
        cwd: process.cwd(),
        timeout: 8000,
      });
      const { stdout } = await execFileAsync("git", ["rev-list", "--count", "HEAD..origin/main"], {
        cwd: process.cwd(),
        timeout: 5000,
      });
      const behind = Number.parseInt(stdout.trim(), 10) || 0;
      if (behind > 0) {
        const result: UpdateCheckResult = {
          mode: "git",
          hasUpdate: true,
          canAutoApply: true,
          currentVersion,
          latestVersion: null,
          commitsBehind: behind,
          releaseUrl: `https://github.com/${repo}`,
          assetUrl: null,
          assetName: null,
          note: `Có ${behind} bản cập nhật mới trên origin/main.`,
        };
        cachedUpdateStatus = result;
        cachedUpdateAt = Date.now();
        return result;
      }
    } catch {
      // Ignore git errors (offline / no remote)
    }
  }

  const upToDate: UpdateCheckResult = {
    mode: "up_to_date",
    hasUpdate: false,
    canAutoApply: false,
    currentVersion,
    latestVersion: currentVersion,
    commitsBehind: 0,
    releaseUrl: `https://github.com/${repo}/releases`,
    assetUrl: null,
    assetName: null,
    note: "Đang ở phiên bản mới nhất.",
  };
  cachedUpdateStatus = upToDate;
  cachedUpdateAt = Date.now();
  return upToDate;
}

export async function GET(request: Request) {
  const force = new URL(request.url).searchParams.get("force") === "1";
  const status = await checkForUpdates(force);
  return respond(status);
}

export async function POST() {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);

  const status = await checkForUpdates(true);
  if (!status.hasUpdate) {
    return respond({ ok: true, message: "Bạn đang dùng phiên bản mới nhất.", status });
  }

  if (status.mode === "github_release") {
    if (status.assetUrl && status.assetName) {
      try {
        const res = await fetch(status.assetUrl, { headers: { "User-Agent": "MaiVideoTool" } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        const target = path.join(os.tmpdir(), path.basename(status.assetName));
        fs.writeFileSync(target, buf);
        if (process.platform === "darwin") {
          spawn("open", [target], { detached: true, stdio: "ignore" }).unref();
        } else if (process.platform === "win32") {
          spawn("cmd", ["/c", "start", "", target], { detached: true, stdio: "ignore", windowsHide: true }).unref();
        }
        return respond({
          ok: true,
          message: `Đã tải ${status.assetName}. Hãy cài đè để cập nhật (không mất dữ liệu cũ).`,
          status,
        });
      } catch {
        return respond({ ok: true, openUrl: status.releaseUrl, message: "Mở trang tải bản mới trên GitHub.", status });
      }
    }
    return respond({ ok: true, openUrl: status.releaseUrl, message: "Mở trang tải bản mới trên GitHub.", status });
  }

  if (status.mode === "git") {
    try {
      await execFileAsync("git", ["pull", "--ff-only", "origin", "main"], {
        cwd: process.cwd(),
        timeout: 30_000,
      });
      cachedUpdateAt = 0;
      return respond({ ok: true, restartRequired: true, message: "Đã cập nhật code mới. Hãy khởi động lại app.", status });
    } catch (err) {
      return respond({
        ok: false,
        message: `Không thể cập nhật tự động (có thay đổi local chưa commit). ${err instanceof Error ? err.message : ""}`.trim(),
        status,
      }, 409);
    }
  }

  return respond({ ok: false, message: "Không tìm thấy gói cập nhật.", status }, 400);
}
