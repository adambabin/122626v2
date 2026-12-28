import { Vector3 } from 'three';

/**
 * The Helion system and its neighbour Carrow: every body, station, asteroid
 * field and point of interest in VG18. Pure data — no rendering — so it can be
 * unit-tested and reused by the map, missions, traffic and save systems alike.
 *
 * Units are metres-ish "game units": the player ship is ~14 units long, a
 * rocky planet is some 25 000 across, a gas giant nearly 80 000, and the
 * system spans ~3 million. Stations sit about half a planet-radius above
 * their planet, close enough that it fills the sky.
 *
 * Both systems live in the one space, twelve million apart: further than
 * anything can be seen, so neither shows in the other's sky, and near enough
 * that positions stay exact. The only way across is the pair of gates.
 */

export const enum Surface {
  Rock = 0,
  Lava = 1,
  Desert = 2,
  Terra = 3,
  Gas = 4,
  Ice = 5,
  Cloudy = 6,
  Exotic = 7,
  Sulfur = 8,
}

export interface RingDef {
  inner: number;
  outer: number;
  color: number;
  opacity: number;
  seed: number;
}

/** A star and the system named for it. */
export interface StarDef {
  id: string;
  name: string;
  radius: number;
  color: number;
  /** Where it sits. Helion is the origin. */
  origin: readonly [number, number, number];
  /** Its light on a hull or a planet, against Helion's. */
  tint: readonly [number, number, number];
  /** The colours of its face as the shader mixes them, cool to hot, and of the glow and glare round it. */
  face: readonly [readonly [number, number, number], readonly [number, number, number]];
  corona: number;
  glare: number;
  blurb: string;
}

export interface BodyDef {
  id: string;
  name: string;
  kind: 'planet' | 'moon';
  parent?: string;
  /** The star a planet circles, when it is not Helion. A moon goes with its planet. */
  star?: string;
  surface: Surface;
  radius: number;
  /** Distance from the parent (or the sun) and position angle in degrees. */
  orbit: number;
  angle: number;
  /** Height above the ecliptic. */
  lift: number;
  /** Axial tilt in degrees and spin in radians per second. */
  tilt: number;
  spin: number;
  seed: number;
  /** Four palette colours; meaning depends on the surface type. */
  palette: [number, number, number, number];
  /** Surface-specific shape parameters (see planet bake shader). */
  params: [number, number, number, number];
  atmosphere?: { color: number; strength: number; height: number };
  clouds?: { cover: number; speed: number; color: number };
  rings?: RingDef;
  /** Glowing surface features (lava, city lights…). */
  emissive?: { color: number; nightOnly: boolean; strength: number };
  /**
   * Polar lights on the night side: a wandering oval round each pole.
   * `latitude` is where the oval sits and `width` how broad it is, in degrees.
   * `color` is the body of the curtain, `fringe` its poleward edge.
   */
  aurora?: { color: number; fringe: number; strength: number; latitude: number; width: number };
  /** Lightning in the cloud tops: strikes a second across the part of the globe in view. */
  storms?: { rate: number; color: number };
  /** Strength of terrain relief shading. 0 for gas giants. */
  bump: number;
  /** Ocean glint strength. */
  specular: number;
  /** Half-size texture for small moons. */
  small?: boolean;
  blurb: string;
}

export type StationKind = 'hub' | 'industrial' | 'mining' | 'refinery' | 'resort' | 'science';

export interface StationDef {
  id: string;
  name: string;
  kind: StationKind;
  /** Body it orbits, or null for free-floating. */
  body: string | null;
  /** Offset from the body centre (or absolute position when body is null). */
  offset: [number, number, number];
  seed: number;
  blurb: string;
}

export interface FieldDef {
  id: string;
  name: string;
  center: [number, number, number];
  radius: number;
  /** Vertical squash: 1 = sphere, 0.2 = thin disc. */
  flatten: number;
  count: number;
  minSize: number;
  maxSize: number;
  ice: boolean;
  /** Tilt of the field's disc about the Z axis, degrees (matches ring planes). */
  tilt?: number;
  seed: number;
  blurb: string;
}

export type PoiKind = 'derelict' | 'beacon' | 'nebula' | 'comet' | 'artifact' | 'hideout';

export interface PoiDef {
  id: string;
  name: string;
  kind: PoiKind;
  pos: [number, number, number];
  /** Distance at which it counts as discovered. */
  scanRange: number;
  reward: number;
  blurb: string;
}

/**
 * A nebula a ship can fly into: gas thick enough to hide in. Each belongs to
 * the point of interest at its heart.
 */
export interface CloudDef {
  /** The nebula point of interest this is the body of. */
  id: string;
  /** A ship nearer the heart than this is in the cloud. */
  radius: number;
  /** The colours of the gas, seen from outside. */
  tints: readonly number[];
  /** What everything fades into inside. */
  haze: number;
  /** The colour its lightning lights it. */
  flash: number;
}

/**
 * One end of the way between the systems: a ring to fly through. A ship that
 * crosses one comes out of its twin, going the same way.
 */
export interface GateDef {
  id: string;
  name: string;
  /** The star whose system it stands in. */
  star: string;
  /** The gate it leads to. */
  twin: string;
  pos: [number, number, number];
  /** The way the ring faces: along the line between the two stars. */
  axis: [number, number, number];
  /** The opening a ship has to pass through. */
  radius: number;
  blurb: string;
}

export interface RaceDef {
  id: string;
  name: string;
  /** Control points; gates are sampled along a smooth curve through them. */
  path: [number, number, number][];
  gates: number;
  gateRadius: number;
  /** Medal times in seconds: gold, silver, bronze. */
  medals: [number, number, number];
  prize: number;
  blurb: string;
}

