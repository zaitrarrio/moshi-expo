import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base64ToPcm, formatBytes, formatTimer, mulberry32, pcmToBase64, rms } from '../src/lib/pcm.ts';
import { StubEngine } from '../src/engine/stub.ts';

test('pcm base64 roundtrip', () => {
  const src = new Float32Array(1920);
  const rand = mulberry32(42);
  for (let i = 0; i < src.length; i++) src[i] = rand() * 2 - 1;
  const back = base64ToPcm(pcmToBase64(src));
  assert.equal(back.length, src.length);
  for (let i = 0; i < src.length; i++) assert.equal(back[i], src[i]);
});

test('rms + formatting', () => {
  assert.equal(rms(new Float32Array(0)), 0);
  assert.ok(Math.abs(rms(new Float32Array([1, -1, 1, -1])) - 1) < 1e-9);
  assert.equal(formatBytes(384644900), '366.8 MB');
  assert.equal(formatTimer(125), '02:05');
});

test('stub engine loopback delays by 2 frames and is deterministic', () => {
  const a = new StubEngine();
  const loud = new Float32Array(1920).fill(0.5);
  const silent = new Float32Array(1920);
  assert.equal(rms(a.pushFrame('loopback', loud).output), 0);
  assert.equal(rms(a.pushFrame('loopback', silent).output), 0);
  const third = a.pushFrame('loopback', silent);
  assert.ok(Math.abs(rms(third.output) - 0.45) < 1e-6);
  assert.equal(third.userTokens.length, 8);
  assert.equal(third.textToken, null);

  const b1 = new StubEngine(); const b2 = new StubEngine();
  assert.deepEqual(
    b1.pushFrame('tiny', loud).ownTokens,
    b2.pushFrame('tiny', loud).ownTokens,
  );
  assert.notEqual(b1.pushFrame('tiny', loud).textToken, null);
});
