import { patternById, type PatternId } from './livery';
/**
 * The modular ship catalogue: every part a pilot can bolt on, what it costs
 * and how it changes the way the ship flies. Pure data + maths, no rendering.
 */

export type Slot = 'nose' | 'body' | 'wings' | 'engines' | 'tail';
export const SLOTS: readonly Slot[] = ['nose', 'body', 'wings', 'engines', 'tail'];

export const SLOT_LABEL: Readonly<Record<Slot, string>> = {
  nose: 'Cockpit',
  body: 'Fuselage',
  wings: 'Wings',
  engines: 'Engines',
  tail: 'Tail',
};

/** Multipliers (1 = no change) plus flat cargo space. */
export interface PartMods {
  speed?: number;
  accel?: number;
  agility?: number;
  shield?: number;
  hull?: number;
  energy?: number;
  firepower?: number;
  cruise?: number;
  scan?: number;
  cargo?: number;
}

export interface PartDef {
  id: string;
  slot: Slot;
  name: string;
  price: number;
  blurb: string;
  mods: PartMods;
}

export const PARTS: readonly PartDef[] = [
  // --- Cockpits ---------------------------------------------------------
  { id: 'dart', slot: 'nose', name: 'Dart', price: 0, blurb: 'A clean, pointed nose. No surprises.', mods: {} },
  { id: 'bubble', slot: 'nose', name: 'Observer', price: 2400, blurb: 'Bubble canopy and a long-range sensor suite.', mods: { scan: 1.6, shield: 1.1 } },
  { id: 'shuttle', slot: 'nose', name: 'Orbiter', price: 3200, blurb: 'Blunt, heat-shielded shuttle nose. Takes a beating.', mods: { hull: 1.25, agility: 0.95 } },
  { id: 'hammer', slot: 'nose', name: 'Hammerhead', price: 5200, blurb: 'A wide gun deck with forward cannon prongs.', mods: { firepower: 1.2, speed: 0.95 } },
  // --- Fuselages --------------------------------------------------------
  { id: 'lance', slot: 'body', name: 'Lance', price: 0, blurb: 'Slim courier hull built for speed.', mods: { speed: 1.06, cargo: 6 } },
  { id: 'hauler', slot: 'body', name: 'Hauler', price: 4200, blurb: 'A boxy freight hull with reinforced frames.', mods: { cargo: 20, hull: 1.3, speed: 0.9, agility: 0.9 } },
  { id: 'manta', slot: 'body', name: 'Manta', price: 5600, blurb: 'A blended lifting body that turns on a coin.', mods: { agility: 1.12, cargo: 10 } },
  { id: 'twin', slot: 'body', name: 'Catamaran', price: 6800, blurb: 'Twin booms packed with capacitors.', mods: { energy: 1.3, cargo: 12, shield: 1.08 } },
  // --- Wings ------------------------------------------------------------
  { id: 'stub', slot: 'wings', name: 'Stub Fins', price: 0, blurb: 'Minimal control surfaces.', mods: {} },
  { id: 'delta', slot: 'wings', name: 'Delta', price: 1800, blurb: 'A broad delta for crisp handling.', mods: { agility: 1.1 } },
  { id: 'swept', slot: 'wings', name: 'Swept', price: 2600, blurb: 'Long swept wings with winglets. Fast and stable.', mods: { speed: 1.06, agility: 1.05 } },
  { id: 'xfoil', slot: 'wings', name: 'X-Foil', price: 6400, blurb: 'Four foils, four cannons.', mods: { firepower: 1.25, agility: 1.05, speed: 0.96 } },
  { id: 'forward', slot: 'wings', name: 'Forward Sweep', price: 4800, blurb: 'Unstable by design. Snaps into turns.', mods: { agility: 1.2, hull: 0.92 } },
  // --- Engines ----------------------------------------------------------
  { id: 'mono', slot: 'engines', name: 'Mono Thruster', price: 0, blurb: 'One big reliable bell.', mods: {} },
  { id: 'twinjet', slot: 'engines', name: 'Twin Jets', price: 3000, blurb: 'Paired thrusters with stronger acceleration.', mods: { accel: 1.18, speed: 1.05 } },
  { id: 'quad', slot: 'engines', name: 'Quad Cluster', price: 7200, blurb: 'Four hot nozzles. Thirsty but brutal.', mods: { accel: 1.35, speed: 1.1, energy: 0.9 } },
  { id: 'ion', slot: 'engines', name: 'Ion Ring', price: 8800, blurb: 'A ring drive tuned for top speed and long hauls.', mods: { speed: 1.18, cruise: 1.3, accel: 0.9 } },
  // --- Tails ------------------------------------------------------------
  { id: 'clean', slot: 'tail', name: 'Clean', price: 0, blurb: 'No tail surfaces.', mods: {} },
  { id: 'vtail', slot: 'tail', name: 'V-Tail', price: 1200, blurb: 'Canted fins for tighter turns.', mods: { agility: 1.06 } },
  { id: 'fin', slot: 'tail', name: 'Tall Fin', price: 1500, blurb: 'A single stabiliser carrying a shield emitter.', mods: { agility: 1.03, shield: 1.08 } },
  { id: 'twinfin', slot: 'tail', name: 'Twin Fins', price: 2200, blurb: 'Two verticals for precise control.', mods: { agility: 1.09, speed: 0.98 } },
];

