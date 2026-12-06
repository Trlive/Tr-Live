# AGC + RNNoise: 6 senaryo, AYNI veri seti (LibriSpeech 5703-47212-0000 hedef konuşmacı, eval_ns gürültüleri, tohum 20261205),
# AYNI seviye koşulları (etkin konuşma -38/-28/-18 dBFS; SNR 5/15 dB; 8 gürültü).
# Araç: apmtool/apm_m150_tool = GERÇEK WebRTC APM (libwebrtc, m150 ile aynı kaynak damgası) + RNNoise APM içinde
# capture post-processor (Android ile aynı konum). x86_64 masaüstü benzetimi: Android cihaz ölçümü DEĞİLDİR.
# Tüm senaryolarda HPF + AEC3 açık (uzak uç sessiz) = Android "Dengeli" profilde RNNoise açıkken APM durumu.
# Kullanım: fetch_data.sh && build_apm_tool.sh && python3 eval_agc6.py   (sonuç: out/results_agc6.json; özet: summarize.py)
import os, sys, json, math, subprocess, tempfile
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dataset as E
from scipy.signal import resample_poly, stft
from pystoi import stoi
SR = 48000; HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.environ.get('APM_TOOL', os.path.join(HERE, 'build', 'apm_m150_tool'))
BLOB = os.path.join(HERE, '..', '..', 'android', 'src', 'main', 'assets', 'trlive_voice', 'rnnoise02_default.bin')
OUTD = os.environ.get('AGC_OUT', os.path.join(HERE, 'out')); os.makedirs(OUTD, exist_ok=True)
TMP = tempfile.mkdtemp()

def apm(x, hpf, aec, agc1, agc2, ns, rn):
    i, o, p = (os.path.join(TMP, n) for n in ('i.f32', 'o.f32', 'p.f32'))
    x.astype(np.float32).tofile(i)
    r = subprocess.run([TOOL, i, o, str(hpf), str(aec), str(agc1), str(agc2), str(ns), str(rn), BLOB, p], capture_output=True, text=True)
    if r.returncode != 0: raise RuntimeError(r.stderr)
    y = np.fromfile(o, np.float32); pre = np.fromfile(p, np.float32)
    fix = lambda a: np.pad(a, (0, max(0, len(x) - len(a))))[:len(x)]
    return fix(y), fix(pre)

# senaryo -> (çıkış, RNNoise girişi (AGC sonrası), AGC aşaması girişi (kazanç izi için; None = ölçülmez))
def s1(x): y, p = apm(x, 1, 1, 0, 0, 0, 1); return y, p, None
def s2(x): y, p = apm(x, 1, 1, 1, 0, 0, 1); return y, p, apm(x, 1, 1, 0, 0, 0, 0)[1]
def s3(x): y, p = apm(x, 1, 1, 0, 1, 0, 1); return y, p, apm(x, 1, 1, 0, 0, 0, 0)[1]
def s4(x): y, p = apm(x, 1, 1, 1, 1, 0, 1); return y, p, apm(x, 1, 1, 0, 0, 0, 0)[1]
def s5(x):
    y1, p = apm(x, 1, 1, 0, 0, 0, 1)            # RNNoise (AGC yok)
    y, _ = apm(y1, 0, 0, 0, 1, 0, 0)             # ardından AGC2 (yalnız AGC2: bant bölme yok, 48 kHz)
    return y, p, y1
def s6(x): y, p = apm(x, 1, 1, 1, 0, 1, 0); return y, p, None
SCEN = {
    'S1 AGC kapalı -> RNNoise': s1,
    'S2 AGC1 -> RNNoise (MEVCUT zincir)': s2,
    'S3 AGC2 -> RNNoise': s3,
    'S4 AGC1+AGC2 -> RNNoise': s4,
    'S5 RNNoise -> AGC2 (RNNoise sonrası; varsayımsal)': s5,
    'S6 AGC1 + WebRTC NS, RNNoise yok (MEVCUT geri dönüş)': s6,
}
NOISES = ['fan', 'klima', 'trafik', 'klavye', 'televizyon', 'kalabalik', 'genis_bant', 'ugultu_50hz']
LEVELS = [-38.0, -28.0, -18.0]; SNRS = [5.0, 15.0]

