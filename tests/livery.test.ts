import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { accentAt, cleanShipName, NAME_MAX, patternById, patternCuts, PATTERNS, randomShipName } from '../src/ship/livery';
import { DEFAULT_SHIP, PARTS, validConfig } from '../src/ship/parts';
import { buildShipGeometry } from '../src/ship/shipgeo';

describe('patterns', () => {
  it('offers plain first, and falls back to it for anything unknown', () => {
    expect(PATTERNS[0]!.id).toBe('plain');
    expect(patternById('nonsense').id).toBe('plain');
    expect(patternById(undefined).id).toBe('plain');
    expect(patternById('bands').id).toBe('bands');
    expect(new Set(PATTERNS.map((p) => p.id)).size).toBe(PATTERNS.length);
  });

  it('paints the stretches it says and nothing else', () => {
    const plain = patternById('plain');
    for (const z of [-8, -2, 0, 3, 8]) expect(accentAt(plain, z)).toBe(false);
    const nose = patternById('nose');
    expect(accentAt(nose, -6)).toBe(true);
    expect(accentAt(nose, 0)).toBe(false);
    const tail = patternById('tail');
    expect(accentAt(tail, 5)).toBe(true);
    expect(accentAt(tail, 0)).toBe(false);
    const bands = patternById('bands');
    expect(accentAt(bands, 0.7)).toBe(true);
    expect(accentAt(bands, 0)).toBe(false);
  });

  it('lists where the paint changes, in order, without the open ends', () => {
    expect(patternCuts(patternById('plain'))).toEqual([]);
    expect(patternCuts(patternById('nose'))).toEqual([-2.4]);
    const cuts = patternCuts(patternById('bands'));
    expect(cuts).toHaveLength(6);
    expect([...cuts].sort((a, b) => a - b)).toEqual(cuts);
  });

  it('is kept by a ship configuration, and cleaned', () => {
    expect(validConfig({ ...DEFAULT_SHIP, pattern: 'tail' }).pattern).toBe('tail');
    expect(validConfig({ ...DEFAULT_SHIP, pattern: 'zebra' as never }).pattern).toBe('plain');
    expect(validConfig(DEFAULT_SHIP).pattern).toBe('plain');
  });
});

/** Fraction of hull vertices painted in a given colour. */
function share(geometry: ReturnType<typeof buildShipGeometry>, color: number): number {
  const colors = geometry.hull.getAttribute('color');
  const [r, g, b] = [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];
  let hits = 0;
  for (let i = 0; i < colors.count; i++) {
    if (Math.abs(colors.getX(i) - r) < 0.02 && Math.abs(colors.getY(i) - g) < 0.02 && Math.abs(colors.getZ(i) - b) < 0.02) hits++;
  }
  return hits / colors.count;
}

describe('patterns on the hull', () => {
  // Pure, unmistakable colours in linear space so vertices can be counted.
  const base = { ...DEFAULT_SHIP, primary: 0xff0000, secondary: 0x0000ff };

  it('puts more accent paint on a patterned hull than a plain one, on every fuselage', () => {
    for (const body of PARTS.filter((part) => part.slot === 'body')) {
      const plain = share(buildShipGeometry({ ...base, body: body.id, pattern: 'plain' }), 0x0000ff);
      for (const pattern of ['nose', 'tail', 'bands'] as const) {
        const painted = share(buildShipGeometry({ ...base, body: body.id, pattern }), 0x0000ff);
        expect(painted, `${body.id} ${pattern}`).toBeGreaterThan(plain);
      }
    }
  });

  it('leaves the shape of the ship alone', () => {
    const plain = buildShipGeometry({ ...base, pattern: 'plain' });
    for (const pattern of ['nose', 'tail', 'bands'] as const) {
      const painted = buildShipGeometry({ ...base, pattern });
      expect(painted.radius).toBeCloseTo(plain.radius, 3);
      plain.hull.computeBoundingBox();
      painted.hull.computeBoundingBox();
      expect(painted.hull.boundingBox!.min.distanceTo(plain.hull.boundingBox!.min)).toBeLessThan(1e-3);
      expect(painted.hull.boundingBox!.max.distanceTo(plain.hull.boundingBox!.max)).toBeLessThan(1e-3);
    }
  });

  it('builds the same plain ship as before for a configuration with no pattern at all', () => {
    const { pattern: _unused, ...old } = { ...base, pattern: 'plain' as const };
    const a = buildShipGeometry(old as typeof base);
    const b = buildShipGeometry({ ...base, pattern: 'plain' });
    expect(a.hull.getAttribute('position').count).toBe(b.hull.getAttribute('position').count);
  });
});

describe('ship names', () => {
  it('keeps an ordinary name as typed', () => {
    expect(cleanShipName('Quiet Meridian')).toBe('Quiet Meridian');
    expect(cleanShipName("Kestrel's Wake")).toBe("Kestrel's Wake");
    expect(cleanShipName('Étoile du Nord')).toBe('Étoile du Nord');
  });

  it('tidies spacing, drops markup and control characters, and cuts to length', () => {
    expect(cleanShipName('   Long    Dusk  ')).toBe('Long Dusk');
    expect(cleanShipName('<b>Bold</b>')).toBe('b Bold b');
    expect(cleanShipName('Line\nBreak\tTab')).toBe('Line Break Tab');
    expect([...cleanShipName('A'.repeat(80))].length).toBe(NAME_MAX);
    expect(cleanShipName('Seventeen letters x and more').endsWith(' ')).toBe(false);
  });

  it('turns anything that is not text into no name', () => {
    for (const bad of [undefined, null, 42, {}, [], '   ', '\u0000\u0007']) expect(cleanShipName(bad)).toBe('');
  });

  it('suggests names that are already clean and short enough', () => {
    const rng = new Rng(5);
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const name = randomShipName(rng);
      expect(cleanShipName(name)).toBe(name);
      expect(name.length).toBeGreaterThan(5);
      expect([...name].length).toBeLessThanOrEqual(NAME_MAX);
      seen.add(name);
    }
    expect(seen.size).toBeGreaterThan(20);
  });
});
