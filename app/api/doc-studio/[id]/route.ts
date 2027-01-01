import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../lib/auth-server";
import { deleteDocStudioJob, getDocStudioJob } from "../../../lib/doc-studio-worker";

export const runtime = "nodejs";

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);
  const { id } = await context.params;
  const job = await getDocStudioJob(owner, id);
  return job ? respond({ job }) : respond({ message: "Không tìm thấy dự án." }, 404);
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return respond({ message: "Vui lòng đăng nhập lại." }, 401);
  const { id } = await context.params;
  const ok = await deleteDocStudioJob(owner, id);
  return ok ? respond({ deleted: true }) : respond({ message: "Không tìm thấy dự án." }, 404);
}
