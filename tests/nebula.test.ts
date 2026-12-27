import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { COMMODITIES } from '../src/systems/economy';
import { STATION_SAFE_RANGE, TERRITORIES, territoryAt } from '../src/systems/factions';
import { cloudById, cloudCentre, depthIn, fogAt, hazeAt, Lightning, MURK, murkAt, RICH_GOODS, sightAt } from '../src/systems/nebula';
import { BODIES, bodyPosition, CLOUDS, FIELDS, GATES, navPoints, POIS, raceOrigin, RACES, starById, STATIONS, stationPosition, stationStar, SUN } from '../src/world/data';

const DT = 1 / 60;

describe('the clouds', () => {
  it('are the Lantern and the Emberveil, each the body of a nebula on the chart', () => {
    expect(CLOUDS.map((c) => c.id)).toEqual(['lantern', 'emberveil']);
    for (const cloud of CLOUDS) {
      const poi = POIS.find((p) => p.id === cloud.id);
      expect(poi, cloud.id).toBeDefined();
      expect(poi!.kind).toBe('nebula');
      expect(cloudCentre(cloud).toArray()).toEqual(poi!.pos);
      expect(cloudById(cloud.id)).toBe(cloud);
      expect(cloud.tints.length).toBeGreaterThanOrEqual(4);
      // Found by flying into it, not from outside.
      expect(poi!.scanRange).toBeLessThan(cloud.radius);
      expect(poi!.scanRange).toBeGreaterThan(cloud.radius * 0.6);
    }
    expect(cloudById('nowhere')).toBeUndefined();
    // Every nebula on the chart has a body.
    for (const poi of POIS) if (poi.kind === 'nebula') expect(cloudById(poi.id), poi.id).toBeDefined();
  });

  it('do not overlap each other', () => {
    for (const a of CLOUDS) for (const b of CLOUDS) if (a !== b) expect(cloudCentre(a).distanceTo(cloudCentre(b))).toBeGreaterThan(a.radius + b.radius + 50_000);
  });

  it('swallow no station, planet, rock field or race, and stay off a station\'s doorstep', () => {
    for (const cloud of CLOUDS) {
      const centre = cloudCentre(cloud);
      for (const station of STATIONS) expect(stationPosition(station).distanceTo(centre), `${cloud.id} and ${station.id}`).toBeGreaterThan(cloud.radius + STATION_SAFE_RANGE + 20_000);
      for (const body of BODIES) expect(bodyPosition(body.id).distanceTo(centre), `${cloud.id} and ${body.id}`).toBeGreaterThan(cloud.radius + body.radius + 20_000);
      expect(centre.length()).toBeGreaterThan(cloud.radius + SUN.radius + 100_000);
      for (const field of FIELDS) expect(new Vector3().fromArray(field.center).distanceTo(centre), `${cloud.id} and ${field.id}`).toBeGreaterThan(cloud.radius + field.radius + 20_000);
      for (const race of RACES) expect(raceOrigin(race.id).distanceTo(centre), `${cloud.id} and ${race.id}`).toBeGreaterThan(cloud.radius + 30_000);
    }
  });

  it('leave the straight run between any two stations clear', () => {
    // Cruising from station to station never clips a cloud by accident. Nor does the run out to the
    // gate: nobody flies straight between systems, they fly to the gate and on from the far one.
    const ports = [...STATIONS.map((s) => ({ star: stationStar(s), pos: stationPosition(s) })), ...GATES.map((g) => ({ star: starById(g.star), pos: new Vector3().fromArray(g.pos) }))];
    for (const cloud of CLOUDS) {
      const centre = cloudCentre(cloud);
      for (const { star, pos: a } of ports) {
        for (const { star: other, pos: b } of ports) {
          if (a === b || star !== other) continue;
          const along = b.clone().sub(a);
          const t = Math.max(0, Math.min(1, centre.clone().sub(a).dot(along) / along.lengthSq()));
          const nearest = a.clone().addScaledVector(along, t);
          expect(nearest.distanceTo(centre), cloud.id).toBeGreaterThan(cloud.radius + 2000);
        }
      }
    }
  });

  it('are somebody\'s ground: the Nacre keep the Lantern and pirates wait in the Emberveil', () => {
    expect(territoryAt(cloudCentre(cloudById('lantern')!))?.faction).toBe('nacre');
    const ember = territoryAt(cloudCentre(cloudById('emberveil')!));
    expect(ember?.faction).toBe('pirate');
    // The whole cloud is theirs, and a little beyond.
    const ground = TERRITORIES.find((t) => t.anchor === 'emberveil')!;
    expect(ground.radius).toBeGreaterThanOrEqual(cloudById('emberveil')!.radius);
  });

  it('can be set as a destination like anywhere else', () => {
    for (const cloud of CLOUDS) expect(navPoints().find((p) => p.id === cloud.id)?.type).toBe('poi');
  });
});

