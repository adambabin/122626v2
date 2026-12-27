import type { Rng } from '../engine/rng';

/**
 * Livery beyond the two paint colours: where on the fuselage the accent
 * colour goes, and what the ship is called. Patterns are described as
 * stretches along the ship's length (nose at −z, tail at +z, in metres from
 * the middle), so the hull builder can cut the skin cleanly at each edge.
 */

export type PatternId = 'plain' | 'nose' | 'tail' | 'bands';

export interface PatternDef {
  id: PatternId;
  name: string;
  /** Stretches of fuselage painted in the accent colour, as [from, to] along z. */
  spans: readonly (readonly [number, number])[];
}

export const PATTERNS: readonly PatternDef[] = [
  { id: 'plain', name: 'Plain', spans: [] },
  { id: 'nose', name: 'Nose', spans: [[-Infinity, -2.4]] },
  { id: 'tail', name: 'Tail', spans: [[1.6, Infinity]] },
  { id: 'bands', name: 'Bands', spans: [[-1.9, -1.2], [0.4, 1.1], [2.7, 3.4]] },
];

export function patternById(id: string | undefined): PatternDef {
  return PATTERNS.find((pattern) => pattern.id === id) ?? PATTERNS[0]!;
}

/** Is this point along the ship painted in the accent colour? */
export function accentAt(pattern: PatternDef, z: number): boolean {
  return pattern.spans.some(([from, to]) => z >= from && z < to);
}

/** Where along the ship the paint changes, nose to tail. */
export function patternCuts(pattern: PatternDef): number[] {
  return pattern.spans.flat().filter((z) => Number.isFinite(z)).sort((a, b) => a - b);
}

export const NAME_MAX = 18;

/** A ship's name as it may be kept: plain text, one line, no longer than fits the screen. */
export function cleanShipName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Letters, digits and everyday punctuation only; anything else becomes a space.
  const plain = raw.replace(/[^\p{L}\p{N} '.\-&!]/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...plain].slice(0, NAME_MAX).join('').trim();
}

const FIRST = ['Quiet', 'Long', 'Second', 'Bright', 'Last', 'Patient', 'Borrowed', 'Kindly', 'Stubborn', 'Wandering', 'Iron', 'Lucky', 'Distant', 'Silver', 'Midnight', 'Honest'];
const SECOND = ['Meridian', 'Dusk', 'Chance', 'Kestrel', 'Lantern', 'Tide', 'Promise', 'Comet', 'Harbour', 'Sparrow', 'Horizon', 'Ember', 'Wake', 'Fortune', 'Heron', 'Morning'];

/** A name to start from, for pilots who would rather not type one. */
export function randomShipName(rng: Rng): string {
  return cleanShipName(`${rng.pick(FIRST)} ${rng.pick(SECOND)}`);
}
