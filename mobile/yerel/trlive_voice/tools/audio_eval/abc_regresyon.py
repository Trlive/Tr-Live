# v2.179.0 ses kalitesi regresyon ölçümü (A = v2.163.6 zinciri, B = v2.178.3 RNNoise zinciri).
# Kullanım: önce ../agc_study/build_apm_tool.sh, sonra python3 abc_regresyon.py. Çevrimdışı ölçüm (masaüstü x86_64 simülasyonu, gerçek WebRTC m150 APM + tv_engine). Telefon ölçümü DEĞİLDİR.
import sys, os, json, math, subprocess, tempfile
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'agc_study'))
import dataset as E
from pystoi import stoi
from scipy.signal import welch, correlate
SR = 48000; HERE = os.path.dirname(os.path.abspath(__file__))
S = os.environ.get('ABC_OUT', os.path.join(HERE, 'out')); os.makedirs(S, exist_ok=True)
TOOL = os.environ.get('APM_TOOL', os.path.join(HERE, '..', 'agc_study', 'build', 'apm_m150_tool'))
BLOB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'android', 'src', 'main', 'assets', 'trlive_voice', 'rnnoise02_default.bin')
TMP = tempfile.mkdtemp(dir=S)
def run(tool, x, hpf, aec, agc1, ns, rn):
    i = os.path.join(TMP, 'i.f32'); o = os.path.join(TMP, 'o.f32')
    x.astype(np.float32).tofile(i)
    a = [TOOL, i, o, str(hpf), str(aec), str(agc1), '0', str(ns), str(rn)] + ([BLOB] if rn else [])
    subprocess.run(a, check=True, capture_output=True)
    y = np.fromfile(o, np.float32); return np.pad(y, (0, max(0, len(x)-len(y))))
