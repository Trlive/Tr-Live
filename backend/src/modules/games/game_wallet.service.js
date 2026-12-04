// Etkinlik (oyun) paketleri için Coin cüzdanı sözleşmesi. Coin TEKTİR (users.coins); bu sınıf yalnızca paketlere sabit bir
// arayüz (balance/debit/credit) sunar ve tüm hesabı tek ETKİNLİK servisine (activity_coins.service.js) devreder: hareket
// orada atomik + idempotent uygulanır ve AYRI `activity_ledger` defterine yazılır (normal `wallet_transactions`'a DEĞİL).
// Böylece etkinlik turları Mali Kayıtlar ekranını doldurmaz ama bakiye tek yerde kalır ve mutabakata dahildir.
import { spend as activitySpend, win as activityWin, coinBalance } from './activity_coins.service.js';
import { hasLegacyTerm } from '../../shared/legacy_terms.js';

export class CoinWallet {
  constructor(name = 'Etkinlik', game = 'activity') { this.name = name; this.game = game; }

  async balance(userId) { return coinBalance(userId); }

  debit(userId, amount, txId, meta) { return this.#move(userId, amount, txId, meta, 'spend'); }
  credit(userId, amount, txId, meta) { return this.#move(userId, amount, txId, meta, 'win'); }

  async #move(userId, amount, txId, meta, kind) {
    // Eski adlı etkinlik (ürün kararı) Coin hareketi YAPAMAZ: paket kaydı ne olursa olsun, eski bir adla ya da kimlikle
    // açılan cüzdanın isteği reddedilir.
    if (hasLegacyTerm(this.name) || hasLegacyTerm(this.game)) return { ok: false, error: 'GAME_RETIRED' };
    const n = Math.floor(Number(amount));
    if (!Number.isFinite(n)) return { ok: false, error: 'BAD_AMOUNT' };
    const o = { activity: this.game, provider: this.name, amount: Math.abs(n), txId, meta };
    const r = kind === 'spend' ? await activitySpend(userId, o) : await activityWin(userId, o);
    // Paket sözleşmesi: { ok, balance, balanceText, dup? } ya da { ok:false, error, balance? }.
    return r;
  }
}
