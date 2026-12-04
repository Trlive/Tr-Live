import test from 'node:test';
import assert from 'node:assert/strict';
import { CoinWallet } from '../src/modules/games/game_wallet.service.js';

// Eski adlı bir oyun, kayıt adı ne olursa olsun, cüzdandan Coin hareketi yapamaz. Karar, veritabanına gidilmeden VERİLİR
// (erken dönüş): bu testler veritabanı gerektirmez, yalnızca modülün yüklenebilmesi için bağımlılıklar kurulu olmalıdır.
for (const [name, game] of [['Wild King', 'wild-king'], ['Wild King', 'game'], ['Oyun', 'king-bahsi'], ['King Bahsi', 'x'], ['Bahisli Çark', 'cark']]) {
  test(`eski adlı oyun reddedilir: ad="${name}" kimlik="${game}"`, async () => {
    const w = new CoinWallet(name, game);
    assert.deepEqual(await w.debit('u1', 200, 'tx-1', {}), { ok: false, error: 'GAME_RETIRED' });
    assert.deepEqual(await w.credit('u1', 2404, 'tx-2', {}), { ok: false, error: 'GAME_RETIRED' });
  });
}
