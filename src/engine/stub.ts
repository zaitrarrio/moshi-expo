import { FRAME_SAMPLES, mulberry32, rms } from '../lib/pcm.ts';
import type { DuplexEngine, FrameResult, Mode, SamplingConfig } from './types.ts';

/**
 * JS fallback engine — NOT the real codec and NOT Moshi.
 * Loopback: mic frame delayed by 2 frames (160 ms, mimicking codec +
 * acoustic_delay) and attenuated, so the full native audio path can be
 * verified end-to-end before the Rust module is linked.
 * Tiny: same loopback audio, plus a deterministic synthetic token stream
 * shaped like Mimi's 8 codebooks + inner-monologue text tokens, driven
 * by mic energy and the sampling sliders.
 */
export class StubEngine implements DuplexEngine {
  readonly kind = 'stub' as const;
  readonly label = 'stub codec (JS delay line) + synthetic tiny brain';
  readonly codecReal = false;
  private delay: Float32Array[] = [];
  private rand = mulberry32(0x6d6f7368); // "mosh"
  private cfg: SamplingConfig = { temperature: 0.8, topK: 0 };
  private frame = 0;
  mimiPath: string | null = null;

  setSampling(cfg: SamplingConfig) { this.cfg = cfg; }

  async loadMimi(checkpointPath: string): Promise<void> {
    // Recorded for status display only; the stub cannot decode with it.
    this.mimiPath = checkpointPath;
  }

  reset() {
    this.delay = [];
    this.rand = mulberry32(0x6d6f7368);
    this.frame = 0;
  }

  pushFrame(mode: Mode, mic: Float32Array): FrameResult {
    const t0 = Date.now();
    this.frame++;
    const input = mic.length === FRAME_SAMPLES ? mic : resize(mic);
    this.delay.push(Float32Array.from(input));
    const delayed = this.delay.length > 2 ? this.delay.shift()! : new Float32Array(FRAME_SAMPLES);
    const output = new Float32Array(FRAME_SAMPLES);
    for (let i = 0; i < FRAME_SAMPLES; i++) output[i] = delayed[i] * 0.9;

    const energy = Math.min(1, rms(input) * 4);
    const spread = 1 + this.cfg.temperature * 2;
    const token = (salt: number) => {
      const base = Math.floor(this.rand() * 2048 * spread + energy * 512 + salt) % 2048;
      return this.cfg.topK > 0 ? base % Math.max(1, this.cfg.topK) : base;
    };
    const userTokens = Array.from({ length: 8 }, (_, i) => token(i * 131));
    const ownTokens = mode === 'loopback' ? userTokens : Array.from({ length: 8 }, (_, i) => token(997 + i * 57));
    const textToken = mode === 'tiny' ? Math.floor(this.rand() * 32000) : null;
    const ms = Math.max(0, Date.now() - t0);
    return { output, userTokens, ownTokens, textToken, encodeMs: ms / 3, engineMs: ms / 3, decodeMs: ms / 3 };
  }
}

function resize(mic: Float32Array): Float32Array {
  const out = new Float32Array(FRAME_SAMPLES);
  out.set(mic.subarray(0, FRAME_SAMPLES));
  return out;
}
