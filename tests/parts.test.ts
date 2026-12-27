import { describe, expect, it } from 'vitest';
import {
  computeStats,
  DEFAULT_SHIP,
  GLOWS,
  MAX_UPGRADE,
  noUpgrades,
  PAINTS,
  partById,
  PARTS,
  partsForSlot,
  SLOT_LABEL,
  SLOTS,
  upgradePrice,
  UPGRADES,
  validConfig,
  type ShipConfig,
  type ShipStats,
  type UpgradeId,
} from '../src/ship/parts';
import { defaultSave } from '../src/systems/save';

const STAT_KEYS: readonly (keyof ShipStats)[] = [
  'maxSpeed', 'boostSpeed', 'accel', 'pitchRate', 'yawRate', 'rollRate', 'shield', 'hull', 'energy', 'energyRegen', 'cargo', 'laserDamage', 'cruiseSpeed', 'scan',
];

function expectSane(stats: ShipStats): void {
  for (const key of STAT_KEYS) {
    expect(Number.isFinite(stats[key]), key).toBe(true);
    expect(stats[key], key).toBeGreaterThan(0);
  }
  expect(stats.boostSpeed).toBeGreaterThan(stats.maxSpeed);
  expect(stats.cruiseSpeed).toBeGreaterThan(stats.boostSpeed);
  expect(Number.isInteger(stats.cargo)).toBe(true);
}

