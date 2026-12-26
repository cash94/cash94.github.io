#!/bin/bash
# Совместимая сборка libav.js для старых ТВ (Chrome 57–74, VIDAA ниже 9.5):
# всё с -Oz (быстрее компилируется на ТВ), а горячие файлы звука — с -O3.
# Целиком -Oz кодировала AAC на ~25 % медленнее (замер 2026-12-21), целиком
# -O3 весит 5,3 МБ против ~3,9 и компилируется на ТВ дольше.
#
#   build-mvp.sh <emsdk> <копия папки libav.js> <куда положить результат>
#
# Папку libav.js давать КОПИЕЙ: её сборка ffmpeg удаляется и делается заново.
# Результат: libav-<ver>-torrstream.mvp.wasm → msx/js/wasm-audio/,
#            libav-<ver>-torrstream.mvp.src.js → tools/wasm-audio/, дальше build.js.
set -e
[ $# = 3 ] || { sed -n '2,12p' "$0"; exit 1; }
EMSDK=$(realpath "$1"); LIBAV=$(realpath "$2"); mkdir -p "$3"; OUT=$(realpath "$3")
VER=6.11.9.0.2; FF=9.0.2; NAME=libav-$VER-torrstream; JOBS=${JOBS:-4}
source "$EMSDK/emsdk_env.sh" >/dev/null 2>&1
BUILD=$LIBAV/build/ffmpeg-$FF/build-base-torrstream
CONF=$LIBAV/configs/configs/torrstream/ffmpeg-config.txt
HOT="libavcodec/aaccoder libavcodec/aacenc libavcodec/aacpsy libavcodec/aacencdsp libavcodec/aacenc_tns
  libavcodec/aacenc_is libavcodec/psymodel libavcodec/ac3dec_float libavcodec/ac3dsp libavcodec/ac3enc
  libavcodec/ac3enc_float libavcodec/dca_core libavcodec/dcadsp libavcodec/dcadct libavcodec/synth_filter
  libavutil/tx_float libavutil/float_dsp"

cd "$LIBAV"
# задел под AVI/VC-1 — только в этой сборке (см. build.js)
grep -q 'parser=vc1' "$CONF" || printf ' --enable-parser=vc1 --enable-bsf=mpeg4_unpack_bframes ' >> "$CONF"
rm -rf "$BUILD"; rm -f dist/$NAME.wasm.*
make OPTFLAGS=-Oz build/ffmpeg-$FF/build-base-torrstream/ffbuild/config.mak
cd "$BUILD"
cp -p ffbuild/config.mak config.mak.oz
sed -i 's/-Oz/-O3/g' ffbuild/config.mak; touch -r config.mak.oz ffbuild/config.mak
make -j"$JOBS" $(for f in $HOT; do echo $f.o; done)
mv config.mak.oz ffbuild/config.mak
make -j"$JOBS"
cd "$LIBAV"
make OPTFLAGS=-Oz dist/$NAME.wasm.js

# только базовый WebAssembly: без bulk memory, sign-ext и trunc_sat
OPT=$EMSDK/upstream/bin/wasm-opt
"$OPT" dist/$NAME.wasm.wasm --enable-bulk-memory --enable-sign-ext --enable-nontrapping-float-to-int \
  --enable-mutable-globals --llvm-memory-copy-fill-lowering --signext-lowering \
  --llvm-nontrapping-fptoint-lowering -o "$OUT/step1.wasm"
"$OPT" "$OUT/step1.wasm" --mvp-features -o "$OUT/$NAME.mvp.wasm"
rm "$OUT/step1.wasm"
cp dist/$NAME.wasm.js "$OUT/$NAME.mvp.src.js"
ls -la "$OUT"
