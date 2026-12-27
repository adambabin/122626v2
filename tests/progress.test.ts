import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { computeStats, DEFAULT_SHIP, MAX_UPGRADE, noUpgrades, PARTS, SLOTS, upgradePrice, UPGRADES, type ShipStats, type Slot } from '../src/ship/parts';
import { navPoints, POIS, STATIONS, stationById } from '../src/world/data';
import { buyPrice, cargoUsed, COMMODITIES, sellPrice } from '../src/systems/economy';
import { generateBoard, MAX_ACTIVE_MISSIONS, missionCargo, type Mission } from '../src/systems/missions';
import {
  abandonMission,
  acceptMission,
  addCargo,
  applyDeath,
  buyCommodity,
  buyPart,
  buyUpgrade,
  completeDeliveries,
  completeMission,
  discover,
  discoveryReward,
  equipPart,
  freeCargo,
  MISSILE_PRICE,
  repair,
  repairCost,
  restock,
  restockCost,
  sellCommodity,
  tickMissions,
} from '../src/systems/progress';
import { defaultSave, MAX_MISSILES, type SaveData } from '../src/systems/save';

const hub = stationById('meridia-orbital');
const DAY = 3;

function statsOf(save: SaveData): ShipStats {
  return computeStats(save.ship, save.upgrades);
}

function statsWith(save: SaveData) {
  return (slot: Slot, partId: string): ShipStats => computeStats({ ...save.ship, [slot]: partId }, save.upgrades);
}

function mission(overrides: Partial<Mission> = {}): Mission {
  return { id: 'test:0:0', kind: 'delivery', title: 'Freight', text: '', from: 'meridia-orbital', target: 'dustport', reward: 1000, cargo: 2, timeLeft: 0, mark: '', comfort: 1, ...overrides };
}

describe('cargo hold', () => {
  it('freeCargo() accounts for goods and contract freight, and never goes negative', () => {
    const save = defaultSave();
    const stats = statsOf(save);
    expect(freeCargo(save, stats)).toBe(stats.cargo);
    save.cargo = { ore: 2 };
    save.missions = [mission({ cargo: 3 })];
    expect(freeCargo(save, stats)).toBe(stats.cargo - 5);
    save.cargo = { ore: 50 };
    expect(freeCargo(save, stats)).toBe(0);
  });

  it('addCargo() only loads what fits', () => {
    const save = defaultSave();
    const stats = statsOf(save);
    expect(addCargo(save, 'ore', 2, stats)).toBe(2);
    expect(addCargo(save, 'ore', 2.9, stats)).toBe(2);
    expect(addCargo(save, 'alloys', 100, stats)).toBe(stats.cargo - 4);
    expect(addCargo(save, 'fuel', 1, stats)).toBe(0);
    expect(addCargo(save, 'fuel', -5, stats)).toBe(0);
    expect(save.cargo).toEqual({ ore: 4, alloys: stats.cargo - 4 });
    expect(cargoUsed(save.cargo)).toBe(stats.cargo);
  });
});

