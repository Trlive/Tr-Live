// "Para hareketi kaydedildi" işareti (istek başına).
//
// Neden: Idempotency-Key koruması hata alan isteğin anahtarını siler ki kullanıcı yeniden deneyebilsin. Ama hata, para
// hareketi KAYDEDİLDİKTEN sonra gelirse (ör. yanıt için yapılan okuma sorgusu veritabanına ulaşamadı) anahtarı silmek
// aynı işlemin ikinci kez yapılması demektir. tx() burada işlemin para defterine yazıp yazmadığını izler; idempotent()
// yanıtı verirken buna bakar.
//
// Ölçüt tek ve kesindir: bakiye değiştiren her işlem aşağıdaki defterlerden en az birine satır yazar (günlük mutabakat bunu
// denetler, bkz. wallet/reconcile.service.js). Defter satırı kaydedildiyse para hareket etmiştir. Tek istisna sahibin şanslı
// havuza eklediği Coin'dir: kimsenin bakiyesi değişmediği için defter satırı yoktur, havuz satırının kendisi sayılır.
import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();
const LEDGER_INSERT = /\bINSERT\s+INTO\s+(?:wallet_transactions|usd_transactions|dealer_transactions|activity_ledger|lucky_pools)\b/i;

/** Sorgu bir para defterine satır yazıyor mu. */
export const writesLedger = (sql) => LEDGER_INSERT.test(sql);

/** fn'i (ve ondan doğan async işleri) izleyerek çalıştırır. mark.state: null | 'unknown' (COMMIT yanıtı gelmedi) | 'committed'. */
export function trackMoney(fn) {
  const mark = { state: null };
  return store.run(mark, () => fn(mark));
}

/** İçinde bulunulan isteğin işareti (izlenmiyorsa null). */
export const moneyMark = () => store.getStore() ?? null;
