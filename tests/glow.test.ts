import { describe, expect, it } from 'vitest';
import { blurTaps, Glow, GLOW, glowSizes, spill } from '../src/engine/glow';
import { qualityProfile } from '../src/engine/quality';

describe('what glows', () => {
  it('is nothing below the threshold and everything at full brightness', () => {
    expect(spill(0)).toBe(0);
    expect(spill(GLOW.threshold - 0.01)).toBe(0);
    expect(spill(GLOW.threshold)).toBe(0);
    expect(spill(1)).toBe(1);
    expect(spill(1.4)).toBe(1);
    expect(spill(-1)).toBe(0);
  });

  it('comes in gradually, so nothing pops as it brightens', () => {
    let last = 0;
    for (let b = 0; b <= 1.0001; b += 0.005) {
      const now = spill(b);
      expect(now).toBeGreaterThanOrEqual(last);
      // No step bigger than a twentieth of the whole range for half a percent of brightness.
      expect(now - last).toBeLessThan(0.06);
      last = now;
    }
  });

  it('favours a lamp over a white surface in sunlight', () => {
    // A sunlit white hull or cloud sits a little over the threshold; a light source is at the top.
    expect(spill(0.88)).toBeLessThan(0.15);
    expect(spill(0.92)).toBeLessThan(0.35);
    expect(spill(0.98)).toBeGreaterThan(0.75);
  });

  it('stays gentle: the whole effect adds less than half of full brightness', () => {
    const total = GLOW.mix.reduce((sum, part) => sum + part, 0);
    expect(total).toBeGreaterThan(0.2);
    expect(total).toBeLessThan(0.6);
    // Tightest first, each wider one a little fainter.
    for (let i = 1; i < GLOW.mix.length; i++) expect(GLOW.mix[i]!).toBeLessThanOrEqual(GLOW.mix[i - 1]!);
    expect(GLOW.mix).toHaveLength(3);
  });
});

describe('the small pictures it is worked out in', () => {
  it('start at a quarter of the screen each way and halve from there', () => {
    expect(glowSizes(2532, 1170)).toEqual([
      [633, 293],
      [317, 146],
      [158, 73],
    ]);
    expect(glowSizes(844, 390)).toEqual([
      [211, 98],
      [106, 49],
      [53, 24],
    ]);
  });

  it('together hold a small fraction of the screen, which is what keeps it cheap', () => {
    for (const [w, h] of [
      [2532, 1170],
      [1688, 780],
      [844, 390],
    ] as const) {
      const small = glowSizes(w, h).reduce((sum, [sw, sh]) => sum + sw * sh, 0);
      // Each size is drawn twice (across, then down), plus the first once more to pick out what is bright.
      const drawn = small * 2 + glowSizes(w, h)[0]![0] * glowSizes(w, h)[0]![1];
      expect(drawn / (w * h)).toBeLessThan(0.25);
    }
  });

  it('never has a side of nothing, however small the window', () => {
    for (const [w, h] of glowSizes(3, 2)) {
      expect(w).toBeGreaterThanOrEqual(1);
      expect(h).toBeGreaterThanOrEqual(1);
    }
    for (const [w, h] of glowSizes(1, 1)) expect([w, h]).toEqual([1, 1]);
  });
});

describe('the blur', () => {
  it('neither adds light nor loses any', () => {
    for (const [radius, sigma] of [
      [GLOW.radius, GLOW.sigma],
      [2, 1],
      [6, 3],
      [5, 2.5],
    ] as const) {
      const { offsets, weights } = blurTaps(radius, sigma);
      expect(offsets).toHaveLength(weights.length);
      const total = weights[0]! + 2 * weights.slice(1).reduce((sum, w) => sum + w, 0);
      expect(total).toBeCloseTo(1, 9);
    }
  });

  it('pairs neighbours into one read placed between them', () => {
    const { offsets, weights } = blurTaps(4, 2);
    // The middle, then two pairs: five reads where nine samples were wanted.
    expect(offsets).toHaveLength(3);
    expect(offsets[0]).toBe(0);
    expect(offsets[1]!).toBeGreaterThan(1);
    expect(offsets[1]!).toBeLessThan(2);
    expect(offsets[2]!).toBeGreaterThan(3);
    expect(offsets[2]!).toBeLessThan(4);
    // Nearer the heavier of the two it stands for.
    expect(offsets[1]! - 1).toBeLessThan(0.5);
    for (let i = 1; i < weights.length; i++) expect(weights[i]!).toBeLessThan(weights[i - 1]! * 2);
    expect(weights[0]!).toBeGreaterThan(0.15);
  });

  it('takes an odd sample left over at the end on its own', () => {
    const { offsets, weights } = blurTaps(3, 1.5);
    expect(offsets).toHaveLength(3);
    expect(offsets[2]).toBe(3);
    expect(weights[2]!).toBeGreaterThan(0);
  });

  it('matches the plain bell it stands in for', () => {
    // Blurring a single bright texel: what lands on each neighbour, by the merged reads, is what the plain blur gives.
    const radius = 4;
    const sigma = 2;
    const { offsets, weights } = blurTaps(radius, sigma);
    const plain: number[] = [];
    let total = 0;
    for (let i = 0; i <= radius; i++) {
      plain[i] = Math.exp(-(i * i) / (2 * sigma * sigma));
      total += i === 0 ? plain[i]! : 2 * plain[i]!;
    }
    for (let k = 1; k < offsets.length; k++) {
      const i = 2 * k - 1;
      const frac = offsets[k]! - i;
      // A filtered read between two texels takes (1 - frac) of the nearer and frac of the further.
      expect(weights[k]! * (1 - frac)).toBeCloseTo(plain[i]! / total, 9);
      expect(weights[k]! * frac).toBeCloseTo(plain[i + 1]! / total, 9);
    }
  });
});

describe('when it is on', () => {
  it('is on at the highest quality only', () => {
    expect(qualityProfile('high', 3).glow).toBe(true);
    for (const level of ['auto', 'low', 'medium'] as const) expect(qualityProfile(level, 3).glow).toBe(false);
  });

  it('holds nothing until it is first used, and can be switched on and off freely', () => {
    const glow = new Glow();
    expect(glow.enabled).toBe(false);
    glow.enabled = true;
    expect(glow.enabled).toBe(true);
    glow.enabled = true;
    glow.enabled = false;
    expect(glow.enabled).toBe(false);
    glow.dispose();
  });
});
