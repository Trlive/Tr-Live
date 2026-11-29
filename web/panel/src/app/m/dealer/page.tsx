"use client";

import MobileShell from "@/modules/agency/shell/mobile-shell";
import DealerSell from "@/modules/dealer/coin_orders/sell";
import DealerTransactions from "@/modules/dealer/transactions/transactions";
import DealerFinance from "@/modules/dealer/finance/finance";
import DealerTopup from "@/modules/dealer/transfers/topup";
import DealerSubs from "@/modules/dealer/subs/subs";
import DealerApiKeys from "@/modules/dealer/api/api-keys";
import { t } from "@/shared/utils/i18n";

// Uygulama içi Bayi Merkezi (WebView). Oturum uygulamadan gelir; dil ?lang=, kanal ?ch=, Play ülkesi ?cc= ile.
// "Stok Al" sekmesi, sunucunun bu istemci için izin verdiği durumda görünür (Google Play sürümünde yalnızca Google'ın
// ödeme seçimi programının açık olduğu ve panelde işaretlenen ülkelerde; bkz. payments/billing_choice.rules.js).
export default function Page() {
  return (
    <MobileShell
      panel="dealer"
      tabs={(s) => [
        { key: "sell", label: t("Coin Sat"), render: () => <DealerSell /> },
        { key: "history", label: t("Hareketler"), render: () => <DealerTransactions /> },
        { key: "finance", label: t("Gelir-Gider"), render: () => <DealerFinance /> },
        { key: "stock", label: t("Stok Al"), render: () => <DealerTopup />, hidden: s.stockPurchase !== true },
        { key: "subs", label: t("Alt Bayiler"), render: () => <DealerSubs />, hidden: s.isSub === true },
        { key: "api", label: t("API"), render: () => <DealerApiKeys /> },
      ]}
    />
  );
}
