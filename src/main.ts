import './style.css';
import { Engine, type Pad, type Side } from './engine.ts';
import { BARS } from './music.ts';

const SEEN_KEY = 'dj-pad-tutorial-seen';

interface Ui {
  card: HTMLElement;
  pad: HTMLButtonElement;
  rec: HTMLButtonElement;
  pitch: HTMLInputElement;
  pitchLabel: HTMLElement;
  volume: HTMLInputElement;
  status: HTMLElement;
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`Missing #${id} in index.html`);
  return el as T;
}

const engine = new Engine();
const runBtn = byId<HTMLButtonElement>('run');
const barLabel = byId<HTMLElement>('bar');
const fader = byId<HTMLInputElement>('fader');
const helpBtn = byId<HTMLButtonElement>('help');
const tutorial = byId<HTMLElement>('tutorial');
const tutCount = byId<HTMLElement>('tut-count');
const tutTitle = byId<HTMLElement>('tut-title');
const tutText = byId<HTMLElement>('tut-text');
const tutNext = byId<HTMLButtonElement>('tut-next');
const tutSkip = byId<HTMLButtonElement>('tut-skip');

const ui = new Map<Pad, Ui>();

function buildDeck(side: Side): void {
  const deck = byId(`deck-${side}`);
  for (const pad of engine.pads.filter((p) => p.side === side)) {
    const card = document.createElement('div');
    card.className = `pad-card ${side}`;
    card.innerHTML = `
      <div class="pad-head">
        <button type="button" class="pad" aria-pressed="false"></button>
        <button type="button" class="rec" aria-label="Record a take"><span class="dot"></span><span class="rec-text">Rec</span></button>
      </div>
      <label class="slider">Pitch <input type="range" min="-3" max="3" step="1" value="0" /> <span class="pitch-value">0</span></label>
      <label class="slider">Volume <input type="range" min="0" max="1" step="0.01" value="0.8" /></label>
      <p class="status" aria-live="polite"></p>
    `;
    const padBtn = card.querySelector<HTMLButtonElement>('.pad');
    const recBtn = card.querySelector<HTMLButtonElement>('.rec');
    const sliders = card.querySelectorAll<HTMLInputElement>('input[type="range"]');
    const pitch = sliders[0];
    const volume = sliders[1];
    const pitchLabel = card.querySelector<HTMLElement>('.pitch-value');
    const status = card.querySelector<HTMLElement>('.status');
    if (!padBtn || !recBtn || !pitch || !volume || !pitchLabel || !status) {
      throw new Error('Pad card markup is incomplete');
    }

    padBtn.textContent = pad.name;
    padBtn.addEventListener('click', () => {
      engine.togglePad(pad);
      render();
    });
    recBtn.addEventListener('click', () => {
      void engine.pressRecord(pad).then(render);
    });
    pitch.addEventListener('input', () => {
      const semitones = Number(pitch.value);
      pitchLabel.textContent = semitones > 0 ? `+${semitones}` : String(semitones);
    });
    // Shifting takes a moment, so it runs when the slider is released, not on every step.
    pitch.addEventListener('change', () => {
      engine.setPitch(pad, Number(pitch.value));
      render();
    });
    volume.addEventListener('input', () => {
      engine.setVolume(pad, Number(volume.value));
    });

    deck.appendChild(card);
    ui.set(pad, { card, pad: padBtn, rec: recBtn, pitch, pitchLabel, volume, status });
  }
}

function render(): void {
  runBtn.textContent = engine.isRunning ? 'Stop' : 'Start';
  const bar = engine.currentBar();
  barLabel.textContent = bar === 0 ? 'Ready' : `Bar ${bar} of ${BARS}`;

  for (const pad of engine.pads) {
    const el = ui.get(pad);
    if (el === undefined) continue;
    el.pad.classList.toggle('on', pad.on);
    el.pad.setAttribute('aria-pressed', String(pad.on));
    el.rec.classList.toggle('armed', pad.rec === 'armed');
    el.rec.classList.toggle('recording', pad.rec === 'recording');
    const recText = el.rec.querySelector<HTMLElement>('.rec-text');
    if (recText) {
      recText.textContent = pad.rec === 'idle' ? 'Rec' : pad.rec === 'armed' ? 'Armed' : 'Stop';
    }
    el.card.classList.toggle('playing', pad.on);
    el.status.textContent = statusText(pad);
  }
}