describe('market trades', () => {
  it('buying charges each unit at the price the pilot has pushed it to, and fills the hold', () => {
    const save = defaultSave();
    const stats = statsOf(save);
    // Each unit bought makes the next a little dearer.
    const cost = [1, 2, 3].reduce((sum, n) => sum + buyPrice(hub, 'water', DAY, 0, -n), 0);
    const before = save.credits;
    expect(buyCommodity(save, hub, 'water', 3, stats, DAY)).toBe(3);
    expect(save.credits).toBe(before - cost);
    expect(cost).toBeGreaterThanOrEqual(3 * buyPrice(hub, 'water', DAY));
    expect(save.cargo).toEqual({ water: 3 });
  });

  it('buying is limited by hold space', () => {
    const save = defaultSave();
    save.credits = 1_000_000;
    const stats = statsOf(save);
    expect(buyCommodity(save, hub, 'water', 500, stats, DAY)).toBe(stats.cargo);
    expect(buyCommodity(save, hub, 'food', 1, stats, DAY)).toBe(0);
    expect(cargoUsed(save.cargo)).toBe(stats.cargo);
  });

  it('buying is limited by credits and never overdraws', () => {
    const save = defaultSave();
    save.credits = buyPrice(hub, 'luxuries', DAY, 0, -1) + buyPrice(hub, 'luxuries', DAY, 0, -2) + 5;
    expect(buyCommodity(save, hub, 'luxuries', 6, statsOf(save), DAY)).toBe(2);
    expect(save.credits).toBe(5);
    expect(buyCommodity(save, hub, 'luxuries', 1, statsOf(save), DAY)).toBe(0);
    expect(save.credits).toBe(5);
    expect(save.cargo).toEqual({ luxuries: 2 });
  });

  it('buying nothing, or a negative amount, does nothing', () => {
    const save = defaultSave();
    const before = JSON.stringify(save);
    expect(buyCommodity(save, hub, 'water', 0, statsOf(save), DAY)).toBe(0);
    expect(buyCommodity(save, hub, 'water', -4, statsOf(save), DAY)).toBe(0);
    expect(buyCommodity(save, hub, 'water', 0.9, statsOf(save), DAY)).toBe(0);
    expect(JSON.stringify(save)).toBe(before);
  });

  it('selling pays each unit at the price the pilot has pushed it to, and empties the slot', () => {
    const save = defaultSave();
    save.cargo = { ore: 5, water: 1 };
    // Each unit sold makes the next worth a little less.
    const paid = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => sellPrice(hub, 'ore', DAY, 0, from + i)).reduce((a, b) => a + b, 0);
    const before = save.credits;
    expect(sellCommodity(save, hub, 'ore', 2, DAY)).toBe(2);
    expect(save.credits).toBe(before + paid(1, 2));
    expect(save.cargo).toEqual({ ore: 3, water: 1 });
    expect(sellCommodity(save, hub, 'ore', 99, DAY)).toBe(3);
    expect(save.cargo).toEqual({ water: 1 });
    expect(save.credits).toBe(before + paid(1, 5));
    expect(paid(1, 5)).toBeLessThanOrEqual(5 * sellPrice(hub, 'ore', DAY));
  });

  it('cannot sell what is not in the hold', () => {
    const save = defaultSave();
    const before = save.credits;
    expect(sellCommodity(save, hub, 'luxuries', 10, DAY)).toBe(0);
    expect(sellCommodity(save, hub, 'ore', -3, DAY)).toBe(0);
    expect(save.credits).toBe(before);
    expect(save.cargo).toEqual({});
  });

  it('a round trip at one station always loses money', () => {
    for (const station of STATIONS) {
      for (const c of COMMODITIES) {
        const save = defaultSave();
        save.credits = 100_000;
        const bought = buyCommodity(save, station, c.id, 6, statsOf(save), DAY);
        expect(bought).toBe(6);
        expect(sellCommodity(save, station, c.id, 6, DAY)).toBe(6);
        expect(save.credits).toBeLessThan(100_000);
        expect(save.cargo).toEqual({});
      }
    }
  });

  it('rejects unknown commodities instead of trading them', () => {
    const save = defaultSave();
    expect(() => buyCommodity(save, hub, 'unobtainium', 1, statsOf(save), DAY)).toThrow();
    expect(save.credits).toBe(defaultSave().credits);
  });

  // Regression: NaN <= 0 is false, so a naive guard would let a NaN quantity through and
  // turn credits and cargo into NaN.
  it('ignores a NaN quantity instead of corrupting the save', () => {
    const save = defaultSave();
    save.cargo = { ore: 2 };
    const before = save.credits;
    expect(buyCommodity(save, hub, 'water', NaN, statsOf(save), DAY)).toBe(0);
    expect(sellCommodity(save, hub, 'ore', NaN, DAY)).toBe(0);
    expect(save.credits).toBe(before);
    expect(save.cargo).toEqual({ ore: 2 });
  });
});

