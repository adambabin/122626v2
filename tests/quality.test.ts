import { describe, expect, it } from 'vitest';
import { DynamicResolution, qualityProfile, type QualityLevel } from '../src/engine/quality';

const LEVELS: readonly QualityLevel[] = ['auto', 'low', 'medium', 'high'];

/** Feeds `seconds` of identical frames; returns how often the scale changed. */
function feed(drs: DynamicResolution, frameMs: number, seconds: number, each?: (changed: boolean) => void): number {
  let changes = 0;
  for (let t = 0; t < seconds * 1000; t += frameMs) {
    const changed = drs.update(frameMs);
    if (changed) changes++;
    each?.(changed);
  }
  return changes;
}

describe('qualityProfile', () => {
  it('gives a coherent profile for every level and screen density', () => {
    for (const level of LEVELS) {
      for (const dpr of [0.5, 1, 1.5, 2, 3, 4]) {
        const p = qualityProfile(level, dpr);
        expect(p.minPixelRatio).toBeGreaterThan(0.5);
        expect(p.minPixelRatio).toBeLessThanOrEqual(p.maxPixelRatio);
        // Never render above 2x: invisible on a phone, ruinous for fill rate.
        expect(p.maxPixelRatio).toBeLessThanOrEqual(2);
        expect(p.maxPixelRatio).toBeLessThanOrEqual(Math.max(1, dpr));
        expect(p.starCount).toBeGreaterThan(1000);
        expect(p.dustCount).toBeGreaterThan(0);
        expect(p.asteroidDensity).toBeGreaterThan(0);
        expect(p.asteroidDensity).toBeLessThanOrEqual(1);
        expect(Math.log2(p.planetTexture) % 1).toBe(0);
      }
    }
  });

  it('scales detail up from low to high', () => {
    const low = qualityProfile('low', 3);
    const medium = qualityProfile('medium', 3);
    const high = qualityProfile('high', 3);
    expect(low.maxPixelRatio).toBeLessThan(medium.maxPixelRatio);
    expect(medium.maxPixelRatio).toBeLessThan(high.maxPixelRatio);
    expect(low.starCount).toBeLessThan(medium.starCount);
    expect(medium.starCount).toBeLessThan(high.starCount);
    expect(low.asteroidDensity).toBeLessThan(medium.asteroidDensity);
    expect(medium.asteroidDensity).toBeLessThan(high.asteroidDensity);
    expect(low.dustCount).toBeLessThan(high.dustCount);
    expect(low.planetTexture).toBeLessThanOrEqual(high.planetTexture);
  });

  it('falls back to the auto profile for an unknown level', () => {
    expect(qualityProfile('bogus' as QualityLevel, 2)).toEqual(qualityProfile('auto', 2));
  });
});

