import { Vector3 } from 'three';
import type { Rng } from '../engine/rng';
import { navPointById, stationPosition, STATIONS } from '../world/data';
import type { LauncherDef } from './flares';

/**
 * Who flies against the player, in what, and how each of them fights.
 *
 * Everything here is data and small pure functions, so the rules can be
 * tested without a renderer. The combat system reads these definitions; the
 * ship shapes live in ship/aliengeo.ts.
 */

export type FactionId = 'pirate' | 'quillid' | 'dreth' | 'nacre';
export type EnemyKind = 'raider' | 'carrier' | 'needle' | 'broodmother' | 'queen' | 'lancer' | 'bulwark' | 'dreadnought' | 'shard' | 'prism' | 'heart';

export const FACTION_IDS: readonly FactionId[] = ['pirate', 'quillid', 'dreth', 'nacre'];

export interface WeaponDef {
  /**
   * bolt: ordinary pulses. lance: one hard shot after a visible charge-up.
   * drain: a held beam that empties capacitors and shields rather than
   * punching hull.
   */
  type: 'bolt' | 'lance' | 'drain';
  /** Damage per bolt; for a drain beam, shield stripped per second. */
  damage: number;
  /** Capacitor energy stripped per second (drain beams only). */
  energyDrain: number;
  /** Bolt speed, units/s. Slow shells can be side-stepped. */
  speed: number;
  /** Bolts per trigger pull, fanned `fan` radians apart. */
  shots: number;
  fan: number;
  /** Trigger pulls per burst, `gap` seconds apart, then a rest of `cooldown` seconds. */
  burst: number;
  gap: number;
  cooldown: readonly [number, number];
  /** Seconds of warning glow before a lance fires. */
  charge: number;
  range: number;
  /** Half-angle off the nose within which it will shoot, radians. */
  cone: number;
  /** Random scatter, radians (1 sigma). */
  spread: number;
  /**
   * Gunnery that allows for a turn as well as a heading: flying a steady
   * curve will not shake it, changing what you are doing will.
   */
  predictive: boolean;
  /** Visual thickness and length of the bolt, relative to a player bolt. */
  size: number;
  color: number;
  /** Which shot sound to play: 0 pulse, 1 heavy, 2 chime, 3 tick. */
  sound: 0 | 1 | 2 | 3;
}

export interface AiDef {
  /** Starts shooting passes once inside this range and roughly lined up. */
  attackRange: number;
  /** Dogfighters peel off when this close. */
  breakNear: number;
  /** Seconds spent running out after a pass. */
  breakTime: readonly [number, number];
  /**
   * Gunships and support craft hold this distance instead of making passes;
   * 0 for dogfighters.
   */
  standoff: number;
  /**
   * A capital ship proper: she holds her course instead of breaking away when
   * crowded, and her guns are in turrets, so they bear without her turning.
   */
  capital?: boolean;
}

export interface AbilityDef {
  /**
   * Plating that shrugs off fire from ahead: `through` is the share of damage
   * that still gets in, `arc` the half-angle of the protected cone, radians.
   */
  frontArmour?: { through: number; arc: number };
  /** Short-range jump: on a timer, and sometimes when hit. */
  blink?: { cooldown: number; min: number; max: number; onHit: number };
  /** Launches smaller craft while alive. */
  spawn?: { kind: EnemyKind; every: number; batch: number; max: number };
  /** Shields that come back fast unless kept under fire. */
  regen?: { delay: number; rate: number };
  /** Homing missiles, which a flare at the right moment will fool. */
  missiles?: LauncherDef;
}

export interface EnemyDef {
  kind: EnemyKind;
  faction: FactionId;
  /** Class name shown on the target read-out. */
  label: string;
  hull: number;
  shield: number;
  /** Flight envelope (compare the stock player ship: 260 / 620 / 150, turn 1.25 / 0.95). */
  speed: number;
  boost: number;
  accel: number;
  pitch: number;
  yaw: number;
  /** Smallest radius used for hit tests, so tiny craft can still be shot. */
  minRadius: number;
  /** Capital-class: bigger blast, counts as the wing's centrepiece. */
  heavy: boolean;
  /**
   * For a ship far longer than she is wide. Shots are tested along the keel,
   * and the pilot cannot fly through her.
   */
  keel?: {
    /** Half the length of the line down her middle that the hull is measured from. */
    half: number;
    /** How far the hull reaches out from that line. */
    beam: number;
    /** Whatever stands proud of the hull, as balls in her own frame: x, y, z, radius. */
    knobs: readonly (readonly [number, number, number, number])[];
  };
  /**
   * One of the factions' great ships (systems/bosses.ts): met only as a set
   * piece, never in an ordinary wing, and built several times the size of her class.
   */
  great?: true;
  /** A ball in the middle of a big ship that the pilot cannot fly through. */
  core?: number;
  /** Credits paid for the kill at tier 0. */
  bounty: number;
  /** Hull colour, also used for its wreckage. */
  paint: number;
  trim: number;
  glow: number;
  weapon: WeaponDef;
  ai: AiDef;
  abilities: AbilityDef;
}