describe('how deep in a cloud a ship is', () => {
  const cloud = CLOUDS[0]!;
  const centre = cloudCentre(cloud);
  const at = (fraction: number) => centre.clone().add(new Vector3(cloud.radius * fraction, 0, 0));

  it('is nothing outside and at the very edge', () => {
    expect(depthIn(cloud, at(1.5))).toBe(0);
    expect(depthIn(cloud, at(1))).toBe(0);
    expect(depthIn(cloud, new Vector3())).toBe(0);
  });

  it('thickens smoothly over the outer part and is full from there to the heart', () => {
    let last = 0;
    for (let f = 1; f >= 0; f -= 0.02) {
      const depth = depthIn(cloud, at(f));
      expect(depth).toBeGreaterThanOrEqual(last);
      // No step anywhere: two percent of the radius never changes it by much.
      expect(depth - last).toBeLessThan(0.09);
      last = depth;
    }
    expect(depthIn(cloud, at(1 - MURK.ramp))).toBeCloseTo(1, 6);
    expect(depthIn(cloud, at(0.3))).toBe(1);
    expect(depthIn(cloud, centre)).toBe(1);
    expect(depthIn(cloud, at(1 - MURK.ramp / 2))).toBeCloseTo(0.5, 6);
  });

  it('is the same in every direction', () => {
    const offsets = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, -1), new Vector3(1, 1, 1).normalize()];
    const depths = offsets.map((o) => depthIn(cloud, centre.clone().addScaledVector(o, cloud.radius * 0.8)));
    for (const depth of depths) expect(depth).toBeCloseTo(depths[0]!, 6);
  });

  it('finds the cloud a ship is in, or none', () => {
    expect(murkAt(new Vector3(0, 0, 250_000))).toEqual({ cloud: null, depth: 0 });
    for (const each of CLOUDS) {
      const inside = murkAt(cloudCentre(each));
      expect(inside.cloud).toBe(each);
      expect(inside.depth).toBe(1);
    }
    // The same object can be filled again without allocating.
    const reuse = { cloud: CLOUDS[1]!, depth: 0.7 };
    expect(murkAt(new Vector3(0, 0, 250_000), reuse)).toBe(reuse);
    expect(reuse).toEqual({ cloud: null, depth: 0 });
  });
});

describe('what the gas does', () => {
  it('leaves sight unlimited outside and closes it in with depth', () => {
    expect(sightAt(0)).toBe(Infinity);
    expect(sightAt(0.001)).toBeLessThanOrEqual(MURK.sightEdge);
    expect(sightAt(0.5)).toBeCloseTo((MURK.sightEdge + MURK.sightDeep) / 2, 6);
    expect(sightAt(1)).toBe(MURK.sightDeep);
    expect(sightAt(3)).toBe(MURK.sightDeep);
    let last = Infinity;
    for (let d = 0.05; d <= 1; d += 0.05) {
      expect(sightAt(d)).toBeLessThan(last);
      last = sightAt(d);
    }
  });

  it('still lets a fight happen in the thick of it, at knife range', () => {
    // Inside gun range of every ship, and far enough to see a ship before hitting it.
    expect(MURK.sightDeep).toBeGreaterThanOrEqual(800);
    expect(MURK.sightDeep).toBeLessThan(2000);
    expect(MURK.sightEdge).toBeGreaterThan(MURK.sightDeep * 3);
  });

  it('fogs and hazes in step with depth, and not at all outside', () => {
    expect(fogAt(0)).toBe(0);
    expect(hazeAt(0)).toBe(0);
    expect(fogAt(1)).toBe(MURK.fog);
    expect(hazeAt(1)).toBe(MURK.haze);
    expect(fogAt(-1)).toBe(0);
    expect(hazeAt(2)).toBe(MURK.haze);
    expect(hazeAt(0.5)).toBeCloseTo(MURK.haze / 2, 6);
    // Never a blank screen: something of the outside always shows.
    expect(MURK.haze).toBeLessThan(0.95);
  });

  it('hides a ship at the limit of sight almost completely, and one close by hardly at all', () => {
    // Three's exponential-squared fog: 1 - exp(-(density * distance)^2).
    const hidden = (distance: number) => 1 - Math.exp(-((MURK.fog * distance) ** 2));
    expect(hidden(MURK.sightDeep)).toBeGreaterThan(0.6);
    expect(hidden(MURK.sightDeep * 1.6)).toBeGreaterThan(0.95);
    expect(hidden(150)).toBeLessThan(0.05);
  });

  it('holds dear things for whoever scoops them', () => {
    const bases = COMMODITIES.map((c) => c.base).sort((a, b) => a - b);
    const median = (bases[Math.floor((bases.length - 1) / 2)]! + bases[Math.ceil((bases.length - 1) / 2)]!) / 2;
    expect(RICH_GOODS.length).toBeGreaterThanOrEqual(3);
    for (const id of RICH_GOODS) {
      const commodity = COMMODITIES.find((c) => c.id === id);
      expect(commodity, id).toBeDefined();
      expect(commodity!.base).toBeGreaterThan(median);
    }
    expect(MURK.finds).toBeGreaterThan(1);
  });
});

