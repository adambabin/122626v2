import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { computeStats, DEFAULT_SHIP, noUpgrades } from '../src/ship/parts';
import { Departure, DEPARTURE, runLength } from '../src/systems/departure';
import { hangarPoint } from '../src/systems/docking';
import { STATION_SAFE_RANGE } from '../src/systems/factions';

const DT = 1 / 60;
const stats = computeStats(DEFAULT_SHIP, noUpgrades());
const EXIT = stats.maxSpeed * DEPARTURE.exit;

function leave(out = new Vector3(0, 0, -1), origin = new Vector3(1000, 50, -300)) {
  const departure = new Departure(origin, out, EXIT);
  const position = new Vector3();
  const velocity = new Vector3();
  departure.place(position, velocity);
  return { departure, position, velocity, origin, out: out.clone().normalize() };
}

describe('leaving a station', () => {
  it('is short', () => {
    expect(DEPARTURE.seconds).toBeGreaterThanOrEqual(2);
    expect(DEPARTURE.seconds).toBeLessThanOrEqual(4);
    expect(DEPARTURE.hold).toBeLessThan(DEPARTURE.seconds / 4);
    expect(DEPARTURE.guard).toBeLessThan(0.5);
  });

  it('starts with the ship at rest where it was parked', () => {
    const { departure, position, velocity, origin } = leave();
    expect(position.distanceTo(origin)).toBe(0);
    expect(velocity.length()).toBe(0);
    expect(departure.done).toBe(false);
    expect(departure.speed).toBe(0);
  });

  it('holds the ship for a moment before letting go', () => {
    const { departure, position, velocity, origin } = leave();
    for (let t = 0; t < DEPARTURE.hold - DT; t += DT) {
      expect(departure.update(DT)).toBe(false);
      departure.place(position, velocity);
      expect(position.distanceTo(origin)).toBe(0);
    }
  });

  it('flies straight out of the port, never slowing, never jerking', () => {
    const { departure, position, velocity, origin, out } = leave(new Vector3(1, 0.2, -0.4));
    let last = 0;
    let lastSpeed = 0;
    while (!departure.update(DT)) {
      departure.place(position, velocity);
      const along = position.clone().sub(origin);
      const travelled = along.length();
      // On the axis, and always outward.
      if (travelled > 0.01) expect(along.normalize().dot(out)).toBeCloseTo(1, 6);
      expect(travelled).toBeGreaterThanOrEqual(last);
      // Velocity matches the distance covered in the frame.
      expect(velocity.length()).toBeCloseTo(departure.speed, 6);
      expect(Math.abs((travelled - last) / DT - departure.speed)).toBeLessThan(4);
      // No more than a firm push: well under the ship's own boost acceleration.
      expect((departure.speed - lastSpeed) / DT).toBeLessThan(120);
      expect(departure.speed).toBeGreaterThanOrEqual(lastSpeed);
      last = travelled;
      lastSpeed = departure.speed;
    }
  });

  it('hands over at half throttle, a ship\'s length or twenty from the port', () => {
    const { departure, position, velocity, origin, out } = leave();
    let elapsed = 0;
    while (!departure.update(DT)) elapsed += DT;
    departure.place(position, velocity);
    expect(elapsed).toBeCloseTo(DEPARTURE.seconds, 1);
    expect(departure.speed).toBeCloseTo(EXIT, 6);
    expect(velocity.clone().normalize().dot(out)).toBeCloseTo(1, 6);
    expect(position.distanceTo(origin)).toBeCloseTo(runLength(EXIT), 3);
    // Far enough to have left, near enough that the station is still the view behind.
    expect(runLength(EXIT)).toBeGreaterThan(120);
    expect(runLength(EXIT)).toBeLessThan(400);
    // And nowhere near where anything could be waiting.
    expect(runLength(stats.boostSpeed)).toBeLessThan(STATION_SAFE_RANGE / 4);
  });

  it('watches from beside the path: the ship comes toward the camera, passes it and goes', () => {
    const { departure, position, velocity, origin, out } = leave(new Vector3(0.6, 0, -0.8));
    const eye = departure.eye;
    // Ahead of the parked ship, off to one side, a little above.
    const offset = eye.clone().sub(origin);
    const along = offset.dot(out);
    expect(along).toBeCloseTo(runLength(EXIT) * DEPARTURE.eyeAlong, 3);
    expect(offset.y).toBeCloseTo(DEPARTURE.eyeUp, 6);
    const lateral = offset.clone().addScaledVector(out, -along);
    expect(lateral.length()).toBeGreaterThan(30);
    expect(lateral.length()).toBeLessThan(70);

    let nearest = Infinity;
    let passed = -1;
    for (let t = 0; !departure.update(DT); t += DT) {
      departure.place(position, velocity);
      const range = position.distanceTo(eye);
      nearest = Math.min(nearest, range);
      if (passed < 0 && position.clone().sub(origin).dot(out) > along) passed = t;
      // Never so close that the ship fills the frame or the camera is inside it.
      expect(range).toBeGreaterThan(25);
    }
    expect(nearest).toBeLessThan(60);
    // It passes in the second half, so most of the shot is the ship coming on with the station behind it.
    expect(passed).toBeGreaterThan(DEPARTURE.seconds * 0.5);
    expect(passed).toBeLessThan(DEPARTURE.seconds * 0.95);
  });

  it('keeps the camera clear of the station', () => {
    // A station of radius 400 centred at the origin, its port up the x axis.
    const out = new Vector3(1, 0, 0);
    for (const radius of [210, 300, 400]) {
      const parked = hangarPoint(new Vector3(), out, radius, new Vector3());
      const departure = new Departure(parked, out, EXIT);
      expect(departure.eye.length()).toBeGreaterThan(radius + 150);
    }
  });

  it('finds a side to watch from even when the port points straight up', () => {
    for (const out of [new Vector3(0, 1, 0), new Vector3(0, -1, 0)]) {
      const { departure, origin } = leave(out);
      const eye = departure.eye.clone().sub(origin);
      expect(Number.isFinite(eye.length())).toBe(true);
      expect(Math.hypot(eye.x, eye.z)).toBeGreaterThan(30);
    }
  });

  it('can be skipped once the launching touch is out of the way', () => {
    const { departure, position, velocity, out } = leave();
    expect(departure.skippable).toBe(false);
    for (let t = 0; t < 1; t += DT) departure.update(DT);
    expect(departure.skippable).toBe(true);
    departure.place(position, velocity);
    const where = position.clone();
    departure.skip();
    expect(departure.done).toBe(true);
    expect(departure.update(DT)).toBe(true);
    departure.place(position, velocity);
    // The ship stays where it had got to, and is not left drifting at a crawl.
    expect(position.distanceTo(where)).toBeCloseTo(0, 6);
    expect(velocity.length()).toBeCloseTo(EXIT, 6);
    expect(velocity.clone().normalize().dot(out)).toBeCloseTo(1, 6);
    expect(departure.thrust).toBe(DEPARTURE.exit);
  });

  it('works the engines: idle at the port, a swell on the way out', () => {
    const { departure } = leave();
    expect(departure.thrust).toBeLessThan(0.3);
    let peak = 0;
    while (!departure.update(DT)) {
      expect(departure.thrust).toBeGreaterThan(0);
      expect(departure.thrust).toBeLessThanOrEqual(1);
      peak = Math.max(peak, departure.thrust);
    }
    expect(peak).toBeGreaterThan(0.9);
  });
});
