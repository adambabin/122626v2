import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { bounce, CRUISE_CHARGE_TIME, ShipState, steerToward, stepFlight, type FlightEnv, type FlightInput } from '../src/ship/flight';
import { computeStats, DEFAULT_SHIP, noUpgrades } from '../src/ship/parts';

const stats = computeStats(DEFAULT_SHIP, noUpgrades());
const OPEN: FlightEnv = { cruiseLimit: Infinity, massLocked: false };
const DT = 1 / 60;

function input(overrides: Partial<FlightInput> = {}): FlightInput {
  return { pitch: 0, yaw: 0, roll: 0, throttle: 0, boost: false, brake: false, assist: true, cruise: false, ...overrides };
}

function run(state: ShipState, control: FlightInput, seconds: number, env: FlightEnv = OPEN, dt = DT): void {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) stepFlight(state, control, stats, env, dt);
}

function finite(state: ShipState): boolean {
  return [...state.position.toArray(), ...state.velocity.toArray(), ...state.quaternion.toArray(), ...state.angular.toArray(), ...state.forward.toArray(), state.speed, state.cruiseCharge].every(Number.isFinite);
}

/** The ship's local up axis in world space. */
function upOf(state: ShipState): Vector3 {
  return new Vector3(0, 1, 0).applyQuaternion(state.quaternion);
}

describe('stepFlight with flight assist', () => {
  it('starts at rest pointing down -Z', () => {
    const state = new ShipState();
    expect(state.forward.toArray()).toEqual([0, 0, -1]);
    expect(state.speed).toBe(0);
    expect(state.cruising).toBe(false);
  });

  it('accelerates to top speed at full throttle and holds it', () => {
    const state = new ShipState();
    run(state, input({ throttle: 1 }), 10);
    expect(state.speed).toBeCloseTo(stats.maxSpeed, 6);
    expect(state.velocity.z).toBeCloseTo(-stats.maxSpeed, 6);
    expect(state.position.z).toBeLessThan(-1000);
    expect(Math.abs(state.position.x) + Math.abs(state.position.y)).toBeLessThan(1e-6);
  });

  it('settles on the throttle fraction of top speed', () => {
    const state = new ShipState();
    run(state, input({ throttle: 0.5 }), 10);
    expect(state.speed).toBeCloseTo(stats.maxSpeed * 0.5, 6);
    run(state, input({ throttle: 0.2 }), 10);
    expect(state.speed).toBeCloseTo(stats.maxSpeed * 0.2, 6);
  });

  it('treats out-of-range throttle as 0..1', () => {
    const state = new ShipState();
    run(state, input({ throttle: 7 }), 10);
    expect(state.speed).toBeCloseTo(stats.maxSpeed, 6);
    run(state, input({ throttle: -3 }), 10);
    expect(state.speed).toBeCloseTo(0, 6);
  });

  it('reaches boost speed while boosting, and reports it', () => {
    const state = new ShipState();
    run(state, input({ throttle: 0.3, boost: true }), 8);
    expect(state.boosting).toBe(true);
    expect(state.speed).toBeCloseTo(stats.boostSpeed, 6);
    expect(stats.boostSpeed).toBeGreaterThan(stats.maxSpeed * 1.5);
  });

  it('boosts harder than normal thrust', () => {
    const normal = new ShipState();
    const boosted = new ShipState();
    run(normal, input({ throttle: 1 }), 1);
    run(boosted, input({ throttle: 1, boost: true }), 1);
    expect(boosted.speed).toBeGreaterThan(normal.speed * 1.5);
  });

  it('brakes to a dead stop without reversing, even with boost held', () => {
    const state = new ShipState();
    run(state, input({ throttle: 1 }), 10);
    const brake = input({ throttle: 1, boost: true, brake: true });
    for (let i = 0; i < 600; i++) {
      stepFlight(state, brake, stats, OPEN, DT);
      expect(state.velocity.dot(state.forward)).toBeGreaterThanOrEqual(-1e-9);
      expect(state.boosting).toBe(false);
    }
    expect(state.speed).toBeCloseTo(0, 6);
  });

  it('stops from top speed in a couple of seconds', () => {
    const state = new ShipState();
    run(state, input({ throttle: 1 }), 10);
    run(state, input({ brake: true }), 2);
    expect(state.speed).toBeLessThan(1);
  });

  it('kills sideways drift so the ship goes where it points', () => {
    const state = new ShipState();
    state.velocity.set(180, 60, -100);
    run(state, input({ throttle: 0.5 }), 3);
    const lateral = state.velocity.clone().addScaledVector(state.forward, -state.velocity.dot(state.forward));
    expect(lateral.length()).toBeLessThan(0.05);
    expect(state.velocity.dot(state.forward)).toBeCloseTo(stats.maxSpeed * 0.5, 4);
  });

  it('carries its speed through a turn', () => {
    const state = new ShipState();
    run(state, input({ throttle: 1 }), 10);
    run(state, input({ throttle: 1, yaw: 1 }), 4);
    expect(state.forward.x).not.toBeCloseTo(0, 1);
    const along = state.velocity.clone().normalize().dot(state.forward);
    expect(along).toBeGreaterThan(0.9);
    expect(state.speed).toBeGreaterThan(stats.maxSpeed * 0.85);
    // A little residual slide through the turn is fine; a slingshot is not.
    expect(state.speed).toBeLessThanOrEqual(stats.maxSpeed * 1.15);
  });

  it('sheds leftover cruise speed quickly but smoothly', () => {
    const state = new ShipState();
    state.velocity.set(0, 0, -30_000);
    let last = 30_000;
    const control = input({ throttle: 1 });
    for (let i = 0; i < 360; i++) {
      stepFlight(state, control, stats, OPEN, DT);
      expect(state.speed).toBeLessThanOrEqual(last);
      last = state.speed;
    }
    expect(state.speed).toBeLessThan(stats.boostSpeed * 1.05);
    run(state, control, 6);
    expect(state.speed).toBeCloseTo(stats.maxSpeed, 4);
  });
});

