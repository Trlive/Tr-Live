"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/core/api/api";
import { t } from "@/shared/utils/i18n";

// Son görülen yanıtlar (yalnız bu sayfa açıkken, bellekte). Alt sayfadan geri dönülünce ekran boşalmadan eski veriyle
// açılır, yenisi gelince değişir. Oturum değişirse sayfa zaten baştan yüklenir.
const cache = new Map<string, unknown>();
const seen = <T,>(path: string | null) => (path ? ((cache.get(path) as T | undefined) ?? null) : null);

/** Sayfa verisi: önce son görülen yanıt, arkasından güncel yanıt. path null ise istek yapılmaz. */
export function useData<T>(path: string | null) {
  const [got, setGot] = useState<{ path: string | null; data: T | null; error: string; loading: boolean }>({ path: null, data: null, error: "", loading: false });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) return;
    let alive = true;
    setGot((s) => ({ path, data: s.path === path ? s.data : seen<T>(path), error: "", loading: true }));
    api<T>(path)
      .then((d) => {
        if (!alive) return;
        cache.set(path, d);
        setGot({ path, data: d, error: "", loading: false });
      })
      .catch((e: unknown) => {
        if (alive) setGot((s) => ({ ...s, error: e instanceof Error ? e.message : t("Veri alınamadı."), loading: false }));
      });
    return () => {
      alive = false;
    };
  }, [path, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  // İlk çizimde (istek henüz başlamadan) ve sayfa değişirken de doğru veri gösterilir.
  if (got.path !== path) return { data: seen<T>(path), error: "", loading: Boolean(path), reload };
  return { data: got.data, error: got.error, loading: got.loading, reload };
}
