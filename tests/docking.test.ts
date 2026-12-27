import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { ShipState } from '../src/ship/flight';
import {
  APPROACH_TIMEOUT,
  approachGoal,
  DOCK_HOSTILE_RANGE,
  DOCK_RANGE,
  dockRefusal,
  GATE_OFFSET,
  HANGAR_OFFSET,
  hangarPoint,
  stepApproach,
} from '../src/systems/docking';
import { Station } from '../src/world/stations';
import { STATIONS } from '../src/world/data';
import { ShipAssets } from '../src/ship/shipmesh';
import { DataTexture } from 'three';

const DT = 1 / 60;

describe('dockRefusal', () => {
  it('offers docking anywhere near a station, at any speed short of cruise', () => {
    expect(dockRefusal(300, 300, false, Infinity, false)).toBeNull();
    expect(dockRefusal(300 + DOCK_RANGE - 1, 300, false, Infinity, false)).toBeNull();
    expect(dockRefusal(300 + DOCK_RANGE + 1, 300, false, Infinity, false)).toBe('far');
    // Far more room than the old rule, which wanted the ship within 1200 and slow.
    expect(DOCK_RANGE).toBeGreaterThanOrEqual(3000);
  });

  it('says why not', () => {
    expect(dockRefusal(1000, 300, true, Infinity, false)).toBe('cruising');
    expect(dockRefusal(1000, 300, false, DOCK_HOSTILE_RANGE - 1, false)).toBe('hostiles');
    expect(dockRefusal(1000, 300, false, DOCK_HOSTILE_RANGE + 1, false)).toBeNull();
    expect(dockRefusal(1000, 300, false, Infinity, true)).toBe('racing');
    expect(dockRefusal(1e6, 300, true, 0, true)).toBe('far');
  });
});

/** Flies an approach to the end; returns what happened on the way. */
function fly(start: Vector3, heading: Vector3, speed: number, centre: Vector3, out: Vector3, radius: number) {
  const state = new ShipState();
  state.position.copy(start);
  state.quaternion.setFromUnitVectors(new Vector3(0, 0, -1), heading.clone().normalize());
  state.forward.copy(heading).normalize();
  state.velocity.copy(state.forward).multiplyScalar(speed);
  state.speed = speed;
  let closest = Infinity;
  /** Nearest the ship came to the station before it was in the corridor to the port. */
  let closestOutside = Infinity;
  const scratch = new Vector3();
  let fastest = 0;
  let time = 0;
  let arrived = false;
  let sharpest = 0;
  const last = state.forward.clone();
  while (time < APPROACH_TIMEOUT + 5) {
    arrived = stepApproach(state, centre, out, radius, DT);
    time += DT;
    closest = Math.min(closest, state.position.distanceTo(centre));
    if (!approachGoal(state.position, centre, out, radius, scratch).final) closestOutside = Math.min(closestOutside, state.position.distanceTo(centre));
    fastest = Math.max(fastest, state.speed);
    sharpest = Math.max(sharpest, last.angleTo(state.forward) / DT);
    last.copy(state.forward);
    if (arrived) break;
  }
  return { state, arrived, time, closest, closestOutside, fastest, sharpest };
}

