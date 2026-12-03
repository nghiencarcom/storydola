import { Suspense } from "react";
import { AppShell } from "../../components/app-shell";
import { ProductResearchDetailView } from "../../components/product-research-detail-view";

export default async function ProductResearchJobPage({
  params,
}: {
  params: Promise<{ jobId: string }>;
}) {
  const { jobId } = await params;
  return (
    <AppShell>
      <Suspense fallback={<p role="status">Đang tải đợt Research…</p>}>
        <ProductResearchDetailView jobId={jobId} />
      </Suspense>
    </AppShell>
  );
}
