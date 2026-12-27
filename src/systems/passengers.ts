/**
 * Passengers. A passenger contract pays by how the ride went: hits, bumps
 * and hard burns wear down their comfort, and the fare follows it. Cruise is
 * smooth and costs nothing, so the skill is in staying out of trouble.
 *
 * Plain arithmetic, so the rules can be tested without a ship.
 */

export const RIDE = {
  /** Comfort lost to a hit: damage over this, within the two bounds below. */
  hitScale: 320,
  hitLeast: 0.03,
  hitMost: 0.2,
  /** Comfort lost each second the boost is held. */
  burn: 0.025,
  /** The share of the fare paid however the ride went. */
  least: 0.35,
  /** At or above this comfort the passenger tips. */
  tipAt: 0.9,
  tip: 0.15,
} as const;

const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1);

/** Comfort after the ship takes `damage`, on shields or hull: passengers feel both. */
export function jolt(comfort: number, damage: number): number {
  if (!(damage > 0)) return clamp01(comfort);
  return clamp01(comfort - Math.max(RIDE.hitLeast, Math.min(RIDE.hitMost, damage / RIDE.hitScale)));
}

/** Comfort after `dt` seconds on boost. */
export function burn(comfort: number, dt: number): number {
  return clamp01(comfort - RIDE.burn * Math.max(0, dt));
}

/** What the passenger pays on arrival, to the nearest 10. */
export function fare(reward: number, comfort: number): number {
  const c = clamp01(comfort);
  const base = reward * (RIDE.least + (1 - RIDE.least) * c);
  return Math.round((base * (c >= RIDE.tipAt ? 1 + RIDE.tip : 1)) / 10) * 10;
}

export type Mood = 'delighted' | 'content' | 'uneasy' | 'shaken' | 'furious';

export function mood(comfort: number): Mood {
  const c = clamp01(comfort);
  if (c >= RIDE.tipAt) return 'delighted';
  if (c >= 0.7) return 'content';
  if (c >= 0.45) return 'uneasy';
  if (c >= 0.2) return 'shaken';
  return 'furious';
}

/** Said in flight when the mood drops to this. Nothing is said for the good moods. */
export const MOOD_WARNING: Readonly<Record<Mood, string>> = {
  delighted: '',
  content: '',
  uneasy: 'Your passenger is uneasy. Fly gently.',
  shaken: 'Your passenger is shaken. Any more of this and the fare is gone.',
  furious: 'Your passenger wants off this ship.',
};

/** Said on arrival. */
export const MOOD_ARRIVAL: Readonly<Record<Mood, string>> = {
  delighted: 'A smooth ride, and a tip for it',
  content: 'A quiet trip',
  uneasy: 'A bumpy trip',
  shaken: 'A rough trip',
  furious: 'A ride they will not forget',
};

/** "82%" */
export function comfortText(comfort: number): string {
  return `${Math.round(clamp01(comfort) * 100)}%`;
}
