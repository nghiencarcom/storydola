import { Suspense } from "react";
import { AppShell } from "../components/app-shell";
import ThenAndNowWorkspace from "../components/then-and-now-workspace";

export default function ThenAndNowPage() {
  return (
    <AppShell>
      <Suspense
        fallback={(
          <div className="tan-projects-shell">
            <div className="tan-projects-card tan-projects-empty">
              <p>Đang tải danh sách project Then And Now…</p>
            </div>
          </div>
        )}
      >
        <ThenAndNowWorkspace
          API_BASE="/api/maivideo/then-and-now"
          workflowId="then-and-now"
          referenceCount={1}
        />
      </Suspense>
    </AppShell>
  );
}
