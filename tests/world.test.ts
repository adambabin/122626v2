import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { nearestSphere, routeAround, segmentBlocked, SPHERES, sunlightAt, type Sphere } from '../src/world/bodies';
import {
  BODIES,
  bodyById,
  bodyPosition,
  fieldById,
  FIELDS,
  GATES,
  navPointById,
  navPoints,
  POIS,
  RACE_ORIGINS,
  raceLocal,
  raceOrigin,
  RACES,
  starAt,
  starOf,
  starPosition,
  STARS,
  stationById,
  stationPosition,
  stationStar,
  STATIONS,
  SUN,
} from '../src/world/data';
import { Rng } from '../src/engine/rng';
import { buildGates } from '../src/systems/racing';
import { portHeading } from '../src/world/stations';

const sphere = (id: string): Sphere => SPHERES.find((s) => s.id === id)!;
const meridia = sphere('meridia');
/** Unit vector pointing from the sun through Meridia. */
const antiSun = meridia.center.clone().normalize();
/** A horizontal direction square to the sun line. */
const across = new Vector3(-antiSun.z, 0, antiSun.x).normalize();
/**
 * A level direction through Meridia that keeps well away from its moon Luneth,
 * so routing tests see one obstacle at a time.
 */
const level = new Vector3(1, 0, 1).normalize();
/** Far above the ecliptic, clear of everything. */
const OPEN_SPACE = new Vector3(50_000, 400_000, 20_000);

function altitudeOver(pos: Vector3): { altitude: number; id: string } {
  const nearest = nearestSphere(pos);
  return { altitude: nearest.altitude, id: nearest.sphere.id };
}

