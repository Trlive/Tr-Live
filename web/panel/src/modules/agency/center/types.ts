import { currentAgency, type Member, type Period } from "@/modules/agency/shell/common";

// Ajans Merkezi yanıtları (backend/src/modules/agencies/agency_center.routes.js).

export type Home = {
  role: "owner" | "assistant" | "admin";
  agency: {
    id: string; name: string; logoUrl?: string | null; status: string; agencyCode?: string | null; createdAt: string;
    announcement?: string | null; announcementAt?: string | null; assistantsCanAnnounce?: boolean; owner?: Member | null; broadcasterCount?: number;
  };
  period: Period;
  currency: string;
  earnings: {
    monthCents?: string; todayCents?: string; yesterdayCents?: string; assistantCents?: string; ownerCents?: string; ownerYesterdayCents?: string;
    myCents?: string; myBaseCents?: string; myHosts?: number; shareBps?: number;
  };
  stats: {
    monthDiamonds: string; lastSameDiamonds: string; lastMonthDiamonds: string; changePct: number | null;
    broadcasters: number; activeToday: number; liveNow: number; newThisMonth: number; dropped: number; behindDays: number;
    salaryCents: string | null; qualified: number; minDays: number | null; commissionBps: number | null;
  };
  /** enabled = false: ajans seviyeleri kapalı (panel ayarı); sayfalar seviye bölümünü göstermez. */
  grade: { enabled: boolean; name: string | null; min: string; next: { name: string; min: string; remaining: string } | null; grades: { name: string; min: string }[] };
  rank: { rank: number | null; total: number; gapToPrev: string | null; gapNeeded: string | null };
  tasks: { key: string; title: string; value: number; target: number; reward?: Reward | null }[];
  pendingTransfers: number;
  pendingInvites: number;
  assistantCount: number;
  maxAssistants: number;
};

/** Görev ödülü: süreli süs eşyaları (Coin içermez). ready: hedef tamam, henüz alınmadı. */
export type Reward = { days: number; items: { name: string; category: string }[]; claimed: boolean; ready: boolean };

export type Host = Member & {
  joinedAt?: string | null; liveNow: boolean; invitedBy?: { id: string; displayName?: string } | null;
  seconds: number; todaySeconds: number; validDays: number; diamonds: string; agencyDiamonds: string; changePct: number | null;
  level: number | null; salaryCents: string; agencyCents: string; dropped: boolean; behindDays: boolean; isNew: boolean;
  next: { level: number; remaining: string } | null;
};
export type Hosts = { role: string; period: Period; currency: string; requirements: { validDayMinutes: number; minDays: number | null }; hosts: Host[] };

export type Assistants = {
  currency: string; maxAssistants: number; maxShareBps: number; inviteDays: number;
  active: { id: string; user: Member; shareBps: number; since: string | null; hosts: number; baseCents: string; amountCents: string }[];
  pending: { id: string; user: Member; shareBps: number; createdAt: string; expiresAt: string }[];
  history: { id: string; user: Member; shareBps: number; status: string; createdAt: string; respondedAt?: string | null; endedAt?: string | null }[];
};

/** Oturumdaki ajansın uç adresi. */
export const center = (path: string) => `/api/agency-center/${currentAgency().id}${path}`;
export const isOwner = () => currentAgency().role === "owner";

/** Dönem anahtarı "2026-12" → "2026/12" (örnekteki gösterim). */
export const monthLabel = (key: string) => key.replace("-", "/");

/** UTC tarih saat: 2027-01-01 19:18:11(utc+0) */
export function utc(v?: string | null) {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "—" : `${d.toISOString().slice(0, 19).replace("T", " ")}(utc+0)`;
}

/** Yüzde farkı: "+%12,5" · "−%73,13" · geçmiş yoksa "—". */
export function change(now: string, before: string): { text: string; tone: string } {
  const a = BigInt(now || "0");
  const b = BigInt(before || "0");
  if (b <= BigInt(0)) return { text: "—", tone: "text-gray-400" };
  const bps = Number(((a - b) * BigInt(10000)) / b);
  const abs = (Math.abs(bps) / 100).toLocaleString("tr-TR", { maximumFractionDigits: 2 });
  return bps < 0 ? { text: `−%${abs}`, tone: "text-red-400" } : { text: `+%${abs}`, tone: "text-emerald-400" };
}

export const pct = (bps: number) => `%${(bps / 100).toLocaleString("tr-TR", { maximumFractionDigits: 2 })}`;
