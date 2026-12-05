#!/usr/bin/env bash
# AGC çalışması veri seti: librosa/data deposundaki LibriSpeech (CC BY 4.0) örnekleri ve Kevin MacLeod "Vibe Ace"
# (CC BY 3.0). SHA-256 doğrulanır; farklıysa çıkış kodu 1. Kullanım: fetch_data.sh [klasör=./data]
set -euo pipefail
D="${1:-$(cd "$(dirname "$0")" && pwd)/data}"; mkdir -p "$D"; cd "$D"
B=https://raw.githubusercontent.com/librosa/data/main/audio
while read -r sha name; do
  [ -f "$name" ] || curl -fsSL -o "$name" "$B/$name"
  echo "$sha  $name" | sha256sum -c - >/dev/null || { echo "SHA-256 FARKLI: $name"; exit 1; }
done <<'LIST'
a284612b46af0535f7e1873758c4387bb8369f6dbbe192ffdec1f171108f98dd 5703-47212-0000.ogg
780e482b52f2c8a500356babf60178ce005449cc171a8537eb3ef2961eb3e855 3436-172162-0000.ogg
0473ba9613befa1026db5e254546f105aeffba8366b5468fc5e8d474d844ca1d 198-209-0000.ogg
6c23aed3dd5aa57f2b1652ecab68d15d9b82ad257f54e639eb2880ca09bc118a Kevin_MacLeod_-_Vibe_Ace.ogg
LIST
echo "veri seti hazır: $D (4 dosya, SHA-256 doğrulandı)"
