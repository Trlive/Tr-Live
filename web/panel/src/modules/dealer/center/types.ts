import { appAtLeast, appMessage } from "@/core/api/api";
import type { Member } from "@/modules/agency/shell/common";

// Bayi Merkezi yanıtları (backend/src/modules/dealers/dealers.routes.js).

export type Me = {
  dealer: { id: string; name: string; coinBalance: string; isSub: boolean; ownerPublicId: string | null };
  stockPurchase: boolean;
  webTopup: boolean;
  agency: { id: string; name: string; logoUrl?: string | null; agencyCode?: string | null; role: "owner" | "assistant" | "broadcaster"; monthDiamonds: string | null } | null;
  manager: { name: string; user: Member | null } | null;
};
export type Customer = Member & { total: string; count: number; lastAt: string };
export type Stats = {
  total: { coins: string; orders: number; customers: number; scheduled: number; cashTry: string; cashUsdCents: number | null; boughtCoins: string };
  today: { coins: string; count: number };
  week: { coins: string; count: number };
  month: { coins: string; count: number; buyers: number };
  customers: Customer[];
};

/** "Yükleme ›": web yükleme sayfası telefonun tarayıcısında açılır (ID hazır yazılı); eski uygulamada aynı pencerede. */
export function openWebTopup(publicId: string | null) {
  const url = `${window.location.origin}/pay?id=${encodeURIComponent(publicId ?? "")}&k=dealer`;
  if (appAtLeast("2.199.0")) appMessage({ type: "openExternal", url });
  else window.location.href = url;
}

/** Aynı pencerede başka bir merkez sayfası (ör. bayiden Ajans Merkezi'ne); dil ve sürüm bilgisi adreste taşınır. */
export function openCenter(page: "agency" | "host") {
  window.location.href = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/m/${page}/${window.location.search}`;
}
