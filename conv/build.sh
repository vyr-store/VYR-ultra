#!/bin/sh
# Rebuilds conv/remux.js and conv/remux.wasm from conv/remux.c and FFmpeg 7.1.6.
# Needs the Emscripten SDK (emcc) on PATH. Usage: sh conv/build.sh [work-dir]
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${1:-"$HERE/../.build"}
mkdir -p "$WORK"
cd "$WORK"
[ -d ffmpeg ] || git clone --depth 1 -b n7.1.6 https://github.com/FFmpeg/FFmpeg.git ffmpeg
# 7.1.6 has the security fixes of the 7.1 branch. Its files carry the same
# "Lavf61.7.100" tag as FFmpeg 7.1.0 (what SR3H writes), so output is identical.
sed -i.bak 's/#define LIBAVFORMAT_VERSION_MICRO 103/#define LIBAVFORMAT_VERSION_MICRO 100/' ffmpeg/libavformat/version.h
grep -q 'LIBAVFORMAT_VERSION_MICRO 100' ffmpeg/libavformat/version.h
mkdir -p lib
cd lib
emconfigure ../ffmpeg/configure --target-os=none --arch=x86_32 --enable-cross-compile \
  --disable-asm --disable-x86asm --disable-inline-asm --disable-stripping --disable-programs \
  --disable-doc --disable-debug --disable-runtime-cpudetect --disable-autodetect \
  --disable-pthreads --disable-w32threads --disable-os2threads --disable-network \
  --disable-everything --enable-protocol=file --enable-demuxer=mov --enable-muxer=mov,mp4 \
  --enable-parser=h264,hevc,aac --enable-decoder=h264,hevc,aac --enable-bsf=aac_adtstoasc \
  --nm=emnm --ar=emar --ranlib=emranlib --cc=emcc --cxx=em++ --objcc=emcc --dep-cc=emcc \
  --extra-cflags="-O3 -ffile-prefix-map=$WORK=."
emmake make -j"$(nproc 2>/dev/null || echo 4)"
cd "$WORK"
emcc -O3 -ffile-prefix-map="$HERE"=. -ffile-prefix-map="$WORK"=. "$HERE/remux.c" -I ffmpeg -I lib \
  lib/libavformat/libavformat.a lib/libavcodec/libavcodec.a \
  lib/libswresample/libswresample.a lib/libavutil/libavutil.a \
  -o "$HERE/remux.js" -lworkerfs.js -sENVIRONMENT=worker -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=33554432 -sFORCE_FILESYSTEM=1 -sEXPORTED_FUNCTIONS=_run \
  -sEXPORTED_RUNTIME_METHODS=FS,ccall,HEAPU8,WORKERFS -sINVOKE_RUN=0 -sEXIT_RUNTIME=0
