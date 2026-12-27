import { Quaternion, Vector3 } from 'three';
import type { ShipState } from '../ship/flight';

/**
 * Docking. The pilot only has to get near a station and ask: the approach
 * computer flies the rest, round the station if the port is on the far side,
 * down the lit corridor and in.
 */

/** How far beyond a station's own radius the Dock control is offered. */
export const DOCK_RANGE = 4000;
/** Stations will not open the port with hostiles this close. */
export const DOCK_HOSTILE_RANGE = 2500;
/** Touching the station slower than this is taken as arriving, not crashing. */
export const DOCK_CONTACT_SPEED = 320;
/** The parking spot sits this far outside the station's radius, on the port axis. */
export const HANGAR_OFFSET = 150;
/** The approach corridor is entered this far out. */
export const GATE_OFFSET = 900;
/** The approach computer gives up and docks anyway after this long, whatever has happened. */
export const APPROACH_TIMEOUT = 12;

const TOP_SPEED = 950;
const ARRIVE_WITHIN = 45;

export type DockRefusal = 'far' | 'cruising' | 'hostiles' | 'racing';

/** Why the Dock control is not on offer here, or null if it is. */
export function dockRefusal(distance: number, stationRadius: number, cruising: boolean, hostileRange: number, racing: boolean): DockRefusal | null {
  if (distance > stationRadius + DOCK_RANGE) return 'far';
  if (racing) return 'racing';
  if (cruising) return 'cruising';
  if (hostileRange < DOCK_HOSTILE_RANGE) return 'hostiles';
  return null;
}

/** Where a docked ship sits: just outside the port. */
export function hangarPoint(centre: Vector3, out: Vector3, radius: number, target: Vector3): Vector3 {
  return target.copy(centre).addScaledVector(out, radius + HANGAR_OFFSET);
}

const FORWARD = new Vector3(0, 0, -1);
const hangar = new Vector3();
const gate = new Vector3();
const goal = new Vector3();
const want = new Vector3();
const rel = new Vector3();
const closest = new Vector3();
const side = new Vector3();
const axis = new Vector3();
const turn = new Quaternion();

/** Turns unit vector `from` toward unit vector `to` by at most `maxAngle`, in place. */
function turnToward(from: Vector3, to: Vector3, maxAngle: number): Vector3 {
  const angle = from.angleTo(to);
  if (angle <= maxAngle || angle < 1e-5) return from.copy(to);
  axis.crossVectors(from, to);
  // Dead astern: any axis square to the heading will do.
  if (axis.lengthSq() < 1e-10) axis.set(from.y, from.z, from.x).cross(from);
  return from.applyAxisAngle(axis.normalize(), maxAngle).normalize();
}

/**
 * The point the approach computer is steering for right now. Outside the
 * corridor it makes for the gate, keeping clear of the station itself; inside
 * it, for the hangar.
 */
export function approachGoal(position: Vector3, centre: Vector3, out: Vector3, radius: number, target: Vector3): { final: boolean } {
  hangarPoint(centre, out, radius, hangar);
  gate.copy(centre).addScaledVector(out, radius + GATE_OFFSET);
  rel.subVectors(position, centre);
  const along = rel.dot(out);
  const lateral = Math.sqrt(Math.max(0, rel.lengthSq() - along * along));
  // The corridor is a cone opening outward from the port.
  const inCorridor = along > radius + HANGAR_OFFSET * 0.5 && lateral < Math.max(40, (along - radius) * 0.45);
  target.copy(inCorridor ? hangar : gate);
  if (inCorridor) return { final: true };

  // Would a straight run to the gate clip the station? Then aim past its edge.
  // Habitat wheels and solar wings reach well beyond the nominal radius.
  const keepOut = radius * 1.7 + 80;
  want.subVectors(target, position);
  const length = want.length();
  if (length > 1) {
    want.multiplyScalar(1 / length);
    const t = Math.min(length, Math.max(0, -rel.dot(want)));
    closest.copy(position).addScaledVector(want, t);
    side.subVectors(closest, centre);
    const miss = side.length();
    if (miss < keepOut && t > 0) {
      // Straight through the middle: go over whichever side the port is nearer.
      if (miss < 1) side.copy(out).addScaledVector(want, -out.dot(want));
      if (side.lengthSq() < 1e-6) side.set(want.y, want.z, want.x).cross(want);
      target.copy(centre).addScaledVector(side.normalize(), keepOut + 260);
    }
  }
  return { final: false };
}

/**
 * One step of the docking approach. Moves the ship (it is not under the
 * pilot's hand) and returns true once it is at the port.
 *
 * @param out unit vector from the station's centre out through its port
 */
export function stepApproach(state: ShipState, centre: Vector3, out: Vector3, radius: number, dt: number): boolean {
  const { final } = approachGoal(state.position, centre, out, radius, goal);
  want.subVectors(goal, state.position);
  const distance = want.length();
  if (final && distance < ARRIVE_WITHIN) {
    // At the door: stop, and square up to it before going in.
    state.velocity.multiplyScalar(Math.max(0, 1 - dt * 6));
    state.speed = state.velocity.length();
    state.position.addScaledVector(state.velocity, dt);
    side.copy(out).negate();
    pointNose(state, side, dt * 3.2);
    return state.forward.dot(side) > 0.92;
  }
  want.multiplyScalar(1 / Math.max(distance, 1e-6));

  // Brisk in the open, gentle at the door. Slow enough round a waypoint to make the turn.
  const remaining = final ? distance : distance + (GATE_OFFSET - HANGAR_OFFSET);
  const wanted = Math.min(TOP_SPEED, 55 + remaining * 1.3);
  const speed = state.speed + Math.max(-1400 * dt, Math.min(700 * dt, wanted - state.speed));

  // Bring the velocity round to the heading wanted, then the nose round to the velocity.
  if (state.speed > 1) side.copy(state.velocity).multiplyScalar(1 / state.speed);
  else side.copy(state.forward);
  turnToward(side, want, dt * (2.4 + 600 / Math.max(distance, 120)));
  state.velocity.copy(side).multiplyScalar(speed);
  state.speed = speed;
  state.position.addScaledVector(state.velocity, dt);

  pointNose(state, side, dt * 3.2);
  return false;
}

/** Swings the nose toward `direction` by at most `maxAngle`, keeping the ship's roll. */
function pointNose(state: ShipState, direction: Vector3, maxAngle: number): void {
  const before = closest.copy(state.forward);
  turnToward(state.forward, direction, maxAngle);
  turn.setFromUnitVectors(before, state.forward);
  state.quaternion.premultiply(turn).normalize();
  // Keep the derived nose vector exactly in step with the orientation.
  state.forward.copy(FORWARD).applyQuaternion(state.quaternion);
  state.angular.set(0, 0, 0);
  state.boosting = false;
}
