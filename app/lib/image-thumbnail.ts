import sharp from "sharp";
import { stat } from "node:fs/promises";
import { createHash } from "node:crypto";

// Only called after the route has checked ownership and the allowed media path.
const MAX_THUMBNAIL_CACHE_ENTRIES = 512;
const MAX_CONCURRENT_THUMBNAILS = 4;

const thumbnails = new Map<string, Promise<Buffer>>();
let activeSharpConversions = 0;
const sharpWaiters: Array<() => void> = [];

async function withThumbnailConcurrency<T>(task: () => Promise<T>): Promise<T> {
  if (activeSharpConversions >= MAX_CONCURRENT_THUMBNAILS) {
    await new Promise<void>((resolve) => {
      sharpWaiters.push(resolve);
    });
  }
  activeSharpConversions += 1;
  try {
    return await task();
  } finally {
    activeSharpConversions -= 1;
    const next = sharpWaiters.shift();
    if (next) next();
  }
}

export async function imageThumbnailResponse(request: Request, filePath: string) {
  const info = await stat(filePath);
  const key = `${filePath}:${info.mtimeMs}:${info.size}`;
  const etag = `"${createHash("sha256").update(key).digest("hex")}-thumb-v1"`;
  let hasVersionParam = false;
  try {
    hasVersionParam = Boolean(new URL(request.url, "http://localhost").searchParams.get("v"));
  } catch {
    hasVersionParam = false;
  }
  const headers = {
    "Content-Type": "image/webp",
    "Cache-Control": hasVersionParam ? "private, max-age=300, stale-while-revalidate=600" : "private, max-age=0, must-revalidate",
    "ETag": etag,
    "X-Content-Type-Options": "nosniff",
  };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  let pending = thumbnails.get(key);
  if (pending) {
    thumbnails.delete(key);
    thumbnails.set(key, pending);
  } else {
    pending = withThumbnailConcurrency(() =>
      sharp(filePath)
        .rotate()
        .resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 75 })
        .toBuffer(),
    );
    thumbnails.set(key, pending);
    if (thumbnails.size > MAX_THUMBNAIL_CACHE_ENTRIES) {
      thumbnails.delete(thumbnails.keys().next().value!);
    }
    pending.catch(() => {
      if (thumbnails.get(key) === pending) thumbnails.delete(key);
    });
  }
  const bytes = await pending;
  return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Length": String(bytes.length) } });
}
