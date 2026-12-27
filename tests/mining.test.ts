import { describe, expect, it } from 'vitest';
import { computeStats, DEFAULT_SHIP, MAX_UPGRADE, noUpgrades, UPGRADES, upgradePrice } from '../src/ship/parts';
import { COMMODITIES, midPrice } from '../src/systems/economy';
import { BIG_ROCK, isRich, lode, RICH_ONE_IN, rockBite } from '../src/systems/mining';
import { defaultSave, sanitizeSave } from '../src/systems/save';
import { STATIONS } from '../src/world/data';

describe('lode', () => {
  it('gives the same thing from the same rock every time', () => {
    for (let i = 0; i < 50; i++) expect(lode('shards-a', i, 12, false, 0)).toEqual(lode('shards-a', i, 12, false, 0));
  });

  it('finds platinum in about one rock in seven, and never in ice', () => {
    let rich = 0;
    for (let i = 0; i < 2000; i++) {
      if (isRich('shards-a', i, false)) rich++;
      expect(isRich('halo-ice', i, true)).toBe(false);
    }
    expect(rich / 2000).toBeGreaterThan(0.6 / RICH_ONE_IN);
    expect(rich / 2000).toBeLessThan(1.4 / RICH_ONE_IN);
    // Different fields hide their veins in different rocks.
    const a = Array.from({ length: 200 }, (_, i) => isRich('shards-a', i, false));
    const b = Array.from({ length: 200 }, (_, i) => isRich('trojans', i, false));
    expect(a).not.toEqual(b);
  });

  it('gives ore from rock, water from ice, and more from a big one', () => {
    const plain = Array.from({ length: 200 }, (_, i) => i).find((i) => !isRich('shards-a', i, false))!;
    expect(lode('shards-a', plain, 10, false, 0)).toEqual({ commodityId: 'ore', units: 1, rich: false });
    expect(lode('shards-a', plain, BIG_ROCK, false, 0).units).toBe(2);
    expect(lode('halo-ice', 3, 10, true, 0)).toEqual({ commodityId: 'water', units: 1, rich: false });
  });

  it('frees more with better cutters, and never less', () => {
    const plain = Array.from({ length: 200 }, (_, i) => i).find((i) => !isRich('shards-a', i, false))!;
    const vein = Array.from({ length: 200 }, (_, i) => i).find((i) => isRich('shards-a', i, false))!;
    let last = 0;
    for (let level = 0; level <= MAX_UPGRADE; level++) {
      const units = lode('shards-a', plain, 10, false, level).units;
      expect(units).toBeGreaterThanOrEqual(last);
      last = units;
    }
    expect(last).toBe(3);
    expect(lode('shards-a', vein, 10, false, 0)).toEqual({ commodityId: 'platinum', units: 1, rich: true });
    expect(lode('shards-a', vein, 10, false, MAX_UPGRADE).units).toBe(2);
    // Nonsense levels are treated as none.
    expect(lode('shards-a', plain, 10, false, -3).units).toBe(1);
    expect(lode('shards-a', plain, 10, false, NaN).units).toBe(1);
  });

  it('breaks rock faster with cutters', () => {
    expect(rockBite(0)).toBe(1);
    expect(rockBite(2)).toBe(2);
    expect(rockBite(MAX_UPGRADE)).toBeGreaterThan(rockBite(MAX_UPGRADE - 1));
    expect(rockBite(-1)).toBe(1);
  });
});

describe('mining in the rest of the game', () => {
  it('sells platinum as a commodity worth far more than ore, everywhere', () => {
    const platinum = COMMODITIES.find((c) => c.id === 'platinum')!;
    expect(platinum.name).toBe('Platinum Ore');
    for (const station of STATIONS) expect(midPrice(station, 'platinum', 1)).toBeGreaterThan(midPrice(station, 'ore', 1) * 2);
  });

  it('offers Mining Cutters as an upgrade that feeds the ship\'s stats', () => {
    const def = UPGRADES.find((u) => u.id === 'mining')!;
    expect(def.name).toBe('Mining Cutters');
    expect(upgradePrice('mining', 0)).toBeGreaterThan(0);
    expect(noUpgrades().mining).toBe(0);
    expect(computeStats(DEFAULT_SHIP, noUpgrades()).cutters).toBe(0);
    expect(computeStats(DEFAULT_SHIP, { ...noUpgrades(), mining: 3 }).cutters).toBe(3);
  });

  it('keeps the upgrade across a save, and gives an old save none', () => {
    const save = defaultSave();
    save.upgrades.mining = 2;
    expect(sanitizeSave(JSON.parse(JSON.stringify(save))).upgrades.mining).toBe(2);
    const old = JSON.parse(JSON.stringify(save));
    delete old.upgrades.mining;
    expect(sanitizeSave(old).upgrades.mining).toBe(0);
  });
});