const partIndex = new Map(PARTS.map((p) => [p.id, p]));

export function partById(id: string): PartDef {
  const part = partIndex.get(id);
  if (!part) throw new Error(`Unknown part: ${id}`);
  return part;
}

export function partsForSlot(slot: Slot): PartDef[] {
  return PARTS.filter((p) => p.slot === slot);
}

/**
 * The airframe everything else bolts on to. A pilot can own several ships,
 * and the class of each one sets its character before a single part is
 * changed: a freighter is a freighter whatever wings it wears.
 */
export type FrameId = 'courier' | 'freighter' | 'interceptor' | 'racer';

export interface FrameDef {
  id: FrameId;
  name: string;
  price: number;
  blurb: string;
  /** What it is for, in a few words. */
  best: string;
  mods: PartMods;
  /** How the airframe stretches the parts fitted to it: width, height, length. */
  shape: readonly [number, number, number];
  /** Factory colours: hull, accent. */
  paint: readonly [number, number];
}

export const FRAMES: readonly FrameDef[] = [
  {
    id: 'courier', name: 'Courier', price: 6000,
    blurb: 'The ship every pilot starts in. Does a bit of everything and nothing badly.',
    best: 'All-rounder', mods: {}, shape: [1, 1, 1], paint: [0xd9dde2, 0xc8452c],
  },
  {
    id: 'freighter', name: 'Freighter', price: 14000,
    blurb: 'A deep hold in a thick skin. Slow to turn and slow to stop, and it pays for itself in freight.',
    best: 'Trade runs and mining', mods: { cargo: 26, hull: 1.45, shield: 1.15, speed: 0.86, accel: 0.8, agility: 0.72 }, shape: [1.3, 1.3, 1.12], paint: [0xb8a078, 0x3a3f47],
  },
  {
    id: 'racer', name: 'Racer', price: 18000,
    blurb: 'An engine with a seat. Thin skin, light guns, almost no hold, and nothing in the system keeps up with it.',
    best: 'Courses and rush work', mods: { speed: 1.2, accel: 1.35, agility: 1.12, cruise: 1.1, hull: 0.7, shield: 0.75, firepower: 0.8, cargo: -4 }, shape: [0.82, 0.84, 1.18], paint: [0xe09a2c, 0x16181c],
  },
  {
    id: 'interceptor', name: 'Interceptor', price: 24000,
    blurb: 'Built round its guns and its capacitors. Turns inside anything it meets and hits harder when it gets there.',
    best: 'Bounties and escort work', mods: { firepower: 1.22, agility: 1.18, shield: 1.2, energy: 1.2, accel: 1.1, cargo: -4 }, shape: [1.12, 0.86, 1], paint: [0x3a3f47, 0x2c58b0],
  },
];

