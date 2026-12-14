# moshi-engine (Rust bridge scaffold)

Interface between the Expo app and the Rust engine in
[zaitrarrio/moshi-rs](https://github.com/zaitrarrio/moshi-rs)
(`moshi-mimi` real codec + `moshi-core` duplex engine). **Not linked yet** —
`getInfo()` returns `available: false` and the app runs the labelled JS stub.
Nothing here fakes a real codec.

## C ABI to implement in moshi-rs (crate `moshi-ffi`)

```c
// Opaque handle; mode: 0=loopback 1=tiny 2=moshi7b
MoshiEngine* moshi_engine_new(void);
int  moshi_engine_load_mimi(MoshiEngine*, const char* safetensors_path);
int  moshi_engine_push_frame(MoshiEngine*, int mode,
                             const float* mic_1920, float* out_1920,
                             int32_t* user_tokens_8, int32_t* own_tokens_8,
                             int32_t* text_token, double* enc_eng_dec_ms_3,
                             double temperature, int32_t top_k);
void moshi_engine_reset(MoshiEngine*);
void moshi_engine_free(MoshiEngine*);
```

## Build + link

`scripts/build-rust.sh` cross-compiles `moshi-ffi` for
`aarch64-apple-ios`, `aarch64-apple-ios-sim`, `aarch64-linux-android`,
`x86_64-linux-android` (needs Xcode on macOS for iOS targets, Android NDK
for Android; EAS builders have both — wire as an EAS prebuild step or vendor
the artifacts). Then:

- iOS: vendor `libmoshi_ffi.a` (+ header) via a podspec in `ios/`, call the
  C ABI from `MoshiEngineModule.swift`, set `rustLinked = true`.
- Android: place `.so` under `android/src/main/jniLibs/<abi>/`, JNI shim in
  Kotlin, set `rustLinked = true`.

UniFFI is an alternative to the hand-written C ABI if the surface grows.
