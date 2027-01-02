"use client";

import { useEffect, useState } from "react";
import { Headset } from "lucide-react";
import { api, appAtLeast, appMessage, fmtNumber } from "@/core/api/api";
import { useConfirm } from "@/shared/components/confirm";
import { Body, EmptyBox, Msg, MiniPill, Panel, PickPill, Pill, Tag, Wait, type TagTone } from "@/shared/mobile/parts";
import { useNav } from "@/shared/mobile/center";
import { useData } from "@/shared/mobile/use-data";
import { Person, fieldCls } from "@/modules/agency/center/person";
import { dateText, type Member } from "@/modules/agency/shell/common";
import type { Me, Stats } from "@/modules/dealer/center/types";
import { t } from "@/shared/utils/i18n";

// ---------------- Yöneticilerim ----------------

/** Bayinin bağlı olduğu ana bayi (alt bayiyse) ve TR Live bayi desteği. */
export function Managers() {
  const { data, error, reload } = useData<Me>("/api/dealer/me");
  if (!data) return <Wait error={error} onRetry={reload} />;
  const m = data.manager;
  return (
    <Body>
      {m && (
        <Panel>
          <p className="mb-3 text-sm text-gray-400">{t("Ana bayiniz")}</p>
          <Person
            m={m.user ?? { id: "", displayName: m.name }}
            sub={m.user ? `${m.name} · ID:${m.user.publicId ?? "—"}` : m.name}
            right={m.user && <MiniPill onClick={() => appMessage({ type: "open", screen: "profile", userId: m.user?.id })}>{t("Profili aç")}</MiniPill>}
          />
        </Panel>
      )}
      <Panel>
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#2a2011] text-[#f2b92a]"><Headset size={22} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold">{t("TR Live Bayi Desteği")}</p>
            <p className="mt-0.5 text-xs leading-5 text-gray-400">{t("Stok, ödeme ve hesap konularında uygulamadaki Müşteri Hizmetleri'ne yazın (Ayarlar > Yardım).")}</p>
          </div>
          {appAtLeast("2.199.0") && <MiniPill onClick={() => appMessage({ type: "open", screen: "support" })}>{t("Yaz")}</MiniPill>}
        </div>
      </Panel>
    </Body>
  );
}

// ---------------- Müşteri Bul ----------------

export function FindCustomer() {
  const nav = useNav();
  const { data, error, reload } = useData<Stats>("/api/dealer/stats");
  const [id, setId] = useState("");
  const [who, setWho] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState("");

  async function find() {
    setBusy(true);
    setFail("");
    setWho(null);
    try {
      setWho((await api<{ user: Member }>(`/api/dealer/lookup?q=${encodeURIComponent(id.trim().replace(/^@/, ""))}`)).user);
    } catch (e) {
      setFail(e instanceof Error ? e.message : t("Kullanıcı bulunamadı."));
    } finally {
      setBusy(false);
    }
  }
  const load = (m: Member) => nav.go(`load:${m.publicId || m.username || ""}`);

  return (
    <Body>
      <Panel>
        <form onSubmit={(e) => { e.preventDefault(); if (id.trim()) void find(); }}>
          <label className="block text-[15px] text-gray-300">
            {t("TR Live ID")}:
            <input className={fieldCls} value={id} onChange={(e) => setId(e.target.value)} autoComplete="off" placeholder={t("Kullanıcının TR Live ID'sini girin")} />
          </label>
          <Pill type="submit" className="mt-5" disabled={!id.trim()} busy={busy}>{t("Ara")}</Pill>
        </form>
        {fail && <div className="mt-3"><Msg msg={{ tone: "error", text: fail }} /></div>}
        {who && <div className="mt-4 border-t border-[#231d13] pt-4"><Person m={who} right={<MiniPill onClick={() => load(who)}>{t("Coin yükle")}</MiniPill>} /></div>}
      </Panel>
      <h2 className="px-1 pt-2 text-base font-bold">{t("Son müşteriler")}</h2>
      {!data && <Wait error={error} onRetry={reload} />}
      {data && data.customers.length === 0 && <EmptyBox text={t("Henüz müşteri yok.")} />}
      {data && data.customers.length > 0 && (
        <Panel className="!px-3.5 !py-0">
          {data.customers.map((c) => (
            <div key={c.id} className="border-b border-[#231d13] py-3.5 last:border-0">
              <Person m={c} right={<MiniPill onClick={() => load(c)}>{t("Coin yükle")}</MiniPill>} />
              <p className="mt-1 ps-14 text-xs text-gray-500">{t("{n} Coin", { n: fmtNumber(c.total) })} · {t("{n} sipariş", { n: c.count })} · {dateText(c.lastAt, false)}</p>
            </div>
          ))}
          <p className="py-2 text-center text-[11px] text-gray-600">{t("Son 90 gün")}</p>
        </Panel>
      )}
    </Body>
  );
}

// ---------------- İşlem Geçmişi ----------------

type Tx = {
  id: string; type: string; coinAmount: string; description: string | null; createdAt: string; status: string; deliverAt: string | null;
  priceTry: string | null; user: Member | null;
};
const TYPE: Record<string, string> = {
  sale: "Kullanıcıya yükleme", stock_purchase: "Stok alımı", admin_topup: "Stok alımı", credit: "TR Live yüklemesi", usd_transfer: "Fasulye ile gelen",
  bonus: "Ek Coin", sub_transfer_out: "Alt bayiye aktarım", sub_transfer_in: "Ana bayiden gelen",
  reversal: "İade / itiraz düzeltmesi", debt_offset: "Coin borcu düşümü",
};
const STATE: Record<string, [string, TagTone]> = { done: ["Tamamlandı", "green"], scheduled: ["Hesaba geçecek", "yellow"], refunded: ["İptal edildi", "gray"] };
// "reversal" ve "debt_offset" işaretli yazılır: eksi tutar stoktan düşer.
const isOut = (x: Tx) => x.type === "sale" || x.type === "sub_transfer_out" || x.coinAmount.startsWith("-");

