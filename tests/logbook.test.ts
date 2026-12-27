import { describe, expect, it } from 'vitest';
import { FACTION_IDS, FACTIONS, TERRITORIES } from '../src/systems/factions';
import { buildLogbook } from '../src/systems/logbook';
import { defaultSave } from '../src/systems/save';
import { navPoints, RACES } from '../src/world/data';

describe('buildLogbook', () => {
  it('starts a new pilot with home on the page and everything else to find', () => {
    const save = defaultSave();
    const log = buildLogbook(save);
    expect(log.found).toBe(save.discovered.length);
    expect(log.total).toBe(navPoints().length);
    expect(log.found).toBeLessThan(log.total);
    expect(log.kills).toBe(0);
    expect(log.contracts).toBe(0);
    // Nobody has been met, and nothing about them is given away.
    for (const faction of log.factions) {
      expect(faction.met).toBe(false);
      expect(faction.name).toBe('Unknown contact');
      expect(faction.tip).toBe('');
      expect(faction.ships).toEqual([]);
      expect(faction.haunts).toEqual([]);
      for (const id of FACTION_IDS) expect(faction.blurb).not.toContain(FACTIONS[id].name);
    }
    for (const race of log.races) {
      expect(race.best).toBeNull();
      expect(race.medal).toBe('none');
      expect(race.next).toEqual({ medal: 'bronze', time: RACES.find((r) => r.id === race.id)!.medals[2] });
    }
  });

  it('files every place under exactly one heading', () => {
    const save = defaultSave();
    save.discovered = navPoints().map((point) => point.id);
    const log = buildLogbook(save);
    expect(log.found).toBe(log.total);
    const listed = log.groups.flatMap((group) => group.found.map((place) => place.id));
    expect(listed.sort()).toEqual(navPoints().map((point) => point.id).sort());
    expect(log.groups.reduce((sum, group) => sum + group.total, 0)).toBe(log.total);
    for (const group of log.groups) {
      expect(group.total, group.title).toBeGreaterThan(0);
      for (const place of group.found) {
        expect(place.name.length).toBeGreaterThan(0);
        expect(place.blurb.length).toBeGreaterThan(0);
      }
    }
  });

  it('opens a faction page on first contact, and on a kill from an old save', () => {
    const save = defaultSave();
    save.met = ['dreth'];
    save.killsBy.nacre = 2;
    const log = buildLogbook(save);
    const by = (id: string) => log.factions.find((faction) => faction.id === id)!;
    expect(by('dreth').met).toBe(true);
    expect(by('dreth').name).toBe('Dreth');
    expect(by('dreth').tip).toBe(FACTIONS.dreth.tip);
    expect(by('dreth').ships).toEqual(['Lancer', 'Bulwark']);
    // Their great ship goes in the book once one has been brought down.
    save.bossesDown.dreth = 1;
    expect(buildLogbook(save).factions.find((faction) => faction.id === 'dreth')!.ships).toEqual(['Lancer', 'Bulwark', 'Dreadnought']);
    expect(by('nacre').met).toBe(true);
    expect(by('nacre').kills).toBe(2);
    expect(by('nacre').ships).toEqual(['Shard', 'Prism']);
    expect(by('quillid').met).toBe(false);
    expect(by('pirate').met).toBe(false);
  });

  it('names a faction haunt only once the pilot has been there', () => {
    const save = defaultSave();
    save.met = ['quillid'];
    const anchors = TERRITORIES.filter((t) => t.faction === 'quillid').map((t) => t.anchor);
    expect(buildLogbook(save).factions.find((f) => f.id === 'quillid')!.haunts).toEqual([]);
    save.discovered.push(anchors[0]!);
    const haunts = buildLogbook(save).factions.find((f) => f.id === 'quillid')!.haunts;
    expect(haunts).toHaveLength(1);
    expect(haunts[0]).toBe(navPoints().find((point) => point.id === anchors[0])!.name);
  });

  it('shows the medal held and the next one to chase', () => {
    const save = defaultSave();
    const [gold, silver, bronze] = RACES[0]!.medals;
    const medalAt = (time: number) => {
      save.raceBest = { [RACES[0]!.id]: time };
      return buildLogbook(save).races[0]!;
    };
    expect(medalAt(bronze + 5)).toMatchObject({ medal: 'none', next: { medal: 'bronze', time: bronze }, known: true });
    expect(medalAt(bronze)).toMatchObject({ medal: 'bronze', next: { medal: 'silver', time: silver } });
    expect(medalAt(silver - 0.1)).toMatchObject({ medal: 'silver', next: { medal: 'gold', time: gold } });
    expect(medalAt(gold - 1)).toMatchObject({ medal: 'gold', next: null });
    // A course never visited and never flown stays a blank line.
    expect(buildLogbook(save).races[1]!.known).toBe(false);
  });

  it('does not change the save', () => {
    const save = defaultSave();
    save.met = ['pirate'];
    const before = JSON.stringify(save);
    buildLogbook(save);
    expect(JSON.stringify(save)).toBe(before);
  });
});
