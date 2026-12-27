import { computeStats, DEFAULT_SHIP, frameById, MAX_UPGRADE, noUpgrades, UPGRADES, upgradePrice, validConfig, type FrameDef, type FrameId, type PartMods, type ShipConfig, type Upgrades } from '../ship/parts';
import { isWeaponId, type WeaponId } from '../ship/weapons';
import { cleanShipName } from '../ship/livery';
import { routeDistance, stationPosition, stationStar, STATIONS } from '../world/data';
import { cargoUsed } from './economy';
import { missionCargo } from './missions';
import type { SaveData } from './save';

/**
 * The hangar: the ships a pilot owns besides the one being flown.
 *
 * A ship is its airframe, the parts and paint on it, its name, its upgrades,
 * the guns fitted and the state of its hull. Parts and guns, once bought, are
 * the pilot's to fit to any ship; upgrades are work done on one hull and stay
 * with it. Cargo, missiles and contracts belong to the pilot and go across
 * when ships are changed, so the hold of the ship being taken out has to be
 * big enough for what is aboard.
 *
 * A stored ship stays at the station it was left at. It can be flown from
 * there, or brought to wherever the pilot is for a fee.
 */

export const HANGAR = {
  /** Ships a pilot can own, the one being flown included. */
  max: 6,
  /** Share of an airframe's price paid back when a ship is sold. */
  resale: 0.6,
  /** Share of what was spent on its upgrades paid back with it. */
  upgradeResale: 0.5,
  /** Having a ship flown over: a flat charge plus so much for the distance. */
  ferryBase: 150,
  ferryRate: 0.0009,
  /** Added when the ferry has to go through the gate. */
  ferryJump: 500,
  /** No ferry costs more than this, however far: it must stay cheaper than selling up and buying again. */
  ferryCap: 2200,
} as const;

export interface StoredShip {
  ship: ShipConfig;
  name: string;
  upgrades: Upgrades;
  weapon: WeaponId;
  /** Hull condition, 0–1. */
  hull: number;
  /** The station it is kept at. */
  station: string;
}

/** A new ship of a class as it leaves the yard: free parts, factory paint, no upgrades. */
export function factoryShip(frame: FrameId): ShipConfig {
  const def = frameById(frame);
  return { ...DEFAULT_SHIP, frame: def.id, primary: def.paint[0], secondary: def.paint[1] };
}

/** What a ship is called on a list: its own name, or its class if it has none. */
export function shipTitle(ship: ShipConfig, name: string): string {
  return name || frameById(ship.frame).name;
}

/** Everything spent on a set of upgrades. */
export function upgradeSpend(upgrades: Upgrades): number {
  let total = 0;
  for (const { id } of UPGRADES) for (let level = 0; level < (upgrades[id] ?? 0); level++) total += upgradePrice(id, level);
  return total;
}

/** What a yard pays for a ship. */
export function shipValue(ship: ShipConfig, upgrades: Upgrades): number {
  return Math.round(frameById(ship.frame).price * HANGAR.resale + upgradeSpend(upgrades) * HANGAR.upgradeResale);
}

/** What it costs to have a stored ship flown to another station. Nothing if it is already there. */
export function ferryFee(from: string, to: string): number {
  if (from === to) return 0;
  const a = STATIONS.find((s) => s.id === from);
  const b = STATIONS.find((s) => s.id === to);
  if (!a || !b) return HANGAR.ferryBase;
  // Between systems the ferry pilot flies to the gate and on from the far one, and is paid for the jump.
  const distance = routeDistance(stationPosition(a), stationPosition(b));
  const jump = stationStar(a) === stationStar(b) ? 0 : HANGAR.ferryJump;
  return Math.min(HANGAR.ferryCap, Math.round((HANGAR.ferryBase + jump + distance * HANGAR.ferryRate) / 50) * 50);
}

export type BuyResult = 'ok' | 'credits' | 'full';

/** Buys a new ship of a class. It is put in the hangar at this station, not flown off in. */
export function buyShip(save: SaveData, frame: FrameId, station: string): BuyResult {
  const def = frameById(frame);
  if (save.hangar.length + 1 >= HANGAR.max) return 'full';
  if (save.credits < def.price) return 'credits';
  save.credits -= def.price;
  save.hangar.push({ ship: factoryShip(def.id), name: '', upgrades: noUpgrades(), weapon: 'pulse', hull: 1, station });
  return 'ok';
}

/** How much hold is needed for what the pilot is carrying. */
export function holdNeeded(save: SaveData): number {
  return cargoUsed(save.cargo) + missionCargo(save.missions);
}

