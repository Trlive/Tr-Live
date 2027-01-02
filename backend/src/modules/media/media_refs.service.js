/**
 * Dosyası silinen kullanıcı görsellerini kullanıldıkları yerlerden kaldırır: profil / kapak fotoğrafı, oda kapağı,
 * aile logosu, gönderi. Adres kayıtta kalırsa herkesin telefonu olmayan dosyayı ister (404) ve yerinde kırık resim görünür.
 * Özel mesajdaki fotoğraf bilerek kalır: sohbette "silinmiş fotoğraf" simgesi görünür, konuşmanın sırası bozulmaz.
 */
export async function detachUploads(c, urls) {
  if (!urls.length) return;
  await c.query(
    `UPDATE users SET
       avatar_url = CASE WHEN avatar_url = ANY($1::text[])
         THEN (CASE WHEN avatar_animated AND static_avatar_url <> ALL($1::text[]) THEN static_avatar_url END) ELSE avatar_url END,
       avatar_animated = CASE WHEN avatar_url = ANY($1::text[]) THEN FALSE ELSE avatar_animated END,
       static_avatar_url = CASE WHEN avatar_url = ANY($1::text[]) OR static_avatar_url = ANY($1::text[]) THEN NULL ELSE static_avatar_url END,
       cover_url = CASE WHEN cover_url = ANY($1::text[]) THEN NULL ELSE cover_url END,
       updated_at = NOW()
     WHERE avatar_url = ANY($1::text[]) OR static_avatar_url = ANY($1::text[]) OR cover_url = ANY($1::text[])`,
    [urls],
  );
  await c.query(`UPDATE rooms SET cover_url = NULL WHERE cover_url = ANY($1::text[])`, [urls]);
  await c.query(`UPDATE room_profiles SET cover_url = NULL WHERE cover_url = ANY($1::text[])`, [urls]); // sonraki oda bu kapakla açılmasın
  await c.query(`UPDATE room_profiles SET cover_anim_url = NULL WHERE cover_anim_url = ANY($1::text[])`, [urls]); // sabit kapak geri gelir
  await c.query(`UPDATE families SET logo_url = NULL WHERE logo_url = ANY($1::text[])`, [urls]);
  // Yalnız fotoğraftan oluşan gönderi yayından kalkar; yazısı olan gönderi yazısıyla kalır.
  await c.query(
    `UPDATE posts SET is_removed = is_removed OR body = '', image_url = CASE WHEN body = '' THEN image_url END WHERE image_url = ANY($1::text[])`,
    [urls],
  );
}
