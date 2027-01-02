"use client";

import Center, { type CenterPage } from "@/shared/mobile/center";
import { Body } from "@/shared/mobile/parts";
import DealerMain from "@/modules/dealer/center/home";
import { LoadSelf, LoadUser } from "@/modules/dealer/center/load";
import { DealerHistory, FindCustomer, Managers } from "@/modules/dealer/center/tools";
import DealerFinance from "@/modules/dealer/finance/finance";
import DealerTopup from "@/modules/dealer/transfers/topup";
import DealerSubs from "@/modules/dealer/subs/subs";
import DealerApiKeys from "@/modules/dealer/api/api-keys";
import { t } from "@/shared/utils/i18n";

// Uygulama içi Bayi Merkezi (WebView). Oturum uygulamadan gelir; dil ?lang=, kanal ?ch=, Play ülkesi ?cc= ile.
// "Stok Al", sunucunun bu istemci için izin verdiği durumda görünür (Google Play sürümünde yalnızca Google'ın ödeme seçimi
// programının açık olduğu ve panelde işaretlenen ülkelerde; bkz. payments/billing_choice.rules.js).
export default function Page() {
  return (
    <Center
      panel="dealer"
      alias={{ sell: "load" }}
      pages={(s): Record<string, CenterPage> => ({
        home: { title: t("Coins Bayisi Merkezi"), render: () => <DealerMain /> },
        load: { title: t("Kullanıcıya Coin Yükle"), render: (p) => <LoadUser start={p} /> },
        self: { title: t("Kendine yükle"), render: () => <LoadSelf /> },
        managers: { title: t("Yöneticilerim"), render: () => <Managers /> },
        customers: { title: t("Müşteri Bul"), render: () => <FindCustomer /> },
        history: { title: t("İşlem Geçmişi"), render: () => <DealerHistory /> },
        finance: { title: t("Gelir-Gider"), render: () => <Body><DealerFinance /></Body> },
        stock: { title: t("Stok Al"), render: () => <Body><DealerTopup /></Body>, hidden: s.stockPurchase !== true },
        subs: { title: t("Alt Bayiler"), render: () => <Body><DealerSubs /></Body>, hidden: s.isSub === true },
        api: { title: t("API"), render: () => <Body><DealerApiKeys /></Body> },
      })}
    />
  );
}
