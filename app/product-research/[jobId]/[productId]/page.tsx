import { Suspense } from "react";
import { AppShell } from "../../../components/app-shell";
import { ProductResearchDetailView } from "../../../components/product-research-detail-view";

export default async function ProductResearchProductPage({
  params,
}: {
  params: Promise<{ jobId: string; productId: string }>;
}) {
  const { jobId, productId } = await params;
  return (
    <AppShell>
      <Suspense fallback={<p role="status">Đang tải trang dự án sản phẩm…</p>}>
        <ProductResearchDetailView jobId={jobId} productId={productId} />
      </Suspense>
    </AppShell>
  );
}
