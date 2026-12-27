import { Color, SphereGeometry, Vector3, type BufferGeometry } from 'three';
import { ENEMIES, type EnemyKind } from '../systems/factions';
import { Builder, box, DARK, disc, ellipsoid, loft, plain, ring, STEEL, stretch, type ShipGeometry } from './shipgeo';

/**
 * Hulls for the alien factions. Each faction has its own way of building, so
 * a silhouette alone says who is coming:
 *
 *  - Quillid: grown, not built. Hexagonal chitin, barbs and spines, glowing sacs.
 *  - Dreth: slabs and plates. Square sections, a heavy brow, guns on show.
 *  - Nacre: crystal. Faceted bipyramids with loose shards that hang beside
 *    the body without touching it, lit from a band at the girdle.
 *
 * Same axes as the player's ships: nose -Z, up +Y, starboard +X.
 */

type AlienKind = Exclude<EnemyKind, 'raider'>;

const SMOOTH = 1.2;
const FACETED = 0.02;

/** A loop of `n` points round `centre`, square to `axis`. */
function loopAt(centre: Vector3, axis: Vector3, rx: number, ry: number, n: number): Vector3[] {
  const w = axis.clone().normalize();
  const u = Math.abs(w.y) < 0.95 ? new Vector3(0, 1, 0).cross(w).normalize() : new Vector3(1, 0, 0).cross(w).normalize();
  const v = w.clone().cross(u);
  const loop: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.PI / n;
    loop.push(centre.clone().addScaledVector(u, Math.cos(a) * rx).addScaledVector(v, Math.sin(a) * ry));
  }
  return loop;
}

/** A tapering spine from `base` to a point at `tip`. */
function spine(base: Vector3, tip: Vector3, radius: number, sides = 5): BufferGeometry {
  const axis = tip.clone().sub(base);
  const mid = base.clone().lerp(tip, 0.45);
  return loft([loopAt(base, axis, radius, radius, sides), loopAt(mid, axis, radius * 0.6, radius * 0.6, sides), loopAt(tip, axis, radius * 0.04, radius * 0.04, sides)]);
}

/**
 * A crystal: points at both ends and a girdle between them.
 * @param girdle where along the length the widest part starts and ends (0..1)
 */
function crystal(from: Vector3, to: Vector3, rx: number, ry: number, sides: number, girdle: readonly [number, number] = [0.3, 0.45]): BufferGeometry {
  const axis = to.clone().sub(from);
  const a = from.clone().lerp(to, girdle[0]);
  const b = from.clone().lerp(to, girdle[1]);
  return loft([loopAt(from, axis, rx * 0.02, ry * 0.02, sides), loopAt(a, axis, rx, ry, sides), loopAt(b, axis, rx * 0.86, ry * 0.86, sides), loopAt(to, axis, rx * 0.02, ry * 0.02, sides)]);
}

function orb(radius: number, x: number, y: number, z: number): BufferGeometry {
  return plain(new SphereGeometry(radius, 8, 6)).translate(x, y, z);
}

/** A glowing tail without the machined bell the human ships have. */
function drive(b: Builder, x: number, y: number, z: number, radius: number): void {
  b.add(disc(radius, x, y, z), b.glow, 'lights');
  b.nozzles.push({ pos: new Vector3(x, y, z), radius });
}

function dim(color: Color, factor: number): Color {
  return color.clone().multiplyScalar(factor);
}

// ---------------------------------------------------------------------------
// Quillid
// ---------------------------------------------------------------------------

function needle(b: Builder): void {
  b.tube(
    [
      { z: -4.6, rx: 0.05, ry: 0.05 },
      { z: -3, rx: 0.45, ry: 0.36 },
      { z: -0.5, rx: 0.78, ry: 0.62 },
      { z: 1.8, rx: 0.56, ry: 0.5 },
      { z: 3.2, rx: 0.26, ry: 0.26 },
    ],
    6,
    2,
  );
  // Three swept spines, like the flights of a dart.
  for (const angle of [90, 210, 330]) {
    const a = (angle * Math.PI) / 180;
    b.add(spine(new Vector3(Math.cos(a) * 0.4, Math.sin(a) * 0.35, 0.2), new Vector3(Math.cos(a) * 3.2, Math.sin(a) * 3.2, 3.6), 0.24), b.secondary, 'hull', SMOOTH);
  }
  // Barbs either side of the mouth.
  for (const side of [-1, 1]) b.add(spine(new Vector3(side * 0.38, -0.1, -2.6), new Vector3(side * 0.95, -0.32, -5.1), 0.16, 4), b.secondary, 'hull', SMOOTH);
  for (const z of [-1.6, -0.2, 1.1]) b.add(orb(0.16, 0, 0.6 - Math.abs(z) * 0.06, z), b.glow, 'lights');
  drive(b, 0, 0, 3.25, 0.3);
  b.muzzles.push(new Vector3(0, 0, -4.6));
  b.eye.set(0, 0.7, -2);
}

