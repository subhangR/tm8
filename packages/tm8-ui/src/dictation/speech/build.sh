#!/bin/bash
# Builds tinyasr.wasm from its pinned source. Needs: rustup target add wasm32-unknown-unknown
set -euo pipefail
COMMIT=82df8aaa266baacd80f54f80459028dd24e55b31
SHA=7236f83f9f7e26aee1b30c1bd27b59634b1f5ed9845604473eb9426127441a96
here="$(cd "$(dirname "$0")" && pwd)"
# Always the same folder: its name goes into the order of the code, and so into the checksum.
work=/tmp/tinyasr-build
rm -rf "$work"
mkdir "$work"
trap 'rm -rf "$work"' EXIT
cd "$work"
# The repository carries all its models, more than a gigabyte: only the source is fetched.
git init -q
git remote add origin https://github.com/dkaraush/tinyasr.git
git sparse-checkout set --no-cone /Cargo.toml /src/ /web/wasm/
git fetch -q --depth 1 --filter=blob:none origin "$COMMIT"
git checkout -q FETCH_HEAD
cd web/wasm
RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=$HOME=/h --remap-path-prefix=/private$work=/tinyasr --remap-path-prefix=$work=/tinyasr" \
  CARGO_TARGET_DIR="$work/target" cargo build --release --target wasm32-unknown-unknown
out="$work/target/wasm32-unknown-unknown/release/tinyasr_web.wasm"
echo "$SHA  $out" | shasum -a 256 -c - || echo "Not the same bytes as the file in the repository: another rustc gives another file."
install -m 644 "$out" "$here/tinyasr.wasm"
