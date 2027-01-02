"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Check, Loader2, Search, X } from "lucide-react";
import { api } from "@/core/api/api";
import { Avatar } from "@/modules/admin/users/user-picker";
import { Msg } from "@/shared/mobile/parts";
import { center } from "@/modules/agency/center/types";
import type { Member } from "@/modules/agency/shell/common";
import { t } from "@/shared/utils/i18n";

/** Kişi: fotoğraf, ad, numara; sağda durum. */
export function Person({ m, right, sub }: { m: Member; right?: ReactNode; sub?: ReactNode }) {
  const name = m.displayName || m.username || "—";
  return (
    <div className="flex items-center gap-3">
      <Avatar url={m.avatarUrl} name={name} size={44} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold">{name}</p>
        <p dir="auto" className="truncate text-xs text-gray-500 rtl:text-right">{sub ?? `ID:${m.publicId ?? "—"}`}</p>
      </div>
      {right}
    </div>
  );
}

export const fieldCls = "w-full border-0 border-b border-[#3a3121] bg-transparent px-0 py-2.5 text-base text-white outline-none placeholder:text-gray-600 focus:border-[#f2b92a]";

/** Arama sonucu (backend findPeople): kişinin bu ajanstaki durumu birlikte gelir. */
export type Found = Member & { exact: boolean; self: boolean; host: "mine" | "other" | "suspended" | null; invited: boolean; packed: boolean };

/**
 * Ara: isim ya da TR Live ID yazılır, kişi fotoğrafıyla çıkar, dokunup seçilir. max > 1 ise birden çok kişi seçilir ve virgülle
 * ayrılmış ID'ler birlikte aranır. Tam yazılan ID'nin sahibi kendiliğinden seçilir. blocked: seçilemeyen kişinin nedeni.
 */
