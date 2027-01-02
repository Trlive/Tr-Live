"use client";

import { useState } from "react";
import { ImageOff } from "lucide-react";
import { absoluteUrl, api, fmtDate } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Badge, Card, Empty, ErrorBox, Loading, Notice, PageHeader, StatCard } from "@/shared/components/ui";
import { UserLink } from "@/shared/components/kit";

// Müstehcenlik denetimi (sunucudaki model) çıplaklık şüphesi olan görselleri buraya bırakır; temiz olanlar sorulmadan
// yayına girer. Taranamayanlar arka planda yeniden denenir ve temiz çıkarsa kendiliğinden onaylanır. Açıkça müstehcen olanlar hiç
// saklanmaz; burada yalnız kaydı (kim, ne zaman, puan) görünür.
type Scores = Partial<Record<"porn" | "hentai" | "sexy" | "neutral" | "drawing", number>>;
type Item = {
  id: string;
  purpose: string;
  verdict: "pending" | "rejected" | "approved" | "removed";
  url: string | null;
  scores: Scores | null;
  reason: string | null;
  scanError?: string | null;
  createdAt: string;
  reviewedAt: string | null;
  strikes24h: number;
  user: { id: string; username?: string; displayName?: string } | null;
};
type Res = { counts: { pending: number; rejected24h: number; locked: number }; scanner?: { ok: boolean | null; reason: string | null; detail?: string | null }; items: Item[] };

const TABS: [Item["verdict"], string][] = [
  ["pending", "Bekleyenler"],
  ["rejected", "Reddedilenler"],
  ["approved", "Onaylananlar"],
  ["removed", "Kaldırılanlar"],
];
const PURPOSE: Record<string, string> = {
  avatar: "Profil fotoğrafı",
  avatar_animated: "Hareketli profil",
  cover: "Kapak",
  room_cover: "Oda kapağı",
  room_cover_animated: "Hareketli oda profili",
  room_background: "Oda arka planı",
  post: "Anlar",
  family_logo: "Aile logosu",
  dm: "Mesaj",
};
const pct = (v?: number) => `${Math.round((v ?? 0) * 100)}%`;
const btn = "rounded-lg border px-3 py-1.5 text-sm disabled:opacity-40";

