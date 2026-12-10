// The built-in loops. Every sound is synthesized here in the browser: no sample files are downloaded.
// The melody is the opening motif of "Silent Night" (Stille Nacht, Franz Gruber, 1818), which is in the public domain.
// The chords, the beats and the R&B arrangements are new.

export const BPM = 90;
export const BEATS_PER_BAR = 4;
export const BARS = 4;
export const BEAT_SECONDS = 60 / BPM;
export const BAR_SECONDS = BEAT_SECONDS * BEATS_PER_BAR;
export const LOOP_SECONDS = BAR_SECONDS * BARS;

export interface Stem {
  name: string;
  samples: Float32Array<ArrayBuffer>;
}

export interface Stems {
  left: Stem[];
  right: Stem[];
}

/** The first bar line at or after `now`, on the grid that starts at `t0`. */
export function nextBoundary(now: number, t0: number): number {
  const bars = Math.ceil((now - t0) / BAR_SECONDS - 1e-9);
  return t0 + Math.max(0, bars) * BAR_SECONDS;
}

/** Whole bars between two bar lines, at least one. */
export function barsBetween(start: number, stop: number): number {
  return Math.max(1, Math.round((stop - start) / BAR_SECONDS));
}

type Voice = (t: number) => number;
type Writer = (at: number, dur: number, voice: Voice, gain?: number) => void;

const TAU = 2 * Math.PI;
const RELEASE_SECONDS = 0.03;

function hz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Small seeded noise source, so every render is the same. Values in [-1, 1). */
function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

const kick: Voice = (t) => {
  const ph = TAU * (45 * t + (100 * (1 - Math.exp(-35 * t))) / 35);
  return Math.sin(ph) * Math.exp(-7 * t) * 0.9;
};

const snare =
  (r: () => number): Voice =>
  (t) =>
    (r() * 0.5 * Math.exp(-20 * t) + Math.sin(TAU * 185 * t) * 0.5 * Math.exp(-28 * t)) * 0.5;

// A new hat is made for each hit, so its high-pass memory starts clean.
const hat = (r: () => number): Voice => {
  let prev = 0;
  return (t) => {
    const x = r();
    const v = (x - prev) * Math.exp(-80 * t) * 0.5;
    prev = x;
    return v;
  };
};

const rhodes =
  (f: number): Voice =>
  (t) => {
    const ph = TAU * f * t;
    const index = 1.2 * Math.exp(-3.5 * t) + 0.15;
    return Math.sin(ph + index * Math.sin(ph)) * Math.exp(-1.6 * t) * 0.22 * Math.min(1, t / 0.005);
  };

const sub =
  (f: number): Voice =>
  (t) => {
    const ph = TAU * f * t;
    return (Math.sin(ph) + 0.2 * Math.sin(2 * ph)) * Math.exp(-2.2 * t) * 0.45 * Math.min(1, t / 0.01);
  };

const pad =
  (f: number, dur: number): Voice =>
  (t) => {
    const ph = TAU * f * t;
    const env = Math.min(1, t / 0.35) * Math.min(1, (dur - t) / 0.5);
    return ((Math.sin(ph) + Math.sin(ph * 1.003) + Math.sin(ph * 0.997)) / 3) * 0.25 * env;
  };

const bell =
  (f: number): Voice =>
  (t) => {
    const ph = TAU * f * t;
    return (Math.sin(ph) + 0.3 * Math.sin(3 * ph)) * Math.exp(-2.8 * t) * 0.3 * Math.min(1, t / 0.004);
  };

const lead =
  (f: number): Voice =>
  (t) => {
    const ph = TAU * f * t;
    const tri = (2 / Math.PI) * Math.asin(Math.sin(ph));
    return tri * Math.exp(-1.1 * t) * 0.2 * Math.min(1, t / 0.02);
  };

// Chords per bar (Gmaj7, Em7, Cmaj7, D7) as MIDI notes, and the bass roots for them.
const CHORDS: number[][] = [
  [55, 59, 62, 66],
  [52, 55, 59, 62],
  [48, 52, 55, 59],
  [50, 54, 57, 60],
];
const BASS_LEFT = [43, 40, 36, 38];
const BASS_RIGHT = [31, 28, 24, 26];

// Melody notes as [beat from the start of the loop, length in beats, MIDI note].
const MOTIF_LEFT: [number, number, number][] = [
  [0, 2, 67],
  [2, 1, 69],
  [3, 1, 67],
  [4, 4, 64],
  [8, 2, 74],
  [10, 2, 71],
  [12, 2, 67],
  [14, 2, 64],
];
const HOOK_RIGHT: [number, number, number][] = [
  [1, 1, 71],
  [2, 1, 74],
  [3, 2, 79],
  [4, 2, 76],
  [6, 2, 74],
  [8, 2, 72],
  [10, 2, 71],
  [12, 4, 74],
];