export const SUN: StarDef = {
  id: 'helion',
  name: 'Helion',
  radius: 45_000,
  color: 0xfff1d6,
  origin: [0, 0, 0],
  tint: [1, 1, 1],
  face: [[1, 0.36, 0.08], [1, 0.92, 0.78]],
  corona: 0xffb060,
  glare: 0xfff0d8,
  blurb: 'A stable G-type main-sequence star. Everything in the system falls around it.',
};

/** The star at the far end of the gate: old, swollen and the colour of a forge. */
export const CARROW: StarDef = {
  id: 'carrow',
  name: 'Carrow',
  radius: 78_000,
  color: 0xff9a5c,
  origin: [12_000_000, 0, -3_000_000],
  tint: [1.06, 0.7, 0.44],
  face: [[0.85, 0.12, 0.02], [1, 0.46, 0.13]],
  corona: 0xff6a30,
  glare: 0xffc09a,
  blurb: 'An old orange giant, swollen to twice Helion\'s width and cooling. Its light is the colour of a forge, and everything under it looks like something being made.',
};

export const STARS: readonly StarDef[] = [SUN, CARROW];

/** A place in the Carrow system, given from its star. */
function carrow(x: number, y: number, z: number): [number, number, number] {
  return [CARROW.origin[0] + x, CARROW.origin[1] + y, CARROW.origin[2] + z];
}

