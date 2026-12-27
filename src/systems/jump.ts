import { Vector3 } from 'three';
import type { GateDef } from '../world/data';

/**
 * The jump between systems. A gate is a ring; a ship that flies through one
 * comes out of its twin, twelve million units away, going the same way at the
 * same speed. Nothing here draws anything: these are the rules, so they can
 * be tested without a screen.
 */

export const JUMP = {
  /** Seconds the screen takes to go white once a ship is through the ring. */
  spool: 0.55,
  /** The least time it stays white, however quickly the far side is ready. */
  hold: 0.35,
  /** Seconds the white takes to clear on the far side. */
  clear: 1.1,
  /** How far past the twin's ring a ship comes out, so it is plainly clear of it. */
  exit: 700,
  /** Seconds after a jump before a ring will take the ship again. */
  rest: 3,
  /** The fastest a ship leaves a gate, however fast it went in. */
  speed: 700,
  /** How close the nav computer brings a ship to a gate before handing over. */
  arrive: 1600,
  /** From how far off a gate is noticed and charted. */
  notice: 9000,
  /** The ring's frame: how far outside the opening its middle runs, and how thick it is. */
  frame: 54,
  tube: 44,
} as const;

const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpAxis = new Vector3();
const tmpPos = new Vector3();

/** How far a point is in front of (+) or behind (-) the plane of a gate's ring. */
function ahead(gate: GateDef, point: Vector3): number {
  return tmpA.copy(point).sub(tmpPos.fromArray(gate.pos)).dot(tmpAxis.fromArray(gate.axis));
}

/**
 * Whether a ship went through a gate's ring in moving from one point to the
 * next: its path has to cross the ring's plane inside the opening. Worked on
 * the whole step, so a ship cannot skip across it between two frames however
 * fast it is going.
 */
export function crossedGate(gate: GateDef, from: Vector3, to: Vector3): boolean {
  const d0 = ahead(gate, from);
  const d1 = ahead(gate, to);
  // Both ends on one side, or a step that lies in the plane: no crossing.
  if (d0 === d1 || (d0 > 0 && d1 > 0) || (d0 < 0 && d1 < 0)) return false;
  const t = d0 / (d0 - d1);
  const hit = tmpB.copy(from).lerp(to, t).sub(tmpPos.fromArray(gate.pos));
  const axis = tmpAxis.fromArray(gate.axis);
  hit.addScaledVector(axis, -hit.dot(axis));
  const reach = gate.radius + 4;
  return hit.lengthSq() <= reach * reach;
}

/**
 * Where a ship that has just crossed `gate` comes out of `twin`: as far off
 * the middle of the ring as it went in, and a little past it on the side it
 * was heading for. The two rings face the same way, so heading and velocity
 * carry over untouched.
 */
export function exitPoint(gate: GateDef, twin: GateDef, position: Vector3, velocity: Vector3, out: Vector3): Vector3 {
  const axis = tmpAxis.fromArray(gate.axis);
  const offset = tmpA.copy(position).sub(tmpPos.fromArray(gate.pos));
  offset.addScaledVector(axis, -offset.dot(axis));
  // Never put a ship out through the frame, however wide of the middle it scraped in.
  const most = twin.radius * 0.9;
  if (offset.lengthSq() > most * most) offset.setLength(most);
  const way = velocity.dot(axis) < 0 ? -1 : 1;
  return out.fromArray(twin.pos).add(offset).addScaledVector(axis, way * JUMP.exit);
}

/** The speed a ship leaves a gate at: what it went in with, short of the limit. */
export function exitSpeed(speed: number): number {
  return Math.min(speed, JUMP.speed);
}

/**
 * The nearest point of the ring's frame to a ship: the middle of the metal,
 * for bouncing off. Null when the ship is on the axis, where every point of
 * the frame is as near as every other and none is within reach.
 */
export function framePoint(gate: GateDef, position: Vector3, out: Vector3): Vector3 | null {
  const axis = tmpAxis.fromArray(gate.axis);
  const offset = tmpA.copy(position).sub(tmpPos.fromArray(gate.pos));
  offset.addScaledVector(axis, -offset.dot(axis));
  if (offset.lengthSq() < 1) return null;
  return out.fromArray(gate.pos).addScaledVector(offset.normalize(), gate.radius + JUMP.frame);
}

export type JumpStage = 'spool' | 'through' | 'clear';

/** What a jump asks of the game as it goes: move the ship across, or call it finished. */
export type JumpCue = 'cross' | 'done' | null;

/**
 * One jump, from the moment the ship is through the ring: the screen goes
 * white, the ship is moved while nothing can be seen, the white holds until
 * the far system is ready to be looked at, and then it clears.
 */
export class JumpRun {
  stage: JumpStage = 'spool';
  private t = 0;

  constructor(
    readonly from: GateDef,
    readonly to: GateDef,
  ) {}

  /** How white the screen is, 0 to 1. */
  get white(): number {
    if (this.stage === 'spool') return Math.min(1, this.t / JUMP.spool);
    if (this.stage === 'through') return 1;
    const left = 1 - this.t / JUMP.clear;
    return Math.max(0, left * left);
  }

  /** @param ready whether the far side has everything it needs to be drawn */
  update(dt: number, ready: boolean): JumpCue {
    this.t += dt;
    if (this.stage === 'spool') {
      if (this.t < JUMP.spool) return null;
      this.stage = 'through';
      this.t = 0;
      return 'cross';
    }
    if (this.stage === 'through') {
      if (!ready || this.t < JUMP.hold) return null;
      this.stage = 'clear';
      this.t = 0;
      return null;
    }
    return this.t >= JUMP.clear ? 'done' : null;
  }
}