function statusText(pad: Pad): string {
  if (pad.error !== null) return pad.error;
  if (pad.rec === 'armed') return 'Starts on the next bar line';
  if (pad.rec === 'recording') return 'Recording. Press Stop to end on the next bar line.';
  if (pad.recorded) return `Your take, ${pad.bars} bar${pad.bars === 1 ? '' : 's'}`;
  return 'Built-in loop';
}

runBtn.addEventListener('click', () => {
  engine.toggleRun();
  render();
});

fader.addEventListener('input', () => {
  engine.setCrossfade(Number(fader.value));
});

const KEYS: Record<string, { side: Side; index: number }> = {
  '1': { side: 'left', index: 0 },
  '2': { side: 'left', index: 1 },
  '3': { side: 'left', index: 2 },
  '4': { side: 'left', index: 3 },
  '7': { side: 'right', index: 0 },
  '8': { side: 'right', index: 1 },
  '9': { side: 'right', index: 2 },
  '0': { side: 'right', index: 3 },
};

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement && e.target.type === 'range' && e.key.startsWith('Arrow')) return;
  if (e.key === ' ') {
    e.preventDefault();
    engine.toggleRun();
    render();
    return;
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const next = Math.min(1, Math.max(0, Number(fader.value) + (e.key === 'ArrowRight' ? 0.05 : -0.05)));
    fader.value = next.toFixed(2);
    engine.setCrossfade(next);
    return;
  }
  const target = KEYS[e.key];
  if (target !== undefined) {
    const pad = engine.pads.find((p) => p.side === target.side && p.index === target.index);
    if (pad !== undefined) {
      engine.togglePad(pad);
      render();
    }
  }
});

interface Step {
  title: string;
  text: string;
}

const STEPS: Step[] = [
  {
    title: 'Two decks, one clock',
    text: 'Left and right are two arrangements of the same tune, in the same key and tempo. Every pad is on one bar grid, so they stay in time.',
  },
  {
    title: 'Press Start, then tap pads',
    text: 'Press Start to run the clock. Tap a pad to bring its layer in, and tap it again to take it out. The pads wake up in time with each other.',
  },
  {
    title: 'Move the crossfader',
    text: 'Drag the fader from Left to Right, or use the arrow keys. In the middle you hear both decks at once.',
  },
  {
    title: 'Record your own voice',
    text: 'Press Rec on a pad and allow the microphone. Recording starts on the next bar line. Press Stop, and it ends on a bar line too. Your take then loops on that pad, in time.',
  },
  {
    title: 'Shape the sound',
    text: 'Pitch moves a pad up or down by up to three semitones, and the tempo stays the same. Release the slider to apply it. Volume sets how loud the pad is. Keys: 1 to 4 and 7 to 0 toggle the pads, Space starts and stops.',
  },
];

let step = 0;

function showStep(): void {
  const current = STEPS[step];
  if (current === undefined) return;
  tutCount.textContent = `Step ${step + 1} of ${STEPS.length}`;
  tutTitle.textContent = current.title;
  tutText.textContent = current.text;
  tutNext.textContent = step === STEPS.length - 1 ? 'Done' : 'Next';
}

function openTutorial(): void {
  step = 0;
  showStep();
  tutorial.hidden = false;
  tutNext.focus();
}

function closeTutorial(): void {
  tutorial.hidden = true;
  localStorage.setItem(SEEN_KEY, '1');
}

tutNext.addEventListener('click', () => {
  if (step >= STEPS.length - 1) {
    closeTutorial();
    return;
  }
  step += 1;
  showStep();
});
tutSkip.addEventListener('click', closeTutorial);
helpBtn.addEventListener('click', openTutorial);

buildDeck('left');
buildDeck('right');
engine.setCrossfade(0);
render();
setInterval(render, 150);

if (localStorage.getItem(SEEN_KEY) === null) openTutorial();
