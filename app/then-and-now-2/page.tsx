import { AppShell } from "../components/app-shell";
import ThenAndNowTab from "../components/then-and-now-tab";

export default function ThenAndNow2Page() {
  return (
    <AppShell>
      <ThenAndNowTab
        API_BASE="/api/maivideo/then-and-now"
        activeTab="then-and-now-2"
        referenceCount={2}
        workflowId="then-and-now-2"
      />
    </AppShell>
  );
}