function broodmother(b: Builder): void {
  // Head, thorax and a swollen abdomen.
  b.add(ellipsoid(4, 3.2, 5.2, 0, 0.4, -15), b.primary, 'hull', SMOOTH);
  b.add(ellipsoid(6, 5, 8, 0, 0, -5), b.primary, 'hull', SMOOTH);
  b.add(ellipsoid(8.6, 7.6, 12.5, 0, -0.6, 9.5), dim(b.primary, 0.85), 'hull', SMOOTH);
  // Mandibles.
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) b.add(spine(new Vector3(sx * 2.2, 0.4 + sy * 1.3, -17.5), new Vector3(sx * 3.6, 0.4 + sy * 0.5, -25.5), 0.62), b.secondary, 'hull', SMOOTH);
  }
  // A crest of dorsal spines, raked aft.
  for (let i = 0; i < 6; i++) {
    const z = -8 + i * 5;
    const top = i < 2 ? 4.6 : 6.6 - Math.abs(i - 3.5) * 0.5;
    b.add(spine(new Vector3(0, top - 0.6, z), new Vector3(0, top + 5.5, z + 4.5), 0.7), b.secondary, 'hull', SMOOTH);
  }
  // Legs trailing from the thorax.
  for (let i = 0; i < 3; i++) {
    for (const side of [-1, 1]) b.add(spine(new Vector3(side * 5, -1, -8 + i * 3.2), new Vector3(side * (13 + i), -4.5 - i, 2 + i * 6), 0.6), b.secondary, 'hull', SMOOTH);
  }
  // Brood sacs under the abdomen: where the Needles come from.
  for (let i = 0; i < 3; i++) {
    for (const side of [-1, 1]) b.add(orb(1.7, side * 3.3, -6.9 + Math.abs(i - 1) * 0.5, 4.5 + i * 4.6), dim(b.glow, 0.75), 'lights');
  }
  for (const side of [-1, 1]) b.add(orb(0.55, side * 2.3, 2.2, -17.6), b.glow, 'lights');
  drive(b, -2.6, -0.4, 21.4, 1.5);
  drive(b, 2.6, -0.4, 21.4, 1.5);
  b.muzzles.push(new Vector3(0, 0, -20));
  b.eye.set(0, 3, -14);
}

// ---------------------------------------------------------------------------
// Dreth
// ---------------------------------------------------------------------------

/** Boxes tilted about the long axis, for slab wings. */
function slab(w: number, h: number, d: number, x: number, y: number, z: number, roll: number): BufferGeometry {
  return box(w, h, d).rotateZ(roll).translate(x, y, z);
}

function lancer(b: Builder): void {
  b.tube(
    [
      { z: -10, rx: 0.4, ry: 0.32 },
      { z: -6, rx: 1.9, ry: 1.2 },
      { z: 0, rx: 3.3, ry: 2.1 },
      { z: 5, rx: 3.6, ry: 2.3 },
      { z: 8.2, rx: 2.8, ry: 1.8 },
    ],
    4,
    2,
  );
  // Brow and jaw plates: the armour that turns fire from ahead.
  b.add(loft([ring(-10.4, 0.7, 0.14, 4, 2, 0.5), ring(-3, 3, 0.3, 4, 2, 1.75), ring(0.5, 3.2, 0.3, 4, 2, 1.95)]), b.secondary);
  b.add(loft([ring(-9.6, 0.6, 0.12, 4, 2, -0.5), ring(-3.2, 2.6, 0.26, 4, 2, -1.6), ring(-0.5, 2.8, 0.26, 4, 2, -1.75)]), b.secondary);
  // The lance itself, slung under the prow.
  b.add(loft([ring(-13, 0.22, 0.22, 6, 2, -1.1), ring(-12.4, 0.34, 0.34, 6, 2, -1.1), ring(-2, 0.34, 0.34, 6, 2, -1.1)]), DARK);
  b.add(box(0.9, 0.7, 2.4, 0, -1.25, -4.5), DARK);
  // Down-swept slab wings with end plates.
  for (const side of [-1, 1]) {
    b.add(slab(5.2, 0.4, 4.8, side * 4.6, -0.9, 4, side * -0.3), b.primary);
    b.add(box(0.45, 2.8, 5.4, side * 7.1, -1.9, 4.4), b.secondary);
    b.add(box(0.1, 0.22, 5, side * 2.42, 0.5, 1.5), b.glow, 'lights');
    b.add(box(1.7, 1.5, 2.2, side * 1.35, 0, 8.6), DARK);
    drive(b, side * 1.35, 0, 9.72, 0.72);
  }
  b.add(box(1.2, 0.7, 2.6, 0, 2.2, 2.2), DARK);
  b.muzzles.push(new Vector3(0, -1.1, -13));
  b.eye.set(0, 1.4, -3);
}

