import { hashString, Rng } from '../engine/rng';
import { stationStar, type StationDef, type StationKind } from '../world/data';

/**
 * Trading model. Each station type produces some goods cheaply and pays a
 * premium for others, so profitable routes fall out of the map naturally
 * (ore from the belt to the foundries, fuel from the skydock to the frontier).
 * Prices drift a little each market "day" so routes never go stale.
 */

export interface Commodity {
  id: string;
  name: string;
  base: number;
}

export const COMMODITIES: readonly Commodity[] = [
  { id: 'water', name: 'Water', base: 24 },
  { id: 'food', name: 'Food', base: 46 },
  { id: 'ore', name: 'Raw Ore', base: 70 },
  { id: 'fuel', name: 'Fuel Cells', base: 110 },
  { id: 'alloys', name: 'Alloys', base: 160 },
  { id: 'medicine', name: 'Medicine', base: 240 },
  { id: 'platinum', name: 'Platinum Ore', base: 300 },
  { id: 'electronics', name: 'Electronics', base: 320 },
  { id: 'luxuries', name: 'Luxuries', base: 520 },
  { id: 'emberglass', name: 'Emberglass', base: 700 },
];

/** Price multipliers by station type. Below 1 = produced here, above 1 = in demand. */
const MARKET: Readonly<Record<StationKind, Readonly<Record<string, number>>>> = {
  hub: { platinum: 1.1, water: 1.0, food: 0.95, ore: 1.25, fuel: 1.05, alloys: 1.1, medicine: 0.82, electronics: 0.8, luxuries: 1.1, emberglass: 1.15 },
  industrial: { platinum: 1.3, water: 1.2, food: 1.2, ore: 1.35, fuel: 1.1, alloys: 0.72, medicine: 1.15, electronics: 1.05, luxuries: 1.0, emberglass: 1.1 },
  mining: { platinum: 0.8, water: 1.3, food: 1.35, ore: 0.58, fuel: 1.2, alloys: 1.15, medicine: 1.3, electronics: 1.25, luxuries: 1.1, emberglass: 1.08 },
  refinery: { platinum: 1.15, water: 0.75, food: 1.25, ore: 1.0, fuel: 0.6, alloys: 1.2, medicine: 1.2, electronics: 1.2, luxuries: 1.2, emberglass: 1.1 },
  resort: { platinum: 1.2, water: 1.1, food: 1.3, ore: 0.9, fuel: 1.1, alloys: 0.95, medicine: 1.1, electronics: 1.15, luxuries: 1.5, emberglass: 1.3 },
  science: { platinum: 1.35, water: 1.2, food: 1.45, ore: 0.9, fuel: 1.3, alloys: 1.2, medicine: 1.4, electronics: 1.4, luxuries: 1.25, emberglass: 1.2 },
};

/**
 * What a whole system does to a price, on top of the kind of station. Carrow
 * has to bring in through the gate nearly everything it cannot grow or smelt,
 * and pays for the haul; what it makes itself is cheap there, and emberglass,
 * which is made nowhere else, is cheapest of all.
 */
const SYSTEM_MARKET: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  carrow: { water: 1.25, food: 1.4, ore: 0.9, fuel: 0.7, alloys: 0.8, medicine: 1.45, platinum: 0.75, electronics: 1.5, luxuries: 1.3, emberglass: 0.58 },
};

/** What turns up adrift in a system: everything but the goods another system alone makes. */
export function adriftIn(starId: string): readonly Commodity[] {
  return COMMODITIES.filter((commodity) => {
    const madeIn = Object.keys(SYSTEM_MARKET).find((id) => (SYSTEM_MARKET[id]![commodity.id] ?? 1) <= 0.6);
    return !madeIn || madeIn === starId;
  });
}

/** What a station's kind and its system make of a commodity's price: below 1 it is made there, above 1 it is wanted. */
function priceFactor(station: StationDef, commodityId: string): number {
  return (MARKET[station.kind][commodityId] ?? 1) * (SYSTEM_MARKET[stationStar(station).id]?.[commodityId] ?? 1);
}

