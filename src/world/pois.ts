import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  Sprite,
  SpriteMaterial,
  Vector3,
  type BufferGeometry,
  type Scene,
  type Texture,
} from 'three';
import { Rng } from '../engine/rng';
import { Builder, box, DARK, loft, ring, STEEL } from '../ship/shipgeo';
import type { ShipAssets } from '../ship/shipmesh';
import { CLOUDS, POIS, type PoiDef } from './data';

/**
 * Points of interest: the hand-placed oddities that reward exploring off the
 * shipping lanes — a derelict, a relay beacon, a nebula, a comet, an alien
 * artifact and a pirate hideout.
 */

const NEAR_RANGE = 85_000;

/** A lumpy rock: an icosphere pushed around by a few random bumps. */
function lumpyGeometry(radius: number, seed: number, detail: number): BufferGeometry {
  const geometry = new IcosahedronGeometry(radius, detail);
  const rng = new Rng(seed);
  const bumps = Array.from({ length: 14 }, () => ({
    dir: new Vector3(rng.gauss(), rng.gauss(), rng.gauss()).normalize(),
    amount: rng.range(-0.28, 0.22),
    width: rng.range(0.35, 0.9),
  }));
  const position = geometry.getAttribute('position');
  const v = new Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i);
    const n = v.clone().normalize();
    let scale = 1;
    for (const bump of bumps) {
      const d = Math.max(0, n.dot(bump.dir) - (1 - bump.width)) / bump.width;
      scale += bump.amount * d * d;
    }
    v.multiplyScalar(scale);
    position.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export class Poi {
  readonly position = new Vector3();
  /** Near-scene model (hidden beyond the near camera's range). */
  readonly group = new Group();
  /** Far-scene glow visible from across the system, if any. */
  readonly farGroup = new Group();
  /** Solid radius for collisions; 0 = nothing to hit. */
  radius = 0;
  private readonly spin = new Vector3();
  private blinker: Sprite | null = null;
  private blinkSize = 1;
  private tail: Sprite[] = [];
  private readonly disposables: { dispose(): void }[] = [];

  constructor(
    readonly def: PoiDef,
    assets: ShipAssets,
    glow: Texture,
  ) {
    this.position.fromArray(def.pos);
    this.group.position.copy(this.position);
    this.farGroup.position.copy(this.position);
    const rng = new Rng(def.pos[0] * 0.01 + def.pos[2] * 0.003);
    const sprite = (color: number, opacity = 1): Sprite => {
      const material = new SpriteMaterial({ map: glow, color, opacity, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
      this.disposables.push(material);
      return new Sprite(material);
    };
    const addBuilt = (b: Builder, uv: number) => {
      const geo = b.build(uv);
      this.group.add(new Mesh(geo.hull, assets.hull), new Mesh(geo.lights, assets.lights));
      this.disposables.push(geo.hull, geo.lights);
      if (geo.glass) {
        this.group.add(new Mesh(geo.glass, assets.glass));
        this.disposables.push(geo.glass);
      }
    };
    const rock = (radius: number, color: number, seed: number): Mesh => {
      const material = new MeshStandardMaterial({ color, roughness: 1, metalness: 0, flatShading: true });
      const geometry = lumpyGeometry(radius, seed, 3);
      this.disposables.push(material, geometry);
      return new Mesh(geometry, material);
    };

    switch (def.kind) {
      case 'derelict': {
        // A broken-backed bulk freighter, 800 m of cold metal.
        const rust = new Color(0x4a3a30);
        const b = new Builder(new Color(0x3c4046), rust, new Color(0x000000));
        b.tube([{ z: -400, rx: 14, ry: 12 }, { z: -330, rx: 52, ry: 40 }, { z: -60, rx: 58, ry: 44, color: rust }, { z: -30, rx: 40, ry: 30, color: rust }], 12, 4);
        b.tube([{ z: 40, rx: 36, ry: 28 }, { z: 80, rx: 58, ry: 44 }, { z: 330, rx: 60, ry: 46, color: DARK }, { z: 400, rx: 44, ry: 36, color: DARK }], 12, 4);
        b.add(box(10, 10, 110, 12, -6, 5), STEEL); // the one spar still holding her together
        for (let i = 0; i < 6; i++) b.add(box(46, 30, 60, i % 2 ? 78 : -78, 0, -290 + i * 42), i % 3 ? rust : STEEL);
        for (const x of [-34, 34]) b.add(loft([ring(400, 20, 20, 10, 2, 0, x), ring(430, 26, 26, 10, 2, 0, x)], true, false), DARK);
        b.add(box(6, 150, 6, 0, 80, 200), STEEL);
        addBuilt(b, 0.02);
        this.spin.set(0.011, 0.004, 0.007);
        this.radius = 150;
        this.blinker = sprite(0xff3a2a);
        this.blinker.position.set(0, 160, 200);
        this.blinkSize = 26;
        this.group.add(this.blinker);
        break;
      }
      case 'beacon': {
        const b = new Builder(new Color(0xc8ccd2), new Color(0xe09a2c), new Color(0x9ad0ff));
        b.tube([{ z: -26, rx: 5, ry: 5 }, { z: -18, rx: 9, ry: 9 }, { z: 18, rx: 9, ry: 9, color: b.secondary }, { z: 26, rx: 5, ry: 5 }], 8, 2);
        b.addPair(box(46, 0.6, 16, 34, 0, 0), new Color(0x1c2a5a));
        b.add(loft([ring(-44, 20, 20, 12), ring(-30, 3, 3, 12)]), STEEL);
        b.add(box(1.2, 60, 1.2, 0, 34, 10), STEEL);
        addBuilt(b, 0.06);
        this.spin.set(0, 0.12, 0);
        this.radius = 30;
        this.blinker = sprite(0x9affc0);
        this.blinker.position.set(0, 66, 10);
        this.blinkSize = 40;
        this.group.add(this.blinker);
        break;
      }
      case 'nebula': {
        // Big, soft, overlapping sprites. Few of them: when the player flies
        // inside, each one fills the screen and overdraw is the real cost.
        // The cloud's own colours and size; a nebula with no body keeps the Lantern's.
        const cloud = CLOUDS.find((c) => c.id === def.id);
        const tints = cloud ? cloud.tints : [0xff5aa0, 0x5ac8ff, 0x8a5aff, 0xffa05a, 0x5affc8];
        const size = (cloud ? cloud.radius : 20_000) / 20_000;
        for (let i = 0; i < 9; i++) {
          // Bright enough to be seen for what it is from well outside, where it is the thing to steer for.
          const s = sprite(tints[i % tints.length]!, rng.range(0.1, 0.19));
          s.position.set(rng.gauss() * 8000 * size, rng.gauss() * 4200 * size, rng.gauss() * 8000 * size);
          s.scale.setScalar(rng.range(20_000, 38_000) * size);
          this.farGroup.add(s);
        }
        const core = sprite(cloud ? cloud.flash : 0xfff0e0, 0.5);
        core.scale.setScalar(5000 * size);
        this.farGroup.add(core);
        break;
      }
      case 'comet': {
        const nucleus = rock(220, 0x8a9aa6, 31);
        this.group.add(nucleus);
        this.spin.set(0.02, 0.05, 0.01);
        this.radius = 230;
        const coma = sprite(0xbfeaff, 0.55);
        coma.scale.setScalar(5200);
        this.farGroup.add(coma);
        // Tails point away from the sun: a straight blue ion tail and a
        // shorter, warmer dust tail that lags behind it.
        const away = this.position.clone().normalize();
        const lag = new Vector3(-away.z, 0.15, away.x).normalize();
        for (let i = 1; i <= 12; i++) {
          const f = i / 12;
          const ion = sprite(0x7ac8ff, 0.3 * (1 - f) + 0.02);
          ion.position.copy(away).multiplyScalar(f * 46_000);
          ion.scale.setScalar(3000 + f * 9000);
          this.farGroup.add(ion);
          this.tail.push(ion);
          if (i <= 8) {
            const dust = sprite(0xffe2b0, 0.16 * (1 - i / 8) + 0.02);
            dust.position.copy(away).multiplyScalar(f * 30_000).addScaledVector(lag, f * f * 16_000);
            dust.scale.setScalar(3600 + f * 12_000);
            this.farGroup.add(dust);
          }
        }
        break;
      }
      case 'artifact': {
        // 1 : 4 : 9. Light slides off it; nothing reflects quite right.
        const material = new MeshStandardMaterial({ color: 0x020203, roughness: 0.08, metalness: 1 });
        const geometry = new BoxGeometry(40, 160, 360);
        this.disposables.push(material, geometry);
        this.group.add(new Mesh(geometry, material));
        const halo = sprite(0x8a5aff, 0.5);
        halo.scale.setScalar(900);
        halo.renderOrder = -1;
        this.group.add(halo);
        this.blinker = halo;
        this.blinkSize = 900;
        this.spin.set(0.004, 0.009, 0);
        this.radius = 150;
        break;
      }
      case 'hideout': {
        this.group.add(rock(520, 0x4a443e, 77));
        const b = new Builder(new Color(0x3a3a3e), new Color(0x8a1c1c), new Color(0xff5a3a));
        b.tube([{ z: 380, rx: 60, ry: 44 }, { z: 620, rx: 70, ry: 50, color: b.secondary }, { z: 660, rx: 50, ry: 36 }], 8, 4);
        b.add(box(240, 12, 90, 0, 0, 640), DARK);
        b.add(box(14, 220, 14, 150, 110, 560), STEEL);
        b.add(box(14, 220, 14, -150, 110, 560), STEEL);
        b.navLight(new Vector3(150, 224, 560), new Color(1, 0.15, 0.1), 5);
        b.navLight(new Vector3(-150, 224, 560), new Color(1, 0.15, 0.1), 5);
        addBuilt(b, 0.02);
        this.spin.set(0, 0.006, 0);
        this.radius = 560;
        this.blinker = sprite(0xff3a2a);
        this.blinker.position.set(0, 60, 690);
        this.blinkSize = 70;
        this.group.add(this.blinker);
        break;
      }
    }
  }

  update(dt: number, time: number, viewer: Vector3): void {
    const distance = viewer.distanceTo(this.position);
    const near = distance < NEAR_RANGE;
    this.group.visible = near;
    if (!near) return;
    if (this.spin.lengthSq() > 0) {
      this.group.rotation.x += this.spin.x * dt;
      this.group.rotation.y += this.spin.y * dt;
      this.group.rotation.z += this.spin.z * dt;
    }
    if (this.blinker) {
      if (this.def.kind === 'artifact') {
        this.blinker.scale.setScalar(this.blinkSize * (0.85 + 0.15 * Math.sin(time * 0.7)));
      } else {
        const phase = (time * 0.5) % 1;
        const on = phase < 0.08 ? 1 : 0.15;
        this.blinker.scale.setScalar((this.blinkSize + distance * 0.01) * on);
      }
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}

export class Pois {
  readonly list: Poi[];

  constructor(nearScene: Scene, farScene: Scene, assets: ShipAssets, glow: Texture) {
    this.list = POIS.map((def) => new Poi(def, assets, glow));
    for (const poi of this.list) {
      nearScene.add(poi.group);
      if (poi.farGroup.children.length) farScene.add(poi.farGroup);
    }
  }

  byId(id: string): Poi | undefined {
    return this.list.find((p) => p.def.id === id);
  }

  update(dt: number, time: number, viewer: Vector3): void {
    for (const poi of this.list) poi.update(dt, time, viewer);
  }

  dispose(): void {
    for (const poi of this.list) poi.dispose();
  }
}
