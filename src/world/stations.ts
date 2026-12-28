import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  Quaternion,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
  type Scene,
} from 'three';
import { Rng } from '../engine/rng';
import { Builder, box, DARK, disc, GLASS, loft, plain, ring, STEEL, type Layer } from '../ship/shipgeo';
import type { ShipAssets } from '../ship/shipmesh';
import { segmentBlocked } from './bodies';
import { bodyById, bodyPosition, starOf, starPosition, stationPosition, STATIONS, type StationDef, type StationKind } from './data';

const HULL = new Color(0xb9bec6);
const HULL_WARM = new Color(0xc9b99a);
const PANEL = new Color(0x16264a);
const WINDOW = new Color(1, 0.86, 0.55);
const BAY = new Color(0.45, 0.85, 1);
/** Soft interior glow of a hangar mouth; the bright work is done by the guide lights. */
const BAY_DEEP = new Color(0.012, 0.04, 0.07);
const RED = new Color(1, 0.15, 0.1);
const GREEN = new Color(0.2, 1, 0.35);
const ACCENTS: Readonly<Record<StationKind, number>> = {
  hub: 0x2c58b0,
  industrial: 0xc8452c,
  mining: 0xe09a2c,
  refinery: 0x2a9a9a,
  resort: 0xd9dde2,
  science: 0x6a45b0,
};

function torus(radius: number, tube: number, z: number, radial = 10, tubular = 48): BufferGeometry {
  return plain(new TorusGeometry(radius, tube, radial, tubular)).translate(0, 0, z);
}

/** Cylinder along Z between z0 and z1. */
function tubeZ(r0: number, r1: number, z0: number, z1: number, n = 16): BufferGeometry {
  return loft([ring(z0, r0, r0, n), ring(z1, r1, r1, n)]);
}

/** Cylinder between two arbitrary points (spokes, booms, trusses). */
function strut(from: Vector3, to: Vector3, radius: number, n = 6): BufferGeometry {
  const length = from.distanceTo(to);
  const g = plain(new CylinderGeometry(radius, radius, length, n, 1));
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), to.clone().sub(from).normalize());
  g.applyQuaternion(q);
  const mid = from.clone().add(to).multiplyScalar(0.5);
  return g.translate(mid.x, mid.y, mid.z);
}

function sphere(radius: number, x: number, y: number, z: number): BufferGeometry {
  return plain(new SphereGeometry(radius, 20, 14)).translate(x, y, z);
}

/** Solar wing: a flat panel on a boom reaching out along +X or -X. */
function solarWing(b: Builder, x0: number, length: number, width: number, z: number, side: 1 | -1): void {
  const boomEnd = x0 + length;
  b.add(strut(new Vector3(side * x0 * 0.4, 0, z), new Vector3(side * boomEnd, 0, z), 3), STEEL);
  const cells = 5;
  const cell = (length * 0.82) / cells;
  for (let i = 0; i < cells; i++) {
    b.add(box(cell * 0.92, 1.2, width, side * (x0 + length * 0.16 + cell * (i + 0.5)), 0, z), PANEL);
  }
}

/** A row of lit windows around a circle of radius r at depth z. */
function windowRing(b: Builder, r: number, z: number, count: number, size: number): void {
  for (let i = 0; i < count; i++) {
    if (i % 5 === 4) continue;
    const a = (i / count) * Math.PI * 2;
    const pane = box(size * 1.6, size, size * 0.2).rotateX(Math.PI / 2);
    pane.rotateZ(a - Math.PI / 2).translate(Math.cos(a) * r, Math.sin(a) * r, z);
    b.add(pane, WINDOW, 'lights');
  }
}

interface StationModel {
  builder: Builder;
  /** Visual + collision radius. */
  radius: number;
  /** Docking port, in station space. */
  port: Vector3;
}

