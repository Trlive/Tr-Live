"use client";

import { PayTables, type PayLevel } from "@/modules/admin/games/pay-tables";
import { useEffect, useState } from "react";
import { Save, Settings } from "lucide-react";
import SalaryWeights from "@/modules/admin/settings/salary-weights";
import { api, API_BASE, fmtNumber, getSession } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Card, ErrorBox, Loading, PageHeader, inputCls } from "@/shared/components/ui";
import { ActionMsg, Field, Tabs, selectCls, useAction } from "@/shared/components/kit";

type Config = Record<string, string | number | boolean>;

type FieldDef = { key: string; label: string; hint?: string; kind: "text" | "multiline" | "int" | "bool" | "select"; options?: [string, string][] };
const GROUPS: { title: string; note?: string; fields: FieldDef[] }[] = [
  {
    title: "Uygulama sürümü ve güncelleme",
    fields: [
      { key: "latestAppVersion", label: "Son uygulama sürümü", hint: "ör. 2.70.0 — 'yeni sürüm var' bilgisi için.", kind: "text" },
      { key: "minAppVersion", label: "En düşük uygulama sürümü", hint: "Bunun altındaki uygulamalar güncelleme ekranına düşer. 0.0.0 = kapalı. Telefonunuzdaki sürümden yüksek yazmayın!", kind: "text" },
      { key: "updateUrl", label: "Güncelleme adresi", hint: "Google Play bağlantısı (https://...)", kind: "text" },
      { key: "updateMessage", label: "Güncelleme mesajı", kind: "multiline" },
    ],
  },
  {
    title: "Açılış gösterimi",
    note: "Uygulama açılınca logonun kısa gösterimi. Uygulama arkada yüklenmeye devam eder (açılışı yavaşlatmaz), kullanıcı \"Geç\" ile hemen kapatabilir.",
    fields: [
      { key: "brandIntroMode", label: "Ne zaman gösterilsin", kind: "select", options: [["first", "Yalnız ilk kurulumda"], ["daily", "Günde bir kez"], ["always", "Her açılışta"], ["off", "Gösterme"]] },
      { key: "brandIntroSeconds", label: "Süre (saniye, 2-5)", kind: "int" },
    ],
  },
  {
    title: "Odalar",
    fields: [
      { key: "roomNotice", label: "Oda giriş duyurusu", hint: "Odaya girince sohbetin başında görünen kurallar yazısı (boş = gösterilmez).", kind: "multiline" },
      { key: "flyTextCoins", label: "Uçan yazı ücreti (Coin)", hint: "0 = ücretsiz", kind: "int" },
    ],
  },
  {
    title: "Ses",
    note: "Oda sesi ve uygulama sesleri (müzik, hediye) aynı ses yolundan çalınır: Bluetooth kulaklıkta tek bağlantı kullanılır ve bu sesler yankı gidericinin referansına girer. Bir cihazda ses sorunu çıkarsa kapatın — yeni APK gerekmez, uygulama bir sonraki oda açılışında eski davranışa döner.",
    fields: [
      { key: "voiceAudioPath", label: "Oda sesini görüşme yolundan çal (kulaklık + yankı düzeltmesi)", kind: "bool" },
    ],
  },
  {
    title: "Varlık koruması",
    note: "Hediye, çerçeve, giriş efekti, rozet/tema gibi uygulamaya ait medya (kullanıcıların kendi yüklediği profil fotoğrafı / oda kapağı hariç) yalnızca oturumu olan isteğe verilir: kimliksiz indirme 401 alır, böylece katalog oturumsuz toplanamaz. Panelden yüklenen oyunların dosyaları da yalnız uygulamadan açılınca verilir. Açık tutun. Çok eski bir sürümde (kimlik göndermeyen) korumalı görseller açılmazsa geçici olarak kapatıp eski davranışa dönebilirsiniz.",
    fields: [
      { key: "protectAssets", label: "Medya ve oyun dosyalarını yalnızca uygulama kullanıcısına ver (önerilir)", kind: "bool" },
    ],
  },
  {
    title: "WebView güvenliği",
    note: "Oda etkinlikleri ve oyunlar uygulama içinde açılır ve bu pencereye bir JavaScript kanalı bağlanır. WebView'de adres çubuğu yoktur: kullanıcı neye baktığını anlayamaz. Buraya yazılan alan adları dışındaki hiçbir adres uygulama içinde açılmaz — telefonun tarayıcısına yönlendirilir. Boşken kısıt uygulanmaz. Yalnızca alan adı yazın (ör. oyun.alanadi.com ya da *.alanadi.com); https://, yol ve port yazılmaz. Joker alt alan adlarını kapsar, kökü kapsamaz — ikisini isteyen ikisini yazar.",
    fields: [
      { key: "webviewAllowlist", label: "İzin verilen alan adları", hint: "Her satıra bir alan adı.", kind: "multiline" },
    ],
  },
  {
    title: "Coin satış kanalları",
    note: "Kart (PayTR) ve USDT için gizli anahtarlar sunucunun .env dosyasındadır (PAYTR_MERCHANT_ID / PAYTR_MERCHANT_KEY / PAYTR_MERCHANT_SALT, USDT_TRC20_ADDRESS, TRONGRID_API_KEY, PUBLIC_BASE_URL); burada yalnızca aç/kapa. Anahtarı olmayan yöntem açık olsa da görünmez. Sipariş listesi ve kurulum durumu bu sayfanın diğer sekmelerinde.",
    fields: [
      { key: "payPaytrEnabled", label: "Kart ile ödeme (PayTR) — onaylanınca Coin otomatik", kind: "bool" },
      { key: "payUsdtEnabled", label: "USDT (TRC20) — zincirde görülünce Coin otomatik", kind: "bool" },
      { key: "payBankEnabled", label: "Havale / EFT — dekont yönetimde teyit edilince", kind: "bool" },
      { key: "payWebTopupEnabled", label: "Web yükleme sayfası (/pay): kullanıcı kendi ID'siyle yükler", kind: "bool" },
      { key: "payUsdtRateKurus", label: "USDT kuru (kuruş)", hint: "1 USDT kaç kuruş: 4200 = 42,00 TL", kind: "int" },
      { key: "payOrderTtlMin", label: "Sipariş geçerlilik süresi (dakika)", hint: "Kart ve USDT; havale 48 saat. 5-1440", kind: "int" },
      { key: "payBankInfo", label: "Havale bilgisi", hint: "Banka, IBAN, alıcı adı — siparişte gösterilir.", kind: "multiline" },
    ],
  },
  {
    title: "Google Play: ödeme seçimi ülkeleri",
    note: "Google Play sürümünde bayi stok alımı (kart / USDT / havale) yalnızca buradaki ülkelerde, uygulamanın Bayi Merkezi'nde görünür. Ülke, kullanıcının Google Play hesabının ülkesidir. Bir ülkeyi eklemeden önce Google'ın ödeme seçimi programının o ülkede açık olduğunu ve uygulamanın Play Console'da bu programa kayıtlı olduğunu doğrulayın (takvim: ABD / İngiltere / AB 30 Haziran 2026; Avustralya Eylül 2026; Japonya / Kore Aralık 2026; Türkiye dahil diğerleri Eylül 2027). Web bayi paneli ve yan yüklenen APK bu ayardan etkilenmez.",
    fields: [
      { key: "altBillingEnabled", label: "Google Play sürümünde izinli ülkelerde stok alımını göster", kind: "bool" },
      { key: "altBillingCountries", label: "İzinli ülkeler", hint: "2 harfli ülke kodları, virgülle: US,GB,DE,FR", kind: "text" },
      { key: "dealerWebTopupInPlay", label: "Bayi Merkezi'ndeki \"Yükleme\" (web sayfasından stok alımı) Play sürümünde her ülkede görünsün — Google kurallarına aykırıdır, uygulama mağazadan kaldırılabilir", kind: "bool" },
    ],
  },
  {
    title: "Medya deposu (Cloudflare R2)",
    note: "Beşi birden dolu olmadan depo kapalıdır; görseller veritabanından sunulmaya devam eder. Dolduğunda taşıma saatte bir kendiliğinden ilerler, durumu Özellik Bayrakları ekranından izlenir. Yarım yapılandırma ile başlanmaz: dosyaların yarısını R2'de yarısını veritabanında bırakmak, temizlemesi taşımaktan zor bir karışıklık yaratır.",
    fields: [
      { key: "r2AccountId", label: "Cloudflare hesap kimliği", kind: "text" },
      { key: "r2Bucket", label: "Kova (bucket) adı", kind: "text" },
      { key: "r2AccessKey", label: "Erişim anahtarı", kind: "text" },
      { key: "r2SecretKey", label: "Gizli anahtar", hint: "Kaydedildikten sonra gösterilmez.", kind: "text" },
      { key: "r2PublicBase", label: "CDN kökü", hint: "ör. https://cdn.alanadi.com — sonunda eğik çizgi olmadan.", kind: "text" },
    ],
  },
  {
    title: "Otomatik moderasyon",
    fields: [
      { key: "blockLinks", label: "Bağlantı paylaşımını engelle", kind: "bool" },
      { key: "blockPhones", label: "Telefon numarası paylaşımını engelle", kind: "bool" },
      { key: "strikeLimit", label: "Otomatik kısıt için ihlal sayısı", hint: "1-20", kind: "int" },
      { key: "strikeWindowMin", label: "İhlal penceresi (dakika)", hint: "1-1440", kind: "int" },
      { key: "muteMinutes", label: "İlk kısıt süresi (dakika)", hint: "24 saat içinde tekrarlarsa ikiye katlanır.", kind: "int" },
      { key: "maxMuteMinutes", label: "En uzun kısıt (dakika)", hint: "1-10080", kind: "int" },
    ],
  },
];