describe('stepApproach', () => {
  const centre = new Vector3(50_000, -3000, 120_000);
  const rng = new Rng(77);
  const randomUnit = () => new Vector3(rng.gauss(), rng.gauss(), rng.gauss()).normalize();

  it('brings the ship to the port from anywhere in range, whichever way it was going', () => {
    for (const radius of [210, 300, 400]) {
      for (let i = 0; i < 120; i++) {
        const out = randomUnit();
        const start = centre.clone().addScaledVector(randomUnit(), radius * 0.6 + rng.range(0, radius + DOCK_RANGE - radius * 0.6));
        const run = fly(start, randomUnit(), rng.range(0, 620), centre, out, radius);
        const label = `radius ${radius}, run ${i}`;
        expect(run.arrived, label).toBe(true);
        expect(run.time, label).toBeLessThan(APPROACH_TIMEOUT);
        const hangar = hangarPoint(centre, out, radius, new Vector3());
        expect(run.state.position.distanceTo(hangar), label).toBeLessThan(60);
        // Arrives slowly, nose toward the station.
        expect(run.state.speed, label).toBeLessThan(160);
        expect(run.state.forward.dot(out), label).toBeLessThan(-0.6);
        expect(Math.abs(run.state.quaternion.length() - 1), label).toBeLessThan(1e-6);
        expect(run.state.forward.clone().applyQuaternion(run.state.quaternion.clone().invert()).distanceTo(new Vector3(0, 0, -1)), label).toBeLessThan(1e-6);
        expect(run.fastest, label).toBeLessThan(1000);
        // Never a snap turn: the camera follows the nose.
        expect(run.sharpest, label).toBeLessThan(3.4);
      }
    }
  });

  it('goes round the station, not through it, when the port is on the far side', () => {
    const out = new Vector3(0, 0, -1);
    for (const radius of [210, 400]) {
      // The collision core is 0.42 of the radius; the path keeps well outside that.
      const starts = [
        new Vector3(0, 0, radius + 2500), // dead astern of the port
        new Vector3(40, -20, radius + 600),
        new Vector3(radius * 2, 0, radius * 3),
        new Vector3(-1500, 800, 900),
        new Vector3(0, radius + 100, 0), // right on top of it
      ];
      for (const offset of starts) {
        const run = fly(centre.clone().add(offset), new Vector3(0, 0, -1), 300, centre, out, radius);
        expect(run.arrived).toBe(true);
        // Clear of the wheels and wings, unless it started inside their reach.
        const startedAt = offset.length();
        expect(run.closestOutside, `radius ${radius} from ${offset.toArray()}`).toBeGreaterThan(Math.min(startedAt - 1, radius * 1.5));
        // And in the corridor it never gets nearer than the parking spot.
        expect(run.closest).toBeGreaterThan(Math.min(startedAt - 1, radius + HANGAR_OFFSET - 60));
      }
    }
  });

  it('is quick from the usual arrival distance and not slow from the edge of range', () => {
    const out = new Vector3(1, 0, 0);
    const near = fly(centre.clone().add(new Vector3(1100, 300, 200)), new Vector3(-1, 0, 0), 200, centre, out, 300);
    expect(near.time).toBeLessThan(4.5);
    const far = fly(centre.clone().add(new Vector3(-(300 + DOCK_RANGE), 0, 0)), new Vector3(1, 0, 0), 0, centre, out, 300);
    expect(far.time).toBeLessThan(APPROACH_TIMEOUT - 1);
  });

  it('makes for the gate first, then the hangar once in the corridor', () => {
    const out = new Vector3(0, 1, 0);
    const radius = 300;
    const goal = new Vector3();
    const abeam = approachGoal(centre.clone().add(new Vector3(2000, 200, 0)), centre, out, radius, goal);
    expect(abeam.final).toBe(false);
    expect(goal.distanceTo(centre.clone().addScaledVector(out, radius + GATE_OFFSET))).toBeLessThan(1e-6);
    const lined = approachGoal(centre.clone().add(new Vector3(30, radius + 700, -20)), centre, out, radius, goal);
    expect(lined.final).toBe(true);
    expect(goal.distanceTo(centre.clone().addScaledVector(out, radius + HANGAR_OFFSET))).toBeLessThan(1e-6);
    // Behind the station the first goal is neither: it is a way round.
    const behind = approachGoal(centre.clone().add(new Vector3(0, -2000, 0)), centre, out, radius, goal);
    expect(behind.final).toBe(false);
    expect(goal.distanceTo(centre)).toBeGreaterThan(radius);
    expect(Math.abs(goal.clone().sub(centre).dot(out))).toBeLessThan(radius);
  });
});

describe('real stations', () => {
  const texture = new DataTexture(new Uint8Array(4), 1, 1);
  const assets = new ShipAssets(texture, null, texture);

  it('can be approached and docked at, every one, from every side', () => {
    const rng = new Rng(5);
    for (const def of STATIONS) {
      const station = new Station(def, assets);
      const out = station.port.clone().sub(station.position).normalize();
      // The parking spot is outside the port, clear of the hull.
      const hangar = hangarPoint(station.position, out, station.radius, new Vector3());
      expect(hangar.distanceTo(station.position), def.id).toBeGreaterThan(station.radius);
      for (let i = 0; i < 12; i++) {
        const from = station.position.clone().addScaledVector(new Vector3(rng.gauss(), rng.gauss(), rng.gauss()).normalize(), station.radius + rng.range(200, DOCK_RANGE));
        const run = fly(from, new Vector3(rng.gauss(), rng.gauss(), rng.gauss()), 260, station.position, out, station.radius);
        expect(run.arrived, def.id).toBe(true);
        expect(run.closest, def.id).toBeGreaterThan(station.radius * 0.42 + 20);
      }
      station.dispose();
    }
  });

  it('marks each port with approach lights that lead out along its axis', () => {
    for (const def of STATIONS) {
      const station = new Station(def, assets);
      const lights = station.group.children.map((child) => (child as { geometry?: { boundingBox: unknown; computeBoundingBox(): void; boundingSphere: { radius: number } | null; computeBoundingSphere(): void } }).geometry).filter(Boolean);
      // The lights reach out past the hangar toward the gate, so the model is longer than the hull.
      let reach = 0;
      for (const geometry of lights) {
        geometry!.computeBoundingSphere();
        reach = Math.max(reach, geometry!.boundingSphere!.radius);
      }
      expect(reach, def.id).toBeGreaterThan(station.radius + HANGAR_OFFSET);
      station.dispose();
    }
    expect(new Quaternion().length()).toBe(1);
  });
});
