#!/usr/bin/env python3
"""Dinleme testi puanlarını anahtarla birleştirir: senaryo başına ortalama SIG/BAK/OVRL (%95 GA) ve kayıp oranı.

Kullanım: score_listening.py ANAHTAR_key.json dinleme_*.json
Gerçek dinleyici dosyası verilmezse çalışmaz (sonuç uydurulmaz). Dinleyici sayısı raporda yazılır; az dinleyiciyle
(ör. < 8) sonuç yalnız gösterge niteliğindedir.
"""
import json
import math
import statistics
import sys
from collections import defaultdict

if len(sys.argv) < 3:
    sys.exit('kullanım: score_listening.py ANAHTAR_key.json dinleme_*.json  (en az bir dinleyici dosyası gerekir)')
key = json.load(open(sys.argv[1]))['ornekler']
acc = defaultdict(lambda: defaultdict(list))
listeners = []
for path in sys.argv[2:]:
    d = json.load(open(path))
    listeners.append(d.get('dinleyici', path))
    for fid, p in d['puanlar'].items():
        if fid not in key:
            sys.exit(f'{path}: anahtarda olmayan örnek {fid} — farklı bir sete ait')
        s = key[fid]['senaryo']
        for k in ('sig', 'bak', 'ovrl'):
            if k in p:
                acc[s][k].append(p[k])
        acc[s]['kayip'].append(1 if p.get('kayip') else 0)


def ci(v):
    if not v:
        return '—'
    m = statistics.mean(v)
    h = 1.96 * statistics.stdev(v) / math.sqrt(len(v)) if len(v) > 1 else float('nan')
    return f'{m:.2f} ± {h:.2f} (n={len(v)})'


print(f'Dinleyici sayısı: {len(listeners)}' + ('  — UYARI: 8\'den az; yalnız gösterge' if len(listeners) < 8 else ''))
print('\n| Senaryo | Konuşma (SIG) | Arka plan (BAK) | Genel (OVRL) | Kayıp fark edilen % |\n|---|---|---|---|---|')
for s in sorted(acc):
    a = acc[s]
    kp = 100 * statistics.mean(a['kayip']) if a['kayip'] else float('nan')
    print(f"| {s} | {ci(a['sig'])} | {ci(a['bak'])} | {ci(a['ovrl'])} | {kp:.0f} |")
