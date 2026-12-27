import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { SPHERES } from '../src/world/bodies';
import {
  BODIES,
  bodyPosition,
  CLOUDS,
  FIELDS,
  gateById,
  gateIn,
  GATES,
  navPointById,
  navPoints,
  POIS,
  RACES,
  routeDistance,
  sameSystem,
  starAt,
  starById,
  starOf,
  starPosition,
  STARS,
  stationPosition,
  STATIONS,
  stationStar,
  SUN,
  systemOf,
  toStar,
} from '../src/world/data';
import { TERRITORIES, territoryAt } from '../src/systems/factions';
import { cloudCentre } from '../src/systems/nebula';
import { crossedGate, exitPoint, exitSpeed, framePoint, JUMP, JumpRun } from '../src/systems/jump';

const helionGate = gateById('helion-gate');
const carrowGate = gateById('carrow-gate');
const CARROW = starById('carrow');
const at = (gate: (typeof GATES)[number]) => new Vector3().fromArray(gate.pos);
const axisOf = (gate: (typeof GATES)[number]) => new Vector3().fromArray(gate.axis);
/** A unit vector square to a gate's axis. */
const across = (gate: (typeof GATES)[number]) => new Vector3(0, 1, 0).cross(axisOf(gate)).normalize();

describe('the two systems', () => {
  it('are Helion and Carrow, each with a star of its own colour', () => {
    expect(STARS.map((star) => star.id)).toEqual(['helion', 'carrow']);
    expect(STARS[0]).toBe(SUN);
    expect(new Set(STARS.map((star) => star.color)).size).toBe(STARS.length);
    expect(new Set(STARS.map((star) => star.name)).size).toBe(STARS.length);
    expect(SUN.origin).toEqual([0, 0, 0]);
    expect(SUN.tint).toEqual([1, 1, 1]);
    for (const star of STARS) {
      expect(star.radius).toBeGreaterThan(30_000);
      expect(star.blurb.length).toBeGreaterThan(20);
      expect(starById(star.id)).toBe(star);
      expect(starPosition(star).toArray()).toEqual(star.origin);
      // Light that is tinted, never dimmed to nothing or blown out.
      for (const channel of star.tint) {
        expect(channel).toBeGreaterThan(0.3);
        expect(channel).toBeLessThan(1.2);
      }
    }
    // Carrow is the redder of the two.
    expect(CARROW.tint[2]).toBeLessThan(CARROW.tint[0] * 0.6);
    expect(() => starById('sol')).toThrow();
  });

  it('give every world, station, field and sight to exactly one of them', () => {
    const count = (star: (typeof STARS)[number]) => navPoints().filter((p) => starAt(p.pos) === star).length;
    expect(count(SUN) + count(CARROW)).toBe(navPoints().length);
    expect(count(CARROW)).toBeGreaterThanOrEqual(15);
    for (const body of BODIES) {
      expect(starAt(bodyPosition(body.id)), body.id).toBe(starOf(body));
      expect(systemOf(body.id), body.id).toBe(starOf(body));
    }
    for (const station of STATIONS) {
      expect(starAt(stationPosition(station)), station.id).toBe(stationStar(station));
      expect(systemOf(station.id), station.id).toBe(stationStar(station));
    }
    // Carrow has worlds, ports, rock to mine and things to find.
    const inCarrow = (ids: readonly { id: string }[]) => ids.filter((x) => systemOf(x.id) === CARROW).length;
    expect(inCarrow(BODIES.filter((b) => b.kind === 'planet'))).toBeGreaterThanOrEqual(4);
    expect(inCarrow(BODIES.filter((b) => b.kind === 'moon'))).toBeGreaterThanOrEqual(2);
    expect(inCarrow(STATIONS)).toBe(3);
    expect(inCarrow(FIELDS)).toBeGreaterThanOrEqual(2);
    expect(inCarrow(POIS)).toBeGreaterThanOrEqual(3);
    // The races and the nebulae stay at home.
    expect(inCarrow(RACES)).toBe(0);
    for (const cloud of CLOUDS) expect(starAt(cloudCentre(cloud))).toBe(SUN);
    expect(systemOf('nowhere')).toBe(SUN);
  });

  it('give every world its own look', () => {
    expect(new Set(BODIES.map((b) => b.seed)).size).toBe(BODIES.length);
    expect(new Set(BODIES.map((b) => b.name)).size).toBe(BODIES.length);
    expect(new Set(BODIES.map((b) => b.palette.join())).size).toBe(BODIES.length);
    expect(new Set(STATIONS.map((s) => s.seed)).size).toBe(STATIONS.length);
    expect(new Set(FIELDS.map((f) => f.seed)).size).toBe(FIELDS.length);
  });

  it('light each place from its own star', () => {
    const out = new Vector3();
    for (const point of navPoints()) {
      if (point.type === 'star') continue;
      const star = starAt(point.pos);
      toStar(point.pos, out);
      expect(out.length(), point.id).toBeCloseTo(point.pos.distanceTo(starPosition(star)), 3);
      // Pointing at that star, not the other one.
      expect(out.clone().normalize().dot(starPosition(star).clone().sub(point.pos).normalize()), point.id).toBeCloseTo(1, 6);
    }
    expect(sameSystem('meridia', 'cryon')).toBe(true);
    expect(sameSystem('meridia', 'sorrel')).toBe(false);
    expect(sameSystem('highmarket', 'carrow-gate')).toBe(true);
  });

  it('give Carrow harder ground than anything a new pilot meets', () => {
    const carrow = TERRITORIES.filter((t) => systemOf(t.anchor) === CARROW);
    expect(carrow.length).toBeGreaterThanOrEqual(4);
    expect(carrow.filter((t) => t.faction === 'pirate').length).toBeGreaterThanOrEqual(3);
    for (const territory of carrow) {
      expect(navPointById(territory.anchor), territory.id).toBeDefined();
      // At its heart the ground is held, by it or by a harder hold inside it.
      const held = territoryAt(navPointById(territory.anchor)!.pos);
      expect(held, territory.id).not.toBeNull();
      expect(systemOf(held!.anchor), territory.id).toBe(CARROW);
      expect(held!.tier, territory.id).toBeGreaterThanOrEqual(territory.tier);
      if (territory.faction === 'pirate') expect(territory.tier, territory.id).toBeGreaterThanOrEqual(2);
    }
    // Helion's own pirates are no harder than they were.
    const home = TERRITORIES.filter((t) => systemOf(t.anchor) === SUN && t.faction === 'pirate');
    expect(Math.min(...carrow.filter((t) => t.faction === 'pirate').map((t) => t.tier))).toBeGreaterThanOrEqual(Math.max(...home.map((t) => t.tier)));
    // No ground reaches a station: every port is somewhere to run to.
    for (const station of STATIONS) expect(territoryAt(stationPosition(station)), station.id).toBeNull();
  });
});

