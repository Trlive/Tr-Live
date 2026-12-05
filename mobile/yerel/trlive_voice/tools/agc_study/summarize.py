#!/usr/bin/env python3
"""eval_agc6.py sonuçlarını özetler (Markdown). Kullanım: summarize.py [out/results_agc6.json]"""
import json, os, statistics as st, sys
from collections import defaultdict

p = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out', 'results_agc6.json')
R = json.load(open(p))
scen = list(dict.fromkeys(r['senaryo'] for r in R))
m = lambda v: round(st.mean(v), 2) if v else None
def col(rows, k): return [r[k] for r in rows if r.get(k) is not None]

def table(rows_by_s, cols, title):
    print(f"\n### {title}\n")
    print("| Senaryo | " + " | ".join(c[1] for c in cols) + " |")
    print("|---|" + "---|" * len(cols))
    for s in scen:
        rows = rows_by_s[s]
        print(f"| {s} | " + " | ".join(str(m(col(rows, c[0]))) for c in cols) + " |")

orig = defaultdict(list); gap = defaultdict(list)
for r in R:
    (orig if r['duzen'] == 'orijinal' else gap)[r['senaryo']].append(r)
n = len(next(iter(orig.values())))
print(f"Koşul sayısı (düzen başına, senaryo başına): {n} = 8 gürültü x 2 SNR x 3 seviye")
table(orig, [('pre_konusma', 'RNNoise girişi konuşma dBFS'), ('pre_sessizlik', 'RNNoise girişi sessizlik dBFS'),
             ('konusma', 'Çıkış konuşma dBFS'), ('artik', 'Çıkış sessizlik artığı dBFS'), ('srr', 'Konuşma-artık farkı dB'),
             ('baslangic_artik', 'İlk 1,5 s artık dBFS')], 'Seviyeler (orijinal düzen, ortalama)')
table(orig, [('estoi', 'eSTOI'), ('lsd_db', 'LSD dB (düşük = doğal)'), ('kirpma_ppm', 'Kırpma ppm'), ('tepe_dbfs', 'Tepe dBFS'),
             ('artik_dalga_db', 'Durak artık dalgalanması dB'), ('gecikme_ms', 'Gecikme ms')], 'Kalite (orijinal düzen)')
table(gap, [('basi_kayip_db', 'Kelime başı göreli kazanç dB'), ('agc_kazanc_konusma_db', 'AGC kazancı konuşma dB'),
            ('agc_kazanc_durak_db', 'AGC kazancı durak dB'), ('agc_oynama_p95_p5_db', 'AGC kazanç oynaması p95-p5 dB'),
            ('agc_pompalama_db_10ms', 'AGC 10 ms kazanç değişimi std dB'), ('estoi', 'eSTOI'), ('srr', 'Konuşma-artık dB')],
      'Kelime başı ve pompalama (duraklı düzen: aynı konuşma, ifadeler arası 350 ms)')
print("\n### Giriş seviyesine göre çıkış konuşma seviyesi (orijinal; yayılım = en yüksek - en düşük)\n")
print("| Senaryo | -38 dBFS giriş | -28 | -18 | Yayılım dB |\n|---|---|---|---|---|")
for s in scen:
    lv = {L: m([r['konusma'] for r in orig[s] if r['seviye'] == L]) for L in (-38.0, -28.0, -18.0)}
    print(f"| {s} | {lv[-38.0]} | {lv[-28.0]} | {lv[-18.0]} | {round(lv[-18.0] - lv[-38.0], 1)} |")
print("\n### SNR'ye göre eSTOI ve konuşma-artık farkı (orijinal)\n")
print("| Senaryo | eSTOI SNR5 | eSTOI SNR15 | SRR SNR5 | SRR SNR15 |\n|---|---|---|---|---|")
for s in scen:
    g = lambda k, snr: m([r[k] for r in orig[s] if r['snr'] == snr])
    print(f"| {s} | {g('estoi', 5.0)} | {g('estoi', 15.0)} | {g('srr', 5.0)} | {g('srr', 15.0)} |")
