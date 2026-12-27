import { MAX_UPGRADE, partById, upgradePrice, type ShipStats, type Slot, type UpgradeId } from '../ship/parts';
import { WEAPONS, type WeaponId } from '../ship/weapons';
import type { NavPoint, StationDef } from '../world/data';
import { buyPrice, cargoUsed, pressureAt, pressureKey, PRESSURE_LIMIT, sellPrice } from './economy';
import { MAX_ACTIVE_MISSIONS, missionCargo, type Mission, type MissionKind } from './missions';
import { fare } from './passengers';
import { MAX_MISSILES, type SaveData } from './save';
import { GAINS, gainStanding, tradeEdge } from './standing';

/**
 * The rules of progression: every way credits, cargo, parts and contracts can
 * change. Pure functions over SaveData, so the station UI stays a thin shell
 * and the rules can be unit-tested without a browser.
 */

export const MISSILE_PRICE = 150;
/** Credits to restore the whole hull from zero on a stock ship. */
const REPAIR_RATE = 6;

export function freeCargo(save: SaveData, stats: ShipStats): number {
  return Math.max(0, stats.cargo - cargoUsed(save.cargo) - missionCargo(save.missions));
}

/** Adds goods without payment (mining, salvage). Returns the units that fit. */
export function addCargo(save: SaveData, commodityId: string, quantity: number, stats: ShipStats): number {
  const fit = Math.min(Math.max(0, Math.floor(quantity)), freeCargo(save, stats));
  if (fit > 0) save.cargo[commodityId] = (save.cargo[commodityId] ?? 0) + fit;
  return fit;
}

/** Buys up to `quantity` units, limited by credits and hold space. Returns units bought. */
export function buyCommodity(save: SaveData, station: StationDef, commodityId: string, quantity: number, stats: ShipStats, day: number): number {
  const want = Math.min(Math.max(0, Math.floor(quantity)), freeCargo(save, stats));
  if (!(want > 0)) return 0; // also rejects NaN
  const edge = tradeEdge(save.standing, station.id);
  let pressure = pressureAt(save.pressure, station.id, commodityId);
  let units = 0;
  // Unit by unit: each one bought makes the next dearer, the pilot's own buying included.
  while (units < want) {
    const price = buyPrice(station, commodityId, day, edge, pressure - 1);
    if (save.credits < price) break;
    save.credits -= price;
    pressure = Math.max(-PRESSURE_LIMIT, pressure - 1);
    units++;
  }
  if (units === 0) return 0;
  save.pressure[pressureKey(station.id, commodityId)] = pressure;
  save.cargo[commodityId] = (save.cargo[commodityId] ?? 0) + units;
  return units;
}

/** Sells up to `quantity` units from the hold. Returns units sold. */
export function sellCommodity(save: SaveData, station: StationDef, commodityId: string, quantity: number, day: number): number {
  const held = save.cargo[commodityId] ?? 0;
  const units = Math.min(Math.max(0, Math.floor(quantity)), held);
  if (!(units > 0)) return 0; // also rejects NaN
  const edge = tradeEdge(save.standing, station.id);
  let pressure = pressureAt(save.pressure, station.id, commodityId);
  // Unit by unit: each one sold makes the next worth less.
  for (let i = 0; i < units; i++) {
    save.credits += sellPrice(station, commodityId, day, edge, pressure + 1);
    pressure = Math.min(PRESSURE_LIMIT, pressure + 1);
  }
  save.pressure[pressureKey(station.id, commodityId)] = pressure;
  if (held - units > 0) save.cargo[commodityId] = held - units;
  else delete save.cargo[commodityId];
  return units;
}

export function buyPart(save: SaveData, partId: string): boolean {
  const part = partById(partId);
  if (save.ownedParts.includes(partId) || save.credits < part.price) return false;
  save.credits -= part.price;
  save.ownedParts.push(partId);
  return true;
}

/**
 * Fits an owned part. `statsWith` computes the stats the ship would have, so
 * a swap that would leave cargo with nowhere to go can be refused.
 */
export function equipPart(save: SaveData, partId: string, statsWith: (slot: Slot, partId: string) => ShipStats): 'ok' | 'unowned' | 'cargo' {
  const part = partById(partId);
  if (!save.ownedParts.includes(partId)) return 'unowned';
  const after = statsWith(part.slot, partId);
  if (cargoUsed(save.cargo) + missionCargo(save.missions) > after.cargo) return 'cargo';
  save.ship[part.slot] = partId;
  return 'ok';
}

/** Buys a weapon. It is not fitted until asked for. */
export function buyWeapon(save: SaveData, id: WeaponId): boolean {
  const weapon = WEAPONS[id];
  if (save.ownedWeapons.includes(id) || save.credits < weapon.price) return false;
  save.credits -= weapon.price;
  save.ownedWeapons.push(id);
  return true;
}

/** Fits an owned weapon in place of the one fitted, which is kept. */
export function fitWeapon(save: SaveData, id: WeaponId): boolean {
  if (!save.ownedWeapons.includes(id) || save.weapon === id) return false;
  save.weapon = id;
  return true;
}

export function buyUpgrade(save: SaveData, id: UpgradeId): boolean {
  const level = save.upgrades[id];
  if (level >= MAX_UPGRADE) return false;
  const price = upgradePrice(id, level);
  if (save.credits < price) return false;
  save.credits -= price;
  save.upgrades[id] = level + 1;
  return true;
}

