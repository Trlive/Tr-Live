#!/usr/bin/env python3
"""TR Live — gürültü engelleme motorları aynı kayıt, aynı koşul karşılaştırması (masaüstü x86_64; TELEFON ÖLÇÜMÜ DEĞİL).

Her motora AYNI 48 kHz mono giriş verilir (aynı temiz konuşma, aynı gürültü, aynı SNR) ve çıkış aynı ölçütlerle temiz
konuşmaya karşı değerlendirilir. Motorlar:
  KAPALI        işlem yok.
  RNNOISE       uygulamadaki motor: tv_engine (RNNoise 0.2, varsayılan model), tv_eval ile — cihazdakiyle aynı C kodu.
  WEBRTC_NS     uygulamanın yedeği: GERÇEK WebRTC m150 APM gürültü bastırıcısı (kHigh), tools/agc_study/apm_m150_tool
                (HPF/AEC/AGC kapalı; yalnız NS). APM 48 kHz sesi 32 kHz'de iki banda ayırarak işler; bu bant süzgeci
                doğrusal fazlı DEĞİLDİR. Dalga biçimi/izdüşüm ölçütleri (SI-SDR, konuşma/gürültü kazancı, ilk hece)
                faz kaymasını kayıp sayacağı için bu motorda YAZILMAZ (null); fazdan etkilenmeyen STOI/eSTOI ve
                konuşmasız aralardaki enerji ölçütü yazılır.
  DFN3          DeepFilterNet3 (MIT/Apache-2.0), PyTorch başvuru uygulaması, tam bastırma.
  DFN3_LIM12    aynı model, en fazla 12 dB bastırma (atten_lim_db=12).
  RNNOISE_LIM20 / RNNOISE_LIM12  DENEY (uygulamada yok): RNNoise çıkışına hizalı kuru sesin küçük bir payı eklenerek
                bastırma 20 / 12 dB ile sınırlanır (konuşma düzeyi korunur).
DFN3 yalnız bu ölçüm için çalıştırılır; uygulamaya eklenmemiştir (pip: deepfilternet 0.5.6 + torch; uygulama bağımlılığı değil).

Senaryolar (sentetik gürültüler eval_audio.py ile aynı üreticiler; konuşma LibriSpeech CC BY 4.0, müzik CC BY 3.0):
  sessiz_oda_30dB, fan_klima_5dB, trafik_5dB (sentetik: gümbürtü + geçen araç dalgaları), klavye_10dB,
  muzik_arka_plan_10dB, arka_konusma_tek_10dB, kalabalik_5dB, kalabalik_0dB.
  Arka konuşma / kalabalık: her an HEDEF KONUŞMACIDAN FARKLI kişilerin sesi (diğer iki konuşmacının kaydırılmış
  bölümleri; kalabalıkta 4 ses). eval_audio.py'deki "kalabalik" hedefin kendi sesini de içerir; burada içermez.
Ölçütler (ilk 0,5 s açılış atlanır; her çıkış temiz konuşmayla çapraz korelasyonla tam örnek hizalanır, gecikme yazılır):
  si_sdr, stoi, estoi; speech_gain_db (konuşma bölümlerinde temiz konuşmaya izdüşüm kazancı; 0 = konuşma kısılmadı);
  noise_gain_db (çıkışın GÜRÜLTÜ sinyaline izdüşüm kazancı, tüm süre: konuşma sırasında da arka planın ne kadar kaldığı;
  doğrusal olmayan işlemde yaklaşık bir ölçüdür); nr_pause_db (konuşmasız aralarda çıkış/giriş enerjisi);
  onset_gain_db (≥250 ms sessizlikten sonra başlayan her konuşmanın ilk 60 ms'inde izdüşüm kazancı: ilk hece);
  ms_per_10ms (masaüstü işlem süresi / 10 ms ses; tek iş parçacığı; telefon değil).
Kullanım: compare_engines.py <tv_eval> <model.bin> <apm_m150_tool> <veri_klasörü> <dfn3_model_klasörü> <çıktı.json>
Son ölçüm: sonuclar/motor_karsilastirma_v2.172.0.json.
"""
import json
import os
import subprocess
import sys
import tempfile
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from eval_audio import (SR, WARM, clicks, db, fan, load, pause_mask, pink, proj_gain_db, rng,  # noqa: E402
                        run_engine, scale_to_snr, si_sdr, speech_mask, stoi_pair)


