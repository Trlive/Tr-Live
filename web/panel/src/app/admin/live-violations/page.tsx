import type { Metadata } from "next";
import PanelShell from "@/core/layout/panel-shell";
import AdminLiveViolations from "@/modules/admin/moderation/live-violations";

export const metadata: Metadata = { title: "Yayın İhlalleri" };

export default function Page() {
  return (
    <PanelShell panel="admin">
      <AdminLiveViolations />
    </PanelShell>
  );
}
