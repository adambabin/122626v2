import { describe, expect, it } from 'vitest';
import { clamp, damp, hashString, lerp, Rng, smoothstep } from '../src/engine/rng';

function sequence(seed: number, count: number): number[] {
  const rng = new Rng(seed);
  return Array.from({ length: count }, () => rng.next());
}

describe('Rng', () => {
  it('repeats the same sequence for the same seed', () => {
    expect(sequence(1234, 50)).toEqual(sequence(1234, 50));
  });

  it('gives different sequences for different seeds', () => {
    expect(sequence(1, 20)).not.toEqual(sequence(2, 20));
  });

  it('accepts seed 0 without degenerating', () => {
    const values = sequence(0, 200);
    expect(new Set(values).size).toBeGreaterThan(190);
    expect(values).toEqual(sequence(0, 200));
  });

  it('treats seeds as unsigned 32-bit integers', () => {
    expect(sequence(-1, 5)).toEqual(sequence(0xffffffff, 5));
  });

  it('next() is uniform in [0, 1)', () => {
    const rng = new Rng(99);
    let sum = 0;
    const buckets = new Array<number>(10).fill(0);
    const n = 20_000;
    for (let i = 0; i < n; i++) {
      const v = rng.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      sum += v;
      buckets[Math.floor(v * 10)]!++;
    }
    expect(sum / n).toBeCloseTo(0.5, 1);
    for (const count of buckets) expect(Math.abs(count - n / 10)).toBeLessThan(n * 0.015);
  });

  it('range() stays inside its bounds', () => {
    const rng = new Rng(7);
    for (let i = 0; i < 5000; i++) {
      const v = rng.range(-3, 12);
      expect(v).toBeGreaterThanOrEqual(-3);
      expect(v).toBeLessThan(12);
    }
  });

  it('int() is inclusive at both ends and reaches every value', () => {
    const rng = new Rng(42);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = rng.int(2, 6);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThanOrEqual(6);
      seen.add(v);
    }
    expect([...seen].sort()).toEqual([2, 3, 4, 5, 6]);
    expect(rng.int(5, 5)).toBe(5);
  });

  it('pick() only returns members and eventually returns all of them', () => {
    const rng = new Rng(5);
    const items = ['a', 'b', 'c', 'd'] as const;
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const item = rng.pick(items);
      expect(items).toContain(item);
      seen.add(item);
    }
    expect(seen.size).toBe(items.length);
  });

  it('sign() returns both -1 and +1 and nothing else', () => {
    const rng = new Rng(11);
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) seen.add(rng.sign());
    expect([...seen].sort()).toEqual([-1, 1]);
  });

  it('chance() honours its probability', () => {
    const rng = new Rng(3);
    let hits = 0;
    for (let i = 0; i < 20_000; i++) {
      expect(rng.chance(0)).toBe(false);
      expect(rng.chance(1)).toBe(true);
      if (rng.chance(0.25)) hits++;
    }
    expect(hits / 20_000).toBeCloseTo(0.25, 1);
  });

  it('gauss() is centred on zero with unit spread', () => {
    const rng = new Rng(2024);
    const n = 40_000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const v = rng.gauss();
      expect(Math.abs(v)).toBeLessThanOrEqual(2 * 1.7320508 + 1e-9);
      sum += v;
      sumSq += v * v;
    }
    const mean = sum / n;
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(Math.sqrt(sumSq / n - mean * mean)).toBeCloseTo(1, 1);
  });
});

describe('hashString', () => {
  it('matches the FNV-1a reference values', () => {
    expect(hashString('')).toBe(0x811c9dc5);
    expect(hashString('a')).toBe(0xe40c292c);
    expect(hashString('foobar')).toBe(0xbf9cf968);
  });

  it('is stable, unsigned and sensitive to every character', () => {
    const ids = ['meridia-orbital:water:0', 'meridia-orbital:water:1', 'meridia-orbital:food:0', 'dustport:water:0'];
    const hashes = ids.map(hashString);
    expect(new Set(hashes).size).toBe(ids.length);
    for (const [i, h] of hashes.entries()) {
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(0xffffffff);
      expect(hashString(ids[i]!)).toBe(h);
    }
  });
});

describe('math helpers', () => {
  it('clamp() limits to the range', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.4, 0, 1)).toBe(0.4);
    expect(clamp(0, 0, 0)).toBe(0);
    expect(clamp(Infinity, -2, 2)).toBe(2);
    expect(clamp(-Infinity, -2, 2)).toBe(-2);
  });

  it('lerp() interpolates and extrapolates linearly', () => {
    expect(lerp(10, 20, 0)).toBe(10);
    expect(lerp(10, 20, 1)).toBe(20);
    expect(lerp(10, 20, 0.25)).toBe(12.5);
    expect(lerp(10, 20, 2)).toBe(30);
    expect(lerp(-4, 4, 0.5)).toBe(0);
  });

  it('damp() is frame-rate independent', () => {
    expect(damp(5, 0)).toBe(0);
    expect(damp(0, 1)).toBe(0);
    expect(damp(5, 100)).toBeCloseTo(1, 10);
    // Two half steps must cover the same ground as one full step.
    const half = damp(4, 1 / 120);
    const twoHalves = 1 - (1 - half) * (1 - half);
    expect(twoHalves).toBeCloseTo(damp(4, 1 / 60), 12);
    for (const dt of [0.001, 0.016, 0.1, 1]) {
      expect(damp(3, dt)).toBeGreaterThan(0);
      expect(damp(3, dt)).toBeLessThan(1);
    }
  });

  it('smoothstep() eases between its edges', () => {
    expect(smoothstep(2, 6, 1)).toBe(0);
    expect(smoothstep(2, 6, 2)).toBe(0);
    expect(smoothstep(2, 6, 4)).toBe(0.5);
    expect(smoothstep(2, 6, 6)).toBe(1);
    expect(smoothstep(2, 6, 99)).toBe(1);
    let last = -1;
    for (let x = 0; x <= 8; x += 0.1) {
      const v = smoothstep(2, 6, x);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
  });

  it('smoothstep() works with descending edges', () => {
    expect(smoothstep(6, 2, 7)).toBe(0);
    expect(smoothstep(6, 2, 4)).toBe(0.5);
    expect(smoothstep(6, 2, 1)).toBe(1);
  });
});
