"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Smile } from "lucide-react";
import { api, apiBinary, absoluteUrl } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, inputCls } from "@/shared/components/ui";
import { ActionMsg, Field, btnDangerOutline, btnOk, btnSmall, selectCls, useAction } from "@/shared/components/kit";
import { confirmTyped } from "@/modules/admin/shared/confirm-typed";

type Emoji = { id: number; name: string; url: string; minWip: number; sortOrder: number; isActive: boolean; sizeBytes: number | null };
type Image = { url: string; size: number };

const MAX_BYTES = 1024 * 1024;
const WHO: [number, string][] = [[0, "Herkes"], ...Array.from({ length: 10 }, (_, i): [number, string] => [i + 1, `WIP ${i + 1} ve üstü`]), [11, "Yalnız SWIP"]];
const kb = (b: number | null) => (b === null ? "" : ` · ${Math.max(1, Math.round(b / 1024))} KB`);

/** Emoji, odadaki koltuğun dairesinde nasıl görünecekse öyle. */
function SeatPreview({ url, dim }: { url: string; dim?: boolean }) {
  return (
    <div className={`flex h-20 w-20 shrink-0 items-center justify-center rounded-full ${dim ? "opacity-40" : ""}`} style={{ background: "radial-gradient(circle, #3A2F5C, #1C1630)" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={absoluteUrl(url) ?? ""} alt="" className="h-20 w-20 object-contain" />
    </div>
  );
}

function ImageInput({ value, onChange }: { value: Image | null; onChange: (m: Image | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function pick(f: File | undefined) {
    if (!f) return;
    setErr("");
    // Sunucu da denetler; burada büyük dosya boşuna yüklenmez.
    if (f.size > MAX_BYTES) return setErr("Dosya en fazla 1 MB olabilir. Daha kısa ya da küçük bir GIF/WebP seçin.");
    setBusy(true);
    try {
      const r = await apiBinary<Image>("/api/admin/media?purpose=icon", f);
      onChange({ url: r.url, size: r.size });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Yüklenemedi.");
      onChange(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Field label="Görsel" hint="Hareketli GIF ya da WebP, ya da PNG. Kare ve zemini saydam olsun; en fazla 1 MB.">
      <input type="file" accept=".gif,.webp,.png" disabled={busy} onChange={(e) => pick(e.target.files?.[0])} className="text-sm text-gray-300 file:mr-3 file:rounded-lg file:border-0 file:bg-[#292114] file:px-3 file:py-2 file:text-[#d7b56d]" />
      {busy && <p className="mt-2 text-sm text-gray-400">Yükleniyor…</p>}
      {err && <p className="mt-2 text-sm text-red-300">{err}</p>}
      {value && (
        <div className="mt-3 flex items-center gap-3 text-xs text-gray-400">
          <SeatPreview url={value.url} /> Koltukta böyle görünür{kb(value.size)}
        </div>
      )}
    </Field>
  );
}

function WhoSelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <select className={`${selectCls} w-full`} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {WHO.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

export default function AdminMicEmojis() {
  const { data, error, loading, reload } = useApi<{ emojis: Emoji[]; max: number }>("/api/admin/mic-emojis");
  const list = data?.emojis ?? [];
  return (
    <div>
      <PageHeader
        icon={<Smile size={18} />}
        kicker="Mağaza ve hediye"
        title="Emojiler"
        description="Mikrofondaki kişinin koltuğunda oynayan emojiler. Uygulamayla gelen 48 emojiye ek olarak kendi emojilerinizi buradan eklersiniz; uygulamada “Özel emojiler” bölümünde görünür, uygulama güncellemesi gerekmez."
      />
      <div className="space-y-5">
        <NewEmoji onDone={reload} />
        <Card title="Özel emojiler" subtitle={data ? `${list.length} / ${data.max}` : undefined}>
          {loading && !data && <Loading />}
          {error && <ErrorBox message={error} onRetry={reload} />}
          {data && !list.length && <Empty title="Henüz özel emoji yok" note="Yukarıdan ilk emojinizi ekleyin." />}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.map((e, i) => (
              <EmojiCard key={e.id} e={e} prev={list[i - 1]} next={list[i + 1]} onDone={reload} />
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

function NewEmoji({ onDone }: { onDone: () => void }) {
  const { busy, msg, run } = useAction();
  const [name, setName] = useState("");
  const [who, setWho] = useState(0);
  const [img, setImg] = useState<Image | null>(null);
  const [round, setRound] = useState(0); // eklendikten sonra dosya kutusu boşalsın
  return (
    <Card title="Yeni emoji">
      <div className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <ImageInput key={round} value={img} onChange={setImg} />
          <div className="space-y-4">
            <Field label="Ad">
              <input className={inputCls} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Kim kullanabilir" hint="Yetmeyen kişi emojiyi kilitli görür.">
              <WhoSelect value={who} onChange={setWho} />
            </Field>
          </div>
        </div>
        <ActionMsg msg={msg} />
        <button
          type="button"
          className="gold-button disabled:opacity-60"
          disabled={busy || !name.trim() || !img}
          onClick={() =>
            run("Emoji eklendi.", async () => {
              await api("/api/admin/mic-emojis", { method: "POST", body: { name: name.trim(), imageUrl: img?.url, minWip: who } });
              setName("");
              setWho(0);
              setImg(null);
              setRound((r) => r + 1);
              onDone();
            })
          }
        >
          Ekle
        </button>
      </div>
    </Card>
  );
}

function EmojiCard({ e, prev, next, onDone }: { e: Emoji; prev?: Emoji; next?: Emoji; onDone: () => void }) {
  const { busy, msg, run } = useAction();
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(e.name);
  const [who, setWho] = useState(e.minWip);
  const [img, setImg] = useState<Image | null>(null);
  const patch = (id: number, body: Record<string, unknown>) => api(`/api/admin/mic-emojis/${id}`, { method: "PATCH", body });
  const act = (ok: string, body: Record<string, unknown>) =>
    run(ok, async () => {
      await patch(e.id, body);
      setEdit(false);
      setImg(null);
      onDone();
    });
  const swap = (other: Emoji) =>
    run("Sıra değişti.", async () => {
      await patch(e.id, { sortOrder: other.sortOrder });
      await patch(other.id, { sortOrder: e.sortOrder });
      onDone();
    });
  return (
    <div className="min-w-0 rounded-xl border border-[#30291e] p-3">
      <div className="flex items-center gap-3">
        <SeatPreview url={e.url} dim={!e.isActive} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-white">{e.name}</div>
          <div className="text-xs text-gray-500">
            {WHO.find(([v]) => v === e.minWip)?.[1]}
            {kb(e.sizeBytes)}
          </div>
          <div className="mt-1">
            <Badge tone={e.isActive ? "green" : "gray"}>{e.isActive ? "Açık" : "Kapalı"}</Badge>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <button type="button" aria-label="Yukarı taşı" className={btnSmall} disabled={busy || !prev} onClick={() => prev && swap(prev)}>
            <ArrowUp size={14} />
          </button>
          <button type="button" aria-label="Aşağı taşı" className={btnSmall} disabled={busy || !next} onClick={() => next && swap(next)}>
            <ArrowDown size={14} />
          </button>
        </div>
      </div>
      {edit && (
        <div className="mt-3 space-y-3">
          <Field label="Ad">
            <input className={inputCls} value={name} maxLength={40} onChange={(x) => setName(x.target.value)} />
          </Field>
          <Field label="Kim kullanabilir">
            <WhoSelect value={who} onChange={setWho} />
          </Field>
          <ImageInput value={img} onChange={setImg} />
          <button type="button" className={btnOk} disabled={busy || !name.trim()} onClick={() => act("Kaydedildi.", { name: name.trim(), minWip: who, ...(img ? { imageUrl: img.url } : {}) })}>
            Kaydet
          </button>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btnSmall} onClick={() => setEdit(!edit)}>
          {edit ? "Vazgeç" : "Düzenle"}
        </button>
        <button type="button" className={btnSmall} disabled={busy} onClick={() => act(e.isActive ? "Kapatıldı." : "Açıldı.", { isActive: !e.isActive })}>
          {e.isActive ? "Kapat" : "Aç"}
        </button>
        <button
          type="button"
          className={btnDangerOutline}
          disabled={busy}
          onClick={() =>
            run("Silindi.", async () => {
              if (!confirmTyped(`"${e.name}" emojisi silinecek.`)) return false;
              await api(`/api/admin/mic-emojis/${e.id}`, { method: "DELETE" });
              onDone();
            })
          }
        >
          Sil
        </button>
      </div>
      {msg && (
        <div className="mt-3">
          <ActionMsg msg={msg} />
        </div>
      )}
    </div>
  );
}
