import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shiftPitch } from '../src/pitch.ts';

// Estimates the frequency of a tone from its zero crossings.
function frequencyOf(samples: Float32Array, sampleRate: number): number {
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1] ?? 0;
    const b = samples[i] ?? 0;
    if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) crossings++;
  }
  return (crossings / 2) * (sampleRate / samples.length);
}

const SR = 16000;
const tone = new Float32Array(SR * 2);
for (let i = 0; i < tone.length; i++) tone[i] = Math.sin((2 * Math.PI * 500 * i) / SR);

test('pitch up by an octave doubles the frequency and keeps the length', () => {
  const up = shiftPitch(tone, 12);
  assert.equal(up.length, tone.length);
  const f = frequencyOf(up, SR);
  assert.ok(Math.abs(f - 1000) / 1000 < 0.05, `got ${f} Hz`);
});

test('pitch down by an octave halves the frequency and keeps the length', () => {
  const down = shiftPitch(tone, -12);
  assert.equal(down.length, tone.length);
  const f = frequencyOf(down, SR);
  assert.ok(Math.abs(f - 250) / 250 < 0.05, `got ${f} Hz`);
});

test('any number of semitones lands on the right note, not just octaves', () => {
  for (const semitones of [-7, -1, 1, 4, 7]) {
    const shifted = shiftPitch(tone, semitones);
    const want = 500 * 2 ** (semitones / 12);
    const got = frequencyOf(shifted, SR);
    assert.ok(Math.abs(got - want) / want < 0.01, `${semitones} st: got ${got} Hz, want ${want} Hz`);
  }
});

test('zero semitones returns the same loop', () => {
  const same = shiftPitch(tone, 0);
  assert.deepEqual(Array.from(same.slice(0, 50)), Array.from(tone.slice(0, 50)));
});

test('the shifted tone is smooth: no clicks or spikes between samples', () => {
  const up = shiftPitch(tone, 12);
  let maxStep = 0;
  for (let i = 1; i < up.length; i++) maxStep = Math.max(maxStep, Math.abs((up[i] ?? 0) - (up[i - 1] ?? 0)));
  // A clean 1000 Hz sine of amplitude 1 has a largest step of 2 sin(pi * 1000 / 16000), about 0.39.
  const limit = 2 * Math.sin((Math.PI * 1000) / SR) * 1.5;
  assert.ok(maxStep < limit, `largest step ${maxStep}, limit ${limit}`);
});

test('the shifted loop is not silent', () => {
  const up = shiftPitch(tone, 5);
  let peak = 0;
  for (const x of up) peak = Math.max(peak, Math.abs(x));
  assert.ok(peak > 0.3, `peak ${peak}`);
});
