/**
 * Enemy missiles and the flares that fool them.
 *
 * A missile is slower to turn than the ship it chases, so a hard break at the
 * last moment can shake it, but the dependable answer is a flare. A flare
 * burns for a couple of seconds and only fools a missile that is close enough
 * to see it: let one go the instant the warning sounds and it has burnt out
 * before the missile arrives. The numbers here are the whole of that rule.
 */

export const SEEKER = {
  /** Units a second: faster than a ship under boost, so it cannot simply be outrun. */
  speed: 720,
  /** How sharply it bends toward its quarry; the pilot's own missiles turn at 3.2. */
  turn: 1.7,
  /** Seconds of fuel. */
  life: 9,
  damage: 38,
  /** It goes off within this distance of the ship's skin, and hurts within it. */
  blast: 34,
} as const;

export const FLARE = {
  /** Seconds a flare burns. */
  burn: 2.5,
  /** A missile this close to a burning flare goes for it instead. */
  range: 1200,
  /** Seconds before the next flare is ready. */
  cooldown: 5,
} as const;

export interface LauncherDef {
  /** Only crews this seasoned carry missiles; a wanted pilot always does. */
  fromTier: number;
  /** Seconds between launches. */
  every: readonly [number, number];
  /** Not fired from closer than this (it would not arm) or further than this. */
  min: number;
  max: number;
  /** Half-angle off the launcher's nose within which it will fire, radians. */
  cone: number;
}

export function carriesMissiles(launcher: LauncherDef | undefined, tier: number, flagship: boolean): boolean {
  return launcher !== undefined && (flagship || tier >= launcher.fromTier);
}

/**
 * @param distance to the quarry
 * @param offNose angle between the launcher's nose and the quarry, radians
 */
export function canLaunch(launcher: LauncherDef, distance: number, offNose: number): boolean {
  return distance >= launcher.min && distance <= launcher.max && Math.abs(offNose) <= launcher.cone;
}

/** Does a missile this far from a flare of this age go for the flare? */
export function fooled(distance: number, flareAge: number): boolean {
  return flareAge >= 0 && flareAge < FLARE.burn && distance <= FLARE.range;
}

/**
 * Would a flare let go right now fool a missile? Used to light the button,
 * so it errs on the careful side: when it says yes, the flare works.
 * @param distance from the missile to the ship
 * @param closing how fast that distance is shrinking, units/s
 */
export function wouldFool(distance: number, closing: number): boolean {
  return distance - Math.max(0, closing) * FLARE.burn * 0.75 <= FLARE.range;
}

export type FlareState = 'hidden' | 'wait' | 'ready' | 'cooling';

/** What the flare button shows. */
export function flareState(inbound: boolean, cooldown: number, distance: number, closing: number): FlareState {
  if (!inbound) return 'hidden';
  if (cooldown > 0) return 'cooling';
  return wouldFool(distance, closing) ? 'ready' : 'wait';
}

/** Seconds between warning beeps: slow when the missile is far, frantic when it is on top of the ship. */
export function beepGap(distance: number): number {
  return Math.max(0.12, Math.min(0.7, distance / 3200));
}
