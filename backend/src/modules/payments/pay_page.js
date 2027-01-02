// /pay sayfası: tek dosya HTML (harici kaynak yok; CSP nonce). Akış: ID → uygulamaya gelen 6 haneli kod → hesap →
// ödeme yöntemi → paket → onay → ödeme → durum. Bayi hesabı aynı sayfada kendi stokunu bayi fiyatıyla alır.
import { PAY_LOGO } from './pay_logo.js';

export function renderPayPage({ nonce }) {
  return `<!doctype html>
<html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark"><meta name="theme-color" content="#0b0906"><meta name="robots" content="noindex">
<title>TR Live Çevrimiçi Yükleme</title>
<link rel="icon" href="${PAY_LOGO}">
<style nonce="${nonce}">
:root{--bg:#0b0906;--card:#17130c;--field:#1d180f;--line:#3a2e17;--gold:#f2b92a;--dim:#b3a584;--txt:#f6efdf;--ok:#2fd06b;--bad:#ff6b5e}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--txt);font:15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:560px;min-height:100vh;min-height:100dvh;margin:0 auto;padding:18px 16px 0;display:flex;flex-direction:column}
section{flex:1 0 auto}
button{font:inherit;color:inherit;cursor:pointer;background:none;border:0;padding:0}
button:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
header{display:flex;align-items:center;gap:10px;margin-bottom:6px}
header img{width:46px;height:46px;border-radius:13px;flex:none}
h1{flex:1;min-width:0;font-size:min(18px,4.2vw);font-weight:700;margin:0}
.out{color:var(--gold);background:#2a2110;border-radius:999px;padding:8px 14px;font-weight:600;min-height:36px}
.sub{color:var(--dim);margin:0 0 20px;font-size:14px}
label{display:block;font-weight:700;margin:0 0 8px}
.field{display:flex;align-items:center;background:var(--field);border:1px solid var(--line);border-radius:12px;margin-bottom:20px;min-height:50px}
.field:focus-within{border-color:var(--gold);box-shadow:0 0 0 1px var(--gold)}
input{flex:1;min-width:0;background:none;border:0;color:inherit;padding:13px 14px;font:inherit;font-size:16px;outline:0}
input::placeholder{color:#857856}
.get{color:var(--gold);font-weight:700;padding:12px 14px;white-space:nowrap}.get:disabled{color:#857856;font-weight:500;cursor:default}
.msg{min-height:20px;margin:-8px 0 14px;font-size:14px;color:var(--bad)}.msg.ok{color:var(--ok)}
.btn{display:block;width:100%;border-radius:999px;padding:14px 18px;min-height:50px;font-weight:700;font-size:16px;color:#1c1405;background:linear-gradient(180deg,#ffe08a,#f2b92a 55%,#c98a14)}
.btn:disabled{background:#2c2618;color:#857856;cursor:default}
.btn.alt{background:#2a2110;color:var(--txt)}
.who{display:flex;align-items:center;gap:12px;background:var(--card);border-radius:14px;padding:12px;margin:12px 0 14px}
.who img,.who .av{width:46px;height:46px;border-radius:50%;object-fit:cover;background:#2a2112;flex:none}
.who .av{display:flex;align-items:center;justify-content:center;color:var(--gold);font-size:19px;font-weight:700}
.who div{min-width:0}.who b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.who small{color:var(--dim)}
.tabs{display:flex;background:var(--card);border-radius:999px;padding:4px;margin-bottom:12px}
.tabs button{flex:1;min-height:42px;border-radius:999px;color:var(--dim);font-weight:600}.tabs .sel{background:#3a2c10;color:var(--gold)}
.stock{display:flex;justify-content:space-between;align-items:center;gap:10px;border-radius:14px;padding:14px 16px;margin-bottom:12px;color:#2a1c02;background:linear-gradient(120deg,#ffe9a3,#f2c04a 60%,#e0a126)}
.stock b{font-size:22px;font-variant-numeric:tabular-nums}
.m{border-bottom:1px solid var(--line)}
.mh{display:flex;align-items:center;gap:10px;width:100%;min-height:62px;text-align:left}
.mh .n{flex:1;min-width:0;font-weight:600;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.chev{width:10px;height:10px;border-right:2px solid var(--dim);border-bottom:2px solid var(--dim);transform:rotate(45deg);margin:0 6px 4px 0;transition:transform .15s}
.open .chev{transform:rotate(225deg);margin-bottom:-4px}
.tag{font-size:11px;font-weight:600;color:#ffd75e;background:#33270f;border-radius:6px;padding:2px 7px}
.visa{font-weight:900;font-style:italic;letter-spacing:.02em;color:#8fb4ff;font-size:17px}
.mc{display:inline-flex}.mc i{width:20px;height:20px;border-radius:50%;background:#eb001b}.mc i+i{background:#f79e1b;margin-left:-8px;mix-blend-mode:screen}
.troy{font-weight:800;color:#5fd0e6;font-size:15px}
.usdt{width:30px;height:30px;border-radius:50%;background:#26a17b;color:#fff;font-weight:800;display:inline-flex;align-items:center;justify-content:center}
.bank{width:30px;height:30px;border-radius:8px;background:#2a2110;color:var(--gold);display:inline-flex;align-items:center;justify-content:center}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;padding:2px 0 16px}
.pk{background:var(--card);border:1px solid transparent;border-radius:14px;padding:14px 4px 12px;text-align:center;min-height:108px}
.pk:active,.pk:hover{border-color:var(--gold)}
.pk svg{width:28px;height:28px;display:block;margin:0 auto 6px}
.pk b{display:block;font-size:15px;font-variant-numeric:tabular-nums}.pk b i{font-style:normal;color:var(--ok)}
.pk span{display:block;margin-top:3px;color:var(--gold);font-size:13px;white-space:nowrap;font-variant-numeric:tabular-nums}
.empty{color:var(--dim);text-align:center;padding:26px 10px}
.pay{background:var(--card);border-radius:14px;padding:16px;margin-top:12px}
.k{color:var(--dim);font-size:13px;margin-top:12px}.v{font-size:16px;word-break:break-word;display:flex;justify-content:space-between;gap:10px;align-items:center}
.pre{white-space:pre-wrap}
.copy{flex:none;border:1px solid var(--line);color:var(--gold);border-radius:8px;padding:6px 12px;font-size:13px}
.warn{color:#ffc43d;font-size:13px;margin:12px 0 0}
iframe{width:100%;height:640px;border:0;border-radius:12px;background:#fff;margin-top:12px}
.done{text-align:center;padding:34px 10px}.done .ic{font-size:46px}.done b{font-size:21px;display:block;margin:10px 0 6px}
.gap{margin-top:14px}
footer{flex:none;margin-top:30px;text-align:center;color:var(--dim);font-size:13px}
footer button{display:flex;align-items:center;gap:6px;margin:0 auto;padding:8px 12px;min-height:34px}
footer i{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border:1.3px solid currentColor;border-radius:50%;font:600 10px/1 system-ui,sans-serif}
.brands{display:flex;justify-content:center;align-items:center;gap:16px;background:var(--card);margin:14px -16px 0;padding:12px 16px calc(12px + env(safe-area-inset-bottom))}
.sheet{position:fixed;inset:0;background:rgba(0,0,0,.62);display:flex;align-items:flex-end;justify-content:center;z-index:5}
.box{width:100%;max-width:560px;max-height:82vh;overflow:auto;background:#14100a;border-radius:20px 20px 0 0;padding:20px 18px calc(20px + env(safe-area-inset-bottom))}
.box h2{font-size:18px;margin:0 0 10px}.box p{margin:0 0 10px;color:#d9ccae;font-size:14px}
.row{display:flex;justify-content:space-between;gap:14px;padding:9px 0;border-bottom:1px solid var(--line)}.row span{color:var(--dim)}.row b{text-align:right;word-break:break-word}
.acts{display:flex;gap:10px;margin-top:16px}.acts .btn{flex:1}
.hide{display:none!important}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style></head>
<body>
<svg width="0" height="0" aria-hidden="true" focusable="false"><symbol id="coin" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#b9780d"/><circle cx="16" cy="15" r="14" fill="#f6b81f"/><circle cx="16" cy="15" r="10.5" fill="#ffd75e"/><path fill="#e39a0b" d="M16 7.6l2.3 4.7 5.1.7-3.7 3.6.9 5.1L16 19.3l-4.6 2.4.9-5.1L8.6 13l5.1-.7z"/></symbol></svg>
<main>
<header><img src="${PAY_LOGO}" alt=""><h1>TR Live Çevrimiçi Yükleme</h1><button id="out" class="out hide" type="button">Çıkış</button></header>
<section id="s-login">
  <p class="sub">Lütfen hesabınızın gizlilik ve güvenliğini korumak için öncelikle doğrulama yapın.</p>
  <label for="pid">TR Live ID'niz</label>
  <div class="field"><input id="pid" inputmode="numeric" autocomplete="off" placeholder="TR Live ID'nizi girin" maxlength="12"></div>
  <label for="code">Doğrulama Kodu</label>
  <div class="field"><input id="code" inputmode="numeric" autocomplete="one-time-code" placeholder="Doğrulama kodunu girin" maxlength="6"><button id="get" class="get hide" type="button">Al</button></div>
  <p id="msg" class="msg" role="status"></p>
  <button id="check" class="btn" type="button" disabled>Kontrol et</button>
</section>
<section id="s-shop" class="hide">
  <div id="who" class="who"></div>
  <div id="tabs" class="tabs hide" role="tablist"><button id="t-dealer" type="button" role="tab">Bayi stoku</button><button id="t-user" type="button" role="tab">Kendi hesabım</button></div>
  <div id="stock" class="stock hide"></div>
  <div id="methods"></div>
  <p id="smsg" class="msg gap" role="status"></p>
</section>
<section id="s-pay" class="hide"></section>
<footer>
  <button id="d-help" type="button"><i aria-hidden="true">?</i>Yardım</button>
  <button id="d-commit" class="hide" type="button"><i aria-hidden="true">$</i>Taahhüt Mektubu</button>
  <button id="d-aml" type="button"><i aria-hidden="true">$</i>Kara Para Aklamayı Önleme</button>
  <div id="brands" class="brands hide"></div>
</footer>
</main>
<div id="sheet" class="sheet hide"><div id="box" class="box" role="dialog" aria-modal="true"></div></div>
<script nonce="${nonce}">
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var st = { token: null, me: null, cfg: { providers: [], packages: [] }, kind: 'user', open: {}, sent: '', left: 0, order: null, poll: null, busy: false };
  var fmt = function (n) { return Number(n).toLocaleString('tr-TR'); };
  var short = function (n) { n = Number(n); return n >= 1e9 ? Math.floor(n / 1e7) / 100 + 'B' : n >= 1e6 ? Math.floor(n / 1e4) / 100 + 'M' : n >= 1e3 ? Math.floor(n / 10) / 100 + 'K' : String(n); };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function add(p) { for (var i = 1; i < arguments.length; i++) p.appendChild(arguments[i]); return p; }
  function btn(cls, text, fn) { var b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; }
  function show(id) { ['s-login', 's-shop', 's-pay'].forEach(function (x) { $(x).className = x === id ? '' : 'hide'; }); $('out').className = 'out' + (st.token ? '' : ' hide'); $('d-commit').className = st.token ? '' : 'hide'; }
  function say(id, t, ok) { $(id).textContent = t || ''; $(id).className = 'msg' + (id === 'smsg' ? ' gap' : '') + (ok ? ' ok' : ''); }
  function keep(t) { st.token = t; try { if (t) sessionStorage.setItem('trpay', t); else sessionStorage.removeItem('trpay'); } catch (e) {} }
  function api(path, body) {
    var h = {}; if (body) h['Content-Type'] = 'application/json'; if (st.token) h['X-Pay-Session'] = st.token;
    return fetch(path, { method: body ? 'POST' : 'GET', headers: h, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.ok) return d;
        var e = new Error(d.message || ('Hata ' + r.status)); e.code = d.code; throw e;
      }); });
  }
  // Oturum düştüyse giriş ekranına dönülür; diğer hatalar bulunulan yerde gösterilir.
  function failed(e, id) { if (e.code === 'pay_session') { keep(null); st.me = null; closeSheet(); show('s-login'); say('msg', e.message); } else say(id, e.message); }

  // ---- Giriş: ID + kod
  var digits = function (v) { return String(v).replace(/[^0-9]/g, ''); };
  function loginState() {
    var id = digits($('pid').value), code = digits($('code').value);
    $('get').className = 'get' + (id.length >= 5 ? '' : ' hide');
    $('get').disabled = st.left > 0 || st.busy;
    $('get').textContent = st.left > 0 ? 'Tekrar al(' + st.left + 's)' : st.sent ? 'Tekrar al' : 'Al';
    $('check').disabled = st.busy || id.length < 5 || code.length !== 6;
  }
  function countdown() { if (st.left > 0) { st.left--; loginState(); setTimeout(countdown, 1000); } }
  $('pid').addEventListener('input', function () {
    // ID değişti: önceki hesaba giden kod ve geri sayım bu hesap için geçerli değildir.
    if (st.sent && digits($('pid').value) !== st.sent) { st.sent = ''; st.left = 0; $('code').value = ''; say('msg', ''); }
    loginState();
  });
  $('code').addEventListener('input', loginState);
  $('get').onclick = function () {
    var id = digits($('pid').value); if (st.busy || st.left > 0) return;
    st.busy = true; loginState(); say('msg', '');
    api('/pay/api/code', { publicId: id }).then(function (d) {
      st.sent = id; st.left = d.resendSeconds; say('msg', 'Gönderme başarılı. Lütfen TR Live "Mesajlar" bölümünde TR Live Ekibi tarafından gönderilen 6 haneli doğrulama koduna bakın.', true);
      setTimeout(countdown, 1000);
    }).catch(function (e) { say('msg', e.message); }).then(function () { st.busy = false; loginState(); });
  };
  function login() {
    if ($('check').disabled) return;
    st.busy = true; loginState(); say('msg', '');
    api('/pay/api/login', { publicId: digits($('pid').value), code: digits($('code').value) }).then(function (d) {
      keep(d.token); $('code').value = ''; st.sent = ''; st.left = 0; return loadMe();
    }).catch(function (e) { say('msg', e.message); }).then(function () { st.busy = false; loginState(); });
  }
  $('check').onclick = login;
  $('code').addEventListener('keydown', function (e) { if (e.key === 'Enter') login(); });
  $('out').onclick = function () { api('/pay/api/logout', {}).catch(function () {}); keep(null); st.me = null; st.open = {}; stop(); say('msg', ''); show('s-login'); };

  // ---- Hesap, yöntemler ve paketler
  function loadMe() {
    return api('/pay/api/me').then(function (d) {
      st.me = d; if (!d.dealer) st.kind = 'user'; else if (!st.chosen) st.kind = 'dealer';
      var only = st.cfg.providers.length === 1 ? st.cfg.providers[0].id : null; if (only && st.open[only] === undefined) st.open[only] = true;
      renderShop(); if (!st.order) show('s-shop'); else $('out').className = 'out';
    }).catch(function (e) { failed(e, 'msg'); });
  }
  function person(w, u, extra) {
    w.textContent = '';
    var av = el('div', 'av', Array.from(String(u.displayName || '').trim())[0] || '');
    if (u.avatarUrl) { var i = el('img'); i.alt = ''; i.onerror = function () { i.replaceWith(av); }; i.src = u.avatarUrl; w.appendChild(i); } else w.appendChild(av);
    add(w, add(el('div'), el('b', null, u.displayName + extra), el('small', null, u.publicId)));
  }
  function icon(p) {
    var n = el('span', 'n');
    if (p.id === 'paytr') add(n, el('span', 'visa', 'VISA'), add(el('span', 'mc'), el('i'), el('i')), el('span', 'troy', 'troy'));
    else if (p.id === 'usdt_trc20') add(n, el('span', 'usdt', '₮'), el('span', null, 'USDT · TRC20 (TRON)'));
    else add(n, el('span', 'bank', '₺'), el('span', null, p.name));
    if (p.auto) n.appendChild(el('span', 'tag', 'Anında'));
    return n;
  }
  function packages() {
    if (st.kind === 'dealer') return st.me.dealer.packages.map(function (p) { return { id: p.code, coins: p.coins, bonus: p.bonusCoins, priceTry: p.priceTry }; });
    return st.cfg.packages.map(function (p) { return { id: p.id, coins: p.coins, bonus: p.bonusCoins, priceTry: p.priceTry }; });
  }
  function price(p, prov) {
    if (prov.currency !== 'USDT') return fmt(p.priceTry) + ' ₺';
    return fmt(Math.ceil(Math.round(Number(p.priceTry) * 100) * 100 / st.cfg.usdtRateKurus) / 100) + ' USDT';
  }
  function coinIcon() {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    u.setAttribute('href', '#coin'); s.setAttribute('aria-hidden', 'true'); s.appendChild(u); return s;
  }
  function renderShop() {
    var me = st.me, tags = [me.user.country, me.user.level != null ? 'Lv.' + me.user.level : null].filter(Boolean);
    person($('who'), me.user, tags.length ? ' (' + tags.join(';') + ')' : '');
    $('tabs').className = 'tabs' + (me.dealer ? '' : ' hide');
    $('t-dealer').className = st.kind === 'dealer' ? 'sel' : ''; $('t-user').className = st.kind === 'user' ? 'sel' : '';
    var s = $('stock'); s.textContent = ''; s.className = 'stock' + (st.kind === 'dealer' ? '' : ' hide');
    if (st.kind === 'dealer') add(s, el('span', null, me.dealer.name + ' · Coin stoku'), el('b', null, fmt(me.dealer.coinBalance)));
    var box = $('methods'); box.textContent = '';
    if (!st.cfg.providers.length) return void box.appendChild(el('p', 'empty', 'Şu an kullanılabilir ödeme yöntemi yok.'));
    st.cfg.providers.forEach(function (p) { box.appendChild(method(p)); });
  }
  // Yöntem satırı: dokununca paketleri açılır / kapanır; açık olan öteki yöntemler açık kalır.
  function method(p) {
    var m = el('div'), h = btn('mh', null, function () { st.open[p.id] = !st.open[p.id]; draw(); });
    h.setAttribute('aria-label', p.name); add(h, icon(p), el('span', 'chev')); m.appendChild(h);
    function draw() {
      var open = !!st.open[p.id]; m.className = 'm' + (open ? ' open' : ''); h.setAttribute('aria-expanded', String(open));
      if (m.children[1]) m.removeChild(m.children[1]);
      if (open) m.appendChild(grid(p));
    }
    draw(); return m;
  }
  function grid(p) {
    var g = el('div', 'grid');
    packages().forEach(function (k) {
      var b = btn('pk', null, function () { confirmOrder(k, p); }), c = el('b', null, short(k.coins));
      if (Number(k.bonus) > 0) c.appendChild(el('i', null, '+' + short(k.bonus)));
      add(b, coinIcon(), c, el('span', null, price(k, p))); g.appendChild(b);
    });
    return g.children.length ? g : el('p', 'empty', 'Şu an satışta paket yok.');
  }
  $('t-dealer').onclick = function () { st.chosen = true; st.kind = 'dealer'; say('smsg', ''); renderShop(); };
  $('t-user').onclick = function () { st.chosen = true; st.kind = 'user'; say('smsg', ''); renderShop(); };

  // ---- Alt pencere (onay ve metinler)
  function openSheet(nodes) { var b = $('box'); b.textContent = ''; nodes.forEach(function (n) { b.appendChild(n); }); b.scrollTop = 0; $('sheet').className = 'sheet'; }
  function closeSheet() { $('sheet').className = 'sheet hide'; }
  $('sheet').onclick = function (e) { if (e.target === $('sheet')) closeSheet(); };
  var row = function (k, v) { return add(el('div', 'row'), el('span', null, k), el('b', null, v)); };
  function confirmOrder(k, p) {
    say('smsg', '');
    var dealer = st.kind === 'dealer', mail = null, err = el('p', 'msg gap');
    var nodes = [el('h2', null, 'Yüklemeyi onaylayın'),
      row(dealer ? 'Bayi stoku' : 'Hesap', dealer ? st.me.dealer.name : st.me.user.displayName + ' (' + st.me.user.publicId + ')'),
      row('Coin', fmt(k.coins) + (Number(k.bonus) > 0 ? ' + ' + fmt(k.bonus) + ' ek' : '')), row('Yöntem', p.name), row('Tutar', price(k, p))];
    if (p.id === 'paytr') {
      mail = el('input'); mail.type = 'email'; mail.autocomplete = 'email'; mail.placeholder = 'E-posta (makbuz için, isteğe bağlı)';
      nodes.push(add(el('div', 'field gap'), mail));
    }
    nodes.push(el('p', 'gap', "Devam ettiğinizde Taahhüt Mektubu'nu kabul etmiş olursunuz. Coin dijital içeriktir, yalnızca uygulama içinde kullanılır."), err);
    var go = btn('btn', 'Öde', function () {
      if (go.disabled) return; go.disabled = true; err.textContent = '';
      api('/pay/api/orders', { kind: st.kind, packageId: k.id, provider: p.id, email: mail && mail.value.trim() ? mail.value.trim() : undefined }).then(function (d) {
        closeSheet(); try { history.replaceState(null, '', '/pay/done?o=' + d.order.orderNo); } catch (e) {} showOrder(d.order);
      }).catch(function (e) { go.disabled = false; if (e.code === 'pay_session') failed(e); else err.textContent = e.message; });
    });
    nodes.push(add(el('div', 'acts'), btn('btn alt', 'Vazgeç', closeSheet), go));
    openSheet(nodes);
  }
  var DOCS = {
    help: ['Yardım',
      "TR Live ID'mi nerede bulurum? Uygulamada Profil sayfanızda, adınızın altında yazar.",
      "Kod gelmedi. Uygulamada Mesajlar → TR Live Ekibi sohbetine bakın. Yeni kodu 180 saniye sonra isteyebilirsiniz; yalnızca en son gelen kod geçerlidir.",
      "Ödedim, Coin gelmedi. Kart ve USDT ödemesi onaylanınca Coin otomatik eklenir. Havalede dekontunuz kontrol edildikten sonra eklenir. Eklenmezse uygulamada Ayarlar → Yardım'dan sipariş numaranızla yazın.",
      "Bayiyim. Bayi hesabınızla girince “Bayi stoku” bölümü açılır; aldığınız Coin bayi stoğunuza eklenir ve Bayi Merkezi'nden kullanıcılara yüklersiniz."],
    commit: ['Taahhüt Mektubu',
      "Bu sayfadan yükleme yapan kişi şunları kabul ve taahhüt eder:",
      "1. 18 yaşını doldurduğunu; kullandığı kartın, hesabın ya da cüzdanın kendisine ait olduğunu veya sahibinin izniyle kullandığını.",
      "2. Coin'in dijital içerik olduğunu, yalnızca TR Live içinde kullanılacağını, hesaba eklendikten sonra kanunun zorunlu kıldığı durumlar dışında iade edilmeyeceğini.",
      "3. Yüklemeden önce hesabı, paketi ve tutarı kontrol ettiğini.",
      "4. Ödemeyi haksız yere iptal ettirmeyeceğini; ettirirse yüklenen Coin'in geri alınabileceğini ve hesabın kısıtlanabileceğini.",
      "5. Yasa dışı yollardan elde edilmiş para ya da başkasına ait ödeme bilgisi kullanmadığını."],
    aml: ['Kara Para Aklamayı Önleme',
      "TR Live, suç gelirlerinin aklanmasına ve terörün finansmanına aracı olmamak için yüklemeleri izler.",
      "Başkasına ait ya da çalıntı ödeme aracıyla, suçtan elde edilmiş parayla veya kimliği gizlemek amacıyla yükleme yapmak yasaktır.",
      "Olağan dışı tutar, sıklık ya da ödeme yöntemi görüldüğünde işlem durdurulabilir; kimlik ve ödeme belgesi istenebilir; Coin ve hesap incelenirken dondurulabilir.",
      "Kanunun gerektirdiği durumlarda yetkili makamlara bilgi verilir. Şüpheli bir durumu uygulamada Ayarlar → Yardım'dan bildirebilirsiniz."],
  };
  Object.keys(DOCS).forEach(function (k) {
    $('d-' + k).onclick = function () {
      openSheet([el('h2', null, DOCS[k][0])].concat(DOCS[k].slice(1).map(function (t) { return el('p', null, t); }), [btn('btn alt gap', 'Kapat', closeSheet)]));
    };
  });

  // ---- Sipariş durumu
  function line(box, k, v, copy) {
    box.appendChild(el('div', 'k', k)); var r = add(el('div', 'v'), el('span', null, v));
    if (copy) { var c = btn('copy', 'Kopyala', function () { try { navigator.clipboard.writeText(v); c.textContent = 'Kopyalandı'; } catch (e) {} }); r.appendChild(c); }
    box.appendChild(r);
  }
  function back() { st.order = null; stop(); try { history.replaceState(null, '', '/pay'); } catch (e) {} if (st.token) loadMe(); else show('s-login'); }
  function result(ic, title, sub, again) {
    var s = $('s-pay'), d = el('div', 'done');
    add(d, el('div', 'ic', ic), el('b', null, title), el('p', 'sub', sub)); add(s, d, btn('btn', again, back)); stop();
  }
  function showOrder(o) {
    st.order = o; show('s-pay'); var s = $('s-pay'); s.textContent = '';
    if (o.status === 'paid') return result('✅', fmt(o.totalCoins) + (o.kind === 'dealer' ? ' Coin stoğunuza eklendi' : ' Coin yüklendi'), 'Sipariş: ' + o.orderNo, 'Yeni yükleme');
    if (o.status !== 'created') {
      return result(o.status === 'expired' ? '⌛' : '⚠️', o.status === 'expired' ? 'Siparişin süresi doldu' : 'Ödeme tamamlanmadı',
        (o.status === 'expired' ? 'Ödeme yaptıysanız birkaç dakika içinde yine eklenir; eklenmezse destekle iletişime geçin. ' : '') + 'Sipariş: ' + o.orderNo, 'Yeniden dene');
    }
    var box = el('div', 'pay'); s.appendChild(box);
    box.appendChild(el('b', null, fmt(o.totalCoins) + ' Coin · ' + o.amount + ' ' + (o.currency === 'USDT' ? 'USDT' : '₺')));
    line(box, 'Sipariş numarası', o.orderNo, true);
    var p = o.pay || {};
    if (p.type === 'redirect' && p.url) {
      var fr = el('iframe'); fr.title = 'Kart ile ödeme'; fr.src = p.url; fr.setAttribute('allow', 'payment'); s.appendChild(fr);
    } else if (p.type === 'crypto') {
      line(box, 'Ağ', p.network); line(box, 'Adres', p.address, true); line(box, 'Gönderilecek tutar (USDT)', p.amount, true);
      add(box, el('p', 'warn', p.warning), el('p', 'k', 'Son geçerlilik: ' + new Date(o.expiresAt).toLocaleString('tr-TR') + ' · Ödeme ağda onaylanınca bu sayfa kendiliğinden güncellenir.'));
    } else if (p.type === 'bank') {
      add(box, el('div', 'k', 'Havale bilgisi'), el('div', 'v pre', p.info));
      line(box, 'Tutar (₺)', p.amount, true); line(box, 'Açıklama', p.reference, true); box.appendChild(el('p', 'warn', p.warning));
    }
    s.appendChild(btn('btn alt gap', 'Paketlere dön', back));
    poll();
  }
  function stop() { if (st.poll) clearTimeout(st.poll); st.poll = null; }
  function poll() {
    stop(); if (!st.order) return; var no = st.order.orderNo;
    st.poll = setTimeout(function () {
      api('/pay/api/orders/' + no).then(function (d) { if (!st.order || st.order.orderNo !== no) return; if (d.order.status !== st.order.status) showOrder(d.order); else poll(); }).catch(poll);
    }, 4000);
  }

  // ---- Açılış
  var q = new URLSearchParams(location.search), o = q.get('o'), pre = q.get('id');
  if (pre && /^[0-9]{5,12}$/.test(pre)) $('pid').value = pre;
  if (q.get('k') === 'user') st.chosen = true; // Bayi Merkezi "Yükleme" bayi stokunu açar (varsayılan); kullanıcı bağlantısı kendi hesabını
  try { st.token = sessionStorage.getItem('trpay') || null; } catch (e) {}
  loginState();
  if (o && /^TR[A-Z0-9]{16}$/.test(o)) api('/pay/api/orders/' + o).then(function (d) { showOrder(d.order); }).catch(function (e) { say('msg', e.message); });
  api('/pay/api/config').then(function (c) {
    st.cfg = c;
    if (c.providers.some(function (p) { return p.id === 'paytr'; })) { $('brands').className = 'brands'; add($('brands'), el('span', 'visa', 'VISA'), add(el('span', 'mc'), el('i'), el('i')), el('span', 'troy', 'troy')); }
    if (!c.enabled) { keep(null); say('msg', 'Web yüklemesi şu an kapalı.'); $('pid').disabled = true; return; }
    if (st.token) return loadMe();
  }).catch(function (e) { say('msg', e.message); });
})();
</script>
</body></html>`;
}
