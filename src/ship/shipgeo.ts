import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  SphereGeometry,
  Vector3,
} from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { frameById, type FrameId, type ShipConfig } from './parts';
import { accentAt, patternById, patternCuts, PATTERNS, type PatternDef } from './livery';

/**
 * Procedural ship modelling. Every part is built from a handful of lofted
 * primitives, then all parts are merged into three geometries (hull, glass,
 * lights) so a complete ship costs three draw calls regardless of how it was
 * configured.
 *
 * Axes: nose toward -Z, tail toward +Z, up +Y, starboard +X.
 */

export const DARK = new Color(0x2b2e34);
export const STEEL = new Color(0x8b9099);
export const GLASS = new Color(0x0b1622);
const NAV_RED = new Color(1, 0.12, 0.1);
const NAV_GREEN = new Color(0.1, 1, 0.25);
const NAV_WHITE = new Color(1, 1, 1);

export type Layer = 'hull' | 'glass' | 'lights';

export interface Nozzle {
  pos: Vector3;
  radius: number;
}

export interface ShipGeometry {
  hull: BufferGeometry;
  glass: BufferGeometry | null;
  lights: BufferGeometry;
  nozzles: Nozzle[];
  /** Laser origins, alternating starboard / port. */
  muzzles: Vector3[];
  /** Pilot eye point for the first-person camera. */
  eye: Vector3;
  /** Bounding radius about the origin. */
  radius: number;
}

// ---------------------------------------------------------------------------
// Primitive helpers
// ---------------------------------------------------------------------------

/** Closed cross-section loop in the XY plane at depth z (superellipse). */
export function ring(z: number, rx: number, ry: number, n = 14, exp = 2, cy = 0, cx = 0): Vector3[] {
  const loop: Vector3[] = [];
  const e = 2 / exp;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.PI / n;
    const c = Math.cos(a);
    const s = Math.sin(a);
    loop.push(new Vector3(cx + Math.sign(c) * Math.pow(Math.abs(c), e) * rx, cy + Math.sign(s) * Math.pow(Math.abs(s), e) * ry, z));
  }
  return loop;
}

/**
 * Skin a sequence of matching loops into a solid. Triangle winding is fixed
 * up afterwards from the signed volume, so callers never have to think about
 * orientation (this also makes mirrored parts trivially correct).
 */
export function loft(sections: Vector3[][], capStart = true, capEnd = true): BufferGeometry {
  const positions: number[] = [];
  const push = (a: Vector3, b: Vector3, c: Vector3) => positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  const n = sections[0]!.length;
  for (let s = 0; s < sections.length - 1; s++) {
    const lower = sections[s]!;
    const upper = sections[s + 1]!;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      push(lower[i]!, lower[j]!, upper[j]!);
      push(lower[i]!, upper[j]!, upper[i]!);
    }
  }
  const cap = (loop: Vector3[], reverse: boolean) => {
    const center = new Vector3();
    for (const p of loop) center.add(p);
    center.multiplyScalar(1 / loop.length);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (reverse) push(center, loop[j]!, loop[i]!);
      else push(center, loop[i]!, loop[j]!);
    }
  };
  if (capStart) cap(sections[0]!, true);
  if (capEnd) cap(sections[sections.length - 1]!, false);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  return orient(geometry);
}

/** Flip all triangles if the solid is inside-out. */
function orient(geometry: BufferGeometry): BufferGeometry {
  const p = geometry.getAttribute('position').array as Float32Array;
  // Measure about the centroid so the test is independent of placement.
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < p.length; i += 3) {
    cx += p[i]!;
    cy += p[i + 1]!;
    cz += p[i + 2]!;
  }
  const count = p.length / 3;
  cx /= count;
  cy /= count;
  cz /= count;
  let volume = 0;
  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i]! - cx, ay = p[i + 1]! - cy, az = p[i + 2]! - cz;
    const bx = p[i + 3]! - cx, by = p[i + 4]! - cy, bz = p[i + 5]! - cz;
    const dx = p[i + 6]! - cx, dy = p[i + 7]! - cy, dz = p[i + 8]! - cz;
    volume += ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx);
  }
  if (volume < 0) {
    for (let i = 0; i < p.length; i += 9) {
      for (let k = 0; k < 3; k++) {
        const t = p[i + 3 + k]!;
        p[i + 3 + k] = p[i + 6 + k]!;
        p[i + 6 + k] = t;
      }
    }
  }
  return geometry;
}

