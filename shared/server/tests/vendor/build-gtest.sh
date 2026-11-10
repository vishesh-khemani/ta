#!/bin/sh
# One-time (manual) build of vendored GoogleTest static libs, run offline —
# NOT part of the grading pipeline itself, which never touches the network.
#
# Rebuild whenever the `gcc:13` image used by cppTestRunner.mjs changes major
# version, since these are static libs and need ABI compatibility with the
# g++ that links against them at grading time.
#
# Usage: sh build-gtest.sh   (run from this directory; requires Docker)

set -eu

GTEST_TAG=v1.17.0
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
OUT_DIR="$SCRIPT_DIR/gtest"

rm -rf "$OUT_DIR/lib" "$OUT_DIR/include"
mkdir -p "$OUT_DIR/lib" "$OUT_DIR/include"

docker run --rm -v "$OUT_DIR:/out" gcc:13 sh -c "
  set -eu
  apt-get update -qq && apt-get install -y -qq cmake >/dev/null
  git clone --branch $GTEST_TAG --depth 1 https://github.com/google/googletest.git /src
  cmake -S /src -B /build -DBUILD_GMOCK=OFF -DCMAKE_CXX_STANDARD=17 -DCMAKE_BUILD_TYPE=Release
  cmake --build /build -j\$(nproc)
  cp /build/lib/libgtest.a /build/lib/libgtest_main.a /out/lib/
  cp -r /src/googletest/include/gtest /out/include/
"

echo "Vendored GoogleTest $GTEST_TAG into $OUT_DIR"