describe('shipyard', () => {
  it('buyPart() charges once and adds the part', () => {
    const save = defaultSave();
    save.credits = 10_000;
    expect(buyPart(save, 'twinjet')).toBe(true);
    expect(save.credits).toBe(10_000 - 3000);
    expect(save.ownedParts).toContain('twinjet');
    expect(buyPart(save, 'twinjet')).toBe(false);
    expect(save.credits).toBe(7000);
    expect(save.ownedParts.filter((id) => id === 'twinjet')).toHaveLength(1);
  });

  it('buyPart() refuses when the pilot cannot afford it', () => {
    const save = defaultSave();
    save.credits = 2999;
    expect(buyPart(save, 'twinjet')).toBe(false);
    expect(save.credits).toBe(2999);
    expect(save.ownedParts).not.toContain('twinjet');
    save.credits = 3000;
    expect(buyPart(save, 'twinjet')).toBe(true);
    expect(save.credits).toBe(0);
  });

  it('buyPart() rejects parts that do not exist', () => {
    const save = defaultSave();
    expect(() => buyPart(save, 'death-ray')).toThrow();
    expect(save).toEqual(defaultSave());
  });

  it('equipPart() fits owned parts only', () => {
    const save = defaultSave();
    expect(equipPart(save, 'ion', statsWith(save))).toBe('unowned');
    expect(save.ship.engines).toBe('mono');
    save.ownedParts.push('ion');
    expect(equipPart(save, 'ion', statsWith(save))).toBe('ok');
    expect(save.ship.engines).toBe('ion');
    expect(equipPart(save, 'mono', statsWith(save))).toBe('ok');
    expect(save.ship.engines).toBe('mono');
  });

  it('equipPart() refuses a swap that would leave cargo with nowhere to go', () => {
    const save = defaultSave();
    save.ownedParts.push('hauler');
    expect(equipPart(save, 'hauler', statsWith(save))).toBe('ok');
    const big = statsOf(save);
    expect(big.cargo).toBeGreaterThan(10);
    save.cargo = { ore: 8 };
    save.missions = [mission({ cargo: 4 })];
    expect(equipPart(save, 'lance', statsWith(save))).toBe('cargo');
    expect(save.ship.body).toBe('hauler');
    save.cargo = { ore: 2 };
    expect(equipPart(save, 'lance', statsWith(save))).toBe('ok');
    expect(save.ship.body).toBe('lance');
    expect(cargoUsed(save.cargo) + missionCargo(save.missions)).toBeLessThanOrEqual(statsOf(save).cargo);
  });

  it('buyUpgrade() climbs one level at a time to the cap, paying the listed price', () => {
    for (const def of UPGRADES) {
      const save = defaultSave();
      save.credits = 1_000_000;
      let spent = 0;
      for (let level = 0; level < MAX_UPGRADE; level++) {
        spent += upgradePrice(def.id, level);
        expect(buyUpgrade(save, def.id)).toBe(true);
        expect(save.upgrades[def.id]).toBe(level + 1);
        expect(save.credits).toBe(1_000_000 - spent);
      }
      expect(buyUpgrade(save, def.id)).toBe(false);
      expect(save.upgrades[def.id]).toBe(MAX_UPGRADE);
      expect(save.credits).toBe(1_000_000 - spent);
    }
  });

  it('buyUpgrade() refuses when short of credits', () => {
    const save = defaultSave();
    save.credits = upgradePrice('engine', 0) - 1;
    expect(buyUpgrade(save, 'engine')).toBe(false);
    expect(save.upgrades.engine).toBe(0);
    expect(save.credits).toBe(upgradePrice('engine', 0) - 1);
  });
});