function bulwark(b: Builder): void {
  // The bow shield: a plate wider than the ship behind it.
  b.add(loft([ring(-17.4, 9.4, 6.6, 4), ring(-16.2, 12, 8.6, 4), ring(-14.4, 12, 8.6, 4), ring(-13.6, 10, 7, 4)]), b.secondary);
  b.add(box(8, 0.34, 0.3, 0, 1.2, -17.5), b.glow, 'lights');
  b.add(box(0.34, 3.4, 0.3, 0, -0.6, -17.5), b.glow, 'lights');
  b.add(box(5, 4.2, 6.5, 0, 0, -10.6), DARK);
  b.tube(
    [
      { z: -8, rx: 7.6, ry: 5 },
      { z: 4, rx: 9, ry: 5.8 },
      { z: 12.5, rx: 7.6, ry: 5 },
    ],
    4,
    2,
  );
  // Bridge and a row of lit ports.
  b.add(box(3.4, 1.8, 5.4, 0, 4.8, 2), DARK);
  b.add(box(2.6, 0.24, 0.1, 0, 5, -0.72), b.glow, 'lights');
  // Armour ribs along the spine.
  for (let i = 0; i < 4; i++) b.add(box(9.6, 0.5, 1.1, 0, 4, -6 + i * 4.4), b.secondary);
  // Gun pods on pylons, twin barrels each.
  for (const side of [-1, 1]) {
    b.add(box(2.8, 1.2, 4.6, side * 7.4, -0.6, 0.5), b.secondary);
    b.add(box(2.6, 2.8, 12.5, side * 9.6, -0.6, -1.5), b.primary);
    for (const y of [0.1, -1.3]) {
      b.add(loft([ring(-15.6, 0.44, 0.44, 6, 2, y, side * 9.6), ring(-15, 0.6, 0.6, 6, 2, y, side * 9.6), ring(-7.6, 0.6, 0.6, 6, 2, y, side * 9.6)]), DARK);
    }
    b.add(box(0.12, 0.3, 9, side * 10.94, -0.6, -1.5), b.glow, 'lights');
    b.muzzles.push(new Vector3(side * 9.6, -0.6, -15.6));
    for (const y of [1.5, -1.5]) {
      b.add(box(2.4, 2.2, 3, side * 2.2, y, 13.4), DARK);
      drive(b, side * 2.2, y, 14.92, 1);
    }
  }
  b.eye.set(0, 5, -1);
}

// ---------------------------------------------------------------------------
// Pirates
// ---------------------------------------------------------------------------

/** The carrier is modelled at two thirds of her real size and scaled up when built. */
const CARRIER_SCALE = 1.5;
const DECK = new Color(0x3d4047);

/** Where the carrier's turrets sit: the hull's four faces, fore and aft. */
const CARRIER_TURRETS: readonly (readonly [number, number, number])[] = [
  [0, 13.6, -46],
  [0, 13.6, 44],
  [-23.5, 1, -22],
  [23.5, 1, -22],
  [-22, 1, 34],
  [22, 1, 34],
  [0, -12.4, -44],
  [0, -12.4, 46],
];

/**
 * A fleet carrier a long way past her best: one long slab of hull, a flight
 * deck along the top, an island to starboard, a lit launch bay under the
 * belly, turrets on every face and a bank of engines across the stern. The
 * engines are the only part of her not plated over.
 */
