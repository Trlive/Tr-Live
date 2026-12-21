// Toptan (bayi) paket kataloğu: bayi stok siparişi (payments) ve bayi bakiye talebi (dealers) aynı listeyi kullanır.
//
// v2.178: dealers/dealer_topup.service.js'ten taşındı (davranış aynı). Ödeme katmanı bu listeyi bayi modülünden
// okuduğu için dealers <-> payments döngüsel bağımlılığı vardı; katalog ödeme katmanına alındı, bayi modülü buradan
// okur ve aynı adlarla dışa verir (eski içe aktarmalar bozulmaz). Bkz. docs/MODUL_BAGIMLILIK_HARITASI.md

// Toptan bakiye paketleri (sunucuda sabit; istemci coin miktarını kendi belirleyemez — paket koduyla seçer).
// priceTry / listTry yalnızca GÖSTERİM amaçlıdır (bayinin platform DIŞINDA ödeyeceği toptan bedel ile perakende karşılığı);
// uygulama içinde HİÇBİR tahsilat yapılmaz. Yönetici, bedelin tahsil edildiğini teyit edince talebi onaylar.
export const DEALER_TOPUP_PACKAGES = [
  // v2.188.0: web fiyatının %8 altı (7.000 Coin = 42,99 TL; 50 TL'ye yuvarlı). Veritabanındaki paketler migration 164 ile.
  { code: 'D_100K', coins: 100_000n, priceTry: 550, listTry: 614, label: '100.000 Coin' },
  { code: 'D_500K', coins: 500_000n, priceTry: 2850, listTry: 3071, label: '500.000 Coin' },
  { code: 'D_1M', coins: 1_000_000n, priceTry: 5650, listTry: 6141, label: '1.000.000 Coin' },
  { code: 'D_5M', coins: 5_000_000n, priceTry: 28250, listTry: 30707, label: '5.000.000 Coin' },
];

/** Yönetimden düzenlenen toptan paketler (dealer_packages); tablo yoksa / boşsa sabit liste. */
export async function loadPackages(run, { all = false } = {}) {
  try {
    const rows = (await run(`SELECT * FROM dealer_packages ${all ? '' : 'WHERE active'} ORDER BY sort_order, coins`)).rows;
    if (rows.length || all) {
      return rows.map((r) => ({ code: r.code, coins: BigInt(r.coins), priceTry: Number(r.price_try), listTry: Number(r.list_try), label: r.label, active: r.active, sortOrder: r.sort_order, bonusCoins: BigInt(r.bonus_coins ?? 0) }));
    }
  } catch (e) {
    if (e?.code !== '42P01') throw e;
  }
  return DEALER_TOPUP_PACKAGES;
}

/** Toplu iskontoda bayi fiyatı: liste (web) fiyatı × (1 − oran%), 50 TL'ye yuvarlı, en az 50 TL. */
export const dealerPriceFor = (listTry, percent) => Math.max(50, Math.round((Number(listTry) * (100 - Number(percent))) / 100 / 50) * 50);
