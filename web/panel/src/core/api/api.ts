// TR Live web paneli: sunucu bağlantısı ve oturum.
// Giriş, uygulamadaki hesapla yapılır (kullanıcı adı / telefon + şifre). Sitede hiçbir şifre saklanmaz;
// oturum anahtarları yalnızca bu tarayıcı sekmesinde (sessionStorage) tutulur ve sekme kapanınca silinir.
import { isRtl } from "@/shared/utils/i18n";

export type PanelType = "admin" | "agency" | "dealer" | "host";

export type PanelUser = {
  id: string;
  username?: string;
  displayName?: string;
  publicId?: string | null;
  avatarUrl?: string | null;
  systemRole?: string;
};

export type PanelSession = {
  panel: PanelType;
  token: string;
  refreshToken?: string;
  user: PanelUser;
  agencyId?: string;
  agencyName?: string;
  agencyRole?: "owner" | "assistant";
  dealerId?: string;
  dealerName?: string;
  /** Uygulama içi bayi sayfası: stok alımı bu istemcide gösterilebilir mi (sunucu karar verir). */
  stockPurchase?: boolean;
  /** Alt bayi mi (alt bayinin kendi alt bayisi olmaz). */
  isSub?: boolean;
};

// "same-origin": panel, uygulama sunucusuyla aynı adresten yayınlanır (https://SUNUCU/yonetim); istekler aynı adrese gider.
const RAW_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "https://130-61-222-48.sslip.io";
export const API_BASE = (RAW_BASE === "same-origin" ? "" : RAW_BASE).replace(/\/+$/, "");

const KEY = "trlive.panel.session";
const DEVICE = { name: "TR Live Web Paneli" };

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getSession(panel?: PanelType): PanelSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as PanelSession;
    if (!s?.token || (panel && s.panel !== panel)) return null;
    refreshMediaCookie(s.token); // sayfa yeniden yüklendiğinde çerezin süresi dolmuş olabilir (en fazla 6 saatte bir)
    return s;
  } catch {
    return null;
  }
}

export function saveSession(s: PanelSession) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* gizli sekme vb. */
  }
  refreshMediaCookie(s.token);
}

// Korumalı görseller (hediye, çerçeve, efekt) yalnız oturumla verilir. <img> isteğine başlık eklenemediği için sunucu
// /media yoluna özel, JavaScript'in okuyamadığı 12 saatlik bir çerez verir. Giriş ve token yenilemede (en fazla 6 saatte
// bir) tazelenir; hata görselleri etkilemez, bir sonraki yenilemede tekrar denenir.
let mediaCookieAt = 0;
function refreshMediaCookie(token: string | undefined) {
  if (!token || typeof window === "undefined" || Date.now() - mediaCookieAt < 6 * 3600e3) return;
  mediaCookieAt = Date.now();
  void raw("/api/media/session", { method: "POST", token }).then((r) => { if (!r.ok) mediaCookieAt = 0; }, () => { mediaCookieAt = 0; });
}

export function clearSession() {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* yoksay */
  }
}

// ---------- Uygulama bağlamı (WebView) ----------
// Uygulama sayfayı ?v=2.199.0&ch=play|direct&cc=TR&lang=.. ile açar. Sayfa bunları sunucuya, uygulamanın kendi istekleri gibi
// başlıkla iletir: sunucu Google Play sürümünde hangi bölümlerin gösterileceğine (ör. bayi stok alımı) buna göre karar verir.
const CTX_KEY = "trlive.appctx";
type AppCtx = { ch?: string; cc?: string; lang?: string; v?: string };
function appCtx(): AppCtx {
  if (typeof window === "undefined") return {};
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get("ch")) {
      const c: AppCtx = {
        ch: /^(play|direct)$/.test(q.get("ch") ?? "") ? (q.get("ch") as string) : undefined,
        cc: /^[A-Za-z]{2}$/.test(q.get("cc") ?? "") ? (q.get("cc") as string).toUpperCase() : undefined,
        lang: /^[a-z]{2}$/.test(q.get("lang") ?? "") ? (q.get("lang") as string) : undefined,
        v: /^\d{1,3}(\.\d{1,4}){2}$/.test(q.get("v") ?? "") ? (q.get("v") as string) : undefined,
      };
      window.sessionStorage.setItem(CTX_KEY, JSON.stringify(c));
      return c;
    }
    return JSON.parse(window.sessionStorage.getItem(CTX_KEY) ?? "{}") as AppCtx;
  } catch {
    return {};
  }
}

