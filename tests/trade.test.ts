import { describe, expect, it } from 'vitest';
import { computeStats } from '../src/ship/parts';
import { buyPrice, COMMODITIES, decayPressure, PRESSURE_HALF_LIFE, PRESSURE_LIMIT, pressureAt, pressureFactor, pressureKey, sellPrice } from '../src/systems/economy';
import { buyCommodity, sellCommodity } from '../src/systems/progress';
import { defaultSave, sanitizeSave } from '../src/systems/save';
import { RANKS } from '../src/systems/standing';
import { bestSales, quoteSale } from '../src/systems/trade';
import { STATIONS } from '../src/world/data';

const stats = () => ({ ...computeStats(defaultSave().ship, defaultSave().upgrades), cargo: 200 });
const station = STATIONS[0]!;

describe('prices that react', () => {
  it('fall as the pilot sells and rise as they buy, within limits', () => {
    expect(pressureFactor(0)).toBe(1);
    expect(pressureFactor(10)).toBeLessThan(1);
    expect(pressureFactor(-10)).toBeGreaterThan(1);
    expect(pressureFactor(1e6)).toBeCloseTo(0.7);
    expect(pressureFactor(-1e6)).toBeCloseTo(1.3);
    expect(sellPrice(station, 'medicine', 1, 0, 10)).toBeLessThan(sellPrice(station, 'medicine', 1));
    expect(buyPrice(station, 'medicine', 1, 0, -10)).toBeGreaterThan(buyPrice(station, 'medicine', 1));
  });

  it('pays less for each unit of a big sale than the one before', () => {
    const save = defaultSave();
    save.cargo.medicine = 20;
    const first = quoteSale(save, station, 'medicine', 1);
    const start = save.credits;
    expect(sellCommodity(save, station, 'medicine', 20, 1)).toBe(20);
    const got = save.credits - start;
    expect(got).toBeLessThan(first * 20);
    expect(got).toBeGreaterThan(first * 20 * 0.7);
    expect(pressureAt(save.pressure, station.id, 'medicine')).toBe(20);
    // The next unit is now worth clearly less here, and no less anywhere else.
    expect(quoteSale(save, station, 'medicine', 1)).toBeLessThan(first * 0.85);
    save.cargo.medicine = 1;
    expect(quoteSale(save, STATIONS[1]!, 'medicine', 1)).toBe(sellPrice(STATIONS[1]!, 'medicine', 1, 0, 1));
  });

  it('charges more for each unit of a big purchase', () => {
    const save = defaultSave();
    save.credits = 1e6;
    const one = buyPrice(station, 'ore', 1, 0, -1);
    expect(buyCommodity(save, station, 'ore', 20, stats(), 1)).toBe(20);
    expect(1e6 - save.credits).toBeGreaterThan(one * 20);
    expect(pressureAt(save.pressure, station.id, 'ore')).toBe(-20);
  });

  it('stops buying when the money runs out part-way', () => {
    const save = defaultSave();
    save.credits = buyPrice(station, 'ore', 1, 0, -1) * 3;
    const bought = buyCommodity(save, station, 'ore', 20, stats(), 1);
    expect(bought).toBeGreaterThan(0);
    expect(bought).toBeLessThanOrEqual(3);
    expect(save.credits).toBeGreaterThanOrEqual(0);
    expect(save.cargo.ore).toBe(bought);
  });

  it('never pays for buying and selling back at one station, in either order, at any standing', () => {
    for (const rank of RANKS) {
      for (const commodity of COMMODITIES) {
        for (const lot of [1, 7, 25, 60]) {
          const save = defaultSave();
          save.standing[station.id] = rank.from;
          save.credits = 1e7;
          const bought = buyCommodity(save, station, commodity.id, lot, stats(), 4);
          sellCommodity(save, station, commodity.id, bought, 4);
          expect(save.credits).toBeLessThan(1e7);

          const other = defaultSave();
          other.standing[station.id] = rank.from;
          other.credits = 1e7;
          other.cargo[commodity.id] = lot;
          sellCommodity(other, station, commodity.id, lot, 4);
          buyCommodity(other, station, commodity.id, lot, stats(), 4);
          expect(other.cargo[commodity.id]).toBe(lot);
          expect(other.credits).toBeLessThan(1e7);
        }
      }
    }
  });

  it('recovers with flight time', () => {
    const pressure = { [pressureKey(station.id, 'ore')]: 20, [pressureKey(station.id, 'food')]: -0.3 };
    decayPressure(pressure, PRESSURE_HALF_LIFE);
    expect(pressure[pressureKey(station.id, 'ore')]).toBeCloseTo(10);
    // Nearly recovered entries are forgotten rather than kept for ever.
    expect(pressureKey(station.id, 'food') in pressure).toBe(false);
    decayPressure(pressure, PRESSURE_HALF_LIFE * 10);
    expect(Object.keys(pressure)).toEqual([]);
    const still = { a: 5 };
    decayPressure(still, 0);
    expect(still.a).toBe(5);
    decayPressure(still, -50);
    expect(still.a).toBe(5);
  });

  it('survives a save, and throws out nonsense', () => {
    const save = defaultSave();
    save.pressure[pressureKey(station.id, 'ore')] = 12.5;
    const back = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(back.pressure).toEqual({ [pressureKey(station.id, 'ore')]: 12.5 });
    const odd = sanitizeSave({ ...JSON.parse(JSON.stringify(save)), pressure: { 'nowhere:ore': 5, [pressureKey(station.id, 'ore')]: 9999, [pressureKey(station.id, 'food')]: 'x' } });
    expect(odd.pressure).toEqual({ [pressureKey(station.id, 'ore')]: PRESSURE_LIMIT });
    const old = JSON.parse(JSON.stringify(save));
    delete old.pressure;
    expect(sanitizeSave(old).pressure).toEqual({});
  });
});

