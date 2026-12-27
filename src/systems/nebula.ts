import { Vector3 } from 'three';
import type { Rng } from '../engine/rng';
import { CLOUDS, POIS, type CloudDef } from '../world/data';

/**
 * Nebulae a ship can fly into. Inside one the gas thickens toward the heart:
 * the view closes in, sensors reach a fraction of their usual range, and that
 * cuts both ways. A ship that cannot be seen cannot be shot at or followed,
 * so a cloud is somewhere to shake a pursuit, and somewhere to be jumped at
 * knife range. Lightning runs through them, and ships that went in and did
 * not come out left cargo behind.
 *
 * These are the rules only; the game draws the murk and tells the fighting
 * code how far anyone can see.
 */

export const MURK = {
  /** The gas goes from nothing at the edge to its thickest this fraction of the radius in. */
  ramp: 0.4,
  /** How far a ship can see, and be seen, just inside the edge and in the thick of it. */
  sightEdge: 6500,
  sightDeep: 1000,
  /** A hunter that has not seen the pilot for this long gives up and leaves. */
  lostAfter: 16,
  /** Fog density on nearby things in the thick of it. */
  fog: 0.00115,
  /** How much of the distant view is hidden in the thick of it. */
  haze: 0.88,
  /** Random finds turn up this much sooner inside, and they are always cargo adrift. */
  finds: 2.5,
  /** Seconds between lightning strikes in the thick of it. */
  strikeEvery: [5, 13] as readonly [number, number],
} as const;

/** What a pod scooped inside a cloud may hold: the dear things, not water and ore. */
export const RICH_GOODS: readonly string[] = ['medicine', 'platinum', 'electronics', 'luxuries'];

const centres = new Map<string, Vector3>();

/** Where a cloud's heart is: the position of its point of interest. */
export function cloudCentre(cloud: CloudDef): Vector3 {
  let centre = centres.get(cloud.id);
  if (!centre) {
    const poi = POIS.find((p) => p.id === cloud.id);
    if (!poi) throw new Error(`Cloud ${cloud.id} has no point of interest`);
    centre = new Vector3().fromArray(poi.pos);
    centres.set(cloud.id, centre);
  }
  return centre;
}

export function cloudById(id: string): CloudDef | undefined {
  return CLOUDS.find((c) => c.id === id);
}

/** How deep in a cloud a position is: 0 outside, rising smoothly to 1 in the thick of it. */
export function depthIn(cloud: CloudDef, position: Vector3): number {
  const distance = position.distanceTo(cloudCentre(cloud));
  if (distance >= cloud.radius) return 0;
  const t = Math.min(1, (cloud.radius - distance) / (cloud.radius * MURK.ramp));
  return t * t * (3 - 2 * t);
}

export interface Murk {
  cloud: CloudDef | null;
  depth: number;
}

/** The cloud a position is in, and how deep. Clouds do not overlap, so there is at most one. */
export function murkAt(position: Vector3, out: Murk = { cloud: null, depth: 0 }): Murk {
  out.cloud = null;
  out.depth = 0;
  for (const cloud of CLOUDS) {
    const depth = depthIn(cloud, position);
    if (depth > out.depth) {
      out.cloud = cloud;
      out.depth = depth;
    }
  }
  return out;
}

/** How far a ship can see and be seen at this depth. No limit outside a cloud. */
export function sightAt(depth: number): number {
  if (depth <= 0) return Infinity;
  return MURK.sightEdge + (MURK.sightDeep - MURK.sightEdge) * Math.min(1, depth);
}

export function fogAt(depth: number): number {
  return MURK.fog * Math.max(0, Math.min(1, depth));
}

export function hazeAt(depth: number): number {
  return MURK.haze * Math.max(0, Math.min(1, depth));
}

/**
 * Lightning in the gas. It only strikes where the gas is thick, more often the
 * deeper in, and each strike is a hard flash that flickers once or twice as
 * it dies.
 */
export class Lightning {
  /** How bright the cloud is lit right now, 0 to 1. */
  flash = 0;
  /** Which way the strike was, for whoever draws it. */
  readonly bearing = new Vector3(0, 1, 0);
  private timer: number;
  private flicker = 0;

  constructor(private readonly rng: Rng) {
    this.timer = rng.range(2, 6);
  }

  /** Advances the weather. Returns true in the frame a strike begins. */
  update(dt: number, depth: number): boolean {
    // The glow dies away fast; a flicker kicks it back up part of the way.
    this.flash *= Math.exp(-dt * 9);
    if (this.flash < 0.004) this.flash = 0;
    if (this.flicker > 0) {
      this.flicker -= dt;
      if (this.flicker <= 0) this.flash = Math.max(this.flash, 0.6);
    }
    if (depth < 0.2) return false;
    this.timer -= dt * depth;
    if (this.timer > 0) return false;
    this.timer = this.rng.range(MURK.strikeEvery[0], MURK.strikeEvery[1]);
    this.flash = 1;
    this.flicker = this.rng.chance(0.6) ? this.rng.range(0.09, 0.2) : 0;
    this.bearing.set(this.rng.gauss(), this.rng.gauss() * 0.6, this.rng.gauss()).normalize();
    return true;
  }

  /** Clears the sky, on leaving a cloud. */
  calm(): void {
    this.flash = 0;
    this.flicker = 0;
  }
}