function buildStation(def: StationDef): StationModel {
  const rng = new Rng(def.seed * 97 + 3);
  const accent = new Color(ACCENTS[def.kind]);
  const b = new Builder(HULL, accent, BAY);
  const add = (g: BufferGeometry, color: Color = HULL, layer: Layer = 'hull') => b.add(g, color, layer, 0.8);
  let radius = 400;
  const port = new Vector3(0, 0, -260);

  const dockingBay = (z: number, r: number) => {
    add(tubeZ(r, r * 1.25, z, z - r * 0.9), DARK);
    const glowDisc = disc(r * 0.95, 0, 0, z - r * 0.5).rotateY(Math.PI);
    b.add(glowDisc, BAY_DEEP, 'lights');
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.navLight(new Vector3(Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78, z - r * 0.55), BAY, r * 0.05);
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      b.navLight(new Vector3(Math.cos(a) * r * 1.3, Math.sin(a) * r * 1.3, z - r * 0.9), i % 2 ? RED : WINDOW, r * 0.07);
    }
    port.set(0, 0, z - r * 0.9 - 60);
  };

  switch (def.kind) {
    case 'hub': {
      // Twin counter-set habitat wheels on a long spindle.
      add(tubeZ(34, 34, -220, 220, 18));
      add(tubeZ(52, 52, -60, 60, 18), accent);
      for (const z of [-110, 110]) {
        add(torus(300, 26, z, 12, 64), z < 0 ? HULL : HULL_WARM);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + (z > 0 ? 0.5 : 0);
          add(strut(new Vector3(0, 0, z), new Vector3(Math.cos(a) * 300, Math.sin(a) * 300, z), 7), STEEL);
        }
        windowRing(b, 327, z, 80, 5);
        windowRing(b, 300, z + 27, 64, 4);
      }
      solarWing(b, 60, 300, 90, 215, 1);
      solarWing(b, 60, 300, 90, 215, -1);
      add(sphere(46, 0, 0, 236), DARK);
      add(loft([ring(250, 3, 3, 6), ring(360, 1, 1, 6)]), STEEL);
      dockingBay(-220, 60);
      radius = 340;
      break;
    }
    case 'industrial': {
      // A truss spine carrying foundry blocks, tanks and a yard gantry.
      add(box(40, 40, 640, 0, 0, 0), STEEL);
      for (let i = 0; i < 7; i++) add(box(58, 58, 10, 0, 0, -300 + i * 100), DARK);
      for (let i = 0; i < 4; i++) {
        const z = -210 + i * 120;
        const side = i % 2 ? 1 : -1;
        add(box(120, 90, 90, side * 82, rng.range(-20, 20), z), i % 2 ? HULL : HULL_WARM);
        add(box(8, 30, 60, side * 146, 0, z), accent);
        for (let k = 0; k < 4; k++) b.add(box(6, 4, 1.5, side * (40 + k * 26), 30, z - 46), WINDOW, 'lights');
      }
      for (const [x, y] of [[-70, 70], [70, 70], [-70, -70], [70, -70]] as const) {
        add(loft([ring(120, 6, 6, 14), ring(140, 38, 38, 14), ring(260, 38, 38, 14), ring(280, 6, 6, 14)].map((loop) => loop.map((p) => p.add(new Vector3(x, y, 0))))), accent);
      }
      add(torus(170, 12, -60, 8, 40), STEEL);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        add(strut(new Vector3(0, 0, -60), new Vector3(Math.cos(a) * 170, Math.sin(a) * 170, -60), 5), STEEL);
      }
      solarWing(b, 30, 220, 70, 300, 1);
      solarWing(b, 30, 220, 70, 300, -1);
      dockingBay(-320, 52);
      radius = 330;
      break;
    }
    case 'mining': {
      // Processing towers bolted onto a captured rock.
      const rock = plain(new SphereGeometry(1, 14, 10));
      const p = rock.getAttribute('position');
      const v = new Vector3();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const bump = 1 + 0.18 * Math.sin(v.x * 5 + 1) * Math.sin(v.y * 4) + 0.14 * Math.sin(v.z * 6 + v.x * 3);
        p.setXYZ(i, v.x * 210 * bump, v.y * 160 * bump, v.z * 190 * bump + 110);
      }
      add(rock, new Color(0x5a5048));
      add(box(260, 26, 200, 0, 0, -110), STEEL);
      add(tubeZ(40, 40, -330, -100, 14));
      add(tubeZ(60, 46, -200, -120, 14), accent);
      for (const x of [-95, 95]) {
        add(box(50, 150, 50, x, 60, -130), HULL_WARM);
        add(box(56, 10, 56, x, 138, -130), accent);
        for (let k = 0; k < 5; k++) b.add(box(5, 4, 1.5, x - 14 + k * 7, 100, -156), WINDOW, 'lights');
      }
      for (let i = 0; i < 6; i++) add(box(34, 34, 60, -90 + (i % 3) * 90, -36, -70 - Math.floor(i / 3) * 70), i % 2 ? accent : DARK);
      add(strut(new Vector3(0, 0, -330), new Vector3(0, 190, -380), 4), STEEL);
      b.navLight(new Vector3(0, 190, -380), RED, 5);
      dockingBay(-330, 46);
      radius = 300;
      break;
    }
    case 'refinery': {
      // A cluster of pressure spheres around a spine with a long scoop boom.
      add(tubeZ(30, 30, -260, 260, 16));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const z = i % 2 ? 70 : -70;
        add(sphere(72, Math.cos(a) * 120, Math.sin(a) * 120, z), i % 2 ? HULL_WARM : HULL);
        add(strut(new Vector3(0, 0, z), new Vector3(Math.cos(a) * 60, Math.sin(a) * 60, z), 10), STEEL);
        add(torus(73, 4, 0, 6, 24).rotateX(Math.PI / 2).translate(Math.cos(a) * 120, Math.sin(a) * 120, z), accent);
      }
      add(loft([ring(260, 30, 30, 16), ring(300, 90, 90, 16), ring(470, 110, 110, 16)], true, false), DARK);
      add(torus(110, 8, 470, 8, 32), accent);
      add(torus(190, 10, -160, 8, 40), STEEL);
      windowRing(b, 200, -160, 48, 4);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        add(strut(new Vector3(0, 0, -160), new Vector3(Math.cos(a) * 190, Math.sin(a) * 190, -160), 5), STEEL);
      }
      dockingBay(-260, 50);
      radius = 360;
      break;
    }
    case 'resort': {
      // One slender, elegant wheel with a glass garden dome at the hub.
      add(torus(380, 18, 0, 12, 80));
      add(torus(380, 6, 22, 6, 80), accent);
      windowRing(b, 399, 0, 120, 4);
      windowRing(b, 380, -19, 96, 3.5);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        add(strut(new Vector3(0, 0, 0), new Vector3(Math.cos(a) * 380, Math.sin(a) * 380, 0), 4), STEEL);
      }
      add(tubeZ(60, 60, -70, 70, 20), HULL_WARM);
      b.add(sphere(74, 0, 0, 70).scale(1, 1, 0.8).translate(0, 0, 14), GLASS, 'glass', 0.9);
      add(torus(62, 5, 70, 6, 28), accent);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        b.navLight(new Vector3(Math.cos(a) * 40, Math.sin(a) * 40, 96), new Color(0.6, 1, 0.7), 3);
      }
      add(tubeZ(24, 24, -180, -70, 14));
      dockingBay(-180, 44);
      radius = 400;
      break;
    }
    case 'science':
    default: {
      // Small and spindly: a core sphere, dishes and instrument booms.
      add(sphere(70, 0, 0, 0));
      add(torus(72, 5, 0, 6, 28), accent);
      add(tubeZ(22, 22, -170, 170, 12), STEEL);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.4;
        const tip = new Vector3(Math.cos(a) * 170, Math.sin(a) * 170, 60);
        add(strut(new Vector3(0, 0, 60), tip, 3), STEEL);
        const dish = loft([ring(0, 46, 46, 14), ring(16, 6, 6, 14)]);
        dish.lookAt(tip.clone().normalize());
        add(dish.translate(tip.x, tip.y, tip.z), HULL_WARM);
      }
      solarWing(b, 30, 150, 50, 150, 1);
      solarWing(b, 30, 150, 50, 150, -1);
      windowRing(b, 71, 18, 20, 3.5);
      b.navLight(new Vector3(0, 0, 178), RED, 4);
      dockingBay(-170, 36);
      radius = 210;
      break;
    }
  }
  // Approach lights: pairs of buoys marking the way in, widening with distance
  // so that from outside they read as a funnel pointing at the port.
  for (let i = 1; i <= 7; i++) {
    const z = port.z - 40 - i * 105;
    const spread = 30 + i * 15;
    const size = 1.5 + i * 0.45;
    for (const side of [-1, 1]) {
      b.navLight(new Vector3(side * spread, 0, z), side < 0 ? RED : GREEN, size);
      b.navLight(new Vector3(0, side * spread, z), BAY, size * 0.8);
    }
  }
  return { builder: b, radius, port };
}

