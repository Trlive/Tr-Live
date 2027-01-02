"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { appSession, inApp, type PanelSession, type PanelType } from "@/core/api/api";
import { isRtl, lang, t } from "@/shared/utils/i18n";

/**
 * Uygulama içi (WebView) sayfaların girişi: oturumu uygulamadan alır, dili ve yönü (Arapça sağdan sola) ayarlar.
 * Oturum gelene kadar bekleme simgesi (yazısız: hazır sayfa her dilde aynı), alınamazsa nedeni ve "Tekrar dene" gösterilir.
 */
export function SessionGate({ panel, children }: { panel: PanelType; children: (s: PanelSession) => ReactNode }) {
  const [session, setSession] = useState<PanelSession | null>(null);
  const [error, setError] = useState("");

  const start = useCallback(() => {
    setError("");
    setSession(null);
    if (!inApp()) {
      setError(t("Bu sayfa TR Live uygulamasının içinde açılır."));
      return;
    }
    appSession(panel)
      .then(setSession)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : t("Oturum alınamadı.")));
  }, [panel]);

  useEffect(() => {
    document.documentElement.lang = lang();
    document.documentElement.dir = isRtl() ? "rtl" : "ltr";
    start();
    const onLogout = () => start();
    window.addEventListener("trlive-logout", onLogout);
    return () => window.removeEventListener("trlive-logout", onLogout);
  }, [start]);

  if (session) return <>{children(session)}</>;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#0b0906] px-6 text-center text-sm text-gray-400">
      {error ? (
        <>
          <p className="text-red-300">{error}</p>
          {inApp() && (
            <button type="button" onClick={start} className="gold-button inline-flex items-center gap-2 px-5">
              <RefreshCw size={15} /> {t("Tekrar dene")}
            </button>
          )}
        </>
      ) : (
        <Loader2 size={26} className="animate-spin text-[#f2b92a]" />
      )}
    </div>
  );
}
