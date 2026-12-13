// Kur / maaş tablosu para döngüsü denetimi. system/app_config.service.js'den taşındı (davranış aynı): system modülü
// ajans ve oyun modüllerini içe aktarmasın diye (modül döngüsü azaltma, test/module_graph.test.js).
import { getConfig, setSalaryLoopGuard } from '../system/app_config.service.js';
import { fail } from '../../shared/errors/http.js';
import { loadPayConfig } from '../payroll/agency_metrics.service.js';
import { cheapestDiamondsPerUsd, salaryLoopError } from '../payroll/paytable.rules.js';

/**
 * Fasulye→Coin kurları maaş tablosuyla para döngüsü kurmasın (bkz. paytable.rules.js salaryLoopError).
 * rates verilmezse kayıtlı kurlar, levels verilmezse kayıtlı tablolar kullanılır. Döngü varsa 400 fırlatır.
 * system/app_config.saveConfig bu fonksiyonu kayıt üzerinden çağırır (setSalaryLoopGuard, aşağıda).
 */
export async function assertNoSalaryLoop(run, rates = {}, levels = null) {
  const cfg = await getConfig();
  const pay = levels ?? await loadPayConfig(run);
  const diamondsPerUsd = cheapestDiamondsPerUsd(pay.levels, pay.videoLevels);
  for (const [k, label] of [['usdCoinsPerUsd', 'Fasulye → Coin kuru'], ['usdDealerCoinsPerUsd', 'Bayiye gönderim kuru'], ['usdCoinsPerUsdOthers', 'Başkasına Coin gönderme kuru']]) {
    const v = rates[k] ?? cfg[k];
    if (k === 'usdCoinsPerUsdOthers' && !(Number(v) > 0)) continue; // 0 = kendine kuruyla aynı (o zaten denetlendi)
    const msg = salaryLoopError({ coinsPerUsd: v, diamondsPerUsd, label });
    if (msg) throw fail(msg);
  }
}

setSalaryLoopGuard(assertNoSalaryLoop);
