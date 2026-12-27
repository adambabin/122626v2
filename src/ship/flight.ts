import { Quaternion, Vector3 } from 'three';
import { clamp, damp } from '../engine/rng';
import type { ShipStats } from './parts';

/**
 * Flight model. Pure simulation with no rendering or DOM dependencies, so the
 * handling can be unit-tested and reused for the player, NPCs and autopilot.
 *
 * Conventions: forward is -Z, up is +Y, right is +X (same as the camera).
 */

export interface FlightInput {
  /** +1 = nose up. */
  pitch: number;
  /** +1 = turn right. */
  yaw: number;
  /** +1 = roll right. */
  roll: number;
  /** 0..1 fraction of normal top speed. */
  throttle: number;
  boost: boolean;
  brake: boolean;
  /** Flight assist: the ship goes where it points. Off = Newtonian drift. */
  assist: boolean;
  /** Player wants the cruise drive engaged. */
  cruise: boolean;
}

export interface FlightEnv {
  /** Highest safe cruise speed here (falls near planets, stations and the nav target). */
  cruiseLimit: number;
  /** True when something prevents the cruise drive from engaging at all. */
  massLocked: boolean;
}

export const CRUISE_CHARGE_TIME = 1.4;
const BOOST_THRUST = 2.6;
const LATERAL_GRIP = 3.2;

const FORWARD = new Vector3(0, 0, -1);
const tmpAxis = new Vector3();
const tmpTarget = new Vector3();
const tmpLateral = new Vector3();
const tmpQuat = new Quaternion();

export class ShipState {
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  readonly quaternion = new Quaternion();
  /** Body-frame turn rates: x = pitch up, y = yaw left, z = roll left (rad/s). */
  readonly angular = new Vector3();
  /** Unit vector the nose points along (derived each step). */
  readonly forward = new Vector3(0, 0, -1);
  speed = 0;
  /** 0..1 spool-up of the cruise drive; cruising when it reaches 1. */
  cruiseCharge = 0;
  cruising = false;
  boosting = false;

  copy(other: ShipState): this {
    this.position.copy(other.position);
    this.velocity.copy(other.velocity);
    this.quaternion.copy(other.quaternion);
    this.angular.copy(other.angular);
    this.forward.copy(other.forward);
    this.speed = other.speed;
    this.cruiseCharge = other.cruiseCharge;
    this.cruising = other.cruising;
    this.boosting = other.boosting;
    return this;
  }

  /** Drops out of cruise immediately (collision, damage, docking). */
  dropCruise(): void {
    this.cruiseCharge = 0;
    this.cruising = false;
  }
}

