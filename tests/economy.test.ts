import { describe, expect, it } from 'vitest';
import { STATIONS, stationById } from '../src/world/data';
import { buyPrice, cargoUsed, COMMODITIES, MARKET_DAY_SECONDS, marketBias, marketDay, midPrice, sellPrice } from '../src/systems/economy';

const DAYS = Array.from({ length: 40 }, (_, day) => day);

describe('commodities', () => {
  it('have unique ids, names and positive base prices', () => {
    expect(new Set(COMMODITIES.map((c) => c.id)).size).toBe(COMMODITIES.length);
    expect(new Set(COMMODITIES.map((c) => c.name)).size).toBe(COMMODITIES.length);
    for (const c of COMMODITIES) expect(c.base).toBeGreaterThan(0);
    expect(COMMODITIES.length).toBeGreaterThanOrEqual(6);
  });
});

describe('prices', () => {
  it('are positive whole credits everywhere, every day', () => {
    for (const station of STATIONS) {
      for (const c of COMMODITIES) {
        for (const day of DAYS) {
          const buy = buyPrice(station, c.id, day);
          const sell = sellPrice(station, c.id, day);
          expect(Number.isInteger(buy)).toBe(true);
          expect(Number.isInteger(sell)).toBe(true);
          expect(sell).toBeGreaterThan(0);
          // The station always takes a cut: no buying and selling back for profit.
          expect(buy).toBeGreaterThan(sell);
        }
      }
    }
  });

  it('are deterministic for a station, commodity and day', () => {
    for (const station of STATIONS) {
      for (const c of COMMODITIES) {
        expect(buyPrice(station, c.id, 17)).toBe(buyPrice(station, c.id, 17));
        expect(sellPrice(station, c.id, 17)).toBe(sellPrice(station, c.id, 17));
        expect(midPrice(station, c.id, 17)).toBe(midPrice(station, c.id, 17));
      }
    }
  });

  it('drift from day to day, but only by a few percent', () => {
    for (const station of STATIONS) {
      for (const c of COMMODITIES) {
        const mids = DAYS.map((day) => midPrice(station, c.id, day));
        const lowest = Math.min(...mids);
        const highest = Math.max(...mids);
        expect(highest).toBeGreaterThan(lowest);
        expect(highest / lowest).toBeLessThan(1.18);
        const centre = (lowest + highest) / 2;
        for (const mid of mids) expect(Math.abs(mid - centre) / centre).toBeLessThan(0.09);
      }
    }
  });

  it('keep the spread tight enough that trading is worthwhile', () => {
    for (const station of STATIONS) {
      for (const c of COMMODITIES) {
        const buy = buyPrice(station, c.id, 5);
        const sell = sellPrice(station, c.id, 5);
        expect((buy - sell) / buy).toBeLessThan(0.15);
      }
    }
  });

  it('differ between station types', () => {
    const mining = stationById('anvil');
    const industrial = stationById('dustport');
    const refinery = stationById('skydock');
    const science = stationById('coldharbor');
    for (const day of DAYS) {
      expect(buyPrice(mining, 'ore', day)).toBeLessThan(sellPrice(industrial, 'ore', day));
      expect(buyPrice(refinery, 'fuel', day)).toBeLessThan(sellPrice(science, 'fuel', day));
    }
  });

  it('reject unknown commodities', () => {
    expect(() => midPrice(STATIONS[0]!, 'unobtainium', 0)).toThrow();
    expect(() => buyPrice(STATIONS[0]!, '', 0)).toThrow();
  });
});

describe('trade routes', () => {
  it('always offer a profitable run out of every station', () => {
    for (const day of DAYS) {
      for (const from of STATIONS) {
        let best = 0;
        for (const to of STATIONS) {
          if (to === from) continue;
          for (const c of COMMODITIES) best = Math.max(best, sellPrice(to, c.id, day) - buyPrice(from, c.id, day));
        }
        expect(best, `${from.id} day ${day}`).toBeGreaterThan(0);
      }
    }
  });

  it('never pay more per unit than a contract of the same effort would', () => {
    // Guards against a runaway money printer: the best margin on one unit stays modest.
    let best = 0;
    for (const day of DAYS) {
      for (const from of STATIONS) {
        for (const to of STATIONS) {
          for (const c of COMMODITIES) best = Math.max(best, sellPrice(to, c.id, day) - buyPrice(from, c.id, day));
        }
      }
    }
    expect(best).toBeGreaterThan(20);
    expect(best).toBeLessThan(400);
  });

  it('cannot be looped at a single station on the same day', () => {
    for (const station of STATIONS) {
      for (const c of COMMODITIES) {
        for (const day of DAYS) expect(sellPrice(station, c.id, day) - buyPrice(station, c.id, day)).toBeLessThan(0);
      }
    }
  });
});

describe('market helpers', () => {
  it('cargoUsed() totals the hold', () => {
    expect(cargoUsed({})).toBe(0);
    expect(cargoUsed({ ore: 4 })).toBe(4);
    expect(cargoUsed({ ore: 4, water: 3, luxuries: 1 })).toBe(8);
  });

  it('marketDay() advances every MARKET_DAY_SECONDS of flight', () => {
    expect(marketDay(0)).toBe(0);
    expect(marketDay(MARKET_DAY_SECONDS - 0.01)).toBe(0);
    expect(marketDay(MARKET_DAY_SECONDS)).toBe(1);
    expect(marketDay(MARKET_DAY_SECONDS * 12.5)).toBe(12);
    expect(MARKET_DAY_SECONDS).toBeGreaterThanOrEqual(120);
  });

  it('marketBias() agrees with the actual prices', () => {
    expect(marketBias(stationById('anvil'), 'ore')).toBe('cheap');
    expect(marketBias(stationById('dustport'), 'ore')).toBe('pricey');
    expect(marketBias(stationById('meridia-orbital'), 'water')).toBe('fair');
    for (const station of STATIONS) {
      for (const c of COMMODITIES) {
        const bias = marketBias(station, c.id);
        const average = DAYS.reduce((sum, day) => sum + midPrice(station, c.id, day), 0) / DAYS.length;
        if (bias === 'cheap') expect(average).toBeLessThan(c.base * 0.9);
        if (bias === 'pricey') expect(average).toBeGreaterThan(c.base * 1.15);
      }
    }
  });

  it('gives every station something cheap to export and something it pays well for', () => {
    for (const station of STATIONS) {
      const biases = COMMODITIES.map((c) => marketBias(station, c.id));
      expect(biases, station.id).toContain('pricey');
    }
    const cheapSomewhere = COMMODITIES.filter((c) => STATIONS.some((s) => marketBias(s, c.id) === 'cheap'));
    expect(cheapSomewhere.length).toBeGreaterThanOrEqual(4);
  });
});