/** Son 12 ay: seçim kutusu için. */
function months() {
  const now = new Date();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return { key, label: key.replace("-", "/"), from: `${key}-01`, to: `${key}-${String(new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()).padStart(2, "0")}` };
  });
}

export function DealerHistory() {
  const { ask, confirmNode } = useConfirm();
  const [type, setType] = useState<"all" | "in" | "out">("all");
  const [month, setMonth] = useState("all");
  const [rows, setRows] = useState<Tx[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [tick, setTick] = useState(0);
  const list = months();
  const m = list.find((x) => x.key === month);
  const base = `/api/dealer/transactions?type=${type}${m ? `&from=${m.from}&to=${m.to}` : ""}`;

  useEffect(() => {
    let alive = true;
    setError("");
    api<{ items: Tx[]; more: boolean }>(base)
      .then((r) => {
        if (!alive) return;
        setRows(r.items);
        setMore(r.more);
      })
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : t("Veri alınamadı.")));
    return () => {
      alive = false;
    };
  }, [base, tick]);

  async function next() {
    if (!rows?.length) return;
    setBusy(true);
    try {
      const r = await api<{ items: Tx[]; more: boolean }>(`${base}&before=${encodeURIComponent(rows[rows.length - 1].createdAt)}`);
      setRows([...rows, ...r.items.filter((x) => !rows.some((y) => y.id === x.id))]);
      setMore(r.more);
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("Veri alınamadı.") });
    } finally {
      setBusy(false);
    }
  }

  async function cancel(x: Tx) {
    if (!(await ask({ title: t("Yükleme iptal edilsin mi?"), body: t("{n} Coin stokunuza geri döner.", { n: fmtNumber(x.coinAmount) }), okLabel: t("İptal et"), cancelLabel: t("Vazgeç"), danger: true }))) return;
    setBusy(true);
    setMsg(null);
    try {
      await api(`/api/dealer/transactions/${x.id}/cancel`, { method: "POST" });
      setMsg({ tone: "ok", text: t("Yükleme iptal edildi, Coin stokunuza döndü.") });
      setTick((n) => n + 1);
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Body>
      <div className="flex flex-wrap gap-2">
        <PickPill
          title={t("Tüm işlemler")}
          value={type}
          onChange={setType}
          options={[{ key: "all", label: t("Tüm işlemler") }, { key: "out", label: t("Coin satışı") }, { key: "in", label: t("Coin satın alma") }]}
        />
        <PickPill title={t("Tüm tarihler")} value={month} onChange={setMonth} options={[{ key: "all", label: t("Tüm tarihler") }, ...list.map((x) => ({ key: x.key, label: x.label }))]} />
      </div>
      <Msg msg={msg} />
      {!rows && <Wait error={error} onRetry={() => setTick((n) => n + 1)} />}
      {rows && error && <Msg msg={{ tone: "error", text: error }} />}
      {rows?.length === 0 && <EmptyBox text={t("Kayıt yok.")} />}
      {rows && rows.length > 0 && (
        <Panel className="!px-3.5 !py-0">
          {rows.map((x) => {
            const [label, tone] = STATE[x.status] ?? [x.status, "gray" as TagTone];
            return (
              <div key={x.id} className="border-b border-[#231d13] py-3.5 last:border-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold">{t(TYPE[x.type] ?? x.type)}</p>
                    {x.user && <p className="mt-0.5 truncate text-sm text-gray-400">{x.user.displayName || x.user.username} · <span dir="ltr">ID:{x.user.publicId ?? "—"}</span></p>}
                    {x.description && x.description !== "Bayi kullanıcı Coin satışı" && <p className="mt-0.5 break-words text-xs text-gray-500">{x.description}</p>}
                    <p className="mt-1 text-xs text-gray-500">{dateText(x.createdAt)}</p>
                  </div>
                  <div className="shrink-0 text-end">
                    <p className={`text-[15px] font-bold tabular-nums ${isOut(x) ? "text-gray-100" : "text-emerald-400"}`}><bdi dir="ltr">{isOut(x) ? "−" : "+"}{fmtNumber(x.coinAmount.replace("-", ""))}</bdi></p>
                    {x.priceTry && <p className="text-xs text-gray-500">{Number(x.priceTry).toLocaleString("tr-TR")} ₺</p>}
                    {x.status !== "done" && <span className="mt-1 block"><Tag tone={tone}>{t(label)}</Tag></span>}
                  </div>
                </div>
                {x.status === "scheduled" && (
                  <div className="mt-2 flex items-center justify-between gap-3 text-xs text-gray-400">
                    <span>{x.deliverAt && t("Hesaba geçiş: {d}", { d: dateText(x.deliverAt) })}</span>
                    <MiniPill tone="red" disabled={busy} onClick={() => void cancel(x)}>{t("İptal et")}</MiniPill>
                  </div>
                )}
              </div>
            );
          })}
        </Panel>
      )}
      {more && <Pill kind="outline" busy={busy} onClick={() => void next()}>{t("Daha eski işlemler")}</Pill>}
      {confirmNode}
    </Body>
  );
}