describe('the gates', () => {
  it('are a pair, one in each system, each the other\'s twin', () => {
    expect(GATES).toHaveLength(2);
    expect(helionGate.twin).toBe(carrowGate.id);
    expect(carrowGate.twin).toBe(helionGate.id);
    expect(gateIn(SUN)).toBe(helionGate);
    expect(gateIn(CARROW)).toBe(carrowGate);
    for (const gate of GATES) {
      expect(starAt(at(gate)).id).toBe(gate.star);
      expect(systemOf(gate.id).id).toBe(gate.star);
      const point = navPointById(gate.id)!;
      expect(point.type).toBe('gate');
      expect(point.pos.toArray()).toEqual(gate.pos);
      expect(gate.blurb.length).toBeGreaterThan(20);
      // Wide enough to fly a ship through without threading a needle.
      expect(gate.radius).toBeGreaterThanOrEqual(250);
    }
    expect(() => gateById('nowhere')).toThrow();
  });

  it('stand on the line between the two stars and face along it', () => {
    const line = starPosition(CARROW).clone().sub(starPosition(SUN)).normalize();
    for (const gate of GATES) {
      const axis = axisOf(gate);
      expect(axis.length()).toBeCloseTo(1, 5);
      expect(axis.dot(line)).toBeGreaterThan(0.9999);
      expect(gate.axis).toEqual(helionGate.axis);
    }
    // Each is on the side of its star that faces the other, out past the planets.
    expect(at(helionGate).sub(starPosition(SUN)).normalize().dot(line)).toBeGreaterThan(0.99);
    expect(at(carrowGate).sub(starPosition(CARROW)).normalize().dot(line)).toBeLessThan(-0.99);
    for (const gate of GATES) {
      const star = starById(gate.star);
      const reach = at(gate).distanceTo(starPosition(star));
      const furthest = Math.max(...BODIES.filter((b) => b.kind === 'planet' && starOf(b) === star).map((b) => b.orbit));
      expect(reach, gate.id).toBeGreaterThan(furthest * 1.1);
    }
  });

  it('stand clear of every world, field, cloud, station and sight', () => {
    for (const gate of GATES) {
      const pos = at(gate);
      for (const s of SPHERES) expect(pos.distanceTo(s.center), `${gate.id} vs ${s.id}`).toBeGreaterThan(s.radius * 2 + 20_000);
      for (const field of FIELDS) expect(pos.distanceTo(new Vector3().fromArray(field.center)), `${gate.id} vs ${field.id}`).toBeGreaterThan(field.radius + 20_000);
      for (const cloud of CLOUDS) expect(pos.distanceTo(cloudCentre(cloud)), `${gate.id} vs ${cloud.id}`).toBeGreaterThan(cloud.radius + 20_000);
      for (const station of STATIONS) expect(pos.distanceTo(stationPosition(station)), `${gate.id} vs ${station.id}`).toBeGreaterThan(5000);
      for (const poi of POIS) expect(pos.distanceTo(new Vector3().fromArray(poi.pos)), `${gate.id} vs ${poi.id}`).toBeGreaterThan(5000);
      // Nobody is jumped the moment they arrive.
      expect(territoryAt(pos), gate.id).toBeNull();
      const out = pos.clone().addScaledVector(axisOf(gate), gate.star === 'helion' ? -JUMP.exit : JUMP.exit);
      expect(territoryAt(out), gate.id).toBeNull();
    }
  });

  it('give Carrow a port within sight of the way home', () => {
    const gatewatch = STATIONS.find((s) => s.id === 'gatewatch')!;
    const distance = stationPosition(gatewatch).distanceTo(at(carrowGate));
    expect(distance).toBeLessThan(25_000);
    expect(distance).toBeGreaterThan(8000);
    // Off the axis, so nobody comes out of the ring at speed and into the station.
    const off = stationPosition(gatewatch).sub(at(carrowGate));
    const along = off.dot(axisOf(carrowGate));
    expect(Math.sqrt(off.lengthSq() - along * along)).toBeGreaterThan(1500);
  });

  it('measure a trip between systems by way of both gates', () => {
    const a = stationPosition(STATIONS.find((s) => s.id === 'meridia-orbital')!);
    const b = stationPosition(STATIONS.find((s) => s.id === 'highmarket')!);
    const c = stationPosition(STATIONS.find((s) => s.id === 'dustport')!);
    expect(routeDistance(a, c)).toBe(a.distanceTo(c));
    const through = a.distanceTo(at(helionGate)) + at(carrowGate).distanceTo(b);
    expect(routeDistance(a, b)).toBeCloseTo(through, 3);
    expect(routeDistance(b, a)).toBeCloseTo(through, 3);
    // Far shorter than the straight line nobody can fly.
    expect(routeDistance(a, b)).toBeLessThan(a.distanceTo(b) * 0.4);
    expect(routeDistance(a, a)).toBe(0);
  });
});

