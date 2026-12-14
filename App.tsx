import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { MoshiAudio, audioAvailable, audioUnavailableReason } from './modules/moshi-audio/src';
import { nativeEngineInfo } from './modules/moshi-engine/src';
import { StubEngine } from './src/engine/stub';
import type { Mode } from './src/engine/types';
import { base64ToPcm, formatBytes, formatTimer, pcmToBase64, rms } from './src/lib/pcm';
import { MIMI, MOSHI_7B, clearWeights, downloadMimi, weightsStatus } from './src/weights';

type ConvState = 'idle' | 'listening' | 'speaking' | 'barge-in';
interface FrameStat { enc: number; eng: number; dec: number; total: number }

const engineInfo = nativeEngineInfo();

export default function App() {
  const [mode, setMode] = useState<Mode>('loopback');
  const [running, setRunning] = useState(false);
  const [conv, setConv] = useState<ConvState>('idle');
  const [status, setStatus] = useState(
    audioAvailable ? 'ready — native audio module present' : (audioUnavailableReason ?? 'audio unavailable'),
  );
  const [micLevel, setMicLevel] = useState(0);
  const [outLevel, setOutLevel] = useState(0);
  const [frames, setFrames] = useState(0);
  const [dropped, setDropped] = useState(0);
  const [underruns, setUnderruns] = useState(0);
  const [lastFrame, setLastFrame] = useState<FrameStat | null>(null);
  const [trace, setTrace] = useState<FrameStat[]>([]);
  const [transcript, setTranscript] = useState<number[]>([]);
  const [userTokens, setUserTokens] = useState<number[]>([]);
  const [ownTokens, setOwnTokens] = useState<number[]>([]);
  const [seconds, setSeconds] = useState(0);
  const [temperature, setTemperature] = useState(0.8);
  const [topK, setTopK] = useState(0);
  const [weights, setWeights] = useState(() => safeWeightsStatus());
  const [dlProgress, setDlProgress] = useState<number | null>(null);
  const [dlLabel, setDlLabel] = useState('');
  const [dlError, setDlError] = useState('');

  const engineRef = useRef(new StubEngine());
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const subRef = useRef<{ remove: () => void } | null>(null);
  const outUntilRef = useRef(0);

  useEffect(() => {
    engineRef.current.setSampling({ temperature, topK });
  }, [temperature, topK]);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  const refreshWeights = useCallback(() => setWeights(safeWeightsStatus()), []);

  async function onDownload() {
    setDlError('');
    setDlProgress(0);
    try {
      const path = await downloadMimi((frac, label) => {
        setDlProgress(frac);
        setDlLabel(label);
      });
      await engineRef.current.loadMimi(path);
      setDlLabel(
        engineInfo.available
          ? 'loaded into native engine — real codec active'
          : 'verified on device — native Rust codec not linked yet, stub still active',
      );
      refreshWeights();
    } catch (e) {
      setDlError(`last error [download]: ${e instanceof Error ? `${e.name}: ${e.message}` : e}`);
    } finally {
      setDlProgress(null);
    }
  }

  async function startTalk() {
    try {
      if (Platform.OS === 'android') {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        );
        if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
          setStatus('microphone permission denied');
          return;
        }
      } else {
        const ok = await MoshiAudio.requestMicPermission();
        if (!ok) {
          setStatus('microphone permission denied');
          return;
        }
      }
      engineRef.current.reset();
      setFrames(0); setTrace([]); setTranscript([]); setSeconds(0);
      subRef.current = MoshiAudio.onMicFrame((e) => {
        const mic = base64ToPcm(e.pcm);
        const result = engineRef.current.pushFrame(modeRef.current, mic);
        MoshiAudio.enqueuePlayback(pcmToBase64(result.output));
        const now = Date.now();
        const outR = rms(result.output);
        setMicLevel(Math.min(1, e.rms * 4));
        setOutLevel(Math.min(1, outR * 4));
        if (outR > 0.02) outUntilRef.current = now + 160;
        setConv(e.rms > 0.05 && now < outUntilRef.current ? 'barge-in'
          : outR > 0.02 ? 'speaking' : 'listening');
        const stat = {
          enc: result.encodeMs, eng: result.engineMs, dec: result.decodeMs,
          total: result.encodeMs + result.engineMs + result.decodeMs,
        };
        setLastFrame(stat);
        setTrace((t) => [...t.slice(-59), stat]);
        setFrames((f) => f + 1);
        setUserTokens(result.userTokens);
        setOwnTokens(result.ownTokens);
        if (result.textToken !== null) {
          setTranscript((t) => [...t.slice(-119), result.textToken!]);
        }
        const st = MoshiAudio.getStatus();
        if (st) { setDropped(st.droppedFrames); setUnderruns(st.underruns); }
      });
      const st = await MoshiAudio.start(24000);
      setRunning(true);
      setConv('listening');
      setStatus(
        `live — ${st.sampleRate} Hz, voice processing ${st.voiceProcessing ? 'on (AEC)' : 'off'}, ` +
        `engine: ${engineInfo.available ? 'native Rust' : engineRef.current.label}`,
      );
    } catch (e) {
      setStatus(`failed to start: ${e instanceof Error ? e.message : e}`);
    }
  }

  async function stopTalk() {
    subRef.current?.remove();
    subRef.current = null;
    try { await MoshiAudio.stop(); } catch { /* already stopped */ }
    setRunning(false);
    setConv('idle');
    setMicLevel(0); setOutLevel(0);
    setStatus('stopped');
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <StatusBar style="light" />
      <Text style={styles.title}>moshi</Text>
      <Text style={styles.sub}>
        Full-duplex speech, native. Engine: {engineInfo.available ? 'Rust (real codec)' : 'JS stub — Rust codec not linked yet'}.
        Moshi 7B does not run on-device yet.
      </Text>

      <View style={styles.row}>
        <ModeButton label="Codec loopback" active={mode === 'loopback'} onPress={() => setMode('loopback')} />
        <ModeButton label="Tiny duplex" active={mode === 'tiny'} onPress={() => setMode('tiny')} />
        <ModeButton label="Moshi 7B" active={false} disabled onPress={() => {}} />
      </View>
      <Text style={styles.meta}>
        {mode === 'loopback' && 'Hear yourself through the codec path (stub delay line until Rust Mimi is linked).'}
        {mode === 'tiny' && 'Synthetic brain, stub codec — token stream shaped like the real thing.'}
      </Text>

      <Text style={styles.state}>{conv} · {formatTimer(seconds)}</Text>
      <Pressable
        style={[styles.talk, running && styles.talkStop, !audioAvailable && styles.disabled]}
        disabled={!audioAvailable}
        onPress={running ? stopTalk : startTalk}
      >
        <Text style={styles.talkText}>{running ? 'Stop' : 'Talk'}</Text>
      </Pressable>
      <Text style={styles.meta}>{status}</Text>

      <Meter label="You (mic)" level={micLevel} color="#5eead4" />
      <Meter label="Moshi (output)" level={outLevel} color="#fbbf24" />

      <View style={styles.stats}>
        <Text style={styles.stat}>codec {engineInfo.codecReal ? 'real Mimi' : 'stub'}</Text>
        <Text style={styles.stat}>frames {frames}</Text>
        <Text style={styles.stat}>dropped {dropped}</Text>
        <Text style={styles.stat}>underruns {underruns}</Text>
        <Text style={styles.stat}>
          last frame {lastFrame ? `${lastFrame.total.toFixed(1)} ms / 80 ms` : '—'}
        </Text>
      </View>

      <Text style={styles.h}>Frame trace (80 ms budget)</Text>
      <View style={styles.trace}>
        {trace.map((f, i) => (
          <View key={i} style={styles.traceCol}>
            <View style={[styles.traceBar, { height: Math.min(48, f.dec), backgroundColor: '#fbbf24' }]} />
            <View style={[styles.traceBar, { height: Math.min(48, f.eng), backgroundColor: '#818cf8' }]} />
            <View style={[styles.traceBar, { height: Math.min(48, f.enc), backgroundColor: '#5eead4' }]} />
          </View>
        ))}
        <View style={styles.budgetLine} />
      </View>

      <Text style={styles.h}>Inner monologue (token ids — no detokenizer yet)</Text>
      <Text style={styles.mono}>
        {transcript.length ? transcript.join(' ') : 'Start Tiny duplex and talk — sampled text tokens stream here.'}
      </Text>
      <Text style={styles.mono}>
        user tokens: {userTokens.length ? userTokens.join(' ') : '—'}{'\n'}
        own tokens: {ownTokens.length ? ownTokens.join(' ') : '—'}
      </Text>

      <Text style={styles.h}>Sampling</Text>
      <Stepper label={`Temperature ${temperature.toFixed(2)}`} onMinus={() => setTemperature(clamp(temperature - 0.05, 0, 1.5))} onPlus={() => setTemperature(clamp(temperature + 0.05, 0, 1.5))} />
      <Stepper label={`Top-k ${topK === 0 ? 'off' : topK}`} onMinus={() => setTopK(Math.max(0, topK - 5))} onPlus={() => setTopK(Math.min(100, topK + 5))} />

      <Text style={styles.h}>Weights</Text>
      <Text style={styles.meta}>
        {MIMI.name} — {formatBytes(MIMI.size)}.{' '}
        {weights?.downloaded
          ? 'On device, size verified.'
          : weights && weights.sizeOnDisk > 0
            ? `Partial: ${formatBytes(weights.sizeOnDisk)} on disk.`
            : 'Not downloaded.'}
        {weights ? ` Free disk: ${formatBytes(weights.freeDiskBytes)}.` : ''}
      </Text>
      {dlProgress !== null && (
        <View style={styles.progressOuter}>
          <View style={[styles.progressInner, { width: `${Math.round(dlProgress * 100)}%` }]} />
        </View>
      )}
      {!!dlLabel && <Text style={styles.meta}>{dlLabel}</Text>}
      {!!dlError && <Text style={styles.error}>{dlError}</Text>}
      <View style={styles.row}>
        <Pressable style={styles.btn} disabled={dlProgress !== null} onPress={onDownload}>
          <Text style={styles.btnText}>{weights?.downloaded ? 'Verify & load' : 'Download & load'}</Text>
        </Pressable>
        <Pressable
          style={styles.btn}
          onPress={() => { clearWeights(); refreshWeights(); setDlLabel('weights cleared'); }}
        >
          <Text style={styles.btnText}>Clear weights</Text>
        </Pressable>
      </View>
      <Text style={styles.meta}>
        {MOSHI_7B.name}: Q8 {formatBytes(MOSHI_7B.sizeQ8)} desktop-only; Q4_K ~{formatBytes(MOSHI_7B.sizeQ4)}.
        Blocked on: {MOSHI_7B.blockers.join('; ')}.
      </Text>
      <Text style={styles.meta}>
        Native engine: {engineInfo.reason}. Audio never leaves the device.
      </Text>
    </ScrollView>
  );
}

