import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { alienGeometry, buildAlienGeometry } from '../src/ship/aliengeo';
import {
  armourFactor,
  blinkPoint,
  ENEMIES,
  FACTION_IDS,
  factionAt,
  FACTIONS,
  markBrief,
  markName,
  nearStation,
  STATION_SAFE_RANGE,
  TERRITORIES,
  territoryAt,
  territoryCentre,
  toughness,
  wingFor,
  type EnemyKind,
} from '../src/systems/factions';
import { MAX_ENEMIES } from '../src/systems/combat';
import { computeStats, DEFAULT_SHIP, noUpgrades } from '../src/ship/parts';
import { bodyById, FIELDS, navPointById, STATIONS, stationPosition } from '../src/world/data';

const KINDS = Object.keys(ENEMIES) as EnemyKind[];
const ALIENS = KINDS.filter((kind) => kind !== 'raider') as Exclude<EnemyKind, 'raider'>[];
const stock = computeStats(DEFAULT_SHIP, noUpgrades());

describe('enemy classes', () => {
  it('gives every class a faction, a name and numbers that make sense', () => {
    for (const kind of KINDS) {
      const def = ENEMIES[kind];
      expect(def.kind).toBe(kind);
      expect(FACTION_IDS).toContain(def.faction);
      expect(def.label.length).toBeGreaterThan(2);
      expect(def.hull, kind).toBeGreaterThan(0);
      expect(def.shield, kind).toBeGreaterThanOrEqual(0);
      expect(def.boost, kind).toBeGreaterThanOrEqual(def.speed);
      expect(def.bounty, kind).toBeGreaterThan(0);
      const w = def.weapon;
      expect(w.range, kind).toBeGreaterThan(500);
      expect(w.cone, kind).toBeGreaterThan(0);
      expect(w.cooldown[1], kind).toBeGreaterThanOrEqual(w.cooldown[0]);
      if (w.type === 'drain') expect(w.energyDrain, kind).toBeGreaterThan(0);
      else {
        expect(w.speed, kind).toBeGreaterThan(1000);
        expect(w.damage * w.shots * w.burst, kind).toBeGreaterThan(0);
        // Nothing one-shots a fresh stock ship.
        expect(w.damage * w.shots * w.burst * 1.4, kind).toBeLessThan(stock.shield + stock.hull);
      }
      if (w.type === 'lance') expect(w.charge, kind).toBeGreaterThan(0.5);
      else expect(w.charge, kind).toBe(0);
      if (def.ai.standoff > 0) expect(w.range, kind).toBeGreaterThan(def.ai.standoff);
    }
  });

  it('lets the stock ship outrun the capital ships and keep pace with the rest', () => {
    for (const kind of KINDS) {
      const def = ENEMIES[kind];
      if (def.heavy) expect(def.boost, kind).toBeLessThan(stock.maxSpeed * 1.1);
      // Nothing is faster than the player at full boost: running is always an option.
      expect(def.boost, kind).toBeLessThanOrEqual(stock.boostSpeed);
    }
  });

  it('makes each faction fight in its own way', () => {
    // The ships met in ordinary wings. The pirates' carrier is a set piece with rules of her own (tests/carrier.test.ts).
    const abilities = (faction: string) => KINDS.filter((k) => ENEMIES[k].faction === faction && !ENEMIES[k].keel && !ENEMIES[k].great).flatMap((k) => Object.keys(ENEMIES[k].abilities));
    expect(abilities('pirate')).toEqual(['missiles']);
    expect([...new Set(KINDS.filter((k) => ENEMIES[k].abilities.missiles).map((k) => ENEMIES[k].faction))]).toEqual(['pirate']);
    expect(KINDS.filter((k) => ENEMIES[k].keel)).toEqual(['carrier']);
    // She never turns up in an ordinary wing.
    for (const id of FACTION_IDS) for (const tier of [0, 1, 2, 3]) for (const flagship of [false, true]) expect(wingFor(id, tier, new Rng(tier + 1), flagship)).not.toContain('carrier');
    // Nor do the alien factions' great ships (tests/bosses.test.ts), and a bounty mark never flies one.
    const great = KINDS.filter((k) => ENEMIES[k].great);
    expect(great.map((k) => ENEMIES[k].faction).sort()).toEqual(['dreth', 'nacre', 'quillid']);
    for (const id of FACTION_IDS) {
      expect(ENEMIES[FACTIONS[id].flagship].great).toBeUndefined();
      for (const tier of [0, 1, 2, 3]) for (const flagship of [false, true]) for (const kind of wingFor(id, tier, new Rng(tier + 7), flagship)) expect(ENEMIES[kind].great, kind).toBeUndefined();
    }
    expect(abilities('quillid')).toContain('spawn');
    expect(new Set(abilities('dreth'))).toEqual(new Set(['frontArmour']));
    expect(abilities('nacre')).toContain('blink');
    expect([...new Set(KINDS.filter((k) => ENEMIES[k].weapon.type === 'drain').map((k) => ENEMIES[k].faction))]).toEqual(['nacre']);
    expect([...new Set(KINDS.filter((k) => ENEMIES[k].weapon.type === 'lance').map((k) => ENEMIES[k].faction))]).toEqual(['dreth']);
    const spawn = ENEMIES.broodmother.abilities.spawn!;
    expect(ENEMIES[spawn.kind].faction).toBe('quillid');
    expect(spawn.max).toBeLessThan(MAX_ENEMIES);
    for (const id of FACTION_IDS) {
      const faction = FACTIONS[id];
      expect(faction.id).toBe(id);
      expect(ENEMIES[faction.flagship].faction).toBe(id);
      expect(faction.tip.length).toBeGreaterThan(20);
      expect(faction.tip.length).toBeLessThan(110);
      expect(faction.inbound.length).toBeGreaterThan(5);
    }
  });
});