const PULSE: WeaponDef = {
  type: 'bolt', damage: 7, energyDrain: 0, speed: 2600, shots: 1, fan: 0, burst: 4, gap: 0.16, cooldown: [1.1, 2], charge: 0,
  range: 2800, cone: 0.22, spread: 0.011, predictive: false, size: 1, color: 0xff4d33, sound: 0,
};
const DOGFIGHT: AiDef = { attackRange: 2400, breakNear: 260, breakTime: [2, 3.4], standoff: 0 };

export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  raider: {
    kind: 'raider', faction: 'pirate', label: 'Raider', hull: 70, shield: 45, speed: 229, boost: 496, accel: 150, pitch: 1.06, yaw: 0.86,
    minRadius: 9, heavy: false, bounty: 120, paint: 0x2a1c1c, trim: 0xb0201c, glow: 0xff5a3a,
    weapon: PULSE, ai: DOGFIGHT,
    // Seasoned crews and wanted pilots carry missiles; a new pilot's first raiders do not.
    abilities: { missiles: { fromTier: 1, every: [11, 17], min: 700, max: 3200, cone: 0.5 } },
  },

  // The pirates' one capital ship, met only as a set piece (systems/carrier.ts).
  carrier: {
    kind: 'carrier', faction: 'pirate', label: 'Carrier', hull: 1800, shield: 500, speed: 70, boost: 150, accel: 22, pitch: 0.1, yaw: 0.1,
    // The one knob is the island that stands on her flight deck.
    minRadius: 30, heavy: true, keel: { half: 100, beam: 30, knobs: [[21, 28, 18, 15]] }, bounty: 2500, paint: 0x5c5559, trim: 0xa8261c, glow: 0xff5a3a,
    // Turret flak: slow enough to slide out from under, and it comes from all round.
    weapon: { ...PULSE, damage: 6, speed: 1900, burst: 5, gap: 0.2, cooldown: [1.3, 2.1], range: 3400, cone: Math.PI, spread: 0.016, size: 1.5, color: 0xff7a3a, sound: 1 },
    ai: { attackRange: 3400, breakNear: 0, breakTime: [0, 0], standoff: 1500, capital: true },
    abilities: {
      // Plated everywhere but the stern: only fire from astern, into the engines, bites properly.
      frontArmour: { through: 0.3, arc: 2.2 },
      spawn: { kind: 'raider', every: 18, batch: 2, max: 3 },
      missiles: { fromTier: 0, every: [10, 15], min: 900, max: 4200, cone: Math.PI },
    },
  },

  // --- Quillid: numbers ----------------------------------------------------
  needle: {
    kind: 'needle', faction: 'quillid', label: 'Needle', hull: 18, shield: 0, speed: 300, boost: 520, accel: 260, pitch: 1.9, yaw: 1.6,
    minRadius: 7, heavy: false, bounty: 35, paint: 0x2c3a22, trim: 0x8a7a2a, glow: 0x9dff4a,
    weapon: { ...PULSE, damage: 2, speed: 2200, burst: 3, gap: 0.12, cooldown: [0.9, 1.6], range: 1500, cone: 0.26, spread: 0.02, size: 0.6, color: 0x9dff4a, sound: 3 },
    ai: { attackRange: 1700, breakNear: 180, breakTime: [1, 1.8], standoff: 0 },
    abilities: {},
  },
  broodmother: {
    kind: 'broodmother', faction: 'quillid', label: 'Broodmother', hull: 260, shield: 0, speed: 120, boost: 160, accel: 50, pitch: 0.4, yaw: 0.35,
    minRadius: 18, heavy: true, bounty: 420, paint: 0x34402a, trim: 0x9a8430, glow: 0xb4ff5a,
    weapon: { ...PULSE, damage: 6, speed: 1500, shots: 3, fan: 0.07, burst: 1, gap: 0, cooldown: [2.2, 3], range: 2600, cone: 0.5, spread: 0.02, size: 1.5, color: 0xc8ff5a, sound: 1 },
    ai: { attackRange: 2600, breakNear: 0, breakTime: [3, 4], standoff: 1500 },
    abilities: { spawn: { kind: 'needle', every: 9, batch: 2, max: 5 } },
  },

  // The hive's mother, met only as a set piece (systems/bosses.ts). Slow, soft and never alone.
  queen: {
    kind: 'queen', faction: 'quillid', label: 'Hive Queen', hull: 950, shield: 0, speed: 95, boost: 130, accel: 34, pitch: 0.26, yaw: 0.24,
    minRadius: 40, heavy: true, great: true, core: 22, bounty: 2000, paint: 0x2a3320, trim: 0xb89a30, glow: 0xd8ff5a,
    // A wide spray of spit: easy to see coming, hard to be wholly clear of up close.
    weapon: { ...PULSE, damage: 6, speed: 1500, shots: 5, fan: 0.085, burst: 1, gap: 0, cooldown: [1.9, 2.7], range: 3000, cone: 0.7, spread: 0.02, size: 1.7, color: 0xc8ff5a, sound: 1 },
    ai: { attackRange: 3000, breakNear: 0, breakTime: [3, 4], standoff: 1700 },
    abilities: { spawn: { kind: 'needle', every: 7, batch: 3, max: 5 } },
  },

  // --- Dreth: armour and heavy guns ----------------------------------------
  lancer: {
    kind: 'lancer', faction: 'dreth', label: 'Lancer', hull: 110, shield: 60, speed: 230, boost: 420, accel: 130, pitch: 1, yaw: 0.8,
    minRadius: 9, heavy: false, bounty: 180, paint: 0x3a3f47, trim: 0xc8501e, glow: 0xff8a3a,
    weapon: { ...PULSE, type: 'lance', damage: 28, speed: 4200, burst: 1, gap: 0, cooldown: [3, 4.2], charge: 0.85, range: 3400, cone: 0.16, spread: 0.004, predictive: true, size: 2.2, color: 0xffb060, sound: 1 },
    ai: { attackRange: 3200, breakNear: 320, breakTime: [2.4, 3.6], standoff: 0 },
    abilities: { frontArmour: { through: 0.4, arc: 0.9 } },
  },
  bulwark: {
    kind: 'bulwark', faction: 'dreth', label: 'Bulwark', hull: 200, shield: 80, speed: 170, boost: 260, accel: 80, pitch: 0.6, yaw: 0.5,
    minRadius: 14, heavy: true, bounty: 320, paint: 0x33383f, trim: 0xb8441a, glow: 0xff7a2e,
    weapon: { ...PULSE, damage: 15, speed: 1700, shots: 2, fan: 0.012, burst: 2, gap: 0.5, cooldown: [2.4, 3.4], range: 3200, cone: 0.3, spread: 0.008, predictive: true, size: 2.8, color: 0xff7030, sound: 1 },
    ai: { attackRange: 3200, breakNear: 0, breakTime: [3, 4.5], standoff: 1300 },
    abilities: { frontArmour: { through: 0.25, arc: 1.05 } },
  },

  // The Dreth's heaviest, met only as a set piece. One great gun, and a bow nothing gets through.
  dreadnought: {
    kind: 'dreadnought', faction: 'dreth', label: 'Dreadnought', hull: 1000, shield: 260, speed: 115, boost: 170, accel: 40, pitch: 0.3, yaw: 0.27,
    minRadius: 38, heavy: true, great: true, core: 16, bounty: 2400, paint: 0x2c3036, trim: 0xd0461a, glow: 0xff7a2e,
    weapon: { ...PULSE, type: 'lance', damage: 40, speed: 4200, burst: 1, gap: 0, cooldown: [3.4, 4.6], charge: 1.25, range: 4000, cone: 0.32, spread: 0.004, predictive: true, size: 3.4, color: 0xffb060, sound: 1 },
    ai: { attackRange: 3800, breakNear: 0, breakTime: [3, 4.5], standoff: 1600 },
    // No lancers of her own until the fight turns: then she may call two.
    abilities: { frontArmour: { through: 0.2, arc: 1.2 }, spawn: { kind: 'lancer', every: 14, batch: 1, max: 0 } },
  },

  // --- Nacre: jumps and drains ---------------------------------------------
  shard: {
    kind: 'shard', faction: 'nacre', label: 'Shard', hull: 45, shield: 60, speed: 280, boost: 600, accel: 220, pitch: 1.5, yaw: 1.3,
    minRadius: 8, heavy: false, bounty: 160, paint: 0xcfd8e6, trim: 0x9a7cff, glow: 0xc9b4ff,
    weapon: { ...PULSE, damage: 4, speed: 3000, burst: 2, gap: 0.14, cooldown: [1.2, 2], range: 2600, cone: 0.2, spread: 0.014, size: 0.9, color: 0xc9a8ff, sound: 2 },
    ai: { attackRange: 2400, breakNear: 240, breakTime: [1.6, 2.6], standoff: 0 },
    abilities: { blink: { cooldown: 4, min: 450, max: 800, onHit: 0.6 }, regen: { delay: 2.5, rate: 0.2 } },
  },
  prism: {
    kind: 'prism', faction: 'nacre', label: 'Prism', hull: 120, shield: 140, speed: 150, boost: 220, accel: 90, pitch: 0.8, yaw: 0.8,
    minRadius: 12, heavy: true, bounty: 300, paint: 0xdfe6f2, trim: 0x7c9cff, glow: 0xa8c8ff,
    weapon: { ...PULSE, type: 'drain', damage: 9, energyDrain: 22, speed: 0, burst: 1, gap: 0, cooldown: [0, 0], range: 1500, cone: 0.6, spread: 0, size: 1, color: 0xb49cff, sound: 2 },
    ai: { attackRange: 1500, breakNear: 0, breakTime: [2.5, 3.5], standoff: 1100 },
    abilities: { blink: { cooldown: 9, min: 900, max: 1400, onHit: 0.25 }, regen: { delay: 3.5, rate: 0.12 } },
  },
  // What the Nacre grow from, met only as a set piece. Mostly shield, and the shield comes back.
  heart: {
    kind: 'heart', faction: 'nacre', label: 'Heart', hull: 380, shield: 620, speed: 140, boost: 210, accel: 80, pitch: 0.7, yaw: 0.7,
    minRadius: 32, heavy: true, great: true, core: 12, bounty: 2200, paint: 0xeef2fa, trim: 0xd9b45a, glow: 0xfff0c0,
    weapon: { ...PULSE, type: 'drain', damage: 11, energyDrain: 28, speed: 0, burst: 1, gap: 0, cooldown: [0, 0], range: 1900, cone: 0.8, spread: 0, size: 1.4, color: 0xffe6a0, sound: 2 },
    ai: { attackRange: 1900, breakNear: 0, breakTime: [2.5, 3.5], standoff: 1350 },
    abilities: { blink: { cooldown: 8, min: 1100, max: 1700, onHit: 0.12 }, regen: { delay: 3, rate: 0.14 }, spawn: { kind: 'shard', every: 12, batch: 1, max: 0 } },
  },
};

