import { requireNativeModule } from 'expo-modules-core';

/**
 * Rust engine seam: moshi-mimi (real codec) + moshi-core (tiny now,
 * Moshi 7B when GPU forward is hardware-verified) compiled from
 * https://github.com/zaitrarrio/moshi-rs and linked via a C ABI
 * (see scripts/build-rust.sh and README in this module).
 *
 * Until the Rust static libraries are built and linked, the native
 * module reports available=false and the app uses the labelled JS stub.
 * It never pretends the codec is real.
 */
export interface NativeEngineInfo {
  available: boolean;
  reason: string;
  codecReal: boolean;
  version: string;
}

interface MoshiEngineNative {
  getInfo(): NativeEngineInfo;
  loadMimi(path: string): Promise<void>;
  /** base64 f32 mic frame -> JSON FrameResult with base64 output */
  pushFrame(mode: string, pcmBase64: string, temperature: number, topK: number): string;
  reset(): void;
}

let native: MoshiEngineNative | null = null;
try {
  native = requireNativeModule<MoshiEngineNative>('MoshiEngine');
} catch {
  native = null;
}

export function nativeEngineInfo(): NativeEngineInfo {
  if (!native) {
    return {
      available: false,
      reason: 'native engine module not in this binary (Expo Go or pre-Rust build)',
      codecReal: false,
      version: 'none',
    };
  }
  return native.getInfo();
}

export const NativeEngine = native;