export const BODIES: readonly BodyDef[] = [
  {
    id: 'cinder', name: 'Cinder', kind: 'planet', surface: Surface.Lava, radius: 6000,
    orbit: 140_000, angle: 200, lift: 1200, tilt: 3, spin: 0.012, seed: 11,
    palette: [0x1a1412, 0x3a2a24, 0xff5a12, 0xffd27a], params: [1, 0, 0, 0],
    atmosphere: { color: 0xff6a2a, strength: 0.35, height: 0.04 },
    emissive: { color: 0xff7a2a, nightOnly: false, strength: 2.4 },
    bump: 1.2, specular: 0,
    blurb: 'Tidally scorched and split by rivers of magma. Its crust never fully cools.',
  },
  {
    id: 'aurel', name: 'Aurel', kind: 'planet', surface: Surface.Cloudy, radius: 10_800,
    orbit: 200_000, angle: 310, lift: -1800, tilt: 177, spin: 0.004, seed: 23,
    palette: [0xa0854e, 0xb3a47d, 0x886630, 0xbcb399], params: [1, 0.5, 0, 0],
    atmosphere: { color: 0xffd98a, strength: 0.9, height: 0.07 },
    storms: { rate: 0.5, color: 0xfff0c8 },
    bump: 0, specular: 0,
    blurb: 'Wrapped in a crushing golden overcast of acid cloud. Nothing has ever landed and returned.',
  },
  {
    id: 'meridia', name: 'Meridia', kind: 'planet', surface: Surface.Terra, radius: 12_600,
    orbit: 280_000, angle: 20, lift: 0, tilt: 23, spin: 0.01, seed: 37,
    palette: [0x06204a, 0x1a6a8c, 0x2f6b2c, 0xb09a62], params: [0.02, 0.86, 0.35, 0],
    atmosphere: { color: 0x5a9cff, strength: 0.9, height: 0.045 },
    clouds: { cover: 0.34, speed: 0.004, color: 0xffffff },
    emissive: { color: 0xffc670, nightOnly: true, strength: 1.6 },
    aurora: { color: 0x4dff9a, fringe: 0xc050ff, strength: 0.85, latitude: 67, width: 4 },
    storms: { rate: 0.45, color: 0xdfe8ff },
    bump: 1.1, specular: 1,
    blurb: 'The system\'s homeworld: blue oceans, weather, and city lights across the night side.',
  },
  {
    id: 'luneth', name: 'Luneth', kind: 'moon', parent: 'meridia', surface: Surface.Rock, radius: 3300,
    orbit: 46_500, angle: 135, lift: 5400, tilt: 2, spin: 0.003, seed: 41,
    palette: [0x8f8c88, 0x5d5b59, 0x3a3a3c, 0xcfccc6], params: [1, 0.5, 0, 0],
    bump: 1.6, specular: 0, small: true,
    blurb: 'Meridia\'s airless companion, pocked by four billion years of impacts.',
  },
  {
    id: 'rustfall', name: 'Rustfall', kind: 'planet', surface: Surface.Desert, radius: 9000,
    orbit: 370_000, angle: 75, lift: 2000, tilt: 25, spin: 0.011, seed: 53,
    palette: [0xa8502a, 0xd49a62, 0x5a2a1a, 0xf4ece4], params: [0.9, 0.3, 0, 0],
    atmosphere: { color: 0xe8a070, strength: 0.4, height: 0.035 },
    clouds: { cover: 0.12, speed: 0.006, color: 0xf2d2b0 },
    bump: 1.3, specular: 0,
    blurb: 'An iron-oxide desert world of dust storms, dry canyons and thin frost caps.',
  },
  {
    id: 'pebble', name: 'Pebble', kind: 'moon', parent: 'rustfall', surface: Surface.Rock, radius: 1560,
    orbit: 27_000, angle: 250, lift: -1500, tilt: 0, spin: 0.02, seed: 59,
    palette: [0x6a5a50, 0x4a3e38, 0x2c2622, 0x8a7a6c], params: [1, 0.75, 0, 0],
    bump: 1.8, specular: 0, small: true,
    blurb: 'A captured asteroid tumbling in low orbit over Rustfall.',
  },
  {
    id: 'tempest', name: 'Tempest', kind: 'planet', surface: Surface.Gas, radius: 39_000,
    orbit: 640_000, angle: 140, lift: -2400, tilt: 4, spin: 0.02, seed: 67,
    palette: [0x8a5a3a, 0xd9b48a, 0xf2e6d0, 0xb0492a], params: [15, 2.6, 0.17, 1],
    atmosphere: { color: 0xffd9b0, strength: 0.55, height: 0.03 },
    aurora: { color: 0xff5ab4, fringe: 0x7a5aff, strength: 0.9, latitude: 72, width: 2.4 },
    storms: { rate: 1.1, color: 0xe8ecff },
    bump: 0, specular: 0,
    blurb: 'A banded gas giant with a storm large enough to swallow Meridia whole.',
  },
  {
    id: 'sulfa', name: 'Sulfa', kind: 'moon', parent: 'tempest', surface: Surface.Sulfur, radius: 3900,
    orbit: 90_000, angle: 40, lift: 900, tilt: 0, spin: 0.006, seed: 71,
    palette: [0xad9b3b, 0xb96821, 0xc3c0a6, 0x16100c], params: [1, 0, 0, 0],
    emissive: { color: 0xff5a1a, nightOnly: false, strength: 2 },
    bump: 0.8, specular: 0, small: true,
    blurb: 'Kneaded by Tempest\'s gravity into the most volcanic body in the system.',
  },
  {
    id: 'viridia', name: 'Viridia', kind: 'moon', parent: 'tempest', surface: Surface.Terra, radius: 6900,
    orbit: 141_000, angle: 165, lift: -3600, tilt: 12, spin: 0.012, seed: 79,
    palette: [0x0a4a4a, 0x2aa89a, 0x1f7a3a, 0x6a8a2a], params: [-0.08, 0.97, 0.05, 0],
    atmosphere: { color: 0x7affd0, strength: 0.9, height: 0.07 },
    clouds: { cover: 0.4, speed: 0.005, color: 0xf0fff8 },
    storms: { rate: 0.6, color: 0xe0fff0 },
    bump: 1, specular: 0.8,
    blurb: 'A warm jungle moon, green from pole to pole under perpetual rainclouds.',
  },
  {
    id: 'glint', name: 'Glint', kind: 'moon', parent: 'tempest', surface: Surface.Ice, radius: 4500,
    orbit: 192_000, angle: 285, lift: 2700, tilt: 1, spin: 0.005, seed: 83,
    palette: [0xe8f0f4, 0xa8c4d8, 0x8a4a32, 0xffffff], params: [1, 0.25, 0, 0],
    bump: 0.9, specular: 0.25, small: true,
    blurb: 'A shell of fractured ice over a hidden ocean, criss-crossed with rust-coloured cracks.',
  },
  {
    id: 'halo', name: 'Halo', kind: 'planet', surface: Surface.Gas, radius: 33_000,
    orbit: 860_000, angle: 250, lift: 3200, tilt: 24, spin: 0.022, seed: 97,
    palette: [0xb89a62, 0xe0c890, 0xf2e8c4, 0xcaa870], params: [11, 1.2, 0, 0.55],
    atmosphere: { color: 0xffeebb, strength: 0.5, height: 0.03 },
    aurora: { color: 0x6ab4ff, fringe: 0xb48cff, strength: 0.85, latitude: 74, width: 2.4 },
    storms: { rate: 0.4, color: 0xfff4d8 },
    rings: { inner: 43_500, outer: 78_000, color: 0xe6d6b0, opacity: 0.9, seed: 5 },
    bump: 0, specular: 0,
    blurb: 'A pale-gold giant crowned by the brightest ring system in known space.',
  },
  {
    id: 'amberon', name: 'Amberon', kind: 'moon', parent: 'halo', surface: Surface.Cloudy, radius: 7200,
    orbit: 156_000, angle: 60, lift: 18_000, tilt: 0, spin: 0.004, seed: 101,
    palette: [0xc8762a, 0xe8a04a, 0x8a4a1a, 0xf2c070], params: [0.6, 0.2, 0, 0],
    atmosphere: { color: 0xffa040, strength: 1.1, height: 0.1 },
    bump: 0, specular: 0,
    blurb: 'A moon with an atmosphere thicker than Meridia\'s, hidden under orange hydrocarbon haze.',
  },
  {
    id: 'cryon', name: 'Cryon', kind: 'planet', surface: Surface.Gas, radius: 22_500,
    orbit: 1_080_000, angle: 330, lift: -4000, tilt: 82, spin: 0.015, seed: 109,
    palette: [0x4a8a8c, 0x5f9a98, 0x78a8a4, 0x36747e], params: [5, 0.5, 0, 0.22],
    atmosphere: { color: 0xa8fff4, strength: 0.45, height: 0.04 },
    aurora: { color: 0x5affd8, fringe: 0x5a8cff, strength: 0.8, latitude: 66, width: 3 },
    rings: { inner: 31_500, outer: 40_500, color: 0x9ab0b4, opacity: 0.45, seed: 9 },
    bump: 0, specular: 0,
    blurb: 'A pale cyan ice giant knocked onto its side, ringed by thin dark bands.',
  },
  {
    id: 'abyss', name: 'Abyss', kind: 'planet', surface: Surface.Gas, radius: 21_000,
    orbit: 1_270_000, angle: 45, lift: 4800, tilt: 28, spin: 0.017, seed: 127,
    palette: [0x0c2a8a, 0x1a4ac0, 0x3a72e0, 0x0a1a5a], params: [7, 1.4, 0.12, 0.6],
    atmosphere: { color: 0x4a8aff, strength: 0.8, height: 0.04 },
    aurora: { color: 0x8a6aff, fringe: 0xff6ad0, strength: 0.9, latitude: 70, width: 3 },
    storms: { rate: 0.8, color: 0xcfe0ff },
    bump: 0, specular: 0,
    blurb: 'A deep-blue giant at the edge of the light, wracked by supersonic methane winds.',
  },
  {
    id: 'shiver', name: 'Shiver', kind: 'moon', parent: 'abyss', surface: Surface.Ice, radius: 3600,
    orbit: 66_000, angle: 200, lift: -2100, tilt: 0, spin: 0.004, seed: 131,
    palette: [0xd8e8f0, 0x9ab8e0, 0x5a7aa8, 0xffffff], params: [1, 0.6, 0, 0],
    atmosphere: { color: 0xb0d0ff, strength: 0.2, height: 0.03 },
    bump: 1.2, specular: 0.2, small: true,
    blurb: 'A frozen moon whose nitrogen geysers paint dark streaks across the ice.',
  },
  {
    id: 'nyx', name: 'Nyx', kind: 'planet', surface: Surface.Exotic, radius: 5100,
    orbit: 1_460_000, angle: 190, lift: -6400, tilt: 40, spin: 0.008, seed: 139,
    palette: [0x2a1040, 0x5a2a8a, 0x8a4ad0, 0xff5ae0], params: [1, 0, 0, 0],
    atmosphere: { color: 0xb060ff, strength: 0.6, height: 0.05 },
    emissive: { color: 0xff6af0, nightOnly: false, strength: 1.8 },
    bump: 1.4, specular: 0.3,
    blurb: 'A violet dwarf world of crystal plains that glow faintly from within. Nobody knows why.',
  },
  // --- Carrow -------------------------------------------------------------
  {
    id: 'kiln', name: 'Kiln', kind: 'planet', star: 'carrow', surface: Surface.Lava, radius: 7800,
    orbit: 250_000, angle: 75, lift: 900, tilt: 6, spin: 0.009, seed: 151,
    palette: [0x120e0e, 0x2e201c, 0xff3a0a, 0xffb060], params: [1, 0, 0, 0],
    atmosphere: { color: 0xff5a22, strength: 0.45, height: 0.05 },
    emissive: { color: 0xff6a22, nightOnly: false, strength: 2.6 },
    bump: 1.3, specular: 0,
    blurb: 'So close to Carrow that the star fills a third of its sky. Its crust is a skin on a sea of rock.',
  },
  {
    id: 'sorrel', name: 'Sorrel', kind: 'planet', star: 'carrow', surface: Surface.Terra, radius: 11_400,
    orbit: 440_000, angle: 205, lift: -1500, tilt: 14, spin: 0.009, seed: 163,
    palette: [0x0a2a36, 0x1f6a72, 0x8a3a22, 0xc8a070], params: [0.04, 0.9, 0.3, 0],
    atmosphere: { color: 0x7ac0d8, strength: 0.85, height: 0.05 },
    clouds: { cover: 0.3, speed: 0.004, color: 0xfff0e0 },
    emissive: { color: 0xffd090, nightOnly: true, strength: 1.4 },
    aurora: { color: 0xffa04d, fringe: 0xff5a8a, strength: 0.8, latitude: 68, width: 4 },
    storms: { rate: 0.4, color: 0xffe8d8 },
    bump: 1.1, specular: 0.9,
    blurb: 'Carrow\'s one living world. Its forests grew red to drink an orange sun, and its seas are the colour of old copper.',
  },
  {
    id: 'thimble', name: 'Thimble', kind: 'moon', parent: 'sorrel', surface: Surface.Rock, radius: 2400,
    orbit: 40_000, angle: 320, lift: 2200, tilt: 0, spin: 0.01, seed: 167,
    palette: [0x7a6a62, 0x54463e, 0x2e2622, 0xb8a698], params: [1, 0.6, 0, 0],
    bump: 1.7, specular: 0, small: true,
    blurb: 'Sorrel\'s small grey moon, quarried hollow in places by the first settlers and then left alone.',
  },
  {
    id: 'bellows', name: 'Bellows', kind: 'planet', star: 'carrow', surface: Surface.Gas, radius: 42_000,
    orbit: 780_000, angle: 330, lift: 2600, tilt: 12, spin: 0.024, seed: 173,
    palette: [0x6a2a1a, 0xc8743a, 0xf0c890, 0x8a1e1a], params: [13, 2.2, 0.2, 0.8],
    atmosphere: { color: 0xffb080, strength: 0.55, height: 0.03 },
    aurora: { color: 0xff7a4a, fringe: 0xffd86a, strength: 0.85, latitude: 71, width: 2.6 },
    storms: { rate: 0.9, color: 0xffe8d0 },
    bump: 0, specular: 0,
    blurb: 'The largest world either side of the gate: crimson and amber bands, and storms that light its night side like a city.',
  },
  {
    id: 'tallow', name: 'Tallow', kind: 'moon', parent: 'bellows', surface: Surface.Ice, radius: 5200,
    orbit: 120_000, angle: 100, lift: -2000, tilt: 1, spin: 0.005, seed: 179,
    palette: [0xe8dcc0, 0xc8b088, 0x7a4a2a, 0xfff8e8], params: [1, 0.4, 0, 0],
    bump: 0.9, specular: 0.2, small: true,
    blurb: 'A cream-coloured moon of old ice, cracked like a candle left in the sun.',
  },
  {
    id: 'gloam', name: 'Gloam', kind: 'planet', star: 'carrow', surface: Surface.Cloudy, radius: 9600,
    orbit: 1_080_000, angle: 150, lift: -5200, tilt: 30, spin: 0.005, seed: 181,
    palette: [0x2a2a3e, 0x4a4660, 0x1a1a2a, 0x6a6480], params: [1, 0.5, 0, 0],
    atmosphere: { color: 0x8a80c0, strength: 0.8, height: 0.07 },
    storms: { rate: 1.0, color: 0xd8d0ff },
    rings: { inner: 13_500, outer: 21_000, color: 0x8a84a8, opacity: 0.5, seed: 13 },
    bump: 0, specular: 0,
    blurb: 'Slate-dark cloud from pole to pole, lit from underneath by lightning that has not stopped in living memory.',
  },
];