describe('repairs and missiles', () => {
  it('costs nothing to repair an undamaged ship', () => {
    const save = defaultSave();
    expect(repairCost(save, statsOf(save))).toBe(0);
    expect(repair(save, statsOf(save))).toBe(0);
    expect(save.credits).toBe(defaultSave().credits);
  });

  it('charges in proportion to the damage and restores the hull fully', () => {
    const save = defaultSave();
    const stats = statsOf(save);
    save.hull = 0.75;
    const quarter = repairCost(save, stats);
    save.hull = 0.5;
    const half = repairCost(save, stats);
    expect(quarter).toBeGreaterThan(0);
    expect(half).toBeGreaterThan(quarter * 1.9);
    expect(half).toBeLessThan(quarter * 2.1);
    save.credits = half + 10;
    expect(repair(save, stats)).toBe(half);
    expect(save.hull).toBe(1);
    expect(save.credits).toBe(10);
  });

  it('patches up as much as the pilot can afford and never overdraws', () => {
    const save = defaultSave();
    const stats = statsOf(save);
    save.hull = 0.5;
    const full = repairCost(save, stats);
    save.credits = Math.floor(full / 2);
    const spent = repair(save, stats);
    expect(spent).toBe(Math.floor(full / 2));
    expect(save.credits).toBe(0);
    expect(save.hull).toBeGreaterThan(0.7);
    expect(save.hull).toBeLessThan(0.8);
    expect(repair(save, stats)).toBe(0);
    expect(save.hull).toBeLessThan(1);
  });

  it('restocks missiles at the listed price', () => {
    const save = defaultSave();
    save.missiles = 3;
    save.credits = 10_000;
    expect(restockCost(save)).toBe((MAX_MISSILES - 3) * MISSILE_PRICE);
    expect(restock(save)).toBe(MAX_MISSILES - 3);
    expect(save.missiles).toBe(MAX_MISSILES);
    expect(save.credits).toBe(10_000 - (MAX_MISSILES - 3) * MISSILE_PRICE);
    expect(restockCost(save)).toBe(0);
    expect(restock(save)).toBe(0);
    expect(save.credits).toBe(10_000 - (MAX_MISSILES - 3) * MISSILE_PRICE);
  });

  it('buys only the missiles the pilot can afford', () => {
    const save = defaultSave();
    save.missiles = 0;
    save.credits = MISSILE_PRICE * 2 + 40;
    expect(restock(save)).toBe(2);
    expect(save.missiles).toBe(2);
    expect(save.credits).toBe(40);
    expect(restock(save)).toBe(0);
    expect(save.missiles).toBe(2);
  });
});