function safeWeightsStatus() {
  try { return weightsStatus(); } catch { return null; }
}
function clamp(v: number, lo: number, hi: number) {
  return Math.round(Math.min(hi, Math.max(lo, v)) * 100) / 100;
}

function ModeButton(p: { label: string; active: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      disabled={p.disabled}
      onPress={p.onPress}
      style={[styles.mode, p.active && styles.modeActive, p.disabled && styles.disabled]}
    >
      <Text style={[styles.modeText, p.active && styles.modeTextActive]}>{p.label}</Text>
    </Pressable>
  );
}

function Meter(p: { label: string; level: number; color: string }) {
  return (
    <View style={styles.meterRow}>
      <Text style={styles.meterLabel}>{p.label}</Text>
      <View style={styles.meterOuter}>
        <View style={[styles.meterInner, { width: `${Math.round(p.level * 100)}%`, backgroundColor: p.color }]} />
      </View>
    </View>
  );
}

function Stepper(p: { label: string; onMinus: () => void; onPlus: () => void }) {
  return (
    <View style={styles.stepper}>
      <Text style={styles.meta}>{p.label}</Text>
      <Pressable style={styles.stepBtn} onPress={p.onMinus}><Text style={styles.btnText}>−</Text></Pressable>
      <Pressable style={styles.stepBtn} onPress={p.onPlus}><Text style={styles.btnText}>+</Text></Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b0f14' },
  content: { padding: 20, paddingTop: 64, paddingBottom: 48, gap: 10 },
  title: { color: '#e6edf3', fontSize: 34, fontWeight: '700' },
  sub: { color: '#8b98a5', fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  mode: { borderWidth: 1, borderColor: '#2a3644', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  modeActive: { backgroundColor: '#134e4a', borderColor: '#5eead4' },
  modeText: { color: '#c9d4de', fontSize: 14 },
  modeTextActive: { color: '#5eead4' },
  disabled: { opacity: 0.4 },
  state: { color: '#e6edf3', fontSize: 16, textAlign: 'center', marginTop: 8 },
  talk: { backgroundColor: '#0d9488', borderRadius: 999, paddingVertical: 20, alignItems: 'center' },
  talkStop: { backgroundColor: '#b91c1c' },
  talkText: { color: '#fff', fontSize: 20, fontWeight: '700' },
  meta: { color: '#8b98a5', fontSize: 13, lineHeight: 18 },
  error: { color: '#f87171', fontSize: 13 },
  meterRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  meterLabel: { color: '#c9d4de', fontSize: 13, width: 110 },
  meterOuter: { flex: 1, height: 10, backgroundColor: '#1a2430', borderRadius: 5, overflow: 'hidden' },
  meterInner: { height: 10, borderRadius: 5 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  stat: { color: '#c9d4de', fontSize: 13 },
  h: { color: '#e6edf3', fontSize: 16, fontWeight: '600', marginTop: 14 },
  trace: { height: 56, flexDirection: 'row', alignItems: 'flex-end', gap: 1, position: 'relative' },
  traceCol: { flex: 1, justifyContent: 'flex-end' },
  traceBar: { width: '100%', minHeight: 1 },
  budgetLine: { position: 'absolute', left: 0, right: 0, bottom: 48, height: 1, backgroundColor: '#f87171', opacity: 0.7 },
  mono: { color: '#a5b4c4', fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 12, lineHeight: 17 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: { borderWidth: 1, borderColor: '#2a3644', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 6 },
  btn: { borderWidth: 1, borderColor: '#2a3644', borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  btnText: { color: '#e6edf3', fontSize: 15 },
  progressOuter: { height: 10, backgroundColor: '#1a2430', borderRadius: 5, overflow: 'hidden' },
  progressInner: { height: 10, backgroundColor: '#5eead4' },
});