const frameIndex = new Map<string, FrameDef>(FRAMES.map((f) => [f.id, f]));

/** A frame by id; anything unknown (or a ship from before frames existed) is the courier. */
export function frameById(id: string | undefined): FrameDef {
  return frameIndex.get(id ?? '') ?? FRAMES[0]!;
}

export interface ShipConfig {
  /** The airframe. Absent on ships from before there was a choice: the courier. */
  frame?: FrameId;
  nose: string;
  body: string;
  wings: string;
  engines: string;
  tail: string;
  /** Paint colours as 0xRRGGBB. */
  primary: number;
  secondary: number;
  glow: number;
  /** Where the accent colour goes on the fuselage. Absent on ships that never had one: plain. */
  pattern?: PatternId;
}

export const DEFAULT_SHIP: Readonly<ShipConfig> = {
  frame: 'courier',
  nose: 'dart',
  body: 'lance',
  wings: 'delta',
  engines: 'mono',
  tail: 'fin',
  primary: 0xd9dde2,
  secondary: 0xc8452c,
  glow: 0x58c8ff,
  pattern: 'plain',
};

export const PAINTS: readonly { name: string; color: number }[] = [
  { name: 'Arctic', color: 0xd9dde2 },
  { name: 'Graphite', color: 0x3a3f47 },
  { name: 'Signal Red', color: 0xc8452c },
  { name: 'Amber', color: 0xe09a2c },
  { name: 'Racing Green', color: 0x2f6a48 },
  { name: 'Cobalt', color: 0x2c58b0 },
  { name: 'Violet', color: 0x6a45b0 },
  { name: 'Sand', color: 0xb8a078 },
  { name: 'Teal', color: 0x2a9a9a },
  { name: 'Obsidian', color: 0x16181c },
];

export const GLOWS: readonly { name: string; color: number }[] = [
  { name: 'Ion Blue', color: 0x58c8ff },
  { name: 'Plasma', color: 0xb070ff },
  { name: 'Afterburn', color: 0xff8a3a },
  { name: 'Emerald', color: 0x5affa0 },
  { name: 'Solar', color: 0xffe07a },
  { name: 'Crimson', color: 0xff4a5a },
];

export type UpgradeId = 'engine' | 'shield' | 'hull' | 'weapon' | 'cargo' | 'cruise' | 'mining';
export type Upgrades = Record<UpgradeId, number>;

export const MAX_UPGRADE = 5;

export const UPGRADES: readonly { id: UpgradeId; name: string; blurb: string; basePrice: number }[] = [
  { id: 'engine', name: 'Engine Tuning', blurb: '+7% top speed and thrust per level.', basePrice: 900 },
  { id: 'shield', name: 'Shield Capacitors', blurb: '+20% shield strength per level.', basePrice: 800 },
  { id: 'hull', name: 'Hull Plating', blurb: '+20% hull integrity per level.', basePrice: 700 },
  { id: 'weapon', name: 'Laser Focus', blurb: '+15% weapon damage per level.', basePrice: 1000 },
  { id: 'cargo', name: 'Cargo Racks', blurb: '+4 cargo units per level.', basePrice: 600 },
  { id: 'cruise', name: 'Cruise Drive', blurb: '+15% cruise speed per level.', basePrice: 1200 },
  { id: 'mining', name: 'Mining Cutters', blurb: 'Lasers break rock 50% faster per level, and free more from each one.', basePrice: 500 },
];

export function noUpgrades(): Upgrades {
  return { engine: 0, shield: 0, hull: 0, weapon: 0, cargo: 0, cruise: 0, mining: 0 };
}

/** Price to go from `level` to `level + 1`. */
export function upgradePrice(id: UpgradeId, level: number): number {
  const def = UPGRADES.find((u) => u.id === id);
  if (!def) throw new Error(`Unknown upgrade: ${id}`);
  return Math.round(def.basePrice * Math.pow(1.9, level));
}