export const STATIONS: readonly StationDef[] = [
  {
    id: 'meridia-orbital', name: 'Meridia Orbital', kind: 'hub', body: 'meridia', offset: [-16_580, 2090, 8820], seed: 1,
    blurb: 'The busiest port in the system and home to the Pilots\' Guild.',
  },
  {
    id: 'dustport', name: 'Dustport', kind: 'industrial', body: 'rustfall', offset: [-11_990, 1120, -6110], seed: 2,
    blurb: 'Foundries and shipyards fed by Rustfall\'s iron and the belt\'s ore.',
  },
  {
    id: 'anvil', name: 'Anvil Station', kind: 'mining', body: null, offset: [259_800, 3200, 436_200], seed: 3,
    blurb: 'A mining outpost bolted to the edge of the Shard Fields.',
  },
  {
    id: 'skydock', name: 'Tempest Skydock', kind: 'refinery', body: 'tempest', offset: [57_580, 6490, 8090], seed: 4,
    blurb: 'Skims fuel from Tempest\'s upper atmosphere and sells it to anyone with credits.',
  },
  {
    id: 'ringside', name: 'Ringside', kind: 'resort', body: 'halo', offset: [-37_180, 28_500, 69_930], seed: 5,
    blurb: 'A luxury resort and racing club with the best view in the system.',
  },
  {
    id: 'coldharbor', name: 'Coldharbor', kind: 'science', body: 'shiver', offset: [430, 1110, -5640], seed: 6,
    blurb: 'A remote research post studying Shiver\'s geysers. Supplies are always short.',
  },
  // --- Carrow -------------------------------------------------------------
  {
    id: 'gatewatch', name: 'Gatewatch', kind: 'industrial', body: null, offset: carrow(-1_203_680, -3500, 317_170), seed: 7,
    blurb: 'The yard that keeps the Carrow Gate turning, and the first port anyone sees on this side of it.',
  },
  {
    id: 'highmarket', name: 'Highmarket', kind: 'hub', body: 'sorrel', offset: [8060, 1800, 15_080], seed: 8,
    blurb: 'Carrow\'s only city, hung over Sorrel\'s copper seas. Everything it cannot grow comes through the gate, and is priced like it.',
  },
  {
    id: 'stokehold', name: 'Stokehold', kind: 'refinery', body: 'bellows', offset: [-62_550, 5200, -7540], seed: 9,
    blurb: 'A gas works riding the cloud tops of Bellows. It runs hot, pays well and asks no questions about where you have been.',
  },
];

