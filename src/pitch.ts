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
  const inPhase = new Float64Array(BINS);
  const phases = new Float64Array(BINS);
  const owners = new Int32Array(BINS);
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
      // Bin frequency in radians per sample, plus the deviation found from the phase advance over one hop.
      const freq = (TAU * k) / N + delta / HOP;
      sumPhase[k] = (sumPhase[k] ?? 0) + freq * hopOut;
      mags[k] = Math.hypot(r, i);
      inPhase[k] = phase;
      phases[k] = sumPhase[k] ?? 0;
    }

    // Identity phase locking: every bin follows the phase of its nearest spectral peak. Partials then keep their
    // shape instead of turning into a rough, phasey smear.
    const isPeak = (k: number): boolean =>
      k > 0 && k < BINS - 1 && (mags[k] ?? 0) > (mags[k - 1] ?? 0) && (mags[k] ?? 0) >= (mags[k + 1] ?? 0);
    let lastPeak = -1;
    for (let k = 0; k < BINS; k++) {
      if (isPeak(k)) lastPeak = k;
      owners[k] = lastPeak;
    }
    let nextPeak = -1;
    for (let k = BINS - 1; k >= 0; k--) {
      if (isPeak(k)) nextPeak = k;
      const left = owners[k] ?? -1;
      if (nextPeak !== -1 && (left === -1 || nextPeak - k < k - left)) owners[k] = nextPeak;
    }
    for (let k = 0; k < BINS; k++) {
      const p = owners[k] ?? -1;
      if (p === -1 || isPeak(k)) continue;
      phases[k] = (phases[p] ?? 0) + ((inPhase[k] ?? 0) - (inPhase[p] ?? 0));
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

  // Normalise the overlap-add, then read it back at the pitch ratio. The stretched loop is `outLen / len` times
  // longer, so reading it at that same step keeps the length.
  const y = new Float64Array(outLen);
  for (let i = 0; i < outLen; i++) y[i] = (out[i] ?? 0) / Math.max(1e-9, norm[i] ?? 0);

  const step = outLen / len;
  const result = new Float32Array(len);
  for (let i = 0; i < len; i++) result[i] = readBandlimited(y, i * step, step);
  return result;
}

const SINC_HALF_WIDTH = 16;

/**
 * Reads the circular signal `y` at a fractional position with a Hann-windowed sinc. When `step` is above 1 (pitch
 * going up), the cutoff drops to 1/step, so high frequencies are removed before they can fold back as aliasing.
 */
function readBandlimited(y: Float64Array, pos: number, step: number): number {
  const n = y.length;
  const cutoff = Math.min(1, 1 / step);
  const reach = SINC_HALF_WIDTH / cutoff;
  const from = Math.ceil(pos - reach);
  const to = Math.floor(pos + reach);
  let sum = 0;
  let weight = 0;
  for (let m = from; m <= to; m++) {
    const x = pos - m;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * cutoff * x) / (Math.PI * cutoff * x);
    const hann = 0.5 + 0.5 * Math.cos((Math.PI * x) / reach);
    const w = cutoff * sinc * hann;
    const idx = ((m % n) + n) % n;
    sum += (y[idx] ?? 0) * w;
    weight += w;
  }
  // Dividing by the total weight keeps the level steady when the kernel is cut short at the edges.
  return weight === 0 ? 0 : sum / weight;
}