export function mirrorX(geometry: BufferGeometry): BufferGeometry {
  const copy = geometry.clone();
  const p = copy.getAttribute('position').array as Float32Array;
  for (let i = 0; i < p.length; i += 3) p[i] = -p[i]!;
  copy.deleteAttribute('normal');
  return orient(copy);
}

export function plain(geometry: BufferGeometry): BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const out = new BufferGeometry();
  out.setAttribute('position', flat.getAttribute('position').clone());
  return out;
}

export function box(w: number, h: number, d: number, x = 0, y = 0, z = 0): BufferGeometry {
  return plain(new BoxGeometry(w, h, d)).translate(x, y, z);
}

export function ellipsoid(rx: number, ry: number, rz: number, x: number, y: number, z: number): BufferGeometry {
  return plain(new SphereGeometry(1, 16, 10)).scale(rx, ry, rz).translate(x, y, z);
}

/** A circle facing aft (+Z), used for glowing engine throats. */
export function disc(radius: number, x: number, y: number, z: number): BufferGeometry {
  return plain(new CircleGeometry(radius, 16)).translate(x, y, z);
}

interface WingSpec {
  span: number;
  rootChord: number;
  tipChord: number;
  /** How far aft the tip's leading edge sits relative to the root's. */
  sweep: number;
  rootThickness: number;
  tipThickness: number;
  /** Tip rise per unit span. */
  dihedral?: number;
}

function airfoil(x: number, y: number, leadingZ: number, chord: number, thickness: number): Vector3[] {
  const t = thickness / 2;
  return [
    new Vector3(x, y, leadingZ),
    new Vector3(x, y + t, leadingZ + chord * 0.28),
    new Vector3(x, y + t * 0.7, leadingZ + chord * 0.72),
    new Vector3(x, y, leadingZ + chord),
    new Vector3(x, y - t * 0.7, leadingZ + chord * 0.72),
    new Vector3(x, y - t, leadingZ + chord * 0.28),
  ];
}

/**
 * Starboard wing rooted at the origin, extending along +X. Returns the inner
 * panel and the tip panel separately so the tip can carry the accent colour.
 */