export const FIELDS: readonly FieldDef[] = [
  {
    id: 'shards-a', name: 'Shard Fields', center: [253_300, 2500, 431_700], radius: 6500, flatten: 0.45,
    count: 640, minSize: 10, maxSize: 240, ice: false, seed: 1001,
    blurb: 'The richest stretch of the main belt. Miners and pirates both work it.',
  },
  {
    id: 'shards-b', name: 'The Scatter', center: [-436_700, -3300, 253_300], radius: 7500, flatten: 0.4,
    count: 600, minSize: 12, maxSize: 300, ice: false, seed: 1002,
    blurb: 'A loose, wide swarm of carbon-dark rubble on the far side of the belt.',
  },
  {
    id: 'graveyard', name: 'The Graveyard', center: [-163_300, 4200, -475_000], radius: 5200, flatten: 0.6,
    count: 520, minSize: 8, maxSize: 180, ice: false, seed: 1003,
    blurb: 'Dense rubble around the wreck of a lost freighter. Navigation hazard.',
  },
  {
    id: 'halo-ice', name: 'Halo Ringfall', center: [-294_100, 3200, -751_100], radius: 4200, flatten: 0.16,
    count: 560, minSize: 6, maxSize: 90, ice: true, tilt: 24, seed: 1004,
    blurb: 'A clump of ring ice boulders drifting inside Halo\'s rings.',
  },
  {
    id: 'trojans', name: 'Tempest Trojans', center: [-601_400, -4800, -218_900], radius: 6000, flatten: 0.55,
    count: 560, minSize: 10, maxSize: 260, ice: false, seed: 1005,
    blurb: 'Asteroids herded by Tempest\'s gravity. A favourite ambush spot.',
  },
  // --- Carrow -------------------------------------------------------------
  {
    id: 'clinker', name: 'Clinker Drift', center: carrow(-104_190, 2000, -590_880), radius: 7000, flatten: 0.5,
    count: 620, minSize: 10, maxSize: 260, ice: false, seed: 1006,
    blurb: 'Burnt rock thrown off by Kiln\'s long dying, adrift between the lanes. Carrow\'s pirates fly better ships than Helion\'s, and this is where they keep them.',
  },
  {
    id: 'tailings', name: 'The Tailings', center: carrow(790_000, -3000, 0), radius: 6000, flatten: 0.5,
    count: 560, minSize: 8, maxSize: 220, ice: false, seed: 1007,
    blurb: 'Two centuries of spoil from the gas works, dumped where Bellows\' pull holds it. Rich picking for anyone armed.',
  },
];

