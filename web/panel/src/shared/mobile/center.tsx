"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { appAtLeast, appMessage, type PanelSession, type PanelType } from "@/core/api/api";
import { SessionGate } from "@/shared/mobile/session";
import { t } from "@/shared/utils/i18n";

/** Uygulamanın pencere başlığını değiştirebildiği ilk sürüm. Eski sürümlerde alt sayfanın başlığı sayfanın içinde çizilir. */
const NATIVE_TITLE = "2.199.0";

export type CenterPage = { title: string; render: (param: string) => ReactNode; hidden?: boolean };
type Nav = {
  /** Alt sayfayı açar ("hosts" ya da süzgeçli "hosts:risk"). Telefonun geri tuşu bir önceki sayfaya döner. */
  go: (to: string) => void;
  back: () => void;
};
const NavCtx = createContext<Nav>({ go: () => undefined, back: () => undefined });
export const useNav = () => useContext(NavCtx);

const HOME = "home";
const read = () => decodeURIComponent(window.location.hash.replace("#", "")) || HOME;
const depth = () => Number((window.history.state as { trDepth?: number } | null)?.trDepth ?? 0);

/**
 * Merkez sayfalarının çerçevesi (Ajans, Davet, Bayi): bir ana ekran ve ondan açılan alt sayfalar.
 *
 * Açık sayfa adreste (#sayfa) durur ve her alt sayfa tarayıcı geçmişine eklenir: telefonun geri tuşu uygulamada
 * önce bu geçmişte geri gider, ana ekrandayken pencereyi kapatır. Geri dönülünce ana ekran kaldığı yerden görünür.
 */
export default function Center({
  panel,
  pages,
  alias = {},
  tone = "bg-[#0b0906]",
}: {
  panel: PanelType;
  pages: (s: PanelSession) => Record<string, CenterPage>;
  /** Eski bağlantılar: önceki sürümlerin sekme adları → bugünkü sayfa. */
  alias?: Record<string, string>;
  tone?: string;
}) {
  return (
    <SessionGate panel={panel}>
      {(s) => <Stack pages={pages(s)} alias={alias} tone={tone} />}
    </SessionGate>
  );
}

function Stack({ pages, alias, tone }: { pages: Record<string, CenterPage>; alias: Record<string, string>; tone: string }) {
  const [route, setRoute] = useState(read); // yalnız tarayıcıda, oturum alındıktan sonra çizilir
  const scrolls = useRef(new Map<string, number>());
  const target = useRef<number | null>(null);

  const show = useCallback((to: string, top: number) => {
    target.current = top;
    setRoute(to);
  }, []);

  useEffect(() => {
    const onPop = () => {
      const to = read();
      show(to, scrolls.current.get(to) ?? 0);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [show]);

  useLayoutEffect(() => {
    if (target.current === null) return;
    window.scrollTo({ top: target.current, behavior: "instant" });
    target.current = null;
  }, [route]);

  const nav = useMemo<Nav>(() => ({
    go: (to) => {
      scrolls.current.set(read(), window.scrollY);
      window.history.pushState({ trDepth: depth() + 1 }, "", `#${to}`);
      show(to, 0);
    },
    back: () => {
      if (depth() > 0) {
        window.history.back();
        return;
      }
      // Alt sayfa doğrudan açılmış (bildirim bağlantısı): altında geçmiş yok, ana ekrana dönülür.
      window.history.replaceState(null, "", `#${HOME}`);
      show(HOME, 0);
    },
  }), [show]);

  const at = route.indexOf(":");
  const raw = at < 0 ? route : route.slice(0, at);
  const param = at < 0 ? "" : route.slice(at + 1);
  const key = alias[raw] ?? raw;
  const found = pages[key] && !pages[key].hidden ? key : HOME;
  const page = pages[found];
  const sub = found !== HOME;
  const native = appAtLeast(NATIVE_TITLE);

  useEffect(() => {
    if (!native) return;
    const send = () => appMessage({ type: "title", text: page.title, sub });
    send();
    // Geri tuşuyla başka bir merkezden dönülüp sayfa bellekten açılırsa ad yeniden bildirilir.
    const onShow = (e: PageTransitionEvent) => e.persisted && send();
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [native, page.title, sub]);

  return (
    <NavCtx.Provider value={nav}>
      <div className={`min-h-screen text-white ${tone}`}>
        {sub && !native && (
          <header className="sticky top-0 z-30 flex h-12 items-center gap-1 border-b border-[#292319] bg-[#0b0906]/95 px-1 backdrop-blur">
            <button type="button" aria-label={t("Geri")} onClick={nav.back} className="grid h-11 w-11 place-items-center text-white">
              <ChevronLeft size={24} className="rtl:rotate-180" />
            </button>
            <h1 className="truncate text-[17px] font-bold">{page.title}</h1>
          </header>
        )}
        <div key={`${found}:${param}`}>{page.render(param)}</div>
      </div>
    </NavCtx.Provider>
  );
}
