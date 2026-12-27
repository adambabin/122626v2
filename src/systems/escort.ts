import { Vector3 } from 'three';

/**
 * Escort runs. A shuttle waits at the edge of a station's approach lanes,
 * just outside the range in which nobody dares attack. When the pilot comes
 * alongside it gets under way for its jump point, raiders come for it twice
 * on the way, and it pays if it gets there.
 *
 * This is the whole state machine. The game moves the shuttle, spawns the
 * raiders and draws it all, so the rules can be tested without a screen.
 */

export const ESCORT = {
  /** How far from the station the shuttle waits: just past the safe range. */
  meet: 9000,
  /** How far it flies from there before it can jump. */
  run: 6000,
  speed: 185,
  /** The pilot must come this close, out of cruise, for it to get under way. */
  start: 1600,
  /**
   * Enough that a first pass costs about an eighth of it, and two raiders left alone take
   * most of a minute; little enough that ignoring them loses the shuttle before the jump.
   */
  hull: 640,
  /** How far down the lane ahead of the shuttle the raiders arrive: a few seconds out of range. */
  ahead: 3600,
  /** Where along the run the raiders come, and how many. */
  waves: [
    { at: 0.1, ships: 2 },
    { at: 0.55, ships: 2 },
  ],
  /** Kills after which each wave brings one more. */
  veteran: 10,
  /** Arrive with at least this much hull and the contract pays the bonus. */
  bonusAbove: 0.7,
  bonus: 0.25,
} as const;

export type EscortStage = 'waiting' | 'under-way' | 'away' | 'lost';

export type EscortOutcome = { type: 'none' } | { type: 'started' } | { type: 'ambush'; ships: number; wave: number } | { type: 'away'; hull: number };

const NONE: EscortOutcome = { type: 'none' };

/** Raiders in a wave, for a pilot with this many kills. */
export function waveShips(wave: number, kills: number): number {
  const def = ESCORT.waves[wave];
  if (!def) return 0;
  return def.ships + (kills >= ESCORT.veteran ? 1 : 0);
}

export class EscortRun {
  stage: EscortStage = 'waiting';
  /** Distance flown along the run. */
  flown = 0;
  hull: number = ESCORT.hull;
  /** Index of the next wave to come. */
  wave = 0;
  /** Seconds since the shuttle was last hit. */
  sinceHit = 99;

  constructor(
    readonly missionId: string,
    /** The shuttle's name. */
    readonly name: string,
  ) {}

  /** 0 at the meeting point, 1 at the jump point. */
  get progress(): number {
    return Math.min(1, this.flown / ESCORT.run);
  }

  /** 0 to 1. */
  get hullLeft(): number {
    return Math.max(0, this.hull / ESCORT.hull);
  }

  get underFire(): boolean {
    return this.stage === 'under-way' && this.sinceHit < 4;
  }

  /**
   * Advances the run.
   * @param pilotDistance from the pilot's ship to the shuttle
   * @param kills the pilot's kills so far, which decide how many raiders come
   */
  update(dt: number, pilotDistance: number, pilotCruising: boolean, kills: number): EscortOutcome {
    this.sinceHit += dt;
    if (this.stage === 'waiting') {
      if (pilotDistance > ESCORT.start || pilotCruising) return NONE;
      this.stage = 'under-way';
      return { type: 'started' };
    }
    if (this.stage !== 'under-way') return NONE;
    this.flown += ESCORT.speed * dt;
    const next = ESCORT.waves[this.wave];
    if (next && this.progress >= next.at) {
      const wave = this.wave++;
      return { type: 'ambush', ships: waveShips(wave, kills), wave };
    }
    if (this.flown >= ESCORT.run) {
      this.stage = 'away';
      return { type: 'away', hull: this.hullLeft };
    }
    return NONE;
  }

  /** The shuttle takes a hit. Returns true if that was the end of it. */
  hit(damage: number): boolean {
    if (this.stage !== 'under-way' || !(damage > 0)) return false;
    this.sinceHit = 0;
    this.hull -= damage;
    if (this.hull > 0) return false;
    this.hull = 0;
    this.stage = 'lost';
    return true;
  }
}

/** What an escort pays for a shuttle that got away with this much hull, to the nearest 10. */
export function escortPay(reward: number, hullLeft: number): number {
  return Math.round((reward * (hullLeft >= ESCORT.bonusAbove ? 1 + ESCORT.bonus : 1)) / 10) * 10;
}

const side = new Vector3();
const probe = new Vector3();
const far = new Vector3();

/**
 * The lane the shuttle flies: from the station towards where it is going,
 * swung aside if a planet is in the way. Writes a unit vector to `out`.
 * @param blocked true if the straight line between two points passes through a body
 */
export function escortLane(from: Vector3, toward: Vector3, blocked: (a: Vector3, b: Vector3) => boolean, out: Vector3): Vector3 {
  out.subVectors(toward, from);
  if (out.lengthSq() < 1) out.set(1, 0, 0);
  out.normalize();
  const straight = probe.copy(out);
  // A horizontal direction square to the lane, to swing about.
  side.set(-straight.z, 0, straight.x);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  const reach = ESCORT.meet + ESCORT.run;
  for (const swing of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.4, -2.4]) {
    out.copy(straight).multiplyScalar(Math.cos(swing)).addScaledVector(side, Math.sin(swing)).normalize();
    far.copy(from).addScaledVector(out, reach);
    if (!blocked(from, far)) return out;
  }
  return out.copy(straight);
}

/** Where the shuttle waits. */
export function escortMeet(from: Vector3, lane: Vector3, out: Vector3): Vector3 {
  return out.copy(from).addScaledVector(lane, ESCORT.meet);
}
