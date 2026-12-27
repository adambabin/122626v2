import { Vector3 } from 'three';
import { BODIES, bodyPosition, STARS, starAt, starPosition } from './data';

/** A massive sphere: the sun, a planet or a moon. */
export interface Sphere {
  id: string;
  name: string;
  center: Vector3;
  radius: number;
  isStar: boolean;
}

export const SPHERES: readonly Sphere[] = [
  ...STARS.map((star) => ({ id: star.id, name: star.name, center: starPosition(star).clone(), radius: star.radius, isStar: true })),
  ...BODIES.map((b) => ({ id: b.id, name: b.name, center: bodyPosition(b.id), radius: b.radius, isStar: false })),
];

const tmpA = new Vector3();
const tmpB = new Vector3();

export interface Nearest {
  sphere: Sphere;
  /** Distance from the point to the sphere's surface (negative when inside). */
  altitude: number;
}

const nearestResult: Nearest = { sphere: SPHERES[0]!, altitude: Infinity };

/** Closest massive body by surface distance. Returns a shared object — copy what you keep. */
export function nearestSphere(pos: Vector3): Nearest {
  let best = SPHERES[0]!;
  let bestAlt = Infinity;
  for (let i = 0; i < SPHERES.length; i++) {
    const s = SPHERES[i]!;
    const alt = pos.distanceTo(s.center) - s.radius;
    if (alt < bestAlt) {
      bestAlt = alt;
      best = s;
    }
  }
  nearestResult.sphere = best;
  nearestResult.altitude = bestAlt;
  return nearestResult;
}

/** True when the straight segment a→b passes through any body except `ignore`. */
export function segmentBlocked(a: Vector3, b: Vector3, ignore?: Sphere): boolean {
  const dir = tmpA.subVectors(b, a);
  const length = dir.length();
  if (length < 1e-6) return false;
  dir.multiplyScalar(1 / length);
  for (let i = 0; i < SPHERES.length; i++) {
    const s = SPHERES[i]!;
    if (s === ignore) continue;
    const toCenter = tmpB.subVectors(s.center, a);
    const along = toCenter.dot(dir);
    if (along <= 0 || along >= length) continue;
    const perpSq = toCenter.lengthSq() - along * along;
    if (perpSq < s.radius * s.radius) return true;
  }
  return false;
}

/**
 * How much direct sunlight reaches a point: 1 in the open, 0 deep in a
 * planet's shadow, with a soft penumbra. Used to dim ships during eclipses.
 */
export function sunlightAt(pos: Vector3): number {
  const toSun = tmpA.subVectors(starPosition(starAt(pos)), pos);
  const sunDistance = toSun.length();
  if (sunDistance < 1) return 1;
  toSun.multiplyScalar(1 / sunDistance);
  let light = 1;
  for (let i = 0; i < SPHERES.length; i++) {
    const s = SPHERES[i]!;
    if (s.isStar) continue;
    const toCenter = tmpB.subVectors(s.center, pos);
    const along = toCenter.dot(toSun);
    if (along <= 0 || along >= sunDistance) continue;
    const perp = Math.sqrt(Math.max(0, toCenter.lengthSq() - along * along));
    const edge = s.radius * 0.08 + along * 0.02;
    const t = (perp - (s.radius - edge)) / (2 * edge);
    light = Math.min(light, t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  }
  return light;
}

const tmpC = new Vector3();

/**
 * Nav-computer routing: where to point to get from `from` to `to` without
 * flying through a planet or the sun. Writes `to` itself when the way is
 * clear, otherwise a waypoint beside the first body in the way. Returns that
 * body, or null.
 */
export function routeAround(from: Vector3, to: Vector3, out: Vector3, clearance = 3): Sphere | null {
  const dir = tmpA.subVectors(to, from);
  const length = dir.length();
  if (length < 1e-6) {
    out.copy(to);
    return null;
  }
  dir.multiplyScalar(1 / length);
  let blocker: Sphere | null = null;
  let blockerAlong = Infinity;
  let blockerRadius = 0;
  for (let i = 0; i < SPHERES.length; i++) {
    const s = SPHERES[i]!;
    const toCenter = tmpB.subVectors(s.center, from);
    const along = toCenter.dot(dir);
    if (along <= 0 || along >= length) continue;
    // Stars get a wider berth: their heat reaches well beyond the surface.
    // Small moons get extra room too, so the cruise drive needn't crawl past them.
    const padded = s.isStar ? s.radius * clearance * 1.5 : Math.max(s.radius * clearance, s.radius + 6000);
    if (toCenter.lengthSq() - along * along < padded * padded && along < blockerAlong) {
      blocker = s;
      blockerAlong = along;
      blockerRadius = padded;
    }
  }
  if (!blocker) {
    out.copy(to);
    return null;
  }
  // Push the closest point of the path straight out from the body's centre.
  const closest = tmpB.copy(from).addScaledVector(dir, blockerAlong);
  const outward = tmpC.subVectors(closest, blocker.center);
  if (outward.lengthSq() < 1) {
    // Dead-centre hit: any direction square to the path will do.
    if (Math.abs(dir.y) < 0.9) outward.set(-dir.z, 0.3, dir.x);
    else outward.set(0, dir.z, -dir.y);
  }
  out.copy(blocker.center).addScaledVector(outward.normalize(), blockerRadius * 1.25);
  return blocker;
}
