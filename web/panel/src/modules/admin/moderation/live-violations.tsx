"use client";

import { useState } from "react";
import { Siren } from "lucide-react";
import { api, fmtDate } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Badge, Card, Empty, ErrorBox, Loading, Notice, PageHeader, StatCard } from "@/shared/components/ui";
import { UserLink } from "@/shared/components/kit";

// Canlı yayın ihlalleri: görüntülü yayında çıplaklık sunucudaki model tarafından otomatik yakalanır; sigara, alkol,
// uyuşturucu, silah gibi durumlar izleyici şikâyetiyle gelir ve burada karara bağlanır. Ceza merdiveni sunucuda.
type Person = { id: string; username?: string; displayName?: string } | null;
type Item = {
  id: string;
  category: string;
  label?: string;
  source: "ai" | "report" | "moderator";
  points: number;
  action: "warning" | "ban";
  banMinutes: number | null;
  banUntil: string | null;
  note: string | null;
  createdAt: string;
  revokedAt: string | null;
  room: { id: string; name: string } | null;
  user: Person;
  by: Person;
  points30: number;
  liveBannedUntil: string | null;
};
type Report = {
  id: string;
  kind: string;
  reason: string;
  category: string;
  details: string | null;
  createdAt: string;
  room: { id: string; name: string; type: string } | null;
  target: Person;
  reporter: Person;
};
type Res = {
  counts: { banned: number; last24h: number; ai24h: number };
  ladder: { points: string; penalty: string }[];
  categories: { key: string; label: string; points: number }[];
  reports: Report[];
  items: Item[];
};

const SOURCE: Record<Item["source"], string> = { ai: "Yapay zekâ", report: "Şikâyet", moderator: "Yetkili" };
const btn = "rounded-lg border px-3 py-1.5 text-sm disabled:opacity-40";
const input = "rounded-lg border border-[#30291e] bg-[#14110c] px-3 py-1.5 text-sm text-gray-200";
const dur = (m: number | null) => (!m ? "" : m < 1440 ? `${Math.round(m / 60)} saat` : `${Math.round(m / 1440)} gün`);