export function stepFlight(state: ShipState, input: FlightInput, stats: ShipStats, env: FlightEnv, dt: number): void {
  // --- Cruise drive spool ------------------------------------------------
  if (input.cruise && !env.massLocked && !input.brake) {
    state.cruiseCharge = Math.min(1, state.cruiseCharge + dt / CRUISE_CHARGE_TIME);
  } else {
    state.cruiseCharge = Math.max(0, state.cruiseCharge - dt * 2.5);
  }
  state.cruising = state.cruiseCharge >= 1;

  // --- Rotation ----------------------------------------------------------
  // Cruise trades agility for speed so a twitch of the thumb at 30 km/s
  // doesn't throw the ship across the system.
  const agility = state.cruising ? 0.4 : 1;
  tmpTarget.set(
    clamp(input.pitch, -1, 1) * stats.pitchRate * agility,
    -clamp(input.yaw, -1, 1) * stats.yawRate * agility,
    -clamp(input.roll, -1, 1) * stats.rollRate * agility,
  );
  state.angular.lerp(tmpTarget, damp(input.assist ? 8 : 4.5, dt));
  const turn = state.angular.length() * dt;
  if (turn > 1e-7) {
    tmpAxis.copy(state.angular).normalize();
    state.quaternion.multiply(tmpQuat.setFromAxisAngle(tmpAxis, turn)).normalize();
  }
  const forward = state.forward.copy(FORWARD).applyQuaternion(state.quaternion);

  // --- Translation -------------------------------------------------------
  const velocity = state.velocity;
  state.boosting = false;
  if (state.cruising) {
    // Velocity is slaved to the nose; speed chases the local safe limit,
    // spooling up gently and shedding speed quickly when a limit approaches.
    const target = Math.max(stats.maxSpeed, Math.min(stats.cruiseSpeed, env.cruiseLimit));
    let v = velocity.dot(forward);
    v += (target - v) * damp(v < target ? 0.85 : 3.2, dt);
    velocity.copy(forward).multiplyScalar(v);
  } else if (input.assist) {
    const boosting = input.boost && !input.brake;
    state.boosting = boosting;
    const targetSpeed = input.brake ? 0 : boosting ? stats.boostSpeed : clamp(input.throttle, 0, 1) * stats.maxSpeed;
    let vf = velocity.dot(forward);
    tmpLateral.copy(velocity).addScaledVector(forward, -vf);
    tmpLateral.multiplyScalar(Math.exp(-LATERAL_GRIP * dt));
    if (vf < targetSpeed) {
      vf = Math.min(targetSpeed, vf + stats.accel * (boosting ? BOOST_THRUST : 1) * dt);
    } else {
      // Leaving cruise leaves the ship far above normal speed: bleed that
      // off exponentially, then finish with ordinary retro-thrust.
      const overspeed = vf - Math.max(targetSpeed, stats.boostSpeed);
      if (overspeed > 0) vf -= overspeed * damp(2.8, dt);
      vf = Math.max(targetSpeed, vf - stats.accel * (input.brake ? 3 : 1.5) * dt);
    }
    velocity.copy(forward).multiplyScalar(vf).add(tmpLateral);
  } else {
    // Newtonian: thrust adds velocity, nothing takes it away but you.
    const boosting = input.boost && !input.brake;
    state.boosting = boosting;
    const thrust = boosting ? stats.accel * BOOST_THRUST : stats.accel * clamp(input.throttle, 0, 1);
    velocity.addScaledVector(forward, thrust * dt);
    const speed = velocity.length();
    if (input.brake && speed > 0) {
      const cut = Math.min(speed, stats.accel * 2.2 * dt);
      velocity.multiplyScalar((speed - cut) / speed);
    }
    const cap = stats.boostSpeed * 1.6;
    const now = velocity.length();
    if (now > cap) velocity.multiplyScalar((cap + (now - cap) * Math.exp(-2.8 * dt)) / now);
  }

  state.position.addScaledVector(velocity, dt);
  state.speed = velocity.length();
}

/**
 * Steering toward a world-space point, used by the autopilot and by NPC
 * pilots. Writes pitch/yaw into `out` and returns the angle off-target (rad).
 */
export function steerToward(state: ShipState, target: Vector3, out: { pitch: number; yaw: number }, gain = 2.2): number {
  // Direction to the target expressed in the ship's own frame.
  tmpTarget.subVectors(target, state.position);
  const distance = tmpTarget.length();
  if (distance < 1e-6) {
    out.pitch = 0;
    out.yaw = 0;
    return 0;
  }
  tmpTarget.multiplyScalar(1 / distance).applyQuaternion(tmpQuat.copy(state.quaternion).invert());
  // In ship space the nose is -Z: +X error means the target is to the right,
  // +Y error means it is above.
  const angle = Math.acos(clamp(-tmpTarget.z, -1, 1));
  const behind = tmpTarget.z > 0;
  const yawError = behind && Math.abs(tmpTarget.x) < 0.05 ? 1 : tmpTarget.x;
  out.yaw = clamp(yawError * gain + (behind ? Math.sign(yawError) : 0), -1, 1);
  out.pitch = clamp(tmpTarget.y * gain, -1, 1);
  return angle;
}

/** Elastic-ish bounce off a surface with outward normal `normal`. Returns the impact speed. */
export function bounce(state: ShipState, normal: Vector3, restitution = 0.35): number {
  const into = -state.velocity.dot(normal);
  if (into <= 0) return 0;
  state.velocity.addScaledVector(normal, into * (1 + restitution));
  state.speed = state.velocity.length();
  return into;
}
