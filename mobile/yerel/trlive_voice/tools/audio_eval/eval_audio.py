#!/usr/bin/env python3
"""TR Live Voice Engine — gürültü bastırma (RNNoise) ve akıllı müzik koruma çevrimdışı nesnel ölçümü.

Aynı kayıt üç koşulda işlenir: KAPALI (işleme yok), AI (RNNoise, müzik koruma kapalı), AI+MK (müzik koruma açık).
Ölçütler (hepsi açık kaynak, kendi kodumuz veya MIT lisanslı pystoi):
  - SI-SDR (dB): ölçek bağımsız sinyal/bozulma oranı, temiz kaynağa göre (Le Roux vd., 2019). RNNoise 0.2'nin
    20 ms (960 örnek) algoritmik gecikmesi hizalanır.
  - STOI / eSTOI: kısa süreli anlaşılırlık (Taal vd. 2011; Jensen & Taal 2016) — pystoi (MIT).
  - Gürültü azaltma (dB): yalnız-gürültü bölümlerinde çıkış/giriş enerji oranı.
  - Konuşma düzeyi değişimi (dB): temiz konuşmanın etkin olduğu bölümlerde.
  - Müzik koruma: yalnız müzik kaydında SI-SDR (temiz müziğe göre) ve düzey kaybı.
  - Sahne sınıflandırıcı: kaynak türüne göre çerçeve oranları (yanlış "müzik" kararı özellikle izlenir).
PESQ KULLANILMADI: ITU-T P.862 başvuru kodu lisans koşullarına tabidir; uygunluğu doğrulanmadan çalıştırılmadı.

Veri: LibriSpeech örnekleri (CC BY 4.0) ve Kevin MacLeod "Vibe Ace" (CC BY 3.0) — tools/agc_study/fetch_data.sh
(SHA-256 doğrulamalı). Gürültüler bu betikte sentetik üretilir (beyaz, pembe, fan/klima, şebeke vızıltısı + fan
ıslığı, kalabalık uğultusu (LibriSpeech karışımı), klavye tıkırtısı, kapı çarpması). Kişisel ses verisi kullanılmaz.

Kullanım: eval_audio.py <tv_eval> <model.bin> <veri_klasörü> <çıktı.json> [--quick]
  --quick: yalnız sahne sınıflandırıcı oranları (ayar sırasında hızlı yineleme).
Son ölçüm: sonuclar/olcum_v2.171.0.json (masaüstü x86_64; telefon ölçümü DEĞİLDİR).
"""
import json
import os
import subprocess
import sys
import tempfile

import numpy as np

try:
    from pystoi import stoi as _stoi
except Exception:  # pragma: no cover
    _stoi = None

SR = 48000
DELAY = 960  # RNNoise 0.2 algoritmik gecikmesi (ölçüldü: native/tests, gecikme hizalama)
SCENES = ["silence", "speech", "music", "noise", "transient", "mixed"]


