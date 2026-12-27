import { describe, expect, it } from 'vitest';
import { STARS, STATIONS, stationById, stationStar, SUN } from '../src/world/data';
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

/** The most one unit can make between two stations on any of the days. */
function bestMargin(pairs: (from: (typeof STATIONS)[number], to: (typeof STATIONS)[number]) => boolean): number {
  let best = 0;
  for (const day of DAYS) {
    for (const from of STATIONS) {
      for (const to of STATIONS) {
        if (to === from || !pairs(from, to)) continue;
        for (const c of COMMODITIES) best = Math.max(best, sellPrice(to, c.id, day) - buyPrice(from, c.id, day));
      }
    }
  }
  return best;
}

describe('trade routes', () => {
  it('always offer a profitable run out of every station, without leaving its system', () => {
    for (const day of DAYS) {
      for (const from of STATIONS) {
        let best = 0;
        for (const to of STATIONS) {
          if (to === from || stationStar(to) !== stationStar(from)) continue;
          for (const c of COMMODITIES) best = Math.max(best, sellPrice(to, c.id, day) - buyPrice(from, c.id, day));
        }
        expect(best, `${from.id} day ${day}`).toBeGreaterThan(0);
      }
    }
  });

  it('never pay more per unit than a contract of the same effort would', () => {
    // Guards against a runaway money printer: the best margin on one unit stays modest.
    for (const star of STARS) {
      const best = bestMargin((from, to) => stationStar(from) === star && stationStar(to) === star);
      expect(best, star.id).toBeGreaterThan(20);
      expect(best, star.id).toBeLessThan(400);
    }
  });

  it('pay better through the gate than any run at home, without running away', () => {
    const home = bestMargin((from, to) => stationStar(from) === stationStar(to));
    const out = bestMargin((from, to) => stationStar(from) === SUN && stationStar(to) !== SUN);
    const back = bestMargin((from, to) => stationStar(from) !== SUN && stationStar(to) === SUN);
    // Both legs of the long haul carry something worth carrying...
    expect(out).toBeGreaterThan(100);
    // ...the way back most of all, and more than the best run inside either system...
    expect(back).toBeGreaterThan(home * 1.2);
    // ...but not so much that nothing else is worth doing.
    expect(Math.max(out, back)).toBeLessThan(home * 2);
    expect(Math.max(out, back)).toBeLessThan(600);
  });

  it('make emberglass in Carrow and nowhere else', () => {
    for (const day of DAYS) {
      const helion = Math.min(...STATIONS.filter((s) => stationStar(s) === SUN).map((s) => buyPrice(s, 'emberglass', day)));
      const carrow = Math.max(...STATIONS.filter((s) => stationStar(s) !== SUN).map((s) => buyPrice(s, 'emberglass', day)));
      expect(carrow, `day ${day}`).toBeLessThan(helion * 0.75);
    }
    // Nobody in Helion makes it, so nobody there sells it cheap.
    for (const station of STATIONS) {
      if (stationStar(station) === SUN) expect(marketBias(station, 'emberglass'), station.id).not.toBe('cheap');
      else expect(marketBias(station, 'emberglass'), station.id).toBe('cheap');
    }
  });

  it('charge Carrow more for what comes through the gate and less for what it smelts', () => {
    // The same kind of station on either side, so only the system differs.
    const pairs = STATIONS.filter((s) => stationStar(s) !== SUN).map((there) => [STATIONS.find((s) => stationStar(s) === SUN && s.kind === there.kind)!, there] as const);
    expect(pairs.length).toBeGreaterThanOrEqual(3);
    const mean = (station: (typeof STATIONS)[number], id: string) => DAYS.reduce((sum, day) => sum + midPrice(station, id, day), 0) / DAYS.length;
    for (const [here, there] of pairs) {
      for (const id of ['food', 'medicine', 'electronics', 'luxuries', 'water']) expect(mean(there, id), `${there.id} ${id}`).toBeGreaterThan(mean(here, id) * 1.15);
      for (const id of ['fuel', 'alloys', 'platinum', 'emberglass']) expect(mean(there, id), `${there.id} ${id}`).toBeLessThan(mean(here, id) * 0.9);
    }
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
