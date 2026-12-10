// Pitch shift without changing the speed: a phase vocoder. The sound is stretched in time by the pitch ratio, with
// its pitch kept, and then read back at that same ratio, so the pitch moves and the length does not change.
// The loop is treated as a circle, so its end joins its start.

const N = 2048;
const HOP = 512;
const BINS = N / 2 + 1;
const TAU = 2 * Math.PI;

function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i] ?? 0;
      re[i] = re[j] ?? 0;
      re[j] = tr;
      const ti = im[i] ?? 0;
      im[i] = im[j] ?? 0;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 1 : -1) * TAU) / len;
    const wlr = Math.cos(ang);
    const wli = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < half; j++) {
        const a = i + j;
        const b = a + half;
        const ar = re[a] ?? 0;
        const ai = im[a] ?? 0;
        const br = re[b] ?? 0;
        const bi = im[b] ?? 0;
        const vr = br * wr - bi * wi;
        const vi = br * wi + bi * wr;
        re[a] = ar + vr;
        im[a] = ai + vi;
        re[b] = ar - vr;
        im[b] = ai - vi;
        const nwr = wr * wlr - wi * wli;
        wi = wr * wli + wi * wlr;
        wr = nwr;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] = (re[i] ?? 0) / n;
      im[i] = (im[i] ?? 0) / n;
    }
  }
}

/** Moves the pitch by `semitones` and returns a loop of the same length. */
export function shiftPitch(input: Float32Array, semitones: number): Float32Array<ArrayBuffer> {
  const len = input.length;
  if (semitones === 0 || len === 0) return Float32Array.from(input);

  const ratio = 2 ** (semitones / 12);
  const hopOut = Math.max(1, Math.round(HOP * ratio));
  const frames = Math.ceil(len / HOP);
  const outLen = frames * hopOut;

  const win = new Float64Array(N);
  for (let j = 0; j < N; j++) win[j] = 0.5 - 0.5 * Math.cos((TAU * j) / N);

  const omega = new Float64Array(BINS);
  for (let k = 0; k < BINS; k++) omega[k] = (TAU * k * HOP) / N;

  const lastPhase = new Float64Array(BINS);
  const sumPhase = new Float64Array(BINS);
  const mags = new Float64Array(BINS);
  const phases = new Float64Array(BINS);
  const out = new Float64Array(outLen);
  const norm = new Float64Array(outLen);
  const re = new Float64Array(N);
  const im = new Float64Array(N);

  for (let t = 0; t < frames; t++) {
    const start = t * HOP;
    for (let j = 0; j < N; j++) {
      re[j] = (input[(start + j) % len] ?? 0) * (win[j] ?? 0);
      im[j] = 0;
    }
    fft(re, im, false);

    for (let k = 0; k < BINS; k++) {
      const r = re[k] ?? 0;
      const i = im[k] ?? 0;
      const phase = Math.atan2(i, r);
      let delta = phase - (lastPhase[k] ?? 0) - (omega[k] ?? 0);
      delta -= TAU * Math.round(delta / TAU);
      lastPhase[k] = phase;
      const freq = (omega[k] ?? 0) + delta / HOP;
      sumPhase[k] = (sumPhase[k] ?? 0) + freq * hopOut;
      mags[k] = Math.hypot(r, i);
      phases[k] = sumPhase[k] ?? 0;
    }

    for (let k = 0; k < BINS; k++) {
      const m = mags[k] ?? 0;
      const p = phases[k] ?? 0;
      re[k] = m * Math.cos(p);
      im[k] = m * Math.sin(p);
      if (k > 0 && k < N / 2) {
        re[N - k] = re[k] ?? 0;
        im[N - k] = -(im[k] ?? 0);
      }
    }
    fft(re, im, true);

    const at = t * hopOut;
    for (let j = 0; j < N; j++) {
      const idx = (at + j) % outLen;
      const w = win[j] ?? 0;
      out[idx] = (out[idx] ?? 0) + (re[j] ?? 0) * w;
      norm[idx] = (norm[idx] ?? 0) + w * w;
    }
  }

  // Reading speed: the stretched loop is `hopOut / HOP` longer, so reading it at the same ratio keeps the length.
  const step = outLen / len;
  const result = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const pos = i * step;
    const i0 = Math.floor(pos) % outLen;
    const i1 = (i0 + 1) % outLen;
    const frac = pos - Math.floor(pos);
    const a = (out[i0] ?? 0) / Math.max(1e-9, norm[i0] ?? 0);
    const b = (out[i1] ?? 0) / Math.max(1e-9, norm[i1] ?? 0);
    result[i] = a + (b - a) * frac;
  }
  return result;
}