describe('wingFor', () => {
  it('fields only that faction, more or heavier with each tier, and never too many', () => {
    for (const faction of FACTION_IDS) {
      let last = 0;
      for (let tier = 0; tier <= 3; tier++) {
        let weight = 0;
        for (let seed = 1; seed <= 20; seed++) {
          const wing = wingFor(faction, tier, new Rng(seed));
          expect(wing.length).toBeGreaterThan(0);
          expect(wing.length).toBeLessThanOrEqual(5);
          for (const kind of wing) expect(ENEMIES[kind].faction).toBe(faction);
          weight += wing.reduce((sum, kind) => sum + ENEMIES[kind].hull + ENEMIES[kind].shield, 0) * toughness(tier, false, false);
        }
        expect(weight, `${faction} tier ${tier}`).toBeGreaterThan(last);
        last = weight;
      }
    }
  });

  it('clamps tiers outside the range', () => {
    expect(wingFor('dreth', -4, new Rng(1))).toEqual(wingFor('dreth', 0, new Rng(1)));
    expect(wingFor('nacre', 99, new Rng(1))).toEqual(wingFor('nacre', 3, new Rng(1)));
    expect(wingFor('quillid', 1.9, new Rng(1))).toEqual(wingFor('quillid', 1, new Rng(1)));
  });

  it('leads a bounty wing with the faction flagship, once', () => {
    for (const faction of FACTION_IDS) {
      for (let tier = 0; tier <= 3; tier++) {
        const wing = wingFor(faction, tier, new Rng(3), true);
        expect(wing[0]).toBe(FACTIONS[faction].flagship);
        if (ENEMIES[FACTIONS[faction].flagship].heavy) expect(wing.filter((k) => k === FACTIONS[faction].flagship)).toHaveLength(1);
      }
    }
  });

  it('makes a mark tougher than the rank and file, and capital ships less extra so', () => {
    expect(toughness(0, false, false)).toBe(1);
    expect(toughness(2, false, false)).toBeGreaterThan(toughness(1, false, false));
    expect(toughness(1, true, false)).toBeGreaterThan(toughness(1, true, true));
    expect(toughness(1, true, true)).toBeGreaterThan(toughness(1, false, true));
    expect(toughness(-3, false, false)).toBe(1);
  });
});

