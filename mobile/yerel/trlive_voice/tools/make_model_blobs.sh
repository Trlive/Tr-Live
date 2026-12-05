#!/usr/bin/env bash
# RNNoise 0.2 model dosyalarını (rnnoise02_default.bin / rnnoise02_little.bin) Debian/Ubuntu kaynak paketinden
# YENİDEN ÜRETİR ve paketlenen dosyalarla SHA-256 karşılaştırması yapar. Ağ: archive.ubuntu.com.
# Kullanım: tools/make_model_blobs.sh [çalışma_klasörü]
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${1:-$(mktemp -d)}"
mkdir -p "$WORK"; cd "$WORK"
BASE=https://archive.ubuntu.com/ubuntu/pool/universe/r/rnnoise
ORIG=rnnoise_0.2+ds.orig.tar.xz
ORIG_SHA=db2718ee4a0b294bfbbe198fe94aabfdc8cd0d77cb9cd95d76c7a818ad805f0b   # rnnoise_0.2+ds-1.dsc ile aynı
[ -f "$ORIG" ] || curl -fsSLO "$BASE/$ORIG"
echo "$ORIG_SHA  $ORIG" | sha256sum -c -
rm -rf src && mkdir src && tar -xJf "$ORIG" -C src
R="$(ls -d src/rnnoise-*)/src"
build() { # $1=ad  $2=veri .c  $3=veri .h
  local d="gen_$1"; rm -rf "$d"; mkdir "$d"
  cp "$R"/*.h "$d"/; cp "$R/write_weights.c" "$d"/
  cp "$R/$2" "$d/rnnoise_data.c"; cp "$R/$3" "$d/rnnoise_data.h"
  sed -i "s/#include \"$3\"/#include \"rnnoise_data.h\"/" "$d/rnnoise_data.c"
  cc -O1 -DDUMP_BINARY_WEIGHTS -I"$d" "$d/write_weights.c" -o "$d/dump" -lm
  (cd "$d" && ./dump)
  cp "$d/weights_blob.bin" "rnnoise02_$1.bin"
}
build default rnnoise_data.c rnnoise_data.h
build little rnnoise_data_little.c rnnoise_data_little.h
sha256sum rnnoise02_default.bin rnnoise02_little.bin
(cd "$WORK" && sha256sum -c "$HERE/MODEL_SHA256SUMS") && echo "YENİDEN ÜRETİM: paketlenen model dosyalarıyla BİREBİR AYNI"
