# LiveKit oda kapasitesi yük testi

Gerçek WebRTC ses trafiğiyle "N mikrofon + M dinleyici" odasını yerel bir LiveKit sunucusunda ölçer.
**Yalnızca yerel/test sunucusunda çalıştırın; canlı sunucuya karşı çalıştırmayın.** Ölçümler: `sonuclar.json`.

## Kurulum (bir kez)

1. Sunucu (canlıyla aynı sürüm): `livekit_1.13.11_linux_amd64.tar.gz` (github.com/livekit/livekit/releases) → `livekit-server`.
2. Yük üreticisi: `git clone https://github.com/livekit/livekit-cli && git -C livekit-cli checkout v2.20.2`
   - `pkg/provider/resources/*.ogg` dosyaları Git LFS'tedir. LFS yoksa kendi konuşma kaydınızdan üretin (her Ogg sayfasına
     tek Opus paketi düşmeli):
     `ffmpeg -i konusma.wav -ac 1 -ar 48000 -c:a libopus -b:a 64k -application voip -frame_duration 20 -page_duration 20000 <ad>.ogg`
   - `mkdir livekit-cli/cmd/trload && cp main.go livekit-cli/cmd/trload/ && sed -i '1,2d' livekit-cli/cmd/trload/main.go`
   - `cd livekit-cli && GOTOOLCHAIN=auto go build -o ../trload ./cmd/trload`

## Çalıştırma

```
export LK_API_SECRET=<en az 32 karakterlik yerel test sırrı>
envsubst < test.yaml > /tmp/lk.yaml && ./livekit-server --config /tmp/lk.yaml &
AUD=10 ./calistir.sh 300 60s     # 10 sürekli konuşan mikrofon + 300 dinleyici, 60 sn
```

Çıktı: alınan iz sayısı (beklenen = mikrofon × dinleyici), paket kaybı, sunucu CPU (% = bir çekirdeğin yüzdesi) ve RAM.

## Sınırlar

- Yük üreticisi ile sunucu aynı makinedeyse büyük sayılarda makine doyar; sonuç sunucunun değil makinenin sınırını gösterir.
- Yerel ağda kayıp/jitter yoktur: bu test **ağ kalitesini değil sunucu kapasitesini** ölçer.
- Telefon tarafındaki ses kalitesi, pil ve ısı bu testle ölçülemez.