describe('DynamicResolution', () => {
  it('starts at the top of its range and clamps the initial value', () => {
    expect(new DynamicResolution(1, 2).ratio).toBe(2);
    expect(new DynamicResolution(1, 2, 5).ratio).toBe(2);
    expect(new DynamicResolution(1, 2, 0.2).ratio).toBe(1);
    expect(new DynamicResolution(1, 2, 1.4).ratio).toBe(1.4);
  });

  it('holds steady while frames hit 60 fps', () => {
    const drs = new DynamicResolution(0.85, 2);
    expect(feed(drs, 16.7, 30)).toBe(0);
    expect(drs.ratio).toBe(2);
    expect(drs.frameMs).toBeCloseTo(16.7, 1);
  });

  it('lowers the scale under sustained slow frames, down to the minimum', () => {
    const drs = new DynamicResolution(0.85, 2);
    const changes = feed(drs, 28, 20, () => {
      expect(drs.ratio).toBeGreaterThanOrEqual(0.85);
      expect(drs.ratio).toBeLessThanOrEqual(2);
    });
    expect(changes).toBeGreaterThan(0);
    expect(drs.ratio).toBe(0.85);
  });

  it('reacts within about a second of the frame rate collapsing', () => {
    const drs = new DynamicResolution(0.85, 2);
    feed(drs, 16.7, 5);
    feed(drs, 30, 1.2);
    expect(drs.ratio).toBeLessThan(2);
  });

  it('raises the scale again once frames are comfortably fast', () => {
    const drs = new DynamicResolution(1, 1.5, 1);
    feed(drs, 12, 40, () => {
      expect(drs.ratio).toBeGreaterThanOrEqual(1);
      expect(drs.ratio).toBeLessThanOrEqual(1.5);
    });
    expect(drs.ratio).toBe(1.5);
  });

  it('does not bounce straight back to a scale that just proved too slow', () => {
    const drs = new DynamicResolution(1, 2);
    let failed = Infinity;
    let previous = drs.ratio;
    feed(drs, 22, 3, (changed) => {
      if (changed && drs.ratio < previous) failed = previous;
      previous = drs.ratio;
    });
    expect(failed).toBeLessThanOrEqual(2);
    // Fast again: for the next 20 s it may recover, but only to below the failed scale.
    feed(drs, 10, 20, (changed) => {
      if (changed && drs.ratio < previous) failed = previous;
      previous = drs.ratio;
      expect(drs.ratio).toBeLessThanOrEqual(failed - 0.1 + 1e-9);
    });
    // Much later the memory fades and it is allowed to try again.
    feed(drs, 10, 90);
    expect(drs.ratio).toBe(2);
  });

  it('ignores one-off hitches (tab switches, shader compiles)', () => {
    const drs = new DynamicResolution(0.85, 2);
    feed(drs, 16.7, 2);
    const before = drs.frameMs;
    for (let i = 0; i < 50; i++) expect(drs.update(400)).toBe(false);
    expect(drs.ratio).toBe(2);
    expect(drs.frameMs).toBe(before);
  });

  it('keeps full resolution when the display is capped at 30 Hz (Low Power Mode)', () => {
    const drs = new DynamicResolution(0.85, 2);
    // It cannot tell a cap from a slow GPU at first, so it backs off…
    let lowest = drs.ratio;
    feed(drs, 33.3, 10, () => {
      lowest = Math.min(lowest, drs.ratio);
    });
    expect(lowest).toBe(0.85);
    // …but once lowering resolution changes nothing it re-targets 30 Hz and recovers.
    feed(drs, 33.3, 150);
    expect(drs.ratio).toBe(2);
    expect(feed(drs, 33.3, 30)).toBe(0);
  });

  it('setBounds() clamps the current scale and is respected afterwards', () => {
    const drs = new DynamicResolution(0.85, 2);
    drs.setBounds(1, 1.25);
    expect(drs.ratio).toBe(1.25);
    feed(drs, 30, 20, () => {
      expect(drs.ratio).toBeGreaterThanOrEqual(1);
      expect(drs.ratio).toBeLessThanOrEqual(1.25);
    });
    expect(drs.ratio).toBe(1);
    drs.setBounds(1.5, 2);
    expect(drs.ratio).toBe(1.5);
  });

  it('reports a change exactly when the scale moves, in tidy steps', () => {
    const drs = new DynamicResolution(0.85, 2);
    let previous = drs.ratio;
    feed(drs, 24, 15, (changed) => {
      expect(changed).toBe(drs.ratio !== previous);
      expect(Math.round(drs.ratio * 100)).toBeCloseTo(drs.ratio * 100, 6);
      previous = drs.ratio;
    });
  });

  it('never produces NaN from odd frame times', () => {
    const drs = new DynamicResolution(0.85, 2);
    for (const ms of [0, 0.001, 1, 119.9, 120, 121, 5]) {
      for (let i = 0; i < 200; i++) drs.update(ms);
      expect(Number.isFinite(drs.ratio)).toBe(true);
      expect(Number.isFinite(drs.frameMs)).toBe(true);
    }
  });
});
