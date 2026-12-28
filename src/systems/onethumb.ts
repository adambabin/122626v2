/**
 * Flying with one thumb (the phone held upright).
 *
 * One thumb cannot hold a button and steer at the same moment, so on a tall
 * screen nothing is held: a tap on Boost is a burn that runs by itself, a tap
 * on Fire is a burst, and Brake stays on until it is tapped again. The thumb
 * goes straight back to steering.
 */

/** How long one tap on Boost burns for. */
export const BURN_SECONDS = 3;
/** How long one tap on Fire shoots for. */
export const BURST_SECONDS = 2;
/**
 * The guns open up by themselves when the nose is this close to a hostile's
 * aim point (radians), even with aim help off: closer than this a straight
 * shot is a hit at fighting range.
 */
export const AUTO_CONE = 0.06;
/** How far away a hostile can be and still be fired on without being asked. */
export const AUTO_REACH = 2600;

export class TapActions {
  /** Seconds of burn left. */
  burn = 0;
  /** Seconds of firing left. */
  burst = 0;
  /** Brake is on until tapped again. */
  braking = false;

  /** A tap on Boost starts a burn, or cuts one short. Boosting lets the brake go. */
  tapBoost(): void {
    this.burn = this.burn > 0 ? 0 : BURN_SECONDS;
    if (this.burn > 0) this.braking = false;
  }

  /** A tap on Fire starts a burst, or cuts one short. */
  tapFire(): void {
    this.burst = this.burst > 0 ? 0 : BURST_SECONDS;
  }

  /** A tap on Brake puts it on or takes it off. Braking ends a burn. */
  tapBrake(): void {
    this.braking = !this.braking;
    if (this.braking) this.burn = 0;
  }

  /** Setting a speed means the pilot wants to move: the brake comes off. */
  speedSet(): void {
    this.braking = false;
  }

  /** Everything off: the ship docked, a menu came up, or the phone was turned. */
  clear(): void {
    this.burn = 0;
    this.burst = 0;
    this.braking = false;
  }

  update(dt: number): void {
    this.burn = Math.max(0, this.burn - dt);
    this.burst = Math.max(0, this.burst - dt);
  }
}