export interface ShipStats {
  /** Top speed under normal thrust, units/s. */
  maxSpeed: number;
  boostSpeed: number;
  /** Forward acceleration, units/s². */
  accel: number;
  /** Peak turn rates, rad/s. */
  pitchRate: number;
  yawRate: number;
  rollRate: number;
  shield: number;
  hull: number;
  energy: number;
  energyRegen: number;
  cargo: number;
  laserDamage: number;
  /** Mining Cutters level: how fast the lasers break rock and how much they free. */
  cutters: number;
  /** Top cruise-drive speed in open space, units/s. */
  cruiseSpeed: number;
  /** Multiplier on discovery scan ranges. */
  scan: number;
}

const BASE: ShipStats = {
  maxSpeed: 260,
  boostSpeed: 620,
  accel: 150,
  pitchRate: 1.25,
  yawRate: 0.95,
  rollRate: 2.1,
  shield: 100,
  hull: 100,
  energy: 100,
  energyRegen: 16,
  cargo: 0,
  laserDamage: 12,
  cutters: 0,
  cruiseSpeed: 52_000,
  scan: 1,
};

export function computeStats(config: ShipConfig, upgrades: Upgrades): ShipStats {
  const m = { speed: 1, accel: 1, agility: 1, shield: 1, hull: 1, energy: 1, firepower: 1, cruise: 1, scan: 1, cargo: 0 };
  // The airframe first, then what is bolted to it.
  for (const mods of [frameById(config.frame).mods, ...SLOTS.map((slot) => partById(config[slot]).mods)]) {
    m.speed *= mods.speed ?? 1;
    m.accel *= mods.accel ?? 1;
    m.agility *= mods.agility ?? 1;
    m.shield *= mods.shield ?? 1;
    m.hull *= mods.hull ?? 1;
    m.energy *= mods.energy ?? 1;
    m.firepower *= mods.firepower ?? 1;
    m.cruise *= mods.cruise ?? 1;
    m.scan *= mods.scan ?? 1;
    m.cargo += mods.cargo ?? 0;
  }
  const engine = 1 + 0.07 * upgrades.engine;
  return {
    maxSpeed: BASE.maxSpeed * m.speed * engine,
    boostSpeed: BASE.boostSpeed * m.speed * engine,
    accel: BASE.accel * m.accel * engine,
    pitchRate: BASE.pitchRate * m.agility,
    yawRate: BASE.yawRate * m.agility,
    rollRate: BASE.rollRate * m.agility,
    shield: BASE.shield * m.shield * (1 + 0.2 * upgrades.shield),
    hull: BASE.hull * m.hull * (1 + 0.2 * upgrades.hull),
    energy: BASE.energy * m.energy,
    energyRegen: BASE.energyRegen * m.energy,
    cargo: Math.max(0, Math.round(m.cargo + 4 * upgrades.cargo)),
    laserDamage: BASE.laserDamage * m.firepower * (1 + 0.15 * upgrades.weapon),
    cutters: upgrades.mining ?? 0,
    cruiseSpeed: BASE.cruiseSpeed * m.cruise * (1 + 0.15 * upgrades.cruise),
    scan: m.scan,
  };
}

/** Sanitises a config loaded from storage: unknown parts fall back to defaults. */
export function validConfig(raw: Partial<ShipConfig> | undefined): ShipConfig {
  const config: ShipConfig = { ...DEFAULT_SHIP };
  if (!raw) return config;
  config.frame = frameById(raw.frame).id;
  for (const slot of SLOTS) {
    const id = raw[slot];
    if (typeof id === 'string' && partIndex.get(id)?.slot === slot) config[slot] = id;
  }
  for (const key of ['primary', 'secondary', 'glow'] as const) {
    const value = raw[key];
    if (typeof value === 'number' && Number.isFinite(value)) config[key] = value & 0xffffff;
  }
  config.pattern = patternById(raw.pattern).id;
  return config;
}