describe('stepFlight sign conventions', () => {
  it('pitch +1 raises the nose', () => {
    const state = new ShipState();
    run(state, input({ pitch: 1 }), 0.5);
    expect(state.forward.y).toBeGreaterThan(0.2);
    expect(Math.abs(state.forward.x)).toBeLessThan(1e-9);
    const down = new ShipState();
    run(down, input({ pitch: -1 }), 0.5);
    expect(down.forward.y).toBeCloseTo(-state.forward.y, 9);
  });

  it('yaw +1 turns the nose to the right (+X)', () => {
    const state = new ShipState();
    run(state, input({ yaw: 1 }), 0.5);
    expect(state.forward.x).toBeGreaterThan(0.2);
    expect(Math.abs(state.forward.y)).toBeLessThan(1e-9);
    const left = new ShipState();
    run(left, input({ yaw: -1 }), 0.5);
    expect(left.forward.x).toBeCloseTo(-state.forward.x, 9);
  });

  it('roll +1 banks to the right without moving the nose', () => {
    const state = new ShipState();
    run(state, input({ roll: 1 }), 0.4);
    expect(upOf(state).x).toBeGreaterThan(0.2);
    expect(state.forward.z).toBeCloseTo(-1, 9);
    const left = new ShipState();
    run(left, input({ roll: -1 }), 0.4);
    expect(upOf(left).x).toBeCloseTo(-upOf(state).x, 9);
  });

  it('turns at the rated speed and no faster, whatever the stick says', () => {
    const state = new ShipState();
    run(state, input({ pitch: 9, yaw: -9, roll: 9 }), 3);
    expect(state.angular.x).toBeCloseTo(stats.pitchRate, 3);
    expect(state.angular.y).toBeCloseTo(stats.yawRate, 3);
    expect(state.angular.z).toBeCloseTo(-stats.rollRate, 3);
  });

  it('stops turning when the stick is released', () => {
    const state = new ShipState();
    run(state, input({ pitch: 1, yaw: 1 }), 1);
    run(state, input(), 2);
    expect(state.angular.length()).toBeLessThan(1e-4);
  });

  it('keeps forward as a unit vector matching the orientation', () => {
    const state = new ShipState();
    run(state, input({ pitch: 0.7, yaw: -0.4, roll: 0.9, throttle: 1 }), 5);
    expect(state.forward.length()).toBeCloseTo(1, 9);
    const expected = new Vector3(0, 0, -1).applyQuaternion(state.quaternion);
    expect(state.forward.distanceTo(expected)).toBeLessThan(1e-9);
  });
});