describe('front armour', () => {
  const forward = new Vector3(0, 0, -1);
  const shotFrom = (degreesOffNose: number) => {
    // A shot arriving from `degreesOffNose` travels the opposite way.
    const a = (degreesOffNose * Math.PI) / 180;
    return new Vector3(Math.sin(a), 0, -Math.cos(a)).multiplyScalar(-1);
  };

  it('turns fire from ahead and lets fire from the beam and stern through', () => {
    for (const kind of ['lancer', 'bulwark'] as const) {
      const def = ENEMIES[kind];
      const armour = def.abilities.frontArmour!;
      expect(armourFactor(def, shotFrom(0), forward)).toBe(armour.through);
      expect(armourFactor(def, shotFrom(30), forward)).toBe(armour.through);
      expect(armourFactor(def, shotFrom(90), forward)).toBe(1);
      expect(armourFactor(def, shotFrom(180), forward)).toBe(1);
      const edge = (armour.arc * 180) / Math.PI;
      expect(armourFactor(def, shotFrom(edge - 2), forward)).toBe(armour.through);
      expect(armourFactor(def, shotFrom(edge + 2), forward)).toBe(1);
      expect(armour.through).toBeGreaterThan(0);
      expect(armour.through).toBeLessThan(0.6);
      // Always a blind side to find.
      expect(armour.arc).toBeLessThan(Math.PI / 2);
    }
  });

  it('does nothing for ships without it', () => {
    for (const kind of KINDS) {
      if (ENEMIES[kind].abilities.frontArmour) continue;
      expect(armourFactor(ENEMIES[kind], shotFrom(0), forward)).toBe(1);
    }
  });
});

describe('blinkPoint', () => {
  it('lands within range, off the nose, at a finite point', () => {
    const rng = new Rng(11);
    const target = new Vector3(1000, -2000, 3000);
    const out = new Vector3();
    for (const forward of [new Vector3(0, 0, -1), new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(1, 1, 1).normalize()]) {
      for (let i = 0; i < 200; i++) {
        blinkPoint(rng, target, forward, 450, 800, out);
        const offset = out.clone().sub(target);
        const distance = offset.length();
        expect(Number.isFinite(distance)).toBe(true);
        expect(distance).toBeGreaterThan(449);
        expect(distance).toBeLessThan(801);
        // Never straight into the pilot's sights.
        expect(offset.normalize().dot(forward)).toBeLessThan(0.75);
      }
    }
  });
});

describe('territories', () => {
  it('anchors every territory to a real place and resolves its faction there', () => {
    const ids = new Set<string>();
    for (const territory of TERRITORIES) {
      expect(ids.has(territory.id)).toBe(false);
      ids.add(territory.id);
      const anchor = navPointById(territory.anchor);
      expect(anchor, territory.anchor).toBeDefined();
      expect(territoryCentre(territory).distanceTo(anchor!.pos)).toBe(0);
      expect(factionAt(territory.anchor)).toBe(territory.faction);
      // Bigger than the thing it surrounds, or there would be nowhere to meet anyone.
      expect(territory.radius).toBeGreaterThan(anchor!.radius * 1.15);
      expect(territory.tier).toBeGreaterThanOrEqual(0);
    }
    for (const faction of FACTION_IDS) expect(TERRITORIES.some((t) => t.faction === faction), faction).toBe(true);
  });

  it('prefers the smallest territory where two overlap', () => {
    const hideout = navPointById('blackwake')!;
    expect(territoryAt(hideout.pos)?.id).toBe('pirate-blackwake');
    const field = navPointById('trojans')!;
    const edge = field.pos.clone().add(new Vector3(0, 0, 1).multiplyScalar(-6500));
    const here = territoryAt(edge);
    expect(here?.faction).toBe('pirate');
  });

  it('claims nothing in open space, at the home planet, or at any station', () => {
    expect(territoryAt(new Vector3(0, 900_000, 0))).toBeNull();
    expect(factionAt('meridia')).toBeNull();
    expect(factionAt('nowhere')).toBeNull();
    for (const station of STATIONS) {
      const at = stationPosition(station);
      expect(nearStation(at), station.id).toBe(true);
      expect(nearStation(at.clone().add(new Vector3(STATION_SAFE_RANGE * 0.9, 0, 0))), station.id).toBe(true);
      // The trade lanes between the inner stations stay quiet.
      if (['meridia-orbital', 'dustport', 'anvil', 'skydock', 'ringside'].includes(station.id)) expect(territoryAt(at), station.id).toBeNull();
    }
    expect(nearStation(new Vector3(0, 900_000, 0))).toBe(false);
  });

  it('keeps pirates in every rock field and aliens out of the ice', () => {
    for (const field of FIELDS) {
      const faction = factionAt(field.id);
      if (field.ice) expect(faction, field.id).toBeNull();
      else expect(faction, field.id).not.toBeNull();
    }
    expect(factionAt('graveyard')).toBe('quillid');
    expect(factionAt('nyx')).toBe('nacre');
    expect(factionAt('cryon')).toBe('dreth');
    // Their planets really are theirs: the territory reaches well above the surface.
    for (const id of ['viridia', 'cryon', 'amberon', 'nyx']) {
      const body = bodyById(id)!;
      const territory = TERRITORIES.find((t) => t.anchor === id)!;
      expect(territory.radius, id).toBeGreaterThan(body.radius * 2.5);
    }
  });
});