describe('flying through a gate', () => {
  it('takes a ship that crosses the ring inside the opening, either way', () => {
    for (const gate of GATES) {
      const pos = at(gate);
      const axis = axisOf(gate);
      const before = pos.clone().addScaledVector(axis, -40);
      const after = pos.clone().addScaledVector(axis, 40);
      expect(crossedGate(gate, before, after)).toBe(true);
      expect(crossedGate(gate, after, before)).toBe(true);
      // Anywhere inside the opening will do.
      const wide = across(gate).multiplyScalar(gate.radius - 5);
      expect(crossedGate(gate, before.clone().add(wide), after.clone().add(wide))).toBe(true);
      // At an angle, too.
      expect(crossedGate(gate, before.clone().add(wide), after.clone().sub(wide))).toBe(true);
    }
  });

  it('leaves alone a ship that passes outside the ring, stops short, or only flies alongside', () => {
    const gate = helionGate;
    const pos = at(gate);
    const axis = axisOf(gate);
    const side = across(gate);
    const before = pos.clone().addScaledVector(axis, -40);
    const after = pos.clone().addScaledVector(axis, 40);
    // Round the outside of the frame.
    const outside = side.clone().multiplyScalar(gate.radius + JUMP.frame + JUMP.tube + 20);
    expect(crossedGate(gate, before.clone().add(outside), after.clone().add(outside))).toBe(false);
    // Short of the plane, and past it.
    expect(crossedGate(gate, before, pos.clone().addScaledVector(axis, -1))).toBe(false);
    expect(crossedGate(gate, pos.clone().addScaledVector(axis, 1), after)).toBe(false);
    // Along the face of the ring without going through.
    const face = pos.clone().addScaledVector(axis, -10);
    expect(crossedGate(gate, face.clone().addScaledVector(side, -100), face.clone().addScaledVector(side, 100))).toBe(false);
    // Standing still.
    expect(crossedGate(gate, before, before)).toBe(false);
    // The other system's gate is nowhere near.
    expect(crossedGate(carrowGate, before, after)).toBe(false);
  });

  it('cannot be skipped across by a fast ship between two frames', () => {
    const gate = helionGate;
    const pos = at(gate);
    const axis = axisOf(gate);
    // A cruise-drive step: thousands of units in one frame.
    for (const step of [200, 2000, 20_000, 200_000]) {
      const before = pos.clone().addScaledVector(axis, -step * 0.37);
      const after = pos.clone().addScaledVector(axis, step * 0.63);
      expect(crossedGate(gate, before, after), `${step}`).toBe(true);
    }
  });

  it('puts the ship out of the twin, as far off the middle as it went in, past the ring on the side it was heading', () => {
    const out = new Vector3();
    for (const gate of GATES) {
      const twin = gateById(gate.twin);
      const axis = axisOf(gate);
      const offset = across(gate).multiplyScalar(120).add(new Vector3(0, 60, 0));
      for (const way of [1, -1]) {
        const velocity = axis.clone().multiplyScalar(way * 300);
        const position = at(gate).add(offset).addScaledVector(axis, way * 3);
        exitPoint(gate, twin, position, velocity, out);
        const local = out.clone().sub(at(twin));
        const along = local.dot(axis);
        expect(along).toBeCloseTo(way * JUMP.exit, 1);
        const lateral = local.clone().addScaledVector(axis, -along);
        const lateralIn = offset.clone().addScaledVector(axis, -offset.dot(axis));
        expect(lateral.distanceTo(lateralIn)).toBeLessThan(0.01);
        // In the far system, clear of the ring it came out of, and not straight back through it.
        expect(starAt(out).id).toBe(twin.star);
        expect(crossedGate(twin, out, out.clone().addScaledVector(velocity, 5))).toBe(false);
      }
    }
  });

  it('never puts a ship out through the frame, however wide it scraped in', () => {
    const out = new Vector3();
    const gate = helionGate;
    const twin = carrowGate;
    const position = at(gate).add(across(gate).multiplyScalar(gate.radius + 3));
    exitPoint(gate, twin, position, axisOf(gate), out);
    const local = out.sub(at(twin));
    const along = local.dot(axisOf(twin));
    const lateral = Math.sqrt(local.lengthSq() - along * along);
    expect(lateral).toBeLessThanOrEqual(twin.radius * 0.9 + 0.01);
    expect(lateral).toBeLessThan(twin.radius - 20);
  });

  it('keeps the speed a ship went in with, short of a limit', () => {
    expect(exitSpeed(0)).toBe(0);
    expect(exitSpeed(240)).toBe(240);
    expect(exitSpeed(JUMP.speed)).toBe(JUMP.speed);
    expect(exitSpeed(9000)).toBe(JUMP.speed);
    // Out past the ring before the gate will take the ship again, even at a crawl... or resting.
    expect(JUMP.rest).toBeGreaterThan(1);
    expect(JUMP.exit).toBeGreaterThan(JUMP.tube * 4);
  });

  it('finds the nearest metal of the frame for a ship that strays wide', () => {
    const out = new Vector3();
    const gate = helionGate;
    const pos = at(gate);
    const side = across(gate);
    // On the axis nothing is in reach.
    expect(framePoint(gate, pos, out)).toBeNull();
    expect(framePoint(gate, pos.clone().addScaledVector(axisOf(gate), 500), out)).toBeNull();
    // Off it, the frame is straight out from the middle, in the plane of the ring.
    const ship = pos.clone().addScaledVector(side, 200).addScaledVector(axisOf(gate), 30);
    const hit = framePoint(gate, ship, out)!;
    expect(hit).toBe(out);
    expect(hit.distanceTo(pos)).toBeCloseTo(gate.radius + JUMP.frame, 3);
    expect(hit.clone().sub(pos).dot(axisOf(gate))).toBeCloseTo(0, 3);
    expect(hit.clone().sub(pos).normalize().dot(side)).toBeCloseTo(1, 5);
    // The opening is clear of the metal all the way across.
    expect(gate.radius + JUMP.frame - JUMP.tube).toBeGreaterThan(gate.radius);
  });
});

