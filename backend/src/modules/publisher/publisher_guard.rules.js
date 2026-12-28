// Yayıncı Güvenliği — karar kuralları (saf: ağ ve veritabanı yok).
//
// Ne kesin, ne değil:
//  * Aynı cihaz: kurulum kimliği ya da uygulamaya özel Android kimliği başka bir yayıncıya aitse KESİN ret.
//  * Aynı kişi : doğrulanmış kimlik özeti başka bir yayıncıdaysa KESİN ret. Kimliği doğrulanmamış iki hesabın aynı kişiye ait
//    olduğu cihaz ve iletişim bilgisinden kesin anlaşılamaz: bu durumda yalnız "incele" denir, ret denmez.
//  * Zayıf işaretler (geçmiş cihaz, silinmiş hesaba ait numara, emülatör) tek başına ceza doğurmaz: incelemeye gider.
//  * IP adresi tek başına hiçbir kararı etkilemez (aile, yurt, işyeri aynı bağlantıdadır). Yalnız aynı model + ortadan kaybolan
//    yayıncı telefonuyla birlikte "incele" dedirtir (fabrika ayarı şüphesi); ret dedirtmez.
import crypto from 'node:crypto';

export const MESSAGES = Object.freeze({
  publisher_device_taken: 'Bu cihaz daha önce bir yayıncı hesabıyla eşleştirilmiştir. Farklı bir hesapla yeni yayıncı başvurusu yapılamaz.',
  publisher_person_taken: 'Doğrulanmış kimliğinizle daha önce bir yayıncı hesabı oluşturulmuştur. Yayıncı işlemlerinizi mevcut hesabınız üzerinden sürdürmelisiniz.',
  publisher_device_verify: 'Yeni cihazınızı yayıncı hesabınıza güvenli biçimde bağlamak için doğrulama işlemini tamamlayın.',
  publisher_review: 'Yayıncı başvurunuz güvenlik incelemesine alınmıştır.',
  publisher_app_required: 'Yayıncı işlemleri yalnızca telefondaki güncel TR Live uygulamasından yapılabilir. Uygulamayı güncelleyip yeniden giriş yapın.',
  publisher_contact_required: 'Yayıncı olmak için önce telefon numaranı ya da e-posta adresini doğrula.',
  publisher_person_required: 'Yayıncı olmak için kimlik doğrulaman tamamlanmalı.',
  publisher_restricted: 'Yayıncılığınız güvenlik nedeniyle kısıtlandı. Hata olduğunu düşünüyorsanız itiraz edebilirsiniz.',
});

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
/** Cihazın özeti. Girdi rastgele 32 karakter ya da telefonda üretilmiş özettir; kişi bilgisi içermez. */
export const installRef = (id) => sha(`trlive-device:install:${id}`);
export const androidRef = (key) => sha(`trlive-device:android:${key}`);

/** Google belgesinin istenebildiği işler. */
export const PURPOSES = Object.freeze(['application', 'device']);

/** Google belgesinin bağlandığı istek: belge yalnız bu kişi, bu tek kullanımlık değer ve bu cihaz için geçerlidir. */
export const proofBind = (userId, secret, key) => `trlive-publisher:${userId}:${secret}:${key ?? ''}`;
export const proofHash = (userId, secret, key) => sha(proofBind(userId, secret, key));

/** Google'ın cihaz sonucu: gerçek, sertifikalı Android telefon mu? */
export const genuineDevice = (payload) => {
  const v = payload?.deviceIntegrity?.deviceRecognitionVerdict;
  return Array.isArray(v) && (v.includes('MEETS_DEVICE_INTEGRITY') || v.includes('MEETS_STRONG_INTEGRITY'));
};

export const LIMITS = Object.freeze({ attemptsForReview: 3, transfersPerMonth: 3, signupsOnDevice: 4, maxTempRestrictDays: 30, proofAgeDays: 7, pilots: 10 });

/**
 * Doğrulama yolu (e-posta, numara, iki adımlı kod) yeni telefon için kanıt sayılır mı? Yayıncı olunduğunda zaten vardıysa ya da bir
 * haftadır duruyorsa. Yoksa hesabı çalan kişi kendi e-postasını ekleyip o e-postaya gelen kodla kendi telefonunu bağlardı.
 */
export const trustedSince = (at, claimedAt, now = Date.now()) => Boolean(at) && (new Date(at) <= new Date(claimedAt) || now - new Date(at).getTime() > LIMITS.proofAgeDays * 86400e3);

