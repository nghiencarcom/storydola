import { after, NextResponse } from "next/server";
import { getCurrentUserId } from "../../lib/auth-server";
import { docStudioOptionsSchema } from "../../lib/doc-studio";
import {
  createDocStudioJob,
  isHueDemoAvailable,
  listDocStudioJobs,
  runDocStudioJob,
} from "../../lib/doc-studio-worker";

export const runtime = "nodejs";

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET() {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);
  const jobs = await listDocStudioJobs(owner);
  return respond({ jobs, demoAvailable: isHueDemoAvailable() });
}

export async function POST(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);

  const raw = await request.json().catch(() => null);
  const parsed = docStudioOptionsSchema.safeParse(raw?.options || raw || {});
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || "Cấu hình Studio 2D/3D không hợp lệ.";
    return respond({ message: firstIssue }, 400);
  }

  const job = await createDocStudioJob(owner, parsed.data);
  after(() =>
    runDocStudioJob(owner, job.id).catch((err) =>
      console.error("[doc-studio] Job failed:", err instanceof Error ? err.message : err),
    ),
  );
  return respond({ job }, 201);
}
