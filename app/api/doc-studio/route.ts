import { after, NextResponse } from "next/server";
import { getCurrentUserId } from "../../lib/auth-server";
import { docStudioOptionsSchema, slugifyDocStudio } from "../../lib/doc-studio";
import {
  createDocStudioJob,
  listAvailableDemos,
  resumeDocStudioQueue,
  listDocStudioJobs,
  enqueueDocStudioJob,
} from "../../lib/doc-studio-worker";

export const runtime = "nodejs";

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET() {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);
  await resumeDocStudioQueue(owner);
  const jobs = await listDocStudioJobs(owner);
  return respond({ jobs, demos: listAvailableDemos() });
}

export async function POST(request: Request) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);

  const raw = await request.json().catch(() => null);
  const input = { ...(raw?.options || raw || {}) } as Record<string, unknown>;
  if (typeof input.slug === "string") input.slug = slugifyDocStudio(input.slug);
  const parsed = docStudioOptionsSchema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || "Cấu hình Studio 2D/3D không hợp lệ.";
    return respond({ message: firstIssue }, 400);
  }

  const job = await createDocStudioJob(owner, parsed.data);
  after(() => enqueueDocStudioJob(owner, job.id));
  return respond({ job }, 201);
}
