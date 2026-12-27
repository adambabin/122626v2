import { describe, expect, it } from 'vitest';
import { frameDue, frameGap, SAVER_FPS } from '../src/engine/pacing';
import { Rng } from '../src/engine/rng';

/** Counts the frames drawn over `seconds` on a screen refreshing at `hz`, with timer jitter. */
function drawn(hz: number, gap: number, seconds: number, jitter = 1.5): number {
  const rng = new Rng(hz * 7 + 1);
  let last = -1000;
  let frames = 0;
  const refreshes = Math.round(hz * seconds);
  for (let i = 0; i < refreshes; i++) {
    const now = (i * 1000) / hz + rng.range(-jitter, jitter);
    if (!frameDue(now, last, gap)) continue;
    last = now;
    frames++;
  }
  return frames;
}

describe('frame pacing', () => {
  it('draws every refresh when the saver is off', () => {
    for (const hz of [30, 60, 90, 120]) expect(drawn(hz, 0, 10)).toBe(hz * 10);
  });

  it('holds 30 frames a second on 60, 90 and 120 Hz screens', () => {
    const gap = frameGap(SAVER_FPS);
    for (const hz of [60, 90, 120]) {
      const fps = drawn(hz, gap, 20) / 20;
      expect(fps, `${hz} Hz`).toBeGreaterThan(29);
      expect(fps, `${hz} Hz`).toBeLessThan(31);
    }
  });

  it('does not halve a screen that is already at 30, as an iPhone in Low Power Mode is', () => {
    expect(drawn(30, frameGap(SAVER_FPS), 20)).toBe(600);
  });

  it('never draws faster than the target rate allows', () => {
    const gap = frameGap(SAVER_FPS);
    expect(gap).toBeGreaterThan(1000 / 60 + 3);
    expect(gap).toBeLessThan(1000 / 30);
    expect(frameDue(100, 100 - gap + 0.01, gap)).toBe(false);
    expect(frameDue(100, 100 - gap, gap)).toBe(true);
  });

  it('copes with a rate of zero and a clock that jumps', () => {
    expect(frameGap(0)).toBe(0);
    expect(frameDue(5, 1000, 30)).toBe(false);
    expect(frameDue(5, 1000, 0)).toBe(true);
    expect(frameDue(50_000, 1000, 30)).toBe(true);
  });
});