describe('a jump', () => {
  const run = () => new JumpRun(helionGate, carrowGate);
  const DT = 1 / 60;

  it('goes white, crosses once, holds, and clears', () => {
    const jump = run();
    expect(jump.stage).toBe('spool');
    expect(jump.white).toBe(0);
    const cues: string[] = [];
    let last = 0;
    let t = 0;
    while (jump.stage === 'spool') {
      const cue = jump.update(DT, true);
      if (cue) cues.push(cue);
      // Whitening all the way, never flickering back.
      expect(jump.white).toBeGreaterThanOrEqual(last);
      last = jump.white;
      t += DT;
      expect(t).toBeLessThan(5);
    }
    expect(cues).toEqual(['cross']);
    expect(t).toBeCloseTo(JUMP.spool, 1);
    expect(jump.white).toBe(1);
    // The ship is moved only while nothing can be seen.
    while (jump.stage === 'through') {
      expect(jump.update(DT, true)).toBeNull();
      t += DT;
    }
    expect(t).toBeGreaterThanOrEqual(JUMP.spool + JUMP.hold - DT);
    last = 1;
    let done = false;
    for (let i = 0; i < 600 && !done; i++) {
      done = jump.update(DT, true) === 'done';
      expect(jump.white).toBeLessThanOrEqual(last);
      last = jump.white;
    }
    expect(done).toBe(true);
    expect(jump.white).toBeCloseTo(0, 9);
  });

  it('stays white for as long as the far side is not ready, and no longer', () => {
    const jump = run();
    while (jump.stage === 'spool') jump.update(DT, false);
    for (let i = 0; i < 60 * 30; i++) {
      expect(jump.update(DT, false)).toBeNull();
      expect(jump.stage).toBe('through');
      expect(jump.white).toBe(1);
    }
    jump.update(DT, true);
    expect(jump.stage).toBe('clear');
  });

  it('is short when the far side is ready: about two seconds in all', () => {
    expect(JUMP.spool + JUMP.hold + JUMP.clear).toBeLessThan(2.5);
    expect(JUMP.spool + JUMP.hold + JUMP.clear).toBeGreaterThan(1.2);
    const jump = run();
    let t = 0;
    while (jump.update(DT, true) !== 'done') t += DT;
    expect(t).toBeCloseTo(JUMP.spool + JUMP.hold + JUMP.clear, 0);
  });

  it('survives a long frame without skipping the crossing', () => {
    const jump = run();
    // A hitch of several seconds mid-jump: still one crossing, then the rest in order.
    expect(jump.update(5, true)).toBe('cross');
    expect(jump.stage).toBe('through');
    expect(jump.update(5, true)).toBeNull();
    expect(jump.stage).toBe('clear');
    expect(jump.update(5, true)).toBe('done');
  });
});
