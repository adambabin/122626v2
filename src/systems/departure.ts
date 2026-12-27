import { Vector3 } from 'three';

/**
 * Leaving a station. For a few seconds the ship flies itself out of the bay
 * along the port's axis, watched from a fixed point beside its path, so the
 * pilot sees the ship and the station it is leaving before taking the
 * controls. Any touch or key ends it at once.
 *
 * These are the rules and the geometry; the game moves the ship and the
 * camera with them.
 */

export const DEPARTURE = {
  /** The whole sequence, in seconds. */
  seconds: 3.2,
  /** The ship sits at the port for this long before the clamps let go. */
  hold: 0.4,
  /** The ship is doing this share of its top speed when control is handed over: half throttle. */
  exit: 0.5,
  /** The camera sits this share of the way along the run, this far to one side and above. */
  eyeAlong: 0.5,
  eyeSide: 42,
  eyeUp: 13,
  /** A touch in the first moments is the one that pressed Launch, not a wish to skip. */
  guard: 0.35,
} as const;

const UP = new Vector3(0, 1, 0);
const side = new Vector3();

/** Smooth 0 to 1: the share of exit speed reached at `u` of the way through the run. */
function ease(u: number): number {
  const t = Math.max(0, Math.min(1, u));
  return t * t * (3 - 2 * t);
}

/** The integral of `ease` from 0 to `u`. */
function easeArea(u: number): number {
  const t = Math.max(0, Math.min(1, u));
  return t * t * t - (t * t * t * t) / 2;
}

/** How far the ship travels before control is handed over. */
export function runLength(exitSpeed: number): number {
  return exitSpeed * (DEPARTURE.seconds - DEPARTURE.hold) * easeArea(1);
}

export class Departure {
  /** Seconds since launch. */
  t = 0;
  /** Where the camera watches from. */
  readonly eye = new Vector3();
  private readonly origin = new Vector3();
  private readonly out = new Vector3();
  private skipped = false;

  /**
   * @param origin where the ship is parked
   * @param out unit vector out of the port
   * @param exitSpeed the speed to hand over at
   */
  constructor(origin: Vector3, out: Vector3, readonly exitSpeed: number) {
    this.origin.copy(origin);
    this.out.copy(out).normalize();
    // Beside the path and a little above it, level with the horizon the pilot knows.
    side.crossVectors(this.out, UP);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    this.eye
      .copy(this.origin)
      .addScaledVector(this.out, runLength(exitSpeed) * DEPARTURE.eyeAlong)
      .addScaledVector(side, DEPARTURE.eyeSide)
      .addScaledVector(UP, DEPARTURE.eyeUp);
  }

  /** How far through the run the ship is, 0 to 1 (0 while it is still held at the port). */
  private get run(): number {
    return (this.t - DEPARTURE.hold) / (DEPARTURE.seconds - DEPARTURE.hold);
  }

  /** The ship's speed now. */
  get speed(): number {
    return this.skipped ? this.exitSpeed : this.exitSpeed * ease(this.run);
  }

  /** How hard the engines are working, 0 to 1, for sound and glow. */
  get thrust(): number {
    return this.skipped ? DEPARTURE.exit : this.t < DEPARTURE.hold ? 0.15 : 0.35 + 0.65 * Math.sin(Math.PI * Math.max(0, Math.min(1, this.run)));
  }

  get done(): boolean {
    return this.skipped || this.t >= DEPARTURE.seconds;
  }

  /** May a touch end it yet? */
  get skippable(): boolean {
    return this.t >= DEPARTURE.guard;
  }

  /** Advances the clock. Returns true once control should be handed over. */
  update(dt: number): boolean {
    if (!this.skipped) this.t = Math.min(DEPARTURE.seconds, this.t + dt);
    return this.done;
  }

  /** Ends it now: the ship keeps its place and is given its exit speed. */
  skip(): void {
    this.skipped = true;
  }

  /** Writes where the ship is and how it is moving. */
  place(position: Vector3, velocity: Vector3): void {
    const travelled = this.exitSpeed * (DEPARTURE.seconds - DEPARTURE.hold) * easeArea(this.run);
    position.copy(this.origin).addScaledVector(this.out, travelled);
    velocity.copy(this.out).multiplyScalar(this.speed);
  }
}
