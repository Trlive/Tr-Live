"""AGC çalışması veri seti (masaüstü RNNoise değerlendirmesinde kullanılan veri setinin BİREBİR aynısı).

Konuşma: LibriSpeech (CC BY 4.0) 5703-47212-0000 (hedef), 3436-172162-0000 ve 198-209-0000 (arka plan konuşmacıları);
müzik: Kevin MacLeod "Vibe Ace" (CC BY 3.0) — librosa/data deposundan (fetch_data.sh, SHA-256 doğrulamalı).
Gürültüler sentetik + gerçek kayıt karışımıdır; tohum 20261205 ve çağrı sırası değişmemelidir (aynı gürültü örnekleri).
"""
import os, subprocess
import numpy as np
from scipy.signal import butter, sosfilt, correlate

SR = 48000
D = os.environ.get('AGC_DATA', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data'))
rng = np.random.default_rng(20261205)


def load(name, sr=SR):
    p = os.path.join(D, name + '.ogg')
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', p, '-ac', '1', '-ar', str(sr), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def rms(x):
    return float(np.sqrt(np.mean(x ** 2) + 1e-20))


def bp(x, lo, hi, order=4):
    if lo and hi:
        sos = butter(order, [lo, hi], btype='band', fs=SR, output='sos')
    elif lo:
        sos = butter(order, lo, btype='high', fs=SR, output='sos')
    else:
        sos = butter(order, hi, btype='low', fs=SR, output='sos')
    return sosfilt(sos, x)


def pink(n):
    w = rng.standard_normal(n)
    f = np.fft.rfftfreq(n, 1 / SR); f[0] = 1
    return np.fft.irfft(np.fft.rfft(w) / np.sqrt(f), n)


def brown(n):
    x = np.cumsum(rng.standard_normal(n)); x -= np.convolve(x, np.ones(4801) / 4801, 'same')
    return x


def tones(n, f0, k, decay=0.7):
    t = np.arange(n) / SR
    return sum((decay ** i) * np.sin(2 * np.pi * f0 * (i + 1) * t + rng.uniform(0, 6.28)) for i in range(k))


def bursts(n, rate, dur_ms, lo, hi, amp_jitter=0.5):
    x = np.zeros(n); L = int(SR * dur_ms / 1000)
    env = np.exp(-np.arange(L) / (L / 5))
    for s in rng.integers(0, n - L, int(rate * n / SR)):
        x[s:s + L] += env * rng.standard_normal(L) * (1 + amp_jitter * rng.uniform(-1, 1))
    return bp(x, lo, hi)


def noises(n, speech_pool):
    t = np.arange(n) / SR
    music = load('Kevin_MacLeod_-_Vibe_Ace')[:n]
    other = [s for s in speech_pool]
    def spk(i, off):
        s = other[i % len(other)]; s = np.roll(np.tile(s, 3)[:n], -int(off * SR)); return s
    return {
        'fan': bp(pink(n), 60, 4000) + 0.3 * tones(n, 120, 4),
        'klima': bp(brown(n), 30, 1500) + 0.15 * bp(rng.standard_normal(n), 2000, 8000) + 0.2 * tones(n, 50, 6),
        'trafik': bp(brown(n), 20, 2500) * (1 + 0.8 * np.sin(2 * np.pi * 0.12 * t) ** 2),
        'ruzgar': bp(rng.standard_normal(n), None, 300) * np.abs(np.convolve(rng.standard_normal(n), np.ones(SR // 4) / (SR // 4), 'same')) * 30,
        'klavye': bursts(n, 7, 12, 1500, 12000),
        'masa_darbe': bursts(n, 0.8, 60, 40, 600, 0.2),
        'televizyon': bp(music, None, 6000) + 0.6 * bp(spk(1, 2.0), 300, 3400),
        'arka_konusma': spk(1, 0.7),
        'kalabalik': sum(spk(i, 0.37 * i + 0.1) for i in range(1, 7)),
        'ugultu_50hz': tones(n, 50, 12, 0.8),
        'surtunme': bursts(n, 3, 120, 20, 3000, 0.8),
        'genis_bant': rng.standard_normal(n),
        'ani_darbe': bursts(n, 0.4, 25, 20, 16000, 0.1) * 4,
    }


def align(ref, y, max_ms=80):
    k = int(SR * max_ms / 1000)
    a = ref[SR:SR * 6]; b = y[SR:SR * 6 + k]
    c = correlate(b, a, mode='valid', method='fft')
    lag = int(np.argmax(np.abs(c[:k])))
    return lag, np.pad(y[lag:], (0, lag))