export default function AdminImageReview() {
  const [tab, setTab] = useState<Item["verdict"]>("pending");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const { data, error, loading, reload } = useApi<Res>(`/api/admin/image-review?verdict=${tab}&limit=200`);

  const act = async (id: string, action: "approve" | "remove") => {
    if (action === "remove" && !window.confirm("Fotoğraf silinsin ve kullanıcıya uyarı yazılsın mı?")) return;
    setBusy(id);
    setMsg(null);
    try {
      await api(`/api/admin/image-review/${id}/${action}`, { method: "POST" });
      setMsg({ tone: "ok", text: action === "approve" ? "Onaylandı; fotoğraf herkese görünür." : "Kaldırıldı; kullanıcı uyarıldı." });
      reload();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : "İşlem yapılamadı." });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader
        icon={<ImageOff size={18} />}
        kicker="Destek ve güvenlik"
        title="Fotoğraf İnceleme"
        description="Yüklenen her fotoğraf sunucuda otomatik taranır. Temiz olanlar kendiliğinden onaylanır, açıkça müstehcen olanlar kabul edilmez. Buraya yalnız çıplaklık şüphesi olanlar düşer; siz karar verene kadar onları yalnız sahibi görür. Irkçı ve siyasi içeriği tarayıcı tanıyamaz, onlar kullanıcı şikâyetiyle gelir. 24 saatte 3 kez reddedilen hesap bir gün fotoğraf yükleyemez."
      />
      {data && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <StatCard label="İnceleme bekleyen" value={String(data.counts.pending)} />
          <StatCard label="Son 24 saatte reddedilen" value={String(data.counts.rejected24h)} />
          <StatCard label="Yüklemesi kapalı hesap" value={String(data.counts.locked)} />
        </div>
      )}
      {data?.scanner?.ok === false && (
        <Notice tone="error">
          {data.scanner.reason === "ffmpeg_missing"
            ? "Sunucuda ffmpeg bulunamadı: fotoğraflar şu an TARANMIYOR. Sunucu güncellemesini (update.sh) yeniden çalıştırın."
            : `Fotoğraf tarayıcısı çalışmadı. Bekleyenler dakikada bir yeniden denenir; düzelince temiz olanlar kendiliğinden onaylanır.${data.scanner.detail ? ` Hata: ${data.scanner.detail}` : ""}`}
        </Notice>
      )}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Card
        action={
          <div className="flex flex-wrap gap-2">
            {TABS.map(([v, l]) => (
              <button
                key={v}
                type="button"
                onClick={() => setTab(v)}
                className={`${btn} ${tab === v ? "border-[#8c713d] bg-[#292114] text-[#e5c77e]" : "border-[#30291e] text-gray-400 hover:bg-[#1a1610]"}`}
              >
                {l}
              </button>
            ))}
          </div>
        }
      >
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data &&
          (data.items.length === 0 ? (
            <Empty title={tab === "pending" ? "İnceleme bekleyen fotoğraf yok." : "Kayıt yok."} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {data.items.map((it) => {
                const src = absoluteUrl(it.url);
                const s = it.scores ?? {};
                return (
                  <div key={it.id} className="overflow-hidden rounded-xl border border-[#30291e] bg-[#14110c]">
                    <div className="flex aspect-square items-center justify-center bg-black/40">
                      {src ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={src} alt="" className="h-full w-full object-cover" loading="lazy" />
                      ) : (
                        <span className="px-4 text-center text-xs text-gray-500">{it.verdict === "rejected" ? "Müstehcen görsel saklanmadı" : "Görsel silindi"}</span>
                      )}
                    </div>
                    <div className="space-y-2 p-3 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <UserLink user={it.user} />
                        {it.strikes24h >= 3 ? <Badge tone="red">Yükleme kapalı</Badge> : it.strikes24h > 0 ? <Badge tone="gray">{it.strikes24h} ret/24s</Badge> : null}
                      </div>
                      <div className="text-xs text-gray-500">
                        {PURPOSE[it.purpose] ?? it.purpose} · {fmtDate(it.createdAt)}
                      </div>
                      <div className="flex flex-wrap gap-1 text-xs">
                        <Badge tone={(s.porn ?? 0) >= 0.35 ? "red" : "gray"}>Çıplaklık {pct(s.porn)}</Badge>
                        <Badge tone={(s.hentai ?? 0) >= 0.45 ? "red" : "gray"}>Çizim +18 {pct(s.hentai)}</Badge>
                        <Badge tone={(s.sexy ?? 0) >= 0.85 ? "gold" : "gray"}>Açık giyim {pct(s.sexy)}</Badge>
                        {it.reason === "scan_failed" && <Badge tone="blue">Yeniden taranacak</Badge>}
                        {it.reason === "auto" && <Badge tone="green">Otomatik onaylandı</Badge>}
                      </div>
                      {it.verdict === "pending" && it.scanError && <div className="break-words text-xs text-gray-500">Tarama hatası: {it.scanError}</div>}
                      {it.verdict === "pending" && (
                        <div className="flex gap-2 pt-1">
                          <button type="button" disabled={busy === it.id} onClick={() => act(it.id, "approve")} className={`${btn} flex-1 border-emerald-700/50 text-emerald-300 hover:bg-emerald-900/30`}>
                            Onayla
                          </button>
                          <button type="button" disabled={busy === it.id} onClick={() => act(it.id, "remove")} className={`${btn} flex-1 border-red-700/50 text-red-300 hover:bg-red-900/30`}>
                            Kaldır
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
      </Card>
    </div>
  );
}