function carrier(b: Builder): void {
  b.tube(
    [
      { z: -82, rx: 6, ry: 4.5 },
      { z: -72, rx: 12, ry: 7.5, color: b.secondary },
      { z: -64, rx: 15, ry: 9 },
      { z: -24, rx: 19, ry: 10.5 },
      { z: 28, rx: 19, ry: 10.5, color: b.secondary },
      { z: 34, rx: 19, ry: 10.5 },
      { z: 60, rx: 17, ry: 10 },
      { z: 72, rx: 15, ry: 9, color: DARK },
      { z: 76, rx: 14, ry: 8.5 },
    ],
    8,
    5,
  );
  // The flight deck, with its lit centre line and edge lights.
  b.add(box(30, 1.1, 118, 0, 11, -6), DECK);
  b.add(box(0.5, 0.16, 108, 0, 11.64, -6), b.glow, 'lights');
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) b.add(box(0.5, 0.18, 1.6, side * 13.6, 11.64, -56 + i * 12.5), b.glow, 'lights');
  }
  // The island, to starboard: bridge, a strip of lit windows, a mast.
  b.add(box(7, 11, 20, 14, 17, 12), b.primary);
  b.add(box(8.4, 3.2, 12, 14, 24, 9), DARK);
  b.add(box(8.5, 0.6, 0.2, 14, 24.2, 2.9), b.glow, 'lights');
  b.add(box(0.2, 0.6, 9, 9.75, 24.2, 8), b.glow, 'lights');
  b.add(box(0.5, 12, 0.5, 15, 31, 16), STEEL);
  b.add(box(5, 0.3, 0.3, 15, 34, 16), STEEL);
  // The launch bay under the belly: a dark slot with a lit rail down each side and guide lights across it.
  b.add(box(16, 3, 36, 0, -11, 2), DARK);
  for (const side of [-1, 1]) b.add(box(0.5, 0.3, 32, side * 6.6, -12.56, 2), b.glow, 'lights');
  for (let i = 0; i < 6; i++) b.add(box(8, 0.3, 0.4, 0, -12.56, -12 + i * 5.6), b.glow, 'lights');
  // Sponsons along both sides, and armour bolted on wherever a hit once went in.
  for (const side of [-1, 1]) {
    b.add(box(5, 6, 46, side * 20.5, -1, -20), b.secondary);
    b.add(box(4.4, 5, 30, side * 19.6, -1, 36), DARK);
    b.add(box(0.7, 7, 15, side * 19.4, 3, -50 + (side > 0 ? 6 : 0)), b.secondary);
    b.add(box(0.7, 5, 11, side * 18.2, -4, 58 - (side > 0 ? 8 : 0)), b.primary);
    b.add(box(0.16, 0.4, 40, side * 23.06, 1, -20), b.glow, 'lights');
  }
  // Turrets on every face: a housing and a pair of barrels each.
  for (const [x, y, z] of CARRIER_TURRETS) {
    const out = Math.abs(x) > 1 ? Math.sign(x) : 0;
    const up = out === 0 ? Math.sign(y) : 0;
    b.add(box(out ? 2.6 : 4.4, up ? 2.4 : 4.4, 4.4, x, y, z), DARK);
    for (const offset of [-0.9, 0.9]) {
      b.add(box(out ? 0.5 : 0.5, up ? 0.5 : 0.5, 6.4, x + (out ? out * 0.9 : offset), y + (up ? up * 0.9 : offset), z - 3.4), STEEL);
    }
    b.muzzles.push(new Vector3(x + out * 1.2, y + up * 1.2, z - 6.6));
  }
  // The engines: five bells across the stern and two above them.
  b.add(box(30, 14, 5, 0, 0, 77.5), DARK);
  for (const x of [-11.5, -5.75, 0, 5.75, 11.5]) drive(b, x, -2, 80.1, 2.5);
  for (const x of [-6.5, 6.5]) drive(b, x, 4.4, 80.1, 1.9);
  b.eye.set(14, 24, 2);
}

// ---------------------------------------------------------------------------
// Nacre
// ---------------------------------------------------------------------------

