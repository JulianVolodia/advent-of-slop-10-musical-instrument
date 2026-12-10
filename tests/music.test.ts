import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BAR_SECONDS, BARS, LOOP_SECONDS, barsBetween, nextBoundary, renderStems } from '../src/music.ts';

test('a loop is a whole number of bars', () => {
  assert.equal(LOOP_SECONDS, BAR_SECONDS * BARS);
});

test('the grid snaps to the next bar line, and a take lasts at least one bar', () => {
  const t0 = 10;
  assert.equal(nextBoundary(10, t0), 10);
  assert.ok(Math.abs(nextBoundary(10.1, t0) - (t0 + BAR_SECONDS)) < 1e-9);
  assert.equal(nextBoundary(5, t0), t0);
  assert.equal(barsBetween(0, BAR_SECONDS * 2.1), 2);
  assert.equal(barsBetween(0, 0.1), 1);
});

test('the built-in stems are full loops, audible, and not clipping', () => {
  const sr = 8000;
  const stems = renderStems(sr);
  const expected = Math.round(LOOP_SECONDS * sr);
  for (const stem of [...stems.left, ...stems.right]) {
    assert.equal(stem.samples.length, expected, stem.name);
    let peak = 0;
    for (const x of stem.samples) peak = Math.max(peak, Math.abs(x));
    assert.ok(peak > 0.5 && peak <= 0.81, `${stem.name} peak ${peak}`);
  }
  assert.equal(stems.left.length, 4);
  assert.equal(stems.right.length, 4);
});