/**
 * Which way a station's docking port faces. Beside a planet the port looks
 * along the horizon toward the sunlit side, so every launch opens on a lit
 * planet filling one side of the view; the heading is kept shallow enough
 * that flying straight out clears the surface by a quarter of a radius.
 */
export function portHeading(def: StationDef, position: Vector3, rng: Rng, out = new Vector3()): Vector3 {
  if (!def.body) return out.set(rng.gauss(), rng.gauss() * 0.4, rng.gauss()).normalize();
  const body = bodyById(def.body);
  const centre = bodyPosition(def.body);
  const toBody = new Vector3().subVectors(centre, position);
  const distance = toBody.length() / body.radius;
  toBody.normalize();
  // The part of the horizon that leans toward the sun is the lit one.
  const sunward = starPosition(starOf(body)).clone().sub(centre).normalize();
  const side = sunward.clone().addScaledVector(toBody, -sunward.dot(toBody));
  if (side.lengthSq() < 0.04) {
    // Right over the noon point every horizon is lit: take a level one.
    side.crossVectors(toBody, new Vector3(0, 1, 0));
    if (side.dot(sunward) < 0) side.negate();
  }
  side.normalize();
  const clear = Math.asin(Math.min(1, 1.25 / distance));
  const angle = Math.max(clear, (55 * Math.PI) / 180);
  return out.copy(toBody).multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle)).normalize();
}

