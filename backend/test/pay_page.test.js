// /pay sayfasının betiği: Coin yanlış hesaba gitmesin, kod akışı doğru işlesin. Betik, küçük bir sahte sayfa (DOM) üzerinde
// gerçekten çalıştırılır.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { renderPayPage } from '../src/modules/payments/pay_page.js';

const PROVIDERS = [{ id: 'paytr', name: 'Kredi / banka kartı', currency: 'TRY', auto: true }, { id: 'usdt_trc20', name: 'USDT', currency: 'USDT', auto: true }];
const USER = { publicId: '11111111', displayName: 'Ayşe', avatarUrl: null, country: 'TR', level: 4 };
const DEALER = { name: 'Test Bayi', coinBalance: '2885504', packages: [{ code: 'd1', coins: 500000, bonusCoins: 0, priceTry: 2300 }] };

function openPage({ dealer = null, search = '', token = null, enabled = true, providers = PROVIDERS } = {}) {
  const html = renderPayPage({ nonce: 'n' });
  const script = html.slice(html.indexOf('>', html.indexOf('<script nonce=')) + 1, html.lastIndexOf('</script>'));
  class El {
    constructor(id) { this.id = id; this.className = ''; this.value = ''; this.disabled = false; this.kids = []; this.on = {}; this.text = ''; }
    set textContent(v) { this.text = String(v); this.kids = []; }
    get textContent() { return this.text + this.kids.map((k) => k.textContent).join(' '); }
    get children() { return this.kids; }
    appendChild(k) { this.kids.push(k); return k; }
    removeChild(k) { this.kids = this.kids.filter((x) => x !== k); return k; }
    setAttribute() {}
    replaceWith() {}
    addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }
    fire(type, e = {}) { for (const fn of this.on[type] ?? []) fn(e); }
    all() { return [this, ...this.kids.flatMap((k) => k.all())]; }
  }
  const els = {};
  for (const m of html.matchAll(/id="([\w-]+)"/g)) els[m[1]] = new El(m[1]);
  const calls = []; const waiting = []; const store = token ? { trpay: token } : {}; const timers = [];
  const settle = async () => { for (let i = 0; i < 20; i += 1) await null; };
  const ok = (d) => ({ ok: true, status: 200, json: async () => d });
  const bad = (status, d) => ({ ok: false, status, json: async () => d });
  const api = { me: () => ok({ user: USER, dealer }), code: () => ok({ resendSeconds: 180 }), login: () => ok({ token: 'T'.repeat(43) }) };
  vm.runInNewContext(script, {
    document: { getElementById: (id) => els[id], createElement: () => new El(), createElementNS: () => new El() },
    location: { search }, history: { replaceState() {} }, navigator: {}, URLSearchParams,
    sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout() {},
    fetch: (path, opt = {}) => {
      const body = opt.body ? JSON.parse(opt.body) : null;
      calls.push({ path, body, session: opt.headers?.['X-Pay-Session'] ?? null });
      if (path === '/pay/api/config') return Promise.resolve(ok({ enabled, usdtRateKurus: 5200, packages: [{ id: 'p1', coins: 192000, bonusCoins: 4000, priceTry: 520 }], providers }));
      if (path === '/pay/api/me') return Promise.resolve(api.me());
      if (path === '/pay/api/logout') return Promise.resolve(ok({ ok: true }));
      return new Promise((resolve) => { waiting.push({ path, body, done: (r) => resolve(r ?? (path.endsWith('/code') ? api.code() : api.login())) }); });
    },
  });
  const type = (id, v) => { els[id].value = v; els[id].fire('input'); };
  const enter = async () => {
    type('pid', '11111111'); els.get.onclick(); await settle(); waiting.pop().done(); await settle();
    type('code', '123456'); els.check.onclick(); await settle(); waiting.pop().done(); await settle();
  };
  return { html, els, calls, waiting, settle, type, enter, ok, bad, api, store, timers };
}
const packs = (p) => p.els.methods.all().filter((e) => e.className === 'pk');
const rows = (p) => p.els.methods.all().filter((e) => e.className === 'mh');
const sheetButton = (p, text) => p.els.box.all().find((e) => e.text === text && e.onclick);

