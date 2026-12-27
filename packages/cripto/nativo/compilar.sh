#!/bin/sh
# Compila el verificador. Con la misma versión de Rust (rust-toolchain.toml) da siempre el mismo archivo.
set -e
cd "$(dirname "$0")"
export CARGO_CFG_CURVE25519_DALEK_BITS=32
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-target}"
CASA="${CARGO_HOME:-$HOME/.cargo}"
export RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=$CASA=/cargo --remap-path-prefix=$PWD=/nativo --remap-path-prefix=$(rustc --print sysroot)=/rust"
cargo build --locked --release --target wasm32-unknown-unknown
cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/appvotar_verificador.wasm" verificador.wasm
sha256sum verificador.wasm | tee verificador.sha256
