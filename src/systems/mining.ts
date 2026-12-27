import { hashString, Rng } from '../engine/rng';

/**
 * Mining: what a broken rock gives up. Every rock holds the same thing each
 * time it is asked (it depends only on which field and which rock), so a
 * rich vein is a find, not a dice roll at the moment of the shot.
 */

/** One rock in this many, in a rock field, carries platinum. */
export const RICH_ONE_IN = 7;
/** Rocks at least this big give a second unit. */
export const BIG_ROCK = 24;

export interface Lode {
  commodityId: 'ore' | 'water' | 'platinum';
  units: number;
  /** A platinum vein. */
  rich: boolean;
}

function cutterLevel(cutters: number): number {
  return Number.isFinite(cutters) ? Math.max(0, Math.floor(cutters)) : 0;
}

/** Is this rock one of the rich ones? Ice never is. */
export function isRich(fieldId: string, rockIndex: number, ice: boolean): boolean {
  if (ice) return false;
  return new Rng(hashString(`${fieldId}:${rockIndex}`)).int(1, RICH_ONE_IN) === 1;
}

/**
 * @param radius the rock's size
 * @param ice an ice field's rock melts down to water
 * @param cutters the Mining Cutters upgrade level, 0–5
 */
export function lode(fieldId: string, rockIndex: number, radius: number, ice: boolean, cutters: number): Lode {
  const level = cutterLevel(cutters);
  // Better cutters waste less of the rock: one more unit at levels 2 and 4.
  const extra = Math.floor(level / 2);
  if (isRich(fieldId, rockIndex, ice)) return { commodityId: 'platinum', units: 1 + (level >= 3 ? 1 : 0), rich: true };
  const units = 1 + (radius >= BIG_ROCK ? 1 : 0) + extra;
  return { commodityId: ice ? 'water' : 'ore', units, rich: false };
}

/** How much harder the pilot's lasers bite rock with cutters fitted. */
export function rockBite(cutters: number): number {
  return 1 + 0.5 * cutterLevel(cutters);
}
