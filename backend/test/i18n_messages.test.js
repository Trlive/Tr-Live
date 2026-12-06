import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { translateMessage, SERVER_LANGS } from '../src/shared/i18n/translate.js';

/** `dir` altındaki tüm .js dosyaları, kökten göreli 'src/a/b.js' biçiminde ('src/**\/*.js' karşılığı).
 *  fs.globSync yalnızca Node 22+'da var; engines ">=20" olduğundan Node 20 uyumlu yürüyücü kullanılır. */
function jsFiles(root, dir) {
  const out = [];
  for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...jsFiles(root, rel));
    else if (e.isFile() && e.name.endsWith('.js')) out.push(rel);
  }
  return out;
}

test('sunucu mesajı çevirisi: düz, şablonlu, Türkçe ve bilinmeyen', () => {
  assert.equal(translateMessage('Oda bulunamadı.', 'en'), 'Room not found.');
  assert.equal(translateMessage('Oda bulunamadı.', 'de'), 'Raum nicht gefunden.');
  assert.equal(translateMessage('Oda bulunamadı.', 'xx'), 'Room not found.', 'sözlüğü olmayan dil İngilizce alır');
  assert.equal(translateMessage('constructor', 'de'), 'constructor', 'nesne özellikleri mesaj sayılmaz');
  assert.equal(translateMessage('En az 25 Fasulye çevirebilirsiniz.', 'ru'), 'Можно обменять не менее 25 бобов.');
  assert.equal(translateMessage('Oda bulunamadı.', 'tr'), 'Oda bulunamadı.');
  assert.equal(translateMessage('Oda bulunamadı.', null), 'Oda bulunamadı.');
  assert.equal(translateMessage('En az 25 Fasulye çevirebilirsiniz.', 'en'), 'You can convert at least 25 Beans.');
  assert.equal(translateMessage('Yardımcı admin 24 saatte en fazla 5000 Coin yükleyebilir (kalan: 120).', 'en'),
    'A support admin can load at most 5000 Coins in 24 hours (remaining: 120).');
  assert.equal(translateMessage('{0} daveti için {1} Coin gerekir.'.replace('{0}', 'CP').replace('{1}', '999'), 'en'), '999 Coins are required for a CP invitation.');
  assert.equal(translateMessage('Bilinmeyen yeni bir mesaj.', 'en'), 'Bilinmeyen yeni bir mesaj.');
});

test('her fail() mesajının İngilizcesi var (yeni mesaj eklenince sözlüğe de eklenmeli)', () => {
  const en = JSON.parse(readFileSync(new URL('../src/shared/i18n/messages.en.json', import.meta.url), 'utf8'));
  const TR = /[çğıöşüÇĞİÖŞÜ]|\b(ve|bir|için|yok|bu|daha|olmalı|geçersiz|bulunamadı|gerekli|yapılamaz|edilemez)\b/;
  const missing = [];
  for (const f of jsFiles(fileURLToPath(new URL('..', import.meta.url)), 'src')) {
    if (f.includes('/tests/') || f.includes('/migrations/')) continue;
    const s = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    for (const m of s.matchAll(/\bfail\(\s*(['`])((?:(?!\1)[^\\]|\\.)*)\1/g)) {
      if (!TR.test(m[2])) continue;
      let n = 0;
      const key = m[1] === '`' ? m[2].replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, () => `{${n++}}`) : m[2].replace(/\\'/g, "'");
      if (!en[key]) missing.push(`${f}: ${key}`);
    }
  }
  assert.deepEqual(missing, [], 'İngilizcesi eksik sunucu mesajları (src/shared/i18n/messages.en.json)');
});

test('dil sözlükleri: anahtarlar İngilizce sözlükte var, yer tutucular aynı', () => {
  const read = (l) => JSON.parse(readFileSync(new URL(`../src/shared/i18n/messages.${l}.json`, import.meta.url), 'utf8'));
  const en = read('en');
  const ph = (s) => [...new Set(s.match(/\{\d\}/g) ?? [])].sort().join(',');
  const bad = [];
  for (const l of SERVER_LANGS.filter((x) => x !== 'en')) {
    let d;
    try { d = read(l); } catch { continue; } // sözlüğü olmayan dil İngilizce alır
    for (const [k, v] of Object.entries(d)) {
      if (!Object.hasOwn(en, k)) bad.push(`${l}: fazla anahtar ${k}`);
      else if (ph(k) !== ph(v)) bad.push(`${l}: yer tutucu ${k}`);
    }
  }
  assert.deepEqual(bad, []);
});
