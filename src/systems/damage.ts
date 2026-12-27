/**
 * Visible damage: what a wounded hull gives off. A ship in trouble should
 * look like it without anyone reading a bar, so below 60 % hull it starts to
 * spark, below 35 % it vents gas, and below 15 % it burns and its engines
 * stutter. The numbers live here; the particles are drawn by the effects
 * system, and the same rules serve the player and every enemy.
 */

/** 0 sound, 1 sparking, 2 venting, 3 burning. */
export type DamageStage = 0 | 1 | 2 | 3;

export const SPARK_BELOW = 0.6;
export const VENT_BELOW = 0.35;
export const BURN_BELOW = 0.15;

export function damageStage(fraction: number): DamageStage {
  if (!(fraction < SPARK_BELOW)) return 0;
  if (fraction >= VENT_BELOW) return 1;
  return fraction >= BURN_BELOW ? 2 : 3;
}

export interface DamageRates {
  /** Particles a second of each kind. */
  vent: number;
  fire: number;
  sparks: number;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * Math.min(1, Math.max(0, t));

/** How hard a hull at this fraction of its strength is leaking. Never negative, and never less as the hull gets worse. */
export function damageRates(fraction: number, out: DamageRates = { vent: 0, fire: 0, sparks: 0 }): DamageRates {
  const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 1;
  out.sparks = f < SPARK_BELOW ? lerp(0.4, 3, (SPARK_BELOW - f) / SPARK_BELOW) : 0;
  out.vent = f < VENT_BELOW ? lerp(5, 14, (VENT_BELOW - f) / VENT_BELOW) : 0;
  out.fire = f < BURN_BELOW ? lerp(5, 12, (BURN_BELOW - f) / BURN_BELOW) : 0;
  return out;
}

export interface DamageBurst {
  vent: number;
  fire: number;
  sparks: number;
  /** True on the frame the hull dropped into a worse stage: worth a flash. */
  worsened: boolean;
}

/**
 * Turns rates into whole particles per frame without losing the fractions,
 * so a ship sparking twice a second does so at any frame rate.
 */
export class DamageEmitter {
  private vent = 0;
  private fire = 0;
  private sparks = 0;
  private stage: DamageStage = 0;
  private readonly rates: DamageRates = { vent: 0, fire: 0, sparks: 0 };
  private readonly burst: DamageBurst = { vent: 0, fire: 0, sparks: 0, worsened: false };

  /** `intensity` scales the output: small ships and distant ones need less. The returned object is reused. */
  step(fraction: number, dt: number, intensity = 1): DamageBurst {
    const rates = damageRates(fraction, this.rates);
    const burst = this.burst;
    const stage = damageStage(fraction);
    burst.worsened = stage > this.stage;
    this.stage = stage;
    const scale = Math.max(0, dt) * intensity;
    this.vent += rates.vent * scale;
    this.fire += rates.fire * scale;
    this.sparks += rates.sparks * scale;
    burst.vent = Math.floor(this.vent);
    burst.fire = Math.floor(this.fire);
    burst.sparks = Math.floor(this.sparks);
    this.vent -= burst.vent;
    this.fire -= burst.fire;
    this.sparks -= burst.sparks;
    return burst;
  }

  /** A repaired or replaced ship starts clean. */
  reset(): void {
    this.vent = this.fire = this.sparks = 0;
    this.stage = 0;
  }
}

/**
 * Engine output multiplier for a burning ship: mostly full, with short
 * dropouts. Purely for the look of the exhaust; the physics never sees it.
 */
export function engineFlicker(fraction: number, time: number): number {
  if (!(fraction < BURN_BELOW)) return 1;
  // Two sines that drift in and out of step make an irregular stutter without any state.
  const beat = Math.sin(time * 23.7) * Math.sin(time * 7.3 + 1.1);
  return beat > 0.45 ? 0.35 : 0.85 + 0.15 * Math.sin(time * 41);
}