describe('contracts', () => {
  it('accepting stores a copy and marks the offer as taken', () => {
    const save = defaultSave();
    const offer = mission();
    expect(acceptMission(save, offer, statsOf(save))).toBe('ok');
    expect(save.missions).toEqual([offer]);
    expect(save.missions[0]).not.toBe(offer);
    expect(save.taken).toContain(offer.id);
    expect(save.credits).toBe(defaultSave().credits);
  });

  it('refuses duplicates, including contracts abandoned earlier', () => {
    const save = defaultSave();
    const offer = mission();
    acceptMission(save, offer, statsOf(save));
    expect(acceptMission(save, offer, statsOf(save))).toBe('dup');
    expect(save.missions).toHaveLength(1);
    expect(abandonMission(save, offer.id)).toBe(true);
    expect(acceptMission(save, offer, statsOf(save))).toBe('dup');
    expect(save.missions).toHaveLength(0);
  });

  it('caps the number of active contracts', () => {
    const save = defaultSave();
    for (let i = 0; i < MAX_ACTIVE_MISSIONS; i++) {
      expect(acceptMission(save, mission({ id: `m${i}`, cargo: 0, kind: 'survey' }), statsOf(save))).toBe('ok');
    }
    expect(acceptMission(save, mission({ id: 'extra', cargo: 0 }), statsOf(save))).toBe('full');
    expect(save.missions).toHaveLength(MAX_ACTIVE_MISSIONS);
    expect(save.taken).not.toContain('extra');
  });

  it('refuses freight that does not fit, and reserves space for freight it accepts', () => {
    const save = defaultSave();
    const stats = statsOf(save);
    save.cargo = { ore: stats.cargo - 1 };
    expect(acceptMission(save, mission({ cargo: 2 }), stats)).toBe('cargo');
    expect(save.missions).toHaveLength(0);
    expect(save.taken).toHaveLength(0);
    save.cargo = {};
    expect(acceptMission(save, mission({ cargo: stats.cargo }), stats)).toBe('ok');
    expect(freeCargo(save, stats)).toBe(0);
    expect(buyCommodity(save, hub, 'water', 1, stats, DAY)).toBe(0);
    expect(addCargo(save, 'ore', 1, stats)).toBe(0);
  });

  it('remembers only the most recent 60 taken offers', () => {
    const save = defaultSave();
    for (let i = 0; i < 80; i++) {
      expect(acceptMission(save, mission({ id: `offer-${i}`, cargo: 0 }), statsOf(save))).toBe('ok');
      abandonMission(save, `offer-${i}`);
    }
    expect(save.taken).toHaveLength(60);
    expect(save.taken[0]).toBe('offer-20');
    expect(save.taken[59]).toBe('offer-79');
  });

  it('abandoning pays nothing and frees the hold', () => {
    const save = defaultSave();
    const stats = statsOf(save);
    acceptMission(save, mission({ cargo: 4 }), stats);
    expect(abandonMission(save, 'nope')).toBe(false);
    expect(abandonMission(save, 'test:0:0')).toBe(true);
    expect(save.credits).toBe(defaultSave().credits);
    expect(save.missionsDone).toBe(0);
    expect(freeCargo(save, stats)).toBe(stats.cargo);
  });

  it('completing pays the reward exactly once', () => {
    const save = defaultSave();
    acceptMission(save, mission({ reward: 1750 }), statsOf(save));
    const before = save.credits;
    expect(completeMission(save, 'test:0:0')?.reward).toBe(1750);
    expect(save.credits).toBe(before + 1750);
    expect(save.missionsDone).toBe(1);
    expect(save.missions).toHaveLength(0);
    expect(completeMission(save, 'test:0:0')).toBeNull();
    expect(completeMission(save, 'never-taken')).toBeNull();
    expect(save.credits).toBe(before + 1750);
    expect(save.missionsDone).toBe(1);
  });

  it('docking hands in freight and courier jobs for that station only', () => {
    const save = defaultSave();
    save.missions = [
      mission({ id: 'a', kind: 'delivery', target: 'dustport', reward: 500 }),
      mission({ id: 'b', kind: 'courier', target: 'dustport', reward: 700, cargo: 0, timeLeft: 30 }),
      mission({ id: 'c', kind: 'delivery', target: 'anvil', reward: 900 }),
    ];
    const before = save.credits;
    expect(completeDeliveries(save, 'meridia-orbital')).toEqual([]);
    expect(save.credits).toBe(before);
    const done = completeDeliveries(save, 'dustport');
    expect(done.map((m) => m.id).sort()).toEqual(['a', 'b']);
    expect(save.credits).toBe(before + 1200);
    expect(save.missions.map((m) => m.id)).toEqual(['c']);
    expect(completeDeliveries(save, 'dustport')).toEqual([]);
    expect(save.credits).toBe(before + 1200);
  });

  it('docking never completes bounties, surveys or escorts', () => {
    const save = defaultSave();
    save.missions = [
      mission({ id: 'hunt', kind: 'bounty', target: 'dustport', cargo: 0 }),
      mission({ id: 'scan', kind: 'survey', target: 'dustport', cargo: 0 }),
      mission({ id: 'guard', kind: 'escort', target: 'dustport', cargo: 0, mark: 'Tern' }),
    ];
    expect(completeDeliveries(save, 'dustport')).toEqual([]);
    expect(save.missions).toHaveLength(3);
    expect(save.credits).toBe(defaultSave().credits);
  });

  it('a passenger gets off where they were bound and pays by how the ride went', () => {
    for (const [comfort, paid] of [
      [1, 1150],
      [0.5, 680],
      [0, 350],
    ] as const) {
      const save = defaultSave();
      save.missions = [mission({ id: 'ride', kind: 'passenger', target: 'dustport', reward: 1000, cargo: 2, comfort })];
      const before = save.credits;
      expect(completeDeliveries(save, 'anvil')).toEqual([]);
      const done = completeDeliveries(save, 'dustport');
      expect(done).toHaveLength(1);
      // The contract comes back showing what was actually paid.
      expect(done[0]!.reward).toBe(paid);
      expect(save.credits).toBe(before + paid);
      expect(save.missions).toEqual([]);
      expect(save.missionsDone).toBe(1);
    }
  });

  it('a passenger takes up room in the hold until they get off', () => {
    const save = defaultSave();
    const stats = statsOf(save);
    const ride = mission({ id: 'ride', kind: 'passenger', target: 'dustport', cargo: 3 });
    const free = freeCargo(save, stats);
    expect(acceptMission(save, ride, stats)).toBe('ok');
    expect(freeCargo(save, stats)).toBe(free - 3);
    completeDeliveries(save, 'dustport');
    expect(freeCargo(save, stats)).toBe(free);
  });

  it('only one escort can be held at a time', () => {
    const save = defaultSave();
    const stats = statsOf(save);
    expect(acceptMission(save, mission({ id: 'one', kind: 'escort', cargo: 0, mark: 'Tern' }), stats)).toBe('ok');
    expect(acceptMission(save, mission({ id: 'two', kind: 'escort', cargo: 0, mark: 'Juniper' }), stats)).toBe('busy');
    expect(save.missions.map((m) => m.id)).toEqual(['one']);
    // Other work is still open to the pilot.
    expect(acceptMission(save, mission({ id: 'three', kind: 'bounty', cargo: 0 }), stats)).toBe('ok');
    // And once the shuttle is seen off, another can be taken.
    completeMission(save, 'one');
    expect(acceptMission(save, mission({ id: 'two', kind: 'escort', cargo: 0, mark: 'Juniper' }), stats)).toBe('ok');
  });

  it('courier clocks run down and expire without payment', () => {
    const save = defaultSave();
    save.missions = [
      mission({ id: 'rush', kind: 'courier', cargo: 0, timeLeft: 10 }),
      mission({ id: 'slow', kind: 'delivery', timeLeft: 0 }),
      mission({ id: 'hunt', kind: 'bounty', cargo: 0, timeLeft: 0 }),
    ];
    expect(tickMissions(save, 4)).toEqual([]);
    expect(save.missions[0]!.timeLeft).toBe(6);
    const expired = tickMissions(save, 6);
    expect(expired.map((m) => m.id)).toEqual(['rush']);
    expect(save.missions.map((m) => m.id)).toEqual(['slow', 'hunt']);
    expect(tickMissions(save, 1e6)).toEqual([]);
    expect(save.missions).toHaveLength(2);
    expect(save.credits).toBe(defaultSave().credits);
    expect(save.missionsDone).toBe(0);
  });

  it('works end to end with a real board offer', () => {
    const save = defaultSave();
    const stats = statsOf(save);
    const offer = generateBoard(hub, 0, new Set(save.taken)).find((m) => m.kind === 'delivery')!;
    expect(acceptMission(save, offer, stats)).toBe('ok');
    expect(generateBoard(hub, 0, new Set(save.taken)).some((m) => m.id === offer.id)).toBe(false);
    const before = save.credits;
    expect(completeDeliveries(save, offer.target)).toHaveLength(1);
    expect(save.credits).toBe(before + offer.reward);
    expect(freeCargo(save, stats)).toBe(stats.cargo);
  });
});

