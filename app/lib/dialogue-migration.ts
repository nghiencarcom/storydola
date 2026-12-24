import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "./data-directory";
import { isTemplateDialogueText, normalizeDialogueText } from "./dialogue-segments";
import type { StoryAIData } from "./project-types";

type Fields = Record<string, unknown>;

function cleanFields(record: Fields, keys: string[]) {
  let changed = false;
  for (const key of keys) {
    const value = record[key];
    if (typeof value !== "string" || isTemplateDialogueText(value)) continue;
    const normalized = normalizeDialogueText(value);
    if (value !== normalized) {
      record[key] = normalized;
      changed = true;
    }
  }
  return changed;
}

function cleanScenes(payload: Fields) {
  if (!Array.isArray(payload.scenes)) throw new Error("Missing scene list");
  let changed = false;
  for (const scene of payload.scenes) {
    if (cleanFields(scene, ["dialogue_or_voiceover", "dialogueOrVoiceover", "voiceText", "voiceover", "ttsVoice", "tts_voice"])) changed = true;
    // Old and edited cues can coexist. Preserve each version's wording and timing.
    for (const cues of [scene.dialogue_segments, scene.dialogueSegments]) {
      if (!Array.isArray(cues)) continue;
      for (const cue of cues) {
        if (cleanFields(cue, ["text", "dialogue", "line", "dialogue_or_voiceover", "voiceover"])) changed = true;
        if (cue.translations && cleanFields(cue.translations, Object.keys(cue.translations))) changed = true;
      }
    }
  }
  return changed;
}

async function readOptional(file: string) {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function atomicWrite(file: string, content: string, original?: string) {
  const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, content, { mode: 0o600, flag: "wx" });
    if (original !== undefined && await readFile(file, "utf8") !== original) {
      throw new Error("Script changed during migration");
    }
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

function scriptPaths(raw: string) {
  const workspace = JSON.parse(raw) as StoryAIData & { userData?: Record<string, StoryAIData> };
  const users = workspace.userData ? Object.values(workspace.userData) : [workspace];
  const files = new Set<string>();
  for (const user of users) {
    for (const project of user.projects) {
      if (project.presetId !== "ai-drama") continue;
      for (const chunk of project.chunks) {
        if (!chunk.outputPath) continue;
        const relative = `${project.slug}/${chunk.id}.json`;
        const stored = chunk.outputPath.replaceAll("\\", "/");
        if (stored !== relative && !stored.endsWith(`/${relative}`)) {
          console.warn("[dialogue-migration] Skipping unexpected script path", relative);
          continue;
        }
        files.add(relative);
      }
    }
  }
  return [...files];
}

// Snapshot the pre-update scripts once. Retry missing or unreadable files on later starts.
export async function migrateDialoguePunctuation(root = DATA_DIR) {
  const backup = path.join(root, "backups", "dialogue-punctuation-v1");
  const state = path.join(backup, "pending.json");
  const saved = await readOptional(state);
  let files: string[];
  if (saved === undefined) {
    const workspace = await readOptional(path.join(root, "storyai.json"));
    if (workspace === undefined) return;
    files = scriptPaths(workspace);
  } else {
    files = JSON.parse(saved);
  }
  const pending: string[] = [];
  let updated = 0;
  for (const relative of files) {
    try {
      if (!/^[^/\\:]+\/[^/\\:]+\.json$/u.test(relative) || /^\.{1,2}\//u.test(relative)) throw new Error("Unsafe script path");
      const file = path.join(root, "outputs", relative);
      const original = await readOptional(file);
      if (original === undefined) {
        pending.push(relative);
        continue;
      }
      if (await realpath(file) !== path.join(await realpath(root), "outputs", relative)) throw new Error("Unexpected script link");
      const payload = JSON.parse(original);
      if (!cleanScenes(payload)) continue;
      const copy = path.join(backup, relative);
      await mkdir(path.dirname(copy), { recursive: true });
      // Never replace a backup from a previous interrupted run.
      const existing = await readOptional(copy);
      if (existing === undefined) await writeFile(copy, original, { flag: "wx", mode: 0o600 });
      else if (existing !== original) throw new Error("Backup differs from current script");
      await atomicWrite(file, JSON.stringify(payload, null, 2), original);
      updated++;
    } catch (error) {
      pending.push(relative);
      console.error("[dialogue-migration] Will retry", relative, error);
    }
  }
  if (saved === undefined || pending.length !== files.length) {
    await mkdir(backup, { recursive: true });
    await atomicWrite(state, JSON.stringify(pending));
  }
  return { updated, pending: pending.length };
}
