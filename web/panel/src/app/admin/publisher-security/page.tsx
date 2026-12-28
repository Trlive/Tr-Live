import type { Metadata } from "next";
import PanelShell from "@/core/layout/panel-shell";
import AdminPublisherSecurity from "@/modules/admin/publisher/publisher-security";

export const metadata: Metadata = {
  title: "Yayıncı Güvenliği",
};

export default function Page() {
  return (
    <PanelShell panel="admin">
      <AdminPublisherSecurity />
    </PanelShell>
  );
}
