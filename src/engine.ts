import { BARS, BAR_SECONDS, barsBetween, nextBoundary, renderStems, type Stem } from './music.ts';
import { shiftPitch } from './pitch.ts';

export type Side = 'left' | 'right';
export type RecState = 'idle' | 'armed' | 'recording';

export interface Pad {
  side: Side;
  index: number;
  name: string;
  buffer: AudioBuffer;
  /** The loop as recorded or synthesized, before any pitch change. */
  base: Float32Array<ArrayBuffer>;
  /** Length of the loop in seconds: always a whole number of bars. */
  loopSeconds: number;
  /** Bar on the grid where the loop's first sample sits. 0 for the built-in loops. */
  originBars: number;
  /** Bars in the loop: BARS for the built-in loops, the take length for recordings. */
  bars: number;
  recorded: boolean;
  source: AudioBufferSourceNode | null;
  sourceGain: GainNode | null;
  gain: GainNode;
  on: boolean;
  volume: number;
  semitones: number;
  rec: RecState;
  error: string | null;
}

/** Pitch limit in semitones. Larger shifts make the phase vocoder crackle. */
export const MAX_PITCH = 3;

/** Length of the fade used when a pad's loop is replaced, so the swap makes no click. */
const FADE_SECONDS = 0.03;

interface Take {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  startAt: number;
  stopAt: number;
  cancelled: boolean;
}

/**
 * All pads play from one clock, on one bar grid. A pad's loop is always a whole number of bars, so the left and
 * right decks stay in time, and the crossfader only changes the mix.
 */
export class Engine {
  readonly ctx: AudioContext;
  readonly pads: Pad[] = [];
  private readonly deck: Record<Side, GainNode>;
  private readonly takes = new Map<Pad, Take>();
  private t0 = 0;
  private running = false;

