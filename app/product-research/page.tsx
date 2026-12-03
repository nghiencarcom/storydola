import { Suspense } from "react";
import { AppShell } from "../components/app-shell";
import { ProductResearchView } from "../components/product-research-view";

export default function ProductResearchPage() {
  return (
    <AppShell>
      <Suspense fallback={<p role="status">Đang tải Research sản phẩm bán chạy…</p>}>
        <ProductResearchView />
      </Suspense>
    </AppShell>
  );
}
