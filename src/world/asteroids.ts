import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MirroredRepeatWrapping,
  Points,
  ShaderMaterial,
  Sphere as BoundingSphere,
  Vector3,
  type PerspectiveCamera,
  type Scene,
  type Texture,
} from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Baker } from '../engine/bake';
import { NOISE_GLSL } from '../engine/glsl';
import { Rng } from '../engine/rng';
import { FIELDS, starAt, starPosition, type FieldDef } from './data';

const DEG = Math.PI / 180;
const CELL = 420;
/** Rocks at or below this radius can be broken up with lasers (mining). */
export const MINEABLE_RADIUS = 42;
const VISIBLE_RANGE = 75_000;
/** The main belt, between Rustfall and Tempest. Three of the asteroid fields are its densest clumps. */
const BELT_RADIUS = 500_000;

const ROCK_BAKE = /* glsl */ `
${NOISE_GLSL}
void main() {
  vec3 p = vec3(vUv * 6.0, 1.7);
  float grain = fbm(p * 3.0, 6) * 0.5 + 0.5;
  float broad = fbm(p * 0.8 + 9.0, 4) * 0.5 + 0.5;
  vec3 w = worley(p * 1.6);
  float pits = smoothstep(0.0, 0.35, w.x);
  float v = (0.45 + 0.4 * grain + 0.25 * broad) * (0.55 + 0.45 * pits);
  outColor = vec4(vec3(clamp(v, 0.0, 1.0)), 1.0);
}
`;

const ROCK_VERT = /* glsl */ `
attribute vec3 aOffset;
attribute vec3 aScale;
attribute vec3 aAxis;
attribute vec2 aSpin;
attribute float aTint;
uniform float uTime;
varying vec3 vNormal;
varying vec2 vUv;
varying float vTint;
vec3 rotate(vec3 v, vec4 q) {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}
void main() {
  float half_ = (uTime * aSpin.x + aSpin.y) * 0.5;
  vec4 q = vec4(aAxis * sin(half_), cos(half_));
  vec3 local = rotate(position * aScale, q);
  vNormal = rotate(normal / aScale, q);
  // Box-projected UVs, chosen per vertex from the dominant normal axis.
  vec3 an = abs(normal);
  vUv = (an.y > an.x && an.y > an.z ? position.xz : an.x > an.z ? position.zy : position.xy) * 0.9;
  vTint = aTint;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(local + aOffset, 1.0);
}
`;

