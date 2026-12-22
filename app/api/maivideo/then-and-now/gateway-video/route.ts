import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dataPath } from "../../../../lib/data-directory";
import { readMaiVideoAuthCookie } from "../../../../lib/maivideo-auth-shared";
import { DEFAULT_MUSE_VIDEO_MODEL_ID, MUSE_VIDEO_MODEL_OPTION } from "../../../../lib/media-generation-settings";
import { stepGatewayVideo } from "../../../../lib/media-provider";

export const runtime = "nodejs";

type Job = { model: string; jobId: string; createdAt: number };
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const failure = (detail: string, status: number) => Response.json({ detail }, { status, headers });
const MUSE_DURATIONS = [5, 10, 15] as const;

function normalizeMuseDuration(raw: FormDataEntryValue | null): number {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return 5;
  return MUSE_DURATIONS.reduce((closest, candidate) => (
    Math.abs(candidate - numeric) < Math.abs(closest - numeric) ? candidate : closest
  ), 5 as number);
}

function context(request: Request) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return null;
  const owner = createHash("sha256").update(userId).digest("hex");
  const directory = dataPath("media", "then-and-now", owner);
  const providerAuthToken = readMaiVideoAuthCookie(request.headers.get("cookie"));
  return { directory, userId, providerAuthToken, signal: request.signal };
}

function message(error: unknown) {
  const detail = error instanceof Error ? error.message : "";
  if (detail === "SEEDANCE_ACCOUNT_REQUIRED" || detail === "SEEDANCE_API_KEY_REQUIRED") {
    return "Hãy cấu hình tài khoản Seedance trong Cài đặt để dùng Muse.ai.";
  }
  if (detail === "PROVIDER_SESSION_REQUIRED") return "Hãy đăng nhập lại MaiVideo để tạo video.";
  return detail || "Không thể tạo video Muse.ai.";
}

async function fileToDataUrl(file: File): Promise<string> {
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = String(file.type || "image/png").split(";", 1)[0].trim().toLowerCase();
  const safeMime = mime.startsWith("image/") ? mime : "image/png";
  return `data:${safeMime};base64,${bytes.toString("base64")}`;
}

export async function POST(request: Request) {
  const ctx = context(request);
  if (!ctx?.providerAuthToken) return failure("Hãy đăng nhập MaiVideo để dùng Muse.ai.", 401);
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch (error) {
    return failure(message(error), 422);
  }
  const model = String(formData.get("model") || "").trim();
  if (model !== DEFAULT_MUSE_VIDEO_MODEL_ID) return failure("Model video không hợp lệ.", 422);
  const prompt = String(formData.get("prompt") || "").trim();
  if (!prompt) return failure("Vui lòng nhập prompt tạo video.", 422);
  if (prompt.length > 12_000) return failure("Prompt tạo video Muse.ai tối đa 12.000 ký tự.", 422);
  const duration = normalizeMuseDuration(formData.get("duration"));
  const ratio = String(formData.get("aspect_ratio") || "9:16").trim() || "9:16";
  const imageEntries = formData.getAll("images").filter((entry): entry is File => entry instanceof File);
  if (imageEntries.length !== 2) {
    return failure("Cần đúng 2 ảnh (khung đầu và khung cuối) để tạo video Muse.ai.", 422);
  }
  const references = await Promise.all(imageEntries.map(fileToDataUrl));
  const id = `tanv-${randomUUID()}`;
  try {
    await mkdir(ctx.directory, { recursive: true });
    const { jobId } = await stepGatewayVideo({
      ...ctx,
      model,
      prompt,
      ratio,
      duration,
      references,
      outputPath: `${ctx.directory}/${id}.mp4`,
    });
    if (!jobId) return failure("Không nhận được mã tạo video.", 502);
    await writeFile(`${ctx.directory}/${id}.json`, JSON.stringify({ model, jobId, createdAt: Date.now() }));
    return Response.json(
      { success: true, job: { id, status: "queued", model_label: MUSE_VIDEO_MODEL_OPTION.label } },
      { headers },
    );
  } catch (error) {
    return failure(message(error), 502);
  }
}

async function handleJob(request: Request) {
  const ctx = context(request);
  if (!ctx) return failure("Vui lòng đăng nhập.", 401);
  const params = new URL(request.url).searchParams;
  const id = params.get("id") || "";
  if (!/^tanv-[a-f0-9-]{36}$/.test(id)) return failure("Mã video không hợp lệ.", 400);
  const base = `${ctx.directory}/${id}`;
  const raw = await readFile(`${base}.json`, "utf8").catch(() => "");
  if (!raw) return failure("Không tìm thấy tác vụ tạo video.", 404);
  const job: Job = JSON.parse(raw);
  const label = MUSE_VIDEO_MODEL_OPTION.label;
  const result = (status: string, error?: string, filename?: string) => {
    const fileUrl = filename ? `/api/maivideo/then-and-now/gateway-video?id=${id}&file=1` : undefined;
    return Response.json({
      id,
      status,
      model: job.model,
      model_label: label,
      items: [{
        index: 0,
        status,
        error,
        model_label: label,
        result: fileUrl ? { file_url: fileUrl, video_url: fileUrl, filename, model_label: label } : undefined,
      }],
    }, { headers });
  };

  if (request.method === "DELETE") {
    return Response.json(
      { job: { status: "canceled", cancel_message: "Đã dừng theo dõi. Muse.ai có thể vẫn tiếp tục tạo video." } },
      { headers },
    );
  }

  const videoPath = `${base}.mp4`;
  const exists = await stat(videoPath).then((info) => info.isFile(), () => false);
  if (exists) {
    if (params.has("file")) {
      const responseHeaders: Record<string, string> = { ...headers, "Content-Type": "video/mp4" };
      if (params.has("download")) {
        responseHeaders["Content-Disposition"] = `attachment; filename="${id}.mp4"`;
      }
      return new Response(new Uint8Array(await readFile(videoPath)), { headers: responseHeaders });
    }
    return result("done", undefined, `${id}.mp4`);
  }
  if (params.has("file")) return failure("Không tìm thấy video.", 404);
  if (Date.now() - job.createdAt > 24 * 60 * 60 * 1000) {
    return result("error", "Tác vụ tạo video đã quá 24 giờ.");
  }
  try {
    const { asset } = await stepGatewayVideo({ ...ctx, model: job.model, jobId: job.jobId, outputPath: videoPath });
    if (!asset) return result("running");
    return result("done", undefined, asset.localPath?.split("/").pop() || `${id}.mp4`);
  } catch (error) {
    return result("error", message(error));
  }
}

export async function GET(request: Request) {
  return handleJob(request);
}

export async function DELETE(request: Request) {
  return handleJob(request);
}
