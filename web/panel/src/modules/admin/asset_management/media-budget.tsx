"use client";

import { AppConfig } from "@/modules/admin/settings/settings";
import { isFullAdmin } from "@/shared/components/kit";
import { useRef, useState } from "react";
import { Gauge, Play, Replace, Undo2, Zap } from "lucide-react";
import { api } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Badge, Card, Empty, ErrorBox, Loading, Notice, PageHeader, StatCard, inputCls } from "@/shared/components/ui";
import { ActionMsg, Tabs, btnGhost, btnSmall, useAction } from "@/shared/components/kit";
import { ConfigForm } from "@/modules/admin/settings/config-form";
import { FxPreview, type FxMode } from "./fx-preview";
import { MediaInput, type Media } from "./upload";

type Item = {
  id: string; kind: string | null; cls: string; bytes: number; state: string; names: string[]; uses: string[];
  over: string[]; note: string | null; manual: boolean; failed: boolean; w: number | null; h: number | null; fps: number | null;
  decodedMb: number | null; from: string | null; beforeBytes: number | null; kept: boolean; action: string | null; url: string;
};
type Status = {
  ffmpeg: boolean;
  careLeft: number;
  summary: { files: number; ok: number; over: number; unchecked: number; exempt: number; failed: number; totalBytes: number; savedBytes: number; backupFiles: number; backupBytes: number };
  items: Item[];
  gifts: { id: string; name: string; exempt: boolean }[];
};

const mb = (b?: number | null) => (b == null ? "—" : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);
const clsText: Record<string, string> = { gift: "tam ekran", small: "çerçeve / mik", icon: "küçük resim" };
const doneText: Record<string, string> = { mask: "Onarıldı", restored: "Orijinalinden yenilendi", vap: "Dönüştürüldü", replaced: "Değiştirildi" };

/** Dosyanın uygulamada oynadığı yer (ön izleme için). */
const modeOf = (it: Item): FxMode => (it.cls !== "gift" ? "seat" : it.uses.some((u) => u.startsWith("gifts.")) ? "full" : "entrance");

function stateOf(it: Item): [string, "green" | "red" | "gold" | "gray" | "blue"] {
  if (it.failed) return ["Onarılamadı", "red"];
  switch (it.state) {
    case "ok":
      return [it.kept ? "Geri alındı" : it.from ? doneText[it.action ?? ""] ?? "Küçültüldü" : "Sınır içinde", "green"];
    case "over":
      return [it.manual ? "Elle çözülmeli" : "Sınırı aşıyor", "red"];
    case "exempt":
      return ["Sınır dışı", "gold"];
    case "unsupported":
      return ["Desteklenmiyor", "gray"];
    default:
      return ["Denetlenmedi", "blue"];
  }
}