/** Seconds of flight time per market day. */
export const MARKET_DAY_SECONDS = 600;
const SPREAD = 0.04;

export function marketDay(playTime: number): number {
  return Math.floor(playTime / MARKET_DAY_SECONDS);
}

/** Mid-market price of a commodity at a station on a given market day. */
export function midPrice(station: StationDef, commodityId: string, day: number): number {
  const commodity = COMMODITIES.find((c) => c.id === commodityId);
  if (!commodity) throw new Error(`Unknown commodity: ${commodityId}`);
  const mult = priceFactor(station, commodityId);
  const drift = new Rng(hashString(`${station.id}:${commodityId}:${day}`)).range(-0.08, 0.08);
  return commodity.base * mult * (1 + drift);
}

// --- Prices that react ---------------------------------------------------------
// The pilot's own trading moves a station's price for a while: selling floods
// it, buying empties it. "Pressure" is the net units sold there, wearing off
// with flight time.

/** How far one unit moves the price, as a fraction. */
export const PRESSURE_PER_UNIT = 0.012;
/** Beyond this many units the price moves no further (±30%). */
export const PRESSURE_LIMIT = 25;
/** Seconds of flight for a moved price to come halfway back. */
export const PRESSURE_HALF_LIFE = 240;

export type Pressure = Record<string, number>;

export function pressureKey(stationId: string, commodityId: string): string {
  return `${stationId}:${commodityId}`;
}

export function pressureAt(pressure: Readonly<Pressure>, stationId: string, commodityId: string): number {
  const value = pressure[pressureKey(stationId, commodityId)];
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(-PRESSURE_LIMIT, Math.min(PRESSURE_LIMIT, value)) : 0;
}

/** What pressure does to a price: below 1 where the pilot has been selling, above where buying. */
export function pressureFactor(pressure: number): number {
  return 1 - Math.max(-PRESSURE_LIMIT, Math.min(PRESSURE_LIMIT, pressure)) * PRESSURE_PER_UNIT;
}

/** Lets moved prices drift back. Entries that have all but recovered are dropped. */
export function decayPressure(pressure: Pressure, dt: number): void {
  const keep = Math.pow(0.5, Math.max(0, dt) / PRESSURE_HALF_LIFE);
  for (const key of Object.keys(pressure)) {
    const value = pressure[key]! * keep;
    if (Math.abs(value) < 0.2) delete pressure[key];
    else pressure[key] = value;
  }
}

/**
 * What the player pays to buy one unit.
 * @param edge the pilot's standing here, as a fraction off the price
 * @param pressure net units the pilot has sold here lately (negative: bought)
 */
export function buyPrice(station: StationDef, commodityId: string, day: number, edge = 0, pressure = 0): number {
  return Math.max(2, Math.round(midPrice(station, commodityId, day) * pressureFactor(pressure) * (1 + SPREAD) * (1 - edge)));
}

/**
 * What the player receives for selling one unit. Always less than the price
 * to buy it here, whatever the standing, so a round trip at one station
 * never pays.
 */
export function sellPrice(station: StationDef, commodityId: string, day: number, edge = 0, pressure = 0): number {
  const price = Math.round(midPrice(station, commodityId, day) * pressureFactor(pressure) * (1 - SPREAD) * (1 + edge));
  return Math.max(1, Math.min(price, buyPrice(station, commodityId, day, edge, pressure) - 1));
}

export function cargoUsed(cargo: Readonly<Record<string, number>>): number {
  let total = 0;
  for (const key in cargo) total += cargo[key] ?? 0;
  return total;
}

/** How a commodity is positioned at a station, for market UI hints. */
export function marketBias(station: StationDef, commodityId: string): 'cheap' | 'pricey' | 'fair' {
  const mult = priceFactor(station, commodityId);
  return mult <= 0.85 ? 'cheap' : mult >= 1.2 ? 'pricey' : 'fair';
}