export const POIS: readonly PoiDef[] = [
  {
    id: 'long-quiet', name: 'ISV Long Quiet', kind: 'derelict', pos: [-162_500, 4400, -474_300], scanRange: 2500, reward: 1500,
    blurb: 'A bulk freighter that went dark forty years ago. Her cargo is long gone; her logs are not.',
  },
  {
    id: 'relay-7', name: 'Relay Seven', kind: 'beacon', pos: [32_000, 22_000, 528_000], scanRange: 2500, reward: 600,
    blurb: 'An automated navigation relay, still broadcasting to ships that no longer listen.',
  },
  {
    id: 'lantern', name: 'Lantern Cloud', kind: 'nebula', pos: [528_000, 96_000, -528_000], scanRange: 16_000, reward: 1200,
    blurb: 'A knot of glowing gas lit from inside by newborn dust. Sensors struggle here.',
  },
  {
    id: 'emberveil', name: 'The Emberveil', kind: 'nebula', pos: [-175_000, 14_000, 360_000], scanRange: 13_000, reward: 1000,
    blurb: 'A red cloud of dust off the lane to Tempest. Nothing inside it shows on a scope, which suits the people who wait there.',
  },
  {
    id: 'vagabond', name: 'Comet Vagabond', kind: 'comet', pos: [-238_000, 34_000, -102_000], scanRange: 5000, reward: 900,
    blurb: 'A long-period comet on its first pass through the inner system in ten thousand years.',
  },
  {
    id: 'obelisk', name: 'The Obelisk', kind: 'artifact', pos: [-1_434_800, 1100, -272_100], scanRange: 2500, reward: 4000,
    blurb: 'A perfectly smooth black slab in orbit of Nyx. It predates everything else out here.',
  },
  {
    id: 'blackwake', name: 'Blackwake Hideout', kind: 'hideout', pos: [-604_100, -6100, -215_300], scanRange: 4500, reward: 2000,
    blurb: 'A hollowed-out asteroid flying no flag. Pirates launch from here.',
  },
  // --- Carrow -------------------------------------------------------------
  {
    id: 'second-wind', name: 'ISV Second Wind', kind: 'derelict', pos: carrow(-1_150_000, -2000, 290_000), scanRange: 2500, reward: 2200,
    blurb: 'The survey ship that found the gate open and went through alone. She made port nowhere; she is still pointed at Sorrel.',
  },
  {
    id: 'ironjaw', name: 'Ironjaw Hold', kind: 'hideout', pos: carrow(-101_590, 1700, -589_080), scanRange: 4500, reward: 3000,
    blurb: 'A fortress cut into the biggest rock in the Clinker Drift. The pirates of Carrow answer to whoever holds it.',
  },
  {
    id: 'twin', name: 'The Twin', kind: 'artifact', pos: carrow(-959_300, 800, 555_000), scanRange: 2500, reward: 6000,
    blurb: 'The same black slab as the Obelisk, to the millimetre, hung over Gloam and turned to face Helion. Whoever built the gate left one at each end.',
  },
];

export const CLOUDS: readonly CloudDef[] = [
  { id: 'lantern', radius: 20_000, tints: [0xff5aa0, 0x5ac8ff, 0x8a5aff, 0xffa05a, 0x5affc8], haze: 0x3b2f6a, flash: 0xc8d8ff },
  { id: 'emberveil', radius: 16_000, tints: [0xff6a3a, 0xff3a4a, 0xffa860, 0xb8407a, 0xff7a50], haze: 0x6a2c22, flash: 0xffd0a0 },
];

/** The line from Helion to Carrow. Both gates stand on it and face along it. */
const GATE_AXIS: [number, number, number] = [0.970_143, 0, -0.242_536];
export const GATE_RADIUS = 300;

export const GATES: readonly GateDef[] = [
  {
    id: 'helion-gate', name: 'Helion Gate', star: 'helion', twin: 'carrow-gate',
    pos: [1_668_650, 6000, -417_160], axis: GATE_AXIS, radius: GATE_RADIUS,
    blurb: 'A ring a third of a kilometre across, out past Cryon where nothing else is. It was found dark and dead; it lit the day a ship first flew at it. The far side is Carrow.',
  },
  {
    id: 'carrow-gate', name: 'Carrow Gate', star: 'carrow', twin: 'helion-gate',
    pos: carrow(-1_212_680, -5000, 303_170), axis: GATE_AXIS, radius: GATE_RADIUS,
    blurb: 'The way home. Gatewatch keeps it clear, and keeps count of who comes through.',
  },
];

export const RACES: readonly RaceDef[] = [
  {
    id: 'meridia-circuit', name: 'Meridia Circuit',
    path: [[0, 0, 0], [900, 300, -1400], [2600, -200, -2200], [4300, 500, -900], [4700, -300, 1100], [3000, 400, 2600], [1000, -100, 2300], [-300, 200, 900]],
    gates: 14, gateRadius: 70, medals: [38, 50, 70], prize: 1200,
    blurb: 'A flowing sprint around the approach lanes of Meridia Orbital. The classic.',
  },
  {
    id: 'shard-slalom', name: 'Shard Slalom',
    path: [[0, 0, 0], [1400, 500, 1200], [800, -600, 3000], [-1200, 300, 4200], [-2800, -400, 3000], [-3200, 600, 900], [-1800, -200, -600]],
    gates: 14, gateRadius: 60, medals: [40, 52, 72], prize: 2200,
    blurb: 'Threads straight through the densest part of the Shard Fields. Bring shields.',
  },
  {
    id: 'ringfall-run', name: 'Ringfall Run',
    path: [[0, 0, 0], [1800, 150, -900], [3600, -150, 300], [4600, 200, 2400], [3200, -200, 4200], [900, 150, 4600], [-900, -100, 2600]],
    gates: 15, gateRadius: 55, medals: [38, 49, 68], prize: 3000,
    blurb: 'Skims the ice boulders inside Halo\'s rings at full burn. Members only — until you win.',
  },
  {
    id: 'trojan-dash', name: 'Trojan Dash',
    path: [[0, 0, 0], [2060, 400, -1290], [4470, -300, -1810], [6880, 500, -770], [8430, -200, 1460], [8170, 400, 4130], [6190, -400, 6190], [3440, 300, 7310], [770, -100, 6620]],
    gates: 16, gateRadius: 80, medals: [56, 75, 104], prize: 3600,
    blurb: 'The long one: wide gates and big rocks, right across the Tempest Trojans. Pirate country, so keep an eye out before the start.',
  },
  {
    id: 'cryon-skim', name: 'Cryon Ring Skim',
    path: [[0, 0, 0], [350, -320, 2300], [-400, 260, 4700], [450, -340, 7200], [-350, 300, 9700], [400, -260, 12200], [0, 220, 14600]],
    gates: 15, gateRadius: 60, medals: [42, 54, 74], prize: 4000,
    blurb: 'Stitches up and down through Cryon\'s dark rings, six crossings in under a minute. The Dreth do not approve.',
  },
];