describe('bounty marks', () => {
  it('names and briefs every faction in its own voice', () => {
    for (const faction of FACTION_IDS) {
      const names = new Set<string>();
      for (let seed = 1; seed <= 40; seed++) {
        const name = markName(faction, new Rng(seed));
        expect(name.length).toBeGreaterThan(4);
        expect(name.length).toBeLessThanOrEqual(40);
        names.add(name);
        const brief = markBrief(faction, name, 'The Graveyard');
        expect(brief).toContain(name);
        expect(brief).toContain('The Graveyard');
        expect(brief.length).toBeLessThanOrEqual(240);
      }
      expect(names.size, faction).toBeGreaterThan(3);
    }
  });
});

describe('alien hulls', () => {
  it('builds a solid, sensibly sized hull for every class', () => {
    for (const kind of ALIENS) {
      const geo = buildAlienGeometry(kind);
      const position = geo.hull.getAttribute('position');
      expect(position.count, kind).toBeGreaterThan(60);
      expect(position.count % 3, kind).toBe(0);
      expect(geo.hull.getAttribute('normal').count, kind).toBe(position.count);
      expect(geo.hull.getAttribute('color').count, kind).toBe(position.count);
      for (let i = 0; i < position.array.length; i++) expect(Number.isFinite(position.array[i]), kind).toBe(true);
      expect(geo.lights.getAttribute('position').count, kind).toBeGreaterThan(0);
      expect(geo.muzzles.length, kind).toBeGreaterThan(0);
      expect(geo.nozzles.length, kind).toBeGreaterThan(0);
      expect(geo.radius, kind).toBeGreaterThan(3);
      // One ship is the size of a small station; the factions' great ships are big, and nothing else comes near either.
      expect(geo.radius, kind).toBeLessThan(ENEMIES[kind].keel ? 160 : ENEMIES[kind].great ? 80 : 40);
      if (ENEMIES[kind].great) expect(geo.radius, kind).toBeGreaterThan(45);
      // What cannot be flown through is well inside what can be seen.
      if (ENEMIES[kind].core) expect(ENEMIES[kind].core, kind).toBeLessThan(geo.radius * 0.5);
      // Guns point forward of the middle of the ship, unless they are turrets set all round her.
      if (!ENEMIES[kind].keel) for (const muzzle of geo.muzzles) expect(muzzle.z, kind).toBeLessThan(0);
      // Light enough to draw a dozen at once.
      expect(position.count / 3, kind).toBeLessThan(6000);
      geo.hull.dispose();
      geo.lights.dispose();
    }
  });

  it('makes capital ships visibly bigger than their escorts', () => {
    const radius = (kind: Exclude<EnemyKind, 'raider'>) => alienGeometry(kind).radius;
    expect(radius('broodmother')).toBeGreaterThan(radius('needle') * 3);
    expect(radius('bulwark')).toBeGreaterThan(radius('lancer') * 1.4);
    expect(radius('prism')).toBeGreaterThan(radius('shard') * 1.8);
  });

  it('shares one hull between every ship of a class', () => {
    for (const kind of ALIENS) expect(alienGeometry(kind)).toBe(alienGeometry(kind));
  });
});