def lowpass_ma(x, k):
    return np.convolve(x, np.ones(k) / k, mode="same")


def traffic(n, seed):
    """Trafik (sentetik): sürekli alçak frekans gümbürtü + 3-7 s'de bir yaklaşan/uzaklaşan araç (bant sınırlı gürültü)."""
    r = rng(seed)
    rumble = lowpass_ma(np.cumsum(r.standard_normal(n)) - lowpass_ma(np.cumsum(r.standard_normal(n)), 4801), 40)
    rumble /= np.std(rumble) + 1e-12
    car = pink(n, seed + 1)
    car = car - lowpass_ma(car, 24)  # ~2 kHz üstünü kıs
    env = np.full(n, 0.15)
    pos = int(r.uniform(0.5, 2.0) * SR)
    while pos < n:
        L = int(r.uniform(2.0, 3.5) * SR)
        w = np.hanning(L) ** 2 * r.uniform(0.6, 1.2)
        e = min(n, pos + L)
        env[pos:e] += w[: e - pos]
        pos += int(r.uniform(3.0, 7.0) * SR)
    return rumble + 2.0 * car / (np.std(car) + 1e-12) * env


def apm_ns(tool, x):
    with tempfile.TemporaryDirectory() as d:
        fi, fo = os.path.join(d, "in.f32"), os.path.join(d, "out.f32")
        (x / 32768.0).astype(np.float32).tofile(fi)
        t0 = time.perf_counter()
        subprocess.run([tool, fi, fo, "0", "0", "0", "0", "1", "0"], check=True, capture_output=True)
        dt = time.perf_counter() - t0
        return np.fromfile(fo, dtype=np.float32).astype(np.float64) * 32768.0, dt


def scenarios(data):
    """Temiz konuşma, senaryolar ve maskeler (tüm motorlar ve deneyler için AYNI veri)."""
    names = ("198-209-0000.ogg", "3436-172162-0000.ogg", "5703-47212-0000.ogg")
    spk = [load(os.path.join(data, f)) for f in names]
    music = load(os.path.join(data, "Kevin_MacLeod_-_Vibe_Ace.ogg"), seconds=40)
    seg = 13 * SR
    clean = np.concatenate([s[:seg] for s in spk])
    clean = clean / np.max(np.abs(clean)) * 12000
    n = len(clean)

    def other(k, j, off_s):
        """k. bölüm için j. "diğer" konuşmacının off_s saniye kaydırılmış sesi (hedeften farklı kişi)."""
        o = spk[(k + 1 + j) % 3]
        return np.roll(np.resize(o, seg), int(off_s * SR))

    single = np.concatenate([other(k, 0, 3.1) for k in range(3)])
    crowd = np.concatenate([other(k, 0, 2.3) + other(k, 1, 5.7) + other(k, 0, 8.9) + other(k, 1, 11.3) for k in range(3)])
    scen = {
        "sessiz_oda_30dB": (rng(1).standard_normal(n), 30),
        "fan_klima_5dB": (fan(n, 2), 5),
        "trafik_5dB": (traffic(n, 21), 5),
        "klavye_10dB": (clicks(n, 5), 10),
        "muzik_arka_plan_10dB": (np.resize(music, n), 10),
        "arka_konusma_tek_10dB": (single, 10),
        "kalabalik_5dB": (crowd, 5),
        "kalabalik_0dB": (crowd, 0),
    }
    scen = {k: (scale_to_snr(clean, v, snr), snr) for k, (v, snr) in scen.items()}
    full = speech_mask(clean)
    mask, pmask = full.copy(), pause_mask(full)
    mask[:WARM] = False
    pmask[:WARM] = False
    # ilk hece pencereleri: ≥250 ms konuşmasızlıktan sonra başlayan konuşmanın ilk 60 ms'i
    onset = np.zeros(n, dtype=bool)
    gap = int(0.25 * SR)
    count = 0
    for e in np.flatnonzero(full[1:] & ~full[:-1]) + 1:
        if e > WARM + gap and not full[e - gap:e].any():
            onset[e:e + int(0.06 * SR)] = True
            count += 1
    meta = {"sample_rate": SR, "speech_seconds": round(n / SR, 1), "onsets": count,
            "platform": "masaüstü x86_64, tek iş parçacığı",
            "note": "telefon (ARM64) ölçümü DEĞİL; yalnız motor bloğu (APM'nin HPF/AEC3/AGC'si dahil değil)"}
    return clean, scen, mask, pmask, onset, meta