describe('discovery', () => {
  it('pays by the kind of place found', () => {
    const by = (type: string) => navPoints().find((p) => p.type === type)!;
    expect(discoveryReward(by('planet'), 999)).toBe(300);
    expect(discoveryReward(by('moon'), 999)).toBe(200);
    expect(discoveryReward(by('station'), 999)).toBe(150);
    expect(discoveryReward(by('field'), 999)).toBe(250);
    expect(discoveryReward(by('poi'), 999)).toBe(999);
    expect(discoveryReward(by('star'), 999)).toBe(0);
    expect(discoveryReward(by('race'), 999)).toBe(0);
    for (const poi of POIS) expect(poi.reward).toBeGreaterThan(0);
  });

  it('rewards a first visit once only', () => {
    const save = defaultSave();
    const before = save.credits;
    expect(discover(save, 'nyx', 300)).toBe(true);
    expect(save.credits).toBe(before + 300);
    expect(save.discovered).toContain('nyx');
    expect(discover(save, 'nyx', 300)).toBe(false);
    expect(save.credits).toBe(before + 300);
    expect(save.discovered.filter((id) => id === 'nyx')).toHaveLength(1);
    expect(discover(save, 'meridia', 300)).toBe(false);
    expect(save.credits).toBe(before + 300);
  });
});