export interface FactionDef {
  id: FactionId;
  name: string;
  /** One line for the first-contact notice. */
  blurb: string;
  /** How to beat them, shown once after first contact. */
  tip: string;
  /** Toast when a wing turns up. */
  inbound: string;
  /** The class a bounty mark flies. */
  flagship: EnemyKind;
}

export const FACTIONS: Record<FactionId, FactionDef> = {
  pirate: {
    id: 'pirate', name: 'Pirates', blurb: 'Human raiders in patched-up ships.', tip: 'They break off after each pass. Turn with them. Seasoned crews carry missiles: flare when the button lights.',
    inbound: 'Pirates inbound', flagship: 'raider',
  },
  quillid: {
    id: 'quillid', name: 'Quillid', blurb: 'A hive that nests in wrecks. Small, fast, and never alone.',
    tip: 'Needles die to a single burst. Kill the Broodmother first or they keep coming.',
    inbound: 'Quillid swarm inbound', flagship: 'broodmother',
  },
  dreth: {
    id: 'dreth', name: 'Dreth', blurb: 'Armoured warships holding the outer planets.',
    tip: 'Their bow plating turns your fire. Get behind them, and jink when a Lancer glows.',
    inbound: 'Dreth patrol closing', flagship: 'bulwark',
  },
  nacre: {
    id: 'nacre', name: 'Nacre', blurb: 'Living crystal from the edge of the system.',
    tip: 'Shards jump when hit. A Prism drains your power: break away or kill it fast.',
    inbound: 'Nacre signatures phasing in', flagship: 'prism',
  },
};

