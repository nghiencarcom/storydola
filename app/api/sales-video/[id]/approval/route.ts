import { NextResponse } from "next/server";
import { z } from "zod";
import { getProductResearchJob, saveProductResearchJob } from "../../../../lib/product-research-storage";
import { salesVideoWorkerId } from "../../../../lib/sales-video-runtime";
import { getSalesVideoProject, saveSalesVideoProject } from "../../../../lib/sales-video-storage";

export const runtime = "nodejs";

const approvalSchema = z.object({
  status: z.enum(["pending", "approved", "rejected"]),
  selectedTitleIndex: z.number().int().min(0).max(4).optional(),
  selectedThumbnailIndex: z.number().int().min(0).max(3).optional(),
  note: z.string().trim().max(1000).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = request.headers.get("x-storyai-user-id")?.trim();
  if (!userId) return NextResponse.json({ message: "Vui lòng đăng nhập." }, { status: 401 });

  const { id } = await context.params;
  const project = await getSalesVideoProject(userId, id, salesVideoWorkerId);
  if (!project) return NextResponse.json({ message: "Không tìm thấy video bán hàng." }, { status: 404 });

  const parsed = approvalSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "Thông tin duyệt không hợp lệ." }, { status: 400 });
  }

  const now = new Date().toISOString();
  const updated = {
    ...project,
    approval: {
      status: parsed.data.status,
      ...(parsed.data.selectedTitleIndex !== undefined ? { selectedTitleIndex: parsed.data.selectedTitleIndex } : {}),
      ...(parsed.data.selectedThumbnailIndex !== undefined ? { selectedThumbnailIndex: parsed.data.selectedThumbnailIndex } : {}),
      ...(parsed.data.note !== undefined ? { note: parsed.data.note } : {}),
      updatedAt: now,
    },
  };
  await saveSalesVideoProject(userId, updated);

  if (project.details?.researchJobId && project.details?.researchProductId) {
    const job = await getProductResearchJob(userId, project.details.researchJobId).catch(() => undefined);
    if (job) {
      let changed = false;
      const nextProducts = job.products.map((item) => {
        if (item.id !== project.details?.researchProductId) return item;
        changed = true;
        return {
          ...item,
          approvalStatus: parsed.data.status,
          ...(parsed.data.note !== undefined ? { approvalNote: parsed.data.note } : {}),
          updatedAt: now,
        };
      });
      if (changed) {
        await saveProductResearchJob(userId, { ...job, products: nextProducts, updatedAt: now }).catch(() => undefined);
      }
    }
  }

  return NextResponse.json({ ok: true, project: updated });
}