const ROCK_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uColor;
uniform vec3 uAmbient;
uniform float uGloss;
uniform vec3 uViewDir;
varying vec3 vNormal;
varying vec2 vUv;
varying float vTint;
void main() {
  vec3 N = normalize(vNormal);
  float detail = texture2D(uMap, vUv).r;
  vec3 albedo = uColor * vTint * (0.35 + 1.1 * detail);
  float ndl = max(dot(N, uSunDir), 0.0);
  vec3 col = albedo * (uSunColor * ndl + uAmbient);
  if (uGloss > 0.0) {
    vec3 H = normalize(uSunDir + uViewDir);
    col += uSunColor * pow(max(dot(N, H), 0.0), 40.0) * uGloss * detail;
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function rockGeometry(detail: number, seed: number): BufferGeometry {
  const rng = new Rng(seed);
  const base = new IcosahedronGeometry(1, detail);
  const flat = base.index ? base.toNonIndexed() : base;
  const geometry = new BufferGeometry();
  const position = flat.getAttribute('position').clone() as BufferAttribute;
  // Lumpy displacement from a few random directional bumps — identical
  // positions get identical offsets, so the mesh stays watertight.
  const lumps = Array.from({ length: 9 }, () => ({
    dir: new Vector3(rng.gauss(), rng.gauss(), rng.gauss()).normalize(),
    amp: rng.range(-0.28, 0.24),
    sharp: rng.range(1.5, 5),
  }));
  const v = new Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).normalize();
    let r = 1;
    for (const lump of lumps) r += lump.amp * Math.pow(Math.max(0, v.dot(lump.dir)), lump.sharp);
    r += 0.05 * Math.sin(v.x * 13 + seed) * Math.sin(v.y * 11) * Math.sin(v.z * 17);
    v.multiplyScalar(r);
    position.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.setAttribute('position', position);
  base.dispose();
  return toCreasedNormals(geometry, 0.9);
}

export interface RockHit {
  field: AsteroidField;
  index: number;
  /** World-space centre of the rock. */
  center: Vector3;
  radius: number;
}

export class AsteroidField {
  readonly center = new Vector3();
  /** Rock centres relative to the field centre. */
  readonly offsets: Float32Array;
  readonly radii: Float32Array;
  readonly health: Float32Array;
  readonly count: number;
  private readonly grid = new Map<number, number[]>();
  private readonly meshes: Mesh<InstancedBufferGeometry, ShaderMaterial>[] = [];
  /** For each rock: which mesh and which instance slot draws it. */
  private readonly slot: { mesh: number; index: number }[] = [];
  private readonly local = new Vector3();

  constructor(
    readonly def: FieldDef,
    density: number,
    keepouts: readonly { pos: Vector3; radius: number }[],
    rockGeos: readonly [BufferGeometry, BufferGeometry],
    material: ShaderMaterial,
    scene: Scene,
  ) {
    this.center.fromArray(def.center);
    const rng = new Rng(def.seed);
    const wanted = Math.round(def.count * density);
    const offsets: number[] = [];
    const radii: number[] = [];
    const tilt = (def.tilt ?? 0) * DEG;
    const p = new Vector3();
    const world = new Vector3();
    const zAxis = new Vector3(0, 0, 1);
    for (let i = 0; i < wanted; i++) {
      const z = rng.range(-1, 1);
      const a = rng.range(0, Math.PI * 2);
      const s = Math.sqrt(1 - z * z);
      const dist = def.radius * Math.cbrt(rng.next());
      p.set(s * Math.cos(a) * dist, z * dist * def.flatten, s * Math.sin(a) * dist);
      if (tilt) p.applyAxisAngle(zAxis, tilt);
      const radius = def.minSize * Math.pow(def.maxSize / def.minSize, Math.pow(rng.next(), 2.6));
      world.copy(p).add(this.center);
      if (keepouts.some((k) => k.pos.distanceTo(world) < k.radius + radius)) continue;
      offsets.push(p.x, p.y, p.z);
      radii.push(radius);
    }
    this.count = radii.length;
    this.offsets = new Float32Array(offsets);
    this.radii = new Float32Array(radii);
    this.health = new Float32Array(this.count);

    // Split by size: the few big rocks get the detailed mesh, the many
    // small ones a cheap mesh, keeping vertex load low.
    const groups: number[][] = [[], []];
    for (let i = 0; i < this.count; i++) groups[this.radii[i]! > 70 ? 1 : 0]!.push(i);
    const bounds = new BoundingSphere(new Vector3(), def.radius + def.maxSize * 1.5);
    groups.forEach((indices, m) => {
      const n = indices.length;
      const geometry = new InstancedBufferGeometry();
      const source = rockGeos[m]!;
      geometry.setAttribute('position', source.getAttribute('position'));
      geometry.setAttribute('normal', source.getAttribute('normal'));
      const aOffset = new Float32Array(n * 3);
      const aScale = new Float32Array(n * 3);
      const aAxis = new Float32Array(n * 3);
      const aSpin = new Float32Array(n * 2);
      const aTint = new Float32Array(n);
      indices.forEach((rock, k) => {
        const r = this.radii[rock]!;
        aOffset.set(this.offsets.subarray(rock * 3, rock * 3 + 3), k * 3);
        aScale[k * 3] = r * rng.range(0.78, 1.2);
        aScale[k * 3 + 1] = r * rng.range(0.7, 1.1);
        aScale[k * 3 + 2] = r * rng.range(0.78, 1.2);
        const axis = p.set(rng.gauss(), rng.gauss(), rng.gauss()).normalize();
        aAxis.set([axis.x, axis.y, axis.z], k * 3);
        // Big rocks turn slowly; small ones tumble.
        aSpin[k * 2] = (rng.range(0.05, 0.5) * rng.sign() * 30) / (r + 30);
        aSpin[k * 2 + 1] = rng.range(0, 6.28);
        aTint[k] = rng.range(0.7, 1.15);
        this.slot[rock] = { mesh: m, index: k };
        this.health[rock] = r <= MINEABLE_RADIUS ? 20 + r * 1.5 : Infinity;
      });
      geometry.setAttribute('aOffset', new InstancedBufferAttribute(aOffset, 3));
      geometry.setAttribute('aScale', new InstancedBufferAttribute(aScale, 3));
      geometry.setAttribute('aAxis', new InstancedBufferAttribute(aAxis, 3));
      geometry.setAttribute('aSpin', new InstancedBufferAttribute(aSpin, 2));
      geometry.setAttribute('aTint', new InstancedBufferAttribute(aTint, 1));
      geometry.instanceCount = n;
      geometry.boundingSphere = bounds;
      const mesh = new Mesh(geometry, material);
      mesh.position.copy(this.center);
      mesh.visible = false;
      scene.add(mesh);
      this.meshes.push(mesh);
    });

    for (let i = 0; i < this.count; i++) this.insert(i);
  }

  private key(cx: number, cy: number, cz: number): number {
    // Cells are small integers (|c| < 64 for any field), so pack into one number.
    return (cx + 64) * 16384 + (cy + 64) * 128 + (cz + 64);
  }

  private insert(i: number): void {
    const x = this.offsets[i * 3]!;
    const y = this.offsets[i * 3 + 1]!;
    const z = this.offsets[i * 3 + 2]!;
    const reach = this.radii[i]! * 1.2 + 40;
    for (let cx = Math.floor((x - reach) / CELL); cx <= Math.floor((x + reach) / CELL); cx++)
      for (let cy = Math.floor((y - reach) / CELL); cy <= Math.floor((y + reach) / CELL); cy++)
        for (let cz = Math.floor((z - reach) / CELL); cz <= Math.floor((z + reach) / CELL); cz++) {
          const k = this.key(cx, cy, cz);
          const cell = this.grid.get(k);
          if (cell) cell.push(i);
          else this.grid.set(k, [i]);
        }
  }

  /** Index of the rock overlapping a sphere at `worldPos`, or -1. */
  overlap(worldPos: Vector3, radius: number): number {
    const l = this.local.subVectors(worldPos, this.center);
    const cell = this.grid.get(this.key(Math.floor(l.x / CELL), Math.floor(l.y / CELL), Math.floor(l.z / CELL)));
    if (!cell) return -1;
    let best = -1;
    let bestPen = 0;
    for (let k = 0; k < cell.length; k++) {
      const i = cell[k]!;
      const r = this.radii[i]!;
      if (r <= 0) continue;
      const dx = l.x - this.offsets[i * 3]!;
      const dy = l.y - this.offsets[i * 3 + 1]!;
      const dz = l.z - this.offsets[i * 3 + 2]!;
      const reach = r * 0.9 + radius;
      const pen = reach * reach - (dx * dx + dy * dy + dz * dz);
      if (pen > bestPen) {
        bestPen = pen;
        best = i;
      }
    }
    return best;
  }

  rockCenter(index: number, out: Vector3): Vector3 {
    return out.set(this.offsets[index * 3]!, this.offsets[index * 3 + 1]!, this.offsets[index * 3 + 2]!).add(this.center);
  }

  /** Applies laser damage. Returns true if the rock was destroyed. */
  damage(index: number, amount: number): boolean {
    const hp = this.health[index]!;
    if (!Number.isFinite(hp)) return false;
    this.health[index] = hp - amount;
    if (hp - amount > 0) return false;
    this.radii[index] = 0;
    const slot = this.slot[index]!;
    const attribute = this.meshes[slot.mesh]!.geometry.getAttribute('aScale') as InstancedBufferAttribute;
    attribute.setXYZ(slot.index, 0, 0, 0);
    attribute.needsUpdate = true;
    return true;
  }

  setVisible(visible: boolean): void {
    for (const mesh of this.meshes) mesh.visible = visible;
  }

  dispose(): void {
    for (const mesh of this.meshes) mesh.geometry.dispose();
  }
}

/** All asteroid fields plus the faint dust band of the main belt. */
export class Asteroids {
  readonly fields: AsteroidField[] = [];
  private readonly rockMaterial: ShaderMaterial;
  private readonly iceMaterial: ShaderMaterial;
  private readonly rockGeos: [BufferGeometry, BufferGeometry];
  private readonly belt: Points<BufferGeometry, ShaderMaterial>;
  private readonly detail: Texture;
  private readonly hit: RockHit = { field: null as unknown as AsteroidField, index: -1, center: new Vector3(), radius: 0 };
  private readonly sunDir = new Vector3();
  private readonly viewDir = new Vector3();

  constructor(
    baker: Baker,
    nearScene: Scene,
    farScene: Scene,
    density: number,
    keepouts: readonly { pos: Vector3; radius: number }[],
    pixelRatio: number,
  ) {
    this.detail = baker.bake(ROCK_BAKE, {}, { width: 256, height: 256 });
    this.detail.wrapS = this.detail.wrapT = MirroredRepeatWrapping;
    this.rockGeos = [rockGeometry(1, 3), rockGeometry(3, 8)];
    const make = (color: number, gloss: number) =>
      new ShaderMaterial({
        uniforms: {
          uMap: { value: this.detail },
          uTime: { value: 0 },
          uSunDir: { value: new Vector3(1, 0, 0) },
          uSunColor: { value: new Color(2.6, 2.45, 2.25) },
          uColor: { value: new Color(color) },
          uAmbient: { value: new Color(0.06, 0.07, 0.09) },
          uGloss: { value: gloss },
          uViewDir: { value: new Vector3(0, 0, 1) },
        },
        vertexShader: ROCK_VERT,
        fragmentShader: ROCK_FRAG,
      });
    this.rockMaterial = make(0x8a7f74, 0);
    this.iceMaterial = make(0xbcd4e6, 0.5);
    for (const def of FIELDS) {
      this.fields.push(new AsteroidField(def, density, keepouts, this.rockGeos, def.ice ? this.iceMaterial : this.rockMaterial, nearScene));
    }

    // The main belt seen from afar: a sparse ring of dim points.
    const rng = new Rng(77);
    const count = Math.round(3500 * density);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = BELT_RADIUS + rng.gauss() * 22_000;
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = rng.gauss() * 8000;
      positions[i * 3 + 2] = Math.sin(a) * r;
    }
    const beltGeometry = new BufferGeometry();
    beltGeometry.setAttribute('position', new BufferAttribute(positions, 3));
    beltGeometry.boundingSphere = new BoundingSphere(new Vector3(), BELT_RADIUS * 1.4);
    this.belt = new Points(
      beltGeometry,
      new ShaderMaterial({
        uniforms: { uPixelRatio: { value: pixelRatio } },
        vertexShader: /* glsl */ `
          uniform float uPixelRatio;
          varying float vFade;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = 1.6 * uPixelRatio;
            // Fade out up close, where the real instanced rocks take over.
            vFade = smoothstep(20000.0, 90000.0, -mv.z) * 0.32;
          }`,
        fragmentShader: /* glsl */ `
          varying float vFade;
          void main() { gl_FragColor = vec4(vec3(0.62, 0.56, 0.5) * vFade, 1.0); }`,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    farScene.add(this.belt);
  }

  setPixelRatio(ratio: number): void {
    this.belt.material.uniforms.uPixelRatio!.value = ratio;
  }

  update(time: number, camera: PerspectiveCamera, sunlight: number): void {
    const cam = camera.position;
    const star = starAt(cam);
    const [tr, tg, tb] = star.tint;
    this.sunDir.subVectors(starPosition(star), cam).normalize();
    camera.getWorldDirection(this.viewDir).negate();
    for (const material of [this.rockMaterial, this.iceMaterial]) {
      const u = material.uniforms;
      u.uTime!.value = time;
      (u.uSunDir!.value as Vector3).copy(this.sunDir);
      (u.uViewDir!.value as Vector3).copy(this.viewDir);
      (u.uSunColor!.value as Color).setRGB(2.6 * sunlight * tr, 2.45 * sunlight * tg, 2.25 * sunlight * tb);
    }
    for (const field of this.fields) {
      field.setVisible(cam.distanceTo(field.center) < field.def.radius + VISIBLE_RANGE);
    }
  }

  /** The rock (if any) overlapping a sphere. Returns a shared object. */
  overlap(position: Vector3, radius: number): RockHit | null {
    for (const field of this.fields) {
      if (position.distanceToSquared(field.center) > (field.def.radius + 600) ** 2) continue;
      const index = field.overlap(position, radius);
      if (index >= 0) {
        this.hit.field = field;
        this.hit.index = index;
        this.hit.radius = field.radii[index]!;
        field.rockCenter(index, this.hit.center);
        return this.hit;
      }
    }
    return null;
  }

  /** Field the point is inside (with margin), for hazard warnings and cruise limits. */
  fieldAt(position: Vector3, margin = 0): AsteroidField | null {
    for (const field of this.fields) {
      if (position.distanceToSquared(field.center) < (field.def.radius + margin) ** 2) return field;
    }
    return null;
  }

  dispose(): void {
    for (const field of this.fields) field.dispose();
    for (const g of this.rockGeos) g.dispose();
    this.rockMaterial.dispose();
    this.iceMaterial.dispose();
    this.belt.geometry.dispose();
    this.belt.material.dispose();
  }
}
