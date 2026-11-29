// Paket 1 — mali işlem işareti (veritabanı koruması, migration 128).
//
// Coin üretme / düşme, Fasulye düzeltme, bayi stoğu, elle ödeme onayı, Coin paketleri, maaş tablosu ve ekonomi ayarları
// veritabanında bir tetikleyiciyle korunur: bu satırlar yalnızca işlemde `trlive.finance_actor` = finance_owners'taki bir
// hesap kimliği ise yazılabilir. İşareti yalnızca requireOwner (owner + 2FA'lı oturum) koyar; tx() ve query() işlemin
// başında SET LOCAL ile veritabanına iletir.
//
// Neden: koruma yalnızca uygulama kodunda olsaydı eski bir sürüme (ör. 2.160.0) dönüldüğünde yardımcı admin ve admin
// Coin yetkisini geri alırdı. Eski kod bu işareti bilmez → eski sürümde bu mali işlemler KİMSEYE açık değildir.
import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();

/** fn'i (ve ondan doğan tüm async işleri) mali işlem işaretiyle çalıştırır. */
export const runAsFinanceActor = (userId, fn) => store.run({ actor: String(userId) }, fn);

/** İçinde bulunulan isteğin mali işlem işareti (yoksa null). */
export const currentFinanceActor = () => store.getStore()?.actor ?? null;
