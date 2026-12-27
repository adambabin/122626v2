import { Vector3 } from 'three';

/**
 * The pirates' carrier: the one set-piece fight in the system.
 *
 * Every few wanted pirates brought down, the pirates send their carrier out
 * to one of their haunts. She is nothing like the raiders: slow, long,
 * plated everywhere but the engines, ringed with turrets and full of
 * fighters. The fight goes in three stages, by how much hull she has left:
 *
 *  - guns: turrets and missiles, and a pair of raiders launched now and then;
 *  - scramble: every fighter she has left goes out at once;
 *  - run: she turns away and spins up her drive. If the count runs out she
 *    is gone, with nothing paid, and will be back.
 *
 * Rules and bookkeeping only: the ship herself is an enemy class like any
 * other (systems/factions.ts), flown by the combat system.
 */

export const CARRIER = {
  /** Wanted pirates brought down for each carrier that comes out. */
  every: 3,
  haunts: ['blackwake', 'trojans', 'shards-b', 'shards-a'],
  names: ['Long Debt', "Widow's Share", 'Cold Harbour', 'Last Tithe', 'Patient Knife'],
  prize: 12_000,
  prizeStep: 4_000,
  prizeMax: 28_000,
  /** Hull left when she launches everything, and when she runs. */
  scramble: 0.6,
  run: 0.25,
  /** Fighters she may have out beyond her usual few, once she scrambles. */
  scrambleExtra: 2,
  /** Seconds from turning away to being gone, and when the count is called. */
  jump: 70,
  calls: [60, 30, 10],
  /** Raiders flying with her when she is found. */
  escorts: 2,
  /** Seconds before she is back at her haunt after getting away, or after the pilot does. */
  back: 180,
  /** How close to her haunt the pilot has to come to find her. */
  range: 6000,
} as const;

export interface CarrierDef {
  /** How many have been destroyed before this one. */
  index: number;
  name: string;
  /** Nav point she lies off: always pirate ground. */
  haunt: string;
  prize: number;
  /** How hard she and her fighters are, 0–3. */
  tier: number;
}

export function carrierAt(index: number): CarrierDef {
  const i = Math.max(0, Math.floor(index));
  return {
    index: i,
    name: CARRIER.names[i % CARRIER.names.length]!,
    haunt: CARRIER.haunts[i % CARRIER.haunts.length]!,
    prize: Math.min(CARRIER.prizeMax, CARRIER.prize + CARRIER.prizeStep * i),
    tier: Math.min(3, i),
  };
}

/** Wanted pirates still to bring down before the next carrier comes out; 0 when she is out now. */
export function wantedUntilCarrier(wantedTaken: number, carriersDown: number): number {
  return Math.max(0, CARRIER.every * (Math.max(0, carriersDown) + 1) - Math.max(0, wantedTaken));
}

/** The carrier that is out now, or null if the pirates have not been stung enough yet. */
export function carrierDue(wantedTaken: number, carriersDown: number): CarrierDef | null {
  return wantedUntilCarrier(wantedTaken, carriersDown) === 0 ? carrierAt(carriersDown) : null;
}

const PREFIX = 'carrier:';

/** The tag a carrier carries, so her destruction can be told from a wanted pirate's or a contract's. */
export function carrierTag(index: number): string {
  return `${PREFIX}${index}`;
}

/** The carrier's number from a tag, or −1 when the tag is not a carrier's. */
export function carrierIndex(tag: string): number {
  if (!tag.startsWith(PREFIX)) return -1;
  const index = Number(tag.slice(PREFIX.length));
  return Number.isInteger(index) && index >= 0 ? index : -1;
}

export type CarrierStage = 'guns' | 'scramble' | 'run';

/** The stage of the fight for a given share of hull left. */
export function stageAt(health: number): CarrierStage {
  return health <= CARRIER.run ? 'run' : health <= CARRIER.scramble ? 'scramble' : 'guns';
}

export type CarrierCue =
  /** Every fighter she has is going out. */
  | { kind: 'scramble' }
  /** She has turned away: so many seconds until she jumps. */
  | { kind: 'run'; seconds: number }
  /** The count, called at set marks. */
  | { kind: 'count'; seconds: number }
  /** Out of time: she has jumped. */
  | { kind: 'gone' };

const ORDER: readonly CarrierStage[] = ['guns', 'scramble', 'run'];

/** One meeting with a carrier, from finding her to her end or her escape. */
export class CarrierFight {
  stage: CarrierStage = 'guns';
  /** Seconds until she jumps; −1 until she runs. */
  jumpIn = -1;
  gone = false;

  constructor(readonly def: CarrierDef) {}

  /**
   * @param health her hull, 0–1
   * @returns what has just happened, in order
   */
  update(dt: number, health: number): CarrierCue[] {
    const cues: CarrierCue[] = [];
    if (this.gone) return cues;
    const now = stageAt(health);
    // Stages only go one way, and a hard hit can take her through two at once.
    while (ORDER.indexOf(this.stage) < ORDER.indexOf(now)) {
      this.stage = ORDER[ORDER.indexOf(this.stage) + 1]!;
      if (this.stage === 'scramble') cues.push({ kind: 'scramble' });
      else {
        this.jumpIn = CARRIER.jump;
        cues.push({ kind: 'run', seconds: CARRIER.jump });
      }
    }
    if (this.stage === 'run' && dt > 0) {
      const before = this.jumpIn;
      this.jumpIn = Math.max(0, before - dt);
      for (const mark of CARRIER.calls) if (before > mark && this.jumpIn <= mark) cues.push({ kind: 'count', seconds: mark });
      if (this.jumpIn <= 0) {
        this.gone = true;
        cues.push({ kind: 'gone' });
      }
    }
    return cues;
  }
}

const d1 = new Vector3();
const d2 = new Vector3();
const r = new Vector3();

/**
 * The closest the segment p0→p1 comes to the segment q0→q1, squared.
 * A long ship is hit along her keel, not as one great ball.
 * @param onQ if given, receives the point on q0→q1 nearest the other segment
 */
export function segmentDistanceSq(p0: Vector3, p1: Vector3, q0: Vector3, q1: Vector3, onQ?: Vector3): number {
  d1.subVectors(p1, p0);
  d2.subVectors(q1, q0);
  r.subVectors(p0, q0);
  const a = d1.lengthSq();
  const e = d2.lengthSq();
  const f = d2.dot(r);
  let s = 0;
  let t = 0;
  if (a <= 1e-9 && e <= 1e-9) {
    // Two points.
  } else if (a <= 1e-9) {
    t = Math.min(1, Math.max(0, f / e));
  } else {
    const c = d1.dot(r);
    if (e <= 1e-9) {
      s = Math.min(1, Math.max(0, -c / a));
    } else {
      const b = d1.dot(d2);
      const denom = a * e - b * b;
      s = denom > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.min(1, Math.max(0, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.min(1, Math.max(0, (b - c) / a));
      }
    }
  }
  const qx = q0.x + d2.x * t;
  const qy = q0.y + d2.y * t;
  const qz = q0.z + d2.z * t;
  onQ?.set(qx, qy, qz);
  const dx = p0.x + d1.x * s - qx;
  const dy = p0.y + d1.y * s - qy;
  const dz = p0.z + d1.z * s - qz;
  return dx * dx + dy * dy + dz * dz;
}
