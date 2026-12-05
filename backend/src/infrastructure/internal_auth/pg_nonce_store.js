// HMAC nonce deposu (PostgreSQL, migration 136 internal_nonces). Birden çok süreç/çekirdek aynı tabloyu paylaşır;
// bellek deposunun (hmac.js memoryNonceStore) tek süreç sınırı burada yoktur.
// claim: nonce ilk kez görülüyorsa true. Benzersiz anahtar sayesinde aynı anda gelen iki kopyadan yalnız biri kazanır.
// 10 dakikadan eski nonce'lar cleanupInternal ile silinir; o yaştaki bir isteği zaten ±120 sn zaman sınırı reddeder.
export function pgNonceStore(query) {
  return {
    async claim(nonce) {
      const r = await query('INSERT INTO internal_nonces (nonce) VALUES ($1) ON CONFLICT (nonce) DO NOTHING RETURNING nonce', [nonce]);
      return r.rowCount === 1;
    },
  };
}
