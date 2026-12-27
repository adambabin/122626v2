import { Vector4, type Vector3 } from 'three';
import type { Rng } from '../engine/rng';

/**
 * Lightning in a planet's cloud tops, seen from orbit as brief blooms of light
 * on the night side. Strikes land on the part of the globe the pilot can see,
 * so a storm is something watched rather than something happening elsewhere.
 *
 * This is the scheduling and the geometry; the planet shader draws the light.
 */

export const STORM = {
  /** Flashes alive at once. The shader loops over exactly this many. */
  slots: 3,
  /** A strike is one to four strokes down the same channel. */
  strokes: [1, 4],
  /** Seconds between strokes. */
  gap: [0.04, 0.11],
  /** Each stroke fades at this rate (1/s). */
  fade: 11,
  /** How big the lit patch of cloud is, in map units (1 = pole to pole). */
  size: [0.002, 0.0055],
  /** Nothing is scheduled further out than this many radii from the surface. */
  reach: 6,
  /** Strikes keep this far from the poles of the map, where it pinches. */
  polar: 0.07,
  /** The widest patch of globe strikes are spread over, in radians from the point below the pilot. */
  spread: 0.75,
} as const;

/**
 * Where a direction from the body's centre lands on its surface map.
 * Matches the sphere the planets are drawn on: u runs east round the equator, v from the south pole (0) to the north (1).
 * @param local unit direction in the body's own frame
 */
export function surfaceUv(local: Vector3, out: { u: number; v: number }): { u: number; v: number } {
  const u = Math.atan2(local.z, -local.x) / (Math.PI * 2);
  out.u = u - Math.floor(u);
  out.v = 1 - Math.acos(Math.max(-1, Math.min(1, local.y))) / Math.PI;
  return out;
}

/** How far round the globe the pilot can see from this far out: the angle from the point below them to the horizon. */
export function horizonAngle(radius: number, distance: number): number {
  if (distance <= radius) return 0;
  return Math.acos(radius / distance);
}

interface Slot {
  /** Strokes still to come, and seconds until the next. */
  left: number;
  wait: number;
  peak: number;
}

export class StormLights {
  /** One per slot: x, y = place on the map; z = brightness now (0 to 1); w = size. */
  readonly flashes: Vector4[] = [];
  private readonly slots: Slot[] = [];
  private timer: number;

  /** @param rate strikes a second while the pilot is near enough to see them */
  constructor(
    readonly rate: number,
    private readonly rng: Rng,
  ) {
    for (let i = 0; i < STORM.slots; i++) {
      this.flashes.push(new Vector4(0.5, 0.5, 0, STORM.size[0]));
      this.slots.push({ left: 0, wait: 0, peak: 0 });
    }
    this.timer = this.next();
  }

  private next(): number {
    // Storms come in clusters: mostly short waits, now and then a long one.
    return (-Math.log(1 - this.rng.next() * 0.999) / Math.max(this.rate, 0.001)) * 0.9 + 0.05;
  }

  /** True while any flash is still showing. */
  get lit(): boolean {
    return this.flashes.some((flash) => flash.z > 0.002);
  }

  /**
   * @param u,v the point on the map below the pilot
   * @param horizon how far round the globe they can see, in radians
   * @param near whether the pilot is close enough for any of this to be seen
   * @returns how many strikes began
   */
  update(dt: number, u: number, v: number, horizon: number, near: boolean): number {
    let begun = 0;
    for (let i = 0; i < STORM.slots; i++) {
      const flash = this.flashes[i]!;
      const slot = this.slots[i]!;
      flash.z *= Math.exp(-STORM.fade * dt);
      if (flash.z < 0.002) flash.z = 0;
      if (slot.left > 0) {
        slot.wait -= dt;
        if (slot.wait <= 0) {
          slot.left--;
          slot.wait = this.rng.range(STORM.gap[0], STORM.gap[1]);
          flash.z = slot.peak * this.rng.range(0.55, 1);
        }
      }
    }
    if (!near) {
      // Out of sight: nothing new starts, and the clock waits, so arriving does not set off a backlog.
      return 0;
    }
    this.timer -= dt;
    while (this.timer <= 0) {
      this.timer += this.next();
      // The slot that has gone darkest, and is not in the middle of a strike.
      let free = -1;
      for (let i = 0; i < STORM.slots; i++) {
        if (this.slots[i]!.left > 0) continue;
        if (free < 0 || this.flashes[i]!.z < this.flashes[free]!.z) free = i;
      }
      if (free < 0) break;
      const flash = this.flashes[free]!;
      const slot = this.slots[free]!;
      // Somewhere in the patch of globe in view, evenly over its area.
      const reach = Math.min(horizon * 0.9, STORM.spread);
      const away = reach * Math.sqrt(this.rng.next());
      const bearing = this.rng.range(0, Math.PI * 2);
      const lat = (v - 0.5) * Math.PI + away * Math.cos(bearing);
      const cosLat = Math.max(0.2, Math.cos((v - 0.5) * Math.PI));
      const lon = u + (away * Math.sin(bearing)) / (Math.PI * 2 * cosLat);
      flash.x = lon - Math.floor(lon);
      flash.y = Math.max(STORM.polar, Math.min(1 - STORM.polar, lat / Math.PI + 0.5));
      flash.w = this.rng.range(STORM.size[0], STORM.size[1]);
      slot.peak = this.rng.range(0.55, 1);
      slot.left = Math.floor(this.rng.range(STORM.strokes[0], STORM.strokes[1] + 0.999)) - 1;
      slot.wait = this.rng.range(STORM.gap[0], STORM.gap[1]);
      flash.z = slot.peak;
      begun++;
    }
    return begun;
  }
}