export class Station {
  /** Shuttles come and go here. False for a rock nobody has made a port of yet. */
  lively = true;
  readonly group = new Group();
  readonly position = new Vector3();
  /** World-space docking port, refreshed as the station turns. */
  readonly port = new Vector3();
  readonly radius: number;
  private readonly portLocal: Vector3;
  private readonly beacon: Sprite;
  private readonly spinAxis = new Vector3(0, 0, 1);
  private readonly disposables: { dispose(): void }[] = [];

  constructor(
    readonly def: StationDef,
    assets: ShipAssets,
  ) {
    stationPosition(def, this.position);
    const model = buildStation(def);
    const geo = model.builder.build(0.02);
    this.radius = model.radius;
    this.portLocal = model.port;
    this.group.add(new Mesh(geo.hull, assets.hull));
    if (geo.glass) this.group.add(new Mesh(geo.glass, assets.glass));
    this.group.add(new Mesh(geo.lights, assets.lights));
    this.disposables.push(geo.hull, geo.lights);
    if (geo.glass) this.disposables.push(geo.glass);

    const rng = new Rng(def.seed * 13 + 5);
    this.group.position.copy(this.position);
    this.group.quaternion.setFromUnitVectors(new Vector3(0, 0, -1), portHeading(def, this.position, rng));

    // A bright strobe so the station can be picked out from far away.
    const material = new SpriteMaterial({ map: assets.glow, color: 0xbfe6ff, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
    this.beacon = new Sprite(material);
    this.beacon.position.copy(this.portLocal).multiplyScalar(0.2).add(new Vector3(0, this.radius * 0.2, 0));
    this.group.add(this.beacon);
    this.disposables.push(material);
    this.group.visible = false;
    this.updatePort();
  }

  private updatePort(): void {
    this.port.copy(this.portLocal).applyQuaternion(this.group.quaternion).add(this.position);
  }

  update(dt: number, time: number, cameraPosition: Vector3): void {
    const distance = cameraPosition.distanceTo(this.position);
    const visible = distance < 88_000 && !segmentBlocked(cameraPosition, this.position);
    this.group.visible = visible;
    if (!visible) return;
    this.group.rotateOnAxis(this.spinAxis, dt * 0.035);
    this.updatePort();
    // Double-flash strobe; grows with distance so it stays a visible point.
    const phase = (time * 0.7 + this.def.seed * 0.37) % 1;
    const flash = phase < 0.06 || (phase > 0.14 && phase < 0.2) ? 1 : 0.12;
    this.beacon.scale.setScalar((60 + distance * 0.012) * flash);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}

export class Stations {
  readonly list: Station[];

  constructor(scene: Scene, assets: ShipAssets) {
    this.list = STATIONS.map((def) => new Station(def, assets));
    for (const station of this.list) scene.add(station.group);
  }

  byId(id: string): Station | undefined {
    return this.list.find((s) => s.def.id === id);
  }

  update(dt: number, time: number, cameraPosition: Vector3): void {
    for (const station of this.list) station.update(dt, time, cameraPosition);
  }

  /** Nearest station and its distance. */
  nearest(position: Vector3): { station: Station; distance: number } {
    let best = this.list[0]!;
    let bestDistance = Infinity;
    for (const station of this.list) {
      const d = position.distanceTo(station.position);
      if (d < bestDistance) {
        bestDistance = d;
        best = station;
      }
    }
    return { station: best, distance: bestDistance };
  }

  dispose(): void {
    for (const station of this.list) station.dispose();
  }
}