describe('stepFlight without flight assist (Newtonian)', () => {
  it('coasts forever with the engines idle', () => {
    const state = new ShipState();
    state.velocity.set(40, -25, -300);
    run(state, input({ assist: false }), 20);
    expect(state.velocity.x).toBeCloseTo(40, 9);
    expect(state.velocity.y).toBeCloseTo(-25, 9);
    expect(state.velocity.z).toBeCloseTo(-300, 9);
    expect(state.position.z).toBeCloseTo(-6000, 3);
  });

  it('keeps its course when the nose swings round', () => {
    const state = new ShipState();
    state.velocity.set(0, 0, -200);
    run(state, input({ assist: false, yaw: 1 }), 2);
    expect(state.forward.x).toBeGreaterThan(0.5);
    expect(state.velocity.toArray()).toEqual([0, 0, -200]);
  });

  it('adds thrust along the nose', () => {
    const state = new ShipState();
    run(state, input({ assist: false, throttle: 1 }), 1);
    expect(state.velocity.z).toBeCloseTo(-stats.accel, 3);
    // Turn 90° right, then burn: sideways speed builds while forward speed stays.
    state.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2);
    run(state, input({ assist: false, throttle: 1 }), 1);
    expect(state.velocity.x).toBeCloseTo(stats.accel, 2);
    expect(state.velocity.z).toBeCloseTo(-stats.accel, 2);
  });

  it('brakes to rest', () => {
    const state = new ShipState();
    state.velocity.set(120, 0, -160);
    run(state, input({ assist: false, brake: true }), 3);
    expect(state.speed).toBeCloseTo(0, 6);
  });

  it('cannot run away to absurd speeds under endless boost', () => {
    const state = new ShipState();
    const control = input({ assist: false, boost: true });
    for (let i = 0; i < 60 * 120; i++) {
      stepFlight(state, control, stats, OPEN, DT);
      expect(state.speed).toBeLessThan(stats.boostSpeed * 2);
    }
    expect(state.speed).toBeGreaterThan(stats.boostSpeed);
    expect(state.boosting).toBe(true);
  });
});

