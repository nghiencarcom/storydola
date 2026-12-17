import { createHash } from "node:crypto";
import sharp from "sharp";

export const GATEWAY_REFERENCE_IMAGE_MAX_BYTES = 25 * 1024 * 1024;
export const GATEWAY_REFERENCE_IMAGES_TOTAL_MAX_BYTES = 100 * 1024 * 1024;
// No cap on the total size of all reference images in one request (the gateway limit was removed).
export const GATEWAY_INLINE_REQUEST_MAX_ENCODED_BYTES = Number.POSITIVE_INFINITY;
export const DEFAULT_PROVIDER_REQUEST_MAX_ENCODED_BYTES = GATEWAY_INLINE_REQUEST_MAX_ENCODED_BYTES;
// Every image/video model: reference images keep their ORIGINAL resolution and are only converted to JPEG
// quality 98. No per-image size cap and no extra compression, unless a caller passes an explicit hard limit
// (e.g. Seedvis 8 MiB) - then the quality/dimension tiers below shrink the image just enough to fit.
export const DEFAULT_PER_IMAGE_MAX_ENCODED_BYTES = Number.POSITIVE_INFINITY;
// Flow (seedance.maivideo.top) has no request or per-image cap: original resolution, JPEG quality 98 only.
export const FLOW_INLINE_REQUEST_MAX_ENCODED_BYTES = Number.POSITIVE_INFINITY;
export const FLOW_PER_IMAGE_MAX_ENCODED_BYTES = Number.POSITIVE_INFINITY;

// Never go below this quality: shrink the dimensions instead (faces on contact sheets stay readable).
export const MIN_REFERENCE_IMAGE_QUALITY = 82;
export const MIN_REFERENCE_IMAGE_SIDE_PX = 300;
export const MAX_REFERENCE_IMAGE_SIDE_PX = 6000;
export const MIN_REFERENCE_IMAGE_ASPECT_RATIO = 0.4;
export const MAX_REFERENCE_IMAGE_ASPECT_RATIO = 2.5;

const MAX_INPUT_PIXELS = 100_000_000;
// Full resolution at JPEG quality 98 first; later tiers are used only when an explicit hard byte limit is passed.
export const COMPRESSION_TIERS = [
  { maxDimension: MAX_REFERENCE_IMAGE_SIDE_PX, quality: 98 },
  { maxDimension: MAX_REFERENCE_IMAGE_SIDE_PX, quality: 95 },
  { maxDimension: MAX_REFERENCE_IMAGE_SIDE_PX, quality: 90 },
  { maxDimension: MAX_REFERENCE_IMAGE_SIDE_PX, quality: 86 },
  { maxDimension: MAX_REFERENCE_IMAGE_SIDE_PX, quality: 82 },
  { maxDimension: 2048, quality: 82 },
  { maxDimension: 1536, quality: 82 },
  { maxDimension: 1280, quality: 82 },
  { maxDimension: 1152, quality: 82 },
  { maxDimension: 1024, quality: 82 },
  { maxDimension: 896, quality: 82 },
] as const;

export type PrepareGatewayReferenceImageOptions = {
  outputFormat?: "webp" | "jpeg";
  validateDimensions?: boolean;
  /** Apply the compact Flow budgets (WebP, <=1280px, <=200 KB per image) to a provider that is not named "Flow". */
  profile?: "flow";
  /** Enforce only the per-image budget; use when every image is uploaded as its own request. */
  perImageBudgetOnly?: boolean;
};

type ParsedReferenceImage =
  | { kind: "url"; url: string }
  | { kind: "data"; originalDataUrl: string; mimeType: string; bytes: Buffer; sha256: string };

type InspectedDataImage = {
  kind: "data";
  originalDataUrl: string;
  mimeType: string;
  format?: string;
  bytes: Buffer;
  sha256: string;
  width?: number;
  height?: number;
  orientation?: number;
};

type InspectedReferenceImage = { kind: "url"; url: string } | InspectedDataImage;

type CachedImageMetadata = {
  format?: string;
  width?: number;
  height?: number;
  orientation?: number;
};

