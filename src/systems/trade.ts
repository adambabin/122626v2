import type { StationDef } from '../world/data';
import { COMMODITIES, pressureAt, sellPrice } from './economy';
import type { SaveData } from './save';
import { tradeEdge } from './standing';

/**
 * Trade hints: for what is in the hold, the best place the pilot knows of to
 * sell it. Only stations already discovered count, at today's prices, with
 * the pilot's standing there and any price they have already moved.
 */

export interface SaleHint {
  commodityId: string;
  name: string;
  /** Units in the hold. */
  units: number;
  stationId: string;
  stationName: string;
  /** What the next unit would fetch there. */
  price: number;
}

/** What the next unit of a commodity would fetch at a station right now. */
export function quoteSale(save: SaveData, station: StationDef, commodityId: string, day: number): number {
  return sellPrice(station, commodityId, day, tradeEdge(save.standing, station.id), pressureAt(save.pressure, station.id, commodityId) + 1);
}

/** One hint per commodity in the hold, best price first. Empty when the hold is, or no station is known. */
export function bestSales(save: SaveData, day: number, stations: readonly StationDef[], known: ReadonlySet<string>): SaleHint[] {
  const hints: SaleHint[] = [];
  for (const commodity of COMMODITIES) {
    const units = save.cargo[commodity.id] ?? 0;
    if (!(units > 0)) continue;
    let best: SaleHint | null = null;
    for (const station of stations) {
      if (!known.has(station.id)) continue;
      const price = quoteSale(save, station, commodity.id, day);
      if (!best || price > best.price) best = { commodityId: commodity.id, name: commodity.name, units, stationId: station.id, stationName: station.name, price };
    }
    if (best) hints.push(best);
  }
  return hints.sort((a, b) => b.price * b.units - a.price * a.units);
}
