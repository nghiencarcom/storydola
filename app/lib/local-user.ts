import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./data-directory";

export type LocalDefaultUser = {
  id: string;
  email: string;
  name: string;
  role: string;
};

let cachedUser: LocalDefaultUser | undefined;

/**
 * Resolves the single local workspace owner when running without login.
 * Automatically picks the existing user partition with the most projects
 * (or the legacy owner / first doc-studio folder) so existing data is preserved.
 */
export function resolveLocalDefaultUser(): LocalDefaultUser {
  if (cachedUser) return cachedUser;

  const envId = process.env.STORYAI_LOCAL_USER_ID?.trim();
  if (envId) {
    cachedUser = {
      id: envId,
      email: process.env.STORYAI_LOCAL_USER_EMAIL?.trim() || "local@maivideo.tool",
      name: process.env.STORYAI_LOCAL_USER_NAME?.trim() || "Mai Video Tool",
      role: "local",
    };
    return cachedUser;
  }

  let detectedId = "";
  try {
    const storePath = path.join(DATA_DIR, "storyai.json");
    if (fs.existsSync(storePath)) {
      const raw = JSON.parse(fs.readFileSync(storePath, "utf8")) as {
        legacyDataOwnerId?: string;
        userData?: Record<string, { projects?: unknown[] }>;
      };
      if (raw?.userData && typeof raw.userData === "object") {
        let bestCount = -1;
        for (const [uid, partition] of Object.entries(raw.userData)) {
          const count = Array.isArray(partition?.projects) ? partition.projects.length : 0;
          if (uid.trim() && count > bestCount) {
            bestCount = count;
            detectedId = uid.trim();
          }
        }
      }
      if (!detectedId && typeof raw?.legacyDataOwnerId === "string" && raw.legacyDataOwnerId.trim()) {
        detectedId = raw.legacyDataOwnerId.trim();
      }
    }
  } catch {
    // Fall through to doc-studio directory scan.
  }

  if (!detectedId) {
    try {
      const docDir = path.join(DATA_DIR, "doc-studio");
      if (fs.existsSync(docDir)) {
        const entries = fs.readdirSync(docDir, { withFileTypes: true });
        const first = entries.find((e) => e.isDirectory() && !e.name.startsWith("."));
        if (first) detectedId = first.name;
      }
    } catch {
      // Fall through to default local-user id.
    }
  }

  cachedUser = {
    id: detectedId || "local-user",
    email: "local@maivideo.tool",
    name: "Mai Video Tool",
    role: "local",
  };
  return cachedUser;
}