describe('cruise drive', () => {
  it('spools up over the charge time, then engages', () => {
    const state = new ShipState();
    const control = input({ cruise: true, throttle: 0.5 });
    run(state, control, CRUISE_CHARGE_TIME * 0.5);
    expect(state.cruising).toBe(false);
    expect(state.cruiseCharge).toBeGreaterThan(0.4);
    expect(state.cruiseCharge).toBeLessThan(0.6);
    run(state, control, CRUISE_CHARGE_TIME * 0.5 + 0.1);
    expect(state.cruiseCharge).toBe(1);
    expect(state.cruising).toBe(true);
  });

  it('never engages while mass-locked', () => {
    const state = new ShipState();
    run(state, input({ cruise: true, throttle: 1 }), 10, { cruiseLimit: Infinity, massLocked: true });
    expect(state.cruiseCharge).toBe(0);
    expect(state.cruising).toBe(false);
    expect(state.speed).toBeCloseTo(stats.maxSpeed, 4);
  });

  it('drops out when a mass lock appears mid-cruise', () => {
    const state = new ShipState();
    run(state, input({ cruise: true }), 6);
    expect(state.cruising).toBe(true);
    run(state, input({ cruise: true }), 0.6, { cruiseLimit: Infinity, massLocked: true });
    expect(state.cruising).toBe(false);
    expect(state.cruiseCharge).toBe(0);
  });

  it('does not spool while braking, and spools down when released', () => {
    const state = new ShipState();
    run(state, input({ cruise: true, brake: true }), 5);
    expect(state.cruiseCharge).toBe(0);
    run(state, input({ cruise: true }), 3);
    expect(state.cruising).toBe(true);
    stepFlight(state, input(), stats, OPEN, DT);
    expect(state.cruising).toBe(false);
    run(state, input(), 1);
    expect(state.cruiseCharge).toBe(0);
  });

  it('climbs toward full cruise speed in open space', () => {
    const state = new ShipState();
    run(state, input({ cruise: true }), 20);
    expect(state.speed).toBeGreaterThan(stats.cruiseSpeed * 0.99);
    expect(state.speed).toBeLessThanOrEqual(stats.cruiseSpeed);
    expect(stats.cruiseSpeed).toBeGreaterThan(stats.boostSpeed * 10);
  });

  it('respects the local cruise limit', () => {
    const state = new ShipState();
    run(state, input({ cruise: true }), 20, { cruiseLimit: 5000, massLocked: false });
    expect(state.speed).toBeCloseTo(5000, 0);
    // The limit closing in sheds speed fast enough to stop for a planet.
    run(state, input({ cruise: true }), 2, { cruiseLimit: 1200, massLocked: false });
    expect(state.speed).toBeLessThan(1300);
    expect(state.speed).toBeGreaterThanOrEqual(1200);
  });

  it('never cruises slower than normal flight', () => {
    const state = new ShipState();
    run(state, input({ cruise: true }), 20, { cruiseLimit: 0, massLocked: false });
    expect(state.cruising).toBe(true);
    expect(state.speed).toBeCloseTo(stats.maxSpeed, 2);
  });

  it('slaves velocity to the nose and dulls the controls', () => {
    const state = new ShipState();
    run(state, input({ cruise: true }), 8);
    run(state, input({ cruise: true, yaw: 1, pitch: 1 }), 2);
    const direction = state.velocity.clone().normalize();
    expect(direction.distanceTo(state.forward)).toBeLessThan(1e-9);
    expect(Math.abs(state.angular.y)).toBeCloseTo(stats.yawRate * 0.4, 3);
    expect(Math.abs(state.angular.x)).toBeCloseTo(stats.pitchRate * 0.4, 3);
    expect(state.boosting).toBe(false);
  });

  it('dropCruise() cuts the drive immediately', () => {
    const state = new ShipState();
    run(state, input({ cruise: true }), 5);
    state.dropCruise();
    expect(state.cruising).toBe(false);
    expect(state.cruiseCharge).toBe(0);
  });
});

