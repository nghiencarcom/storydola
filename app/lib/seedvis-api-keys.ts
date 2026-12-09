import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { getCurrentUserId } from "./auth-server";
import { dataPath } from "./data-directory";

export function getSeedvisApiBaseUrl() {
  return (process.env.SEEDVIS_BASE_URL || "https://seedvis.com/api/v1").trim().replace(/\/+$/, "");
}

function keysFilePath() {
  return dataPath("seedvis-api-keys.json");
}

type EncryptedSecret = { iv: string; tag: string; ciphertext: string };
type StoredKey = { secret: EncryptedSecret; lastFour: string; updatedAt: string };
type KeysFile = { users: Record<string, StoredKey> };
export type SeedvisApiKeyStatus = {
  configured: boolean;
  source: "settings" | "server" | "none";
  lastFour?: string;
  updatedAt?: string;
  encryptionReady: boolean;
};

const EMPTY_FILE: KeysFile = { users: {} };
let writeQueue: Promise<unknown> = Promise.resolve();

function encryptionSecret() {
  const secret = process.env.STORYAI_CREDENTIALS_ENCRYPTION_KEY?.trim()
    || process.env.SEEDANCE_CREDENTIALS_ENCRYPTION_KEY?.trim();
  if (!secret || secret.length < 32) throw new Error("SEEDVIS_CREDENTIALS_ENCRYPTION_KEY_REQUIRED");
  return createHash("sha256").update(secret).digest();
}

export function seedvisApiKeyEncryptionReady() {
  const secret = process.env.STORYAI_CREDENTIALS_ENCRYPTION_KEY?.trim()
    || process.env.SEEDANCE_CREDENTIALS_ENCRYPTION_KEY?.trim();
  return Boolean(secret && secret.length >= 32);
}

function encryptSecret(value: string): EncryptedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionSecret(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { iv: iv.toString("hex"), tag: cipher.getAuthTag().toString("hex"), ciphertext: ciphertext.toString("hex") };
}

function decryptSecret(value: EncryptedSecret) {
  const decipher = createDecipheriv("aes-256-gcm", encryptionSecret(), Buffer.from(value.iv, "hex"));
  decipher.setAuthTag(Buffer.from(value.tag, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(value.ciphertext, "hex")), decipher.final()]).toString("utf8");
}

function isStoredKey(value: unknown): value is StoredKey {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<StoredKey>;
  const secret = record.secret;
  return Boolean(
    secret && typeof secret.iv === "string" && typeof secret.tag === "string" && typeof secret.ciphertext === "string"
    && typeof record.lastFour === "string" && typeof record.updatedAt === "string",
  );
}

async function readKeysFile(): Promise<KeysFile> {
  try {
    const parsed = JSON.parse(await readFile(keysFilePath(), "utf8")) as { users?: unknown };
    if (!parsed.users || typeof parsed.users !== "object" || Array.isArray(parsed.users)) return structuredClone(EMPTY_FILE);
    const users: Record<string, StoredKey> = {};
    for (const [userId, value] of Object.entries(parsed.users)) {
      if (isStoredKey(value)) users[userId] = value;
    }
    return { users };
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code === "ENOENT") return structuredClone(EMPTY_FILE);
    throw new Error("SEEDVIS_API_KEY_STORE_UNAVAILABLE");
  }
}

async function writeKeysFile(data: KeysFile) {
  const file = keysFilePath();
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, JSON.stringify(data, null, 2), { mode: 0o600 });
  await chmod(file, 0o600);
}

async function updateKeysFile<T>(mutator: (data: KeysFile) => T | Promise<T>) {
  let result!: T;
  writeQueue = writeQueue.catch(() => undefined).then(async () => {
    const data = await readKeysFile();
    result = await mutator(data);
    await writeKeysFile(data);
  });
  await writeQueue;
  return result;
}

function serverConfiguredKey(): string {
  return process.env.SEEDVIS_API_KEY?.trim() || "";
}

/** Return the user's saved Seedvis API key, falling back to the server environment variable. */
export async function getSeedvisApiKey(userIdOverride?: string): Promise<string> {
  const userId = userIdOverride?.trim() || await getCurrentUserId();
  const data = await readKeysFile();
  const stored = data.users[userId];
  if (stored) return decryptSecret(stored.secret);
  return serverConfiguredKey();
}

/** Return masked Seedvis API key status for the current user. */
export async function listSeedvisApiKeyStatus(): Promise<SeedvisApiKeyStatus> {
  const userId = await getCurrentUserId();
  const data = await readKeysFile();
  const stored = data.users[userId];
  const serverKey = serverConfiguredKey();
  return {
    configured: Boolean(stored || serverKey),
    source: stored ? "settings" : serverKey ? "server" : "none",
    lastFour: stored?.lastFour || (serverKey ? serverKey.slice(-4) : undefined),
    updatedAt: stored?.updatedAt,
    encryptionReady: seedvisApiKeyEncryptionReady(),
  };
}

/** Verify a Seedvis API key via the read-only account info endpoint. */
export async function verifySeedvisApiKey(apiKey: string) {
  const response = await fetch(`${getSeedvisApiBaseUrl()}/account/info`, {
    headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!response) throw new Error("SEEDVIS_CONNECTION_FAILED");
  if (response.ok) return;
  if (response.status === 401) throw new Error("SEEDVIS_API_KEY_INVALID");
  if (response.status === 403) throw new Error("SEEDVIS_API_ACCESS_FORBIDDEN");
  if (response.status === 429) throw new Error("SEEDVIS_RATE_LIMITED");
  if (response.status >= 500) throw new Error(`SEEDVIS_SERVICE_UNAVAILABLE_${response.status}`);
  throw new Error(`SEEDVIS_API_KEY_REJECTED_${response.status}`);
}

/** Encrypt and persist the current user's Seedvis API key. */
export async function saveSeedvisApiKey(apiKey: string) {
  const userId = await getCurrentUserId();
  const normalizedKey = apiKey.trim();
  if (!normalizedKey) throw new Error("SEEDVIS_API_KEY_INPUT_REQUIRED");
  const secret = encryptSecret(normalizedKey);
  const updatedAt = new Date().toISOString();
  return updateKeysFile((data) => {
    data.users[userId] = { secret, lastFour: normalizedKey.slice(-4), updatedAt };
    return { configured: true, source: "settings" as const, lastFour: normalizedKey.slice(-4), updatedAt };
  });
}
