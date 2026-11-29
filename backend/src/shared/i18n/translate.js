// Sunucu mesajlarının çevirisi. Kaynak metinler Türkçe yazılır (fail('...')); uygulama dilini "X-App-Lang" başlığıyla
// bildirir ve 4xx/5xx yanıtlarındaki `message` o dile çevrilir. Her dilin sözlüğü messages.<dil>.json dosyasındadır
// (anahtar = Türkçe kaynak). Bir dilde karşılığı olmayan mesaj İngilizce, İngilizcesi de yoksa Türkçe döner.
// Başlık göndermeyen eski uygulamalar ve web panelleri Türkçe almaya devam eder (geriye dönük uyumluluk).
//
// Şablonlu mesajlar ("En az {0} Fasulye çevirebilirsiniz.") sözlükte {0}, {1} yer tutucularıyla durur; gelen metin bu
// kalıba uyarsa yakalanan değerler çeviriye aynı sırayla yerleştirilir.
import { readFileSync, existsSync } from 'node:fs';

const load = (lang) => {
  const url = new URL(`./messages.${lang}.json`, import.meta.url);
  return existsSync(url) ? JSON.parse(readFileSync(url, 'utf8')) : {};
};
const EN = load('en');
/** Uygulamanın desteklediği diller (tr kaynak dildir, sözlüğü yoktur). */
export const SERVER_LANGS = ['en', 'ar', 'hi', 'de', 'ru', 'id', 'pt', 'es'];
const DICTS = Object.fromEntries(SERVER_LANGS.map((l) => [l, l === 'en' ? EN : load(l)]));

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Yer tutuculu kalıplar (İngilizce sözlüğün anahtarları tüm diller için ortaktır): uzun kalıp önce denenir.
const PATTERNS = Object.keys(EN)
  .filter((k) => /\{\d\}/.test(k))
  .sort((a, b) => b.length - a.length)
  .map((k) => {
    const order = [];
    const src = esc(k).replace(/\\\{(\d)\\\}/g, (_, n) => { order.push(Number(n)); return '([\\s\\S]+?)'; });
    return { re: new RegExp(`^${src}$`), order, key: k };
  });

/** Sözlükte dilin karşılığı; yoksa İngilizce. */
const pick = (key, lang) => (Object.hasOwn(DICTS[lang] ?? {}, key) ? DICTS[lang][key] : EN[key]);

/** İstekten uygulama dili: X-App-Lang (yeni uygulama). Yoksa null (çeviri yapılmaz). */
export function requestLang(req) {
  const v = String(req.get?.('x-app-lang') ?? '').trim().toLowerCase().slice(0, 5);
  return /^[a-z]{2}$/.test(v) ? v : null;
}

/** Türkçe mesajı verilen dile çevirir (tr ya da bilinmeyen → olduğu gibi). */
export function translateMessage(msg, lang) {
  if (!lang || lang === 'tr' || typeof msg !== 'string' || !msg) return msg;
  if (Object.hasOwn(EN, msg)) return pick(msg, lang);
  for (const p of PATTERNS) {
    const m = p.re.exec(msg);
    if (!m) continue;
    const vals = {};
    p.order.forEach((n, i) => { vals[n] = m[i + 1]; });
    return pick(p.key, lang).replace(/\{(\d)\}/g, (_, n) => vals[n] ?? '');
  }
  return msg;
}

/** Express ara katmanı: hata yanıtlarındaki `message` alanını isteğin diline çevirir. */
export function translateErrors(req, res, next) {
  const lang = requestLang(req);
  if (!lang || lang === 'tr') return next();
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 400 && body && typeof body === 'object' && typeof body.message === 'string') {
      body = { ...body, message: translateMessage(body.message, lang) };
    }
    return json(body);
  };
  next();
}