/**
 * What turns up in a wing. Tier 0 is a pilot's first encounters; tier 3 is
 * the most a veteran will meet. Heavy ships only appear from tier 2.
 */
export function wingFor(faction: FactionId, tier: number, rng: Rng, flagship = false): EnemyKind[] {
  const t = Math.max(0, Math.min(3, Math.floor(tier)));
  const many = (kind: EnemyKind, n: number): EnemyKind[] => Array.from({ length: n }, () => kind);
  let wing: EnemyKind[];
  switch (faction) {
    case 'quillid':
      wing = t >= 2 ? ['broodmother', ...many('needle', t === 3 ? 4 : 2)] : many('needle', 3 + t);
      break;
    case 'dreth':
      wing = t >= 2 ? ['bulwark', ...many('lancer', t - 1)] : many('lancer', 1 + t);
      break;
    case 'nacre':
      wing = t >= 2 ? ['prism', ...many('shard', t)] : many('shard', 2 + t);
      break;
    default:
      wing = many('raider', rng.int(1, 2 + Math.min(1, t)));
  }
  if (flagship && wing[0] !== FACTIONS[faction].flagship) wing.unshift(FACTIONS[faction].flagship);
  return wing;
}

/**
 * Multiplier on hull and shields: tougher at higher tiers, and a bounty mark
 * tougher still (capital ships less so; they start out strong).
 */