describe('trade hints', () => {
  const known = new Set(STATIONS.map((s) => s.id));

  it('says nothing for an empty hold or an unknown system', () => {
    const save = defaultSave();
    expect(bestSales(save, 1, STATIONS, known)).toEqual([]);
    save.cargo.medicine = 3;
    expect(bestSales(save, 1, STATIONS, new Set())).toEqual([]);
  });

  it('names the best known station for each thing in the hold', () => {
    const save = defaultSave();
    save.cargo.medicine = 3;
    save.cargo.water = 10;
    const hints = bestSales(save, 2, STATIONS, known);
    expect(hints.map((h) => h.commodityId).sort()).toEqual(['medicine', 'water']);
    for (const hint of hints) {
      for (const other of STATIONS) expect(hint.price).toBeGreaterThanOrEqual(quoteSale(save, other, hint.commodityId, 2));
      expect(hint.units).toBe(save.cargo[hint.commodityId]);
      expect(hint.stationName.length).toBeGreaterThan(2);
    }
    // Most valuable load first.
    expect(hints[0]!.price * hints[0]!.units).toBeGreaterThanOrEqual(hints[1]!.price * hints[1]!.units);
  });

  it('only counts stations the pilot has found', () => {
    const save = defaultSave();
    save.cargo.medicine = 3;
    const all = bestSales(save, 2, STATIONS, known)[0]!;
    const without = bestSales(save, 2, STATIONS, new Set([...known].filter((id) => id !== all.stationId)))[0]!;
    expect(without.stationId).not.toBe(all.stationId);
    expect(without.price).toBeLessThanOrEqual(all.price);
  });

  it('moves on once the pilot has flooded the best market', () => {
    const save = defaultSave();
    save.cargo.medicine = 3;
    const first = bestSales(save, 2, STATIONS, known)[0]!;
    save.pressure[pressureKey(first.stationId, 'medicine')] = PRESSURE_LIMIT;
    const second = bestSales(save, 2, STATIONS, known)[0]!;
    expect(second.stationId).not.toBe(first.stationId);
  });
});