function wing(spec: WingSpec, split = 0.68): { inner: BufferGeometry; outer: BufferGeometry; tip: Vector3 } {
  const at = (f: number) =>
    airfoil(
      spec.span * f,
      spec.span * f * (spec.dihedral ?? 0),
      -spec.rootChord / 2 + spec.sweep * f,
      spec.rootChord + (spec.tipChord - spec.rootChord) * f,
      spec.rootThickness + (spec.tipThickness - spec.rootThickness) * f,
    );
  const root = at(0);
  const mid = at(split);
  const end = at(1);
  return {
    inner: loft([root, mid], true, false),
    outer: loft([mid, end], false, true),
    tip: new Vector3(spec.span, spec.span * (spec.dihedral ?? 0), -spec.rootChord / 2 + spec.sweep + spec.tipChord * 0.4),
  };
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export class Builder {
  private readonly parts: Record<Layer, BufferGeometry[]> = { hull: [], glass: [], lights: [] };
  readonly nozzles: Nozzle[] = [];
  readonly muzzles: Vector3[] = [];
  readonly eye = new Vector3(0, 0.8, -4);

  constructor(
    readonly primary: Color,
    readonly secondary: Color,
    readonly glow: Color,
    /** Where the accent colour goes on the fuselage, beyond what each part paints anyway. */
    readonly pattern: PatternDef = PATTERNS[0]!,
  ) {}

  add(geometry: BufferGeometry, color: Color, layer: Layer = 'hull', crease = 0.75): void {
    let g = geometry;
    if (layer !== 'lights') g = toCreasedNormals(g, crease);
    const count = g.getAttribute('position').count;
    if (layer !== 'glass') {
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
      g.setAttribute('color', new BufferAttribute(colors, 3));
    }
    if (layer === 'lights') g.deleteAttribute('normal');
    this.parts[layer].push(g);
  }

  /** Adds a starboard part and its port-side mirror image. */
  addPair(geometry: BufferGeometry, color: Color, layer: Layer = 'hull', crease = 0.75): void {
    this.add(mirrorX(geometry), color, layer, crease);
    this.add(geometry, color, layer, crease);
  }

  /** Lofted fuselage section; consecutive stations sharing a colour merge into one skin. */
  tube(sections: { z: number; rx: number; ry: number; cy?: number; color?: Color }[], n: number, exp: number, capStart = true, capEnd = true): void {
    const stations = this.painted(sections);
    const loops = stations.map((s) => ring(s.z, s.rx, s.ry, n, exp, s.cy ?? 0));
    let start = 0;
    while (start < stations.length - 1) {
      const color = stations[start]!.color ?? this.primary;
      let end = start + 1;
      while (end < stations.length - 1 && (stations[end]!.color ?? this.primary) === color) end++;
      const first = start === 0;
      const last = end === stations.length - 1;
      this.add(loft(loops.slice(start, end + 1), first && capStart, last && capEnd), color);
      start = end;
    }
  }

  /**
   * Applies the livery pattern to a fuselage: a new section is cut in
   * wherever the paint changes, on the straight line between its neighbours
   * so the shape is untouched, and each stretch the part left in hull colour
   * takes the accent where the pattern says so.
   */
  private painted(sections: { z: number; rx: number; ry: number; cy?: number; color?: Color }[]): { z: number; rx: number; ry: number; cy?: number; color?: Color }[] {
    const cuts = patternCuts(this.pattern);
    if (!cuts.length) return sections;
    const out: { z: number; rx: number; ry: number; cy?: number; color?: Color }[] = [];
    for (let i = 0; i < sections.length; i++) {
      const a = sections[i]!;
      out.push({ ...a });
      const b = sections[i + 1];
      if (!b || !(b.z > a.z)) continue;
      for (const cut of cuts) {
        // Too close to an existing section to be worth a sliver of skin.
        if (cut <= a.z + 0.05 || cut >= b.z - 0.05) continue;
        const t = (cut - a.z) / (b.z - a.z);
        out.push({ z: cut, rx: a.rx + (b.rx - a.rx) * t, ry: a.ry + (b.ry - a.ry) * t, cy: (a.cy ?? 0) + ((b.cy ?? 0) - (a.cy ?? 0)) * t, color: a.color });
      }
    }
    // A section's colour covers the skin from it to the next one: judge that stretch by its middle.
    for (let i = 0; i < out.length - 1; i++) {
      const section = out[i]!;
      if (!section.color && accentAt(this.pattern, (section.z + out[i + 1]!.z) / 2)) section.color = this.secondary;
    }
    return out;
  }

  nozzle(x: number, y: number, z: number, r: number): void {
    const bell = [ring(z - 0.5, r * 0.82, r * 0.82, 14, 2, y, x), ring(z + 0.35, r * 0.9, r * 0.9, 14, 2, y, x), ring(z + 1.15, r * 1.12, r * 1.12, 14, 2, y, x)];
    this.add(loft(bell, true, false), DARK);
    this.add(disc(r * 1.06, x, y, z + 1.05), this.glow, 'lights');
    this.nozzles.push({ pos: new Vector3(x, y, z + 1.15), radius: r });
  }

  navLight(position: Vector3, color: Color, size = 0.1): void {
    this.add(plain(new SphereGeometry(size, 6, 4)).translate(position.x, position.y, position.z), color, 'lights');
  }

  build(uvScale = 0.21): ShipGeometry {
    const hull = mergeGeometries(this.parts.hull)!;
    projectUvs(hull, uvScale);
    hull.computeBoundingSphere();
    const glass = this.parts.glass.length ? mergeGeometries(this.parts.glass)! : null;
    // Every model needs a lights layer; pad with a degenerate triangle if empty.
    if (!this.parts.lights.length) this.navLight(new Vector3(), DARK, 0.001);
    const lights = mergeGeometries(this.parts.lights)!;
    for (const list of Object.values(this.parts)) for (const g of list) g.dispose();
    const sphere = hull.boundingSphere!;
    return {
      hull,
      glass,
      lights,
      nozzles: this.nozzles,
      muzzles: this.muzzles,
      eye: this.eye,
      radius: sphere.center.length() + sphere.radius,
    };
  }
}

/** Box-projected UVs so the shared plating texture wraps any shape. */
export function projectUvs(geometry: BufferGeometry, scale: number): void {
  const p = geometry.getAttribute('position');
  const n = geometry.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const az = Math.abs(n.getZ(i));
    let u: number;
    let v: number;
    if (ay >= ax && ay >= az) {
      u = p.getX(i);
      v = p.getZ(i);
    } else if (ax >= az) {
      u = p.getZ(i);
      v = p.getY(i);
    } else {
      u = p.getX(i);
      v = p.getY(i);
    }
    uv[i * 2] = u * scale;
    uv[i * 2 + 1] = v * scale;
  }
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

interface Mount {
  x: number;
  y: number;
  r: number;
}

interface BodyInfo {
  frontZ: number;
  frontRx: number;
  frontRy: number;
  exp: number;
  rearZ: number;
  wingRoot: Vector3;
  tailY: number;
  tailZ: number;
  tailHalfWidth: number;
  mounts: { mono: Mount[]; twinjet: Mount[]; quad: Mount[]; ion: Mount[] };
}

function buildBody(b: Builder, id: string): BodyInfo {
  const accent = b.secondary;
  switch (id) {
    case 'hauler': {
      b.tube(
        [
          { z: -3, rx: 1.25, ry: 1.05 },
          { z: -1.7, rx: 1.75, ry: 1.4, color: accent },
          { z: -1.2, rx: 1.78, ry: 1.43 },
          { z: 1.0, rx: 1.78, ry: 1.43, color: accent },
          { z: 1.5, rx: 1.78, ry: 1.43 },
          { z: 3.6, rx: 1.75, ry: 1.4 },
          { z: 5, rx: 1.3, ry: 1.05 },
        ],
        16,
        5,
      );
      // Strapped-on cargo pods and frame ribs.
      b.addPair(box(0.7, 1.5, 4.2, 2.05, -0.1, 1.0), DARK);
      b.addPair(box(0.16, 1.7, 0.3, 2.1, -0.1, -0.6), STEEL);
      b.addPair(box(0.16, 1.7, 0.3, 2.1, -0.1, 2.6), STEEL);
      b.add(box(1.6, 0.25, 3.4, 0, 1.45, 1.0), DARK);
      b.add(box(0.5, 0.5, 0.8, 0, -1.5, -1.5), DARK);
      return {
        frontZ: -3, frontRx: 1.25, frontRy: 1.05, exp: 5, rearZ: 5,
        wingRoot: new Vector3(2.3, 0.2, 1.2), tailY: 1.5, tailZ: 3.4, tailHalfWidth: 1.4,
        mounts: {
          mono: [{ x: 0, y: 0, r: 1.0 }],
          twinjet: [{ x: 0.8, y: 0, r: 0.62 }, { x: -0.8, y: 0, r: 0.62 }],
          quad: [{ x: 0.7, y: 0.5, r: 0.45 }, { x: -0.7, y: 0.5, r: 0.45 }, { x: 0.7, y: -0.5, r: 0.45 }, { x: -0.7, y: -0.5, r: 0.45 }],
          ion: [{ x: 0, y: 0, r: 1.1 }],
        },
      };
    }
    case 'manta': {
      b.tube(
        [
          { z: -3, rx: 1.05, ry: 0.72 },
          { z: -1, rx: 1.7, ry: 0.8 },
          { z: 1.5, rx: 2.6, ry: 0.72 },
          { z: 3.6, rx: 2.9, ry: 0.56, color: accent },
          { z: 4.2, rx: 2.85, ry: 0.52 },
          { z: 5, rx: 2.3, ry: 0.42 },
        ],
        18,
        2.4,
      );
      b.add(box(0.5, 0.2, 3.2, 0, 0.78, 0.6), accent);
      b.addPair(box(0.5, 0.3, 1.2, 1.5, -0.62, -0.2), DARK);
      return {
        frontZ: -3, frontRx: 1.05, frontRy: 0.72, exp: 2.4, rearZ: 5,
        wingRoot: new Vector3(2.5, 0, 2.2), tailY: 0.62, tailZ: 3.6, tailHalfWidth: 2.2,
        mounts: {
          mono: [{ x: 0, y: 0, r: 0.62 }],
          twinjet: [{ x: 1.15, y: 0, r: 0.5 }, { x: -1.15, y: 0, r: 0.5 }],
          quad: [{ x: 0.55, y: 0, r: 0.4 }, { x: -0.55, y: 0, r: 0.4 }, { x: 1.6, y: 0, r: 0.4 }, { x: -1.6, y: 0, r: 0.4 }],
          ion: [{ x: 0, y: 0, r: 0.8 }],
        },
      };
    }
    case 'twin': {
      b.tube(
        [
          { z: -3, rx: 0.85, ry: 0.78 },
          { z: 0, rx: 1.0, ry: 0.86 },
          { z: 3.0, rx: 0.85, ry: 0.72, color: accent },
          { z: 4.2, rx: 0.7, ry: 0.6 },
          { z: 5, rx: 0.62, ry: 0.55 },
        ],
        14,
        2.6,
      );
      const boom = [ring(-1.6, 0.22, 0.24, 12, 2.4, 0, 2.0), ring(-0.6, 0.5, 0.55, 12, 2.4, 0, 2.0), ring(4.4, 0.5, 0.55, 12, 2.4, 0, 2.0), ring(5, 0.44, 0.47, 12, 2.4, 0, 2.0)];
      b.addPair(loft(boom), b.primary);
      b.add(box(4.0, 0.24, 3.2, 0, -0.05, 1.6), DARK);
      b.addPair(box(0.52, 0.12, 2.4, 2.0, 0.56, 1.6), accent);
      return {
        frontZ: -3, frontRx: 0.85, frontRy: 0.78, exp: 2.6, rearZ: 5,
        wingRoot: new Vector3(2.45, 0, 1.8), tailY: 0.55, tailZ: 3.6, tailHalfWidth: 2.0,
        mounts: {
          mono: [{ x: 0, y: 0, r: 0.6 }],
          twinjet: [{ x: 2.0, y: 0, r: 0.5 }, { x: -2.0, y: 0, r: 0.5 }],
          quad: [{ x: 2.0, y: 0, r: 0.44 }, { x: -2.0, y: 0, r: 0.44 }, { x: 0.32, y: 0, r: 0.3 }, { x: -0.32, y: 0, r: 0.3 }],
          ion: [{ x: 0, y: 0, r: 0.7 }],
        },
      };
    }
    case 'lance':
    default: {
      b.tube(
        [
          { z: -3, rx: 0.95, ry: 0.8 },
          { z: -1.2, rx: 1.1, ry: 0.92, color: accent },
          { z: -0.6, rx: 1.12, ry: 0.93 },
          { z: 2, rx: 1.1, ry: 0.9 },
          { z: 4.2, rx: 0.95, ry: 0.78, color: DARK },
          { z: 5, rx: 0.8, ry: 0.66 },
        ],
        16,
        2.6,
      );
      b.add(box(0.36, 0.16, 3.6, 0, 0.93, 1.2), accent);
      b.addPair(box(0.28, 0.5, 1.6, 1.08, -0.2, 0.2), DARK);
      b.add(box(0.7, 0.22, 1.4, 0, -0.92, 1.4), DARK);
      return {
        frontZ: -3, frontRx: 0.95, frontRy: 0.8, exp: 2.6, rearZ: 5,
        wingRoot: new Vector3(1.0, -0.05, 1.4), tailY: 0.82, tailZ: 3.5, tailHalfWidth: 0.8,
        mounts: {
          mono: [{ x: 0, y: 0, r: 0.78 }],
          twinjet: [{ x: 0.6, y: 0, r: 0.5 }, { x: -0.6, y: 0, r: 0.5 }],
          quad: [{ x: 0.48, y: 0.4, r: 0.36 }, { x: -0.48, y: 0.4, r: 0.36 }, { x: 0.48, y: -0.4, r: 0.36 }, { x: -0.48, y: -0.4, r: 0.36 }],
          ion: [{ x: 0, y: 0, r: 0.9 }],
        },
      };
    }
  }
}

function buildNose(b: Builder, id: string, body: BodyInfo): void {
  const { frontZ: z0, frontRx: rx, frontRy: ry, exp } = body;
  switch (id) {
    case 'bubble': {
      b.tube(
        [
          { z: z0 - 2.9, rx: rx * 0.18, ry: ry * 0.18 },
          { z: z0 - 2.4, rx: rx * 0.55, ry: ry * 0.56 },
          { z: z0 - 1.3, rx: rx * 0.9, ry: ry * 0.9 },
          { z: z0, rx, ry },
        ],
        16,
        exp,
        true,
        false,
      );
      b.add(ellipsoid(rx * 0.78, ry * 0.95, 1.35, 0, ry * 0.42, z0 - 1.25), GLASS, 'glass');
      // Sensor boom and dish.
      b.add(loft([ring(z0 - 4.4, 0.04, 0.04, 6, 2, -ry * 0.3), ring(z0 - 2.6, 0.07, 0.07, 6, 2, -ry * 0.3)]), STEEL);
      b.add(loft([ring(z0 - 2.3, 0.42, 0.42, 12, 2, -ry * 0.95), ring(z0 - 2.15, 0.1, 0.1, 12, 2, -ry * 0.8)]), STEEL);
      b.eye.set(0, ry * 0.8, z0 - 1.5);
      return;
    }
    case 'shuttle': {
      b.tube(
        [
          { z: z0 - 3.95, rx: rx * 0.14, ry: ry * 0.16, cy: -ry * 0.12, color: DARK },
          { z: z0 - 3.6, rx: rx * 0.42, ry: ry * 0.44, cy: -ry * 0.1, color: DARK },
          { z: z0 - 2.8, rx: rx * 0.74, ry: ry * 0.76, cy: -ry * 0.05 },
          { z: z0 - 1.5, rx: rx * 0.96, ry: ry * 0.96 },
          { z: z0, rx, ry },
        ],
        16,
        exp,
        true,
        false,
      );
      // Wrap-around flight-deck windows.
      for (let i = -2; i <= 2; i++) {
        const a = i * 0.36;
        const pane = box(rx * 0.3, ry * 0.24, 0.08).rotateX(-0.9).rotateY(-a * 0.9);
        pane.translate(Math.sin(a) * rx * 0.72, ry * 0.5, z0 - 2.25 + Math.abs(i) * 0.14);
        b.add(pane, GLASS, 'glass');
      }
      b.add(box(rx * 1.5, 0.1, 2.6, 0, -ry * 0.82, z0 - 1.5), DARK);
      b.eye.set(0, ry * 0.62, z0 - 1.9);
      return;
    }
    case 'hammer': {
      b.tube(
        [
          { z: z0 - 3.5, rx: rx * 1.9, ry: ry * 0.3, color: DARK },
          { z: z0 - 3.1, rx: rx * 2.3, ry: ry * 0.5 },
          { z: z0 - 2.0, rx: rx * 2.3, ry: ry * 0.6, color: b.secondary },
          { z: z0 - 1.2, rx: rx * 1.1, ry: ry * 0.82 },
          { z: z0, rx, ry },
        ],
        16,
        4,
        true,
        false,
      );
      const prong = loft([ring(z0 - 5.0, 0.11, 0.11, 8, 2, 0, rx * 1.95), ring(z0 - 3.3, 0.2, 0.2, 8, 2, 0, rx * 1.95), ring(z0 - 2.4, 0.24, 0.24, 8, 2, 0, rx * 1.95)]);
      b.addPair(prong, STEEL);
      b.add(ellipsoid(rx * 0.6, ry * 0.5, 1.1, 0, ry * 0.55, z0 - 1.5), GLASS, 'glass');
      b.eye.set(0, ry * 0.85, z0 - 1.6);
      return;
    }
    case 'dart':
    default: {
      b.tube(
        [
          { z: z0 - 4.8, rx: 0.05, ry: 0.05, cy: -ry * 0.15 },
          { z: z0 - 3.4, rx: rx * 0.42, ry: ry * 0.4, cy: -ry * 0.1 },
          { z: z0 - 1.6, rx: rx * 0.8, ry: ry * 0.78, cy: -ry * 0.03 },
          { z: z0, rx, ry },
        ],
        16,
        exp,
        true,
        false,
      );
      b.add(ellipsoid(rx * 0.52, ry * 0.5, 1.55, 0, ry * 0.56, z0 - 1.35), GLASS, 'glass');
      b.addPair(box(0.08, 0.08, 1.0, rx * 0.55, -ry * 0.25, z0 - 3.0), STEEL);
      b.eye.set(0, ry * 0.86, z0 - 1.5);
      return;
    }
  }
}

function buildWings(b: Builder, id: string, body: BodyInfo): void {
  const root = body.wingRoot;
  const place = (g: BufferGeometry, dz = 0, dy = 0) => g.translate(root.x - 0.25, root.y + dy, root.z + dz);
  const gun = (x: number, y: number, z: number) => {
    b.addPair(loft([ring(z - 1.5, 0.07, 0.07, 6, 2, y, x), ring(z, 0.11, 0.11, 6, 2, y, x), ring(z + 0.9, 0.13, 0.13, 6, 2, y, x)]), STEEL);
    b.muzzles.push(new Vector3(x, y, z - 1.5), new Vector3(-x, y, z - 1.5));
  };
  const tipLights = (tip: Vector3, dz: number, dy = 0) => {
    const p = new Vector3(root.x - 0.25 + tip.x, root.y + dy + tip.y, root.z + dz + tip.z);
    b.navLight(p, NAV_GREEN);
    b.navLight(new Vector3(-p.x, p.y, p.z), NAV_RED);
  };

  switch (id) {
    case 'delta': {
      const w = wing({ span: 4.0, rootChord: 6.0, tipChord: 0.7, sweep: 5.0, rootThickness: 0.4, tipThickness: 0.08, dihedral: -0.04 });
      b.addPair(place(w.inner, 0.3), b.primary);
      b.addPair(place(w.outer, 0.3), b.secondary);
      tipLights(w.tip, 0.3);
      gun(root.x + 0.9, root.y - 0.28, root.z - 0.6);
      return;
    }
    case 'swept': {
      const w = wing({ span: 5.0, rootChord: 3.2, tipChord: 1.3, sweep: 3.0, rootThickness: 0.36, tipThickness: 0.1, dihedral: 0.05 });
      b.addPair(place(w.inner), b.primary);
      b.addPair(place(w.outer), b.secondary);
      // Winglets.
      const winglet = wing({ span: 0.95, rootChord: 1.2, tipChord: 0.5, sweep: 0.7, rootThickness: 0.1, tipThickness: 0.04 }, 0.5);
      for (const piece of [winglet.inner, winglet.outer]) {
        piece.rotateZ(Math.PI / 2 - 0.2);
        piece.translate(root.x - 0.25 + 5.0, root.y + 0.25, root.z + 2.3);
        b.addPair(piece, b.secondary);
      }
      tipLights(w.tip, 0);
      gun(root.x + 1.1, root.y - 0.26, root.z - 0.4);
      return;
    }
    case 'xfoil': {
      for (const dihedral of [0.38, -0.38]) {
        const w = wing({ span: 4.0, rootChord: 2.6, tipChord: 1.5, sweep: 0.9, rootThickness: 0.3, tipThickness: 0.12, dihedral });
        b.addPair(place(w.inner, 0.4), b.primary);
        b.addPair(place(w.outer, 0.4), b.secondary);
        const x = root.x - 0.25 + w.tip.x;
        const y = root.y + w.tip.y;
        const z = root.z + 0.4 + w.tip.z;
        b.addPair(loft([ring(z - 2.4, 0.08, 0.08, 6, 2, y, x), ring(z - 0.6, 0.13, 0.13, 6, 2, y, x), ring(z + 1.0, 0.16, 0.16, 6, 2, y, x)]), STEEL);
        b.muzzles.push(new Vector3(x, y, z - 2.4), new Vector3(-x, y, z - 2.4));
        if (dihedral > 0) tipLights(w.tip, 0.4);
      }
      return;
    }
    case 'forward': {
      const w = wing({ span: 4.4, rootChord: 3.0, tipChord: 1.3, sweep: -2.6, rootThickness: 0.36, tipThickness: 0.1, dihedral: 0.03 });
      b.addPair(place(w.inner, 1.2), b.primary);
      b.addPair(place(w.outer, 1.2), b.secondary);
      tipLights(w.tip, 1.2);
      gun(root.x + 1.0, root.y - 0.26, root.z + 0.6);
      return;
    }
    case 'stub':
    default: {
      const w = wing({ span: 1.5, rootChord: 2.4, tipChord: 1.0, sweep: 1.1, rootThickness: 0.26, tipThickness: 0.1, dihedral: -0.1 });
      b.addPair(place(w.inner), b.primary);
      b.addPair(place(w.outer), b.secondary);
      tipLights(w.tip, 0);
      gun(root.x + 0.35, root.y - 0.3, root.z - 0.8);
      return;
    }
  }
}

function buildEngines(b: Builder, id: string, body: BodyInfo): void {
  const z = body.rearZ;
  if (id === 'ion') {
    const m = body.mounts.ion[0]!;
    const r = m.r;
    // Ring drive: a wide glowing annulus around a central spike.
    b.add(loft([ring(z - 0.4, r * 0.9, r * 0.9, 18, 2, m.y, m.x), ring(z + 0.3, r * 1.45, r * 1.45, 18, 2, m.y, m.x), ring(z + 1.0, r * 1.5, r * 1.5, 18, 2, m.y, m.x)], true, false), DARK);
    b.add(disc(r * 1.42, m.x, m.y, z + 0.9), b.glow, 'lights');
    b.add(loft([ring(z + 0.85, r * 0.62, r * 0.62, 12, 2, m.y, m.x), ring(z + 1.9, 0.05, 0.05, 12, 2, m.y, m.x)], false, true), STEEL);
    b.nozzles.push({ pos: new Vector3(m.x, m.y, z + 1.0), radius: r * 1.3 });
    return;
  }
  const mounts = id === 'quad' ? body.mounts.quad : id === 'twinjet' ? body.mounts.twinjet : body.mounts.mono;
  for (const m of mounts) b.nozzle(m.x, m.y, z, m.r);
}

function buildTail(b: Builder, id: string, body: BodyInfo): void {
  const fin = (span: number, rootChord: number, tipChord: number, sweep: number, lean: number, x: number) => {
    const w = wing({ span, rootChord, tipChord, sweep, rootThickness: 0.2, tipThickness: 0.06 }, 0.6);
    for (const piece of [w.inner, w.outer]) {
      piece.rotateZ(Math.PI / 2 - lean);
      piece.translate(x, body.tailY - 0.15, body.tailZ);
    }
    return w;
  };
  switch (id) {
    case 'vtail': {
      const w = fin(2.0, 2.2, 0.9, 1.3, 0.6, body.tailHalfWidth * 0.5);
      b.addPair(w.inner, b.primary);
      b.addPair(w.outer, b.secondary);
      return;
    }
    case 'fin': {
      const w = fin(2.4, 2.6, 1.0, 1.6, 0, 0);
      b.add(w.inner, b.secondary);
      b.add(w.outer, b.primary);
      b.navLight(new Vector3(0, body.tailY + 2.3, body.tailZ + 1.1), NAV_WHITE, 0.09);
      return;
    }
    case 'twinfin': {
      const w = fin(1.7, 2.0, 0.9, 1.1, 0.12, body.tailHalfWidth * 0.82);
      b.addPair(w.inner, b.primary);
      b.addPair(w.outer, b.secondary);
      return;
    }
    default:
      return;
  }
}

/** What each airframe carries that the others do not, whatever parts are fitted. */
function buildFrame(b: Builder, frame: FrameId, body: BodyInfo): void {
  const side = body.wingRoot.x;
  switch (frame) {
    case 'freighter':
      // Container racks slung low along both sides, a pallet under the belly and the ribs that hold them.
      b.addPair(box(0.8, 0.85, 3.4, side + 0.5, -0.5, 0.9), DARK);
      b.addPair(box(0.84, 0.12, 0.26, side + 0.5, -0.02, -0.3), STEEL);
      b.addPair(box(0.84, 0.12, 0.26, side + 0.5, -0.02, 2.1), STEEL);
      b.addPair(box(0.82, 0.87, 0.5, side + 0.5, -0.5, 0.9), b.secondary);
      b.add(box(1.3, 0.3, 2.8, 0, -(body.tailY + 0.3), 0.9), b.secondary);
      // A container lashed on top, behind the cockpit.
      b.add(box(1.0, 0.42, 2.2, 0, body.tailY + 0.16, 1.5), DARK);
      return;
    case 'interceptor':
      // Canards by the cockpit, and a long gun under each wing root.
      b.addPair(box(1.05, 0.07, 0.6, side + 0.35, 0.12, body.frontZ + 1.3), b.secondary);
      b.addPair(box(0.15, 0.15, 3.0, side + 0.55, -0.42, -0.6), STEEL);
      b.addPair(box(0.3, 0.3, 0.9, side + 0.55, -0.42, 1.0), DARK);
      // Capacitor banks either side of the engine.
      b.addPair(box(0.34, 0.5, 1.5, side + 0.1, 0.25, body.rearZ - 1.3), DARK);
      return;
    case 'racer':
      // A dorsal intake feeding the engine, and strakes running back to the tail.
      b.add(box(0.5, 0.34, 1.9, 0, body.tailY + 0.14, 2.3), DARK);
      b.addPair(box(0.07, 0.62, 2.8, side - 0.06, 0.42, 2.7), b.secondary);
      // Outrigger fins low on the tail, for the look of a thing that only goes forwards.
      b.addPair(box(1.1, 0.06, 0.9, side + 0.5, -0.3, body.rearZ - 0.9), b.secondary);
      return;
    default:
      return;
  }
}

/** Stretches a finished ship to its airframe's proportions, along with everything measured from it. */
export function stretch(geo: ShipGeometry, [x, y, z]: readonly [number, number, number]): ShipGeometry {
  if (x === 1 && y === 1 && z === 1) return geo;
  for (const g of [geo.hull, geo.glass, geo.lights]) {
    if (!g) continue;
    // Scaling a geometry corrects its normals as well.
    g.scale(x, y, z);
  }
  const scale = new Vector3(x, y, z);
  for (const n of geo.nozzles) {
    n.pos.multiply(scale);
    n.radius *= (x + y) / 2;
  }
  for (const m of geo.muzzles) m.multiply(scale);
  geo.eye.multiply(scale);
  geo.hull.computeBoundingSphere();
  const sphere = geo.hull.boundingSphere!;
  geo.radius = sphere.center.length() + sphere.radius;
  return geo;
}

export function buildShipGeometry(config: ShipConfig): ShipGeometry {
  const builder = new Builder(new Color(config.primary), new Color(config.secondary), new Color(config.glow), patternById(config.pattern));
  const frame = frameById(config.frame);
  const body = buildBody(builder, config.body);
  buildNose(builder, config.nose, body);
  buildWings(builder, config.wings, body);
  buildEngines(builder, config.engines, body);
  buildTail(builder, config.tail, body);
  buildFrame(builder, frame.id, body);
  // Tail strobe so every ship is visible from behind.
  builder.navLight(new Vector3(0, body.tailY + 0.1, body.rearZ - 0.4), NAV_WHITE, 0.08);
  return stretch(builder.build(), frame.shape);
}
