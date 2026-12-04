import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { dataPath } from "./data-directory";

export type AffiliatePresenterProfile = {
  id: string;
  name: string;
  isDefault: boolean;
  targetAudience: string;
  hookStyle: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type ProductResearchSource = "shopee_analytics" | "tiktok_shop" | "manual";

export type ProductResearchItem = {
  id: string;
  source: ProductResearchSource;
  name: string;
  productUrl: string;
  affiliateUrl: string;
  priceText: string;
  salesMetric: string;
  trendReason: string;
  templateId: string;
  targetAudience: string;
  hookStyle: string;
  facts: string;
  painPoint: string;
  heroBenefit: string;
  minorFlaw: string;
  imageCount: number;
  sourceImageUrls: string[];
  salesVideoProjectId?: string;
  approvalStatus: "pending" | "approved" | "rejected";
  approvalNote?: string;
  createdAt: string;
  updatedAt: string;
};

export type ProductResearchJobConfig = {
  sources: Array<"shopee_analytics" | "tiktok_shop">;
  shopeeUrl: string;
  tiktokUrl: string;
  categoryHint: string;
  maxProducts: number;
  criteria: string;
  presenterProfileId?: string;
  defaultVideoSettings: {
    ratio: "9:16" | "16:9";
    duration: number;
    language: string;
    model: string;
    postProcessTextOverlayEnabled: boolean;
  };
};

export type ProductResearchSourceReport = {
  source: "shopee_analytics" | "tiktok_shop";
  url: string;
  status: "ok" | "blocked" | "error";
  note: string;
  candidateCount: number;
};

export type ProductResearchJob = {
  id: string;
  title: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  phase?: "crawling" | "analyzing" | "downloading_images";
  codingAgent?: string;
  config: ProductResearchJobConfig;
  agentNote?: string;
  error?: string;
  sourceReports?: ProductResearchSourceReport[];
  products: ProductResearchItem[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
};

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const serializedWrites = new Map<string, Promise<unknown>>();

function serializeWrite<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = serializedWrites.get(key) || Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  serializedWrites.set(key, next);
  return next.finally(() => {
    if (serializedWrites.get(key) === next) serializedWrites.delete(key);
  });
}

function assertUuid(value: string, label = "ID") {
  if (!uuidPattern.test(String(value || "").trim())) {
    throw new Error(`${label} không hợp lệ.`);
  }
  return value.trim();
}

export function productResearchOwnerDirectory(userId: string) {
  return dataPath("product-research", createHash("sha256").update(userId).digest("hex"));
}

function profilesDirectory(userId: string) {
  return path.join(productResearchOwnerDirectory(userId), "profiles");
}

function jobsDirectory(userId: string) {
  return path.join(productResearchOwnerDirectory(userId), "jobs");
}

export function presenterProfileJsonPath(userId: string, profileId: string) {
  return path.join(profilesDirectory(userId), `${assertUuid(profileId, "profileId")}.json`);
}

export function presenterImagePath(userId: string, profileId: string) {
  return path.join(profilesDirectory(userId), `${assertUuid(profileId, "profileId")}.webp`);
}

export function researchJobPath(userId: string, jobId: string) {
  return path.join(jobsDirectory(userId), `${assertUuid(jobId, "jobId")}.json`);
}

export function researchJobImagesDirectory(userId: string, jobId: string) {
  return path.join(jobsDirectory(userId), assertUuid(jobId, "jobId"), "images");
}

export function researchProductImagePath(userId: string, jobId: string, productId: string, index: number) {
  const safeJobId = assertUuid(jobId, "jobId");
  const safeProductId = assertUuid(productId, "productId");
  if (!Number.isInteger(index) || index < 0 || index >= 10) {
    throw new Error("Chỉ số ảnh sản phẩm không hợp lệ.");
  }
  return path.join(researchJobImagesDirectory(userId, safeJobId), `${safeProductId}-${index}.webp`);
}

async function writeJsonAtomic(filePath: string, payload: unknown) {
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temp = `${filePath}.${process.pid}-${Math.random().toString(16).slice(2)}.tmp`;
  await writeFile(temp, JSON.stringify(payload), { mode: 0o600 });
  await rename(temp, filePath);
}

export async function normalizeBufferToWebp(rawBytes: Buffer): Promise<Buffer> {
  if (!rawBytes.length || rawBytes.length > 50 * 1024 * 1024) {
    throw new Error("Ảnh phải có kích thước hợp lệ và tối đa 50 MB.");
  }
  const image = sharp(rawBytes, { limitInputPixels: 40_000_000 });
  const meta = await image.metadata();
  if (!meta.format || !["jpeg", "png", "webp", "avif", "heif", "gif"].includes(meta.format)) {
    throw new Error("Định dạng ảnh phải là JPG, PNG, WebP hoặc AVIF.");
  }
  return image.rotate().resize(1920, 1920, { fit: "inside", withoutEnlargement: true }).webp({ quality: 92 }).toBuffer();
}

export async function listPresenterProfiles(userId: string): Promise<AffiliatePresenterProfile[]> {
  const dir = profilesDirectory(userId);
  const entries = await readdir(dir).catch((error) => {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
    throw error;
  });
  const profiles: AffiliatePresenterProfile[] = [];
  for (const name of entries) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -5);
    if (!uuidPattern.test(id)) continue;
    try {
      const parsed = JSON.parse(await readFile(path.join(dir, name), "utf8")) as AffiliatePresenterProfile;
      if (parsed?.id === id) profiles.push(parsed);
    } catch {
      // Skip malformed profile entry.
    }
  }
  return profiles.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.createdAt.localeCompare(a.createdAt));
}

