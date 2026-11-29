"use client";

import { useState } from "react";
import { ArrowLeftRight, Network, Store } from "lucide-react";
import { api, fmtNumber } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, inputCls } from "@/shared/components/ui";
import { ActionMsg, newKey, useAction } from "@/shared/components/kit";
import { t } from "@/shared/utils/i18n";
import type { DealerMe } from "@/modules/dealer/shell/common";

type Sub = { id: string; name: string; coinBalance: string; soldCoins?: string; owner?: string | null; active?: boolean };

/** Alt bayiler: liste ve stoktan alt bayiye Coin aktarma. Alt bayinin kendi alt bayisi olmaz (en fazla iki kat). */
export default function DealerSubs() {
  const subs = useApi<{ isSub: boolean; subs: Sub[] }>("/api/dealer/subs");
  const me = useApi<DealerMe>("/api/dealer/me");
  const { busy, msg, run } = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  // Aynı aktarım iki kez gönderilmesin: anahtar ancak başarılı aktarımdan sonra yenilenir.
  const [key, setKey] = useState(newKey);

  const balance = me.data?.dealer.coinBalance ?? "0";
  const coins = amount.replace(/\D/g, "");

  function transfer(s: Sub) {
    if (!coins) return;
    run(t("Aktarıldı."), async () => {
      await api(`/api/dealer/subs/${s.id}/transfer`, { method: "POST", body: { coins }, headers: { "Idempotency-Key": key } });
      setKey(newKey());
      setAmount("");
      setOpen(null);
      subs.reload();
      me.reload();
    });
  }

  return (
    <div>
      <PageHeader icon={<Network size={18} />} kicker={t("Bayi")} title={t("Alt Bayilerim")} description={t("Aktarılan Coin stoğundan düşer.")} />
      {(subs.loading || me.loading) && !subs.data && <Loading />}
      {subs.error && <ErrorBox message={subs.error} onRetry={subs.reload} />}
      <ActionMsg msg={msg} />
      {subs.data?.isSub && <Empty title={t("Siz bir alt bayisiniz.")} note={t("Alt bayilerin kendi altında bayi bulunmaz.")} />}
      {subs.data && !subs.data.isSub && subs.data.subs.length === 0 && (
        <Empty title={t("Henüz alt bayin yok.")} note={t("Alt bayi tanımlaması yönetim tarafından yapılır.")} />
      )}
      {subs.data && !subs.data.isSub && subs.data.subs.length > 0 && (
        <Card title={`${t("Stok")}: ${fmtNumber(balance)} Coin`}>
          <ul className="space-y-3">
            {subs.data.subs.map((s) => {
              const active = s.active !== false;
              return (
                <li key={s.id} className="rounded-xl border border-[#30291e] p-3">
                  <div className="flex items-center gap-3">
                    <Store size={20} className="shrink-0 text-[#f2b92a]" />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 truncate font-semibold">
                        {s.name} {!active && <Badge tone="red">{t("kapalı")}</Badge>}
                      </p>
                      <p className="text-xs text-gray-400">
                        🪙 {fmtNumber(s.coinBalance)} · {t("Satış")}: {fmtNumber(s.soldCoins ?? "0")}
                        {s.owner ? ` · @${s.owner}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!active}
                      onClick={() => {
                        setOpen(open === s.id ? null : s.id);
                        setAmount("");
                      }}
                      className="rounded-full border border-[#30291e] p-2 text-[#f2b92a] disabled:opacity-40"
                      aria-label={t("Coin aktar")}
                    >
                      <ArrowLeftRight size={16} />
                    </button>
                  </div>
                  {open === s.id && (
                    <div className="mt-3 flex gap-2">
                      <input
                        className={inputCls}
                        inputMode="numeric"
                        autoFocus
                        value={amount}
                        onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))}
                        placeholder={`${t("Coin miktarı")} / ${fmtNumber(balance)}`}
                      />
                      <button type="button" disabled={busy || !coins} onClick={() => transfer(s)} className="gold-button shrink-0 px-4">
                        {t("Aktar")}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
