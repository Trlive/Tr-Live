// Yasal metinler: Hizmet Şartları, Gizlilik Politikası, Çocuk Güvenliği Standartları (Türkçe + İngilizce).
// Giriş ekranındaki üç bağlantı bu metinleri uygulama içinde açar (/api/legal/<sayfa>.json?lang=); aynı metinlerin herkese açık
// HTML sayfaları mağaza kaydında ve sosyal giriş ayarlarında kullanılır. Topluluk Kuralları ve KVKK metni sitededir (LEGAL_SITE).
//
// TERMS_VERSION: metinlerde kullanıcının haklarını etkileyen bir değişiklik olursa artırılır; uygulama eski sürümü onaylamış
// kullanıcıdan yeniden onay ister (mobile/lib/screens/legal_screens.dart kTermsVersion ile aynı olmalı).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPANY, PRIVACY_EN } from './legal.constants.js';

export const TERMS_VERSION = '2026-11-14';
export const LEGAL_SITE = 'https://trlive.github.io';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'legal');
export const LEGAL_DOCS = ['terms', 'privacy', 'child-safety'];

/**
 * Metin dosyası → { title, updatedLabel, updated, sections: [{ title?, blocks: [{ h } | { p } | { caps } | { list }] }] }.
 * Biçim: "# başlık", 2. satır "Son güncelleme: tarih", "## bölüm", "### alt başlık", "- madde", "!! vurgulu uyarı", diğerleri paragraf.
 */
export function parseLegal(raw) {
  const fill = (x) => x.replace(/\{(company|email|place|placeTr|placeTrName)\}/g, (_, k) => (k === 'company' ? COMPANY.name : COMPANY[k]));
  const lines = fill(raw).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const [updatedLabel, updated] = lines[1].split(/:\s*/, 2);
  const doc = { title: lines[0].replace(/^#\s*/, ''), updatedLabel, updated, sections: [] };
  let sec = { blocks: [] };
  const push = () => { if (sec.title || sec.blocks.length) doc.sections.push(sec); };
  for (const l of lines.slice(2)) {
    if (l.startsWith('### ')) { sec.blocks.push({ h: l.slice(4) }); continue; }
    if (l.startsWith('## ')) { push(); sec = { title: l.slice(3), blocks: [] }; continue; }
    if (l.startsWith('!! ')) { sec.blocks.push({ caps: l.slice(3) }); continue; }
    if (l.startsWith('- ')) {
      const last = sec.blocks[sec.blocks.length - 1];
      if (last?.list) last.list.push(l.slice(2)); else sec.blocks.push({ list: [l.slice(2)] });
      continue;
    }
    sec.blocks.push({ p: l });
  }
  push();
  return doc;
}

const cache = new Map();
/** page: terms | privacy | child-safety · lang: 'tr' ise Türkçe, diğer bütün diller İngilizce. */
export function legalDoc(page, lang = 'en') {
  const l = String(lang ?? '').slice(0, 2).toLowerCase() === 'tr' ? 'tr' : 'en';
  const key = `${page}.${l}`;
  if (!cache.has(key)) {
    const doc = key === 'privacy.en' ? PRIVACY_EN : parseLegal(fs.readFileSync(path.join(DIR, `${key}.md`), 'utf8'));
    cache.set(key, { ...doc, page, lang: l, version: TERMS_VERSION, company: COMPANY });
  }
  return cache.get(key);
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Herkese açık HTML sayfası. */
export function legalHtml(page, lang = 'en') {
  const doc = legalDoc(page, lang);
  const blocks = (bs) => bs.map((b) => {
    if (b.h) return `<h3>${esc(b.h)}</h3>`;
    if (b.caps) return `<p class="caps">${esc(b.caps)}</p>`;
    if (b.list) return `<ul>${b.list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    return `<p>${esc(b.p)}</p>`;
  }).join('\n');
  const body = doc.sections.map((s) => `<section${s.id ? ` id="${esc(s.id)}"` : ''}>${s.title ? `<h2>${esc(s.title)}</h2>` : ''}\n${blocks(s.blocks)}</section>`).join('\n');
  return `<!doctype html><html lang="${doc.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(doc.title)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:0 auto;padding:24px 18px 48px;line-height:1.6;color:#1d1d1f;background:#fff}
h1{font-size:26px;margin:0 0 4px}h2{font-size:20px;margin:28px 0 8px}h3{font-size:16px;margin:18px 0 6px}.upd{color:#666;font-size:14px}.caps{font-weight:600}li{margin:4px 0}</style>
</head><body><h1>${esc(doc.title)}</h1><div class="upd">${esc(doc.updatedLabel)}: ${esc(doc.updated)}</div>
${body}
</body></html>`;
}