def align_to(clean, y):
    """Çıkışı temiz konuşmaya tam örnek hizalar (0..60 ms gecikme aranır)."""
    n = len(clean)
    y = np.concatenate([y[:n], np.zeros(max(0, n - len(y)))])
    a, b = clean[WARM:WARM + 10 * SR], y[WARM:WARM + 10 * SR]
    xc = np.fft.irfft(np.fft.rfft(b, 2 * len(b)) * np.conj(np.fft.rfft(a, 2 * len(a))))
    lag = int(np.argmax(xc[:2881]))
    return np.concatenate([y[lag:], np.zeros(lag)]), lag


def evaluate(clean, x, nz, y, mask, pmask, onset, dt, phase_ok=True):
    ya, lag = align_to(clean, y)
    sl = slice(WARM, len(clean))
    r = {
        "lag_samples": lag,
        "si_sdr": round(si_sdr(clean[sl], ya[sl]), 2),
        "stoi": round(stoi_pair(clean[sl], ya[sl], False), 3),
        "estoi": round(stoi_pair(clean[sl], ya[sl], True), 3),
        "speech_gain_db": round(proj_gain_db(ya[mask], clean[mask]), 2),
        "noise_gain_db": round(proj_gain_db(ya[sl], nz[sl]), 1),
        "nr_pause_db": round(db(np.mean(ya[pmask] ** 2)) - db(np.mean(x[pmask] ** 2)), 1),
        "onset_gain_db": round(proj_gain_db(ya[onset], clean[onset]), 2),
        "ms_per_10ms": round(dt / (len(clean) / 480) * 1000, 3),
    }
    if not phase_ok:
        for k in ("si_sdr", "speech_gain_db", "noise_gain_db", "onset_gain_db"):
            r[k] = None
    return r


def main():
    tv_eval, model, apm_tool, data, dfn_dir, out = sys.argv[1:7]
    import torch
    from df.enhance import enhance, init_df
    torch.set_num_threads(1)
    dfm, dfs, _ = init_df(model_base_dir=dfn_dir, post_filter=False, log_level="ERROR")

    def dfn(x, lim):
        t0 = time.perf_counter()
        y = enhance(dfm, dfs, torch.from_numpy((x / 32768.0)[None, :].astype(np.float32)), atten_lim_db=lim)
        return y[0].numpy().astype(np.float64) * 32768.0, time.perf_counter() - t0

    def rnn(x):
        y, _, st = run_engine(tv_eval, model, x.copy(), 1, 0)
        return y, float(st.get("avg_us", 0)) * len(x) / 480 / 1e6

    engines = {
        "KAPALI": (lambda x: (x.copy(), 0.0), True),
        "RNNOISE": (rnn, True),
        "WEBRTC_NS": (lambda x: apm_ns(apm_tool, x), False),
        "DFN3": (lambda x: dfn(x, None), True),
        "DFN3_LIM12": (lambda x: dfn(x, 12), True),
    }
    clean, scen, mask, pmask, onset, meta = scenarios(data)
    res = {"meta": meta, "speech": {}}
    for name, (nz, snr) in scen.items():
        x = clean + nz
        row = {"snr_in_db": snr}
        for en, (fn, phase_ok) in engines.items():
            y, dt = fn(x)
            row[en] = evaluate(clean, x, nz, y, mask, pmask, onset, dt, phase_ok)
            if en == "RNNOISE":
                # Deney (uygulamada YOK): bastırma sınırı — çıkışa hizalı kuru sesin küçük bir payı eklenir,
                # y = (ıslak + a·kuru) / (1 + a), a = f / (1 - f), f = 10^(-sınır/20). Konuşma düzeyi korunur.
                xd = np.concatenate([np.zeros(960), x[: len(y) - 960]])
                for lim in (20, 12):
                    f = 10 ** (-lim / 20)
                    a = f / (1 - f)
                    row["RNNOISE_LIM%d" % lim] = evaluate(clean, x, nz, (y + a * xd) / (1 + a), mask, pmask, onset, dt)
        res["speech"][name] = row
        print(name, json.dumps(row, ensure_ascii=False), flush=True)
    with open(out, "w") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
