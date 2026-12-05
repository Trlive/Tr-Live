#!/usr/bin/env python3
"""Kör dinleme testi seti (ITU-T P.835 benzeri: konuşma SIG, arka plan BAK, genel OVRL; 1-5) üretir.

Sesler eval_agc6.py ile AYNI açık veri ve AYNI gerçek APM aracından (m150 damgalı libwebrtc, masaüstü x86) gelir.
Kullanıcı konuşması KULLANILMAZ ve kaydedilmez. Bu araç yalnız seti üretir; puanları dinleyiciler verir.
Puan yoksa sonuç YOKTUR — score_listening.py girdisiz rapor üretmez.

Çıktı (out/listening/, git'e girmez):
  index.html          dinleyici sayfası (çevrimdışı; puanlar JSON olarak indirilir, hiçbir yere gönderilmez)
  wav/*.wav           körleştirilmiş örnekler (rastgele adlar)
  ANAHTAR_key.json    örnek -> senaryo eşlemesi (yalnız test yöneticisi; dinleyicilere VERMEYİN)
Kullanım: python3 make_listening_kit.py   (önce fetch_data.sh ve build_apm_tool.sh)
"""
import json
import math
import os
import random
import sys

import numpy as np
from scipy.io import wavfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import eval_agc6 as V  # noqa: E402  (aynı veri, aynı araç, aynı senaryolar)

E = V.E
SR = V.SR
OUT = os.path.join(V.OUTD, 'listening')
SEED = 20261205
# Koşullar: 4 gürültü x SNR 5 dB x -28 dBFS + sessiz konuşan (-38 dBFS, SNR 15 dB) + kelime başı için duraklı düzen.
ITEMS = [('orijinal', 'fan', 5.0, -28.0), ('orijinal', 'kalabalik', 5.0, -28.0), ('orijinal', 'klavye', 5.0, -28.0),
         ('orijinal', 'trafik', 5.0, -28.0), ('orijinal', 'fan', 15.0, -38.0), ('durakli', 'televizyon', 5.0, -28.0)]
SYSTEMS = ['S1', 'S2', 'S3', 'S6']  # AGC kapalı, AGC1 (mevcut), AGC2, geri dönüş (WebRTC NS)
LISTEN_LEVEL_DBFS = -26.0  # dinleme adaleti: tüm örnekler aynı etkin konuşma seviyesine getirilir (P.835 uygulaması)


def act_level(y, mask):
    return 20 * math.log10(E.rms(y[mask]) + 1e-9)


def to_wav(path, y):
    # Veri seti tam ölçek = 1.0 (araç APM'ye S16 ölçeğinde verir); WAV int16'ya çevrilir.
    wavfile.write(path, SR, np.clip(np.round(y * 32768.0), -32768, 32767).astype(np.int16))


def main():
    os.makedirs(os.path.join(OUT, 'wav'), exist_ok=True)
    rng = random.Random(SEED)
    scen = {k.split()[0]: (k, f) for k, f in V.SCEN.items()}
    tgt0 = E.load('5703-47212-0000'); pool = [E.load('3436-172162-0000'), E.load('198-209-0000')]
    key, items = {}, []
    for n, (duzen, nname, snr, lv) in enumerate(ITEMS, 1):
        tgt = tgt0 if duzen == 'orijinal' else V.gapped(tgt0)
        pad = np.zeros(int(1.5 * SR), np.float32); clean0 = np.concatenate([pad, tgt, pad])
        w = int(0.02 * SR); e = np.convolve(clean0 ** 2, np.ones(w) / w, 'same'); mask = e > (np.max(e) * 1e-4)
        act = E.rms(clean0[mask])
        noise = E.noises(len(clean0), pool)[nname][:len(clean0)]
        c = (clean0 * (10 ** (lv / 20) / act)).astype(np.float32)
        g = E.rms(c[mask]) / (E.rms(noise) * 10 ** (snr / 20)); x = (c + g * noise).astype(np.float32)
        clips = {'REF_temiz': c, 'islenmemis': x}
        for s in SYSTEMS:
            clips[s] = scen[s][1](x)[0]
        names = list(clips); rng.shuffle(names)
        entry = {'no': n, 'kosul': f'{nname}, SNR {snr:g} dB, giriş {lv:g} dBFS, {duzen}', 'ornekler': []}
        norm = {}
        for s in names:
            y = clips[s]
            lag = V.lag_of(c, y) if s not in ('REF_temiz', 'islenmemis') else 0
            y = np.roll(y, -lag) if lag > 0 else y
            norm[s] = y * 10 ** ((LISTEN_LEVEL_DBFS - act_level(y, mask)) / 20)
        # Kırpma olmasın: maddedeki en yüksek tepe -1 dBFS'i aşarsa maddenin TÜM örnekleri aynı miktarda kısılır.
        peak = max(np.max(np.abs(v)) for v in norm.values()); trim = min(1.0, 10 ** (-1 / 20) / peak)
        for i, s in enumerate(names):
            y = norm[s] * trim
            fid = f'{n:02d}_{chr(65 + i)}_{rng.getrandbits(32):08x}'
            to_wav(os.path.join(OUT, 'wav', fid + '.wav'), y)
            key[fid] = {'madde': n, 'senaryo': scen[s][0] if s in scen else s, 'kosul': entry['kosul']}
            entry['ornekler'].append({'id': fid, 'etiket': chr(65 + i)})
        items.append(entry)
        print(f'madde {n}: {entry["kosul"]} ({len(names)} örnek)', file=sys.stderr)
    json.dump({'tohum': SEED, 'dinleme_seviyesi_dbfs': LISTEN_LEVEL_DBFS, 'ornekler': key},
              open(os.path.join(OUT, 'ANAHTAR_key.json'), 'w'), ensure_ascii=False, indent=1)
    open(os.path.join(OUT, 'index.html'), 'w').write(PAGE.replace('__ITEMS__', json.dumps(items, ensure_ascii=False)))
    print(f'hazır: {OUT}/index.html — anahtar dosyasını dinleyicilere vermeyin', file=sys.stderr)


