#!/bin/sh
# Rebuild the committed Linux x86-64 Node-API addon. GCC and Node headers are
# development dependencies only; the sandbox loads the committed addon.
set -eu
cd "$(dirname "$0")"
png_build_dir=$(mktemp -d)
trap 'rm -rf "$png_build_dir"' EXIT HUP INT TERM
tar -xzf libdeflate-v1.25.tar.gz -C "$png_build_dir"
png_src_dir="$png_build_dir/libdeflate-1.25"
cc -std=c99 -O3 -DNDEBUG -fPIC -fvisibility=hidden -shared -s \
  -I"${NODE_INCLUDE_DIR:-/usr/local/include/node}" -I"$png_src_dir" \
  deflate-addon.c \
  "$png_src_dir/lib/deflate_compress.c" \
  "$png_src_dir/lib/zlib_compress.c" \
  "$png_src_dir/lib/adler32.c" \
  "$png_src_dir/lib/utils.c" \
  "$png_src_dir/lib/x86/cpu_features.c" \
  -o deflate.node