describe('stepFlight robustness', () => {
  it('does nothing harmful with a zero time step', () => {
    const state = new ShipState();
    run(state, input({ throttle: 1, yaw: 0.5 }), 2);
    const before = new ShipState().copy(state);
    for (const assist of [true, false]) stepFlight(state, input({ throttle: 1, yaw: 0.5, boost: true, assist }), stats, OPEN, 0);
    expect(finite(state)).toBe(true);
    expect(state.position.distanceTo(before.position)).toBe(0);
    expect(state.velocity.distanceTo(before.velocity)).toBe(0);
    expect(state.quaternion.angleTo(before.quaternion)).toBe(0);
  });

  it('survives a huge time step (app resumed from the background)', () => {
    for (const control of [input({ throttle: 1, pitch: 1, yaw: 1, roll: 1 }), input({ assist: false, boost: true, yaw: -1 }), input({ cruise: true, pitch: -1 }), input({ brake: true })]) {
      const state = new ShipState();
      state.velocity.set(10, 20, -300);
      for (let i = 0; i < 5; i++) stepFlight(state, control, stats, OPEN, 30);
      expect(finite(state)).toBe(true);
      expect(state.quaternion.length()).toBeCloseTo(1, 9);
      expect(state.speed).toBeLessThanOrEqual(stats.cruiseSpeed);
    }
  });

  it('keeps the orientation normalised through a long, chaotic flight', () => {
    const rng = new Rng(77);
    const state = new ShipState();
    const control = input();
    for (let i = 0; i < 20_000; i++) {
      if (i % 30 === 0) {
        control.pitch = rng.range(-1, 1);
        control.yaw = rng.range(-1, 1);
        control.roll = rng.range(-1, 1);
        control.throttle = rng.next();
        control.boost = rng.chance(0.3);
        control.brake = rng.chance(0.1);
        control.assist = rng.chance(0.7);
        control.cruise = rng.chance(0.3);
      }
      stepFlight(state, control, stats, OPEN, rng.range(0.004, 0.05));
    }
    expect(finite(state)).toBe(true);
    expect(state.quaternion.length()).toBeCloseTo(1, 9);
    expect(state.forward.length()).toBeCloseTo(1, 9);
    expect(state.speed).toBeCloseTo(state.velocity.length(), 9);
  });

  it('behaves the same at 30 fps and 120 fps', () => {
    const slow = new ShipState();
    const fast = new ShipState();
    const control = input({ throttle: 1, yaw: 0.6, pitch: 0.2 });
    run(slow, control, 4, OPEN, 1 / 30);
    run(fast, control, 4, OPEN, 1 / 120);
    expect(Math.abs(slow.speed - fast.speed)).toBeLessThan(fast.speed * 0.01);
    expect(slow.forward.angleTo(fast.forward)).toBeLessThan(0.05);
    expect(slow.position.distanceTo(fast.position)).toBeLessThan(fast.position.length() * 0.03);
  });

  it('copy() duplicates the whole state', () => {
    const state = new ShipState();
    run(state, input({ cruise: true, yaw: 0.3 }), 3);
    const twin = new ShipState().copy(state);
    expect(twin.position.equals(state.position)).toBe(true);
    expect(twin.velocity.equals(state.velocity)).toBe(true);
    expect(twin.quaternion.equals(state.quaternion)).toBe(true);
    expect(twin.angular.equals(state.angular)).toBe(true);
    expect(twin.forward.equals(state.forward)).toBe(true);
    expect([twin.speed, twin.cruiseCharge, twin.cruising, twin.boosting]).toEqual([state.speed, state.cruiseCharge, state.cruising, state.boosting]);
    twin.position.x += 5;
    expect(state.position.x).not.toBe(twin.position.x);
  });
});

