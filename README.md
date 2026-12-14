# moshi-expo

Expo / React Native client for [moshi-rs](https://github.com/zaitrarrio/moshi-rs)
full-duplex speech — the native counterpart of the browser app at
https://moshi-rs-app.maximalize.workers.dev, without browser limits
(no CORS, no Cache-API quota, no iOS Safari tab memory ceiling, real
system echo cancellation).

Bundle id / package: `ai.advancedai.moshi`. Expo SDK 58, TypeScript.

## Honest status

| Piece | State |
|---|---|
| Conversation UI (modes, talk, meters, trace, tokens, sampling, weights) | **Real**, mirrors the web app |
| Native duplex audio (`modules/moshi-audio`) | **Real code**: iOS AVAudioEngine + voice processing (AEC), Android AudioRecord `VOICE_COMMUNICATION` + AudioTrack, 24 kHz mono, 80 ms frames. Compiles via EAS; **not yet verified on a device** |
| Weights manager | **Real**: resumable native download of the 384.6 MB Mimi checkpoint into app documents, size + SHA-256 verified, clear/storage info |
| Codec / brain | **Stub**: JS delay-line loopback + synthetic tiny token generator, labelled in-app. The Rust `moshi-mimi` + `moshi-core` engine plugs in via `modules/moshi-engine` (interface + C ABI + build script scaffolded, **not linked yet**) |
| Moshi 7B | **Disabled with blockers** (embedding sharding, GPU forward hardware verification, GPU sampling). Q8 is desktop-only; Q4_K ~4.4 GB will not fit a phone app sandbox comfortably either — desktop/Tauri is the 7B target |

Audio never leaves the device. Nothing downloads automatically.

## Run

Native modules mean **Expo Go will not work** — you need a development build:

```bash
npm install
npx eas build --profile development --platform ios     # or android
npx expo start --dev-client
```

EAS profiles in `eas.json`: `development` (dev client, internal),
`preview` (internal, installable), `production` (store). TestFlight:
`npx eas build --profile production --platform ios` then
`npx eas submit --platform ios` (needs App Store Connect app record for
`ai.advancedai.moshi`).

## Verify

```bash
npm test            # node:test unit tests (PCM/base64, stub engine)
npx tsc --noEmit    # typecheck
npx expo-doctor     # config/dependency check
```

## Layout

- `App.tsx` — single-screen conversation UI
- `src/engine/` — `DuplexEngine` seam + JS stub implementation
- `src/weights.ts` — checkpoint download/verify/clear (expo-file-system)
- `src/lib/pcm.ts` — pure PCM/base64 helpers (unit-tested)
- `modules/moshi-audio/` — local Expo native module (Swift + Kotlin)
- `modules/moshi-engine/` — Rust bridge scaffold (see its README)