describe('part catalogue', () => {
  it('has unique ids', () => {
    expect(new Set(PARTS.map((p) => p.id)).size).toBe(PARTS.length);
  });

  it('offers a real choice in every slot, including a free part', () => {
    for (const slot of SLOTS) {
      const parts = partsForSlot(slot);
      expect(parts.length, slot).toBeGreaterThanOrEqual(3);
      expect(parts.every((p) => p.slot === slot)).toBe(true);
      expect(parts.some((p) => p.price === 0), `${slot} needs a free part`).toBe(true);
      expect(SLOT_LABEL[slot].length).toBeGreaterThan(0);
    }
    expect(PARTS.every((p) => SLOTS.includes(p.slot))).toBe(true);
  });

  it('prices and describes every part sensibly', () => {
    for (const part of PARTS) {
      expect(Number.isInteger(part.price), part.id).toBe(true);
      expect(part.price, part.id).toBeGreaterThanOrEqual(0);
      expect(part.price, part.id).toBeLessThanOrEqual(20_000);
      expect(part.name.length, part.id).toBeGreaterThan(0);
      expect(part.blurb.length, part.id).toBeGreaterThan(0);
      for (const [key, value] of Object.entries(part.mods)) {
        if (key === 'cargo') {
          expect(Number.isInteger(value), `${part.id}.cargo`).toBe(true);
          expect(value, `${part.id}.cargo`).toBeGreaterThan(0);
        } else {
          // Multipliers: a part may trade one thing for another, never break the ship.
          expect(value, `${part.id}.${key}`).toBeGreaterThanOrEqual(0.7);
          expect(value, `${part.id}.${key}`).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it('makes every paid part better at something than the free part in its slot', () => {
    for (const part of PARTS.filter((p) => p.price > 0)) {
      const gains = Object.entries(part.mods).filter(([key, value]) => (key === 'cargo' ? value > 0 : value > 1));
      expect(gains.length, part.id).toBeGreaterThan(0);
    }
  });

  it('partById() finds every part and rejects unknown ids', () => {
    for (const part of PARTS) expect(partById(part.id)).toBe(part);
    expect(() => partById('warp-core')).toThrow();
    expect(() => partById('')).toThrow();
  });

  it('has distinct paint and glow colours within 24-bit range', () => {
    for (const list of [PAINTS, GLOWS]) {
      expect(new Set(list.map((c) => c.color)).size).toBe(list.length);
      expect(new Set(list.map((c) => c.name)).size).toBe(list.length);
      for (const c of list) {
        expect(c.color).toBeGreaterThanOrEqual(0);
        expect(c.color).toBeLessThanOrEqual(0xffffff);
      }
    }
    expect(PAINTS.some((c) => c.color === DEFAULT_SHIP.primary)).toBe(true);
    expect(PAINTS.some((c) => c.color === DEFAULT_SHIP.secondary)).toBe(true);
    expect(GLOWS.some((c) => c.color === DEFAULT_SHIP.glow)).toBe(true);
  });
});

describe('default ship', () => {
  it('uses parts that exist, each in its own slot', () => {
    for (const slot of SLOTS) expect(partById(DEFAULT_SHIP[slot]).slot).toBe(slot);
  });

  // Regression: the starter ship's wings and tail are paid parts, so a new save must own
  // them explicitly or the shipyard would offer to sell pilots what they already fly.
  it('a new pilot owns every part fitted to the starter ship', () => {
    const save = defaultSave();
    for (const slot of SLOTS) expect(save.ownedParts, slot).toContain(save.ship[slot]);
  });

  it('can carry the largest freight contract on offer (6 units)', () => {
    expect(computeStats(DEFAULT_SHIP, noUpgrades()).cargo).toBeGreaterThanOrEqual(6);
  });

  it('has the documented baseline handling', () => {
    const stats = computeStats(DEFAULT_SHIP, noUpgrades());
    expectSane(stats);
    expect(stats.maxSpeed).toBeGreaterThan(200);
    expect(stats.maxSpeed).toBeLessThan(350);
    expect(stats.shield).toBeGreaterThanOrEqual(100);
    expect(stats.hull).toBe(100);
    // Boosting must cost more than the reactor makes, or boost would be free.
    expect(stats.energyRegen).toBeLessThan(24);
  });
});

describe('computeStats', () => {
  it('stays finite and positive for every single-part swap', () => {
    for (const part of PARTS) {
      const config: ShipConfig = { ...DEFAULT_SHIP, [part.slot]: part.id };
      expectSane(computeStats(config, noUpgrades()));
    }
  });

  it('stays sane for every possible build, stock and fully upgraded', () => {
    const maxed = noUpgrades();
    for (const def of UPGRADES) maxed[def.id] = MAX_UPGRADE;
    let builds = 0;
    for (const nose of partsForSlot('nose')) {
      for (const body of partsForSlot('body')) {
        for (const wings of partsForSlot('wings')) {
          for (const engines of partsForSlot('engines')) {
            for (const tail of partsForSlot('tail')) {
              const config: ShipConfig = { ...DEFAULT_SHIP, nose: nose.id, body: body.id, wings: wings.id, engines: engines.id, tail: tail.id };
              const stock = computeStats(config, noUpgrades());
              const best = computeStats(config, maxed);
              expectSane(stock);
              expectSane(best);
              // No build may be so slow or so fast that the game stops working.
              expect(stock.maxSpeed).toBeGreaterThan(180);
              expect(best.boostSpeed).toBeLessThan(1500);
              expect(stock.pitchRate).toBeGreaterThan(0.8);
              expect(best.pitchRate).toBeLessThan(2.5);
              expect(stock.cargo).toBeGreaterThanOrEqual(6);
              builds++;
            }
          }
        }
      }
    }
    expect(builds).toBe(PARTS.length > 0 ? 4 * 4 * 5 * 4 * 4 : 0);
  });

  it('does not mutate its inputs and is repeatable', () => {
    const config = { ...DEFAULT_SHIP };
    const upgrades = noUpgrades();
    const first = computeStats(config, upgrades);
    expect(computeStats(config, upgrades)).toEqual(first);
    expect(config).toEqual(DEFAULT_SHIP);
    expect(upgrades).toEqual(noUpgrades());
  });

  it('throws on a part that does not exist rather than guessing', () => {
    expect(() => computeStats({ ...DEFAULT_SHIP, wings: 'nope' }, noUpgrades())).toThrow();
  });

  it('applies the advertised part trade-offs', () => {
    const base = computeStats(DEFAULT_SHIP, noUpgrades());
    const hauler = computeStats({ ...DEFAULT_SHIP, body: 'hauler' }, noUpgrades());
    expect(hauler.cargo).toBeGreaterThan(base.cargo);
    expect(hauler.hull).toBeGreaterThan(base.hull);
    expect(hauler.maxSpeed).toBeLessThan(base.maxSpeed);
    const ion = computeStats({ ...DEFAULT_SHIP, engines: 'ion' }, noUpgrades());
    expect(ion.cruiseSpeed).toBeGreaterThan(base.cruiseSpeed);
    expect(ion.maxSpeed).toBeGreaterThan(base.maxSpeed);
    expect(ion.accel).toBeLessThan(base.accel);
    const xfoil = computeStats({ ...DEFAULT_SHIP, wings: 'xfoil' }, noUpgrades());
    expect(xfoil.laserDamage).toBeGreaterThan(base.laserDamage);
    const bubble = computeStats({ ...DEFAULT_SHIP, nose: 'bubble' }, noUpgrades());
    expect(bubble.scan).toBeGreaterThan(base.scan);
  });
});

describe('upgrades', () => {
  const improves: Readonly<Record<UpgradeId, readonly (keyof ShipStats)[]>> = {
    engine: ['maxSpeed', 'boostSpeed', 'accel'],
    shield: ['shield'],
    hull: ['hull'],
    mining: ['cutters'],
    weapon: ['laserDamage'],
    cargo: ['cargo'],
    cruise: ['cruiseSpeed'],
  };

  it('covers every upgrade id exactly once', () => {
    expect(UPGRADES.map((u) => u.id).sort()).toEqual(Object.keys(noUpgrades()).sort());
    expect(Object.values(noUpgrades()).every((level) => level === 0)).toBe(true);
  });

  it('each level strictly improves its own stats and touches nothing else', () => {
    for (const def of UPGRADES) {
      let previous = computeStats(DEFAULT_SHIP, noUpgrades());
      for (let level = 1; level <= MAX_UPGRADE; level++) {
        const upgrades = noUpgrades();
        upgrades[def.id] = level;
        const stats = computeStats(DEFAULT_SHIP, upgrades);
        for (const key of STAT_KEYS) {
          if (improves[def.id].includes(key)) expect(stats[key], `${def.id} L${level} ${key}`).toBeGreaterThan(previous[key]);
          else expect(stats[key], `${def.id} L${level} ${key}`).toBe(previous[key]);
        }
        previous = stats;
      }
    }
  });

  it('gets more expensive with every level', () => {
    for (const def of UPGRADES) {
      let last = 0;
      for (let level = 0; level < MAX_UPGRADE; level++) {
        const price = upgradePrice(def.id, level);
        expect(Number.isInteger(price)).toBe(true);
        expect(price).toBeGreaterThan(last);
        last = price;
      }
      expect(upgradePrice(def.id, 0)).toBe(def.basePrice);
    }
  });

  it('rejects an unknown upgrade', () => {
    expect(() => upgradePrice('turbo' as UpgradeId, 0)).toThrow();
  });
});

describe('validConfig', () => {
  it('returns the default ship for missing input', () => {
    expect(validConfig(undefined)).toEqual(DEFAULT_SHIP);
    expect(validConfig({})).toEqual(DEFAULT_SHIP);
    expect(validConfig(undefined)).not.toBe(DEFAULT_SHIP);
  });

  it('keeps valid parts and colours', () => {
    const config = validConfig({ nose: 'hammer', engines: 'quad', primary: 0x123456, glow: 0xff8a3a });
    expect(config.nose).toBe('hammer');
    expect(config.engines).toBe('quad');
    expect(config.primary).toBe(0x123456);
    expect(config.glow).toBe(0xff8a3a);
    expect(config.body).toBe(DEFAULT_SHIP.body);
  });

  it('rejects unknown parts and parts in the wrong slot', () => {
    const config = validConfig({ nose: 'delta', wings: 'ion', engines: 'made-up', tail: 42 as unknown as string });
    expect(config.nose).toBe(DEFAULT_SHIP.nose);
    expect(config.wings).toBe(DEFAULT_SHIP.wings);
    expect(config.engines).toBe(DEFAULT_SHIP.engines);
    expect(config.tail).toBe(DEFAULT_SHIP.tail);
  });

  it('forces colours into 24-bit range and ignores junk', () => {
    const config = validConfig({ primary: 0x1ffffff, secondary: NaN, glow: 'red' as unknown as number });
    expect(config.primary).toBe(0xffffff);
    expect(config.secondary).toBe(DEFAULT_SHIP.secondary);
    expect(config.glow).toBe(DEFAULT_SHIP.glow);
    expect(validConfig({ primary: -1 }).primary).toBeGreaterThanOrEqual(0);
    expect(validConfig({ primary: Infinity }).primary).toBe(DEFAULT_SHIP.primary);
  });

  it('always yields a config computeStats accepts', () => {
    for (const raw of [undefined, {}, { nose: 'x' }, { body: null as unknown as string }, { wings: 'forward', tail: 'vtail' }]) {
      expectSane(computeStats(validConfig(raw), noUpgrades()));
    }
  });
});