def db(x): return 20 * math.log10(E.rms(x) + 1e-9)
def fdb(x, w):
    n = len(x) // w; f = x[:n * w].reshape(n, w); return 10 * np.log10(np.mean(f.astype(np.float64) ** 2, axis=1) + 1e-14)

def lag_of(ref, y):
    lag, _ = E.align(ref, y); return lag

def metrics(c, y, pre, agc_in, mask, inner, onsets, act_frames, lead):
    lag = lag_of(c, y); ya = np.pad(y[lag:], (0, lag))
    lp = lag_of(c, pre); pa = np.pad(pre[lp:], (0, lp))
    r = {'gecikme_ms': round(lag / 48, 1)}
    st = ~mask & ~lead   # kalıcı durum sessizliği: konuşma arası duraklar + sondaki sessizlik (ilk 1,5 s HARİÇ)
    r['pre_konusma'] = round(db(pa[mask]), 1); r['pre_sessizlik'] = round(db(pa[st]), 1)
    r['konusma'] = round(db(ya[mask]), 1); r['artik'] = round(db(ya[st]), 1); r['srr'] = round(r['konusma'] - r['artik'], 1)
    r['baslangic_artik'] = round(db(ya[lead]), 1)   # akışın ilk 1,5 s'si (yalnız gürültü): AGC başlangıç davranışı
    r['kirpma_ppm'] = round(1e6 * float(np.mean(np.abs(y) >= 0.999)), 1)
    r['tepe_dbfs'] = round(20 * math.log10(float(np.max(np.abs(y))) + 1e-9), 1)
    r['estoi'] = round(float(stoi(resample_poly(c, 1, 3), resample_poly(ya, 1, 3), 16000, extended=True)), 3)
    # doğallık vekili: seviye eşitlenmiş log-spektral uzaklık (yalnız etkin konuşma STFT çerçeveleri)
    _, _, C = stft(c, SR, nperseg=1024); _, _, Y = stft(ya, SR, nperseg=1024)
    k = min(C.shape[1], Y.shape[1]); C = np.abs(C[:, :k]); Y = np.abs(Y[:, :k])
    ce = 10 * np.log10(np.mean(C ** 2, 0) + 1e-14); sel = ce > ce.max() - 30
    Cs, Ys = C[:, sel], Y[:, sel]; Ys = Ys * math.sqrt(np.sum(Cs ** 2) / (np.sum(Ys ** 2) + 1e-20))
    r['lsd_db'] = round(float(np.mean(np.sqrt(np.mean((20 * np.log10(Cs + 1e-7) - 20 * np.log10(Ys + 1e-7)) ** 2, axis=0)))), 2)
    # artık gürültü dalgalanması: konuşma arası duraklarda 50 ms seviyelerinin std'si (gürültü pompalanması)
    w = int(0.05 * SR); yd = fdb(ya, w); idn = fdb(inner.astype(np.float32), w) > -0.05
    r['artik_dalga_db'] = round(float(np.std(yd[idn])), 2) if idn.sum() > 3 else None
    # kelime başlangıcı: başlangıçtan sonraki ilk 50 ms'nin kazancı - sonraki 300 ms'nin kazancı (çıkış/temiz)
    loss = []
    for o in onsets:
        a, b, cc, dd = o, o + 2400, o + 2400, o + 2400 + 14400
        if dd > len(c) or a < 2 * SR: continue
        loss.append((db(ya[a:b]) - db(c[a:b])) - (db(ya[cc:dd]) - db(c[cc:dd])))
    r['basi_kayip_db'] = round(float(np.mean(loss)), 2) if loss else None
    return r

