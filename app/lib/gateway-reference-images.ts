import sharp from "sharp";

export const GATEWAY_REFERENCE_IMAGE_MAX_BYTES = 25 * 1024 * 1024;
export const GATEWAY_REFERENCE_IMAGES_TOTAL_MAX_BYTES = 100 * 1024 * 1024;
// seedance.maivideo.top sits behind a Next.js proxy with a 10 MiB request body limit.
// Keep inline base64 reference payloads safely below that cap to leave room for prompt & JSON overhead.
export const GATEWAY_INLINE_REQUEST_MAX_ENCODED_BYTES = 8 * 1024 * 1024;
export const DEFAULT_PROVIDER_REQUEST_MAX_ENCODED_BYTES = 6 * 1024 * 1024;
export const DEFAULT_PER_IMAGE_MAX_ENCODED_BYTES = 640 * 1024;
// Google Flow uploads each reference image into a live browser project via Playwright;
// keeping both per-image bytes/dimensions and total batch payload compact prevents upload/attach timeouts.
export const FLOW_INLINE_REQUEST_MAX_ENCODED_BYTES = 1_536 * 1024;
export const FLOW_PER_IMAGE_MAX_ENCODED_BYTES = 200 * 1024;

export const MIN_REFERENCE_IMAGE_QUALITY = 68;
export const MIN_REFERENCE_IMAGE_SIDE_PX = 300;
export const MAX_REFERENCE_IMAGE_SIDE_PX = 6000;
export const MIN_REFERENCE_IMAGE_ASPECT_RATIO = 0.4;
export const MAX_REFERENCE_IMAGE_ASPECT_RATIO = 2.5;

const MAX_INPUT_PIXELS = 100_000_000;
export const COMPRESSION_TIERS = [
  { maxDimension: 1536, quality: 82 },
  { maxDimension: 1280, quality: 78 },
  { maxDimension: 1024, quality: 75 },
  { maxDimension: 896, quality: 68 },
] as const;

export type PrepareGatewayReferenceImageOptions = {
  outputFormat?: "webp" | "jpeg";
  validateDimensions?: boolean;
};

type ParsedReferenceImage =
  | { kind: "url"; url: string }
  | { kind: "data"; originalDataUrl: string; mimeType: string; bytes: Buffer };

type InspectedDataImage = {
  kind: "data";
  originalDataUrl: string;
  mimeType: string;
  format?: string;
  bytes: Buffer;
  width?: number;
  height?: number;
  orientation?: number;
};

type InspectedReferenceImage = { kind: "url"; url: string } | InspectedDataImage;

function parseGatewayReferenceImages(images: string[], provider: string): ParsedReferenceImage[] {
  let totalDecodedBytes = 0;
  return images.map((image, index) => {
    const trimmed = image.trim();
    if (/^https?:\/\//i.test(trimmed)) {
      return { kind: "url", url: trimmed };
    }
    const match = trimmed.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/i);
    const mimeType = match?.[1]?.toLowerCase();
    const encoded = match?.[2];
    if (!mimeType || !encoded || encoded.length % 4 !== 0) {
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
    return {
      kind: "data",
      originalDataUrl: trimmed,
      mimeType,
      bytes: Buffer.from(encoded, "base64"),
    };
  });
}

export function validateGatewayReferenceImageDataUrls(images: string[], provider: string) {
  parseGatewayReferenceImages(images, provider);
}

async function inspectReferenceImages(parsed: ParsedReferenceImage[], provider: string): Promise<InspectedReferenceImage[]> {
  return Promise.all(parsed.map(async (item, index) => {
    if (item.kind === "url") return item;
    try {
      const meta = await sharp(item.bytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
      return {
        ...item,
        format: meta.format,
        width: meta.width,
        height: meta.height,
        orientation: meta.orientation,
      };
    } catch {
      throw new Error(`${provider}: ảnh tham chiếu ${index + 1} không thể đọc hoặc giải mã.`);
    }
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
  if (alreadyFitsDimension && item.originalDataUrl.length < candidate.length) {
    return { dataUrl: item.originalDataUrl, width: dims?.width, height: dims?.height };
  }
  return { dataUrl: candidate, width: info.width, height: info.height };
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
  const isFlow = /^flow\b/i.test(provider.trim());
  const isMaiVideoOrHiggsfield = /^(?:maivideo|higgsfield)\b/i.test(provider.trim());
  const outputFormat: "webp" | "jpeg" = options?.outputFormat ?? (isMaiVideoOrHiggsfield ? "jpeg" : "webp");
  const forceTargetFormat = isFlow || outputFormat === "jpeg";
  const dataCount = inspected.filter((item) => item.kind === "data").length;
  const totalBudget = maxEncodedBytes ?? (isFlow ? FLOW_INLINE_REQUEST_MAX_ENCODED_BYTES : DEFAULT_PROVIDER_REQUEST_MAX_ENCODED_BYTES);
  const perImageBudget = maxEncodedBytes !== undefined
    ? maxEncodedBytes
    : isFlow
      ? FLOW_PER_IMAGE_MAX_ENCODED_BYTES
      : DEFAULT_PER_IMAGE_MAX_ENCODED_BYTES;
  const initialMaxDimension = isFlow
    ? (dataCount >= 3 ? 1024 : 1280)
    : (dataCount >= 4 ? 1280 : 1536);
  const tiers = COMPRESSION_TIERS.filter((tier) => tier.maxDimension <= initialMaxDimension);

  const selectedTierIndex = new Array<number>(inspected.length).fill(0);
  const results: Array<{ kind: "url"; dataUrl: string } | { kind: "data"; dataUrl: string; width?: number; height?: number }> = await Promise.all(
    inspected.map(async (item, index) => {
      if (item.kind === "url") return { kind: "url", dataUrl: item.url };
      let current: CompressedImageResult = { dataUrl: "" };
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

  throw new Error(`${provider}: tổng dung lượng ảnh tham chiếu sau khi nén vẫn vượt giới hạn 10 MB của cổng gửi. Hãy giảm bớt số ảnh tham chiếu rồi thử lại.`);
}