const METADATA_CACHE_MAX_ENTRIES = 256;
const COMPRESSED_CACHE_MAX_ENTRIES = 128;
const COMPRESSED_CACHE_MAX_CHARS = 48 * 1024 * 1024;
const metadataCache = new Map<string, CachedImageMetadata>();
const metadataInFlight = new Map<string, Promise<CachedImageMetadata>>();
const compressedCache = new Map<string, CompressedImageResult>();
const compressedInFlight = new Map<string, Promise<CompressedImageResult>>();
let compressedCacheChars = 0;

function setCachedMetadata(key: string, value: CachedImageMetadata) {
  if (metadataCache.has(key)) metadataCache.delete(key);
  metadataCache.set(key, value);
  while (metadataCache.size > METADATA_CACHE_MAX_ENTRIES) {
    const oldest = metadataCache.keys().next().value;
    if (oldest === undefined) break;
    metadataCache.delete(oldest);
  }
}

function getCachedCompressedImage(key: string): CompressedImageResult | undefined {
  const existing = compressedCache.get(key);
  if (!existing) return undefined;
  compressedCache.delete(key);
  compressedCache.set(key, existing);
  return existing;
}

function setCachedCompressedImage(key: string, value: CompressedImageResult) {
  if (value.dataUrl.length > COMPRESSED_CACHE_MAX_CHARS) return;
  const previous = compressedCache.get(key);
  if (previous) {
    compressedCacheChars -= previous.dataUrl.length;
    compressedCache.delete(key);
  }
  compressedCache.set(key, value);
  compressedCacheChars += value.dataUrl.length;
  while (compressedCache.size > COMPRESSED_CACHE_MAX_ENTRIES || compressedCacheChars > COMPRESSED_CACHE_MAX_CHARS) {
    const oldest = compressedCache.entries().next().value;
    if (!oldest) break;
    compressedCache.delete(oldest[0]);
    compressedCacheChars -= oldest[1].dataUrl.length;
  }
}

const BASE64_CHUNK_CHARS = 65_536;
const BASE64_CHUNK_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/** Parse `data:<mime>;base64,<payload>` in O(1) stack without full-string regex backtracking/stack limits. */
function parseBase64ImageDataUrl(trimmed: string): { mimeType: string; encoded: string } | null {
  if (!trimmed.toLowerCase().startsWith("data:")) return null;
  const markerIndex = trimmed.indexOf(";base64,");
  if (markerIndex < 5 || markerIndex > 64) return null;
  const mimeType = trimmed.slice(5, markerIndex).trim().toLowerCase();
  if (!/^image\/(?:png|jpeg|webp)$/.test(mimeType)) return null;
  const encoded = trimmed.slice(markerIndex + 8);
  if (!encoded || encoded.length % 4 !== 0) return null;
  for (let offset = 0; offset < encoded.length; offset += BASE64_CHUNK_CHARS) {
    const chunk = encoded.slice(offset, offset + BASE64_CHUNK_CHARS);
    const isLast = offset + BASE64_CHUNK_CHARS >= encoded.length;
    if (isLast ? !BASE64_CHUNK_PATTERN.test(chunk) : !/^[A-Za-z0-9+/]+$/.test(chunk)) {
      return null;
    }
  }
  return { mimeType, encoded };
}

