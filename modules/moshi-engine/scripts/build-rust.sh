#!/usr/bin/env bash
# Cross-compile moshi-ffi (in zaitrarrio/moshi-rs) for iOS + Android.
# Requires: rustup targets below, Xcode (iOS, macOS only), Android NDK.
set -euo pipefail
MOSHI_RS="${MOSHI_RS:-$HOME/workspace/moshi-rs}"
cd "$MOSHI_RS"
for t in aarch64-apple-ios aarch64-apple-ios-sim aarch64-linux-android x86_64-linux-android; do
  rustup target add "$t" || true
  cargo build --release -p moshi-ffi --target "$t"
done
echo "Artifacts under $MOSHI_RS/target/<triple>/release/"
echo "Vendor libmoshi_ffi.a into modules/moshi-engine/ios/ and"
echo "libmoshi_ffi.so into modules/moshi-engine/android/src/main/jniLibs/<abi>/"