def load(path, seconds=None):
    cmd = ["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]
    raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    x = np.frombuffer(raw, dtype=np.float32).astype(np.float64) * 32767.0
    if seconds:
        x = x[: int(seconds * SR)]
    return x


def rng(seed):
    return np.random.default_rng(seed)


def pink(n, seed):
    w = rng(seed).standard_normal(n)
    f = np.fft.rfft(w)
    k = np.arange(len(f))
    k[0] = 1
    f /= np.sqrt(k)
    return np.fft.irfft(f, n)


def fan(n, seed):
    """Fan/klima: pembe gürültü + 120 Hz altı uğultu vurgusu + hafif genlik dalgalanması."""
    x = pink(n, seed)
    t = np.arange(n) / SR
    x = x * (1 + 0.1 * np.sin(2 * np.pi * 0.3 * t))
    b = rng(seed + 1).standard_normal(n)
    b = np.convolve(b, np.ones(200) / 200, mode="same")  # alçak frekans gümbürtü
    return x + 3 * b


def hum(n, seed):
    t = np.arange(n) / SR
    v = sum(np.sin(2 * np.pi * 100 * h * t) / h for h in range(1, 9)) + 0.5 * np.sin(2 * np.pi * 1700 * t)
    return v + 0.3 * rng(seed).standard_normal(n)


def clicks(n, seed):
    """Klavye: düzensiz aralıklı kısa, parlak tıkırtılar (8-12/s)."""
    r = rng(seed)
    x = np.zeros(n)
    pos = 0
    while pos < n - 600:
        pos += int(r.uniform(0.06, 0.16) * SR)
        if pos >= n - 600:
            break
        L = 400
        x[pos:pos + L] += r.standard_normal(L) * np.exp(-np.arange(L) / 60.0) * r.uniform(0.5, 1.0)
    return x


def door(n, seed):
    """Kapı çarpması: 2 s'de bir, alçak frekanslı darbe + rezonans."""
    r = rng(seed)
    x = np.zeros(n)
    t = np.arange(int(0.4 * SR)) / SR
    hit = (r.standard_normal(len(t)) * np.exp(-t * 40) + np.sin(2 * np.pi * 90 * t) * np.exp(-t * 12) * 3)
    for p in range(int(0.7 * SR), n - len(t), 2 * SR):
        x[p:p + len(t)] += hit
    return x


def scale_to_snr(clean, noise, snr_db):
    act = clean[np.abs(clean) > 0.05 * np.max(np.abs(clean))]
    pc = np.mean(act ** 2) if len(act) else np.mean(clean ** 2)
    pn = np.mean(noise ** 2) + 1e-12
    return noise * np.sqrt(pc / (pn * 10 ** (snr_db / 10)))


def run_engine(tv_eval, model, x, ns, mk):
    with tempfile.TemporaryDirectory() as d:
        fi, fo, fs = os.path.join(d, "in.f32"), os.path.join(d, "out.f32"), os.path.join(d, "scene.txt")
        n = (len(x) // 480) * 480
        x[:n].astype(np.float32).tofile(fi)
        r = subprocess.run([tv_eval, model, fi, fo, str(ns), str(mk), fs], check=True, capture_output=True, text=True)
        y = np.fromfile(fo, dtype=np.float32).astype(np.float64)
        sc = np.loadtxt(fs, ndmin=2)
        stats = dict(kv.split("=") for kv in r.stderr.strip().split())
        return y, sc, stats


def align(y, ns):
    """İşlenmiş çıkışı (ns=1) 960 örnek geri kaydırır; işlenmemiş çıkış (ns=0) zaten hizalı."""
    if not ns:
        return y
    return np.concatenate([y[DELAY:], np.zeros(DELAY)])


def si_sdr(ref, est):
    ref = ref - ref.mean()
    est = est - est.mean()
    a = np.dot(est, ref) / (np.dot(ref, ref) + 1e-12)
    t = a * ref
    e = est - t
    return 10 * np.log10(np.dot(t, t) / (np.dot(e, e) + 1e-12))


def stoi_pair(ref, est, extended):
    if _stoi is None:
        return None
    return float(_stoi(ref / 32768.0, est / 32768.0, SR, extended=extended))


def speech_mask(clean, frame=480):
    n = len(clean) // frame
    e = np.array([np.mean(clean[i * frame:(i + 1) * frame] ** 2) for i in range(n)])
    thr = np.max(e) * 10 ** (-35 / 10)
    m = np.repeat(e > thr, frame)
    return np.concatenate([m, np.zeros(len(clean) - len(m), dtype=bool)])


def db(x):
    return 10 * np.log10(x + 1e-12)


def scene_hist(sc, skip=100):
    s = sc[skip:, 0].astype(int)
    s = s[s >= 0]
    if len(s) == 0:
        return {}
    return {SCENES[k]: round(float(np.mean(s == k)), 3) for k in range(6)}


def main():
    tv_eval, model, data, out = sys.argv[1:5]
    quick = "--quick" in sys.argv  # yalnız sahne sınıflandırıcı (ayar sırasında hızlı yineleme)
    speech = [load(os.path.join(data, f)) for f in ("198-209-0000.ogg", "3436-172162-0000.ogg", "5703-47212-0000.ogg")]
    music = load(os.path.join(data, "Kevin_MacLeod_-_Vibe_Ace.ogg"), seconds=40)
    clean = np.concatenate([s[: 13 * SR] for s in speech])  # ~39 s, üç konuşmacı
    clean = clean / np.max(np.abs(clean)) * 12000
    n = len(clean)
    # kalabalık: üç konuşmacının kaydırılıp toplandığı uğultu (hedef konuşmacıdan bağımsız bölümler)
    babble = sum(np.roll(np.concatenate([s, s, s, s])[: n], k * 7919) for k, s in enumerate(speech * 2))
    noises = {
        "sessiz_oda_30dB": (rng(1).standard_normal(n), 30),
        "fan_klima_5dB": (fan(n, 2), 5),
        "vizilti_fan_islik_10dB": (hum(n, 3), 10),
        "pembe_gurultu_0dB": (pink(n, 4), 0),
        "kalabalik_10dB": (babble, 10),
        "klavye_10dB": (clicks(n, 5), 10),
        "kapi_carpmasi_5dB": (door(n, 6), 5),
        "muzik_arka_plan_10dB": (np.resize(music, n), 10),
    }
    mask = speech_mask(clean)
    if quick:
        noises = {}
    results = {"meta": {"sample_rate": SR, "delay_samples": DELAY, "speech_seconds": round(n / SR, 1),
                        "stoi": _stoi is not None, "pesq": "kullanılmadı (lisans)"}, "speech": {}, "music": {}, "scene": {}}
    for name, (nz, snr) in noises.items():
        nz = scale_to_snr(clean, nz, snr)
        x = clean + nz
        row = {"snr_in_db": snr}
        for label, ns, mk in (("KAPALI", 0, 0), ("AI", 1, 0), ("AI+MK", 1, 1)):
            y, sc, st = run_engine(tv_eval, model, x.copy(), ns, mk)
            m = min(len(y), n)
            ya = align(y, ns)[:m]
            ref = clean[:m]
            # yalnız-gürültü: aynı gürültüyü tek başına işle (doğrusal olmayan sistemde yaklaşık; bilgi amaçlı)
            yn, _, _ = run_engine(tv_eval, model, nz.copy(), ns, mk)
            yna = align(yn, ns)[:m]
            nr = db(np.mean(yna ** 2)) - db(np.mean(nz[:m] ** 2))
            sp_lvl = db(np.mean(ya[mask[:m]] ** 2)) - db(np.mean(x[:m][mask[:m]] ** 2))
            row[label] = {
                "si_sdr": round(si_sdr(ref, ya), 2),
                "stoi": round(stoi_pair(ref, ya, False), 3) if _stoi else None,
                "estoi": round(stoi_pair(ref, ya, True), 3) if _stoi else None,
                "noise_reduction_db": round(nr, 1),
                "speech_level_db": round(sp_lvl, 1),
                "avg_us": float(st.get("avg_us", 0)),
                "max_us": int(st.get("max_us", 0)),
                "p95_us": int(st.get("p95_us", 0)),
            }
            if mk:
                row[label]["scene"] = scene_hist(sc)
        results["speech"][name] = row
        print(name, json.dumps(row, ensure_ascii=False))
    # müzik koruma: yalnız müzik (temiz) ve müzik + gürültü
    mn = len(music)
    for name, nz in [] if quick else (("yalniz_muzik", np.zeros(mn)), ("muzik+fan_15dB", scale_to_snr(music, fan(mn, 9), 15)),
                     ("muzik+pembe_10dB", scale_to_snr(music, pink(mn, 10), 10))):
        x = music + nz
        row = {}
        for label, ns, mk in (("KAPALI", 0, 0), ("AI", 1, 0), ("AI+MK", 1, 1)):
            y, sc, st = run_engine(tv_eval, model, x.copy(), ns, mk)
            m = min(len(y), mn)
            ya = align(y, ns)[:m]
            ref = music[:m]
            skip = 3 * SR  # sınıflandırıcının ilk kararını vermesi için ilk 3 s ölçüme katılmaz
            row[label] = {
                "si_sdr": round(si_sdr(ref[skip:], ya[skip:]), 2),
                "level_db": round(db(np.mean(ya[skip:] ** 2)) - db(np.mean(ref[skip:] ** 2)), 1),
            }
            if mk:
                row[label]["scene"] = scene_hist(sc, skip=300)
                row[label]["floor_mean"] = round(float(np.mean(sc[300:, 1])), 3)
        results["music"][name] = row
        print(name, json.dumps(row, ensure_ascii=False))
    # sahne sınıflandırıcı: kaynak türüne göre (temiz)
    extra = []
    for nm, (nz, snr) in (("konusma+fan_5dB", (fan(n, 2), 5)), ("konusma+vizilti_10dB", (hum(n, 3), 10)),
                          ("konusma+muzik_10dB", (np.resize(music, n), 10))):
        extra.append((nm, clean + scale_to_snr(clean, nz, snr)))
    for name, x in extra + [("konusma_temiz", clean), ("muzik_temiz", music), ("fan_klima", fan(20 * SR, 11) * 2000),
                    ("vizilti_fan", hum(20 * SR, 12) * 2000), ("klavye", clicks(20 * SR, 13) * 8000),
                    ("kalabalik", babble[: 20 * SR] / np.max(np.abs(babble)) * 8000)]:
        _, sc, _ = run_engine(tv_eval, model, x.copy(), 1, 1)
        results["scene"][name] = scene_hist(sc)
        print("sahne", name, results["scene"][name])
    with open(out, "w") as f:
        json.dump(results, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
