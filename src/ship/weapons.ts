/**
 * The guns a pilot can fit. One is fitted at a time; the fuselage and the
 * Laser Focus upgrade set how hard any of them hits, so a weapon is a choice
 * of how to fight and not simply a better number.
 *
 * - Pulse lasers: the stock guns. Fast bolts, good at any range.
 * - Cutting beam: a continuous beam that lands the instant it is on target.
 *   Short reach and a little less damage, but nothing dodges it.
 * - Heavy cannon: one slow, heavy shell at a time. Hits hardest, and half of
 *   it gets through armour that turns everything else, but it has to be led.
 */

export type WeaponId = 'pulse' | 'beam' | 'cannon';

export interface ShipWeapon {
  id: WeaponId;
  name: string;
  price: number;
  blurb: string;
  /** What it is for, as a sentence for the shipyard. */
  best: string;
  kind: 'bolt' | 'beam';
  /** Bolts: seconds between shots with two gun mounts, and with four or more. */
  gap: number;
  quadGap: number;
  /** Bolts leaving at each shot. */
  bolts: number;
  /** Bolts: each one's damage, as a multiple of the ship's laser damage. Beam: the same, per second. */
  damage: number;
  /** Bolts: energy per shot. Beam: energy per second. */
  energy: number;
  /** Bolt speed; 0 for a beam, which arrives at once. */
  speed: number;
  /** How far it reaches. */
  range: number;
  /** Bolt thickness (1 = a pulse bolt), or beam width. */
  size: number;
  color: number;
  /** The share of a hit that still gets through armour that would turn it. */
  pierce: number;
  /** Which shot sound: 0 pulse, 1 heavy, 3 tick. */
  sound: number;
}

export const WEAPONS: Readonly<Record<WeaponId, ShipWeapon>> = {
  pulse: {
    id: 'pulse', name: 'Pulse Lasers', price: 0,
    blurb: 'The stock guns. Fast bolts in pairs, good at any range.',
    best: 'Good against anything.',
    kind: 'bolt', gap: 0.19, quadGap: 0.14, bolts: 2, damage: 1, energy: 3.2, speed: 2600, range: 3900,
    size: 1, color: 0x73ffbf, pierce: 0, sound: 0,
  },
  beam: {
    id: 'beam', name: 'Cutting Beam', price: 3800,
    blurb: 'A continuous beam. It lands the instant it is on target, so nothing dodges it, but it reaches less than half as far.',
    best: 'Best against small, fast ships at close range.',
    kind: 'beam', gap: 0, quadGap: 0, bolts: 0, damage: 8.6, energy: 21, speed: 0, range: 1600,
    size: 1.3, color: 0x9af0ff, pierce: 0, sound: 3,
  },
  cannon: {
    id: 'cannon', name: 'Heavy Cannon', price: 4600,
    blurb: 'One slow, heavy shell at a time. It has to be led, but half of it gets through armour that turns everything else.',
    best: 'Best against big, slow and armoured ships.',
    kind: 'bolt', gap: 0.8, quadGap: 0.6, bolts: 1, damage: 9.6, energy: 13.5, speed: 1900, range: 3900,
    size: 2.2, color: 0xffc070, pierce: 0.5, sound: 1,
  },
};

export const WEAPON_IDS: readonly WeaponId[] = ['pulse', 'beam', 'cannon'];

export function weaponById(id: string): ShipWeapon {
  return WEAPONS[id as WeaponId] ?? WEAPONS.pulse;
}

export function isWeaponId(id: unknown): id is WeaponId {
  return typeof id === 'string' && (WEAPON_IDS as readonly string[]).includes(id);
}

/** Damage a second with every shot landing, as a multiple of the ship's laser damage. */
export function damageRate(weapon: ShipWeapon, quad = false): number {
  if (weapon.kind === 'beam') return weapon.damage;
  return (weapon.bolts * weapon.damage) / (quad ? weapon.quadGap : weapon.gap);
}

/** Energy a second with the trigger held. */
export function energyRate(weapon: ShipWeapon, quad = false): number {
  if (weapon.kind === 'beam') return weapon.energy;
  return weapon.energy / (quad ? weapon.quadGap : weapon.gap);
}

/** Seconds a bolt lives: long enough to reach the weapon's range. */
export function boltLife(weapon: ShipWeapon): number {
  return weapon.speed > 0 ? weapon.range / weapon.speed : 0;
}

export interface WeaponLine {
  label: string;
  text: string;
  /** null where it is neither better nor worse, only different. */
  better: boolean | null;
}

const percent = (ratio: number): string => `${ratio >= 1 ? '+' : '\u2212'}${Math.abs(Math.round((ratio - 1) * 100))}%`;

/** How `weapon` differs from the one fitted, for the shipyard. Empty when they are the same weapon. */
export function weaponChanges(from: ShipWeapon, to: ShipWeapon): WeaponLine[] {
  if (from.id === to.id) return [];
  const lines: WeaponLine[] = [];
  const damage = damageRate(to) / damageRate(from);
  if (Math.abs(damage - 1) >= 0.01) lines.push({ label: 'Damage', text: percent(damage), better: damage > 1 });
  const range = to.range / from.range;
  if (Math.abs(range - 1) >= 0.01) lines.push({ label: 'Range', text: percent(range), better: range > 1 });
  const energy = energyRate(to) / energyRate(from);
  if (Math.abs(energy - 1) >= 0.03) lines.push({ label: 'Energy use', text: percent(energy), better: energy < 1 });
  if (to.speed !== from.speed) {
    if (to.speed === 0) lines.push({ label: 'Shot', text: 'instant', better: true });
    else if (from.speed === 0) lines.push({ label: 'Shot', text: 'has to be led', better: false });
    else lines.push({ label: 'Shot speed', text: percent(to.speed / from.speed), better: to.speed > from.speed });
  }
  if (to.pierce !== from.pierce) lines.push({ label: 'Through armour', text: `${Math.round(to.pierce * 100)}%`, better: to.pierce > from.pierce });
  return lines;
}
