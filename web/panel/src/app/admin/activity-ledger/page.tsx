import type { Metadata } from "next";
import PanelShell from "@/core/layout/panel-shell";
import ActivityLedger from "@/modules/admin/wallet/activity-ledger";

export const metadata: Metadata = { title: "Etkinlik İşlemleri" };

export default function Page() {
  return (
    <PanelShell panel="admin">
      <ActivityLedger />
    </PanelShell>
  );
}
