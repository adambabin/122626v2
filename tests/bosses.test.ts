import { describe, expect, it } from 'vitest';
import { arrivalRadius, lairRange } from '../src/systems/arrival';
import { BOSS_FACTIONS, bossAt, bossCall, bossDue, bossesDue, BOSSES, BossFight, bossFromTag, bossName, bossTag, bossTitle, marksUntilBoss, type BossFaction } from '../src/systems/bosses';
import { carrierAt, carrierTag, carrierIndex } from '../src/systems/carrier';
import { ENEMIES, FACTIONS, TERRITORIES, toughness, type FactionId } from '../src/systems/factions';
import { MAX_ENEMIES } from '../src/systems/combat';
import { defaultSave, sanitizeSave } from '../src/systems/save';
import { wantedIndex, wantedTag } from '../src/systems/wanted';
import { navPointById, starAt, STARS } from '../src/world/data';

describe('each alien faction\'s great ship', () => {
  it('is a ship of that faction, far bigger than its usual heavy, and unlike the other two', () => {
    const kinds = new Set<string>();
    for (const faction of BOSS_FACTIONS) {
      const boss = bossAt(faction, 0);
      const def = ENEMIES[boss.kind];
      const usual = ENEMIES[FACTIONS[faction].flagship];
      expect(def.faction).toBe(faction);
      expect(def.heavy).toBe(true);
      expect(def.hull + def.shield).toBeGreaterThan((usual.hull + usual.shield) * 3);
      expect(def.minRadius).toBeGreaterThan(usual.minRadius * 2);
      // Slower than what a pilot flies: she can always be got away from.
      expect(def.speed).toBeLessThan(200);
      kinds.add(boss.kind);
    }
    expect(kinds.size).toBe(3);
  });

  it('fights the way its faction does: the Queen lays, the Dreadnought is plated, the Heart drains and mends', () => {
    const queen = ENEMIES[bossAt('quillid', 0).kind];
    expect(queen.abilities.spawn?.kind).toBe('needle');
    expect(queen.abilities.spawn!.max).toBeGreaterThan(ENEMIES.broodmother.abilities.spawn!.max - 1);
    const dreadnought = ENEMIES[bossAt('dreth', 0).kind];
    expect(dreadnought.abilities.frontArmour!.through).toBeLessThanOrEqual(ENEMIES.bulwark.abilities.frontArmour!.through);
    expect(dreadnought.weapon.charge).toBeGreaterThan(1);
    const heart = ENEMIES[bossAt('nacre', 0).kind];
    expect(heart.weapon.type).toBe('drain');
    expect(heart.abilities.regen).toBeDefined();
    expect(heart.shield).toBeGreaterThan(heart.hull);
  });

  it('is a long fight but not a wall: at her first meeting she has between a third and all of the first carrier\'s bulk', () => {
    const carrier = ENEMIES.carrier;
    const carrierBulk = (carrier.hull + carrier.shield) * toughness(carrierAt(0).tier, true, true);
    for (const faction of BOSS_FACTIONS) {
      const boss = bossAt(faction, 0);
      const def = ENEMIES[boss.kind];
      const bulk = (def.hull + def.shield) * toughness(boss.tier, true, true);
      expect(bulk).toBeGreaterThan(carrierBulk * 0.33);
      expect(bulk).toBeLessThanOrEqual(carrierBulk);
    }
  });

  it('never fills the sky: her escort, her young and what the turn of the fight adds fit the limit on ships at once', () => {
    for (const faction of BOSS_FACTIONS) {
      const boss = bossAt(faction, 0);
      const spawn = ENEMIES[boss.kind].abilities.spawn;
      expect(spawn, `${faction}: the fight turns by launching more, so she needs something to launch`).toBeDefined();
      expect(1 + boss.escorts.length + spawn!.max + boss.furyYoung).toBeLessThanOrEqual(MAX_ENEMIES);
      expect(boss.furyYoung).toBeGreaterThan(0);
      for (const escort of boss.escorts) expect(ENEMIES[escort].faction).toBe(faction);
      expect(ENEMIES[spawn!.kind].faction).toBe(faction);
    }
  });

  it('lies in her own faction\'s ground, at a place that is on the chart, in the home system', () => {
    for (const faction of BOSS_FACTIONS) {
      const haunts = new Set<string>();
      for (let i = 0; i < 12; i++) {
        const boss = bossAt(faction, i);
        const haunt = navPointById(boss.haunt);
        expect(haunt, `${boss.haunt} should be a place`).toBeDefined();
        expect(TERRITORIES.some((t) => t.faction === faction && t.anchor === boss.haunt), `${boss.haunt} should be ${faction} ground`).toBe(true);
        expect(starAt(haunt!.pos)).toBe(STARS[0]);
        haunts.add(boss.haunt);
      }
      expect(haunts.size).toBeGreaterThanOrEqual(2);
    }
  });

  it('pays more each time, up to a ceiling, and gets harder up to the top tier', () => {
    for (const faction of BOSS_FACTIONS) {
      let last = 0;
      for (let i = 0; i < 12; i++) {
        const boss = bossAt(faction, i);
        expect(boss.prize).toBeGreaterThanOrEqual(last);
        expect(boss.prize).toBeLessThanOrEqual(BOSSES.prizeMax);
        expect(boss.tier).toBeGreaterThanOrEqual(1);
        expect(boss.tier).toBeLessThanOrEqual(3);
        last = boss.prize;
      }
      expect(bossAt(faction, 0).prize).toBeLessThan(bossAt(faction, 3).prize);
      expect(bossAt(faction, 11).prize).toBe(BOSSES.prizeMax);
      // A boss is worth several ordinary bounty contracts, and something like a carrier.
      expect(bossAt(faction, 0).prize).toBeGreaterThanOrEqual(8000);
      expect(bossAt(faction, 0).prize).toBeLessThanOrEqual(carrierAt(0).prize);
    }
    expect(bossAt('quillid', -3)).toEqual(bossAt('quillid', 0));
    expect(bossAt('dreth', 2.9).index).toBe(2);
  });

  it('has a name that reads as a name, and a different one each time for a while', () => {
    expect(bossName(bossAt('quillid', 0))).toBe('the Hive Queen Ixxa');
    expect(bossTitle(bossAt('dreth', 0))).toBe("The Dreadnought Korvath's Anvil");
    expect(bossTitle(bossAt('nacre', 0))).toBe('The Heart of the First Facet');
    expect(bossCall(bossAt('nacre', 1))).toBe('Heart of the Unbroken Facet');
    for (const faction of BOSS_FACTIONS) {
      const names = new Set([0, 1, 2, 3].map((i) => bossAt(faction, i).name));
      expect(names.size).toBe(4);
      const boss = bossAt(faction, 0);
      expect(boss.brief.length).toBeGreaterThan(20);
      expect(boss.advice.length).toBeGreaterThan(40);
      expect(boss.advice.length).toBeLessThanOrEqual(150);
    }
  });
});

