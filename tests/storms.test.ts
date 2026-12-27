import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { qualityProfile } from '../src/engine/quality';
import { BODIES, Surface } from '../src/world/data';
import { horizonAngle, STORM, StormLights, surfaceUv } from '../src/world/storms';

const DT = 1 / 60;
const spot = { u: 0, v: 0 };

/** The direction the planet sphere puts at these map coordinates. */
function direction(u: number, v: number): Vector3 {
  const phi = u * Math.PI * 2;
  const theta = (1 - v) * Math.PI;
  return new Vector3(-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta));
}

/** Angle between two places on the map, in radians. */
function apart(u0: number, v0: number, u1: number, v1: number): number {
  return direction(u0, v0).angleTo(direction(u1, v1));
}

describe('finding a place on a planet\'s map', () => {
  it('agrees with the sphere the planets are drawn on', () => {
    for (const [u, v] of [[0, 0.5], [0.25, 0.5], [0.5, 0.5], [0.75, 0.5], [0.1, 0.8], [0.62, 0.21], [0.999, 0.4]] as const) {
      surfaceUv(direction(u, v), spot);
      expect(spot.u).toBeCloseTo(u, 6);
      expect(spot.v).toBeCloseTo(v, 6);
    }
  });

  it('puts north at the top and keeps u between 0 and 1', () => {
    expect(surfaceUv(new Vector3(0, 1, 0), spot).v).toBeCloseTo(1, 6);
    expect(surfaceUv(new Vector3(0, -1, 0), spot).v).toBeCloseTo(0, 6);
    for (let i = 0; i < 50; i++) {
      const a = i * 0.37;
      surfaceUv(new Vector3(Math.cos(a), Math.sin(a * 0.7) * 0.9, Math.sin(a)).normalize(), spot);
      expect(spot.u).toBeGreaterThanOrEqual(0);
      expect(spot.u).toBeLessThan(1);
      expect(spot.v).toBeGreaterThanOrEqual(0);
      expect(spot.v).toBeLessThanOrEqual(1);
    }
    // Rounding past the ends of the range is harmless.
    expect(Number.isFinite(surfaceUv(new Vector3(0, 1.0000001, 0), spot).v)).toBe(true);
  });
});

describe('how much of a globe is in view', () => {
  it('is nothing at the surface, more from further out, and never the whole half', () => {
    expect(horizonAngle(1000, 1000)).toBe(0);
    expect(horizonAngle(1000, 900)).toBe(0);
    expect(horizonAngle(1000, 1100)).toBeGreaterThan(0.3);
    expect(horizonAngle(1000, 2000)).toBeCloseTo(Math.PI / 3, 6);
    expect(horizonAngle(1000, 1e9)).toBeLessThan(Math.PI / 2);
    expect(horizonAngle(1000, 4000)).toBeGreaterThan(horizonAngle(1000, 2000));
  });
});