/** Where each race's first gate sits in the world. */
export const RACE_ORIGINS: Readonly<Record<string, { anchor: 'station' | 'field' | 'body'; id: string; offset: [number, number, number]; heading?: number }>> = {
  // `heading` turns a station course (degrees, 0 = straight out from the planet). This one is
  // swung aside so it clears both Meridia and its moon Luneth by a wide margin.
  'meridia-circuit': { anchor: 'station', id: 'meridia-orbital', offset: [1500, 300, -800], heading: -45 },
  'shard-slalom': { anchor: 'field', id: 'shards-a', offset: [1500, 0, -2500] },
  'ringfall-run': { anchor: 'field', id: 'halo-ice', offset: [-2300, 0, -2300] },
  // Laid across the field so the middle of the course passes through its heart.
  'trojan-dash': { anchor: 'field', id: 'trojans', offset: [-4270, 0, -2740] },
  // A planet anchor works in the plane of the planet's rings: x out from the planet, y off the
  // ring plane, z along the ring. This one runs along the middle of Cryon's rings.
  'cryon-skim': { anchor: 'body', id: 'cryon', offset: [36_000, 0, -7300] },
};

const DEG = Math.PI / 180;
const bodyIndex = new Map<string, BodyDef>(BODIES.map((b) => [b.id, b]));
const positionCache = new Map<string, Vector3>();

export function bodyById(id: string): BodyDef {
  const body = bodyIndex.get(id);
  if (!body) throw new Error(`Unknown body: ${id}`);
  return body;
}

export function starById(id: string): StarDef {
  const star = STARS.find((s) => s.id === id);
  if (!star) throw new Error(`Unknown star: ${id}`);
  return star;
}

/** The star a planet circles, or a moon's planet does. */
export function starOf(body: BodyDef): StarDef {
  return body.parent ? starOf(bodyById(body.parent)) : starById(body.star ?? SUN.id);
}

/** World position of a body (Helion sits at the origin). Cached; do not mutate. */
export function bodyPosition(id: string): Vector3 {
  let pos = positionCache.get(id);
  if (!pos) {
    const body = bodyById(id);
    pos = new Vector3(Math.cos(body.angle * DEG) * body.orbit, body.lift, Math.sin(body.angle * DEG) * body.orbit);
    if (body.parent) pos.add(bodyPosition(body.parent));
    else pos.add(tmpOrigin.fromArray(starOf(body).origin));
    positionCache.set(id, pos);
  }
  return pos;
}

const tmpOrigin = new Vector3();
const starOrigins = STARS.map((star) => new Vector3().fromArray(star.origin));

/**
 * The star whose system a point is in: the nearest one. The systems are so
 * far apart that there is never any doubt.
 */
export function starAt(position: Vector3): StarDef {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < starOrigins.length; i++) {
    const d = position.distanceToSquared(starOrigins[i]!);
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  return STARS[best]!;
}

/** Where a star is. Shared; do not mutate. */
export function starPosition(star: StarDef): Vector3 {
  return starOrigins[STARS.indexOf(star)]!;
}

/** From a point to the star that lights it. Not normalised. */
export function toStar(position: Vector3, out: Vector3): Vector3 {
  return out.subVectors(starPosition(starAt(position)), position);
}

export function gateById(id: string): GateDef {
  const gate = GATES.find((g) => g.id === id);
  if (!gate) throw new Error(`Unknown gate: ${id}`);
  return gate;
}

/** The gate that stands in a star's system. */
export function gateIn(star: StarDef): GateDef {
  const gate = GATES.find((g) => g.star === star.id);
  if (!gate) throw new Error(`No gate at ${star.id}`);
  return gate;
}

export function stationPosition(station: StationDef, out = new Vector3()): Vector3 {
  out.set(station.offset[0], station.offset[1], station.offset[2]);
  if (station.body) out.add(bodyPosition(station.body));
  return out;
}

/**
 * Ports that are not part of the charted world: a hold the pilot has built.
 * They are found by id like any other, and never listed with the rest, so the
 * world's own lists (and all that is dealt out from them) stay as they are.
 */
const EXTRA_STATIONS: StationDef[] = [];

export function addStation(def: StationDef): void {
  if (!EXTRA_STATIONS.some((s) => s.id === def.id)) EXTRA_STATIONS.push(def);
}

export function stationById(id: string): StationDef {
  const station = STATIONS.find((s) => s.id === id) ?? EXTRA_STATIONS.find((s) => s.id === id);
  if (!station) throw new Error(`Unknown station: ${id}`);
  return station;
}

export function fieldById(id: string): FieldDef {
  const field = FIELDS.find((f) => f.id === id);
  if (!field) throw new Error(`Unknown field: ${id}`);
  return field;
}