describe('world data', () => {
  it('uses unique ids across every kind of object', () => {
    const ids = [SUN.id, ...BODIES.map((b) => b.id), ...STATIONS.map((s) => s.id), ...FIELDS.map((f) => f.id), ...POIS.map((p) => p.id), ...RACES.map((r) => r.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it('gives everything a name and a description', () => {
    const named = [...BODIES, ...STATIONS, ...FIELDS, ...POIS, ...RACES];
    expect(new Set(named.map((n) => n.name)).size).toBe(named.length);
    for (const item of named) {
      expect(item.name.length, item.id).toBeGreaterThan(1);
      expect(item.blurb.length, item.id).toBeGreaterThan(20);
    }
  });

  it('has a varied system: many planets and moons, each visually distinct', () => {
    const planets = BODIES.filter((b) => b.kind === 'planet');
    const moons = BODIES.filter((b) => b.kind === 'moon');
    expect(planets.length).toBeGreaterThanOrEqual(8);
    expect(moons.length).toBeGreaterThanOrEqual(5);
    expect(new Set(BODIES.map((b) => b.surface)).size).toBeGreaterThanOrEqual(7);
    expect(new Set(BODIES.map((b) => b.seed)).size).toBe(BODIES.length);
    expect(new Set(BODIES.map((b) => b.palette.join())).size).toBe(BODIES.length);
    expect(BODIES.filter((b) => b.rings).length).toBeGreaterThanOrEqual(2);
  });

  it('resolves every reference', () => {
    for (const body of BODIES) {
      if (body.kind === 'moon') {
        expect(body.parent, body.id).toBeDefined();
        expect(bodyById(body.parent!).kind).toBe('planet');
      } else {
        expect(body.parent, body.id).toBeUndefined();
      }
    }
    for (const station of STATIONS) {
      if (station.body !== null) expect(() => bodyById(station.body!)).not.toThrow();
    }
    expect(Object.keys(RACE_ORIGINS).sort()).toEqual(RACES.map((r) => r.id).sort());
    for (const origin of Object.values(RACE_ORIGINS)) {
      if (origin.anchor === 'station') expect(() => stationById(origin.id)).not.toThrow();
      else if (origin.anchor === 'body') expect(() => bodyById(origin.id)).not.toThrow();
      else expect(() => fieldById(origin.id)).not.toThrow();
    }
  });

  it('lookup helpers reject unknown ids', () => {
    expect(() => bodyById('vulcan')).toThrow();
    expect(() => stationById('babylon-5')).toThrow();
    expect(() => fieldById('oort')).toThrow();
    expect(() => raceOrigin('monaco')).toThrow();
    expect(navPointById('nowhere')).toBeUndefined();
  });

  it('places planets on their orbits and moons around their parents', () => {
    for (const body of BODIES) {
      const pos = bodyPosition(body.id);
      // A planet circles its own star, a moon its planet.
      const centre = body.parent ? bodyPosition(body.parent) : starPosition(starOf(body));
      expect(Math.hypot(pos.x - centre.x, pos.z - centre.z)).toBeCloseTo(body.orbit, 3);
      expect(pos.y - centre.y).toBeCloseTo(body.lift, 6);
      expect(bodyPosition(body.id)).toBe(pos);
    }
  });

  it('keeps physical sizes in a playable range', () => {
    for (const body of BODIES) {
      expect(body.radius, body.id).toBeGreaterThanOrEqual(400);
      expect(body.radius, body.id).toBeLessThan(SUN.radius);
      expect(Math.abs(body.lift), body.id).toBeLessThan(body.orbit * 0.2);
      if (body.rings) {
        expect(body.rings.inner).toBeGreaterThan(body.radius * 1.1);
        expect(body.rings.outer).toBeGreaterThan(body.rings.inner);
      }
      if (body.atmosphere) expect(body.atmosphere.height).toBeLessThan(0.2);
    }
    for (const field of FIELDS) {
      expect(field.count).toBeGreaterThan(100);
      expect(field.count).toBeLessThanOrEqual(1000);
      expect(field.maxSize).toBeGreaterThan(field.minSize);
      expect(field.minSize).toBeGreaterThan(0);
      expect(field.flatten).toBeGreaterThan(0);
      expect(field.flatten).toBeLessThanOrEqual(1);
      expect(field.maxSize).toBeLessThan(field.radius * 0.1);
    }
    for (const poi of POIS) {
      expect(poi.scanRange).toBeGreaterThan(500);
      expect(poi.reward).toBeGreaterThan(0);
    }
  });

  it('covers every station type exactly once in Helion, and gives every other system a hub', () => {
    const kinds = (star: (typeof STARS)[number]) => STATIONS.filter((s) => stationStar(s) === star).map((s) => s.kind).sort();
    expect(kinds(SUN)).toEqual(['hub', 'industrial', 'mining', 'refinery', 'resort', 'science']);
    for (const star of STARS) {
      if (star === SUN) continue;
      expect(kinds(star), star.id).toContain('hub');
      // Enough ports that a board there has somewhere to send a pilot.
      expect(kinds(star).length, star.id).toBeGreaterThanOrEqual(3);
      expect(new Set(kinds(star)).size, star.id).toBe(kinds(star).length);
    }
  });
});

describe('world layout', () => {
  it('never overlaps two bodies, and keeps moons clear of their planets', () => {
    for (let i = 0; i < SPHERES.length; i++) {
      for (let j = i + 1; j < SPHERES.length; j++) {
        const a = SPHERES[i]!;
        const b = SPHERES[j]!;
        const gap = a.center.distanceTo(b.center) - a.radius - b.radius;
        expect(gap, `${a.id}/${b.id}`).toBeGreaterThan(Math.max(a.radius, b.radius) * 0.5);
      }
    }
    for (const body of BODIES) {
      if (!body.parent) continue;
      const parent = bodyById(body.parent);
      expect(body.orbit, body.id).toBeGreaterThan(parent.radius * 2 + body.radius);
      if (parent.rings) expect(Math.abs(body.orbit - (parent.rings.inner + parent.rings.outer) / 2), body.id).toBeGreaterThan((parent.rings.outer - parent.rings.inner) / 2 + body.radius);
    }
  });

  it('orders each star\'s planets outward from it with room between orbits', () => {
    for (const star of STARS) {
      const planets = BODIES.filter((b) => b.kind === 'planet' && starOf(b) === star);
      expect(planets.length, star.id).toBeGreaterThan(0);
      expect(planets[0]!.orbit, star.id).toBeGreaterThan(star.radius * 3);
      for (let i = 1; i < planets.length; i++) expect(planets[i]!.orbit, planets[i]!.id).toBeGreaterThan(planets[i - 1]!.orbit * 1.1);
    }
  });

  it('keeps stations clear of every planet, moon and the sun', () => {
    for (const station of STATIONS) {
      const pos = stationPosition(station);
      for (const s of SPHERES) {
        expect(pos.distanceTo(s.center), `${station.id} vs ${s.id}`).toBeGreaterThanOrEqual(s.radius * 1.15 + 400);
      }
      // Close enough to its planet to make a good view, though.
      if (station.body) {
        const body = bodyById(station.body);
        expect(pos.distanceTo(bodyPosition(body.id)), station.id).toBeLessThan(body.radius * 4);
      }
    }
  });

  it('parks planet-side stations over the day side, in full sunlight', () => {
    for (const station of STATIONS) {
      if (!station.body) continue;
      const pos = stationPosition(station);
      const centre = bodyPosition(station.body);
      const sunward = starPosition(stationStar(station)).clone().sub(centre).normalize();
      const phase = pos.clone().sub(centre).normalize().dot(sunward);
      expect(phase, station.id).toBeGreaterThan(Math.cos((60 * Math.PI) / 180));
      expect(sunlightAt(pos), station.id).toBe(1);
    }
  });

  it('points each docking port past its planet, with the lit side in view', () => {
    for (const station of STATIONS) {
      const pos = stationPosition(station);
      const heading = portHeading(station, pos, new Rng(station.seed));
      expect(heading.length(), station.id).toBeCloseTo(1, 9);
      if (!station.body) continue;
      const body = bodyById(station.body);
      const toBody = bodyPosition(station.body).clone().sub(pos);
      const distance = toBody.length();
      const off = Math.acos(heading.dot(toBody.clone().normalize()));
      // Flying straight out of the port misses the surface with room to spare...
      expect(Math.sin(off) * distance, station.id).toBeGreaterThanOrEqual(body.radius * 1.2);
      // ...and the planet still reaches well into a phone's field of view.
      const limb = off - Math.asin(body.radius / distance);
      expect(limb, station.id).toBeLessThan((35 * Math.PI) / 180);
      // The horizon the port looks along leans toward the sun.
      const sunward = starPosition(stationStar(station)).clone().sub(bodyPosition(station.body)).normalize();
      const side = heading.clone().addScaledVector(toBody.normalize(), -heading.dot(toBody)).normalize();
      expect(side.dot(sunward), station.id).toBeGreaterThan(0);
      // The sun itself stays out of frame, so the opening view is not glare.
      expect(Math.acos(heading.dot(sunward)), station.id).toBeGreaterThan((68 * Math.PI) / 180);
    }
  });

  it('keeps stations outside the asteroid fields', () => {
    for (const station of STATIONS) {
      for (const field of FIELDS) {
        const distance = stationPosition(station).distanceTo(new Vector3().fromArray(field.center));
        expect(distance, `${station.id} vs ${field.id}`).toBeGreaterThan(field.radius + 400);
      }
    }
  });

  it('keeps points of interest clear of every body', () => {
    for (const poi of POIS) {
      const pos = new Vector3().fromArray(poi.pos);
      for (const s of SPHERES) {
        expect(pos.distanceTo(s.center), `${poi.id} vs ${s.id}`).toBeGreaterThanOrEqual(s.radius * 1.15 + 300);
      }
    }
  });

  it('keeps whole asteroid fields clear of every body', () => {
    for (const field of FIELDS) {
      const centre = new Vector3().fromArray(field.center);
      for (const s of SPHERES) {
        expect(centre.distanceTo(s.center), `${field.id} vs ${s.id}`).toBeGreaterThanOrEqual(s.radius * 1.15 + field.radius);
      }
    }
    for (let i = 0; i < FIELDS.length; i++) {
      for (let j = i + 1; j < FIELDS.length; j++) {
        const a = FIELDS[i]!;
        const b = FIELDS[j]!;
        expect(new Vector3().fromArray(a.center).distanceTo(new Vector3().fromArray(b.center))).toBeGreaterThan(a.radius + b.radius);
      }
    }
  });

  it('puts the ring-ice field inside its planet\'s rings', () => {
    const field = fieldById('halo-ice');
    const halo = bodyById('halo');
    const distance = new Vector3().fromArray(field.center).distanceTo(bodyPosition('halo'));
    expect(distance).toBeGreaterThan(halo.rings!.inner);
    expect(distance).toBeLessThan(halo.rings!.outer);
    expect(field.tilt).toBe(halo.tilt);
    expect(field.ice).toBe(true);
  });

  it('fits each system inside the playable volume round its star', () => {
    for (const point of navPoints()) expect(point.pos.distanceTo(starPosition(starAt(point.pos))), point.id).toBeLessThan(1_800_000);
  });

  it('sets the systems further apart than anything can be seen', () => {
    // The far camera reaches eight million. Nothing in one system may come inside that of anything in another.
    const reach = 8_000_000;
    const points = navPoints();
    for (const a of points) {
      for (const b of points) {
        if (starAt(a.pos) === starAt(b.pos)) continue;
        expect(a.pos.distanceTo(b.pos), `${a.id}/${b.id}`).toBeGreaterThan(reach);
      }
    }
    // Near enough, all the same, that a ship's place is still exact to well under a metre.
    for (const point of points) expect(Math.abs(Math.fround(point.pos.x) - point.pos.x) + Math.abs(Math.fround(point.pos.z) - point.pos.z), point.id).toBeLessThan(1);
  });
});

describe('race courses in the world', () => {
  it('keeps every gate well clear of planets, moons and the sun', () => {
    for (const race of RACES) {
      buildGates(race).forEach((gate, i) => {
        for (const s of SPHERES) {
          const distance = gate.position.distanceTo(s.center);
          expect(distance, `${race.id} gate ${i} vs ${s.id}`).toBeGreaterThanOrEqual(s.radius * 1.15 + race.gateRadius);
          expect(distance - s.radius, `${race.id} gate ${i} altitude over ${s.id}`).toBeGreaterThanOrEqual(600);
        }
      });
    }
  });

  it('keeps the racing line between gates clear of every body', () => {
    for (const race of RACES) {
      const gates = buildGates(race);
      for (let i = 1; i < gates.length; i++) {
        const a = gates[i - 1]!.position;
        const b = gates[i]!.position;
        expect(segmentBlocked(a, b), `${race.id} ${i - 1}->${i}`).toBe(false);
        for (let t = 0; t <= 1; t += 0.05) {
          const { altitude, id } = altitudeOver(new Vector3().lerpVectors(a, b, t));
          expect(altitude, `${race.id} ${i - 1}->${i} over ${id}`).toBeGreaterThanOrEqual(500);
        }
      }
    }
  });

  it('gives a clear run-up to the start gate', () => {
    for (const race of RACES) {
      const start = buildGates(race)[0]!;
      const runUp = start.position.clone().addScaledVector(start.normal, -1500);
      expect(segmentBlocked(runUp, start.position), race.id).toBe(false);
      expect(altitudeOver(runUp).altitude, race.id).toBeGreaterThan(1500);
    }
  });

  it('keeps gates away from station structures', () => {
    for (const race of RACES) {
      buildGates(race).forEach((gate, i) => {
        for (const station of STATIONS) {
          expect(gate.position.distanceTo(stationPosition(station)), `${race.id} gate ${i} vs ${station.id}`).toBeGreaterThanOrEqual(300 + race.gateRadius);
        }
      });
    }
  });

  it('spaces consecutive gates at a flyable distance', () => {
    for (const race of RACES) {
      const gates = buildGates(race);
      for (let i = 1; i < gates.length; i++) {
        const gap = gates[i]!.position.distanceTo(gates[i - 1]!.position);
        expect(gap, `${race.id} ${i - 1}->${i}`).toBeGreaterThanOrEqual(300);
        expect(gap, `${race.id} ${i - 1}->${i}`).toBeLessThanOrEqual(3000);
        // The next gate must be in view: no turn tighter than about 75° at a gate.
        if (i < gates.length - 1) {
          const inbound = gates[i]!.position.clone().sub(gates[i - 1]!.position).normalize();
          const outbound = gates[i + 1]!.position.clone().sub(gates[i]!.position).normalize();
          expect(inbound.dot(outbound), `${race.id} turn at gate ${i}`).toBeGreaterThan(0.25);
        }
      }
    }
  });

  it('starts each course near its anchor and runs field races inside the field', () => {
    for (const race of RACES) {
      const origin = RACE_ORIGINS[race.id]!;
      const gates = buildGates(race);
      if (origin.anchor === 'station') {
        const station = stationPosition(stationById(origin.id));
        const distance = gates[0]!.position.distanceTo(station);
        expect(distance).toBeGreaterThan(800);
        expect(distance).toBeLessThan(5000);
      } else if (origin.anchor === 'body') {
        // A ring course: every gate between the ring's edges, and close to its plane.
        const body = bodyById(origin.id);
        expect(body.rings, race.id).toBeDefined();
        const centre = bodyPosition(origin.id);
        const normal = new Vector3(0, 1, 0).applyAxisAngle(new Vector3(0, 0, 1), (body.tilt * Math.PI) / 180);
        for (const gate of gates) {
          const from = gate.position.clone().sub(centre);
          const height = from.dot(normal);
          const radial = from.addScaledVector(normal, -height).length();
          expect(radial, race.id).toBeGreaterThan(body.rings!.inner);
          expect(radial, race.id).toBeLessThan(body.rings!.outer);
          expect(Math.abs(height), race.id).toBeLessThan(600);
        }
        // The course really does stitch through the ring: it changes side several times.
        const sides = gates.map((gate) => Math.sign(gate.position.clone().sub(centre).dot(normal)));
        expect(sides.filter((side, i) => i > 0 && side !== 0 && sides[i - 1] !== 0 && side !== sides[i - 1]).length, race.id).toBeGreaterThanOrEqual(4);
      } else {
        const field = fieldById(origin.id);
        const centre = new Vector3().fromArray(field.center);
        for (const gate of gates) expect(gate.position.distanceTo(centre), race.id).toBeLessThan(field.radius);
      }
    }
  });

  it('lays station courses out relative to the direction away from the planet', () => {
    const station = stationById('meridia-orbital');
    const planet = bodyPosition(station.body!);
    const stationDistance = stationPosition(station).distanceTo(planet);
    const outward = raceLocal('meridia-circuit', [1000, 0, 0]);
    const radial = new Vector3(station.offset[0], 0, station.offset[2]).normalize();
    const heading = RACE_ORIGINS['meridia-circuit']!.heading ?? 0;
    expect(outward.clone().normalize().dot(radial)).toBeCloseTo(Math.cos((heading * Math.PI) / 180), 9);
    expect(outward.length()).toBeCloseTo(1000, 6);
    expect(raceLocal('meridia-circuit', [0, 250, 0]).distanceTo(new Vector3(0, 250, 0))).toBe(0);
    // The whole circuit stays at least as far out as the station, and well clear of the moon.
    const moon = SPHERES.find((sphere) => sphere.id === 'luneth')!;
    for (const gate of buildGates(RACES.find((r) => r.id === 'meridia-circuit')!)) {
      expect(gate.position.distanceTo(planet)).toBeGreaterThan(stationDistance);
      expect(gate.position.distanceTo(moon.center) - moon.radius).toBeGreaterThan(2500);
    }
  });

  it('keeps rotated offsets the same length (a rigid transform)', () => {
    for (const race of RACES) {
      for (const point of race.path) {
        expect(raceLocal(race.id, point).length()).toBeCloseTo(Math.hypot(...point), 6);
      }
    }
    expect(raceLocal('unknown-race', [1, 2, 3]).toArray()).toEqual([1, 2, 3]);
  });
});

describe('navPoints', () => {
  it('lists every destination once, with a finite position and a size', () => {
    const points = navPoints();
    expect(points.length).toBe(STARS.length + BODIES.length + STATIONS.length + FIELDS.length + POIS.length + RACES.length + GATES.length);
    expect(new Set(points.map((p) => p.id)).size).toBe(points.length);
    for (const point of points) {
      expect(point.pos.toArray().every(Number.isFinite), point.id).toBe(true);
      expect(point.radius, point.id).toBeGreaterThan(0);
      expect(point.name.length, point.id).toBeGreaterThan(0);
      expect(navPointById(point.id)).toBe(point);
    }
    expect(navPoints()).toBe(points);
  });

  it('agrees with the placement helpers', () => {
    expect(navPointById(SUN.id)!.pos.length()).toBe(0);
    for (const body of BODIES) expect(navPointById(body.id)!.pos.equals(bodyPosition(body.id))).toBe(true);
    for (const station of STATIONS) expect(navPointById(station.id)!.pos.equals(stationPosition(station))).toBe(true);
    for (const race of RACES) expect(navPointById(race.id)!.pos.equals(raceOrigin(race.id))).toBe(true);
    for (const body of BODIES) expect(navPointById(body.id)!.type).toBe(body.kind);
  });

  it('never puts two destinations on top of each other', () => {
    const points = navPoints();
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        expect(points[i]!.pos.distanceTo(points[j]!.pos), `${points[i]!.id}/${points[j]!.id}`).toBeGreaterThan(500);
      }
    }
  });
});

describe('nearestSphere', () => {
  it('covers the sun and every body', () => {
    expect(SPHERES).toHaveLength(BODIES.length + STARS.length);
    expect(SPHERES.filter((s) => s.isStar).map((s) => s.id)).toEqual(STARS.map((star) => star.id));
    for (const star of STARS) expect(sphere(star.id).center.equals(starPosition(star))).toBe(true);
    for (const body of BODIES) {
      expect(sphere(body.id).radius).toBe(body.radius);
      expect(sphere(body.id).center.equals(bodyPosition(body.id))).toBe(true);
    }
  });

  it('reports altitude above the closest surface', () => {
    const above = meridia.center.clone().addScaledVector(across, meridia.radius + 750);
    const result = nearestSphere(above);
    expect(result.sphere.id).toBe('meridia');
    expect(result.altitude).toBeCloseTo(750, 6);
  });

  it('goes negative inside a body', () => {
    expect(nearestSphere(meridia.center).altitude).toBeCloseTo(-meridia.radius, 6);
    const atSun = nearestSphere(new Vector3());
    expect(atSun.sphere.isStar).toBe(true);
    expect(atSun.altitude).toBe(-SUN.radius);
  });

  it('measures to the surface, not the centre', () => {
    // Just above the small moon, although the big planet's centre is not much further.
    const luneth = sphere('luneth');
    const result = nearestSphere(luneth.center.clone().add(new Vector3(0, luneth.radius + 100, 0)));
    expect(result.sphere.id).toBe('luneth');
    for (const s of SPHERES) {
      const point = s.center.clone().add(new Vector3(0, s.radius + 50, 0));
      expect(nearestSphere(point).sphere.id).toBe(s.id);
    }
  });
});

describe('segmentBlocked', () => {
  const near = meridia.center.clone().addScaledVector(across, meridia.radius * 7);
  const far = meridia.center.clone().addScaledVector(across, -meridia.radius * 7);

  it('is blocked straight through a planet, in either direction', () => {
    expect(segmentBlocked(near, far)).toBe(true);
    expect(segmentBlocked(far, near)).toBe(true);
  });

  it('is clear when the line passes beside the planet', () => {
    const lift = new Vector3(0, meridia.radius * 1.5, 0);
    expect(segmentBlocked(near.clone().add(lift), far.clone().add(lift))).toBe(false);
    const graze = new Vector3(0, meridia.radius * 0.95, 0);
    expect(segmentBlocked(near.clone().add(graze), far.clone().add(graze))).toBe(true);
  });

  it('is clear when the segment stops short of the planet or points away', () => {
    const short = meridia.center.clone().addScaledVector(across, meridia.radius * 2.8);
    expect(segmentBlocked(near, short)).toBe(false);
    expect(segmentBlocked(near, near.clone().addScaledVector(across, meridia.radius * 12))).toBe(false);
    expect(segmentBlocked(near, near)).toBe(false);
  });

  it('honours the ignore argument', () => {
    expect(segmentBlocked(near, far, meridia)).toBe(false);
    expect(segmentBlocked(near, far, sphere('luneth'))).toBe(true);
  });

  it('sees the sun', () => {
    const r = SUN.radius;
    expect(segmentBlocked(new Vector3(-6 * r, 2 * r, 0), new Vector3(6 * r, -2 * r, 0))).toBe(true);
    expect(segmentBlocked(new Vector3(-6 * r, 2 * r, 0), new Vector3(6 * r, 4 * r, 0))).toBe(false);
  });

  it('is clear across open space', () => {
    expect(segmentBlocked(OPEN_SPACE, OPEN_SPACE.clone().add(new Vector3(300_000, 0, 300_000)))).toBe(false);
  });
});

describe('sunlightAt', () => {
  it('is full in open space, at the sun and on the day side of a planet', () => {
    expect(sunlightAt(OPEN_SPACE)).toBe(1);
    expect(sunlightAt(new Vector3())).toBe(1);
    expect(sunlightAt(meridia.center.clone().addScaledVector(antiSun, -meridia.radius * 1.5))).toBe(1);
    for (const station of STATIONS) expect(sunlightAt(stationPosition(station)), station.id).toBeGreaterThanOrEqual(0);
  });

  it('is dark directly behind a planet', () => {
    for (const s of SPHERES.filter((x) => !x.isStar)) {
      // Behind it as its own star sees it.
      const away = s.center.clone().sub(starPosition(starAt(s.center))).normalize();
      expect(sunlightAt(s.center.clone().addScaledVector(away, s.radius * 1.5)), s.id).toBe(0);
    }
  });

  it('fades smoothly through the penumbra at the edge of the shadow', () => {
    const behind = meridia.center.clone().addScaledVector(antiSun, meridia.radius * 2);
    let last = -1;
    let partial = 0;
    for (let offset = 0; offset <= meridia.radius * 2; offset += meridia.radius / 50) {
      const light = sunlightAt(behind.clone().addScaledVector(across, offset));
      expect(light).toBeGreaterThanOrEqual(0);
      expect(light).toBeLessThanOrEqual(1);
      expect(light).toBeGreaterThanOrEqual(last - 1e-9);
      if (light > 0.02 && light < 0.98) partial++;
      last = light;
    }
    expect(last).toBe(1);
    expect(partial).toBeGreaterThanOrEqual(3);
  });

  it('casts no shadow sunward or sideways of a planet', () => {
    expect(sunlightAt(meridia.center.clone().addScaledVector(across, meridia.radius * 3))).toBe(1);
    expect(sunlightAt(meridia.center.clone().add(new Vector3(0, meridia.radius * 3, 0)))).toBe(1);
  });

  it('lights the home station so new pilots see their ship', () => {
    expect(sunlightAt(stationPosition(stationById('meridia-orbital')))).toBe(1);
  });
});

describe('routeAround', () => {
  const out = new Vector3();

  it('goes direct when nothing is in the way', () => {
    const from = OPEN_SPACE;
    const to = OPEN_SPACE.clone().add(new Vector3(200_000, 0, -150_000));
    expect(routeAround(from, to, out)).toBeNull();
    expect(out.equals(to)).toBe(true);
    expect(routeAround(from, from, out)).toBeNull();
    expect(out.equals(from)).toBe(true);
  });

  it('goes direct to a destination that is itself a planet', () => {
    const from = meridia.center.clone().addScaledVector(level, meridia.radius * 19).add(new Vector3(0, meridia.radius * 2.1, 0));
    expect(routeAround(from, meridia.center, out)).toBeNull();
    expect(out.equals(meridia.center)).toBe(true);
  });

  it('detours round a planet that blocks the way', () => {
    const lift = new Vector3(0, meridia.radius * 0.36, 0);
    const from = meridia.center.clone().addScaledVector(level, meridia.radius * 16).add(lift);
    const to = meridia.center.clone().addScaledVector(level, -meridia.radius * 16).sub(lift);
    expect(segmentBlocked(from, to)).toBe(true);
    const blocker = routeAround(from, to, out);
    expect(blocker?.id).toBe('meridia');
    expect(out.distanceTo(meridia.center)).toBeGreaterThan(meridia.radius * 3);
    expect(segmentBlocked(from, out)).toBe(false);
    expect(segmentBlocked(out, to)).toBe(false);
    // A detour, not a tour: under a third longer than the straight line.
    expect(from.distanceTo(out) + out.distanceTo(to)).toBeLessThan(from.distanceTo(to) * 1.33);
  });

  it('gives a wide berth even on a path that would only graze the planet', () => {
    const lift = new Vector3(0, meridia.radius * 1.3, 0);
    const from = meridia.center.clone().addScaledVector(level, meridia.radius * 16).add(lift);
    const to = meridia.center.clone().addScaledVector(level, -meridia.radius * 16).add(lift);
    expect(segmentBlocked(from, to)).toBe(false);
    expect(routeAround(from, to, out)?.id).toBe('meridia');
    expect(out.y).toBeGreaterThan(meridia.center.y + meridia.radius * 3);
  });

  it('detours round the sun with extra room for the heat', () => {
    const from = new Vector3(-SUN.radius * 14, 500, 300);
    const to = new Vector3(SUN.radius * 14, 0, 0);
    const blocker = routeAround(from, to, out);
    expect(blocker?.isStar).toBe(true);
    expect(out.length()).toBeGreaterThan(SUN.radius * 4);
    expect(segmentBlocked(from, out)).toBe(false);
    expect(segmentBlocked(out, to)).toBe(false);
    // Neither leg may dip into the zone where the star cooks the hull.
    for (const [a, b] of [[from, out], [out, to]] as const) {
      for (let t = 0; t <= 1; t += 0.01) {
        expect(new Vector3().lerpVectors(a, b, t).length()).toBeGreaterThan(SUN.radius * 1.6);
      }
    }
  });

  it('still finds a way when the path runs dead through the centre (level flight)', () => {
    const from = meridia.center.clone().addScaledVector(level, meridia.radius * 14);
    const to = meridia.center.clone().addScaledVector(level, -meridia.radius * 14);
    expect(routeAround(from, to, out)?.id).toBe('meridia');
    expect(segmentBlocked(from, out)).toBe(false);
    expect(segmentBlocked(out, to)).toBe(false);
  });

  // Regression: a path through a body's exact centre has no "nearest side", and the sideways
  // fallback must not be parallel to the path itself (it once was, for vertical flight).
  it('still finds a way when the path runs dead through the centre (vertical flight)', () => {
    const from = meridia.center.clone().add(new Vector3(0, meridia.radius * 14, 0));
    const to = meridia.center.clone().add(new Vector3(0, -meridia.radius * 14, 0));
    expect(routeAround(from, to, out)?.id).toBe('meridia');
    expect(segmentBlocked(from, out)).toBe(false);
    expect(segmentBlocked(out, to)).toBe(false);
  });

  it('picks the first obstacle along the route', () => {
    // From beyond Luneth, through Luneth, then through Meridia.
    const luneth = sphere('luneth');
    const direction = meridia.center.clone().sub(luneth.center).normalize();
    const from = luneth.center.clone().addScaledVector(direction, -meridia.radius * 14);
    const to = meridia.center.clone().addScaledVector(direction, meridia.radius * 14);
    expect(routeAround(from, to, out)?.id).toBe('luneth');
    expect(routeAround(to, from, out)?.id).toBe('meridia');
  });

  it('guides a ship to every station from any side without hitting anything', () => {
    const directions: Vector3[] = [];
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      for (const tilt of [-0.5, 0, 0.5]) directions.push(new Vector3(Math.cos(angle), tilt, Math.sin(angle)).normalize());
    }
    const waypoint = new Vector3();
    for (const station of STATIONS) {
      const target = stationPosition(station);
      for (const direction of directions) {
        const pos = target.clone().addScaledVector(direction, 150_000);
        // Skip starts that happen to be inside a body's exclusion zone.
        if (nearestSphere(pos).altitude < 20_000) continue;
        let steps = 0;
        let lowest = Infinity;
        while (pos.distanceTo(target) > 500 && steps < 4000) {
          routeAround(pos, target, waypoint);
          const gap = pos.distanceTo(waypoint);
          pos.lerp(waypoint, Math.min(1, 400 / Math.max(gap, 1e-6)));
          lowest = Math.min(lowest, nearestSphere(pos).altitude);
          steps++;
        }
        const label = `${station.id} from (${direction.toArray().map((n) => n.toFixed(2)).join(', ')})`;
        expect(pos.distanceTo(target), `${label} never arrived`).toBeLessThanOrEqual(500);
        expect(lowest, `${label} flew too low`).toBeGreaterThan(300);
        // A sensible route: no more than about twice the straight-line distance.
        expect(steps * 400, `${label} wandered`).toBeLessThan(150_000 * 2.2);
      }
    }
  });

  it('honours a custom clearance', () => {
    const lift = new Vector3(0, meridia.radius * 2.5, 0);
    const from = meridia.center.clone().addScaledVector(level, meridia.radius * 16).add(lift);
    const to = meridia.center.clone().addScaledVector(level, -meridia.radius * 16).add(lift);
    expect(routeAround(from, to, out, 3)?.id).toBe('meridia');
    const tight = routeAround(from, to, out, 1.2);
    // With a tight clearance the minimum 6000-unit margin still applies, and 2.5 radii clears radius + 6000.
    expect(tight).toBeNull();
    expect(out.equals(to)).toBe(true);
  });
});
