import type { Metadata } from "next";
import PanelShell from "@/core/layout/panel-shell";
import AdminImageReview from "@/modules/admin/moderation/image-review";

export const metadata: Metadata = { title: "Fotoğraf İnceleme" };

export default function Page() {
  return (
    <PanelShell panel="admin">
      <AdminImageReview />
    </PanelShell>
  );
}
