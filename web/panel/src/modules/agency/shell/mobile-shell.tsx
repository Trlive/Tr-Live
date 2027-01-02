"use client";

import { useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { appAtLeast, type PanelSession, type PanelType } from "@/core/api/api";
import { SessionGate } from "@/shared/mobile/session";
import { t } from "@/shared/utils/i18n";

export type MTab = { key: string; label: string; render: () => ReactNode; hidden?: boolean };

/**
 * Sekmeli uygulama içi sayfa (Yayıncı Merkezi): üstte kaydırılabilir sekmeler. Sekme seçimi adreste (#sekme) tutulur;
 * yenilemede aynı sekme açılır.
 */
export default function MobileShell({ panel, tabs }: { panel: PanelType; tabs: (s: PanelSession) => MTab[] }) {
  return <SessionGate panel={panel}>{(s) => <Tabs list={tabs(s).filter((x) => !x.hidden)} />}</SessionGate>;
}

function Tabs({ list }: { list: MTab[] }) {
  const [tab, setTab] = useState(() => window.location.hash.replace("#", "")); // yalnız tarayıcıda, oturumdan sonra çizilir
  const [nonce, setNonce] = useState(0);
  const active = list.find((x) => x.key === tab) ?? list[0];
  return (
    <div className="min-h-screen bg-[#0b0906] pb-10 text-white">
      {list.length > 1 && (
        <nav className="sticky top-0 z-20 flex gap-1.5 overflow-x-auto border-b border-[#292319] bg-[#0b0906]/95 px-3 py-2.5 backdrop-blur" role="tablist">
          {list.map((x) => (
            <button
              key={x.key}
              type="button"
              role="tab"
              aria-selected={active.key === x.key}
              onClick={() => {
                setTab(x.key);
                history.replaceState(null, "", `#${x.key}`);
                window.scrollTo(0, 0);
              }}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-semibold transition ${
                active.key === x.key ? "bg-[#f2b92a] text-[#0b0906]" : "border border-[#30291e] text-gray-300"
              }`}
            >
              {x.label}
            </button>
          ))}
          {/* Yeni uygulamada yenileme üst çubuktadır. */}
          {!appAtLeast("2.199.0") && (
            <button type="button" aria-label={t("Yenile")} onClick={() => setNonce((n) => n + 1)} className="ms-auto shrink-0 rounded-full border border-[#30291e] px-2.5 text-gray-400">
              <RefreshCw size={14} />
            </button>
          )}
        </nav>
      )}
      <main key={`${active.key}-${nonce}`} className="space-y-4 px-3 pt-4">
        {active.render()}
      </main>
    </div>
  );
}