function shard(b: Builder): void {
  b.add(crystal(new Vector3(0, 0, -6), new Vector3(0, 0, 5.6), 1.55, 1.25, 5, [0.36, 0.6]), b.primary, 'hull', FACETED);
  // The girdle glows; so does the tip it fires from.
  b.add(loft([ring(-0.9, 1.6, 1.3, 5), ring(-0.45, 1.6, 1.3, 5)], false, false), b.glow, 'lights');
  b.add(orb(0.2, 0, 0, -6.1), b.glow, 'lights');
  // Loose blades that keep station beside the body.
  for (const side of [-1, 1]) b.add(crystal(new Vector3(side * 2.5, 0.1, -3.4), new Vector3(side * 3.3, 0.5, 4.4), 0.26, 0.6, 4), b.secondary, 'hull', FACETED);
  b.add(crystal(new Vector3(0, 2, -1.4), new Vector3(0, 2.8, 3.8), 0.34, 0.2, 4), b.secondary, 'hull', FACETED);
  b.nozzles.push({ pos: new Vector3(0, 0, -0.6), radius: 1.1 });
  b.muzzles.push(new Vector3(0, 0, -6.1));
  b.eye.set(0, 1.2, -2);
}

function prism(b: Builder): void {
  b.add(crystal(new Vector3(0, 0, -13.5), new Vector3(0, 0, 13.5), 4.4, 4.4, 6, [0.26, 0.74]), b.primary, 'hull', FACETED);
  b.add(loft([ring(-1.1, 4.52, 4.52, 6), ring(1.1, 4.52, 4.52, 6)], false, false), dim(b.glow, 0.8), 'lights');
  b.add(orb(0.9, 0, 0, -13.4), b.glow, 'lights');
  // A ring of attendant crystals.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const x = Math.cos(a) * 8.2;
    const y = Math.sin(a) * 8.2;
    b.add(crystal(new Vector3(x, y, -4.2), new Vector3(x * 1.04, y * 1.04, 3.4), 0.9, 0.9, 4, [0.4, 0.55]), i % 2 ? b.secondary : b.primary, 'hull', FACETED);
  }
  // Three long vanes raked aft.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
    const dir = new Vector3(Math.cos(a), Math.sin(a), 0);
    b.add(crystal(dir.clone().multiplyScalar(5.6).setZ(3), dir.clone().multiplyScalar(11.5).setZ(13), 0.5, 1.3, 4, [0.3, 0.5]), b.secondary, 'hull', FACETED);
  }
  b.nozzles.push({ pos: new Vector3(0, 0, 0), radius: 3 });
  b.muzzles.push(new Vector3(0, 0, -13.5));
  b.eye.set(0, 5, -4);
}

const BUILDERS: Record<AlienKind, (b: Builder) => void> = { carrier, needle, broodmother, queen: broodmother, lancer, bulwark, dreadnought: bulwark, shard, prism, heart: prism };

/**
 * How much bigger a hull is built than its plan. The factions' great ships
 * are their heavy classes grown several times over, in their own colours, so
 * a pilot knows at a glance both whose she is and that she is not the usual.
 */
const GROWN: Partial<Record<AlienKind, number>> = { carrier: CARRIER_SCALE, queen: 2.7, dreadnought: 2.9, heart: 2.5 };

const cache = new Map<EnemyKind, ShipGeometry>();

/** Builds one alien hull. Prefer alienGeometry, which shares one copy per class. */
export function buildAlienGeometry(kind: AlienKind): ShipGeometry {
  const def = ENEMIES[kind];
  const builder = new Builder(new Color(def.paint), new Color(def.trim), new Color(def.glow));
  BUILDERS[kind](builder);
  const grown = GROWN[kind] ?? 1;
  // Bigger hulls take the plating texture at a bigger scale, or the plates would be the size of a hand.
  const geo = builder.build((def.keel ? 0.05 : def.faction === 'dreth' ? 0.12 : 0.21) / (def.keel ? 1 : grown));
  return grown === 1 ? geo : stretch(geo, [grown, grown, grown]);
}

/** The shared hull for an alien class. Every ship of that class draws the same buffers. */
export function alienGeometry(kind: AlienKind): ShipGeometry {
  let geo = cache.get(kind);
  if (!geo) {
    geo = buildAlienGeometry(kind);
    cache.set(kind, geo);
  }
  return geo;
}

/** Frees the shared hulls (when the game is torn down). */
export function disposeAlienGeometry(): void {
  for (const geo of cache.values()) {
    geo.hull.dispose();
    geo.glass?.dispose();
    geo.lights.dispose();
  }
  cache.clear();
}