PAGE = r'''<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kör dinleme testi</title><style>
body{font:15px/1.45 system-ui,sans-serif;max-width:860px;margin:0 auto;padding:16px;background:#fff;color:#111}
.m{border:1px solid #ccc;border-radius:8px;padding:12px;margin:14px 0}.o{display:grid;grid-template-columns:2.2em 1fr;gap:6px;align-items:center;margin:10px 0;border-top:1px solid #eee;padding-top:8px}
audio{width:100%}label{margin-right:8px;white-space:nowrap}small{color:#555}button{font-size:15px;padding:8px 14px}
</style></head><body>
<h1>Kör dinleme testi</h1>
<p>Kulaklıkla, sessiz ortamda, sabit ses düzeyinde dinleyin. Her maddede <b>REF</b> yoktur; örneklerin biri temiz kayıt
olabilir. Her örnek için üç puan verin (1 = çok kötü, 5 = mükemmel) — P.835 benzeri:</p>
<ul><li><b>Konuşma</b>: konuşma ne kadar doğal / bozulmasız?</li><li><b>Arka plan</b>: arka plan gürültüsü ne kadar AZ rahatsız edici? (5 = fark edilmiyor)</li>
<li><b>Genel</b>: genel kalite</li><li><b>Kayıp</b>: kesilen/yutulan kelime ya da hece başı fark ettiyseniz işaretleyin.</li></ul>
<p>Adınız (isteğe bağlı rumuz): <input id="who" size="16"></p><div id="L"></div>
<button onclick="save()">Puanları indir (JSON)</button> <small>Dosya yalnız bilgisayarınıza iner; test yöneticisine iletin.</small>
<script>
const ITEMS=__ITEMS__;const L=document.getElementById('L');
for(const m of ITEMS){const d=document.createElement('div');d.className='m';d.innerHTML='<b>Madde '+m.no+'</b>';
 for(const o of m.ornekler){const r=document.createElement('div');r.className='o';let h='<b>'+o.etiket+'</b><div><audio controls preload="none" src="wav/'+o.id+'.wav"></audio>';
  for(const [k,t] of [['sig','Konuşma'],['bak','Arka plan'],['ovrl','Genel']]){h+='<div>'+t+': ';for(let v=1;v<=5;v++)h+='<label><input type="radio" name="'+o.id+'_'+k+'" value="'+v+'">'+v+'</label>';h+='</div>'}
  h+='<label><input type="checkbox" id="'+o.id+'_kayip"> Kayıp</label></div>';r.innerHTML=h;d.appendChild(r)}
 L.appendChild(d)}
function save(){const out={dinleyici:document.getElementById('who').value||'anonim',zaman:new Date().toISOString(),puanlar:{}};let eksik=0;
 for(const m of ITEMS)for(const o of m.ornekler){const p={};for(const k of ['sig','bak','ovrl']){const e=document.querySelector('input[name="'+o.id+'_'+k+'"]:checked');if(e)p[k]=+e.value;else eksik++}
  p.kayip=document.getElementById(o.id+'_kayip').checked;out.puanlar[o.id]=p}
 if(eksik&&!confirm(eksik+' puan boş. Yine de indirilsin mi?'))return;
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(out,null,1)],{type:'application/json'}));a.download='dinleme_'+out.dinleyici+'.json';a.click()}
</script></body></html>'''

if __name__ == '__main__':
    main()