export function raceOrigin(raceId: string, out = new Vector3()): Vector3 {
  const origin = RACE_ORIGINS[raceId];
  if (!origin) throw new Error(`Unknown race: ${raceId}`);
  if (origin.anchor === 'station') stationPosition(stationById(origin.id), out);
  else if (origin.anchor === 'body') out.copy(bodyPosition(origin.id));
  else out.fromArray(fieldById(origin.id).center);
  return out.add(raceLocal(raceId, origin.offset));
}

const Z_AXIS = new Vector3(0, 0, 1);

/**
 * Rotates a race-local offset into the world. Races inside tilted fields follow
 * the tilt; races at a station are laid out relative to the direction away
 * from the station's planet (plus the course's `heading`), so a course keeps
 * its clearance if the station is ever moved around its planet.
 */
export function raceLocal(raceId: string, local: readonly [number, number, number], out = new Vector3()): Vector3 {
  const origin = RACE_ORIGINS[raceId];
  out.set(local[0], local[1], local[2]);
  if (!origin) return out;
  if (origin.anchor === 'field' || origin.anchor === 'body') {
    // Rings and ring fields share their planet's tilt.
    const tilt = origin.anchor === 'field' ? (fieldById(origin.id).tilt ?? 0) : bodyById(origin.id).tilt;
    if (tilt) out.applyAxisAngle(Z_AXIS, tilt * DEG);
  } else {
    const station = stationById(origin.id);
    const length = Math.hypot(station.offset[0], station.offset[2]);
    if (station.body && length > 1) {
      const turn = (origin.heading ?? 0) * DEG;
      const ox = station.offset[0] / length;
      const oz = station.offset[2] / length;
      const ax = ox * Math.cos(turn) - oz * Math.sin(turn);
      const az = ox * Math.sin(turn) + oz * Math.cos(turn);
      out.set(local[0] * ax - local[2] * az, local[1], local[0] * az + local[2] * ax);
    }
  }
  return out;
}

/** Everything the player can navigate to, for the map and nav computer. */
export interface NavPoint {
  id: string;
  name: string;
  type: 'star' | 'planet' | 'moon' | 'station' | 'field' | 'poi' | 'race' | 'gate';
  pos: Vector3;
  /** Physical radius, used for arrival distance and scan range. */
  radius: number;
  blurb: string;
}

let navCache: NavPoint[] | null = null;

export function navPoints(): readonly NavPoint[] {
  if (navCache) return navCache;
  const list: NavPoint[] = [];
  list.push({ id: SUN.id, name: SUN.name, type: 'star', pos: new Vector3(), radius: SUN.radius, blurb: SUN.blurb });
  for (const b of BODIES) list.push({ id: b.id, name: b.name, type: b.kind, pos: bodyPosition(b.id), radius: b.radius, blurb: b.blurb });
  for (const s of STATIONS) list.push({ id: s.id, name: s.name, type: 'station', pos: stationPosition(s), radius: 400, blurb: s.blurb });
  for (const f of FIELDS) list.push({ id: f.id, name: f.name, type: 'field', pos: new Vector3().fromArray(f.center), radius: f.radius, blurb: f.blurb });
  for (const p of POIS) list.push({ id: p.id, name: p.name, type: 'poi', pos: new Vector3().fromArray(p.pos), radius: p.scanRange * 0.4, blurb: p.blurb });
  for (const r of RACES) list.push({ id: r.id, name: r.name, type: 'race', pos: raceOrigin(r.id), radius: 200, blurb: r.blurb });
  // What came with the gate goes last, so the list is as it always was up to here.
  for (const star of STARS) if (star !== SUN) list.push({ id: star.id, name: star.name, type: 'star', pos: starPosition(star).clone(), radius: star.radius, blurb: star.blurb });
  for (const g of GATES) list.push({ id: g.id, name: g.name, type: 'gate', pos: new Vector3().fromArray(g.pos), radius: g.radius, blurb: g.blurb });
  navCache = list;
  return list;
}

/** Places the pilot has made for themselves, for as long as they stand. Not in navPoints(): see addStation. */
const EXTRA_NAV: NavPoint[] = [];

export function setExtraNavPoint(point: NavPoint, present: boolean): void {
  const at = EXTRA_NAV.findIndex((p) => p.id === point.id);
  if (at >= 0) EXTRA_NAV.splice(at, 1);
  if (present) EXTRA_NAV.push(point);
}

export function extraNavPoints(): readonly NavPoint[] {
  return EXTRA_NAV;
}

export function navPointById(id: string): NavPoint | undefined {
  return navPoints().find((p) => p.id === id) ?? EXTRA_NAV.find((p) => p.id === id);
}

const tmpGateA = new Vector3();
const tmpGateB = new Vector3();

/** The star whose system a station is in. */
export function stationStar(station: StationDef): StarDef {
  return station.body ? starOf(bodyById(station.body)) : starAt(tmpGateA.fromArray(station.offset));
}

/** The star whose system a place is in. */
export function systemOf(navId: string): StarDef {
  const point = navPointById(navId);
  return point ? starAt(point.pos) : SUN;
}

export function sameSystem(a: string, b: string): boolean {
  return systemOf(a) === systemOf(b);
}

/**
 * How far a ship flies between two points: straight there in one system, by
 * way of the gates between two. The jump itself is no distance at all.
 */
export function routeDistance(from: Vector3, to: Vector3): number {
  const here = starAt(from);
  const there = starAt(to);
  if (here === there) return from.distanceTo(to);
  return from.distanceTo(tmpGateA.fromArray(gateIn(here).pos)) + tmpGateB.fromArray(gateIn(there).pos).distanceTo(to);
}