export function repairCost(save: SaveData, stats: ShipStats): number {
  return Math.ceil((1 - save.hull) * stats.hull * REPAIR_RATE);
}

/** Repairs as much hull as the pilot can afford. Returns credits spent. */
export function repair(save: SaveData, stats: ShipStats): number {
  const full = repairCost(save, stats);
  if (full <= 0) return 0;
  const spend = Math.min(full, save.credits);
  save.hull = Math.min(1, save.hull + (spend / full) * (1 - save.hull));
  if (spend === full) save.hull = 1;
  save.credits -= spend;
  return spend;
}

export function restockCost(save: SaveData): number {
  return (MAX_MISSILES - save.missiles) * MISSILE_PRICE;
}

/** Buys as many missiles as affordable, up to a full rack. Returns missiles bought. */
export function restock(save: SaveData): number {
  const count = Math.min(MAX_MISSILES - save.missiles, Math.floor(save.credits / MISSILE_PRICE));
  if (count <= 0) return 0;
  save.missiles += count;
  save.credits -= count * MISSILE_PRICE;
  return count;
}

/** Contracts for something aboard: handed in on docking where they are bound, lost with the ship. */
const CARRIED: ReadonlySet<MissionKind> = new Set<MissionKind>(['delivery', 'courier', 'passenger']);

export function acceptMission(save: SaveData, mission: Mission, stats: ShipStats): 'ok' | 'full' | 'cargo' | 'dup' | 'busy' {
  if (save.missions.some((m) => m.id === mission.id) || save.taken.includes(mission.id)) return 'dup';
  if (save.missions.length >= MAX_ACTIVE_MISSIONS) return 'full';
  // One shuttle at a time: a pilot cannot be alongside two.
  if (mission.kind === 'escort' && save.missions.some((m) => m.kind === 'escort')) return 'busy';
  if (mission.cargo > freeCargo(save, stats)) return 'cargo';
  save.missions.push({ ...mission });
  save.taken.push(mission.id);
  if (save.taken.length > 60) save.taken.splice(0, save.taken.length - 60);
  return 'ok';
}

export function abandonMission(save: SaveData, missionId: string): boolean {
  const index = save.missions.findIndex((m) => m.id === missionId);
  if (index < 0) return false;
  save.missions.splice(index, 1);
  return true;
}

/** Pays out and closes a contract. Returns it, or null if it wasn't active. */
export function completeMission(save: SaveData, missionId: string): Mission | null {
  const index = save.missions.findIndex((m) => m.id === missionId);
  if (index < 0) return null;
  const [mission] = save.missions.splice(index, 1);
  // A passenger pays by how the ride went. The contract is handed back showing what was paid.
  if (mission!.kind === 'passenger') mission!.reward = fare(mission!.reward, mission!.comfort);
  save.credits += mission!.reward;
  save.missionsDone++;
  // The station that posted the work thinks better of the pilot; so does one that received freight.
  gainStanding(save.standing, mission!.from, GAINS.contract);
  if (CARRIED.has(mission!.kind) && mission!.target !== mission!.from) gainStanding(save.standing, mission!.target, GAINS.delivered);
  return mission!;
}

/** Deliveries and courier runs that end at this station: handed in on docking. */
export function completeDeliveries(save: SaveData, stationId: string): Mission[] {
  const due = save.missions.filter((m) => CARRIED.has(m.kind) && m.target === stationId);
  return due.map((m) => completeMission(save, m.id)).filter((m): m is Mission => m !== null);
}

/** Counts down timed contracts. Returns the ones that just expired (already removed). */
export function tickMissions(save: SaveData, dt: number): Mission[] {
  const expired: Mission[] = [];
  for (let i = save.missions.length - 1; i >= 0; i--) {
    const mission = save.missions[i]!;
    if (mission.kind !== 'courier' || mission.timeLeft <= 0) continue;
    mission.timeLeft -= dt;
    if (mission.timeLeft <= 0) {
      save.missions.splice(i, 1);
      expired.push(mission);
    }
  }
  return expired;
}

export function discoveryReward(point: NavPoint, poiReward: number): number {
  switch (point.type) {
    case 'planet':
      return 300;
    case 'moon':
      return 200;
    case 'station':
      return 150;
    case 'field':
      return 250;
    case 'poi':
      return poiReward;
    default:
      return 0;
  }
}

/** Records a first visit. Returns true if it was new. */
export function discover(save: SaveData, id: string, reward: number): boolean {
  if (save.discovered.includes(id)) return false;
  save.discovered.push(id);
  save.credits += reward;
  return true;
}

/** Losing the ship: the hold is gone and the insurer takes a cut. */
export function applyDeath(save: SaveData): { fee: number; lostCargo: number; failed: Mission[] } {
  const lostCargo = cargoUsed(save.cargo);
  save.cargo = {};
  const fee = Math.min(2000, Math.round(save.credits * 0.1));
  save.credits -= fee;
  // Freight went down with the ship; other contracts carry on.
  const failed = save.missions.filter((m) => CARRIED.has(m.kind));
  save.missions = save.missions.filter((m) => !failed.includes(m));
  save.hull = 1;
  return { fee, lostCargo, failed };
}