export default function AdminMediaBudget() {
  const [tab, setTab] = useState<"files" | "exempt" | "limits">("files");
  const st = useApi<Status>("/api/admin/media-budget");
  const s = st.data?.summary;
  return (
    <div>
      <PageHeader
        icon={<Gauge size={18} />}
        kicker="Katalog"
        title="Medya Bütçesi"
        description="Hediye, çerçeve ve efekt dosyaları. Kayıtlı videolar sunucuda kendiliğinden gözden geçirilir: saydamlığı bozuk olan onarılır, fazla küçültülmüş olan yedekteki orijinalinden yenilenir. Sınırı aşan dosya küçültülür. Eskisi hep yedekte kalır."
      />
      {st.data && !st.data.ffmpeg && <Notice tone="error">Sunucuda ffmpeg yok: dosyalar ölçülebilir ama küçültülemez.</Notice>}
      <div className="mb-4 grid gap-3 empty:hidden">
        {st.data && st.data.ffmpeg && st.data.careLeft > 0 && <Notice>Dosyalar arka planda gözden geçiriliyor: {st.data.careLeft} dosya kaldı. Bir şey yapmanız gerekmez.</Notice>}
        {s && s.failed > 0 && <Notice tone="error">{s.failed} dosya onarılamadı; aşağıda en üstte adıyla görünüyor. Orijinalini “Dosyayı değiştir” ile yükleyin: hediyenin adı, fiyatı ve sahipleri aynı kalır.</Notice>}
      </div>
      {s && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Dosya" value={String(s.files)} note={`Toplam ${mb(s.totalBytes)}`} />
          <StatCard label="Sınırı aşan" value={String(s.over)} note={`${s.unchecked} denetlenmedi`} tone={s.over + s.unchecked > 0 ? "red" : "green"} />
          <StatCard label="Kazanılan" value={mb(s.savedBytes)} tone="green" />
          <StatCard label="Yedekler" value={mb(s.backupBytes)} note={`${s.backupFiles} dosya`} tone="blue" />
        </div>
      )}
      <Tabs
        tabs={[
          { key: "files", label: "Dosyalar" },
          { key: "exempt", label: "Sınır dışı hediyeler" },
          { key: "limits", label: "Üst sınırlar" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {st.loading && !st.data && <Loading />}
      {st.error && <ErrorBox message={st.error} onRetry={st.reload} />}
      {st.data && tab === "files" && <Files data={st.data} reload={st.reload} />}
      {st.data && tab === "exempt" && <Exempt data={st.data} reload={st.reload} />}
      {tab === "limits" && (
        <ConfigForm
          title="Üst sınırlar"
          subtitle="Kaydedince tüm dosyalar yeni sınırlara göre yeniden denetlenir."
          onSaved={st.reload}
          fields={[
            { key: "mediaBudgetAuto", label: "Yüklenen dosyayı otomatik sınıra indir", type: "bool" },
            { key: "mediaMp4MaxWidth", label: "Video (mp4): görüntü genişliği", type: "int", suffix: "px" },
            { key: "mediaMp4MaxHeight", label: "Video (mp4): yükseklik", type: "int", suffix: "px" },
            { key: "mediaMp4MaxFps", label: "Video (mp4): en çok kare/sn", type: "int" },
            { key: "mediaMp4MaxKb", label: "Video (mp4): en büyük dosya", type: "int", suffix: "KB" },
            { key: "mediaSvgaMaxKb", label: "SVGA: en büyük dosya", type: "int", suffix: "KB" },
            { key: "mediaSvgaMaxSide", label: "SVGA: görsellerin en uzun kenarı", type: "int", suffix: "px" },
            { key: "mediaSvgaMaxDecodedMb", label: "SVGA: açılınca kaplayacağı bellek", type: "int", suffix: "MB" },
            { key: "mediaImageMaxSide", label: "Webp / gif / png: en uzun kenar", type: "int", suffix: "px" },
            { key: "mediaImageMaxKb", label: "Webp / gif / png: en büyük dosya", type: "int", suffix: "KB" },
            { key: "mediaSmallMaxSide", label: "Çerçeve ve mikte oynayan hediye: en uzun kenar", type: "int", suffix: "px" },
            { key: "mediaIconMaxSide", label: "Hediye küçük resmi: en uzun kenar", type: "int", suffix: "px" },
          ]}
        />
      )}
      {isFullAdmin() && (
        <div className="mt-6">
          <AppConfig only={["Medya deposu (Cloudflare R2)"]} />
        </div>
      )}
    </div>
  );
}

function Files({ data, reload }: { data: Status; reload: () => void }) {
  const { busy, msg, setMsg, run } = useAction();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const stop = useRef(false);
  const [filter, setFilter] = useState<"all" | "failed" | "over" | "fixed">("all");
  const s = data.summary;

  async function runAll() {
    if (running) return;
    setRunning(true);
    stop.current = false;
    setMsg(null);
    let fixed = 0;
    let saved = 0;
    let manual = 0;
    try {
      for (let i = 0; i < 3000 && !stop.current; i++) {
        const r = await api<{ done: boolean; left: number; result: { changed: boolean; beforeBytes?: number; afterBytes?: number; over?: string[] } | null }>(
          "/api/admin/media-budget/run",
          { method: "POST" }
        );
        if (r.done) break;
        if (r.result?.changed) {
          fixed++;
          saved += (r.result.beforeBytes ?? 0) - (r.result.afterBytes ?? 0);
        } else if (r.result?.over?.length) manual++;
        setProgress(`Kalan ${r.left} · düzeltilen ${fixed}${saved > 0 ? ` · kazanılan ${mb(saved)}` : ""}`);
      }
      setMsg({ tone: "ok", text: `${fixed} dosya düzeltildi${saved > 0 ? `, ${mb(saved)} kazanıldı` : ""}${manual ? ` · ${manual} dosya elle çözülmeli` : ""}.` });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : "İşlem durdu." });
    } finally {
      setRunning(false);
      setProgress("");
      reload();
    }
  }

  const items = data.items.filter((it) =>
    filter === "all" ? true : filter === "failed" ? it.failed : filter === "over" ? it.state === "over" || it.state === "unchecked" : !!it.from
  );
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="gold-button inline-flex items-center gap-2" onClick={() => (running ? (stop.current = true) : runAll())} disabled={!data.ffmpeg && !running}>
            <Zap size={16} />
            {running ? "Durdur" : s.over + s.unchecked > 0 ? "Hepsini şimdi gözden geçir" : "Yeniden kontrol et"}
          </button>
          {s.backupFiles > 0 && (
            <button
              type="button"
              className={btnGhost}
              disabled={busy || running}
              onClick={() =>
                run("Kullanılmayan yedekler silindi.", async () => {
                  if (!window.confirm(`${s.backupFiles} yedek dosya (${mb(s.backupBytes)}) silinecek; silinen yedekler geri alınamaz. Hâlâ bir yerde kullanılan yedekler korunur.`)) return false;
                  await api("/api/admin/media-budget/cleanup", { method: "POST" });
                  reload();
                })
              }
            >
              Yedekleri temizle
            </button>
          )}
          <select className={inputCls + " w-auto"} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
            <option value="all">Tüm dosyalar</option>
            <option value="failed">Onarılamayanlar</option>
            <option value="over">Sınırı aşan / denetlenmeyen</option>
            <option value="fixed">Onarılan / küçültülenler</option>
          </select>
        </div>
        {progress && <p className="mt-3 text-sm text-gray-400">{progress}</p>}
        <div className="mt-3">
          <ActionMsg msg={msg} />
        </div>
      </Card>
      <Card title={`Dosyalar (${items.length})`} subtitle="Büyükten küçüğe">
        {items.length === 0 ? (
          <Empty title="Dosya yok." />
        ) : (
          <div className="space-y-2">
            {items.map((it) => (
              <FileRow key={it.id} it={it} disabled={running} reload={reload} />
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function FileRow({ it, disabled, reload }: { it: Item; disabled: boolean; reload: () => void }) {
  const { busy, msg, run } = useAction();
  const [open, setOpen] = useState<"" | "show" | "replace">("");
  const [file, setFile] = useState<Media | null>(null);
  const [label, tone] = stateOf(it);
  const meta = [
    (it.kind ?? "?").toUpperCase(),
    clsText[it.cls] ?? it.cls,
    mb(it.bytes) + (it.from && it.beforeBytes ? ` (önceden ${mb(it.beforeBytes)})` : ""),
    it.w ? `${it.w}×${it.h ?? "?"}` : "",
    it.fps ? `${Math.round(it.fps)} kare/sn` : "",
    it.decodedMb != null ? `bellek ${it.decodedMb} MB` : "",
  ].filter(Boolean);
  return (
    <div className="rounded-xl border border-[#30291e] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 truncate font-medium text-white">{it.names.join(", ") || "—"}</div>
        <Badge tone={tone}>{label}</Badge>
      </div>
      <div className="mt-1 text-xs text-gray-500">{meta.join(" · ")}</div>
      {it.over.map((o) => (
        <div key={o} className="text-xs text-red-300">
          • {o}
        </div>
      ))}
      {it.note && (it.failed || (!it.over.length && (it.state !== "ok" || it.from))) && <div className={`text-xs ${it.failed ? "text-red-300" : "text-gray-500"}`}>{it.note}</div>}
      {(it.cls !== "icon" || it.from || it.state === "over" || it.state === "unchecked") && (
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          {it.cls !== "icon" && (
            <button type="button" className={btnSmall} onClick={() => setOpen(open === "show" ? "" : "show")}>
              <Play size={13} /> {open === "show" ? "Kapat" : "Göster"}
            </button>
          )}
          {it.cls !== "icon" && (
            <button type="button" className={btnSmall} disabled={busy || disabled} onClick={() => setOpen(open === "replace" ? "" : "replace")}>
              <Replace size={13} /> Dosyayı değiştir
            </button>
          )}
          {it.from && (it.state === "ok" || it.failed) && (
            <button
              type="button"
              className={btnSmall}
              disabled={busy || disabled}
              onClick={() =>
                run("Önceki dosyaya dönüldü.", async () => {
                  if (!window.confirm("Önceki dosyaya dönülsün mü?")) return false;
                  await api(`/api/admin/media-budget/revert/${it.id}`, { method: "POST" });
                  reload();
                })
              }
            >
              <Undo2 size={13} /> Geri al
            </button>
          )}
          {(it.state === "over" || it.state === "unchecked" || it.failed) && (
            <button
              type="button"
              className={btnSmall}
              disabled={busy || disabled}
              onClick={() =>
                run("İşlendi.", async () => {
                  const r = await api<{ note?: string; changed?: boolean }>(`/api/admin/media-budget/optimize/${it.id}`, { method: "POST" });
                  reload();
                  if (!r.changed && r.note) throw new Error(r.note);
                })
              }
            >
              <Zap size={13} /> {it.state === "over" && !it.failed ? "Şimdi küçült" : "Şimdi gözden geçir"}
            </button>
          )}
        </div>
      )}
      {open === "show" && <FxPreview url={it.url} mode={modeOf(it)} />}
      {open === "replace" && (
        <div className="mt-3 rounded-xl border border-[#30291e] p-3">
          <MediaInput label="Yeni dosya" purpose={it.cls === "small" ? "seat" : "gift"} preview={modeOf(it)} value={file} onChange={setFile} />
          {file && (
            <button
              type="button"
              className="gold-button mt-3"
              disabled={busy || disabled}
              onClick={() =>
                run("Dosya değiştirildi.", async () => {
                  await api(`/api/admin/media-budget/replace/${it.id}`, { method: "POST", body: { url: file.url } });
                  reload();
                })
              }
            >
              Bu dosyayı kullan
            </button>
          )}
        </div>
      )}
      <ActionMsg msg={msg} />
    </div>
  );
}

function Exempt({ data, reload }: { data: Status; reload: () => void }) {
  const { busy, msg, run } = useAction();
  const [q, setQ] = useState("");
  const list = data.gifts.filter((g) => !q.trim() || g.name.toLocaleLowerCase("tr-TR").includes(q.trim().toLocaleLowerCase("tr-TR")));
  return (
    <Card title="Sınır dışı hediyeler" subtitle="İşaretli hediyelerin dosyası küçültülmez (ör. kral, kraliçe, çift hediyeleri).">
      <input className={`${inputCls} mb-4`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hediye ara" />
      <ActionMsg msg={msg} />
      <div className="grid gap-2 md:grid-cols-2">
        {list.map((g) => (
          <label key={g.id} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#262117] bg-[#141210] px-4 py-3">
            <span className="text-sm text-gray-200">{g.name}</span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#d7b56d]"
              checked={g.exempt}
              disabled={busy}
              onChange={(e) =>
                run(e.target.checked ? `${g.name} sınır dışı.` : `${g.name} sınıra dahil.`, async () => {
                  await api("/api/admin/media-budget/exempt", { method: "POST", body: { giftId: g.id, exempt: e.target.checked } });
                  reload();
                })
              }
            />
          </label>
        ))}
      </div>
    </Card>
  );
}