describe('when a great ship comes out', () => {
  it('takes so many bounties on the faction\'s leaders, and as many again after each one destroyed', () => {
    expect(marksUntilBoss(0, 0)).toBe(BOSSES.every);
    expect(marksUntilBoss(1, 0)).toBe(BOSSES.every - 1);
    expect(marksUntilBoss(BOSSES.every, 0)).toBe(0);
    expect(marksUntilBoss(BOSSES.every + 5, 0)).toBe(0);
    // One down: the count starts again from where it stood.
    expect(marksUntilBoss(BOSSES.every, 1)).toBe(BOSSES.every);
    expect(marksUntilBoss(BOSSES.every * 2, 1)).toBe(0);
    expect(marksUntilBoss(-4, -1)).toBe(BOSSES.every);
  });

  it('is the next one in the faction\'s line, and nobody else\'s business', () => {
    expect(bossDue('quillid', 0, 0)).toBeNull();
    expect(bossDue('quillid', BOSSES.every, 0)).toEqual(bossAt('quillid', 0));
    expect(bossDue('quillid', BOSSES.every, 1)).toBeNull();
    expect(bossDue('quillid', BOSSES.every * 2, 1)).toEqual(bossAt('quillid', 1));
    const marks: Record<FactionId, number> = { pirate: 50, quillid: 0, dreth: BOSSES.every, nacre: 1 };
    const down: Record<BossFaction, number> = { quillid: 0, dreth: 0, nacre: 0 };
    // Any number of pirate bounties brings out no alien ship: the pirates have their carrier.
    expect(bossesDue(marks, down).map((b) => b.faction)).toEqual(['dreth']);
    expect(bossesDue({ ...marks, quillid: 9, nacre: 9 }, down).map((b) => b.faction)).toEqual(['quillid', 'dreth', 'nacre']);
    expect(bossesDue({ pirate: 0, quillid: 0, dreth: 0, nacre: 0 }, down)).toEqual([]);
  });

  it('carries a tag that cannot be mistaken for a carrier\'s, a wanted pirate\'s or a contract\'s', () => {
    for (const faction of BOSS_FACTIONS) {
      const tag = bossTag(faction, 3);
      expect(bossFromTag(tag)).toEqual({ faction, index: 3 });
      expect(carrierIndex(tag)).toBe(-1);
      expect(wantedIndex(tag)).toBe(-1);
    }
    for (const other of [carrierTag(0), wantedTag(2), 'm17', '', 'boss:', 'boss:pirate:0', 'boss:quillid', 'boss:quillid:', 'boss:quillid:-1', 'boss:quillid:1.5', 'boss:quillid:1:2', 'boss:nobody:0']) {
      expect(bossFromTag(other), other).toBeNull();
    }
  });
});

