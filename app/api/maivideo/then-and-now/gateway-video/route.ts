import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dataPath } from "../../../../lib/data-directory";
import { readMaiVideoAuthCookie } from "../../../../lib/maivideo-auth-shared";
import {
  DEFAULT_MUSE_VIDEO_MODEL_ID,
  isNovAiGrokVideoModel,
  MUSE_VIDEO_MODEL_OPTION,
  NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID,
  NOVAI_GROK_VIDEO_15_SV22_MODEL_ID,
  NOVAI_GROK_VIDEO_SV75_MODEL_ID,
  NOVAI_MINIMAX_H3_FAST_SV20_MODEL_ID,
  NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID,
  NOVAI_OMNI_FLASH_SV72_MODEL_ID,
  NOVAI_THEN_AND_NOW_GROK_SV75_MODEL_LABEL,
  NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_ID,
  NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_LABEL,
} from "../../../../lib/media-generation-settings";
import { cancelNovAiJob, stepGatewayVideo } from "../../../../lib/media-provider";

export const runtime = "nodejs";

type Job = { model: string; jobId: string; createdAt: number };
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const failure = (detail: string, status: number) => Response.json({ detail }, { status, headers });
const MUSE_DURATIONS = [5, 10, 15] as const;

const NOVAI_GATEWAY_MODELS: Record<string, { label: string; maxPrompt: number; minDuration: number; maxDuration: number; allowedDurations?: readonly number[] }> = {
  [NOVAI_GROK_IMAGINE_VIDEO_1_5_MODEL_ID]: { label: "Grok 1.5 · SV9 · Vô hạn", maxPrompt: 20_000, minDuration: 6, maxDuration: 15, allowedDurations: [6, 8, 10, 15] },
  [NOVAI_GROK_VIDEO_15_SV22_MODEL_ID]: { label: "Grok 1.5 · SV22 · Vô hạn", maxPrompt: 32_000, minDuration: 5, maxDuration: 15, allowedDurations: [5, 6, 8, 10, 12, 15] },
  [NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_ID]: { label: NOVAI_THEN_AND_NOW_GROK_SV53_MODEL_LABEL, maxPrompt: 32_000, minDuration: 1, maxDuration: 15 },
  [NOVAI_GROK_VIDEO_SV75_MODEL_ID]: { label: NOVAI_THEN_AND_NOW_GROK_SV75_MODEL_LABEL, maxPrompt: 32_000, minDuration: 1, maxDuration: 15 },
  [NOVAI_OMNI_FLASH_SV72_MODEL_ID]: { label: "Omni 1.2 · SV72 · 1080p (349đ)", maxPrompt: 20_000, minDuration: 3, maxDuration: 15 },
  [NOVAI_MINIMAX_H3_FAST_SV20_MODEL_ID]: { label: "H3 Minimax Fast · SV20 (375đ)", maxPrompt: 50_000, minDuration: 10, maxDuration: 10, allowedDurations: [10] },
  [NOVAI_MINIMAX_H3_VIP_SV20_MODEL_ID]: { label: "H3 Minimax VIP · SV20 (950đ)", maxPrompt: 50_000, minDuration: 4, maxDuration: 15, allowedDurations: [4, 5, 6, 8, 10, 12, 15] },
};

function modelLabel(modelId: string): string {
  return NOVAI_GATEWAY_MODELS[modelId]?.label || MUSE_VIDEO_MODEL_OPTION.label;
}

function snapToAllowedDuration(raw: FormDataEntryValue | null, allowed: readonly number[]): number {
  const fallback = allowed[0];
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return fallback;
  return allowed.reduce((closest, candidate) => (
    Math.abs(candidate - numeric) < Math.abs(closest - numeric) ? candidate : closest
  ), fallback);
}

function clampDuration(raw: FormDataEntryValue | null, min: number, max: number): number {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return min;
  return Math.min(max, Math.max(min, Math.round(numeric)));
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
  if (detail === "NOVAI_GROK_PASS_API_KEY_REQUIRED") {
    return "Hãy cấu hình API Key Grok vô hạn trong Cài đặt để dùng model này.";
  }
  if (detail === "NOVAI_API_KEY_REQUIRED") {
    return "Hãy cấu hình API Key Nov AI trong Cài đặt để dùng model Nov AI.";
  }
  if (detail === "SEEDANCE_ACCOUNT_REQUIRED" || detail === "SEEDANCE_API_KEY_REQUIRED") {
    return "Hãy cấu hình tài khoản Seedance trong Cài đặt để dùng Muse.ai.";
  }
  if (detail === "PROVIDER_SESSION_REQUIRED") return "Hãy đăng nhập lại MaiVideo để tạo video.";
  return detail || "Không thể tạo video.";
}

async function fileToDataUrl(file: File): Promise<string> {
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = String(file.type || "image/png").split(";", 1)[0].trim().toLowerCase();
  const safeMime = mime.startsWith("image/") ? mime : "image/png";
  return `data:${safeMime};base64,${bytes.toString("base64")}`;
}

export async function POST(request: Request) {
  const ctx = context(request);
  if (!ctx) return failure("Vui lòng đăng nhập.", 401);
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch (error) {
    return failure(message(error), 422);
  }
  const model = String(formData.get("model") || "").trim();
  const isMuse = model === DEFAULT_MUSE_VIDEO_MODEL_ID;
  const novAiSpec = NOVAI_GATEWAY_MODELS[model];
  if (!isMuse && !novAiSpec) return failure("Model video không hợp lệ.", 422);
  if (isMuse && !ctx.providerAuthToken) return failure("Hãy đăng nhập MaiVideo để dùng Muse.ai.", 401);
  const prompt = String(formData.get("prompt") || "").trim();
  if (!prompt) return failure("Vui lòng nhập prompt tạo video.", 422);
  const maxPrompt = novAiSpec ? novAiSpec.maxPrompt : 12_000;
  if (prompt.length > maxPrompt) {
    return failure(`Prompt tạo video ${modelLabel(model)} tối đa ${maxPrompt.toLocaleString("vi-VN")} ký tự.`, 422);
  }
  const duration = novAiSpec
    ? (novAiSpec.allowedDurations
        ? snapToAllowedDuration(formData.get("duration"), novAiSpec.allowedDurations)
        : clampDuration(formData.get("duration"), novAiSpec.minDuration, novAiSpec.maxDuration))
    : snapToAllowedDuration(formData.get("duration"), MUSE_DURATIONS);
  const ratio = String(formData.get("aspect_ratio") || "9:16").trim() || "9:16";
  const imageEntries = formData.getAll("images").filter((entry): entry is File => entry instanceof File);
  if (imageEntries.length !== 2) {
    return failure(`Cần đúng 2 ảnh (khung đầu và khung cuối) để tạo video ${modelLabel(model)}.`, 422);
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
      { success: true, job: { id, status: "queued", model_label: modelLabel(model) } },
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
  const label = modelLabel(job.model);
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
    if (NOVAI_GATEWAY_MODELS[job.model]) {
      const cancel = await cancelNovAiJob({
        jobId: job.jobId,
        userId: ctx.userId,
        useGrokPassKey: isNovAiGrokVideoModel(job.model),
      }).catch(() => ({ cancelled: false }));
      const cancel_message = cancel.cancelled
        ? "Đã hủy tác vụ trên Nov AI."
        : "Đã dừng theo dõi. Nov AI có thể vẫn tiếp tục tạo video.";
      return Response.json({ job: { status: "canceled", cancel_message } }, { headers });
    }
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