describe('lightning in the cloud tops', () => {
  const storm = (rate = 1, seed = 5) => new StormLights(rate, new Rng(seed));

  it('starts dark', () => {
    const lights = storm();
    expect(lights.flashes.length).toBe(STORM.slots);
    expect(lights.lit).toBe(false);
    for (const flash of lights.flashes) expect(flash.z).toBe(0);
  });

  it('strikes about as often as it is told to', () => {
    for (const rate of [0.4, 1.1]) {
      const lights = storm(rate, 11);
      let strikes = 0;
      const seconds = 600;
      for (let t = 0; t < seconds; t += DT) strikes += lights.update(DT, 0.3, 0.5, 0.8, true);
      expect(strikes / seconds).toBeGreaterThan(rate * 0.7);
      expect(strikes / seconds).toBeLessThan(rate * 1.3);
    }
  });

  it('lands every strike on the part of the globe in view', () => {
    for (const [u, v, horizon] of [[0.3, 0.5, 0.8], [0.02, 0.55, 0.4], [0.97, 0.3, 0.6], [0.5, 0.85, 0.5], [0.4, 0.12, 0.3]] as const) {
      const lights = storm(3, 23);
      let seen = 0;
      for (let t = 0; t < 120; t += DT) {
        if (lights.update(DT, u, v, horizon, true) === 0) continue;
        for (const flash of lights.flashes) {
          if (flash.z <= 0) continue;
          seen++;
          expect(flash.x).toBeGreaterThanOrEqual(0);
          expect(flash.x).toBeLessThan(1);
          expect(flash.y).toBeGreaterThanOrEqual(STORM.polar);
          expect(flash.y).toBeLessThanOrEqual(1 - STORM.polar);
          expect(flash.w).toBeGreaterThanOrEqual(STORM.size[0]);
          expect(flash.w).toBeLessThanOrEqual(STORM.size[1]);
          // Over the horizon is out of sight. The map pinches toward the poles, so allow for that.
          const slack = v > 0.8 || v < 0.2 ? 0.25 : 0.06;
          expect(apart(u, v, flash.x, flash.y), `${u},${v}`).toBeLessThan(Math.min(horizon, STORM.spread) + slack);
        }
      }
      expect(seen).toBeGreaterThan(100);
    }
  });

  it('spreads its strikes over the view, not all in one spot', () => {
    const lights = storm(3, 31);
    const places = new Set<string>();
    let furthest = 0;
    for (let t = 0; t < 60; t += DT) {
      if (lights.update(DT, 0.5, 0.5, 0.7, true) === 0) continue;
      for (const flash of lights.flashes) {
        if (flash.z <= 0) continue;
        places.add(`${flash.x.toFixed(3)},${flash.y.toFixed(3)}`);
        furthest = Math.max(furthest, apart(0.5, 0.5, flash.x, flash.y));
      }
    }
    expect(places.size).toBeGreaterThan(60);
    expect(furthest).toBeGreaterThan(0.45);
  });

  it('is a flicker: bright at once, gone within a second, sometimes struck again down the same channel', () => {
    const lights = storm(0.2, 41);
    let restruck = 0;
    let strikes = 0;
    for (let trial = 0; trial < 400 && strikes < 60; trial++) {
      // Run until a strike begins.
      let began = 0;
      for (let t = 0; t < 60 && began === 0; t += DT) began = lights.update(DT, 0.5, 0.5, 0.7, true);
      if (began === 0) continue;
      strikes++;
      const flash = lights.flashes.reduce((a, b) => (b.z > a.z ? b : a));
      expect(flash.z).toBeGreaterThan(0.5);
      expect(flash.z).toBeLessThanOrEqual(1);
      const place = [flash.x, flash.y];
      let last = flash.z;
      let rises = 0;
      // Watch it out, with nothing new allowed to start.
      for (let t = 0; t < 1; t += DT) {
        lights.update(DT, 0.5, 0.5, 0.7, false);
        if (flash.z > last + 0.05) rises++;
        last = flash.z;
        expect([flash.x, flash.y]).toEqual(place);
      }
      expect(flash.z).toBe(0);
      expect(rises).toBeLessThan(STORM.strokes[1]);
      if (rises > 0) restruck++;
    }
    expect(strikes).toBeGreaterThanOrEqual(40);
    // Most strikes are more than one stroke, but not all.
    expect(restruck).toBeGreaterThan(strikes * 0.4);
    expect(restruck).toBeLessThan(strikes);
    expect(lights.lit).toBe(false);
  });

  it('never has more alight than the shader draws', () => {
    const lights = storm(20, 3);
    for (let t = 0; t < 30; t += DT) {
      lights.update(DT, 0.5, 0.5, 0.7, true);
      expect(lights.flashes.length).toBe(STORM.slots);
      for (const flash of lights.flashes) {
        expect(flash.z).toBeGreaterThanOrEqual(0);
        expect(flash.z).toBeLessThanOrEqual(1);
      }
    }
  });

  it('holds its fire while nobody is near, without saving strikes up', () => {
    const lights = storm(2, 17);
    for (let t = 0; t < 300; t += DT) expect(lights.update(DT, 0.5, 0.5, 0.7, false)).toBe(0);
    expect(lights.lit).toBe(false);
    // Arriving after five minutes away does not set off a backlog.
    let burst = 0;
    for (let t = 0; t < 0.5; t += DT) burst += lights.update(DT, 0.5, 0.5, 0.7, true);
    expect(burst).toBeLessThanOrEqual(3);
  });

  it('is the same storm every time for the same planet', () => {
    const a = storm(1, 99);
    const b = storm(1, 99);
    for (let t = 0; t < 20; t += DT) {
      a.update(DT, 0.2, 0.6, 0.5, true);
      b.update(DT, 0.2, 0.6, 0.5, true);
    }
    expect(a.flashes.map((f) => f.toArray())).toEqual(b.flashes.map((f) => f.toArray()));
  });
});

describe('weather and polar lights across the system', () => {
  const withAurora = BODIES.filter((body) => body.aurora);
  const withStorms = BODIES.filter((body) => body.storms);

  it('gives polar lights to the living worlds and every gas giant, and to nothing without air', () => {
    expect(withAurora.map((b) => b.id).sort()).toEqual(['abyss', 'bellows', 'cryon', 'halo', 'meridia', 'sorrel', 'tempest']);
    for (const body of BODIES) if (body.surface === Surface.Gas) expect(body.aurora, body.id).toBeDefined();
    for (const body of withAurora) expect(body.atmosphere, body.id).toBeDefined();
  });

  it('keeps each oval near its pole, thin, and its own colour', () => {
    const colours = new Set<number>();
    for (const body of withAurora) {
      const aurora = body.aurora!;
      expect(aurora.latitude, body.id).toBeGreaterThanOrEqual(60);
      expect(aurora.latitude + aurora.width * 3, body.id).toBeLessThan(90);
      expect(aurora.width).toBeGreaterThan(1);
      expect(aurora.width).toBeLessThanOrEqual(5);
      expect(aurora.strength).toBeGreaterThan(0.4);
      expect(aurora.strength).toBeLessThanOrEqual(1);
      expect(aurora.fringe).not.toBe(aurora.color);
      colours.add(aurora.color);
    }
    expect(colours.size).toBe(withAurora.length);
  });

  it('puts lightning only where there is cloud to hold it', () => {
    expect(withStorms.length).toBeGreaterThanOrEqual(5);
    for (const body of withStorms) {
      const cloudy = body.clouds !== undefined || body.surface === Surface.Gas || body.surface === Surface.Cloudy;
      expect(cloudy, body.id).toBe(true);
      expect(body.storms!.rate).toBeGreaterThan(0.2);
      expect(body.storms!.rate).toBeLessThanOrEqual(1.5);
    }
    // The great storm world has the most of it.
    const busiest = withStorms.reduce((a, b) => (b.storms!.rate > a.storms!.rate ? b : a));
    expect(busiest.id).toBe('tempest');
    // Airless rocks have neither.
    for (const body of BODIES) if (!body.atmosphere) expect(body.storms ?? body.aurora, body.id).toBeUndefined();
  });

  it('saves the dearer planet touches for phones that can afford them', () => {
    expect(qualityProfile('low', 3).planetExtras).toBe(false);
    for (const level of ['auto', 'medium', 'high'] as const) expect(qualityProfile(level, 3).planetExtras).toBe(true);
  });
});
