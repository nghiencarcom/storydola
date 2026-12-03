import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { DATA_DIR } from "./data-directory";

const exec = promisify(execFile);

let cachedPythonPath: string | undefined;

export function fasterWhisperVenvPythonPath(dataDir = DATA_DIR): string {
  const venvRoot = path.join(dataDir, "tools", "faster-whisper");
  if (process.platform === "win32") {
    return path.join(venvRoot, "Scripts", "python.exe");
  }
  const py3 = path.join(venvRoot, "bin", "python3");
  if (existsSync(py3)) return py3;
  return path.join(venvRoot, "bin", "python");
}

function collectPythonCandidates(dataDir = DATA_DIR): string[] {
  const candidates: string[] = [];
  const configured = process.env.STORYAI_FASTER_WHISPER_PYTHON?.trim();
  if (configured) candidates.push(configured);

  const venvRoot = path.join(dataDir, "tools", "faster-whisper");
  if (process.platform === "win32") {
    candidates.push(path.join(venvRoot, "Scripts", "python.exe"));
  } else {
    candidates.push(path.join(venvRoot, "bin", "python3"), path.join(venvRoot, "bin", "python"));
  }

  const home = homedir();
  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(home, "AppData", "Local");
    for (const ver of ["Python313", "Python312", "Python311", "Python310"]) {
      candidates.push(path.join(localAppData, "Programs", "Python", ver, "python.exe"));
    }
    candidates.push("python.exe", "python3.exe");
    for (const dir of pathDirs) {
      candidates.push(path.join(dir, "python.exe"), path.join(dir, "python3.exe"));
    }
  } else {
    candidates.push(
      path.join(home, ".local", "bin", "python3"),
      "/opt/homebrew/bin/python3",
      "/usr/local/bin/python3",
      "python3",
      "python",
    );
    for (const dir of pathDirs) {
      candidates.push(path.join(dir, "python3"), path.join(dir, "python"));
    }
  }

  return [...new Set(candidates.filter(Boolean))];
}

async function pythonHasFasterWhisper(pythonBin: string): Promise<boolean> {
  if (path.isAbsolute(pythonBin) && !existsSync(pythonBin)) return false;
  try {
    await exec(pythonBin, ["-c", "import faster_whisper"], { timeout: 10_000, maxBuffer: 256_000 });
    return true;
  } catch {
    return false;
  }
}

export async function resolveFasterWhisperPython(dataDir = DATA_DIR): Promise<string | undefined> {
  if (cachedPythonPath && await pythonHasFasterWhisper(cachedPythonPath)) {
    return cachedPythonPath;
  }
  cachedPythonPath = undefined;

  for (const candidate of collectPythonCandidates(dataDir)) {
    if (await pythonHasFasterWhisper(candidate)) {
      cachedPythonPath = candidate;
      return candidate;
    }
  }
  return undefined;
}

export function fasterWhisperScriptPath(): string {
  const candidates = [
    path.resolve(process.cwd(), "scripts", "faster_whisper_transcribe.py"),
    path.resolve(process.cwd(), "..", "..", "scripts", "faster_whisper_transcribe.py"),
    path.resolve(DATA_DIR, "..", "scripts", "faster_whisper_transcribe.py"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) || candidates[0];
}

function resolveModelDirArg(): string | undefined {
  const explicit = process.env.STORYAI_FASTER_WHISPER_MODEL_DIR?.trim();
  if (explicit) return explicit;
  const sharedDir = process.env.STORYAI_WHISPER_MODEL_DIR?.trim();
  if (sharedDir && existsSync(path.join(sharedDir, "model.bin"))) {
    return sharedDir;
  }
  return undefined;
}

export async function runFasterWhisperTranscription(input: {
  wavPath: string;
  language?: string;
  workDir: string;
  clipId: string;
  durationMs?: number;
  signal?: AbortSignal;
}): Promise<{ jsonPayload?: unknown; srtText: string } | undefined> {
  const pythonBin = await resolveFasterWhisperPython();
  const scriptPath = fasterWhisperScriptPath();
  if (!pythonBin || !existsSync(scriptPath)) return undefined;

  const safeId = input.clipId.replace(/[^a-zA-Z0-9_-]/g, "_") || "clip";
  const outJson = path.join(input.workDir, `${safeId}.faster_whisper.json`);
  const outSrt = path.join(input.workDir, `${safeId}.faster_whisper.srt`);
  const timeoutMs = Math.max(180_000, Math.round((input.durationMs || 60_000) * 2));
  const modelDir = resolveModelDirArg();
  const normalizedLanguage = (input.language || "").trim().replace(/_/g, "-").split("-")[0]?.toLowerCase() || "auto";

  const args = [
    scriptPath,
    input.wavPath,
    "--output-json",
    outJson,
    "--output-srt",
    outSrt,
    "--language",
    normalizedLanguage,
    "--word-timestamps",
    ...(modelDir ? ["--model-dir", modelDir] : []),
  ];

  await exec(pythonBin, args, {
    cwd: input.workDir,
    timeout: timeoutMs,
    maxBuffer: 8_000_000,
    signal: input.signal,
  });

  const [jsonRaw, srtRaw] = await Promise.all([
    readFile(outJson, "utf8").catch(() => ""),
    readFile(outSrt, "utf8").catch(() => ""),
  ]);
  let jsonPayload: unknown;
  if (jsonRaw) {
    try {
      jsonPayload = JSON.parse(jsonRaw);
    } catch {
      jsonPayload = undefined;
    }
  }
  return {
    jsonPayload,
    srtText: srtRaw,
  };
}