test('giriş: "Al" ID yazılınca çıkar; kod gönderilince geri sayar; "Kontrol et" ancak 6 hane yazılınca açılır', async () => {
  const p = openPage(); await p.settle();
  assert.match(p.els.get.className, /hide/); assert.equal(p.els.check.disabled, true);
  p.type('pid', '11111111'); assert.doesNotMatch(p.els.get.className, /hide/); assert.equal(p.els.get.text, 'Al');
  p.els.get.onclick(); await p.settle();
  assert.deepEqual(p.waiting[0].body, { publicId: '11111111' });
  p.waiting.pop().done(); await p.settle();
  assert.match(p.els.msg.text, /Gönderme başarılı/); assert.equal(p.els.get.text, 'Tekrar al(180s)'); assert.equal(p.els.get.disabled, true);
  p.timers.pop()(); assert.equal(p.els.get.text, 'Tekrar al(179s)');
  p.type('code', '12345'); assert.equal(p.els.check.disabled, true);
  p.type('code', '123456'); assert.equal(p.els.check.disabled, false);
});

test('ID değiştirilince önceki hesaba giden kod bırakılır', async () => {
  const p = openPage(); await p.settle();
  p.type('pid', '11111111'); p.els.get.onclick(); await p.settle(); p.waiting.pop().done(); await p.settle();
  p.type('code', '123456'); p.type('pid', '22222222');
  assert.equal(p.els.code.value, '', 'kod kutusu boşaldı'); assert.equal(p.els.check.disabled, true);
  assert.equal(p.els.get.text, 'Al', 'yeni ID için hemen kod istenebilir');
});

test('kod hatalıysa hesap açılmaz; doğruysa hesap, yöntemler ve paketler görünür', async () => {
  const p = openPage(); await p.settle();
  p.type('pid', '11111111'); p.els.get.onclick(); await p.settle(); p.waiting.pop().done(); await p.settle();
  p.type('code', '000000'); p.els.check.onclick(); await p.settle();
  p.waiting.pop().done(p.bad(400, { message: 'Kod hatalı. 4 deneme hakkın kaldı.' })); await p.settle();
  assert.match(p.els.msg.text, /Kod hatalı/); assert.equal(p.store.trpay, undefined);
  p.type('code', '123456'); p.els.check.onclick(); await p.settle(); p.waiting.pop().done(); await p.settle();
  assert.equal(p.store.trpay, 'T'.repeat(43)); assert.equal(p.els['s-shop'].className, '');
  assert.match(p.els.who.textContent, /A\s+Ayşe \(TR;Lv\.4\)/, 'fotoğrafı olmayanın baş harfi'); assert.match(p.els.who.textContent, /11111111/);
  assert.equal(rows(p).length, 2); assert.equal(packs(p).length, 0, 'yöntemler kapalı gelir');
  rows(p)[0].onclick(); assert.equal(packs(p).length, 1); assert.match(packs(p)[0].textContent, /192K\+4K\s+520 ₺/);
  assert.match(p.els.tabs.className, /hide/, 'bayi olmayana bayi bölümü gösterilmez');
});

test('birkaç yöntem aynı anda açık kalır; USDT yönteminde fiyat ayarlanan kurla USDT gösterilir', async () => {
  const p = openPage(); await p.settle(); await p.enter();
  rows(p)[0].onclick(); rows(p)[1].onclick();
  assert.equal(packs(p).length, 2); assert.match(packs(p)[0].textContent, /520 ₺/); assert.match(packs(p)[1].textContent, /10 USDT/);
  rows(p)[0].onclick(); assert.equal(packs(p).length, 1); assert.match(packs(p)[0].textContent, /10 USDT/, 'biri kapanınca öteki açık kalır');
});

test('tek ödeme yöntemi varsa paketleri açık gelir; kapatılırsa kapalı kalır', async () => {
  const p = openPage({ providers: [PROVIDERS[1]], dealer: DEALER }); await p.settle(); await p.enter();
  assert.equal(packs(p).length, 1); rows(p)[0].onclick(); assert.equal(packs(p).length, 0);
  p.els['t-user'].onclick(); assert.equal(packs(p).length, 0);
});