function normalise(samples: Float32Array, peak: number): void {
  let max = 0;
  for (const x of samples) max = Math.max(max, Math.abs(x));
  if (max === 0) return;
  const k = peak / max;
  for (let i = 0; i < samples.length; i++) samples[i] = (samples[i] ?? 0) * k;
}

function stem(sr: number, name: string, seed: number, build: (w: Writer, r: () => number) => void): Stem {
  const samples = new Float32Array(Math.round(LOOP_SECONDS * sr));
  const n = samples.length;
  const write: Writer = (at, dur, voice, gain = 1) => {
    const first = Math.round(at * sr);
    const len = Math.round(dur * sr);
    for (let i = 0; i < len; i++) {
      // Wrap around the loop, so notes that ring past the last bar continue at the start.
      const idx = (((first + i) % n) + n) % n;
      // Every note ends in a short release, so a note that is still ringing does not stop with a click.
      const release = Math.min(1, (dur - i / sr) / RELEASE_SECONDS);
      samples[idx] = (samples[idx] ?? 0) + gain * release * voice(i / sr);
    }
  };
  build(write, noise(seed));
  normalise(samples, 0.8);
  return { name, samples };
}

const beatTime = (beat: number): number => beat * BEAT_SECONDS;

export function renderStems(sr: number): Stems {
  const left: Stem[] = [
    stem(sr, 'Drums', 11, (w, r) => {
      for (let bar = 0; bar < BARS; bar++) {
        const o = bar * BEATS_PER_BAR;
        for (const beat of bar === BARS - 1 ? [0, 2.5, 3.5] : [0, 2.5]) w(beatTime(o + beat), 0.6, kick);
        for (const beat of [1, 3]) w(beatTime(o + beat), 0.3, snare(r));
        for (let h = 0; h < 8; h++) w(beatTime(o + h * 0.5), 0.12, hat(r), 0.5);
      }
    }),
    stem(sr, 'Bass', 12, (w) => {
      for (let bar = 0; bar < BARS; bar++) {
        const o = bar * BEATS_PER_BAR;
        for (const beat of [0, 1.5, 2, 3.5]) {
          w(beatTime(o + beat), 0.5 * BEAT_SECONDS, sub(hz(BASS_LEFT[bar] ?? 43)));
        }
      }
    }),
    stem(sr, 'Keys', 13, (w) => {
      for (let bar = 0; bar < BARS; bar++) {
        const o = bar * BEATS_PER_BAR;
        for (const beat of [0, 2.5]) {
          for (const m of CHORDS[bar] ?? []) w(beatTime(o + beat), 2, rhodes(hz(m)));
        }
      }
    }),
    stem(sr, 'Melody', 14, (w) => {
      for (const [beat, len, m] of MOTIF_LEFT) {
        w(beatTime(beat), beatTime(len) + 0.3, bell(hz(m)));
      }
    }),
  ];

  const right: Stem[] = [
    stem(sr, 'Half-time', 21, (w, r) => {
      for (let bar = 0; bar < BARS; bar++) {
        const o = bar * BEATS_PER_BAR;
        for (const beat of [0, 3.25]) w(beatTime(o + beat), 0.6, kick);
        w(beatTime(o + 2), 0.3, snare(r));
        for (const beat of [0.5, 1.5, 2.5, 3.5]) w(beatTime(o + beat), 0.12, hat(r), 0.35);
      }
    }),
    stem(sr, '808', 22, (w) => {
      for (let bar = 0; bar < BARS; bar++) {
        const o = bar * BEATS_PER_BAR;
        for (const beat of [0, 2.5]) {
          w(beatTime(o + beat), 1.5 * BEAT_SECONDS, sub(hz(BASS_RIGHT[bar] ?? 31)));
        }
      }
    }),
    stem(sr, 'Pad', 23, (w) => {
      for (let bar = 0; bar < BARS; bar++) {
        for (const m of CHORDS[bar] ?? []) {
          w(bar * BAR_SECONDS, BAR_SECONDS, pad(hz(m + 12), BAR_SECONDS), 0.6);
        }
      }
    }),
    stem(sr, 'Hook', 24, (w) => {
      for (const [beat, len, m] of HOOK_RIGHT) {
        w(beatTime(beat), beatTime(len) + 0.4, lead(hz(m)));
      }
    }),
  ];

  return { left, right };
}
