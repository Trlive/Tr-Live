"use client";

import { ErrorBox } from "@/shared/components/ui";

/** Bir ekran çizilirken hata verirse bütün panel beyaz sayfaya dönmesin: mesaj ve "Tekrar dene" gösterilir. */
export default function PanelError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-2xl p-6">
      <ErrorBox message="Bu ekran açılamadı. Tekrar deneyin; sürerse sayfayı yenileyin." onRetry={reset} />
    </div>
  );
}