export function PersonSearch({ picked, onChange, blocked, max = 1, disabled = false }: {
  picked: Found[]; onChange: (p: Found[]) => void; blocked: (p: Found) => string | null; max?: number; disabled?: boolean;
}) {
  const field = useId();
  const many = max > 1;
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ people: Found[]; missing: string[] } | null>(null);
  const [error, setError] = useState("");
  const seq = useRef(0); // yazı değişince önceki aramanın geç gelen yanıtı ekrana gelmesin
  const has = (p: Found) => picked.some((x) => x.id === p.id);
  const full = many && picked.length >= max;

  const clear = () => {
    seq.current += 1;
    setBusy(false);
    setFound(null);
    setError("");
  };

  async function find() {
    const text = q.trim();
    if (text.length < 2) return;
    const my = ++seq.current;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ people: Found[]; missing: string[] }>(`${center("/people")}?q=${encodeURIComponent(text)}`);
      if (seq.current !== my) return;
      const sure = r.people.filter((p) => p.exact && !blocked(p) && !has(p));
      if (sure.length && many) onChange([...picked, ...sure].slice(0, max));
      if (sure.length === 1 && !many) {
        onChange(sure);
        setQ("");
        setFound(null);
        return;
      }
      setFound(r);
    } catch (e) {
      if (seq.current !== my) return;
      setFound(null);
      setError(e instanceof Error ? e.message : t("İşlem başarısız."));
    } finally {
      if (seq.current === my) setBusy(false);
    }
  }

  function toggle(p: Found) {
    if (has(p)) return onChange(picked.filter((x) => x.id !== p.id));
    if (many) return onChange([...picked, p]);
    onChange([p]);
    setQ("");
    clear();
  }

  // Tek kişi seçiliyken kutu yerine seçilen kişi durur.
  if (!many && picked[0]) {
    return (
      <div className="rounded-2xl border border-[#f2b92a]/50 bg-[#1d180f] p-3">
        <Person
          m={picked[0]}
          right={
            <button type="button" aria-label={t("Kaldır")} disabled={disabled} onClick={() => onChange([])} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-gray-400 active:bg-[#2a2317]">
              <X size={20} />
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void find();
        }}
      >
        <label htmlFor={field} className="block text-[15px] text-gray-300">{t("İsim veya TR Live ID")}</label>
        <div className="mt-2 flex gap-2">
          <input
            id={field}
            type="text"
            enterKeyHint="search"
            autoComplete="off"
            autoCapitalize="none"
            dir="auto"
            maxLength={many ? 440 : 50}
            value={q}
            disabled={disabled}
            onChange={(e) => {
              setQ(e.target.value);
              clear();
            }}
            placeholder={t("İsim ya da ID yazın")}
            className="min-h-12 min-w-0 flex-1 rounded-full border border-[#3a3121] bg-[#0f0d08] px-4 text-base text-white outline-none placeholder:text-gray-600 focus:border-[#f2b92a]"
          />
          <button
            type="submit"
            disabled={disabled || busy || q.trim().length < 2}
            className="flex min-h-12 shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-[#ffdc80] via-[#f2b92a] to-[#dd9d17] px-5 text-[15px] font-bold text-[#1a1204] disabled:bg-none disabled:bg-[#2a2419] disabled:text-[#857a66]"
          >
            {busy ? <Loader2 size={17} className="animate-spin" /> : <Search size={17} strokeWidth={2.6} />} {t("Ara")}
          </button>
        </div>
      </form>
      {many && <p className="mt-2 text-xs text-gray-500">{t('Birden çok kişi için ID\'leri "," veya ";" ile ayırabilirsiniz.')}</p>}
      {error && <div className="mt-3"><Msg msg={{ tone: "error", text: error }} /></div>}
      {found && (
        <div className="mt-3" aria-live="polite">
          {found.people.length === 0 && found.missing.length === 0 && <p className="py-3 text-center text-sm text-gray-500">{t("Bu isim ya da ID ile kimse bulunamadı.")}</p>}
          {found.people.map((p) => {
            const why = blocked(p);
            const on = has(p);
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                disabled={disabled || Boolean(why) || (full && !on)}
                onClick={() => toggle(p)}
                className="block w-full border-b border-[#231d13] py-2.5 text-start last:border-0 disabled:opacity-60"
              >
                <Person
                  m={p}
                  right={why
                    ? <span className="max-w-[40%] shrink-0 text-end text-xs text-gray-400">{why}</span>
                    : (
                      <span className={`flex min-h-9 shrink-0 items-center gap-1 rounded-full px-4 text-[13px] font-semibold ${on ? "border border-emerald-500/50 text-emerald-300" : "bg-[#f2b92a] text-[#1a1204]"}`}>
                        {on && <Check size={14} strokeWidth={3} />} {on ? t("Seçildi") : t("Seç")}
                      </span>
                    )}
                />
              </button>
            );
          })}
          {found.missing.length > 0 && (
            <p className="mt-2 rounded-xl bg-red-500/10 px-3 py-2.5 text-[13px] leading-5 text-red-300">{t("Bulunamayan ID")}: <span dir="ltr">{found.missing.join(", ")}</span></p>
          )}
        </div>
      )}
      {many && picked.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-sm font-semibold text-gray-200">{t("Seçilenler")} ({picked.length}{full ? ` / ${max}` : ""})</p>
          <ul className="flex flex-wrap gap-2">
            {picked.map((p) => {
              const name = p.displayName || p.username || "—";
              return (
                <li key={p.id} className="flex max-w-full items-center gap-2 rounded-full border border-[#3a3121] bg-[#1d180f] ps-1">
                  <Avatar url={p.avatarUrl} name={name} size={30} />
                  <span className="max-w-[9rem] truncate text-[13px] text-white">{name}</span>
                  <button type="button" aria-label={`${t("Kaldır")}: ${name}`} disabled={disabled} onClick={() => toggle(p)} className="grid h-10 w-9 place-items-center rounded-full text-gray-400 active:text-white"><X size={16} /></button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