/** Sayfayı açan uygulama en az bu sürüm mü? Eski sürümlerin bilmediği köprü komutları ("share", "title") buna göre kullanılır. */
export function appAtLeast(min: string): boolean {
  const v = appCtx().v;
  if (!v || !inApp()) return false;
  const a = v.split(".").map(Number);
  const b = min.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

async function raw(
  path: string,
  init: { method?: string; body?: unknown; token?: string; headers?: Record<string, string> } = {}
): Promise<Response> {
  const headers: Record<string, string> = { ...(init.headers ?? {}), "X-Client": "web-panel" };
  const ctx = appCtx();
  if (ctx.ch) headers["X-App-Channel"] = ctx.ch;
  if (ctx.cc) headers["X-Play-Country"] = ctx.cc;
  if (ctx.lang) headers["X-App-Lang"] = ctx.lang;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  return fetch(`${API_BASE}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
}

async function parse(res: Response): Promise<Record<string, unknown>> {
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const msg =
      typeof data?.message === "string"
        ? data.message
        : res.status === 426
          ? "Sunucu güncelleme istiyor."
          : `İstek başarısız (${res.status}).`;
    const code = typeof data?.code === "string" ? data.code : undefined;
    // Paket 1: ayrıcalıklı işlem için iki adımlı doğrulama gerekli → panel kabuğu kurulum kutusunu açar.
    if (code === "mfa_required" && typeof window !== "undefined") window.dispatchEvent(new Event("trlive-mfa-required"));
    throw new ApiError(msg, res.status, code);
  }
  // Sunucu isteği ikinci kez yapmadı, ilk denemenin sonucunu döndürdü (yanıtı yolda kaybolan para işlemi).
  if (res.headers.get("Idempotent-Replay") === "true") return { ...data, replayed: true };
  return data ?? {};
}

let refreshing: Promise<boolean> | null = null;

// ---------- Uygulama içi (WebView) oturumu ----------
// Uygulama sayfayı kendi penceresinde açar; oturum bileti adrese yazılmaz. Sayfa "TRLive" kanalından ister,
// uygulama window.TRLiveAuth.set(token) ile verir (yalnızca aynı sunucudaki sayfaya).
type Bridge = { postMessage: (m: string) => void };
type AuthHook = { set: (token: string) => void };
const w = () => (typeof window === "undefined" ? null : (window as unknown as { TRLive?: Bridge; TRLiveAuth?: AuthHook }));

/** Sayfa uygulamanın içinde mi açıldı? */
export function inApp(): boolean {
  return Boolean(w()?.TRLive);
}

/** Uygulamaya mesaj gönderir (ör. {type:"close"}, {type:"open", screen:"usd_wallet"}). */
export function appMessage(msg: Record<string, unknown>) {
  try {
    w()?.TRLive?.postMessage(JSON.stringify(msg));
  } catch {
    /* uygulama dışında */
  }
}

/** Uygulamadan güncel oturum biletini ister (en çok 8 sn bekler). */
export function bridgeToken(): Promise<string | null> {
  const win = w();
  if (!win?.TRLive) return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    (win as { TRLiveAuth?: AuthHook }).TRLiveAuth = { set: (token: string) => finish(typeof token === "string" && token ? token : null) };
    setTimeout(() => finish(null), 8000);
    appMessage({ type: "getToken" });
  });
}

async function refresh(): Promise<boolean> {
  if (inApp()) {
    const tok = await bridgeToken();
    const cur = getSession();
    if (!tok || !cur) return false;
    saveSession({ ...cur, token: tok });
    return true;
  }
  const s = getSession();
  if (!s?.refreshToken) return false;
  try {
    const res = await raw("/api/auth/refresh", {
      method: "POST",
      body: { refreshToken: s.refreshToken, device: DEVICE },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { token?: string; refreshToken?: string };
    if (!data.token) return false;
    saveSession({ ...s, token: data.token, refreshToken: data.refreshToken ?? s.refreshToken });
    return true;
  } catch {
    return false;
  }
}

/** Oturumlu istek. Erişim anahtarı dolmuşsa bir kez yenilenir; olmazsa oturum kapanır. */
export async function api<T = Record<string, unknown>>(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<T> {
  let s = getSession();
  if (!s) throw new ApiError("Oturum bulunamadı. Lütfen yeniden giriş yapın.", 401);
  let res: Response;
  try {
    res = await raw(path, { ...init, token: s.token });
  } catch {
    throw new ApiError("Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.", 0);
  }
  if (res.status === 401) {
    refreshing ??= refresh().finally(() => {
      refreshing = null;
    });
    if (await refreshing) {
      s = getSession();
      if (s) res = await raw(path, { ...init, token: s.token });
    }
    if (res.status === 401) {
      clearSession();
      if (typeof window !== "undefined") window.dispatchEvent(new Event("trlive-logout"));
    }
  }
  return (await parse(res)) as T;
}

/** Görsel yükleme (png / jpeg / webp): dosya gövdesi olduğu gibi gönderilir, sunucu adresini döner. */
export async function apiUpload(path: string, file: File): Promise<{ url: string }> {
  const s = getSession();
  if (!s) throw new ApiError("Oturum bulunamadı. Lütfen yeniden giriş yapın.", 401);
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new ApiError("Yalnızca PNG, JPEG veya WEBP görsel yüklenebilir.", 400);
  if (file.size > 3 * 1024 * 1024) throw new ApiError("Görsel en fazla 3 MB olabilir.", 400);
  const send = (token: string) =>
    fetch(`${API_BASE}${path}`, {
      method: "PUT",
      headers: { "X-Client": "web-panel", "Content-Type": file.type, Authorization: `Bearer ${token}` },
      body: file,
      cache: "no-store",
    });
  let res: Response;
  try {
    res = await send(s.token);
    if (res.status === 401 && (await refresh())) {
      const fresh = getSession();
      if (fresh) res = await send(fresh.token);
    }
  } catch {
    throw new ApiError("Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.", 0);
  }
  return (await parse(res)) as { url: string };
}

/** Herhangi bir dosyayı (mp4, svga, json, webp, gif, png, zip) olduğu gibi gönderir (POST). En fazla 40 MB. */
export async function apiBinary<T = Record<string, unknown>>(path: string, file: File | Blob, extraHeaders: Record<string, string> = {}): Promise<T> {
  const s = getSession();
  if (!s) throw new ApiError("Oturum bulunamadı. Lütfen yeniden giriş yapın.", 401);
  if (file.size > 40 * 1024 * 1024) throw new ApiError("Dosya en fazla 40 MB olabilir.", 400);
  if (!file.size) throw new ApiError("Dosya boş.", 400);
  const send = (token: string) =>
    fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { ...extraHeaders, "X-Client": "web-panel", "Content-Type": "application/octet-stream", Authorization: `Bearer ${token}` },
      body: file,
      cache: "no-store",
    });
  let res: Response;
  try {
    res = await send(s.token);
    if (res.status === 401 && (await refresh())) {
      const fresh = getSession();
      if (fresh) res = await send(fresh.token);
    }
  } catch {
    throw new ApiError("Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.", 0);
  }
  return (await parse(res)) as T;
}

/** Dosyayı oturumla indirir (ön izleme). */
export async function apiFile(path: string): Promise<Blob> {
  const s = getSession();
  if (!s) throw new ApiError("Oturum bulunamadı. Lütfen yeniden giriş yapın.", 401);
  let res: Response;
  try {
    res = await raw(path, { token: s.token });
    if (res.status === 401 && (await refresh())) res = await raw(path, { token: getSession()?.token });
  } catch {
    throw new ApiError("Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.", 0);
  }
  if (!res.ok) await parse(res);
  return res.blob();
}

/** Uygulama içi sayfa: köprüden alınan biletle oturum kurar. panel "agency" ise ajans bilgisi de eklenir. */
export async function appSession(panel: PanelType): Promise<PanelSession> {
  const tok = await bridgeToken();
  if (!tok) throw new ApiError("Oturum alınamadı. Sayfayı kapatıp yeniden açın.", 401);
  const res = await raw("/api/me", { token: tok });
  const data = (await parse(res)) as { user?: PanelUser & { id: string } };
  if (!data.user) throw new ApiError("Oturum alınamadı.", 401);
  const session: PanelSession = { panel, token: tok, user: data.user };
  saveSession(session);
  if (panel === "dealer") {
    const me = await api<{ dealer?: { id: string; name: string; isSub?: boolean }; stockPurchase?: boolean }>("/api/dealer/me").catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 403) throw new ApiError("Bu hesabın aktif bir bayi hesabı yok.", 403);
      throw e;
    });
    if (!me.dealer) throw new ApiError("Bu hesabın aktif bir bayi hesabı yok.", 403);
    session.dealerId = me.dealer.id;
    session.dealerName = me.dealer.name;
    session.isSub = me.dealer.isSub === true;
    session.stockPurchase = me.stockPurchase === true;
    saveSession(session);
  }
  if (panel === "agency") {
    const me = await api<{
      owned?: { id: string; name: string; status: string } | null;
      assistant?: { agency: { id: string; name: string; status: string } } | null;
    }>("/api/agency-center/me");
    const own = me.owned && me.owned.status !== "pending" ? me.owned : null;
    const a = own ?? me.assistant?.agency ?? null;
    if (!a) throw new ApiError("Bu hesap bir ajansın sahibi ya da asistanı değil.", 403);
    session.agencyId = a.id;
    session.agencyName = a.name;
    session.agencyRole = own ? "owner" : "assistant";
    saveSession(session);
  }
  return session;
}

/** Uygulama hesabıyla giriş + panel yetkisi denetimi. */
export class TotpRequired extends Error {
  constructor() {
    super("Doğrulama kodunu girin.");
    this.name = "TotpRequired";
  }
}

export async function login(panel: PanelType, username: string, password: string, totpCode?: string): Promise<PanelSession> {
  let res: Response;
  try {
    res = await raw("/api/auth/login", {
      method: "POST",
      body: { username: username.trim(), password, device: DEVICE, ...(totpCode ? { totpCode } : {}) },
    });
  } catch {
    throw new ApiError("Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.", 0);
  }
  // Sunucu "şifre doğru, kod eksik" diyor: giriş ekranı kod alanını açar.
  // Bu yanıt yalnızca şifre doğruyken gelir — yanlış şifrede gelseydi, bir hesabın 2FA'sının
  // açık olup olmadığı şifre bilmeden öğrenilebilirdi.
  if (res.status === 401) {
    const body = await res.clone().json().catch(() => null);
    if (body && (body as { code?: string }).code === "totp_required") throw new TotpRequired();
  }
  const data = (await parse(res)) as { token?: string; refreshToken?: string; user?: PanelUser };
  if (!data.token || !data.user) throw new ApiError("Sunucudan beklenen oturum bilgisi gelmedi.", 500);
  const session: PanelSession = { panel, token: data.token, refreshToken: data.refreshToken, user: data.user };
  saveSession(session);
  try {
    if (panel === "admin") {
      const role = data.user.systemRole;
      if (role !== "admin" && role !== "support") {
        throw new ApiError("Bu hesabın yönetim paneline erişim yetkisi yok.", 403);
      }
    } else if (panel === "dealer") {
      const me = await api<{ dealer?: { id: string; name: string } }>("/api/dealer/me").catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 403) throw new ApiError("Bu hesabın aktif bir bayi hesabı yok.", 403);
        throw e;
      });
      if (!me.dealer) throw new ApiError("Bu hesabın aktif bir bayi hesabı yok.", 403);
      session.dealerId = me.dealer.id;
      session.dealerName = me.dealer.name;
      saveSession(session);
    } else {
      const me = await api<{
        owned?: { id: string; name: string; status: string } | null;
        assistant?: { agency: { id: string; name: string; status: string } } | null;
      }>("/api/agency-center/me");
      const own = me.owned && me.owned.status !== "pending" ? me.owned : null;
      const as = me.assistant?.agency ?? null;
      const a = own ?? as;
      if (!a) throw new ApiError("Bu hesap bir ajansın sahibi ya da asistanı değil.", 403);
      session.agencyId = a.id;
      session.agencyName = a.name;
      session.agencyRole = own ? "owner" : "assistant";
      saveSession(session);
    }
  } catch (e) {
    await logout();
    throw e;
  }
  return session;
}

export async function logout() {
  const s = getSession();
  clearSession();
  mediaCookieAt = 0;
  // Token, oturum silinmeden önce alındı: süresi geçmişse çerez en geç 12 saatte kendiliğinden düşer.
  if (s?.token) void raw("/api/media/session", { method: "DELETE", token: s.token }).catch(() => {});
  if (!s) return;
  try {
    await raw("/api/auth/logout", { method: "POST", body: { refreshToken: s.refreshToken }, token: s.token });
  } catch {
    /* çevrimdışı: sunucudaki oturum süresi dolunca kapanır */
  }
}

// ---------- Biçimlendirme ----------

export function fmtNumber(v: unknown): string {
  const s = String(v ?? "0");
  if (!/^-?\d+$/.test(s)) return s;
  const neg = s.startsWith("-");
  const digits = neg ? s.slice(1) : s;
  return (neg ? "-" : "") + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function fmtMoney(cents: unknown, currency = "USD"): string {
  const s = String(cents ?? "0");
  if (!/^-?\d+$/.test(s)) return s;
  const neg = s.startsWith("-");
  const d = (neg ? s.slice(1) : s).padStart(3, "0");
  const whole = d.slice(0, -2).replace(/^0+(?=\d)/, "");
  const sym = currency === "TRY" ? "₺" : currency === "EUR" ? "€" : "$";
  const out = `${neg ? "-" : ""}${sym}${fmtNumber(whole)},${d.slice(-2)}`;
  return isRtl() ? `\u2066${out}\u2069` : out; // Arapça metinde simge ve eksi yer değiştirmesin
}

export function fmtDate(v: unknown, withTime = true): string {
  if (!v) return "—";
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("tr-TR", withTime
    ? { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }
    : { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function fmtDuration(seconds: unknown): string {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h} sa ${m} dk` : `${m} dk`;
}

export function absoluteUrl(url: unknown): string | null {
  // "style:<ad>" kozmetikleri uygulamada kodla çizilir; panelde resim yoktur (yer tutucu gösterilir).
  if (typeof url !== "string" || !url || url.startsWith("style:")) return null;
  return url.startsWith("http") ? url : `${API_BASE}${url}`;
}