describe('losing the ship', () => {
  it('takes the cargo, an insurance cut and the freight contracts', () => {
    const save = defaultSave();
    save.credits = 8000;
    save.cargo = { ore: 3, luxuries: 2 };
    save.hull = 0.2;
    save.missions = [
      mission({ id: 'freight', kind: 'delivery' }),
      mission({ id: 'rush', kind: 'courier', cargo: 0, timeLeft: 50 }),
      mission({ id: 'hunt', kind: 'bounty', cargo: 0 }),
      mission({ id: 'ride', kind: 'passenger', cargo: 1 }),
    ];
    const result = applyDeath(save);
    expect(result.lostCargo).toBe(5);
    expect(result.fee).toBe(800);
    // The passenger took to an escape pod; they will not be paying.
    expect(result.failed.map((m) => m.id).sort()).toEqual(['freight', 'ride', 'rush']);
    expect(save.cargo).toEqual({});
    expect(save.credits).toBe(7200);
    expect(save.missions.map((m) => m.id)).toEqual(['hunt']);
    expect(save.hull).toBe(1);
  });

  it('caps the insurance fee and never bankrupts a pilot', () => {
    const rich = defaultSave();
    rich.credits = 500_000;
    expect(applyDeath(rich).fee).toBe(2000);
    expect(rich.credits).toBe(498_000);
    const broke = defaultSave();
    broke.credits = 0;
    expect(applyDeath(broke).fee).toBe(0);
    expect(broke.credits).toBe(0);
    const poor = defaultSave();
    poor.credits = 7;
    applyDeath(poor);
    expect(poor.credits).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(poor.credits)).toBe(true);
  });

  it('keeps parts, upgrades and discoveries', () => {
    const save = defaultSave();
    save.ownedParts.push('ion');
    save.upgrades.engine = 3;
    save.discovered.push('nyx');
    save.missiles = 2;
    applyDeath(save);
    expect(save.ownedParts).toContain('ion');
    expect(save.upgrades.engine).toBe(3);
    expect(save.discovered).toContain('nyx');
    expect(save.missiles).toBe(2);
  });
});

