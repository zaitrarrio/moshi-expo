import { requireNativeModule, type EventSubscription } from 'expo-modules-core';

/**
 * Native duplex audio: mic capture + playback ring buffer at 24 kHz mono,
 * 80 ms frames (1920 float32 samples, base64 across the bridge).
 * iOS: AVAudioEngine with voice processing (echo cancellation).
 * Android: AudioRecord VOICE_COMMUNICATION + AudioTrack.
 * Requires a development build — unavailable in Expo Go.
 */
export interface MicFrameEvent {
  /** base64 little-endian float32 PCM, 1920 samples */
  pcm: string;
  rms: number;
  /** native capture timestamp, ms */
  t: number;
}
export interface AudioStatus {
  running: boolean;
  sampleRate: number;
  voiceProcessing: boolean;
  underruns: number;
  droppedFrames: number;
}

interface MoshiAudioNative {
  requestMicPermission(): Promise<boolean>;
  start(sampleRate: number): Promise<AudioStatus>;
  stop(): Promise<void>;
  enqueuePlayback(pcmBase64: string): void;
  clearPlayback(): void;
  getStatus(): AudioStatus;
  addListener(event: 'onMicFrame', cb: (e: MicFrameEvent) => void): EventSubscription;
}

let native: MoshiAudioNative | null = null;
let loadError: string | null = null;
try {
  native = requireNativeModule<MoshiAudioNative>('MoshiAudio');
} catch (e) {
  loadError = e instanceof Error ? e.message : String(e);
}

export const audioAvailable = native !== null;
export const audioUnavailableReason = loadError
  ? `native audio module not in this binary (${loadError}) — use a development build, not Expo Go`
  : null;

function must(): MoshiAudioNative {
  if (!native) throw new Error(audioUnavailableReason ?? 'native audio unavailable');
  return native;
}

export const MoshiAudio = {
  requestMicPermission: () => must().requestMicPermission(),
  start: (sampleRate = 24000) => must().start(sampleRate),
  stop: () => must().stop(),
  enqueuePlayback: (pcmBase64: string) => must().enqueuePlayback(pcmBase64),
  clearPlayback: () => must().clearPlayback(),
  getStatus: (): AudioStatus | null => (native ? native.getStatus() : null),
  onMicFrame: (cb: (e: MicFrameEvent) => void): EventSubscription =>
    must().addListener('onMicFrame', cb),
};
