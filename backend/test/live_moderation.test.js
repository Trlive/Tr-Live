// Canlı yayın ihlal kuralları (saf fonksiyonlar): puan merdiveni, kare eşikleri, yayın izni, mesajlar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, LADDER, banAfterRevoke, frameVerdict, penaltyFor, violationMessage, durationText } from '../src/modules/moderation/live_moderation.rules.js';
import { publishPolicy, liveBanned, liveBanText } from '../src/modules/rooms/publish_policy.rules.js';
import { translateMessage } from '../src/shared/i18n/translate.js';

test('ceza merdiveni: 1 uyarı, 2 → 1 saat, 3–4 → 1 gün, 5–6 → 1 hafta, 7+ → 30 gün', () => {
  assert.deepEqual(penaltyFor(0), { action: 'warning', minutes: 0 });
  assert.deepEqual(penaltyFor(1), { action: 'warning', minutes: 0 });
  assert.deepEqual(penaltyFor(2), { action: 'ban', minutes: 60 });
  assert.deepEqual(penaltyFor(3), { action: 'ban', minutes: 1440 });
  assert.deepEqual(penaltyFor(4), { action: 'ban', minutes: 1440 });
  assert.deepEqual(penaltyFor(5), { action: 'ban', minutes: 7 * 1440 });
  assert.deepEqual(penaltyFor(6), { action: 'ban', minutes: 7 * 1440 });
  assert.deepEqual(penaltyFor(7), { action: 'ban', minutes: 30 * 1440 });
  assert.deepEqual(penaltyFor(40), { action: 'ban', minutes: 30 * 1440 });
  assert.equal(LADDER.length, 5);
});

test('kategori puanları: ağır ihlal ilk seferde 24 saat, sigara/alkol ilk seferde uyarı', () => {
  for (const k of ['nudity', 'sexual', 'underage']) assert.equal(penaltyFor(CATEGORIES[k].points).minutes, 1440, k);
  for (const k of ['smoking', 'alcohol', 'suggestive', 'other']) assert.equal(penaltyFor(CATEGORIES[k].points).action, 'warning', k);
  for (const k of ['drugs', 'weapon', 'violence']) assert.equal(penaltyFor(CATEGORIES[k].points).minutes, 60, k);
});

test('iptal sonrası yasak: kalan ihlal kendi tarihindeki puanla yeniden değerlendirilir, hiç uzamaz', () => {
  const now = Date.UTC(2026, 11, 20); const h = 3600e3; const d = 24 * h;
  const row = (points, ago, banHours) => ({ points, created_at: new Date(now - ago), ban_until: banHours ? new Date(now - ago + banHours * h) : null });
  // İkinci ağır ihlal, birincisi yüzünden 7 gün yazılmıştı; birincisi iptal edildi → kendi başına 24 saat.
  assert.equal(banAfterRevoke([row(3, 2 * h, 168)], now), now - 2 * h + 24 * h);
  // Kısaltılınca süresi çoktan dolmuş olan yasak kalkar.
  assert.equal(banAfterRevoke([row(3, 3 * d, 168)], now), null);
  // Araya giren uyarı puanı hâlâ sayılır: 1 + 2 = 3 puan → 24 saat.
  assert.equal(banAfterRevoke([row(1, 5 * h), row(2, 2 * h, 168)], now), now - 2 * h + 24 * h);
  // Eski (daha kısa) yazılmış yasak uzatılmaz; 30 günden eski puan sayılmaz.
  assert.equal(banAfterRevoke([row(3, 40 * d), row(3, 1 * h, 24)], now), now - 1 * h + 24 * h);
  assert.equal(banAfterRevoke([row(3, 1 * d), row(3, 1 * h, 24)], now), now - 1 * h + 24 * h);
  assert.equal(banAfterRevoke([], now), null);
});

test('kare eşikleri fotoğraftan yüksek: açık / şüpheli / temiz', () => {
  assert.equal(frameVerdict({ porn: 0.9 }), 'explicit');
  assert.equal(frameVerdict({ hentai: 0.92 }), 'explicit');
  assert.equal(frameVerdict({ porn: 0.5, hentai: 0.45 }), 'explicit');
  assert.equal(frameVerdict({ porn: 0.8 }), 'suggestive', 'fotoğrafta reddedilen 0.8 canlıda tek başına yayını kesmez');
  assert.equal(frameVerdict({ sexy: 0.95 }), 'suggestive');
  assert.equal(frameVerdict({ neutral: 0.9, sexy: 0.6 }), 'ok');
  assert.equal(frameVerdict(null), 'ok');
});

test('yayın izni: yasak süren koltuktaki kişi yayın yapamaz, süresi geçince yapabilir', () => {
  const room = { room_type: 'video', muted_seats: [] };
  const future = new Date(Date.now() + 3600e3).toISOString();
  const past = new Date(Date.now() - 1000).toISOString();
  assert.equal(publishPolicy(room, { seat_index: 0 }).canPublish, true);
  assert.equal(publishPolicy(room, { seat_index: 0, live_banned_until: future }).canPublish, false);
  assert.equal(publishPolicy(room, { seat_index: 0, live_banned_until: past }).canPublish, true);
  assert.equal(liveBanned({ live_banned_until: null }), false);
  assert.equal(liveBanned({ live_banned_until: future }), true);
});

test('mesajlar Türkçe ve İngilizceye çevrilebilir', () => {
  const until = '2026-12-20T10:00:00Z'; // TSİ 13:00
  const t = liveBanText(until);
  assert.match(t, /20\.12 13:00 tarihine kadar/);
  assert.match(translateMessage(t, 'en'), /until 20\.12 13:00/);
  assert.match(violationMessage({ category: 'smoking', action: 'warning' }), /^Uyarı: Sigara/);
  assert.match(violationMessage({ category: 'nudity', action: 'ban', minutes: 1440, until }), /Çıplaklık nedeniyle .*1 gün boyunca \(20\.12 13:00/);
  assert.equal(durationText(60), '1 saat');
  assert.equal(durationText(7 * 1440), '7 gün');
});