type TabKey = "app" | "agency";

/** Ayarlar sayfasında gösterilen bölümler; diğerleri kendi sayfalarında (AppConfig only=...). */
const SETTINGS_GROUPS = ["Uygulama sürümü ve güncelleme", "Odalar", "Ses", "WebView güvenliği"];

export default function AdminSettings() {
  const isAdmin = getSession("admin")?.user.systemRole === "admin";
  const [tab, setTab] = useState<TabKey>("app");
  return (
    <div>
      <PageHeader icon={<Settings size={18} />} kicker="Uygulama ve sistem" title="Ayarlar" description="Uygulama sürümü, oda, ses, WebView ve ajans/maaş ayarları. Ödeme, moderasyon, şanslı hediye, medya deposu ve haftalık etkinlik ayarları kendi sayfalarındadır. Tüm değişiklikler işlem kaydına yazılır." />
      {!isAdmin ? (
        <ErrorBox message="Ayarlar yalnızca yöneticiye açıktır." />
      ) : (
        <>
          <Tabs
            tabs={[
              { key: "app", label: "Uygulama" },
              { key: "agency", label: "Ajans ve maaş" },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === "app" && <AppConfig only={SETTINGS_GROUPS} />}
          {tab === "agency" && (
            <div className="space-y-6">
              <AgencyConfig />
              <SalaryWeights />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Uygulama ayarlarından seçilen bölümler (başlıkla). Kaydet yalnızca bu bölümlerin değişen alanlarını gönderir. */
export function AppConfig({ only }: { only: string[] }) {
  const groups = GROUPS.filter((g) => only.includes(g.title));
  const { data, error, loading, reload } = useApi<{ config: Config; defaults: Config }>("/api/admin/app-config");
  const [form, setForm] = useState<Config>({});
  const { busy, msg, run } = useAction();

  useEffect(() => {
    if (data) setForm({ ...data.config });
  }, [data]);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;

  const save = () =>
    run("Ayarlar kaydedildi.", async () => {
      const patch: Config = {};
      for (const g of groups)
        for (const f of g.fields) {
          const before = data.config[f.key];
          let v = form[f.key];
          if (f.kind === "int") {
            const n = Number(v);
            if (!Number.isInteger(n)) throw new Error(`${f.label}: tam sayı olmalı.`);
            v = n;
          } else if (f.kind === "text" || f.kind === "multiline") v = String(v ?? "").trim();
          if (v !== before) patch[f.key] = v;
        }
      if (!Object.keys(patch).length) throw new Error("Değişiklik yok.");
      if (typeof patch.minAppVersion === "string" && patch.minAppVersion !== "0.0.0" && !window.confirm(`En düşük sürüm ${patch.minAppVersion} yapılacak. Bu sürümün altındaki TÜM uygulamalar güncelleme ekranına düşer. Emin misiniz?`)) return false;
      await api("/api/admin/app-config", { method: "PUT", body: patch });
      reload();
    });

  return (
    <div className="space-y-6">
      <div className={groups.length > 1 ? "grid gap-6 xl:grid-cols-2" : "grid gap-6"}>
        {groups.map((g) => (
          <Card key={g.title} title={g.title} subtitle={g.note}>
            <div className="space-y-4">
              {g.fields.map((f) =>
                f.kind === "bool" ? (
                  <label key={f.key} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#262117] bg-[#141210] px-4 py-3">
                    <span className="text-sm text-gray-200">{f.label}</span>
                    <input type="checkbox" checked={Boolean(form[f.key])} onChange={(e) => setForm({ ...form, [f.key]: e.target.checked })} className="h-4 w-4 accent-[#d7b56d]" />
                  </label>
                ) : (
                  <Field key={f.key} label={f.label} hint={f.hint}>
                    {f.kind === "select" ? (
                      <select value={String(form[f.key] ?? "")} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} className={selectCls}>
                        {(f.options ?? []).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    ) : f.kind === "multiline" ? (
                      <textarea value={String(form[f.key] ?? "")} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} rows={3} className={inputCls} />
                    ) : (
                      <input
                        value={String(form[f.key] ?? "")}
                        onChange={(e) => setForm({ ...form, [f.key]: f.kind === "int" ? e.target.value.replace(/[^\d]/g, "") : e.target.value })}
                        inputMode={f.kind === "int" ? "numeric" : undefined}
                        className={inputCls}
                      />
                    )}
                  </Field>
                )
              )}
            </div>
          </Card>
        ))}
      </div>
      <div className="sticky bottom-4 z-10 flex flex-col gap-3 rounded-2xl border border-[#4b3c22] bg-[#15120c]/95 p-4 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
        <div className="flex-1">
          <ActionMsg msg={msg} />
          {!msg && <p className="text-xs text-gray-400">Sunucu: <span className="break-all font-mono">{API_BASE || (typeof window !== "undefined" ? window.location.origin : "")}</span></p>}
        </div>
        <button type="button" disabled={busy} onClick={save} className="gold-button shrink-0 px-8 disabled:opacity-60 sm:w-auto">
          <Save size={16} /> {busy ? "Kaydediliyor..." : "Tümünü kaydet"}
        </button>
      </div>
    </div>
  );
}

type AgencyCfg = {
  settings: Record<string, string | number | boolean>;
  payLevels: PayLevel[];
  videoPayLevels?: PayLevel[];
  agencyGrades: { name: string; min: string }[];
};

const AGENCY_FIELDS: FieldDef[] = [
  { key: "validDayMinutes", label: "Geçerli gün için en az yayın (dakika)", kind: "int" },
  { key: "penaltyBps", label: "Etkinlik şartı ceza oranı (baz puan)", kind: "int" },
  { key: "minEventCount", label: "Zorunlu resmi etkinlik sayısı", kind: "int" },
  { key: "maxAssistants", label: "Ajans başına en fazla asistan", kind: "int" },
  { key: "maxAssistantBps", label: "Asistan payı üst sınırı (baz puan)", kind: "int" },
  { key: "referralBps", label: "Davet primi (baz puan)", kind: "int" },
  { key: "transferWaitHours", label: "Transfer bekleme süresi (saat)", kind: "int" },
  { key: "welcomePackCount", label: "Ajans başına Hoş Geldiniz Paketi sayısı (0 = yok)", kind: "int" },
  { key: "welcomePackDays", label: "Hoş Geldiniz Paketi kaç gün geçerli (çerçeve, balon, giriş efekti)", kind: "int" },
  { key: "welcomePackWipDays", label: "Hoş Geldiniz Paketinde WIP 10 kaç gün (0 = verilmez)", kind: "int" },
  { key: "agencyLevelsVisible", label: "Ajans seviyeleri (D–S) uygulamada görünsün", kind: "bool" },
  { key: "inviteOtherAgency", label: "Başka ajanstaki yayıncı davet edilebilsin (kabul ederse ajans değiştirme isteği açılır)", kind: "bool" },
  { key: "requireOfficialEvents", label: "Resmi etkinlik şartı", kind: "bool" },
  { key: "requireGameHours", label: "Oyun saati şartı", kind: "bool" },
  { key: "allowBalanceMethod", label: "Yöntem 2 (bakiyeden maaş) açık", kind: "bool" },
  { key: "splitByRoomType", label: "Sesli ve görüntülü maaşı ayrı hesapla", kind: "bool" },
  { key: "videoDailyCapMinutes", label: "Görüntülü: günlük sayılan en çok yayın (dakika, 0 = sınırsız)", kind: "int" },
  { key: "videoMinSessionMinutes", label: "Görüntülü: sayılması için en kısa oturum (dakika)", kind: "int" },
  { key: "videoShortfallCutBps", label: "Görüntülü: süre şartı eksikse kesinti (baz puan)", kind: "int" },
  { key: "instantSalaryEnabled", label: "Ay içi maaş (avans) kuralı: açık = kota dolunca hemen yatar (acil durdurma için)", kind: "bool" },
  { key: "monthEndDiamondConvert", label: "Ay sonu elmas kuralı: kota kadar elmas maaşa, kalan elmas 5:1 Coin'e; kota dolmazsa maaş yok, hepsi Coin", kind: "bool" },
  { key: "autoClosePeriod", label: "Dönemi otomatik kapat: dönem bitince 10 dk sonra maaşlar yazılır, elmaslar çevrilir (yönetici tuşu gerekmez)", kind: "bool" },
];

function AgencyConfig() {
  const { data, error, loading, reload } = useApi<{ config: AgencyCfg }>("/api/admin/agency-config");
  const [form, setForm] = useState<Record<string, string | number | boolean>>({});
  const { busy, msg, run } = useAction();
  useEffect(() => {
    if (data) setForm({ ...data.config.settings });
  }, [data]);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  const cur = String(data.config.settings.currency ?? "USD");
  const save = () =>
    run("Ajans ayarları kaydedildi.", async () => {
      const s: Record<string, string | number | boolean> = {};
      for (const f of AGENCY_FIELDS) {
        let v = form[f.key];
        if (f.kind === "int") {
          const n = Number(v);
          if (!Number.isInteger(n)) throw new Error(`${f.label}: tam sayı olmalı.`);
          v = n;
        }
        if (v !== data.config.settings[f.key]) s[f.key] = v;
      }
      if (form.cycle !== data.config.settings.cycle) s.cycle = String(form.cycle);
      if (form.currency !== data.config.settings.currency) s.currency = String(form.currency).toUpperCase();
      if (form.selfCreateMode !== data.config.settings.selfCreateMode) s.selfCreateMode = String(form.selfCreateMode);
      if (!Object.keys(s).length) throw new Error("Değişiklik yok.");
      if (s.cycle && !window.confirm("Dönem türü değişecek. Açık dönemin hesapları etkilenebilir. Emin misiniz?")) return false;
      await api("/api/admin/agency-config", { method: "PUT", body: { settings: s } });
      reload();
    });
  return (
    <div className="space-y-6">
      <Card title="Genel ajans ayarları">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Dönem türü">
            <select value={String(form.cycle ?? "monthly")} onChange={(e) => setForm({ ...form, cycle: e.target.value })} className={`${selectCls} w-full`}>
              <option value="monthly">Aylık</option>
              <option value="weekly">Haftalık</option>
            </select>
          </Field>
          <Field label="Para birimi" hint="3 harf (USD, TRY, EUR)">
            <input value={String(form.currency ?? "")} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase().slice(0, 3) })} className={inputCls} />
          </Field>
          <Field label="Uygulamadan ajans kurma (Profil > Ajans Kur)" hint="Kuran kişi sözleşmeyi onaylar, telefonu doğrulanmış olur.">
            <select value={String(form.selfCreateMode ?? "auto")} onChange={(e) => setForm({ ...form, selfCreateMode: e.target.value })} className={`${selectCls} w-full`}>
              <option value="auto">Açık: ajans hemen kurulur</option>
              <option value="review">Başvuru: yönetici onaylayınca kurulur</option>
              <option value="off">Kapalı</option>
            </select>
          </Field>
          {AGENCY_FIELDS.map((f) =>
            f.kind === "bool" ? (
              <label key={f.key} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#262117] bg-[#141210] px-4 py-3">
                <span className="text-sm text-gray-200">{f.label}</span>
                <input type="checkbox" checked={Boolean(form[f.key])} onChange={(e) => setForm({ ...form, [f.key]: e.target.checked })} className="h-4 w-4 accent-[#d7b56d]" />
              </label>
            ) : (
              <Field key={f.key} label={f.label}>
                <input value={String(form[f.key] ?? "")} onChange={(e) => setForm({ ...form, [f.key]: e.target.value.replace(/[^\d]/g, "") })} inputMode="numeric" className={inputCls} />
              </Field>
            )
          )}
        </div>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <button type="button" disabled={busy} onClick={save} className="gold-button disabled:opacity-60 sm:w-auto sm:px-8">
            <Save size={16} /> Kaydet
          </button>
          <ActionMsg msg={msg} />
        </div>
      </Card>
      <PayTables audio={data.config.payLevels} video={data.config.videoPayLevels ?? data.config.payLevels} currency={cur} onSaved={reload} />
      {data.config.agencyGrades.length > 0 && (
        <p className="text-xs text-gray-500">Ajans dereceleri: {data.config.agencyGrades.map((g) => `${g.name} (${fmtNumber(g.min)}+)`).join(" · ")}</p>
      )}
    </div>
  );
}
