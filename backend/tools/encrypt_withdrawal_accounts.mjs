#!/usr/bin/env node
// Eski çekim taleplerindeki düz metin ödeme bilgisini (IBAN / cüzdan adresi) şifreler — İSTEĞE BAĞLI, tek seferlik.
//
// Ön koşullar (docs/FINANS_ANAHTAR_YONETIMI.md):
//   1) FIN_DATA_KEYS / FIN_DATA_KEY_ID / FIN_HASH_KEY sunucu ortamında tanımlı ve anahtarın ÇEVRİMDIŞI YEDEĞİ alınmış.
//      (Anahtar kaybolursa şifreli IBAN'lar geri okunamaz.)
//   2) Güncel veritabanı yedeği alınmış.
//   3) Migration sahibi rolünün bağlantısı (DATABASE_URL): uygulama rolünün usd_withdrawals.account üzerinde UPDATE yetkisi
//      YOKTUR (deploy/oracle/db_roles.sql) — bu bilinçli.
//
// Kullanım (backend klasöründen):
//   node tools/encrypt_withdrawal_accounts.mjs              → yalnız sayar (değişiklik yok)
//   node tools/encrypt_withdrawal_accounts.mjs --apply --anahtar-yedegi-alindi
//   node tools/encrypt_withdrawal_accounts.mjs --decrypt --apply   → geri alma: düz metne geri yazar
// Çıktıya ödeme bilgisi YAZILMAZ; yalnız sayılar.
import pg from 'pg';
import { encryptField, decryptField, finHash, finCryptoStatus } from '../src/modules/finance/fin_crypto.js';
import { maskAccount } from '../src/middleware/security/redact.js';

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const decrypt = args.has('--decrypt');
const st = finCryptoStatus();
if (!st.ready) { console.error(`Şifreleme anahtarı hazır değil: ${st.error ?? 'FIN_DATA_KEYS / FIN_HASH_KEY eksik'}`); process.exit(2); }
if (apply && !decrypt && !args.has('--anahtar-yedegi-alindi')) {
  console.error('Önce anahtarın çevrimdışı yedeğini alın ve --anahtar-yedegi-alindi ile onaylayın.'); process.exit(2);
}
if (!process.env.DATABASE_URL) { console.error('DATABASE_URL gerekli (migration sahibi rolü).'); process.exit(2); }

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
let done = 0; let skipped = 0;
try {
  await client.query('BEGIN');
  const rows = (await client.query(
    decrypt ? `SELECT id, user_id, account_enc, account_key_id FROM usd_withdrawals WHERE account_enc IS NOT NULL FOR UPDATE`
      : `SELECT id, user_id, account FROM usd_withdrawals WHERE account_enc IS NULL AND account IS NOT NULL FOR UPDATE`,
  )).rows;
  for (const w of rows) {
    if (decrypt) {
      const plain = decryptField(w.account_enc, w.account_key_id, `usd_withdrawals:account:${w.user_id}`);
      if (apply) await client.query(`UPDATE usd_withdrawals SET account = $2, account_enc = NULL, account_key_id = NULL, account_hash = NULL WHERE id = $1`, [w.id, plain]);
    } else {
      const plain = String(w.account);
      if (plain.includes('*')) { skipped += 1; continue; } // zaten maskeli (tam değer yok) — dokunulmaz
      const { enc, keyId } = encryptField(plain, `usd_withdrawals:account:${w.user_id}`);
      // Yazmadan önce aynı anahtarla geri çözülebildiği doğrulanır.
      if (decryptField(enc, keyId, `usd_withdrawals:account:${w.user_id}`) !== plain) throw new Error('Doğrulama başarısız; hiçbir şey yazılmadı.');
      if (apply) {
        await client.query(`UPDATE usd_withdrawals SET account = $2, account_enc = $3, account_key_id = $4, account_hash = $5 WHERE id = $1`,
          [w.id, maskAccount(plain), enc, keyId, finHash(`raw:${plain.trim().replace(/\s+/g, ' ')}`)]);
      }
    }
    done += 1;
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
} catch (e) {
  await client.query('ROLLBACK');
  console.error('Hata, değişiklik yok:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
console.log(`${decrypt ? 'Çözülecek' : 'Şifrelenecek'} talep: ${done}, atlanan (maskeli): ${skipped}. ${apply ? 'YAZILDI.' : 'Deneme: hiçbir şey yazılmadı (--apply ile yazılır).'}`);
