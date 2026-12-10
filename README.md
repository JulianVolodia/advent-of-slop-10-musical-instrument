# DJ Pad: Silent Night R&B

My entry for day 10 of [Advent of AI Slop](https://advent-of-slop.quesma.com): "Musical instrument".

Two decks of four pads each, one on the left and one on the right, with a crossfader between them. Both decks run on
one clock, so the left and right layers stay in time while you slide from one to the other. Each pad can also record
a take from your microphone; the take starts and stops on bar lines and loops in time with the rest.

## How to play

- Press **Start**, then tap pads to bring their layers in and out.
- Drag the crossfader, or use the left and right arrow keys, to move from the left deck to the right one.
- Press **Rec** on a pad and allow the microphone. Recording starts on the next bar line; press **Stop** to end it on
  a bar line. Your take then loops on that pad.
- **Pitch** moves a pad up or down by up to three semitones without changing its speed or tempo; release the slider
  to apply it. **Volume**
  sets its level.
- Keys: `1` to `4` toggle the left pads, `7` to `0` the right pads, `Space` starts and stops.
- The tutorial opens the first time you visit. Press **?** to see it again.

## Sources

- **Melody:** the opening motif of *Silent Night* (*Stille Nacht*), music by Franz Gruber, 1818. Public domain.
- **Sounds:** none downloaded. Every sound, including the drums, keys, bass and pads, is synthesized in the browser from
  code. The chords, beats and both R&B arrangements are new.
- **Microphone takes:** recorded by the visitor in their own browser; nothing is uploaded anywhere.

## How it was made

- **Model:** Claude Haiku 5.5 (`claude-haiku-5-5`).
- **Agent:** Claude Code.
- **Tokens:** not recorded.
- **Process:** the page was built in one session with Claude Code: the synthesis, the clock and bar grid, the recording
  flow, the tutorial, and tests for the grid and the loops. The page was checked in a headless browser with a fake
  microphone.

## Commands

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm test
pnpm build
```
