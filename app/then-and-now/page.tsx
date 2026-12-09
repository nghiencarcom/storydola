import { AppShell } from "../components/app-shell";
import ThenAndNowTab from "../components/then-and-now-tab";

export default function ThenAndNowPage() {
  return (
    <AppShell>
      <ThenAndNowTab
        API_BASE="/api/maivideo/then-and-now"
        activeTab="then-and-now"
        referenceCount={1}
        workflowId="then-and-now"
      />
    </AppShell>
  );
}