export type SwitchResult = 'ok' | 'missing' | 'away' | 'cargo';

/**
 * Takes a stored ship out and leaves the one being flown in its place.
 * Cargo, missiles and contracts go across with the pilot.
 */
export function switchShip(save: SaveData, index: number, station: string): SwitchResult {
  const stored = save.hangar[index];
  if (!stored) return 'missing';
  if (stored.station !== station) return 'away';
  if (holdNeeded(save) > computeStats(stored.ship, stored.upgrades).cargo) return 'cargo';
  save.hangar[index] = { ship: save.ship, name: save.shipName, upgrades: save.upgrades, weapon: save.weapon, hull: save.hull, station };
  save.ship = stored.ship;
  save.shipName = stored.name;
  save.upgrades = stored.upgrades;
  // Guns are the pilot's: one sold since is no longer there to be fitted.
  save.weapon = save.ownedWeapons.includes(stored.weapon) ? stored.weapon : 'pulse';
  save.hull = stored.hull;
  return 'ok';
}

/** Has a stored ship flown to this station. Returns what was paid, or -1 if it could not be. */
export function ferryShip(save: SaveData, index: number, station: string): number {
  const stored = save.hangar[index];
  if (!stored || stored.station === station) return -1;
  const fee = ferryFee(stored.station, station);
  if (save.credits < fee) return -1;
  save.credits -= fee;
  stored.station = station;
  return fee;
}

/** Sells a stored ship, wherever it is. Returns what was paid, or -1 if there is no such ship. */
export function sellShip(save: SaveData, index: number): number {
  const stored = save.hangar[index];
  if (!stored) return -1;
  const value = shipValue(stored.ship, stored.upgrades);
  save.hangar.splice(index, 1);
  save.credits += value;
  return value;
}

export interface FrameTrait {
  label: string;
  /** Ready to show: "+26", "−28%". */
  text: string;
  better: boolean;
}

const TRAITS: readonly [keyof PartMods, string][] = [
  ['speed', 'Top speed'],
  ['accel', 'Thrust'],
  ['agility', 'Agility'],
  ['firepower', 'Firepower'],
  ['shield', 'Shield'],
  ['hull', 'Hull'],
  ['energy', 'Power'],
  ['cargo', 'Cargo'],
  ['cruise', 'Cruise'],
];

/** What an airframe does to whatever is fitted to it, in the order the stat block uses. */
export function frameTraits(frame: FrameDef): FrameTrait[] {
  const traits: FrameTrait[] = [];
  for (const [key, label] of TRAITS) {
    const value = frame.mods[key];
    if (value === undefined) continue;
    if (key === 'cargo') {
      if (value !== 0) traits.push({ label, text: `${value > 0 ? '+' : '\u2212'}${Math.abs(value)}`, better: value > 0 });
      continue;
    }
    const percent = Math.round((value - 1) * 100);
    if (percent !== 0) traits.push({ label, text: `${percent > 0 ? '+' : '\u2212'}${Math.abs(percent)}%`, better: percent > 0 });
  }
  return traits;
}

/** Stored ships read back from a save: anything malformed is dropped, the rest made safe. */
export function cleanHangar(raw: unknown, fallbackStation: string): StoredShip[] {
  if (!Array.isArray(raw)) return [];
  const ships: StoredShip[] = [];
  for (const entry of raw) {
    if (ships.length >= HANGAR.max - 1) break;
    if (!entry || typeof entry !== 'object') continue;
    const r = entry as Partial<StoredShip>;
    if (!r.ship || typeof r.ship !== 'object') continue;
    const upgrades = noUpgrades();
    const given = (r.upgrades ?? {}) as Partial<Upgrades>;
    for (const { id } of UPGRADES) {
      const level = given[id];
      if (typeof level === 'number' && Number.isFinite(level)) upgrades[id] = Math.min(MAX_UPGRADE, Math.max(0, Math.floor(level)));
    }
    const hull = typeof r.hull === 'number' && Number.isFinite(r.hull) ? Math.min(1, Math.max(0.05, r.hull)) : 1;
    const station = typeof r.station === 'string' && STATIONS.some((s) => s.id === r.station) ? r.station : fallbackStation;
    ships.push({
      ship: validConfig(r.ship),
      name: cleanShipName(typeof r.name === 'string' ? r.name : ''),
      upgrades,
      weapon: isWeaponId(r.weapon) ? r.weapon : 'pulse',
      hull,
      station,
    });
  }
  return ships;
}

/** The name of the station a ship is kept at. */
export function stationName(id: string): string {
  return STATIONS.find((s) => s.id === id)?.name ?? 'another station';
}
