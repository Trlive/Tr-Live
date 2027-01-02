import type { Metadata } from "next";
import PanelShell from "@/core/layout/panel-shell";
import AdminMicEmojis from "@/modules/admin/rooms/mic-emojis";

export const metadata: Metadata = { title: "Emojiler" };

export default function Page() {
  return (
    <PanelShell panel="admin">
      <AdminMicEmojis />
    </PanelShell>
  );
}
