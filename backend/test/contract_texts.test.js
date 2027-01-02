// Uygulamayla gelen sözleşmeler ve giriş ekranındaki üç yasal metin: örnek alınan uygulamadan ad kalmamalı, iki dil aynı
// maddeleri taşımalı, doldurulmamış yer bulunmamalı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN, builtinText } from '../src/modules/contracts/contracts.texts.js';
import { legalDoc, legalHtml, LEGAL_DOCS } from '../src/modules/system/legal.service.js';

const FOREIGN = /yoho|mico\b|bigo|hong\s*kong/i;
const UNFILLED = /\[KARAR|\{[a-z]+\}|\[COMPANY|\[ADDRESS|TODO/i;
const NOTE = '---\n\nThis is a translation for your convenience. If the two versions differ, the Turkish text applies.';
/** Metnin iskeleti: bölüm ve madde numaraları, alt madde işaretleri (dilden bağımsız). */
const outline = (text) => text.split('\n').map((l) => {
  if (l.startsWith('## ')) return `## ${/\d+/.exec(l)?.[0] ?? ''}`;
  if (l.startsWith('- ')) return '-';
  return /^(\d+(?:\.\d+)*)\.? /.exec(l)?.[1] ?? (l.trim() ? 'p' : null);
}).filter(Boolean);

for (const kind of Object.keys(BUILTIN)) {
  test(`${kind} sözleşmesi: başka uygulamanın adı yok, doldurulmamış yer yok, Türkçe ve İngilizce aynı maddeler`, () => {
    const tr = builtinText(kind, 'tr'); const en = builtinText(kind, 'en');
    for (const t of [tr, en, BUILTIN[kind].title, BUILTIN[kind].titleEn]) { assert.doesNotMatch(t, FOREIGN); assert.doesNotMatch(t, UNFILLED); }
    assert.match(tr, /TR Live/); assert.match(en, /TR Live/);
    // İngilizce metin, fark olursa Türkçesinin geçerli olduğunu söyleyen notla biter.
    assert.ok(en.endsWith(NOTE)); assert.deepEqual(outline(en.slice(0, -NOTE.length)), outline(tr));
    assert.equal((tr.match(/\*\*/g) ?? []).length % 2, 0, 'kalın yazı işaretleri kapanıyor');
    assert.equal((en.match(/\*\*/g) ?? []).length, (tr.match(/\*\*/g) ?? []).length, 'iki dilde aynı yerler kalın');
  });
}

test('ajans sözleşmesi: sekiz bölüm, 1.1\'den 8.3\'e; hukuk Türkiye, uyuşmazlık İstanbul Tahkim Merkezi', () => {
  const t = builtinText('agency', 'tr');
  assert.deepEqual(outline(t).filter((x) => x.startsWith('##')), ['## 1', '## 2', '## 3', '## 4', '## 5', '## 6', '## 7', '## 8']);
  assert.match(t, /^1\.1 Platform:/m); assert.match(t, /^8\.3 /m);
  assert.match(t, /Türkiye yasalarına tabidir/); assert.match(t, /İstanbul Tahkim Merkezi/);
});

test('yayıncı sözleşmesi: on bir bölüm, 1.1\'den 11.5\'e; hukuk Türkiye, uyuşmazlık İstanbul Tahkim Merkezi', () => {
  const t = builtinText('broadcaster', 'tr'); const o = outline(t);
  assert.equal(BUILTIN.broadcaster.title, 'Canlı Yayıncı Katılım Hizmet Sözleşmesi');
  assert.deepEqual(o.filter((x) => x.startsWith('##')), Array.from({ length: 11 }, (_, i) => `## ${i + 1}`));
  // Maddeler sırayla ve eksiksiz (7.1, 10.1 ve 10.2 kalın başlar).
  const articles = [...t.matchAll(/^(?:\*\*)?(\d+\.\d+) /gm)].map((m) => m[1]);
  const per = { 1: 5, 2: 4, 3: 8, 4: 4, 5: 6, 6: 4, 7: 2, 8: 8, 9: 3, 10: 2, 11: 5 };
  assert.deepEqual(articles, Object.entries(per).flatMap(([s, n]) => Array.from({ length: n }, (_, i) => `${s}.${i + 1}`)));
  assert.equal(o.filter((x) => x === '-').length, 23 + 11 + 7, 'yasak içerikler, önlemler, fesih nedenleri');
  assert.match(t, /Türkiye yasalarına tabidir/); assert.match(t, /İstanbul Tahkim Merkezi'ne sunmayı/);
});

test('ajans ve yayıncı sözleşmeleri birbirine karışmaz: her tür kendi metnini ve adını taşır', () => {
  const agency = builtinText('agency', 'tr'); const host = builtinText('broadcaster', 'tr');
  assert.equal(BUILTIN.agency.title, 'TR Live Ajansı Katılım Hizmet Sözleşmesi');
  assert.match(agency, /"Canlı Yayın Ajansı Kayıt Hizmet Sözleşmesi"/); assert.doesNotMatch(host, /Ajansı Kayıt Hizmet Sözleşmesi/);
  assert.match(host, /^Bu Canlı Yayıncı Onboarding Sözleşmesi, sizinle TR Live/m); assert.doesNotMatch(agency, /Onboarding/);
});

test('giriş ekranındaki üç metin iki dilde açılır; herkese açık sayfası da aynı metindir', () => {
  for (const page of LEGAL_DOCS) {
    for (const lang of ['tr', 'en']) {
      const d = legalDoc(page, lang); const all = JSON.stringify(d.sections);
      assert.ok(d.title && d.updated, `${page}.${lang}`); assert.ok(d.sections.length >= 5, `${page}.${lang}`);
      assert.doesNotMatch(all, FOREIGN); assert.doesNotMatch(all, UNFILLED);
      const html = legalHtml(page, lang); assert.match(html, new RegExp(`<html lang="${lang}">`));
      const first = d.sections.find((s) => s.title); assert.ok(html.includes(`<h2>${first.title.replace(/&/g, '&amp;')}</h2>`));
    }
    assert.equal(legalDoc(page, 'de').lang, 'en', 'diğer diller İngilizce görür');
  }
  // Hizmet Şartları ve Çocuk Güvenliği iki dilde aynı bölüm ve madde sırasındadır.
  const shape = (d) => d.sections.map((s) => s.blocks.map((b) => (b.list ? `list${b.list.length}` : Object.keys(b)[0])).join(','));
  for (const page of ['terms', 'child-safety']) assert.deepEqual(shape(legalDoc(page, 'en')), shape(legalDoc(page, 'tr')), page);
});
