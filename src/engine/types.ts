export type Mode = 'loopback' | 'tiny' | 'moshi7b';

export interface FrameResult {
  /** 1920 samples of output PCM at 24 kHz. */
  output: Float32Array;
  userTokens: number[]; // 8 Mimi codebooks (stub values until native codec)
  ownTokens: number[];
  textToken: number | null; // inner-monologue token id (tiny/moshi modes)
  encodeMs: number;
  engineMs: number;
  decodeMs: number;
}

export interface SamplingConfig { temperature: number; topK: number }

/**
 * The engine seam. Implementations:
 *  - StubEngine (src/engine/stub.ts): JS delay-line loopback + synthetic
 *    tiny token generator. Runs everywhere, labelled stub/synthetic.
 *  - NativeEngine (modules/moshi-engine): Rust moshi-mimi + moshi-core
 *    via FFI. Scaffolded interface; reports unavailable until the Rust
 *    static libraries are built and linked (see modules/moshi-engine).
 */
export interface DuplexEngine {
  readonly kind: 'stub' | 'native';
  readonly label: string;
  readonly codecReal: boolean;
  setSampling(cfg: SamplingConfig): void;
  loadMimi(checkpointPath: string): Promise<void>;
  pushFrame(mode: Mode, mic: Float32Array): FrameResult;
  reset(): void;
}