export default function AdminLiveViolations() {
  const { data, error, loading, reload } = useApi<Res>("/api/admin/live-violations?limit=200");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ userId: "", category: "smoking", note: "" });

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: "ok", text: ok });
      reload();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : "İşlem yapılamadı." });
    } finally {
      setBusy(null);
    }
  };
  const give = (body: Record<string, string>) =>
    api<{ action: string; banMinutes: number | null }>("/api/admin/live-violations", { method: "POST", body: JSON.stringify(body) });

  return (
    <div>
      <PageHeader
        icon={<Siren size={18} />}
        kicker="Destek ve güvenlik"
        title="Yayın İhlalleri"
        description="Görüntülü yayında çıplaklık otomatik yakalanır (iki ayrı karede doğrulanır). Sigara, alkol, uyuşturucu ve silah izleyici şikâyetiyle buraya gelir. Her ihlal puan yazar; son 30 günün puanına göre ceza kendiliğinden uygulanır. Yasaklı kişi dinleyebilir ama mikrofon, kamera ve oda açamaz."
      />
      {data && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <StatCard label="Şu an yayın yasaklı" value={String(data.counts.banned)} />
          <StatCard label="Son 24 saatte ihlal" value={String(data.counts.last24h)} />
          <StatCard label="Yapay zekânın yakaladığı (24 saat)" value={String(data.counts.ai24h)} />
        </div>
      )}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && (
        <div className="space-y-6">
          <Card title="Ceza merdiveni (son 30 gün puanı)">
            <div className="grid gap-2 sm:grid-cols-5">
              {data.ladder.map((l) => (
                <div key={l.points} className="rounded-lg border border-[#30291e] bg-[#14110c] p-3 text-sm">
                  <div className="text-lg font-semibold text-[#e5c77e]">{l.points} puan</div>
                  <div className="text-gray-400">{l.penalty}</div>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-1 text-xs">
              {data.categories.map((c) => (
                <Badge key={c.key} tone={c.points >= 3 ? "red" : c.points === 2 ? "gold" : "gray"}>
                  {c.label}: {c.points}
                </Badge>
              ))}
            </div>
          </Card>

          <Card title={`Bekleyen yayın şikâyetleri (${data.reports.length})`}>
            {data.reports.length === 0 ? (
              <Empty title="Bekleyen şikâyet yok." />
            ) : (
              <div className="space-y-3">
                {data.reports.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-[#30291e] bg-[#14110c] p-3 text-sm">
                    <div className="min-w-[220px] flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <UserLink user={r.target} />
                        {r.room && <span className="text-xs text-gray-500">· {r.room.name}</span>}
                      </div>
                      <div className="text-xs text-gray-500">
                        Şikâyet eden: {r.reporter?.displayName ?? r.reporter?.username ?? "-"} · {fmtDate(r.createdAt)}
                      </div>
                      {r.details && <div className="mt-1 text-gray-300">{r.details}</div>}
                    </div>
                    <select className={input} value={pick[r.id] ?? r.category} onChange={(e) => setPick({ ...pick, [r.id]: e.target.value })}>
                      {data.categories.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy === r.id}
                      onClick={() => run(r.id, () => give({ reportId: r.id, category: pick[r.id] ?? r.category }), "İhlal verildi, şikâyet kapandı.")}
                      className={`${btn} border-red-700/50 text-red-300 hover:bg-red-900/30`}
                    >
                      İhlal ver
                    </button>
                    <button
                      type="button"
                      disabled={busy === r.id}
                      onClick={() => run(r.id, () => api(`/api/admin/live-violations/reports/${r.id}/dismiss`, { method: "POST" }), "Şikâyet reddedildi.")}
                      className={`${btn} border-[#30291e] text-gray-400 hover:bg-[#1a1610]`}
                    >
                      Şikâyeti reddet
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Elle ihlal ver">
            <div className="flex flex-wrap items-center gap-2">
              <input className={`${input} min-w-[280px] flex-1`} placeholder="Kullanıcı kimliği (UUID)" value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value.trim() })} />
              <select className={input} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {data.categories.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input className={`${input} flex-1`} placeholder="Not (isteğe bağlı)" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
              <button
                type="button"
                disabled={!form.userId || busy === "form"}
                onClick={() =>
                  run("form", async () => {
                    await give({ userId: form.userId, category: form.category, ...(form.note ? { note: form.note } : {}) });
                    setForm({ ...form, userId: "", note: "" });
                  }, "İhlal verildi.")
                }
                className={`${btn} border-red-700/50 text-red-300 hover:bg-red-900/30`}
              >
                İhlal ver
              </button>
            </div>
          </Card>

          <Card title="İhlal geçmişi">
            {data.items.length === 0 ? (
              <Empty title="Kayıt yok." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-gray-500">
                    <tr>
                      <th className="p-2">Kullanıcı</th>
                      <th className="p-2">İhlal</th>
                      <th className="p-2">Kaynak</th>
                      <th className="p-2">Ceza</th>
                      <th className="p-2">30 gün puanı</th>
                      <th className="p-2">Tarih</th>
                      <th className="p-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((v) => (
                      <tr key={v.id} className={`border-t border-[#30291e] ${v.revokedAt ? "opacity-50" : ""}`}>
                        <td className="p-2">
                          <UserLink user={v.user} />
                          {v.room && <div className="text-xs text-gray-500">{v.room.name}</div>}
                        </td>
                        <td className="p-2">
                          {v.label ?? v.category}
                          {v.note && <div className="text-xs text-gray-500">{v.note}</div>}
                        </td>
                        <td className="p-2">
                          <Badge tone={v.source === "ai" ? "blue" : "gray"}>{SOURCE[v.source]}</Badge>
                          {v.by && <div className="text-xs text-gray-500">{v.by.displayName ?? v.by.username}</div>}
                        </td>
                        <td className="p-2">
                          {v.revokedAt ? <Badge tone="gray">İptal edildi</Badge> : v.action === "ban" ? <Badge tone="red">{dur(v.banMinutes)} yasak</Badge> : <Badge tone="gold">Uyarı</Badge>}
                          {v.banUntil && !v.revokedAt && <div className="text-xs text-gray-500">{fmtDate(v.banUntil)}&apos;e kadar</div>}
                        </td>
                        <td className="p-2">{v.points30}</td>
                        <td className="p-2 text-xs text-gray-500">{fmtDate(v.createdAt)}</td>
                        <td className="p-2">
                          {!v.revokedAt && (
                            <button
                              type="button"
                              disabled={busy === v.id}
                              onClick={() => {
                                if (!window.confirm("İhlal iptal edilsin mi? (itiraz kabul) Yasak kalan ihlallere göre yeniden hesaplanır.")) return;
                                void run(v.id, () => api(`/api/admin/live-violations/${v.id}/revoke`, { method: "POST" }), "İhlal iptal edildi.");
                              }}
                              className={`${btn} border-[#30291e] text-gray-400 hover:bg-[#1a1610]`}
                            >
                              İptal et
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