describe('a boss fight', () => {
  it('turns once, when she is half done for, and not before', () => {
    const fight = new BossFight(bossAt('quillid', 0));
    expect(fight.update(1)).toBe(false);
    expect(fight.update(BOSSES.fury + 0.01)).toBe(false);
    expect(fight.furious).toBe(false);
    expect(fight.update(BOSSES.fury)).toBe(true);
    expect(fight.furious).toBe(true);
    // Only the once, however the rest of the fight goes: a Heart that mends does not turn it back.
    expect(fight.update(0.2)).toBe(false);
    expect(fight.update(0.9)).toBe(false);
    expect(fight.furious).toBe(true);
  });

  it('turns at once if one great hit takes her past the mark', () => {
    const fight = new BossFight(bossAt('dreth', 1));
    expect(fight.update(0.05)).toBe(true);
  });
});

describe('boss progress in the save', () => {
  it('starts at nothing, and a save from before there were bosses is given nothing', () => {
    const fresh = defaultSave();
    expect(fresh.marksDown).toEqual({ pirate: 0, quillid: 0, dreth: 0, nacre: 0 });
    expect(fresh.bossesDown).toEqual({ quillid: 0, dreth: 0, nacre: 0 });
    const old = JSON.parse(JSON.stringify(fresh));
    delete old.marksDown;
    delete old.bossesDown;
    const cleaned = sanitizeSave(old);
    expect(cleaned.marksDown).toEqual(fresh.marksDown);
    expect(cleaned.bossesDown).toEqual(fresh.bossesDown);
  });

  it('survives a reload, and a broken record is put right rather than trusted', () => {
    const save = defaultSave();
    save.marksDown = { pirate: 4, quillid: 3, dreth: 0, nacre: 7 };
    save.bossesDown = { quillid: 1, dreth: 0, nacre: 2 };
    const back = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(back.marksDown).toEqual(save.marksDown);
    expect(back.bossesDown).toEqual(save.bossesDown);
    const broken = JSON.parse(JSON.stringify(save));
    broken.marksDown = { pirate: 'lots', quillid: -5, dreth: 2.6, nacre: 1e12, squid: 4 };
    broken.bossesDown = 'all of them';
    const cleaned = sanitizeSave(broken);
    expect(cleaned.marksDown).toEqual({ pirate: 0, quillid: 0, dreth: 3, nacre: 100_000 });
    expect(cleaned.bossesDown).toEqual({ quillid: 0, dreth: 0, nacre: 0 });
  });
});

describe('finding whoever lies in wait at a place', () => {
  it('never asks the pilot to come nearer than the nav computer brings the ship', () => {
    const places = new Set<string>([...TERRITORIES.map((t) => t.anchor), ...BOSS_FACTIONS.flatMap((f) => [0, 1, 2, 3].map((i) => bossAt(f, i).haunt)), ...[0, 1, 2, 3].map((i) => carrierAt(i).haunt)]);
    expect(places.size).toBeGreaterThan(8);
    for (const id of places) {
      const point = navPointById(id);
      expect(point, id).toBeDefined();
      for (const reach of [5000, BOSSES.range]) {
        expect(lairRange(point!, reach), id).toBeGreaterThanOrEqual(arrivalRadius(point!) + reach);
        expect(lairRange(point!, reach), id).toBeGreaterThanOrEqual(point!.radius + reach);
      }
    }
    // The case that used to fail: a mark posted at a gas giant, where the ship arrives well out from the cloud tops.
    const cryon = navPointById('cryon')!;
    expect(arrivalRadius(cryon)).toBeGreaterThan(cryon.radius + 6000);
    expect(lairRange(cryon, 6000)).toBeGreaterThan(arrivalRadius(cryon));
    expect(lairRange(cryon, -50)).toBe(arrivalRadius(cryon));
  });
});
