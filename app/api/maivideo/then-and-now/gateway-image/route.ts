import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dataPath } from "../../../../lib/data-directory";
import { resolveMaiVideoAuthToken } from "../../../../lib/maivideo-api-keys";
import { extractV1PayloadFromMultipart } from "../../../../lib/maivideo-then-and-now-proxy";
import { imageModelDisplayName, isFlowImageModel, isMuseImageModel } from "../../../../lib/media-generation-settings";
import { cancelFlowJob, stepGatewayImage } from "../../../../lib/media-provider";

export const runtime = "nodejs";

type Job = { model: string; jobId: string; createdAt: number };
const types = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const failure = (detail: string, status: number) => Response.json({ detail }, { status, headers });

async function context(request: Request) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return null;
  const owner = createHash("sha256").update(userId).digest("hex");
  const directory = dataPath("media", "then-and-now", owner);
  const providerAuthToken = await resolveMaiVideoAuthToken(request.headers.get("cookie"), userId);
  return { directory, userId, providerAuthToken, signal: request.signal };
}

function message(error: unknown) {
  const detail = error instanceof Error ? error.message : "";
  if (detail === "SEEDANCE_ACCOUNT_REQUIRED" || detail === "SEEDANCE_API_KEY_REQUIRED") return "Hãy cấu hình tài khoản Seedance trong Cài đặt để dùng Muse.ai hoặc Flow.";
  if (detail === "PROVIDER_SESSION_REQUIRED") return "Hãy cấu hình MaiVideo API Key trong Cài đặt để tạo ảnh.";
  return detail || "Không thể tạo ảnh Muse.ai hoặc Flow.";
}

export async function POST(request: Request) {
  const ctx = await context(request);
  if (!ctx?.providerAuthToken) return failure("Hãy cấu hình MaiVideo API Key trong Cài đặt để dùng Muse.ai hoặc Flow.", 401);
  let input;
  try {
    input = await extractV1PayloadFromMultipart(await request.arrayBuffer(), request.headers.get("content-type") || "");
  } catch (error) {
    return failure(message(error), 422);
  }
  const { model, prompt, aspect_ratio: ratio, reference_image_urls: refs = [] } = input;
  if (!isFlowImageModel(model) && !isMuseImageModel(model)) return failure("Model ảnh không hợp lệ.", 422);
  const references = refs.map(ref => typeof ref === "string" ? "" : ref.data);
  if (!references.length || references.length > 2 || references.some(ref => !ref.startsWith("data:image/"))) {
    return failure("Cần một hoặc hai ảnh tham chiếu.", 422);
  }
  const id = `tan-${randomUUID()}`;
  try {
    await mkdir(ctx.directory, { recursive: true });
    const { jobId } = await stepGatewayImage({ ...ctx, model, prompt, ratio, references, outputPath: `${ctx.directory}/${id}.png` });
    if (!jobId) return failure("Không nhận được mã tạo ảnh.", 502);
    await writeFile(`${ctx.directory}/${id}.json`, JSON.stringify({ model, jobId, createdAt: Date.now() }));
    return Response.json({ success: true, job: { id, status: "queued" } }, { headers });
  } catch (error) {
    return failure(message(error), 502);
  }
}

async function handleJob(request: Request) {
  const ctx = await context(request);
  if (!ctx) return failure("Vui lòng đăng nhập.", 401);
  const params = new URL(request.url).searchParams;
  const id = params.get("id") || "";
  if (!/^tan-[a-f0-9-]{36}$/.test(id)) return failure("Mã ảnh không hợp lệ.", 400);
  const base = `${ctx.directory}/${id}`;
  const raw = await readFile(`${base}.json`, "utf8").catch(() => "");
  if (!raw) return failure("Không tìm thấy tác vụ tạo ảnh.", 404);
  const job: Job = JSON.parse(raw);
  const result = (status: string, error?: string, file?: string) => Response.json({
    id, status,
    items: [{
      index: 0, status, error, model_label: imageModelDisplayName(job.model),
      result: file ? { file_url: `/api/maivideo/then-and-now/gateway-image?id=${id}&file=1`, filename: file } : undefined,
    }],
  }, { headers });

  if (request.method === "DELETE") {
    if (isFlowImageModel(job.model)) {
      const cancel = await cancelFlowJob({ jobId: job.jobId, userId: ctx.userId });
      if (!cancel.cancelled) return failure("Đã dừng theo dõi nhưng chưa xác nhận hủy trên Flow.", 502);
    }
    const cancel_message = isFlowImageModel(job.model) ? "Đã hủy tác vụ trên Flow." : "Đã dừng theo dõi. Muse.ai có thể vẫn tiếp tục tạo ảnh.";
    return Response.json({ job: { cancel_message } }, { headers });
  }
  // A previous poll may already have downloaded the image before the tab closed.
  for (const [ext, mime] of Object.entries(types)) {
    const filename = `${base}.${ext}`;
    const exists = await stat(filename).then(info => info.isFile(), () => false);
    if (!exists) continue;
    if (params.has("file")) {
      return new Response(new Uint8Array(await readFile(filename)), { headers: { ...headers, "Content-Type": mime } });
    }
    return result("done", undefined, `${id}.${ext}`);
  }
  if (params.has("file")) return failure("Không tìm thấy ảnh.", 404);
  if (Date.now() - job.createdAt > 24 * 60 * 60 * 1000) return result("error", "Tác vụ tạo ảnh đã quá 24 giờ.");
  try {
    const { asset } = await stepGatewayImage({ ...ctx, model: job.model, jobId: job.jobId, outputPath: `${base}.png` });
    if (!asset) return result("running");
    return result("done", undefined, asset.localPath?.split("/").pop());
  } catch (error) {
    return result("error", message(error));
  }
}

export { handleJob as GET, handleJob as DELETE };