export async function getPresenterProfile(userId: string, profileId: string): Promise<AffiliatePresenterProfile | undefined> {
  if (!uuidPattern.test(String(profileId || "").trim())) return undefined;
  try {
    return JSON.parse(await readFile(presenterProfileJsonPath(userId, profileId), "utf8")) as AffiliatePresenterProfile;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function savePresenterProfile(
  userId: string,
  profile: AffiliatePresenterProfile,
  rawImageBytes?: Buffer,
): Promise<AffiliatePresenterProfile> {
  assertUuid(profile.id, "profileId");
  const key = `profiles:${userId}`;
  return serializeWrite(key, async () => {
    const dir = profilesDirectory(userId);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if (rawImageBytes) {
      const webp = await normalizeBufferToWebp(rawImageBytes);
      const imgPath = presenterImagePath(userId, profile.id);
      const tmpImg = `${imgPath}.${process.pid}-${Math.random().toString(16).slice(2)}.tmp`;
      await writeFile(tmpImg, webp, { mode: 0o600 });
      await rename(tmpImg, imgPath);
    }
    const existing = await listPresenterProfiles(userId);
    if (profile.isDefault || existing.length === 0) {
      profile = { ...profile, isDefault: true };
      for (const item of existing) {
        if (item.id !== profile.id && item.isDefault) {
          await writeJsonAtomic(presenterProfileJsonPath(userId, item.id), { ...item, isDefault: false, updatedAt: new Date().toISOString() });
        }
      }
    }
    await writeJsonAtomic(presenterProfileJsonPath(userId, profile.id), profile);
    return profile;
  });
}

export async function deletePresenterProfile(userId: string, profileId: string): Promise<boolean> {
  assertUuid(profileId, "profileId");
  const key = `profiles:${userId}`;
  return serializeWrite(key, async () => {
    const existing = await getPresenterProfile(userId, profileId);
    if (!existing) return false;
    await rm(presenterProfileJsonPath(userId, profileId), { force: true });
    await rm(presenterImagePath(userId, profileId), { force: true });
    if (existing.isDefault) {
      const remaining = await listPresenterProfiles(userId);
      if (remaining[0]) {
        await writeJsonAtomic(presenterProfileJsonPath(userId, remaining[0].id), {
          ...remaining[0],
          isDefault: true,
          updatedAt: new Date().toISOString(),
        });
      }
    }
    return true;
  });
}

export async function listProductResearchJobs(userId: string): Promise<ProductResearchJob[]> {
  const dir = jobsDirectory(userId);
  const entries = await readdir(dir).catch((error) => {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
    throw error;
  });
  const jobs: ProductResearchJob[] = [];
  for (const name of entries) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -5);
    if (!uuidPattern.test(id)) continue;
    try {
      const parsed = JSON.parse(await readFile(path.join(dir, name), "utf8")) as ProductResearchJob;
      if (parsed?.id === id) jobs.push(parsed);
    } catch {
      // Skip malformed job entry.
    }
  }
  return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getProductResearchJob(userId: string, jobId: string): Promise<ProductResearchJob | undefined> {
  if (!uuidPattern.test(String(jobId || "").trim())) return undefined;
  try {
    return JSON.parse(await readFile(researchJobPath(userId, jobId), "utf8")) as ProductResearchJob;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function saveProductResearchJob(userId: string, job: ProductResearchJob): Promise<ProductResearchJob> {
  assertUuid(job.id, "jobId");
  const filePath = researchJobPath(userId, job.id);
  return serializeWrite(`job:${filePath}`, async () => {
    await writeJsonAtomic(filePath, job);
    return job;
  });
}

export async function deleteProductResearchJob(userId: string, jobId: string): Promise<boolean> {
  assertUuid(jobId, "jobId");
  const filePath = researchJobPath(userId, jobId);
  return serializeWrite(`job:${filePath}`, async () => {
    const existing = await getProductResearchJob(userId, jobId);
    if (!existing) return false;
    await rm(filePath, { force: true });
    await rm(path.join(jobsDirectory(userId), jobId), { recursive: true, force: true });
    return true;
  });
}

export async function getLatestPendingResearchJob(userId: string): Promise<ProductResearchJob | undefined> {
  const jobs = await listProductResearchJobs(userId);
  return jobs.find((job) => job.status === "pending") || jobs.find((job) => job.status === "in_progress");
}

export async function saveResearchProductImage(
  userId: string,
  jobId: string,
  productId: string,
  index: number,
  rawBytes: Buffer,
): Promise<string> {
  const target = researchProductImagePath(userId, jobId, productId, index);
  const webp = await normalizeBufferToWebp(rawBytes);
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const temp = `${target}.${process.pid}-${Math.random().toString(16).slice(2)}.tmp`;
  await writeFile(temp, webp, { mode: 0o600 });
  await rename(temp, target);
  return target;
}

export async function swapResearchProductPrimaryImage(
  userId: string,
  jobId: string,
  productId: string,
  newPrimaryIndex: number,
): Promise<void> {
  if (!Number.isInteger(newPrimaryIndex) || newPrimaryIndex < 1 || newPrimaryIndex >= 5) {
    throw new Error("Invalid primary image index");
  }
  const primaryPath = researchProductImagePath(userId, jobId, productId, 0);
  const candidatePath = researchProductImagePath(userId, jobId, productId, newPrimaryIndex);
  const lockKey = `${userId}:${jobId}:${productId}:swap`;

  await serializeWrite(lockKey, async () => {
    const [primaryBytes, candidateBytes] = await Promise.all([
      readFile(primaryPath),
      readFile(candidatePath),
    ]);
    const token = `${process.pid}-${Math.random().toString(16).slice(2)}`;
    const tmpPrimary = `${primaryPath}.${token}.tmp`;
    const tmpCandidate = `${candidatePath}.${token}.tmp`;
    await writeFile(tmpPrimary, candidateBytes, { mode: 0o600 });
    await writeFile(tmpCandidate, primaryBytes, { mode: 0o600 });
    await rename(tmpPrimary, primaryPath);
    await rename(tmpCandidate, candidatePath);
  });
}
