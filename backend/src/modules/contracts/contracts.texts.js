// Uygulamayla birlikte gelen sözleşme metinleri (texts/<tür>.<dil>.md). Sunucu açılışında bir kez yayımlanır.
//
// Metin değişince BUILTIN_VERSION artırılır: yayımlanmış sürüm veritabanında değiştirilemez, yeni metin yeni sürümdür.
// Türkçe metin geçerlidir; İngilizcesi Türkçe kullanmayanlar içindir (kabul kaydına hangi dilde okunduğu yazılır).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'texts');

/** Yerleşik metinlerin sürümü (yıl.sıra). */
export const BUILTIN_VERSION = '27.1';

export const BUILTIN = Object.freeze({
  agency: { title: 'TR Live Ajansı Katılım Hizmet Sözleşmesi', titleEn: 'TR Live Agency Registration Service Agreement' },
  broadcaster: { title: 'Canlı Yayıncı Katılım Hizmet Sözleşmesi', titleEn: 'Live Streaming Host Onboarding Service Agreement' },
  dealer: { title: 'Bayilik Sözleşmesi', titleEn: 'Dealer Agreement' },
  invite: { title: 'Davet Merkezi Kullanıcı Sözleşmesi', titleEn: 'Invitation Center User Agreement' },
});

/** Yerleşik metin (satır sonları ve baştaki/sondaki boşluk düzeltilmiş). */
export function builtinText(kind, lang = 'tr') {
  return fs.readFileSync(path.join(DIR, `${kind}.${lang}.md`), 'utf8').replace(/\r\n?/g, '\n').trim();
}