def gapped(t):
    """Aynı konuşma malzemesi: 40 ms+ süren düşük enerjili noktalardan ifadelere bölünür, araya 350 ms sessizlik eklenir
    (kelime başlangıcı ve pompalama ölçümü için)."""
    f = fdb(t, 480); a = 10 * math.log10(np.mean(t[np.abs(t) > 0] ** 2)); low = f < a - 30
    cuts = []; run = 0
    for i, v in enumerate(low):
        run = run + 1 if v else 0
        if run == 4 and (not cuts or i * 480 - cuts[-1] > SR // 4): cuts.append(i * 480)
    parts = np.split(t, cuts); gap = np.zeros(int(0.35 * SR), np.float32); out = []
    for p_ in parts: out += [p_, gap]
    return np.concatenate(out[:-1])

def main():
    only = os.environ.get('SCEN_ONLY')
    scen = {k: v for k, v in SCEN.items() if not only or k.split()[0] in only.split(',')}
    tgt0 = E.load('5703-47212-0000'); pool = [E.load('3436-172162-0000'), E.load('198-209-0000')]
    res = []
    for duzen in os.environ.get('DUZEN', 'orijinal,durakli').split(','):
        tgt = tgt0 if duzen == 'orijinal' else gapped(tgt0)
        res += run_one(duzen, tgt, pool, scen)
    json.dump(res, open(os.path.join(OUTD, os.environ.get('RES', 'results_agc6.json')), 'w'), ensure_ascii=False, indent=0)

def run_one(duzen, tgt, pool, scen):
    pad = np.zeros(int(1.5 * SR), np.float32); clean0 = np.concatenate([pad, tgt, pad])
    lead = np.zeros(len(clean0), bool); lead[:len(pad)] = True
    w = int(0.02 * SR); e = np.convolve(clean0 ** 2, np.ones(w) / w, 'same'); mask = e > (np.max(e) * 1e-4)
    idx = np.flatnonzero(mask); inner = np.zeros_like(mask); inner[idx[0]:idx[-1]] = True; inner &= ~mask
    act = E.rms(clean0[mask])
    f10 = fdb(clean0, 480); actl = 20 * math.log10(act)
    on = f10 > actl - 25; off = f10 < actl - 40; onsets = []; quiet = 0
    for i in range(len(f10)):
        if on[i] and quiet >= 15: onsets.append(i * 480)
        quiet = quiet + 1 if off[i] else (quiet if not on[i] else 0)
    print(duzen, 'kelime_baslangici_sayisi', len([o for o in onsets if o >= 2 * SR]), 'sure_s', round(len(clean0) / SR, 1), file=sys.stderr)
    act_frames = f10 > actl - 30
    nz = E.noises(len(clean0), pool); res = []
    for nname in NOISES:
        noise = nz[nname][:len(clean0)]
        for snr in SNRS:
            for lv in LEVELS:
                c = (clean0 * (10 ** (lv / 20) / act)).astype(np.float32)
                g = E.rms(c[mask]) / (E.rms(noise) * 10 ** (snr / 20)); x = (c + g * noise).astype(np.float32)
                for sname, fn in scen.items():
                    y, pre, agc_in = fn(x)
                    r = dict(duzen=duzen, senaryo=sname, gurultu=nname, snr=snr, seviye=lv, giris_konusma=round(db(x[mask]), 1), giris_sessizlik=round(db(x[~mask]), 1))
                    m = metrics(c, y, pre, None, mask, inner, onsets, act_frames, lead)
                    if agc_in is not None:   # AGC kazanç izi: AGC sonrası sinyal / AGC öncesi sinyal (aynı APM yapısı -> aynı gecikme)
                        post = y if sname.startswith('S5') else pre
                        gt = fdb(post, 480) - fdb(agc_in, 480); n = min(len(gt), len(act_frames))
                        gt = gt[:n]; lagf = round(m['gecikme_ms'] / 10)
                        sp = np.roll(act_frames[:n], lagf); ps = np.roll(fdb(inner.astype(np.float32), 480)[:n] > -0.05, lagf)
                        valid = fdb(agc_in, 480)[:n] > -75
                        gs = gt[sp & valid]; gp = gt[ps & valid]
                        m['agc_kazanc_konusma_db'] = round(float(np.median(gs)), 1)
                        m['agc_kazanc_durak_db'] = round(float(np.median(gp)), 1) if len(gp) else None
                        m['agc_oynama_p95_p5_db'] = round(float(np.percentile(gs, 95) - np.percentile(gs, 5)), 1)
                        m['agc_pompalama_db_10ms'] = round(float(np.std(np.diff(gt[sp & valid]))), 2)
                    r.update(m); res.append(r); print(json.dumps(r, ensure_ascii=False), flush=True)
    return res

if __name__ == '__main__':
    main()