export function toughness(tier: number, flagship: boolean, heavy: boolean): number {
  return (1 + Math.max(0, tier) * 0.25) * (flagship ? (heavy ? 1.6 : 3.4) : 1);
}

/**
 * Share of a hit's damage that gets through plating.
 * @param shot unit direction the shot is travelling
 * @param forward unit direction the ship's nose points
 */
export function armourFactor(def: EnemyDef, shot: Vector3, forward: Vector3): number {
  const armour = def.abilities.frontArmour;
  if (!armour) return 1;
  // A shot from dead ahead travels exactly against the nose.
  return -shot.dot(forward) > Math.cos(armour.arc) ? armour.through : 1;
}

/**
 * Where a blinking ship reappears: off the target's beam or quarter, never
 * dead ahead where it would simply be shot again.
 */
export function blinkPoint(rng: Rng, target: Vector3, targetForward: Vector3, min: number, max: number, out: Vector3): Vector3 {
  const side = out.set(rng.gauss(), rng.gauss(), rng.gauss());
  side.addScaledVector(targetForward, -side.dot(targetForward));
  if (side.lengthSq() < 1e-6) side.set(targetForward.y, targetForward.z, targetForward.x).addScaledVector(targetForward, -side.dot(targetForward));
  side.normalize();
  const behind = rng.range(-0.1, 0.8);
  const distance = rng.range(min, max);
  return side.multiplyScalar(Math.sqrt(1 - behind * behind)).addScaledVector(targetForward, -behind).multiplyScalar(distance).add(target);
}

// ---------------------------------------------------------------------------
// Territory
// ---------------------------------------------------------------------------

export interface TerritoryDef {
  id: string;
  faction: FactionId;
  /** Nav point the territory is centred on. */
  anchor: string;
  radius: number;
  /** Added to the encounter tier here: home ground is harder. */
  tier: number;
}

export const TERRITORIES: readonly TerritoryDef[] = [
  { id: 'pirate-shards-a', faction: 'pirate', anchor: 'shards-a', radius: 7700, tier: 0 },
  { id: 'pirate-shards-b', faction: 'pirate', anchor: 'shards-b', radius: 8700, tier: 0 },
  { id: 'pirate-trojans', faction: 'pirate', anchor: 'trojans', radius: 7200, tier: 0 },
  { id: 'pirate-blackwake', faction: 'pirate', anchor: 'blackwake', radius: 4500, tier: 1 },
  { id: 'pirate-emberveil', faction: 'pirate', anchor: 'emberveil', radius: 17_000, tier: 1 },
  { id: 'quillid-graveyard', faction: 'quillid', anchor: 'graveyard', radius: 7200, tier: 0 },
  { id: 'quillid-viridia', faction: 'quillid', anchor: 'viridia', radius: 24_000, tier: 1 },
  { id: 'dreth-cryon', faction: 'dreth', anchor: 'cryon', radius: 90_000, tier: 0 },
  { id: 'dreth-amberon', faction: 'dreth', anchor: 'amberon', radius: 26_000, tier: 0 },
  { id: 'nacre-nyx', faction: 'nacre', anchor: 'nyx', radius: 60_000, tier: 0 },
  { id: 'nacre-obelisk', faction: 'nacre', anchor: 'obelisk', radius: 20_000, tier: 1 },
  { id: 'nacre-lantern', faction: 'nacre', anchor: 'lantern', radius: 30_000, tier: 0 },
  // Carrow: nothing here is a pilot's first fight. Its pirates fly heavy ships from the start.
  { id: 'pirate-clinker', faction: 'pirate', anchor: 'clinker', radius: 8200, tier: 2 },
  { id: 'pirate-ironjaw', faction: 'pirate', anchor: 'ironjaw', radius: 4500, tier: 3 },
  { id: 'pirate-tailings', faction: 'pirate', anchor: 'tailings', radius: 7200, tier: 2 },
  { id: 'nacre-twin', faction: 'nacre', anchor: 'twin', radius: 20_000, tier: 2 },
  { id: 'dreth-gloam', faction: 'dreth', anchor: 'gloam', radius: 44_000, tier: 1 },
];

