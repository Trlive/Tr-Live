import type { Metadata } from "next";
import PanelShell from "@/core/layout/panel-shell";
import AdminGameCenter from "@/modules/admin/game_center/game-center";

export const metadata: Metadata = { title: "Game Center" };

export default function Page() {
  return (
    <PanelShell panel="admin">
      <AdminGameCenter />
    </PanelShell>
  );
}
