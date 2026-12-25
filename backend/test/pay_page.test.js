// /pay sayfasının betiği: Coin yanlış kişiye gitmesin. Betik, küçük bir sahte sayfa (DOM) üzerinde gerçekten çalıştırılır.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { renderPayPage } from '../src/modules/payments/pay_page.js';

function openPage() {
  const html = renderPayPage({ nonce: 'n' });
  const script = html.slice(html.indexOf('>', html.indexOf('<script nonce=')) + 1, html.lastIndexOf('</script>'));
  class El {
    constructor(id) { this.id = id; this.className = ''; this.value = ''; this.disabled = false; this.kids = []; this.on = {}; this.text = ''; }
    set textContent(v) { this.text = String(v); this.kids = []; }
    get textContent() { return this.text + this.kids.map((k) => k.textContent).join(' '); }
    appendChild(k) { this.kids.push(k); return k; }
    setAttribute() {}
    replaceWith() {}
    addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }
    fire(type, e = {}) { for (const fn of this.on[type] ?? []) fn(e); }
  }
  const els = {};
  for (const m of html.matchAll(/id="([\w-]+)"/g)) els[m[1]] = new El(m[1]);
  els.who.className = 'who hide'; els.go.disabled = true;
  const waiting = []; const posted = [];
  const settle = async () => { for (let i = 0; i < 12; i++) await null; };
  const reply = (d) => ({ ok: true, status: 200, json: async () => d });
  vm.runInNewContext(script, {
    document: { getElementById: (id) => els[id], createElement: () => new El() },
    location: { search: '', href: '' }, history: { replaceState() {} }, navigator: {}, URLSearchParams, setTimeout: () => 0, clearTimeout() {},
    fetch: (path, opt = {}) => {
      if (path === '/pay/api/config') return Promise.resolve(reply({ enabled: true, packages: [{ id: 'p1', coins: 1000, bonusCoins: 0, priceTry: 10 }], providers: [{ id: 'bank', name: 'Havale' }] }));
      if (opt.method === 'POST') { posted.push(JSON.parse(opt.body)); return new Promise(() => {}); }
      return new Promise((resolve) => { waiting.push({ id: new URL(path, 'https://x').searchParams.get('id'), answer: (name) => resolve(reply({ user: { publicId: path.match(/id=(\d+)/)[1], displayName: name } })) }); });
    },
  });
  const type = (v) => { els.pid.value = v; els.pid.fire('input'); };
  return { els, waiting, posted, settle, type };
}

test('geç gelen arama yanıtı eski kişiyi yeniden seçmez; sipariş ekranda görünen kişiye gider', async () => {
  const p = openPage(); await p.settle();
  p.type('11111111'); p.els.find.onclick();
  p.type('22222222'); p.els.find.onclick();
  p.waiting.find((w) => w.id === '22222222').answer('İkinci Kişi'); await p.settle();
  p.waiting.find((w) => w.id === '11111111').answer('Birinci Kişi'); await p.settle(); // yavaş yanıt sonradan geldi
  assert.match(p.els.who.textContent, /İkinci Kişi/);
  assert.doesNotMatch(p.els.who.textContent, /Birinci/);
  p.els.pks.kids[0].onclick(); p.els.pvs.kids[0].onclick();
  assert.equal(p.els.go.disabled, false);
  p.els.go.onclick();
  assert.equal(p.posted[0].publicId, '22222222');
});

test('ID değiştirilince seçili kişi bırakılır: yeniden aranmadan ödeme yapılamaz', async () => {
  const p = openPage(); await p.settle();
  p.type('11111111'); p.els.find.onclick();
  p.waiting[0].answer('Birinci Kişi'); await p.settle();
  p.els.pks.kids[0].onclick(); p.els.pvs.kids[0].onclick();
  assert.equal(p.els.go.disabled, false);
  p.type('33333333');
  assert.equal(p.els.go.disabled, true, 'eski kişiye ödeme düğmesi kapandı');
  assert.match(p.els.who.className, /hide/);
  p.els.go.onclick();
  assert.equal(p.posted.length, 0);
});