function parseGatewayReferenceImages(images: string[], provider: string): ParsedReferenceImage[] {
  let totalDecodedBytes = 0;
  return images.map((image, index) => {
    const trimmed = image.trim();
    if (/^https?:\/\//i.test(trimmed)) {
      return { kind: "url", url: trimmed };
    }
    const parsedData = parseBase64ImageDataUrl(trimmed);
    const mimeType = parsedData?.mimeType;
    const encoded = parsedData?.encoded;
    if (!mimeType || !encoded) {
      throw new Error(`${provider}: ảnh tham chiếu ${index + 1} không phải Data URI PNG/JPEG/WebP hợp lệ.`);
    }
    const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
    const decodedBytes = Math.floor((encoded.length * 3) / 4) - padding;
    if (decodedBytes <= 0 || decodedBytes > GATEWAY_REFERENCE_IMAGE_MAX_BYTES) {
      throw new Error(`${provider}: mỗi ảnh tham chiếu không được vượt quá 25 MiB.`);
    }
    totalDecodedBytes += decodedBytes;
    if (totalDecodedBytes > GATEWAY_REFERENCE_IMAGES_TOTAL_MAX_BYTES) {
      throw new Error(`${provider}: tổng dung lượng ảnh tham chiếu không được vượt quá 100 MiB.`);
    }
    const bytes = Buffer.from(encoded, "base64");
    return {
      kind: "data",
      originalDataUrl: trimmed,
      mimeType,
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  });
}

export function validateGatewayReferenceImageDataUrls(images: string[], provider: string) {
  parseGatewayReferenceImages(images, provider);
}

async function inspectDataImageMetadata(item: Extract<ParsedReferenceImage, { kind: "data" }>, index: number, provider: string): Promise<CachedImageMetadata> {
  const cached = metadataCache.get(item.sha256);
  if (cached) {
    setCachedMetadata(item.sha256, cached);
    return cached;
  }
  let task = metadataInFlight.get(item.sha256);
  if (!task) {
    task = (async () => {
      const meta = await sharp(item.bytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
      const result: CachedImageMetadata = {
        format: meta.format,
        width: meta.width,
        height: meta.height,
        orientation: meta.orientation,
      };
      setCachedMetadata(item.sha256, result);
      return result;
    })().finally(() => {
      if (metadataInFlight.get(item.sha256) === task) metadataInFlight.delete(item.sha256);
    });
    metadataInFlight.set(item.sha256, task);
  }
  try {
    return await task;
  } catch {
    throw new Error(`${provider}: ảnh tham chiếu ${index + 1} không thể đọc hoặc giải mã.`);
  }
}

async function inspectReferenceImages(parsed: ParsedReferenceImage[], provider: string): Promise<InspectedReferenceImage[]> {
  return Promise.all(parsed.map(async (item, index) => {
    if (item.kind === "url") return item;
    const meta = await inspectDataImageMetadata(item, index, provider);
    return {
      ...item,
      ...meta,
    };
  }));
}

type CompressedImageResult = {
  dataUrl: string;
  width?: number;
  height?: number;
};

function orientedDimensions(item: InspectedDataImage): { width: number; height: number } | undefined {
  if (!item.width || !item.height) return undefined;
  if (item.orientation && item.orientation >= 5 && item.orientation <= 8) {
    return { width: item.height, height: item.width };
  }
  return { width: item.width, height: item.height };
}

function resolveEffectiveMaxDimension(item: InspectedDataImage, requestedMaxDimension: number): number {
  const dims = orientedDimensions(item);
  if (!dims) return Math.min(requestedMaxDimension, MAX_REFERENCE_IMAGE_SIDE_PX);
  const srcLong = Math.max(dims.width, dims.height);
  const srcShort = Math.min(dims.width, dims.height);
  if (dims.width >= MIN_REFERENCE_IMAGE_SIDE_PX && dims.height >= MIN_REFERENCE_IMAGE_SIDE_PX) {
    // Keep the short edge >= 300px whenever the source image meets the 300px floor.
    const minAllowedMaxDim = Math.ceil((srcLong / srcShort) * MIN_REFERENCE_IMAGE_SIDE_PX);
    return Math.min(srcLong, MAX_REFERENCE_IMAGE_SIDE_PX, Math.max(requestedMaxDimension, minAllowedMaxDim));
  }
  return Math.min(requestedMaxDimension, MAX_REFERENCE_IMAGE_SIDE_PX);
}

function validateOutputDimensions(
  results: Array<{ kind: "url"; dataUrl: string } | { kind: "data"; dataUrl: string; width?: number; height?: number }>,
  provider: string,
) {
  for (let index = 0; index < results.length; index += 1) {
    const item = results[index];
    if (item.kind !== "data") continue;
    if (!item.width || !item.height) {
      throw new Error(`${provider}: ảnh tham chiếu ${index + 1} không đọc được kích thước sau khi xử lý.`);
    }
    const { width, height } = item;
    const aspectRatio = width / height;
    const validSides = width >= MIN_REFERENCE_IMAGE_SIDE_PX
      && height >= MIN_REFERENCE_IMAGE_SIDE_PX
      && width <= MAX_REFERENCE_IMAGE_SIDE_PX
      && height <= MAX_REFERENCE_IMAGE_SIDE_PX;
    const validRatio = aspectRatio >= MIN_REFERENCE_IMAGE_ASPECT_RATIO
      && aspectRatio <= MAX_REFERENCE_IMAGE_ASPECT_RATIO;
    if (!validSides || !validRatio) {
      throw new Error(
        `${provider}: ảnh tham chiếu ${index + 1} (${width}×${height}, tỷ lệ ${aspectRatio.toFixed(2)}) không đạt yêu cầu kích thước (mỗi cạnh ${MIN_REFERENCE_IMAGE_SIDE_PX}–${MAX_REFERENCE_IMAGE_SIDE_PX} px, tỷ lệ ${MIN_REFERENCE_IMAGE_ASPECT_RATIO}–${MAX_REFERENCE_IMAGE_ASPECT_RATIO}).`,
      );
    }
  }
}

async function compressDataImageAtTier(
  item: InspectedDataImage,
  maxDimension: number,
  quality: number,
  outputFormat: "webp" | "jpeg",
  forceTargetFormat = false,
): Promise<CompressedImageResult> {
  const cacheKey = `${item.sha256}:${maxDimension}:${quality}:${outputFormat}:${forceTargetFormat ? 1 : 0}:${item.mimeType}`;
  const cached = getCachedCompressedImage(cacheKey);
  if (cached) return cached;
  const existingFlight = compressedInFlight.get(cacheKey);
  if (existingFlight) return existingFlight;

  const task = (async (): Promise<CompressedImageResult> => {
    const effectiveMaxDimension = resolveEffectiveMaxDimension(item, maxDimension);
    const pipeline = sharp(item.bytes, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate();
    const resized = outputFormat === "jpeg"
      ? pipeline.flatten({ background: "#ffffff" }).resize(effectiveMaxDimension, effectiveMaxDimension, { fit: "inside", withoutEnlargement: true }).jpeg({ quality, mozjpeg: true })
      : pipeline.resize(effectiveMaxDimension, effectiveMaxDimension, { fit: "inside", withoutEnlargement: true }).webp({ quality, effort: 4 });
    const { data: compressed, info } = await resized.toBuffer({ resolveWithObject: true });
    const candidate = `data:image/${outputFormat};base64,${compressed.toString("base64")}`;
    const dims = orientedDimensions(item);
    const actualMatchesDeclaredMime =
      (item.mimeType === "image/jpeg" && item.format === "jpeg")
      || (item.mimeType === "image/webp" && item.format === "webp");
    const formatMatches = actualMatchesDeclaredMime && (
      outputFormat === "jpeg"
        ? item.mimeType === "image/jpeg"
        : (forceTargetFormat ? item.mimeType === "image/webp" : item.mimeType !== "image/png")
    );
    const alreadyFitsDimension = Boolean(
      formatMatches
      && (!item.orientation || item.orientation === 1)
      && dims
      && dims.width <= effectiveMaxDimension
      && dims.height <= effectiveMaxDimension,
    );
    const result = alreadyFitsDimension && item.originalDataUrl.length < candidate.length
      ? { dataUrl: item.originalDataUrl, width: dims?.width, height: dims?.height }
      : { dataUrl: candidate, width: info.width, height: info.height };
    setCachedCompressedImage(cacheKey, result);
    return result;
  })().finally(() => {
    if (compressedInFlight.get(cacheKey) === task) compressedInFlight.delete(cacheKey);
  });
  compressedInFlight.set(cacheKey, task);
  return task;
}

export async function prepareGatewayReferenceImageDataUrls(
  images: string[],
  provider: string,
  maxEncodedBytes?: number,
  options?: PrepareGatewayReferenceImageOptions,
): Promise<string[]> {
  if (!images.length) return [];
  const parsed = parseGatewayReferenceImages(images, provider);
  if (parsed.every((item) => item.kind === "url")) {
    return parsed.map((item) => item.url);
  }

  const inspected = await inspectReferenceImages(parsed, provider);
  const isFlow = options?.profile === "flow" || /^flow\b/i.test(provider.trim());
  const isMaiVideoOrHiggsfield = /^(?:maivideo|higgsfield)\b/i.test(provider.trim());
  // Every model: PNG/WebP references become JPEG (quality 98 first); WebP only when a caller explicitly asks.
  void isMaiVideoOrHiggsfield;
  const outputFormat: "webp" | "jpeg" = options?.outputFormat ?? "jpeg";
  const forceTargetFormat = isFlow || outputFormat === "jpeg";
  const dataCount = inspected.filter((item) => item.kind === "data").length;
  const totalBudget = options?.perImageBudgetOnly
    ? Number.POSITIVE_INFINITY
    : maxEncodedBytes ?? (isFlow ? FLOW_INLINE_REQUEST_MAX_ENCODED_BYTES : DEFAULT_PROVIDER_REQUEST_MAX_ENCODED_BYTES);
  const perImageBudget = maxEncodedBytes !== undefined
    ? maxEncodedBytes
    : isFlow
      ? FLOW_PER_IMAGE_MAX_ENCODED_BYTES
      : DEFAULT_PER_IMAGE_MAX_ENCODED_BYTES;
  // Keep the original resolution (3-view character sheets need the width to keep faces sharp).
  void dataCount;
  const tiers = COMPRESSION_TIERS;

  const selectedTierIndex = new Array<number>(inspected.length).fill(0);
  const results: Array<{ kind: "url"; dataUrl: string } | { kind: "data"; dataUrl: string; width?: number; height?: number }> = await Promise.all(
    inspected.map(async (item, index) => {
      if (item.kind === "url") return { kind: "url", dataUrl: item.url };
      let current: CompressedImageResult = { dataUrl: "" };
      // A JPEG that already fits the per-image budget is passed through untouched (no extra generation loss).
      const originalDims = orientedDimensions(item);
      if (
        outputFormat === "jpeg"
        && item.mimeType === "image/jpeg"
        && item.format === "jpeg"
        && (!item.orientation || item.orientation === 1)
        && item.originalDataUrl.length <= perImageBudget
      ) {
        return { kind: "data", dataUrl: item.originalDataUrl, width: originalDims?.width, height: originalDims?.height };
      }
      for (let tierIdx = 0; tierIdx < tiers.length; tierIdx += 1) {
        const { maxDimension, quality } = tiers[tierIdx];
        current = await compressDataImageAtTier(item, maxDimension, quality, outputFormat, forceTargetFormat);
        selectedTierIndex[index] = tierIdx;
        if (current.dataUrl.length <= perImageBudget) break;
      }
      return { kind: "data", ...current };
    }),
  );

  let totalEncodedBytes = results.reduce((sum, value) => sum + value.dataUrl.length, 0);
  if (totalEncodedBytes <= totalBudget) {
    if (options?.validateDimensions) validateOutputDimensions(results, provider);
    return results.map((item) => item.dataUrl);
  }

  for (let minTierIdx = 1; minTierIdx < tiers.length; minTierIdx += 1) {
    const { maxDimension, quality } = tiers[minTierIdx];
    await Promise.all(inspected.map(async (item, index) => {
      if (item.kind === "url" || selectedTierIndex[index] >= minTierIdx) return;
      const compressed = await compressDataImageAtTier(item, maxDimension, quality, outputFormat, forceTargetFormat);
      results[index] = { kind: "data", ...compressed };
      selectedTierIndex[index] = minTierIdx;
    }));
    totalEncodedBytes = results.reduce((sum, value) => sum + value.dataUrl.length, 0);
    if (totalEncodedBytes <= totalBudget) {
      if (options?.validateDimensions) validateOutputDimensions(results, provider);
      return results.map((item) => item.dataUrl);
    }
  }

  const budgetMb = Number.isFinite(totalBudget) ? Math.max(0.1, totalBudget / (1024 * 1024)) : 10;
  throw new Error(`${provider}: tổng dung lượng ảnh tham chiếu sau khi nén (giữ chất lượng ≥ ${MIN_REFERENCE_IMAGE_QUALITY}) vẫn vượt giới hạn ${Number(budgetMb.toFixed(1))} MB của cổng gửi. Hãy giảm bớt số ảnh tham chiếu rồi thử lại.`);
}
