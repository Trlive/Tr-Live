// Sunucu mesajlarının çevirisi. Kaynak metinler Türkçe yazılır (fail('...')); uygulama dilini "X-App-Lang" başlığıyla
// bildirir ve 4xx/5xx yanıtlarındaki `message` o dile çevrilir. Türkçe dışındaki her dil şimdilik İngilizce alır.
// Başlık göndermeyen eski uygulamalar ve web panelleri Türkçe almaya devam eder (geriye dönük uyumluluk).
//
// Şablonlu mesajlar ("En az {0} Fasulye çevirebilirsiniz.") sözlükte {0}, {1} yer tutucularıyla durur; gelen metin bu
// kalıba uyarsa yakalanan değerler çeviriye aynı sırayla yerleştirilir.
import { readFileSync } from 'node:fs';

const EN = JSON.parse(readFileSync(new URL('./messages.en.json', import.meta.url), 'utf8'));

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Yer tutuculu kalıplar: uzun kalıp önce denenir (daha özel olan kazansın).
const PATTERNS = Object.keys(EN)
  .filter((k) => /\{\d\}/.test(k))
  .sort((a, b) => b.length - a.length)
  .map((k) => {
    const order = [];
    const src = esc(k).replace(/\\\{(\d)\\\}/g, (_, n) => { order.push(Number(n)); return '([\\s\\S]+?)'; });
    return { re: new RegExp(`^${src}$`), order, to: EN[k] };
  });

/** İstekten uygulama dili: X-App-Lang (yeni uygulama). Yoksa null (çeviri yapılmaz). */
export function requestLang(req) {
  const v = String(req.get?.('x-app-lang') ?? '').trim().toLowerCase().slice(0, 5);
  return /^[a-z]{2}$/.test(v) ? v : null;
}

/** Türkçe mesajı verilen dile çevirir (tr ya da bilinmeyen → olduğu gibi). */
export function translateMessage(msg, lang) {
  if (!lang || lang === 'tr' || typeof msg !== 'string' || !msg) return msg;
  const hit = EN[msg];
  if (hit) return hit;
  for (const p of PATTERNS) {
    const m = p.re.exec(msg);
    if (!m) continue;
    const vals = {};
    p.order.forEach((n, i) => { vals[n] = m[i + 1]; });
    return p.to.replace(/\{(\d)\}/g, (_, n) => vals[n] ?? '');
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