/** Süresiz kısıtlama (kanıtlanmış ihlal). Postgres 'infinity' JavaScript'te tarih sayılmadığı için uzak bir tarih kullanılır. */
export const FOREVER = '9999-12-31T00:00:00Z';
export const publisherRestricted = (x, now = Date.now()) => Boolean(x?.publisher_restricted_until && new Date(x.publisher_restricted_until).getTime() > now);

/**
 * Başvuru kararı. f (olgular):
 *  restricted, hasDevice, deviceTaken, personTaken, personVerified, personRequired, contactVerified, emulator, attestation
 *  ('ok'|'unknown'|'bad'|'none'), attestationMode ('off'|'review'|'required'), contactMatch, nameMatch, pastDevice,
 *  attempts, signups, newAccount, closed, reviewed (yönetim bu başvuruyu inceleyip onayladı), owner (zaten yayıncı),
 *  possibleReset (başka yayıncının ortadan kaybolan telefonuna çok benziyor), unknownDevice (yayıncının bağlı cihazları var ama bu onlardan değil), byAdmin
 * Dönüş: { action: 'allow'|'verify'|'review'|'reject', level: 'low'|'medium'|'high'|'confirmed', code, reasons }
 */
export function decide(f) {
  const out = (action, level, code, reasons) => ({ action, level, code, reasons });
  if (f.restricted) return out('reject', 'confirmed', 'publisher_restricted', ['restricted']);
  if (f.personTaken) return out('reject', 'high', 'publisher_person_taken', ['person_taken']);
  if (f.deviceTaken) return out('reject', 'high', 'publisher_device_taken', ['device_taken']);
  if (!f.hasDevice && !f.byAdmin) return out('reject', 'medium', 'publisher_app_required', ['no_device']);
  // Zaten yayıncı olan hesap, bağlı olmayan bir telefondan ajansa katılarak cihaz doğrulamasını atlayamaz.
  if (f.owner && f.unknownDevice && !f.byAdmin) return out('verify', 'medium', 'publisher_device_verify', ['unknown_device']);
  if (f.personRequired && !f.personVerified && !f.owner) return out('verify', 'medium', 'publisher_person_required', ['person_unverified']);

  const high = [];
  if (f.closed) high.push('account_closed');
  if (f.contactMatch) high.push('contact_of_other_publisher');
  if (f.nameMatch) high.push('legal_name_of_other_publisher');
  if (f.pastDevice) high.push('used_other_publishers_device');
  if (f.possibleReset) high.push('possible_reset');
  if (f.emulator) high.push('emulator');
  // iPhone uygulaması ve Apple doğrulaması yok: iPhone olduğunu söyleyen istek kendiliğinden kabul edilmez.
  if (f.platform === 'ios' && !f.byAdmin) high.push('platform_unverified');
  if (f.attempts >= LIMITS.attemptsForReview) high.push('repeated_applications');
  if (!f.byAdmin && f.attestationMode !== 'off') {
    if (f.attestation === 'bad') high.push('attestation_failed');
    else if (f.attestationMode === 'required' && f.attestation !== 'ok') high.push('attestation_missing');
  }
  if (high.length && !f.reviewed) return out('review', 'high', 'publisher_review', high);

  const medium = [];
  if (f.newAccount) medium.push('new_account');
  if (f.signups >= LIMITS.signupsOnDevice) medium.push('many_accounts_on_device');
  if (medium.length && !f.contactVerified && !f.owner && !f.byAdmin) return out('verify', 'medium', 'publisher_contact_required', medium);
  return out('allow', high.length ? 'high' : medium.length ? 'medium' : 'low', null, [...high, ...medium]);
}

/** Yeni cihaz kararı (kişi güçlü doğrulamayı geçtikten sonra). Dönüş: { action: 'allow'|'review'|'reject', level, reasons } */
export function decideTransfer(f) {
  if (f.deviceTaken) return { action: 'reject', level: 'high', code: 'publisher_device_taken', reasons: ['device_taken'] };
  const why = [];
  if (f.emulator) why.push('emulator');
  if (f.transfers >= LIMITS.transfersPerMonth) why.push('too_many_transfers');
  if (f.attestationMode !== 'off' && f.attestation === 'bad') why.push('attestation_failed');
  if (f.attestationMode === 'required' && f.attestation !== 'ok') why.push('attestation_missing');
  if (!f.strong) why.push('no_strong_verification');
  return why.length ? { action: 'review', level: 'high', code: 'publisher_review', reasons: [...new Set(why)] } : { action: 'allow', level: 'low', code: null, reasons: [] };
}