  constructor() {
    this.ctx = new AudioContext();
    const master = this.ctx.createGain();
    master.connect(this.ctx.destination);
    this.deck = { left: this.ctx.createGain(), right: this.ctx.createGain() };
    this.deck.left.connect(master);
    this.deck.right.connect(master);

    const stems = renderStems(this.ctx.sampleRate);
    (['left', 'right'] as const).forEach((side) => {
      stems[side].forEach((stem, index) => this.pads.push(this.makePad(side, index, stem)));
    });
    this.setCrossfade(0);
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** 1 to BARS while the clock runs, 0 before the first bar starts or when stopped. */
  currentBar(): number {
    if (!this.running) return 0;
    const elapsed = this.ctx.currentTime - this.t0;
    if (elapsed < 0) return 0;
    return (Math.floor(elapsed / BAR_SECONDS) % BARS) + 1;
  }

  toggleRun(): void {
    if (this.running) this.stop();
    else this.start();
  }

  start(): void {
    if (this.running) return;
    void this.ctx.resume();
    this.t0 = this.ctx.currentTime + 0.1;
    this.running = true;
    for (const pad of this.pads) this.play(pad, this.t0);
  }

  stop(): void {
    this.running = false;
    for (const pad of this.pads) this.halt(pad);
  }

  togglePad(pad: Pad): void {
    pad.on = !pad.on;
    this.applyGain(pad);
  }

  setVolume(pad: Pad, volume: number): void {
    pad.volume = volume;
    this.applyGain(pad);
  }

  /** Changes the pitch only: the loop keeps its speed and its length, and it stays on the grid. */
  setPitch(pad: Pad, requested: number): void {
    const semitones = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, Math.round(requested)));
    if (pad.semitones === semitones) return;
    pad.semitones = semitones;
    const shifted = shiftPitch(pad.base, semitones);
    const buffer = this.ctx.createBuffer(1, shifted.length, this.ctx.sampleRate);
    buffer.copyToChannel(shifted, 0);
    pad.buffer = buffer;
    if (this.running) this.play(pad, this.ctx.currentTime + 0.02);
  }

  /** 0 is the left deck only, 1 is the right deck only. Equal power in between. */
  setCrossfade(x: number): void {
    const angle = (Math.min(1, Math.max(0, x)) * Math.PI) / 2;
    const now = this.ctx.currentTime;
    this.deck.left.gain.setTargetAtTime(Math.cos(angle), now, 0.02);
    this.deck.right.gain.setTargetAtTime(Math.sin(angle), now, 0.02);
  }

  /** Starts a take, or stops the one running. Takes start and stop on bar lines. */
  async pressRecord(pad: Pad): Promise<void> {
    if (pad.rec === 'idle') {
      await this.arm(pad);
    } else {
      this.requestStop(pad);
    }
  }

  private makePad(side: Side, index: number, stem: Stem): Pad {
    const buffer = this.ctx.createBuffer(1, stem.samples.length, this.ctx.sampleRate);
    buffer.copyToChannel(stem.samples, 0);
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.deck[side]);
    return {
      side,
      index,
      name: stem.name,
      buffer,
      base: stem.samples,
      loopSeconds: BARS * BAR_SECONDS,
      originBars: 0,
      bars: BARS,
      recorded: false,
      source: null,
      sourceGain: null,
      gain,
      on: false,
      volume: 0.8,
      semitones: 0,
      rec: 'idle',
      error: null,
    };
  }

  private applyGain(pad: Pad): void {
    pad.gain.gain.setTargetAtTime(pad.on ? pad.volume : 0, this.ctx.currentTime, 0.02);
  }

  private halt(pad: Pad): void {
    if (pad.source === null) return;
    try {
      pad.source.stop();
    } catch {
      // The source had not started yet; nothing to stop.
    }
    pad.source.disconnect();
    pad.sourceGain?.disconnect();
    pad.source = null;
    pad.sourceGain = null;
  }

  /**
   * Starts a looping source at `when`, at the point the shared grid says it should be. If the pad was already
   * playing, the old source fades out while the new one fades in, so a pitch change or a new take makes no click.
   */
  private play(pad: Pad, when: number): void {
    const old = pad.source;
    const oldGain = pad.sourceGain;
    if (old !== null && oldGain !== null) {
      oldGain.gain.cancelScheduledValues(when);
      oldGain.gain.setValueAtTime(1, when);
      oldGain.gain.linearRampToValueAtTime(0, when + FADE_SECONDS);
      try {
        old.stop(when + FADE_SECONDS + 0.02);
      } catch {
        // Already stopped.
      }
      old.onended = () => {
        old.disconnect();
        oldGain.disconnect();
      };
    } else {
      this.halt(pad);
    }

    const src = this.ctx.createBufferSource();
    src.buffer = pad.buffer;
    src.loop = true;
    src.loopStart = 0;
    src.loopEnd = pad.loopSeconds;
    const fade = this.ctx.createGain();
    fade.gain.setValueAtTime(0, when);
    fade.gain.linearRampToValueAtTime(1, when + FADE_SECONDS);
    src.connect(fade);
    fade.connect(pad.gain);
    src.start(when, this.offsetAt(pad, when));
    pad.source = src;
    pad.sourceGain = fade;
  }

  private offsetAt(pad: Pad, when: number): number {
    const len = pad.loopSeconds;
    const x = when - this.t0 - pad.originBars * BAR_SECONDS;
    return ((x % len) + len) % len;
  }

  private nextBar(): number {
    return nextBoundary(this.ctx.currentTime + 0.05, this.t0);
  }

  private async arm(pad: Pad): Promise<void> {
    pad.error = null;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      pad.error = 'Microphone blocked. Allow it for this page and try again.';
      return;
    }
    if (!this.running) this.start();

    const startAt = this.nextBar();
    const recorder = new MediaRecorder(stream);
    const take: Take = { recorder, stream, chunks: [], startAt, stopAt: 0, cancelled: false };
    recorder.ondataavailable = (e: BlobEvent) => {
      take.chunks.push(e.data);
    };
    recorder.onstop = () => {
      void this.finish(pad, take);
    };
    this.takes.set(pad, take);
    pad.rec = 'armed';

    const delay = Math.max(0, startAt - this.ctx.currentTime) * 1000;
    setTimeout(() => {
      if (take.cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      recorder.start();
      pad.rec = 'recording';
    }, delay);
  }

  private requestStop(pad: Pad): void {
    const take = this.takes.get(pad);
    if (take === undefined) return;
    if (pad.rec === 'armed') {
      take.cancelled = true;
      this.takes.delete(pad);
      pad.rec = 'idle';
      return;
    }
    if (take.stopAt !== 0) return;
    take.stopAt = Math.max(this.nextBar(), take.startAt + BAR_SECONDS);
    const delay = Math.max(0, take.stopAt - this.ctx.currentTime) * 1000;
    setTimeout(() => {
      if (take.recorder.state !== 'inactive') take.recorder.stop();
    }, delay);
  }

  private async finish(pad: Pad, take: Take): Promise<void> {
    take.stream.getTracks().forEach((t) => t.stop());
    this.takes.delete(pad);
    pad.rec = 'idle';
    try {
      const blob = new Blob(take.chunks, { type: take.recorder.mimeType });
      const decoded = await this.ctx.decodeAudioData(await blob.arrayBuffer());
      const bars = barsBetween(take.startAt, take.stopAt);
      const sr = this.ctx.sampleRate;
      const length = Math.round(bars * BAR_SECONDS * sr);
      const samples = new Float32Array(length);
      samples.set(decoded.getChannelData(0).subarray(0, length));
      const shifted = shiftPitch(samples, pad.semitones);
      const buffer = this.ctx.createBuffer(1, length, sr);
      buffer.copyToChannel(shifted, 0);

      pad.base = samples;
      pad.buffer = buffer;
      pad.loopSeconds = bars * BAR_SECONDS;
      pad.bars = bars;
      pad.originBars = Math.round((take.startAt - this.t0) / BAR_SECONDS);
      pad.recorded = true;
      pad.error = null;
      if (this.running) this.play(pad, this.ctx.currentTime + 0.02);
    } catch {
      pad.error = 'Could not read that take. Try again.';
    }
  }
}
