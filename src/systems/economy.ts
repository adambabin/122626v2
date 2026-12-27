import { hashString, Rng } from '../engine/rng';
import type { StationDef, StationKind } from '../world/data';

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
];

/** Price multipliers by station type. Below 1 = produced here, above 1 = in demand. */
const MARKET: Readonly<Record<StationKind, Readonly<Record<string, number>>>> = {
  hub: { platinum: 1.1, water: 1.0, food: 0.95, ore: 1.25, fuel: 1.05, alloys: 1.1, medicine: 0.82, electronics: 0.8, luxuries: 1.1 },
  industrial: { platinum: 1.3, water: 1.2, food: 1.2, ore: 1.35, fuel: 1.1, alloys: 0.72, medicine: 1.15, electronics: 1.05, luxuries: 1.0 },
  mining: { platinum: 0.8, water: 1.3, food: 1.35, ore: 0.58, fuel: 1.2, alloys: 1.15, medicine: 1.3, electronics: 1.25, luxuries: 1.1 },
  refinery: { platinum: 1.15, water: 0.75, food: 1.25, ore: 1.0, fuel: 0.6, alloys: 1.2, medicine: 1.2, electronics: 1.2, luxuries: 1.2 },
  resort: { platinum: 1.2, water: 1.1, food: 1.3, ore: 0.9, fuel: 1.1, alloys: 0.95, medicine: 1.1, electronics: 1.15, luxuries: 1.5 },
  science: { platinum: 1.35, water: 1.2, food: 1.45, ore: 0.9, fuel: 1.3, alloys: 1.2, medicine: 1.4, electronics: 1.4, luxuries: 1.25 },
};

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
  const mult = MARKET[station.kind][commodityId] ?? 1;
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
  const mult = MARKET[station.kind][commodityId] ?? 1;
  return mult <= 0.85 ? 'cheap' : mult >= 1.2 ? 'pricey' : 'fair';
}