describe('lightning', () => {
  it('never strikes outside a cloud or at its thin edge', () => {
    const sky = new Lightning(new Rng(3));
    for (let t = 0; t < 600; t += DT) {
      expect(sky.update(DT, 0)).toBe(false);
      expect(sky.update(DT, 0.15)).toBe(false);
    }
    expect(sky.flash).toBe(0);
  });

  it('strikes every several seconds in the thick of it', () => {
    const sky = new Lightning(new Rng(11));
    let strikes = 0;
    let last = 0;
    const gaps: number[] = [];
    for (let t = 0; t < 600; t += DT) {
      if (sky.update(DT, 1)) {
        if (strikes > 0) gaps.push(t - last);
        last = t;
        strikes++;
      }
    }
    expect(strikes).toBeGreaterThan(600 / MURK.strikeEvery[1] - 2);
    expect(strikes).toBeLessThan(600 / MURK.strikeEvery[0] + 2);
    for (const gap of gaps) {
      expect(gap).toBeGreaterThan(MURK.strikeEvery[0] - 0.1);
      expect(gap).toBeLessThan(MURK.strikeEvery[1] + 0.1);
    }
  });

  it('strikes less often where the gas is thinner', () => {
    const count = (depth: number) => {
      const sky = new Lightning(new Rng(5));
      let strikes = 0;
      for (let t = 0; t < 900; t += DT) if (sky.update(DT, depth)) strikes++;
      return strikes;
    };
    expect(count(0.4)).toBeLessThan(count(1) * 0.6);
    expect(count(0.4)).toBeGreaterThan(0);
  });

  it('is a hard flash that is gone within a second, sometimes flickering on the way', () => {
    const sky = new Lightning(new Rng(21));
    let flickers = 0;
    let strikes = 0;
    for (let t = 0; t < 400; t += DT) {
      if (!sky.update(DT, 1)) continue;
      strikes++;
      expect(sky.flash).toBe(1);
      expect(sky.bearing.length()).toBeCloseTo(1, 6);
      // Follow this one strike down, at a depth where no new one can begin.
      let before = sky.flash;
      let rose = false;
      for (let s = 0; s < 1; s += DT) {
        sky.update(DT, 0);
        if (sky.flash > before + 0.05) rose = true;
        before = sky.flash;
      }
      if (rose) flickers++;
      expect(sky.flash).toBe(0);
    }
    expect(strikes).toBeGreaterThan(20);
    expect(flickers).toBeGreaterThan(strikes * 0.3);
    expect(flickers).toBeLessThan(strikes * 0.9);
  });

  it('goes dark at once when told to', () => {
    const sky = new Lightning(new Rng(2));
    while (!sky.update(DT, 1));
    expect(sky.flash).toBe(1);
    sky.calm();
    expect(sky.flash).toBe(0);
    for (let s = 0; s < 0.5; s += DT) sky.update(DT, 0);
    expect(sky.flash).toBe(0);
  });
});