describe('steerToward', () => {
  const out = { pitch: 0, yaw: 0 };

  it('asks for nothing when already on target', () => {
    const state = new ShipState();
    const angle = steerToward(state, new Vector3(0, 0, -5000), out);
    expect(angle).toBeCloseTo(0, 6);
    expect(out.pitch).toBeCloseTo(0, 9);
    expect(out.yaw).toBeCloseTo(0, 9);
  });

  it('steers toward the side the target is on', () => {
    const state = new ShipState();
    steerToward(state, new Vector3(800, 0, -5000), out);
    expect(out.yaw).toBeGreaterThan(0);
    steerToward(state, new Vector3(-800, 0, -5000), out);
    expect(out.yaw).toBeLessThan(0);
    steerToward(state, new Vector3(0, 800, -5000), out);
    expect(out.pitch).toBeGreaterThan(0);
    expect(out.yaw).toBeCloseTo(0, 9);
    steerToward(state, new Vector3(0, -800, -5000), out);
    expect(out.pitch).toBeLessThan(0);
  });

  it('works in the ship frame, not the world frame', () => {
    const state = new ShipState();
    state.position.set(1000, -500, 250);
    // Facing +X: a target further along +Z is now to the ship's right.
    state.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2);
    const angle = steerToward(state, new Vector3(6000, -500, 1250), out);
    expect(out.yaw).toBeGreaterThan(0);
    expect(out.pitch).toBeCloseTo(0, 9);
    expect(angle).toBeCloseTo(Math.atan2(1000, 5000), 6);
  });

  it('commits to a full turn for a target dead astern', () => {
    const state = new ShipState();
    const angle = steerToward(state, new Vector3(0, 0, 4000), out);
    expect(angle).toBeCloseTo(Math.PI, 6);
    expect(Math.abs(out.yaw)).toBe(1);
  });

  it('keeps commands within the stick range and handles a zero-distance target', () => {
    const state = new ShipState();
    for (const target of [new Vector3(1e6, 1e6, 10), new Vector3(-3, 9000, 2), new Vector3(0.001, -0.002, 0.003)]) {
      const angle = steerToward(state, target, out, 6);
      expect(Math.abs(out.pitch)).toBeLessThanOrEqual(1);
      expect(Math.abs(out.yaw)).toBeLessThanOrEqual(1);
      expect(angle).toBeGreaterThanOrEqual(0);
      expect(angle).toBeLessThanOrEqual(Math.PI);
    }
    expect(steerToward(state, state.position.clone(), out)).toBe(0);
    expect(out).toEqual({ pitch: 0, yaw: 0 });
  });

  it('brings the nose onto any target when fed back into the flight model', () => {
    const targets = [new Vector3(5000, 0, 0), new Vector3(-5000, 3000, 2000), new Vector3(0, 0, 8000), new Vector3(0, 6000, 100), new Vector3(300, -7000, -200), new Vector3(-10, 0, 9000)];
    for (const offset of targets) {
      const state = new ShipState();
      // Random-ish starting attitude so the roll axis is exercised too.
      state.quaternion.copy(new Quaternion().setFromAxisAngle(new Vector3(0.3, 0.5, 0.8).normalize(), 1.1));
      const target = state.position.clone().add(offset);
      const control = input();
      let angle = Infinity;
      for (let i = 0; i < 60 * 10; i++) {
        angle = steerToward(state, target, control);
        stepFlight(state, control, stats, OPEN, DT);
      }
      expect(angle).toBeLessThan(0.05);
    }
  });
});

describe('bounce', () => {
  it('reflects the inbound part of the velocity with restitution', () => {
    const state = new ShipState();
    state.velocity.set(30, -100, 0);
    const impact = bounce(state, new Vector3(0, 1, 0), 0.5);
    expect(impact).toBe(100);
    expect(state.velocity.toArray()).toEqual([30, 50, 0]);
    expect(state.speed).toBeCloseTo(Math.hypot(30, 50), 9);
  });

  it('uses a soft default restitution that removes energy', () => {
    const state = new ShipState();
    state.velocity.set(0, 0, -200);
    const impact = bounce(state, new Vector3(0, 0, 1));
    expect(impact).toBe(200);
    expect(state.velocity.z).toBeGreaterThan(0);
    expect(state.velocity.z).toBeLessThan(200 * 0.6);
  });

  it('leaves a ship that is already moving away untouched', () => {
    const state = new ShipState();
    state.velocity.set(5, 80, -3);
    expect(bounce(state, new Vector3(0, 1, 0))).toBe(0);
    expect(state.velocity.toArray()).toEqual([5, 80, -3]);
    state.velocity.set(50, 0, 0);
    expect(bounce(state, new Vector3(0, 1, 0))).toBe(0);
    expect(state.velocity.toArray()).toEqual([50, 0, 0]);
  });

  it('always leaves the ship moving away from the surface', () => {
    const rng = new Rng(9);
    for (let i = 0; i < 200; i++) {
      const state = new ShipState();
      state.velocity.set(rng.range(-500, 500), rng.range(-500, 500), rng.range(-500, 500));
      const normal = new Vector3(rng.gauss(), rng.gauss(), rng.gauss()).normalize();
      const speedBefore = state.velocity.length();
      const impact = bounce(state, normal, rng.next());
      expect(impact).toBeGreaterThanOrEqual(0);
      expect(state.velocity.dot(normal)).toBeGreaterThanOrEqual(-1e-9);
      expect(state.velocity.length()).toBeLessThanOrEqual(speedBefore + 1e-9);
    }
  });
});
