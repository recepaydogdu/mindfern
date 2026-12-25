#!/bin/sh
# Yerel modelin çalıştırıcısını (llama.cpp) sabit bir sürümden derler. git, cmake ve Xcode araçları gerekir.
set -eu
tag=v1.2.0
commit=7b923e60af99239b876f33c192b736623ab573cf
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git -c advice.detachedHead=false clone -q --depth 1 --branch "$tag" https://github.com/ggml-org/llama.cpp "$work/src"
[ "$(git -C "$work/src" rev-parse HEAD)" = "$commit" ] || { echo "Kaynak beklenen sürüm değil" >&2; exit 1; }
cmake -S "$work/src" -B "$work/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
  -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 -DGGML_NATIVE=OFF -DGGML_METAL_EMBED_LIBRARY=ON \
  -DLLAMA_OPENSSL=OFF -DLLAMA_USE_PREBUILT_UI=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF
cmake --build "$work/build" --target llama-server -j
mkdir -p "$root/src-tauri/binaries"
cp "$work/build/bin/llama-server" "$root/src-tauri/binaries/mindfern-llama-aarch64-apple-darwin"
strip "$root/src-tauri/binaries/mindfern-llama-aarch64-apple-darwin"
codesign -f -s - "$root/src-tauri/binaries/mindfern-llama-aarch64-apple-darwin"