const PIRATE_FIRST = ['Red', 'Mad', 'Silent', 'Lucky', 'One-Eye', 'Iron', 'Pale', 'Old', 'Captain', 'Doc'];
const PIRATE_LAST = ['Vasko', 'Marrow', 'Okonkwo', 'Sable', 'Draven', 'Quill', 'Hask', 'Brandt', 'Voss', 'Kessler'];
const QUILLID_NAMES = ['Ixil', 'Thessk', 'Qorr', 'Vyxa', 'Skreel', 'Ozzik'];
const DRETH_NAMES = ['Korvath', 'Ulgrim', 'Dhask', 'Morrun', 'Tavik', 'Brask'];
const NACRE_NAMES = ['Ninth', 'Silent', 'Hollow', 'Bright', 'Patient', 'Last'];

/** A name for a bounty mark: the flagship a contract is posted against. */
export function markName(faction: FactionId, rng: Rng): string {
  switch (faction) {
    case 'quillid':
      return `Broodmother ${rng.pick(QUILLID_NAMES)}`;
    case 'dreth':
      return `Warden ${rng.pick(DRETH_NAMES)}`;
    case 'nacre':
      return `The ${rng.pick(NACRE_NAMES)} Facet`;
    default:
      return `${rng.pick(PIRATE_FIRST)} ${rng.pick(PIRATE_LAST)}`;
  }
}

/** What the contract board says about a mark. */
export function markBrief(faction: FactionId, mark: string, where: string): string {
  switch (faction) {
    case 'quillid':
      return `A Quillid hive ship, ${mark}, is nesting near ${where}. Destroy it before the swarm spreads.`;
    case 'dreth':
      return `${mark} commands the Dreth picket at ${where}. Destroy the flagship. Its bow armour turns fire, so get behind it.`;
    case 'nacre':
      return `A Nacre prism, ${mark}, has been draining ships near ${where}. Shatter it.`;
    default:
      return `${mark} and crew are raiding shipping near ${where}. Destroy the flagship. Expect escorts.`;
  }
}

/** No wing ever jumps a pilot this close to a station. */
export const STATION_SAFE_RANGE = 8000;

const territoryCentres = new Map<string, Vector3>();

export function territoryCentre(territory: TerritoryDef): Vector3 {
  let centre = territoryCentres.get(territory.id);
  if (!centre) {
    const point = navPointById(territory.anchor);
    if (!point) throw new Error(`Territory ${territory.id} has no anchor ${territory.anchor}`);
    centre = point.pos.clone();
    territoryCentres.set(territory.id, centre);
  }
  return centre;
}

/** The territory a position lies in (the smallest, where several overlap), or null. */
export function territoryAt(position: Vector3): TerritoryDef | null {
  let best: TerritoryDef | null = null;
  for (const territory of TERRITORIES) {
    if (position.distanceToSquared(territoryCentre(territory)) > territory.radius * territory.radius) continue;
    if (!best || territory.radius < best.radius) best = territory;
  }
  return best;
}

/** Faction that claims a nav point (for bounties posted against it), or null. */
export function factionAt(navId: string): FactionId | null {
  const point = navPointById(navId);
  return point ? (territoryAt(point.pos)?.faction ?? null) : null;
}

const tmpStation = new Vector3();

export function nearStation(position: Vector3, range = STATION_SAFE_RANGE): boolean {
  for (const station of STATIONS) {
    if (stationPosition(station, tmpStation).distanceToSquared(position) < range * range) return true;
  }
  return false;
}