test('kısa sayı uygulamadaki gibi: nokta ayraç, yuvarlamadan kesilir', async () => {
  const p = openPage({ dealer: { ...DEALER, packages: [2880000, 19999999, 999, 1999, 1250000000].map((coins, i) => ({ code: `d${i}`, coins, bonusCoins: 0, priceTry: 1 })) } });
  await p.settle(); await p.enter(); rows(p)[0].onclick();
  assert.deepEqual(packs(p).map((b) => b.kids[1].text), ['2.88M', '19.99M', '999', '1.99K', '1.25B']);
});

test('sipariş onaylanmadan açılmaz; oturumla ve yalnız seçilen paketle gider (istekte hesap numarası yok)', async () => {
  const p = openPage(); await p.settle(); await p.enter(); rows(p)[0].onclick();
  packs(p)[0].onclick();
  assert.match(p.els.box.textContent, /Ayşe \(11111111\)/); assert.equal(p.calls.filter((c) => c.path === '/pay/api/orders').length, 0);
  const pay = sheetButton(p, 'Öde'); pay.onclick(); pay.onclick(); // çift dokunma
  const sent = p.calls.filter((c) => c.path === '/pay/api/orders');
  assert.equal(sent.length, 1, 'çift dokunma iki sipariş açmaz');
  assert.deepEqual(sent[0].body, { kind: 'user', packageId: 'p1', provider: 'paytr' }); assert.equal(sent[0].session, 'T'.repeat(43));
});

test('bayi: sayfa bayi stokuyla açılır; "Kendi hesabım"a geçince kullanıcı paketi gider', async () => {
  const p = openPage({ dealer: DEALER }); await p.settle(); await p.enter(); rows(p)[0].onclick();
  assert.match(p.els.stock.textContent, /Test Bayi · Coin stoku\s+2\.885\.504/); assert.match(packs(p)[0].textContent, /500K\s+2\.300 ₺/);
  packs(p)[0].onclick(); sheetButton(p, 'Öde').onclick();
  assert.deepEqual(p.calls.at(-1).body, { kind: 'dealer', packageId: 'd1', provider: 'paytr' });
  p.els['t-user'].onclick(); assert.match(packs(p)[0].textContent, /192K/, 'açık yöntem bölüm değişince açık kalır');
  packs(p)[0].onclick(); sheetButton(p, 'Öde').onclick(); assert.equal(p.calls.at(-1).body.kind, 'user');
});

test('oturum düşünce giriş ekranına dönülür ve saklanan oturum silinir; Çıkış da siler', async () => {
  const p = openPage({ token: 'E'.repeat(43) }); p.api.me = () => p.bad(401, { message: 'Oturumun süresi doldu. Yeniden giriş yapın.', code: 'pay_session' });
  await p.settle();
  assert.equal(p.store.trpay, undefined); assert.equal(p.els['s-login'].className, ''); assert.match(p.els.msg.text, /süresi doldu/);
  const d = openPage(); await d.settle(); await d.enter(); d.els.out.onclick();
  assert.equal(d.store.trpay, undefined); assert.equal(d.els['s-login'].className, ''); assert.equal(d.calls.at(-1).path, '/pay/api/logout');
  assert.match(d.els['d-commit'].className, /hide/); await d.enter(); assert.equal(d.els['d-commit'].className, '', 'Taahhüt Mektubu hesap açılınca görünür'); assert.equal(packs(d).length, 0, 'yeni girişte yöntemler kapalı');
});

test('sayfa kapalıysa giriş yapılamaz; altta Yardım, Taahhüt Mektubu ve Kara Para Aklamayı Önleme açılır', async () => {
  const p = openPage({ enabled: false }); await p.settle();
  assert.match(p.els.msg.text, /kapalı/); assert.equal(p.els.pid.disabled, true);
  for (const [id, re] of [['d-help', /TR Live ID/], ['d-commit', /taahhüt/i], ['d-aml', /suç gelirlerinin aklanmasına/]]) {
    p.els[id].onclick(); assert.match(p.els.box.textContent, re);
  }
});

test('sayfa dışarıdan hiçbir dosya yüklemez (tek dosya; CSP nonce)', () => {
  const html = renderPayPage({ nonce: 'abc' });
  assert.deepEqual([...html.matchAll(/(?:src|href)="(https?:)?\/\//g)], []);
  assert.equal([...html.matchAll(/<(script|style)\b(?![^>]*nonce="abc")/g)].length, 0);
  assert.doesNotMatch(html, /yoho|mico/i);
});
