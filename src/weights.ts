import { Directory, File, Paths } from 'expo-file-system';

/**
 * Weights manager — native edition. No CORS, no browser quota, no
 * same-origin proxy needed: the checkpoint downloads straight into the
 * app documents directory with a resumable native download task and is
 * verified by size + SHA-256 before use. Nothing downloads automatically.
 */
export const MIMI = {
  name: 'Mimi codec checkpoint',
  file: 'tokenizer-e351c8d8-checkpoint125.safetensors',
  // Same-origin proxy on the web app Worker (proven from iPhone); native
  // fetch could use HF directly, but the proxy is edge-cached and known-good.
  url: 'https://moshi-rs-app.maximalize.workers.dev/weights/mimi.safetensors',
  hfUrl:
    'https://huggingface.co/kyutai/moshika-candle-q8/resolve/main/tokenizer-e351c8d8-checkpoint125.safetensors',
  size: 384644900,
  sha256: '09b782f0629851a271227fb9d36db65c041790365f11bbe5d3d59369cf863f50',
} as const;

export const MOSHI_7B = {
  name: 'Moshi 7B (Moshika Q8 / Q4_K shards)',
  sizeQ8: 8.17e9,
  sizeQ4: 4.4e9,
  blockers: [
    'embedding sharding (~1.06 GB f32 single buffer)',
    'GPU forward hardware verification (bench-gpu on Mac)',
    'GPU-side sampling beyond greedy',
  ],
} as const;

function weightsDir(): Directory {
  return new Directory(Paths.document, 'weights');
}
export function mimiFile(): File {
  return new File(weightsDir(), MIMI.file);
}

export interface WeightsStatus {
  downloaded: boolean;
  sizeOnDisk: number;
  path: string;
  freeDiskBytes: number;
}

export function weightsStatus(): WeightsStatus {
  const f = mimiFile();
  return {
    downloaded: f.exists && (f.size ?? 0) === MIMI.size,
    sizeOnDisk: f.exists ? f.size ?? 0 : 0,
    path: f.uri,
    freeDiskBytes: Paths.availableDiskSpace ?? 0,
  };
}

export type ProgressFn = (frac: number, label: string) => void;

/** Download (resumable task) + size/SHA-256 verify. Returns local path. */
export async function downloadMimi(onProgress: ProgressFn): Promise<string> {
  const dir = weightsDir();
  if (!dir.exists) dir.create({ intermediates: true });
  const dest = mimiFile();
  if (dest.exists && (dest.size ?? 0) === MIMI.size) {
    onProgress(0.95, 'already on device — verifying SHA-256…');
    await verify(dest);
    onProgress(1, 'verified');
    return dest.uri;
  }
  if (dest.exists) dest.delete(); // partial/corrupt: start clean

  let lastError: unknown = null;
  for (const [label, url] of [['proxy', MIMI.url], ['Hugging Face', MIMI.hfUrl]] as const) {
    try {
      const task = File.createDownloadTask(url, dest, {
        onProgress: ({ bytesWritten, totalBytes }) => {
          const total = totalBytes > 0 ? totalBytes : MIMI.size;
          onProgress(
            (bytesWritten / total) * 0.9,
            `downloading ${(bytesWritten / 1048576).toFixed(0)} / ${(MIMI.size / 1048576).toFixed(0)} MB (${label})`,
          );
        },
      });
      await task.downloadAsync();
      if ((dest.size ?? 0) !== MIMI.size) {
        throw new Error(`size mismatch: got ${dest.size}, expected ${MIMI.size}`);
      }
      onProgress(0.95, 'verifying SHA-256…');
      await verify(dest);
      onProgress(1, 'verified');
      return dest.uri;
    } catch (err) {
      lastError = err;
      if (dest.exists) dest.delete();
      onProgress(0, `${label} failed (${err instanceof Error ? err.message : err}) — trying next source…`);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function verify(file: File): Promise<void> {
  const hex = await file.digest('SHA-256');
  if (hex.toLowerCase() !== MIMI.sha256) {
    file.delete();
    throw new Error(`SHA-256 mismatch: ${hex}`);
  }
}

export function clearWeights(): void {
  const dir = weightsDir();
  if (dir.exists) dir.delete();
}
