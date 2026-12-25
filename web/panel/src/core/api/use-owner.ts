"use client";

import { useApi } from "./use-api";

/** Giriş yapan yönetici işletme sahibi mi? Yalnız görünüm içindir (düğmeyi göstermemek); yetkiyi her istekte sunucu denetler. */
export function useIsOwner(): boolean {
  return useApi<{ owner?: boolean }>("/api/admin/me/permissions").data?.owner === true;
}
