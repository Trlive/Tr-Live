import test from 'node:test';
import assert from 'node:assert/strict';
import { hasLegacyTerm, neutralLabel, cleanLedgerText, safeLabelPart, cleanLegacyDeep, adminLedgerText, adminAuditMeta } from '../src/shared/legacy_terms.js';

test('eski terimler yakalanır (ekran görüntüsündeki gerçek metinler dahil)', () => {
  for (const t of ['Wild King bahsi', 'King Bahsi', 'king bahis', 'Bahisli oyun', 'bahissiz', 'Coin bahsi', 'king_bahis', 'king-bets', 'bet', 'Bets', 'betting', 'wager', 'stake', 'bahse girmek']) {
    assert.equal(hasLegacyTerm(t), true, t);
  }
});

test('Wild King adı serbest; bahis terimli hâli engelli', () => {
  for (const t of ['Wild King', 'wild-king', 'Renk Çarkı']) assert.equal(hasLegacyTerm(t), false, t);
  assert.equal(hasLegacyTerm('Wild King bahsi'), true);
});

test('sahte eşleşme yok: Renk Çarkı ve sıradan sözcükler temiz', () => {
  for (const t of ['Etkinlik kaybı: Renk Çarkı', 'Etkinlik kazancı: Renk Çarkı', 'Şans Çarkı', 'bahsi geçen konu', 'bahsedilen', 'alphabet', 'between', 'better', 'beta', 'King of the week', 'ranking', 'stakeholder', '', null, undefined, 42]) {
    assert.equal(hasLegacyTerm(t), false, String(t));
  }
});

test('cüzdan açıklaması: eski terim tarafsız etikete döner, temiz metin aynen kalır', () => {
  assert.equal(cleanLedgerText('Wild King bahsi', 'activity_spend'), 'Etkinlik kaybı');
  assert.equal(cleanLedgerText('Wild King kazancı', 'activity_win'), 'Wild King kazancı'); // ad serbest
  assert.equal(cleanLedgerText('Coin bahsi', 'activity_win'), 'Etkinlik kazancı');
  assert.equal(cleanLedgerText('King bahsi', 'gift_sent'), 'Etkinlik');
  assert.equal(cleanLedgerText('Etkinlik kaybı: Renk Çarkı', 'activity_spend'), 'Etkinlik kaybı: Renk Çarkı');
  assert.equal(cleanLedgerText(null, 'activity_spend'), null);
  assert.equal(neutralLabel('x'), 'Etkinlik');
});

test('yeni kayıtların açıklamasına girecek metin: eski terim içeriyorsa kullanılmaz', () => {
  assert.equal(safeLabelPart('Renk Çarkı'), 'Renk Çarkı');
  assert.equal(safeLabelPart('  Renk Çarkı  '), 'Renk Çarkı');
  assert.equal(safeLabelPart('Wild King bahsi'), '');
  assert.equal(safeLabelPart(''), '');
  assert.equal(safeLabelPart(undefined), '');
});

test('metadata maskeleme girdiyi DEĞİŞTİRMEZ ve değişiklik olup olmadığını bildirir', () => {
  const meta = { game: 'king-bahsi', orderId: 'o1', reason: 'King Bahsi', nested: { a: ['Renk Çarkı', 'bahis'] }, n: 5 };
  const snapshot = JSON.parse(JSON.stringify(meta));
  const { value, changed } = cleanLegacyDeep(meta);
  assert.equal(changed, true);
  assert.deepEqual(meta, snapshot); // özgün nesne aynen duruyor
  assert.deepEqual(value, { game: '(eski kayıt)', orderId: 'o1', reason: '(eski kayıt)', nested: { a: ['Renk Çarkı', '(eski kayıt)'] }, n: 5 });
  assert.deepEqual(cleanLegacyDeep({ game: 'renk-carki' }), { value: { game: 'renk-carki' }, changed: false });
  assert.deepEqual(cleanLegacyDeep(null), { value: null, changed: false });
});

test('yönetici yanıtı: eski satırda özgün değer ayrıca verilir (denetim), temiz satırda alan eklenmez', () => {
  assert.deepEqual(adminLedgerText('Wild King bahsi', 'activity_spend'), { description: 'Etkinlik kaybı', descriptionRaw: 'Wild King bahsi', legacy: true });
  assert.deepEqual(adminLedgerText('Etkinlik kaybı: Renk Çarkı', 'activity_spend'), { description: 'Etkinlik kaybı: Renk Çarkı' });
  assert.deepEqual(adminLedgerText(undefined, 'x'), { description: null });
  const raw = { game: 'king-bahsi', reason: 'x' };
  assert.deepEqual(adminAuditMeta(raw), { metadata: { game: '(eski kayıt)', reason: 'x' }, metadataRaw: raw, legacy: true });
  assert.deepEqual(adminAuditMeta({ game: 'renk-carki' }), { metadata: { game: 'renk-carki' } });
});