describe('progression invariants', () => {
  it('hold through thousands of random legal and illegal actions', () => {
    const rng = new Rng(20261227);
    const save = defaultSave();
    save.credits = 6000;
    const partIds = PARTS.map((p) => p.id);
    let day = 0;
    for (let step = 0; step < 4000; step++) {
      const station = rng.pick(STATIONS);
      const commodity = rng.pick(COMMODITIES).id;
      const stats = statsOf(save);
      const creditsBefore = save.credits;
      const action = rng.int(0, 13);
      switch (action) {
        case 0:
          buyCommodity(save, station, commodity, rng.int(-2, 25), stats, day);
          expect(save.credits).toBeLessThanOrEqual(creditsBefore);
          break;
        case 1:
          sellCommodity(save, station, commodity, rng.int(-2, 25), day);
          break;
        case 2:
          buyPart(save, rng.pick(partIds));
          expect(save.credits).toBeLessThanOrEqual(creditsBefore);
          break;
        case 3:
          equipPart(save, rng.pick(partIds), statsWith(save));
          expect(save.credits).toBe(creditsBefore);
          break;
        case 4:
          buyUpgrade(save, rng.pick(UPGRADES).id);
          expect(save.credits).toBeLessThanOrEqual(creditsBefore);
          break;
        case 5:
          save.hull = rng.range(0.05, 1);
          repair(save, stats);
          expect(save.credits).toBeLessThanOrEqual(creditsBefore);
          break;
        case 6:
          save.missiles = rng.int(0, MAX_MISSILES);
          restock(save);
          expect(save.credits).toBeLessThanOrEqual(creditsBefore);
          break;
        case 7: {
          const board = generateBoard(station, day, new Set(save.taken));
          if (board.length) acceptMission(save, rng.pick(board), stats);
          expect(save.credits).toBe(creditsBefore);
          break;
        }
        case 8:
          if (save.missions.length) abandonMission(save, rng.pick(save.missions).id);
          expect(save.credits).toBe(creditsBefore);
          break;
        case 9:
          completeDeliveries(save, station.id);
          break;
        case 10:
          tickMissions(save, rng.range(0, 120));
          expect(save.credits).toBe(creditsBefore);
          break;
        case 11:
          addCargo(save, commodity, rng.int(0, 4), stats);
          break;
        case 12:
          if (rng.chance(0.1)) applyDeath(save);
          expect(save.credits).toBeLessThanOrEqual(creditsBefore);
          break;
        default:
          day += rng.int(0, 1);
          save.credits += rng.int(0, 800); // income from flying
      }

      const after = statsOf(save);
      expect(Number.isInteger(save.credits), `credits after action ${action}`).toBe(true);
      expect(save.credits).toBeGreaterThanOrEqual(0);
      expect(cargoUsed(save.cargo) + missionCargo(save.missions), `hold after action ${action}`).toBeLessThanOrEqual(after.cargo);
      for (const quantity of Object.values(save.cargo)) {
        expect(Number.isInteger(quantity)).toBe(true);
        expect(quantity).toBeGreaterThan(0);
      }
      expect(save.missions.length).toBeLessThanOrEqual(MAX_ACTIVE_MISSIONS);
      expect(new Set(save.missions.map((m) => m.id)).size).toBe(save.missions.length);
      expect(save.taken.length).toBeLessThanOrEqual(60);
      expect(save.missiles).toBeLessThanOrEqual(MAX_MISSILES);
      expect(save.hull).toBeGreaterThan(0);
      expect(save.hull).toBeLessThanOrEqual(1);
      expect(new Set(save.ownedParts).size).toBe(save.ownedParts.length);
      for (const level of Object.values(save.upgrades)) expect(level).toBeLessThanOrEqual(MAX_UPGRADE);
      for (const slot of SLOTS) {
        // Anything fitted through the shipyard must have been bought first.
        if (save.ship[slot] !== DEFAULT_SHIP[slot]) expect(save.ownedParts).toContain(save.ship[slot]);
      }
    }
    // The run must actually have exercised the shop, not just bounced off it.
    expect(save.ownedParts.length).toBeGreaterThan(defaultSave().ownedParts.length);
    expect(Object.values(save.upgrades).some((level) => level > 0)).toBe(true);
    expect(save.missionsDone).toBeGreaterThan(0);
  });

  it('nothing in the shop is free except the starter parts', () => {
    for (const part of PARTS) {
      const save = defaultSave();
      save.credits = 0;
      const owned = save.ownedParts.includes(part.id);
      expect(buyPart(save, part.id)).toBe(false);
      expect(save.ownedParts.includes(part.id)).toBe(owned);
      const fittedAtStart = SLOTS.some((slot) => DEFAULT_SHIP[slot] === part.id);
      if (part.price > 0 && !fittedAtStart) expect(owned, `${part.id} must be bought`).toBe(false);
    }
    for (const def of UPGRADES) {
      const save = defaultSave();
      save.credits = 0;
      expect(buyUpgrade(save, def.id)).toBe(false);
    }
    const save = defaultSave();
    save.credits = 0;
    save.missiles = 0;
    save.hull = 0.5;
    expect(restock(save)).toBe(0);
    expect(repair(save, statsOf(save))).toBe(0);
    expect(buyCommodity(save, hub, 'water', 5, statsOf(save), DAY)).toBe(0);
    expect(save.missiles).toBe(0);
    expect(save.hull).toBe(0.5);
    expect(noUpgrades()).toEqual(save.upgrades);
  });
});
