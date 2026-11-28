import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import { translateMessage } from '../src/shared/i18n/translate.js';

test('sunucu mesajı çevirisi: düz, şablonlu, Türkçe ve bilinmeyen', () => {
  assert.equal(translateMessage('Oda bulunamadı.', 'en'), 'Room not found.');
  assert.equal(translateMessage('Oda bulunamadı.', 'de'), 'Room not found.', 'çevirisi olmayan dil İngilizce alır');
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
  for (const f of globSync('src/**/*.js', { cwd: new URL('..', import.meta.url).pathname })) {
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