CHAINS = {
  'KAPALI (NS yok)': ('cur', 1, 1, 1, 0, 0),
  'A: v2.163.6 (WebRTC NS)': ('cur', 1, 1, 1, 1, 0),
  'B: v2.178.3 (RNNoise)': ('cur', 1, 1, 1, 0, 1),
}
pool = [E.load(n) for n in ['198-209-0000', '3436-172162-0000', '5703-47212-0000']]
def gapped(t):
    f = 10*np.log10(np.array([np.mean(t[i:i+480]**2)+1e-12 for i in range(0, len(t)-480, 480)]))
    a = 10*math.log10(np.mean(t[np.abs(t)>0]**2)); low = f < a-30; cuts=[]; run_=0
    for i,v in enumerate(low):
        run_ = run_+1 if v else 0
        if run_==4 and (not cuts or i*480-cuts[-1] > SR//4): cuts.append(i*480)
    parts = np.split(t, cuts); gap = np.zeros(int(0.35*SR), np.float32); out=[]
    for p in parts: out += [p, gap]
    return np.concatenate(out[:-1])
sp = np.concatenate([np.zeros(SR)] + [gapped(p) for p in pool] + [np.zeros(SR//2)]).astype(np.float64)
sp = sp[:1980000]; n = len(sp)
fr = np.array([np.mean(sp[i:i+480]**2) for i in range(0, n, 480)])
act = np.repeat(fr > 10**((10*math.log10(fr.max())-40)/10), 480)[:n]
sp *= 10**(-26/20) / E.rms(sp[act])          # etkin konuşma -26 dBFS
pz = np.convolve(act.astype(float), np.ones(int(0.05*SR)), 'same') == 0   # konuşmadan 50 ms+ uzak
pz[:SR//2] = False
NZ = E.noises(n, pool)
SC = {'sessiz oda (-65 dBFS taban)': ('pink', -65), 'fan / klima (SNR 10 dB)': ('fan', 10),
      'kalabalık (SNR 10 dB)': ('kalabalik', 10), 'klavye (SNR 10 dB)': ('klavye', 10)}
def bands(x, m):
    f, p = welch(x[m], SR, nperseg=2048)
    out = {}
    for lo, hi in [(100,300),(300,1000),(1000,2000),(2000,4000),(4000,8000),(8000,16000)]:
        out[f'{lo}-{hi}'] = 10*math.log10(p[(f>=lo)&(f<hi)].sum()+1e-20)
    return out
res = {}
wavd = os.path.join(S, 'dinleme'); os.makedirs(wavd, exist_ok=True)
for sname, (nz, lvl) in SC.items():
    if nz == 'pink':
        v = E.bp(E.pink(n), 50, 16000); v *= 10**(lvl/20)/E.rms(v)
    else:
        v = NZ[nz]; v = v * (E.rms(sp[act]) / 10**(lvl/20)) / E.rms(v)
    x = sp + v
    res[sname] = {}
    bs = bands(sp, act)
    for cname, (tool, hpf, aec, agc1, ns, rn) in CHAINS.items():
        y = run(tool, x, hpf, aec, agc1, ns, rn)[:n]
        c = correlate(y[SR:SR*6+4800], sp[SR:SR*6], 'valid', method='fft'); lag = int(np.argmax(np.abs(c[:4800])))
        y = np.pad(y[lag:], (0, lag))
        g = float(np.dot(y[act], sp[act]) / np.dot(sp[act], sp[act]))
        e = y[act] - g*sp[act]
        by = bands(y, act)
        r = {'gecikme_ms': round(lag/48, 1),
             'konusma_bileseni_db': round(20*math.log10(max(g,1e-9)), 2),
             'cikis_konusma_dbfs': round(20*math.log10(E.rms(y[act])+1e-12), 2),
             'tepe_dbfs': round(20*math.log10(np.max(np.abs(y))+1e-12), 2),
             'kirpilma_orani': float(np.mean(np.abs(y) >= 0.999)),
             'stoi': round(float(stoi(sp[SR//2:], y[SR//2:], SR)), 3),
             'estoi': round(float(stoi(sp[SR//2:], y[SR//2:], SR, extended=True)), 3),
             'si_sdr_db': round(10*math.log10(np.sum((g*sp[act])**2)/np.sum(e**2)), 2),
             'duraklama_gurultu_azaltma_db': round(10*math.log10((np.mean(y[pz]**2)+1e-20)/(np.mean(x[pz]**2)+1e-20)), 1),
             # spektral eğim: konuşma bölümlerinde bant düzeyi - temiz konuşmanın bant düzeyi, 1-2 kHz'e göre normalize
             'bant_farki_db': {k: round((by[k]-bs[k]) - (by['1000-2000']-bs['1000-2000']), 2) for k in bs}}
        res[sname][cname] = r
        if sname.startswith(('sessiz', 'kalab', 'fan')) and cname[0] in 'AB':
            if sname.startswith(('sessiz', 'kalab', 'fan')):
                tag = sname.split()[0].replace('/','') + '_' + cname.split(':')[0] + ''
                subprocess.run(['ffmpeg','-v','error','-y','-f','f32le','-ar','48000','-ac','1','-i','-', os.path.join(wavd, tag+'.wav')],
                               input=(y[:SR*14]*0.9).astype(np.float32).tobytes(), check=True)
    subprocess.run(['ffmpeg','-v','error','-y','-f','f32le','-ar','48000','-ac','1','-i','-', os.path.join(wavd, sname.split()[0].replace('/','')+'_GIRIS.wav')],
                   input=(x[:SR*14]*0.9).astype(np.float32).tobytes(), check=True)
json.dump(res, open(os.path.join(S, 'abc.json'), 'w'), ensure_ascii=False, indent=1)
for s, d in res.items():
    print('\n##', s)
    print(f"{'zincir':34s} gec  konş  çıkış  tepe  kırp  stoi  estoi sisdr  durak  2-4k  4-8k  8-16k")
    for c, r in d.items():
        b = r['bant_farki_db']
        print(f"{c:34s} {r['gecikme_ms']:4.0f} {r['konusma_bileseni_db']:5.1f} {r['cikis_konusma_dbfs']:6.1f} {r['tepe_dbfs']:5.1f} {r['kirpilma_orani']:.3f} {r['stoi']:.3f} {r['estoi']:.3f} {r['si_sdr_db']:5.1f} {r['duraklama_gurultu_azaltma_db']:6.1f} {b['2000-4000']:5.1f} {b['4000-8000']:5.1f} {b['8000-16000']:5.1f}")
