// Pure PCM helpers shared by the app and unit tests. No RN imports.
export const SAMPLE_RATE = 24000;
export const FRAME_SAMPLES = 1920; // 80 ms at 24 kHz (Mimi frame)
export const FRAME_MS = 80;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_REV = new Map([...B64].map((c, i) => [c, i]));

/** Float32 PCM [-1,1] -> base64 of little-endian float32 bytes. */
export function pcmToBase64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1] ?? 0, c = bytes[i + 2] ?? 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? B64[c & 63] : '=';
  }
  return out;
}

/** Inverse of pcmToBase64. Tolerates missing padding. */
export function base64ToPcm(b64: string): Float32Array {
  const clean = b64.replace(/=+$/, '');
  const byteLen = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(byteLen);
  let acc = 0, bits = 0, pos = 0;
  for (const ch of clean) {
    const v = B64_REV.get(ch);
    if (v === undefined) throw new Error(`invalid base64 character: ${ch}`);
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; bytes[pos++] = (acc >> bits) & 0xff; }
  }
  const usable = byteLen - (byteLen % 4);
  return new Float32Array(bytes.buffer, 0, usable / 4);
}

export function rms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let s = 0;
  for (const v of samples) s += v * v;
  return Math.sqrt(s / samples.length);
}

export function peak(samples: Float32Array): number {
  let p = 0;
  for (const v of samples) p = Math.max(p, Math.abs(v));
  return p;
}

/** Deterministic PRNG (mulberry32) for the synthetic tiny engine. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60), s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
