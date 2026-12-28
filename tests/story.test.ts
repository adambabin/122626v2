import { DataTexture, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { ShipAssets } from '../src/ship/shipmesh';
import { Combat, type CombatEvents, type Enemy } from '../src/systems/combat';
import { STATION_SAFE_RANGE, TERRITORIES, territoryAt, territoryCentre } from '../src/systems/factions';
import { Effects } from '../src/systems/fx';
import { defaultSave, sanitizeSave } from '../src/systems/save';
import {
  addHeat,
  advance,
  bossName,
  cleanStory,
  COOL_AT_HOLD,
  COOL_AT_PORT,
  coolHeat,
  DEFENCES,
  freshStory,
  HEAT_HALF_LIFE,
  HEAT_HUNTER_BOUNTY,
  HEAT_MAX,
  heatLevel,
  HOLD_COST,
  HOLD_QUIET,
  holdBuilt,
  holdOpen,
  holdPosition,
  HUNTED,
  hunterDown,
  hunterDue,
  hunterGap,
  MARKED,
  NAMED_HUNTERS,
  nextDefence,
  objective,
  openHolds,
  payOffPrice,
  quietAt,
  RAID_WINDOW,
  raidBroken,
  raidSize,
  scheduleRaid,
  sectorCentre,
  sectorOfHold,
  SECTORS,
  stageOf,
  standingOf,
  tendRaids,
  unwrittenSectors,
  type SectorRecord,
  type StoryRecord,
} from '../src/systems/story';
import { SCAN_SECONDS, StoryRun, type StoryHost } from '../src/systems/storyrun';
import type { Asteroids } from '../src/world/asteroids';
import { FIELDS, navPointById, navPoints, POIS, stationById, stationPosition, STATIONS } from '../src/world/data';
import { WardShip } from '../src/world/wardship';

const TROJANS = SECTORS[0]!;

/** A record as it stands with the pilot on mission `stage`, part `step`. */
function at(stage: number, step = 0): { story: StoryRecord; record: SectorRecord } {
  const story = cleanStory({ joined: true, sectors: { [TROJANS.id]: { stage, step } } });
  return { story, record: story.sectors[TROJANS.id]! };
}

function freed(defence = 0): { story: StoryRecord; record: SectorRecord } {
  const story = cleanStory({ joined: true, sectors: { [TROJANS.id]: { free: true, defence } } });
  return { story, record: story.sectors[TROJANS.id]! };
}

describe('the sector the story opens with', () => {
  it('is ground the pirates hold, a long way from any port', () => {
    const centre = sectorCentre(TROJANS);
    expect(territoryAt(centre)?.faction).toBe('pirate');
    for (const id of TROJANS.territories) expect(TERRITORIES.some((t) => t.id === id)).toBe(true);
    const nearest = Math.min(...STATIONS.map((s) => stationPosition(s).distanceTo(centre)));
    // Far enough that flying home to repair is a journey: the reason a hold is worth building.
    expect(nearest).toBeGreaterThan(200_000);
  });

  it('is told in five missions: scout, hold, sabotage, rescue, assault', () => {
    expect(TROJANS.chain.map((stage) => stage.kind)).toEqual(['scout', 'hold', 'sabotage', 'rescue', 'assault']);
    for (const stage of TROJANS.chain) {
      expect(stage.title.length).toBeGreaterThan(3);
      expect(stage.brief.length).toBeGreaterThan(40);
      // The radio card holds a couple of lines, no more.
      expect(stage.call.length).toBeLessThanOrEqual(120);
      expect(stage.done.length).toBeGreaterThan(0);
      for (const line of [...stage.done]) expect(line.text.length).toBeLessThanOrEqual(170);
    }
    expect(TROJANS.posts).toHaveLength(TROJANS.chain[0]!.steps);
    expect(TROJANS.tenders).toHaveLength(TROJANS.chain[2]!.steps);
  });

  it('pays more the further in, and names a hunter after the sabotage and after the rescue', () => {
    const paid = TROJANS.chain.filter((stage) => stage.reward > 0).map((stage) => stage.reward);
    expect(paid).toEqual([...paid].sort((a, b) => a - b));
    expect(TROJANS.chain[2]!.hunter).toBe('harrow');
    expect(TROJANS.chain[3]!.hunter).toBe('nine');
    for (const stage of TROJANS.chain) if (stage.hunter) expect(NAMED_HUNTERS[stage.hunter]).toBeDefined();
  });

  it('keeps all its places inside the sector, inside the gang\'s ground, and apart from each other', () => {
    const field = FIELDS.find((f) => f.id === TROJANS.anchor)!;
    const centre = sectorCentre(TROJANS);
    expect(centre.distanceTo(new Vector3().fromArray(field.center))).toBeLessThan(1);
    const places = [...TROJANS.posts, ...TROJANS.tenders, TROJANS.beacon, holdPosition(TROJANS)];
    for (const place of places) {
      expect(place.distanceTo(centre)).toBeLessThan(TROJANS.radius);
      expect(territoryAt(place)?.faction).toBe('pirate');
    }
    for (let i = 0; i < places.length; i++) for (let j = i + 1; j < places.length; j++) expect(places[i]!.distanceTo(places[j]!)).toBeGreaterThan(1500);
    // The gang's house is in the sector too, and well away from the hold: nobody builds next door to it.
    const lair = navPointById(TROJANS.lair)!;
    expect(POIS.some((poi) => poi.id === TROJANS.lair)).toBe(true);
    expect(lair.pos.distanceTo(centre)).toBeLessThan(TROJANS.radius);
    expect(lair.pos.distanceTo(holdPosition(TROJANS))).toBeGreaterThan(6000);
  });

  it('counts the rest of the held ground as not yet written', () => {
    const rest = unwrittenSectors();
    expect(rest.length).toBe(TERRITORIES.length - TROJANS.territories.length);
    for (const ground of rest) {
      expect(TROJANS.territories).not.toContain(ground.id);
      expect(ground.name.length).toBeGreaterThan(2);
      expect(ground.holder.length).toBeGreaterThan(3);
    }
  });
});

describe('a hold', () => {
  it('is found by id like a station, and is on none of the world\'s own lists', () => {
    expect(stationById(TROJANS.hold.id)).toBe(TROJANS.hold);
    expect(STATIONS.some((s) => s.id === TROJANS.hold.id)).toBe(false);
    expect(navPoints().some((p) => p.id === TROJANS.hold.id)).toBe(false);
    expect(sectorOfHold(TROJANS.hold.id)).toBe(TROJANS);
    expect(sectorOfHold('meridia-orbital')).toBeUndefined();
  });

  it('stands outside every station\'s quiet water', () => {
    const hold = holdPosition(TROJANS);
    for (const station of STATIONS) expect(stationPosition(station).distanceTo(hold)).toBeGreaterThan(STATION_SAFE_RANGE * 4);
  });

  it('is shut, then a cleared rock to build on, then the pilot\'s own', () => {
    const before = at(0).record;
    expect(holdOpen(before)).toBe(false);
    const cleared = at(1, 1).record;
    expect(holdOpen(cleared)).toBe(true);
    expect(holdBuilt(cleared)).toBe(false);
    const built = at(2).record;
    expect(holdBuilt(built)).toBe(true);
    expect(openHolds(at(0).story)).toEqual([]);
    expect(openHolds(at(1, 1).story)).toEqual([TROJANS.hold.id]);
  });

  it('keeps the gang\'s ships from coming to look round it', () => {
    const hold = holdPosition(TROJANS);
    const near = hold.clone().add(new Vector3(HOLD_QUIET * 0.5, 0, 0));
    expect(quietAt(at(0).story, near)).toBe(false);
    expect(quietAt(at(1, 1).story, near)).toBe(true);
    expect(quietAt(at(2).story, near)).toBe(true);
    expect(quietAt(at(2).story, hold.clone().add(new Vector3(HOLD_QUIET * 1.5, 0, 0)))).toBe(false);
  });

  it('costs what a pilot a few contracts in can raise', () => {
    expect(HOLD_COST.credits).toBeGreaterThanOrEqual(1000);
    expect(HOLD_COST.credits).toBeLessThanOrEqual(TROJANS.chain[0]!.reward * 2);
    expect(HOLD_COST.ore).toBeGreaterThan(0);
    expect(HOLD_COST.ore).toBeLessThanOrEqual(6);
  });
});

describe('getting on with a sector', () => {
  it('goes through every part of every mission and ends free', () => {
    const { record } = at(0);
    const seen: string[] = [];
    let guard = 0;
    while (!record.free && guard++ < 50) {
      const stage = stageOf(TROJANS, record)!;
      expect(objective(TROJANS, record).length).toBeGreaterThan(8);
      seen.push(`${stage.id}:${record.step}`);
      const result = advance(TROJANS, record);
      if (record.free) expect(result).toBe('freed');
    }
    expect(seen).toEqual(['scout:0', 'scout:1', 'scout:2', 'hold:0', 'hold:1', 'sabotage:0', 'sabotage:1', 'sabotage:2', 'rescue:0', 'rescue:1', 'rescue:2', 'assault:0', 'assault:1']);
    expect(record.free).toBe(true);
    expect(stageOf(TROJANS, record)).toBeNull();
    expect(standingOf(record)).toBe('free');
    expect(objective(TROJANS, record)).toBe('');
  });

  it('opens the hold as its mission goes: cleared, then built', () => {
    const { record } = at(1);
    expect(record.hold).toBe(0);
    expect(advance(TROJANS, record)).toBe('step');
    expect(record.hold).toBe(1);
    expect(advance(TROJANS, record)).toBe('stage');
    expect(record.hold).toBe(2);
  });
});

describe('what the save keeps of the story', () => {
  it('starts with nothing done', () => {
    const story = freshStory();
    expect(story.joined).toBe(false);
    expect(story.heat).toBe(0);
    expect(Object.keys(story.sectors)).toEqual(SECTORS.map((sector) => sector.id));
    expect(story.sectors[TROJANS.id]).toMatchObject({ stage: 0, step: 0, hold: 0, free: false, defence: 0 });
  });

  it('makes a valid record of rubbish', () => {
    for (const raw of [null, 7, 'x', [], { sectors: 3 }, { sectors: { trojans: 'no' } }, { heat: 'hot', hunters: [1, 'nobody', 'harrow', 'harrow'] }]) {
      const story = cleanStory(raw);
      expect(story.sectors[TROJANS.id]).toBeDefined();
      expect(story.heat).toBe(0);
    }
    const story = cleanStory({ joined: true, heat: 900, hunters: ['harrow', 'nobody', 'harrow', 'nine'], huntersDown: ['nine'], sectors: { trojans: { stage: 99, step: 99, defence: 99, raid: -5, raidAt: 1e99 } } });
    expect(story.heat).toBe(HEAT_MAX);
    expect(story.hunters).toEqual(['harrow']);
    expect(story.huntersDown).toEqual(['nine']);
    const record = story.sectors[TROJANS.id]!;
    expect(record.stage).toBe(TROJANS.chain.length - 1);
    expect(record.step).toBe(TROJANS.chain[record.stage]!.steps - 1);
    expect(record.defence).toBe(DEFENCES.length);
    // Not free, so nothing is raiding it.
    expect(record.raid).toBe(0);
    expect(record.raidAt).toBe(0);
  });

  it('cannot be told a hold stands that the missions have not built', () => {
    expect(cleanStory({ sectors: { trojans: { stage: 0, hold: 2 } } }).sectors[TROJANS.id]!.hold).toBe(0);
    expect(cleanStory({ sectors: { trojans: { stage: 3, hold: 0 } } }).sectors[TROJANS.id]!.hold).toBe(2);
    expect(cleanStory({ sectors: { trojans: { free: true, stage: 0, hold: 0 } } }).sectors[TROJANS.id]!.hold).toBe(2);
  });

  it('comes back from a stored game as it went in', () => {
    const save = defaultSave();
    save.story = at(3, 1).story;
    save.story.heat = 42.5;
    save.story.hunters = ['harrow'];
    const back = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(back.story).toEqual(save.story);
  });

  it('lets a pilot wake at a hold that is theirs, and nowhere else that is not a station', () => {
    const save = defaultSave();
    save.story = at(2).story;
    save.station = TROJANS.hold.id;
    expect(sanitizeSave(JSON.parse(JSON.stringify(save))).station).toBe(TROJANS.hold.id);
    // The same save with the story taken out: the hold is not theirs, so they wake at home.
    const stolen = JSON.parse(JSON.stringify(save));
    delete stolen.story;
    expect(sanitizeSave(stolen).station).toBe(defaultSave().station);
    // Ships in storage are kept at stations, never at a hold.
    const stored = JSON.parse(JSON.stringify(save));
    stored.hangar = [{ ship: save.ship, name: '', upgrades: {}, weapon: 'pulse', hull: 1, station: TROJANS.hold.id }];
    for (const ship of sanitizeSave(stored).hangar) expect(STATIONS.some((s) => s.id === ship.station)).toBe(true);
  });

  it('gives an old save, from before there was a story, a fresh one', () => {
    const old = JSON.parse(JSON.stringify(defaultSave()));
    delete old.story;
    expect(sanitizeSave(old).story).toEqual(freshStory());
  });
});

describe('heat', () => {
  it('has four levels, and hunters come from the third', () => {
    expect(heatLevel(0)).toBe('Unknown');
    expect(heatLevel(30)).toBe('Noticed');
    expect(heatLevel(HUNTED)).toBe('Hunted');
    expect(heatLevel(MARKED)).toBe('Marked');
  });

  it('is gained by the story\'s missions: enough over the sector to be hunted, never enough at once', () => {
    const total = TROJANS.chain.reduce((sum, stage) => sum + stage.heat, 0);
    expect(total).toBeGreaterThanOrEqual(40);
    for (const stage of TROJANS.chain) expect(stage.heat).toBeLessThan(HUNTED);
  });

  it('stays between nothing and the most there is', () => {
    const story = freshStory();
    addHeat(story, 500);
    expect(story.heat).toBe(HEAT_MAX);
    addHeat(story, -500);
    expect(story.heat).toBe(0);
  });

  it('halves by itself over eight minutes of flying, and goes out altogether in the end', () => {
    const story = freshStory();
    story.heat = 80;
    coolHeat(story, HEAT_HALF_LIFE);
    expect(story.heat).toBeCloseTo(40, 5);
    for (let i = 0; i < 20; i++) coolHeat(story, HEAT_HALF_LIFE);
    expect(story.heat).toBe(0);
  });

  it('cools more at the pilot\'s own hold than at a port, and can be bought off', () => {
    expect(COOL_AT_HOLD).toBeGreaterThan(COOL_AT_PORT);
    expect(payOffPrice(0)).toBe(0);
    expect(payOffPrice(50)).toBeGreaterThan(500);
    expect(payOffPrice(100)).toBeLessThanOrEqual(5000);
    expect(payOffPrice(80)).toBeGreaterThan(payOffPrice(40));
  });
});

describe('hunters', () => {
  const rng = new Rng(5);

  it('leave alone a pilot who has not signed on, or whom nobody much wants', () => {
    const story = freshStory();
    story.heat = 90;
    expect(hunterDue(story, 1000, rng)).toBeNull();
    story.joined = true;
    story.heat = HUNTED - 1;
    expect(hunterDue(story, 1000, rng)).toBeNull();
  });

  it('come for a hunted pilot, and come with a wingman for a marked one', () => {
    const story = at(0).story;
    story.heat = HUNTED;
    const one = hunterDue(story, 1000, rng)!;
    expect(one.id).toBe('heat');
    expect(one.wing).toBe(0);
    expect(one.name).toMatch(/^Hunter \w+$/);
    story.heat = MARKED;
    const two = hunterDue(story, 1000, rng)!;
    expect(two.wing).toBe(1);
    expect(two.tier).toBeGreaterThan(one.tier);
  });

  it('wait their time', () => {
    const story = at(0).story;
    story.heat = 90;
    story.hunterAt = 500;
    expect(hunterDue(story, 499, rng)).toBeNull();
    expect(hunterDue(story, 500, rng)).not.toBeNull();
    expect(hunterGap(100)).toBeGreaterThanOrEqual(120);
    expect(hunterGap(100)).toBeLessThan(hunterGap(50));
  });

  it('who are named come whatever the heat, oldest first, until they are brought down', () => {
    const story = at(0).story;
    story.hunters = ['harrow', 'nine'];
    expect(hunterDue(story, 1000, rng)!.name).toBe('Cass Harrow');
    // Not shot down: the same one comes again.
    expect(hunterDue(story, 2000, rng)!.name).toBe('Cass Harrow');
    story.heat = 30;
    expect(hunterDown(story, 'harrow')).toBe(NAMED_HUNTERS.harrow!.bounty);
    expect(story.hunters).toEqual(['nine']);
    expect(story.huntersDown).toEqual(['harrow']);
    expect(story.heat).toBe(10);
    expect(hunterDue(story, 3000, rng)!.name).toBe('Old Nine');
    hunterDown(story, 'nine');
    expect(hunterDue(story, 4000, rng)).toBeNull();
  });

  it('pay a bounty when brought down, the named ones more', () => {
    const story = at(0).story;
    expect(hunterDown(story, 'heat')).toBe(HEAT_HUNTER_BOUNTY);
    for (const hunter of Object.values(NAMED_HUNTERS)) expect(hunter.bounty).toBeGreaterThan(HEAT_HUNTER_BOUNTY);
  });
});

describe('keeping a sector', () => {
  it('is made quiet by freeing it, but not while raiders are in it', () => {
    const centre = sectorCentre(TROJANS);
    const lair = navPointById(TROJANS.lair)!.pos;
    expect(quietAt(at(4).story, centre)).toBe(false);
    const { story, record } = freed();
    expect(quietAt(story, centre)).toBe(true);
    expect(quietAt(story, lair)).toBe(true);
    // Other people's ground is as it was.
    const elsewhere = TERRITORIES.find((t) => !TROJANS.territories.includes(t.id))!;
    expect(quietAt(story, territoryCentre(elsewhere))).toBe(false);
    record.raid = 100;
    expect(quietAt(story, centre)).toBe(false);
    expect(standingOf(record)).toBe('raid');
  });

  it('is raided in time, and falls if nobody comes', () => {
    const { record } = freed();
    const rng = new Rng(11);
    let playTime = 0;
    const news: string[] = [];
    for (let i = 0; i < 20_000 && !news.includes('fallen'); i++) {
      playTime += 0.25;
      const out = tendRaids(TROJANS, record, playTime, 0.25, rng);
      if (out) news.push(out);
    }
    expect(news).toEqual(['begun', 'fallen']);
    // Ten to fifteen minutes of flying to the raid, five more to lose the sector.
    expect(playTime).toBeGreaterThan(600 + RAID_WINDOW[0]!);
    expect(playTime).toBeLessThan(900 + RAID_WINDOW[0]! + 2);
    expect(record.free).toBe(false);
    expect(record.lost).toBe(1);
    // Only the last fight need be won again, against whoever took the chair.
    expect(stageOf(TROJANS, record)!.kind).toBe('assault');
    expect(record.step).toBe(0);
    expect(record.hold).toBe(2);
    expect(bossName(TROJANS, record)).not.toBe(TROJANS.boss);
    expect(advance(TROJANS, record)).toBe('step');
    expect(advance(TROJANS, record)).toBe('freed');
    expect(record.free).toBe(true);
  });

  it('pays the pilot who breaks a raid, and sets the next one', () => {
    const { record } = freed();
    const rng = new Rng(3);
    record.raid = 200;
    record.raidStrength = 2;
    const pay = raidBroken(record, 1000, rng);
    expect(pay).toBeGreaterThan(1000);
    expect(record.raid).toBe(0);
    expect(record.free).toBe(true);
    expect(record.raidAt).toBeGreaterThan(1000 + 500);
  });

  it('sells three levels of defence, each dearer, bought in order', () => {
    expect(DEFENCES.map((d) => d.name)).toEqual(['Patrol', 'Garrison', 'Fortress']);
    expect(DEFENCES.map((d) => d.price)).toEqual([8000, 20_000, 45_000]);
    expect(nextDefence(at(2).record)).toBeNull();
    const { record } = freed();
    expect(nextDefence(record)!.name).toBe('Patrol');
    record.defence = 1;
    expect(nextDefence(record)!.name).toBe('Garrison');
    record.defence = 3;
    expect(nextDefence(record)).toBeNull();
  });

  it('with a patrol is raided less often, by fewer, and holds twice as long', () => {
    const open = freed(0).record;
    const patrolled = freed(1).record;
    const a = new Rng(2);
    const b = new Rng(2);
    scheduleRaid(open, 0, a);
    scheduleRaid(patrolled, 0, b);
    expect(patrolled.raidAt).toBeGreaterThan(open.raidAt);
    expect(RAID_WINDOW[1]).toBe(RAID_WINDOW[0]! * 2);
    for (const strength of [1, 2, 3]) expect(raidSize(strength, 1)).toBeLessThan(raidSize(strength, 0));
    expect(raidSize(1, 1)).toBeGreaterThanOrEqual(2);
    expect(raidSize(3, 0)).toBeLessThanOrEqual(5);
  });

  it('with a garrison beats off ordinary raids by itself', () => {
    const { record } = freed(2);
    const rng = new Rng(4);
    const news: string[] = [];
    let playTime = 0;
    for (let i = 0; i < 400_000 && news.filter((n) => n === 'repelled').length < 3; i++) {
      playTime += 0.5;
      const out = tendRaids(TROJANS, record, playTime, 0.5, rng);
      if (out) news.push(out);
      // The heaviest get through: the pilot answers those.
      if (out === 'begun') {
        expect(record.raidStrength).toBe(3);
        raidBroken(record, playTime, rng);
      }
    }
    expect(news.filter((n) => n === 'repelled').length).toBe(3);
    expect(news).not.toContain('fallen');
    expect(record.free).toBe(true);
  });

  it('with a fortress is never raided again', () => {
    const { record } = freed(3);
    const rng = new Rng(9);
    let playTime = 0;
    for (let i = 0; i < 40_000; i++) {
      playTime += 1;
      expect(tendRaids(TROJANS, record, playTime, 1, rng)).toBeNull();
    }
    expect(record.free).toBe(true);
    expect(record.raidAt).toBe(0);
  });

  it('keeps the defences paid for when it is lost, to stand again when it is won back', () => {
    const { record } = freed(1);
    record.raid = 1;
    record.raidStrength = 3;
    expect(tendRaids(TROJANS, record, 5000, 2, new Rng(1))).toBe('fallen');
    expect(record.defence).toBe(1);
    const back = cleanStory({ joined: true, sectors: { trojans: JSON.parse(JSON.stringify(record)) } }).sectors[TROJANS.id]!;
    expect(back.defence).toBe(1);
    expect(back.lost).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// The story as it is flown: real ships, no screen.
// ---------------------------------------------------------------------------

interface World {
  run: StoryRun;
  combat: Combat;
  ward: WardShip;
  story: StoryRecord;
  record: SectorRecord;
  pilot: Vector3;
  wallet: { credits: number; ore: number };
  said: string[];
  news: string[];
  clock: { playTime: number };
  flags: { cruising: boolean; busy: boolean; nearPort: boolean };
  kills: Enemy[];
  /** Runs the story for `seconds`. */
  tick(seconds?: number): void;
  /** Shoots down every ship of the scene, as the pilot would. */
  sweep(): number;
  go(to: Vector3, gap?: number): void;
}

function world(story: StoryRecord = freshStory()): World {
  const texture = new DataTexture(new Uint8Array(4), 1, 1);
  const scene = new Scene();
  const assets = new ShipAssets(texture, null, texture);
  const fx = new Effects(scene, texture, 16, 1);
  const kills: Enemy[] = [];
  const pilot = stationPosition(STATIONS[0]!).clone().add(new Vector3(0, 20_000, 0));
  const wallet = { credits: 0, ore: 0 };
  const said: string[] = [];
  const news: string[] = [];
  const clock = { playTime: 0 };
  const flags = { cruising: false, busy: false, nearPort: false };
  const holder: { run?: StoryRun } = {};
  const events: CombatEvents = {
    onPlayerHit: () => undefined,
    onPlayerDrain: () => undefined,
    onEnemyDestroyed: (enemy) => {
      kills.push(enemy);
      holder.run!.enemyDestroyed(enemy);
    },
    onRockDestroyed: () => undefined,
    onShot: () => undefined,
    onExplosion: () => undefined,
    onAbility: () => undefined,
    onMissileInbound: () => undefined,
    onMissileFooled: () => undefined,
    onWardHit: (damage) => {
      holder.run!.wardHit(damage);
    },
  };
  const rocks = { overlap: () => null } as unknown as Asteroids;
  const combat = new Combat(scene, assets, fx, rocks, [], events);
  const ward = new WardShip(scene, assets);
  const host: StoryHost = {
    story: () => story,
    playTime: () => clock.playTime,
    pilot: () => pilot,
    cruising: () => flags.cruising,
    busy: () => flags.busy,
    nearPort: () => flags.nearPort,
    tier: () => 0,
    credits: () => wallet.credits,
    ore: () => wallet.ore,
    spend: (credits, ore) => {
      wallet.credits -= credits;
      wallet.ore -= ore;
    },
    pay: (credits) => {
      wallet.credits += credits;
    },
    radio: (who, text) => said.push(`${who}: ${text}`),
    news: (text) => news.push(text),
    ahead: (distance, out) => out.copy(pilot).add(new Vector3(0, 0, -distance)),
    astern: (distance, out) => out.copy(pilot).add(new Vector3(0, 0, distance)),
    flash: () => undefined,
    changed: () => undefined,
  };
  const run = new StoryRun(host, combat, ward, new Rng(77));
  holder.run = run;
  const w: World = {
    run,
    combat,
    ward,
    story,
    record: story.sectors[TROJANS.id]!,
    pilot,
    wallet,
    said,
    news,
    clock,
    flags,
    kills,
    tick(seconds = 0.25) {
      for (let t = 0; t < seconds - 1e-9; t += 0.25) {
        clock.playTime += 0.25;
        run.tend(0.25);
        run.frame(0.25, clock.playTime);
      }
    },
    sweep() {
      let n = 0;
      for (const enemy of run.debugShips()) if (combat.debugDestroy(enemy)) n++;
      return n;
    },
    go(to, gap = 0) {
      pilot.copy(to).add(new Vector3(gap, 0, 0));
    },
  };
  return w;
}

describe('the story as it is flown', () => {
  it('does nothing at all until the pilot signs on', () => {
    const w = world();
    w.go(TROJANS.posts[0]!);
    w.tick(20);
    expect(w.record.step).toBe(0);
    expect(w.run.objective()).toBeNull();
    expect(w.run.targets()).toHaveLength(0);
    expect(w.said).toHaveLength(0);
    expect(w.run.docked('meridia-orbital').join(' ')).toMatch(/League/);
  });

  it('signing on is said once, with the first job', () => {
    const w = world();
    expect(w.run.join()).toBe(true);
    expect(w.run.join()).toBe(false);
    expect(w.story.joined).toBe(true);
    expect(w.said).toHaveLength(2);
    expect(w.said[0]).toMatch(/Okafor/);
    expect(w.run.objective()!.title).toBe('Eyes on the Trojans');
    expect(w.run.targets()[0]!.label).toBe('Listening point 1');
    expect(w.run.docked('meridia-orbital')).toEqual([]);
  });

  it('scouting: holding at each point scans it; flying through does not', () => {
    const w = world();
    w.run.join();
    w.go(TROJANS.posts[0]!, 300);
    w.tick(SCAN_SECONDS - 2);
    expect(w.record.step).toBe(0);
    expect(w.run.scanned).toBeGreaterThan(0.5);
    // Gone before it is done: the scan is lost.
    w.go(TROJANS.posts[0]!, 5000);
    w.tick(4);
    expect(w.run.scanned).toBe(0);
    // Cruising past does not count.
    w.go(TROJANS.posts[0]!, 300);
    w.flags.cruising = true;
    w.tick(SCAN_SECONDS + 2);
    expect(w.record.step).toBe(0);
    w.flags.cruising = false;
    w.tick(SCAN_SECONDS + 0.5);
    expect(w.record.step).toBe(1);
    expect(w.run.targets()[0]!.label).toBe('Listening point 2');
    for (const post of TROJANS.posts.slice(1)) {
      w.go(post, 300);
      w.tick(SCAN_SECONDS + 0.5);
    }
    expect(stageOf(TROJANS, w.record)!.kind).toBe('hold');
    expect(w.wallet.credits).toBe(TROJANS.chain[0]!.reward);
    expect(w.story.heat).toBeCloseTo(TROJANS.chain[0]!.heat, 0);
    expect(w.said.at(-1)).toMatch(/Dov Maren/);
  });

  it('the hold: the lookouts come out when the pilot is near, and the rock is the pilot\'s when all are shot down', () => {
    const w = world(at(1).story);
    const rock = holdPosition(TROJANS);
    w.go(rock, 9000);
    w.tick(2);
    expect(w.combat.enemies).toHaveLength(0);
    w.go(rock, 2500);
    w.tick(0.5);
    expect(w.combat.enemies).toHaveLength(3);
    expect(w.run.quiet(w.pilot)).toBe(true);
    // Two down is not enough.
    w.combat.debugDestroy(w.combat.enemies[0]!);
    w.combat.debugDestroy(w.combat.enemies[0]!);
    w.tick(1);
    expect(w.record.step).toBe(0);
    expect(w.sweep()).toBe(1);
    w.tick(0.5);
    expect(w.record.step).toBe(1);
    expect(holdOpen(w.record)).toBe(true);
    expect(w.run.targets()[0]!.label).toBe('Dock to build');
  });

  it('the hold: lookouts who were only lost sight of are there again', () => {
    const w = world(at(1).story);
    const rock = holdPosition(TROJANS);
    w.go(rock, 2500);
    w.tick(0.5);
    expect(w.combat.enemies).toHaveLength(3);
    // The pilot docks elsewhere, or dies: space is cleared.
    w.combat.clear();
    w.run.reset();
    w.tick(1);
    expect(w.record.step).toBe(0);
    expect(w.combat.enemies).toHaveLength(3);
  });

  it('the hold: is built at its berth for credits and ore, and not without both', () => {
    const w = world(at(1, 1).story);
    expect(w.run.buildHold('nowhere')).toBe('no');
    expect(w.run.buildHold(TROJANS.id)).toBe('credits');
    w.wallet.credits = HOLD_COST.credits;
    expect(w.run.buildHold(TROJANS.id)).toBe('ore');
    w.wallet.ore = HOLD_COST.ore + 1;
    expect(w.run.buildHold(TROJANS.id)).toBe('ok');
    expect(w.wallet).toEqual({ credits: 0, ore: 1 });
    expect(holdBuilt(w.record)).toBe(true);
    expect(stageOf(TROJANS, w.record)!.kind).toBe('sabotage');
    // Once only.
    expect(w.run.buildHold(TROJANS.id)).toBe('no');
    // And not before the rock is cleared.
    expect(world(at(1).story).run.buildHold(TROJANS.id)).toBe('no');
  });

  it('sabotage: each tender is moored with two guards, and it is the tender that counts', () => {
    const w = world(at(2).story);
    for (let i = 0; i < TROJANS.tenders.length; i++) {
      w.combat.clear();
      w.go(TROJANS.tenders[i]!, 2000);
      w.tick(0.5);
      expect(w.combat.enemies).toHaveLength(3);
      const tender = w.combat.enemies.find((enemy) => enemy.name === 'Fuel tender')!;
      expect(tender.stats.maxSpeed).toBe(0);
      expect(tender.position.distanceTo(TROJANS.tenders[i]!)).toBeLessThan(1);
      // A guard shot down changes nothing.
      w.combat.debugDestroy(w.combat.enemies.find((enemy) => enemy !== tender)!);
      w.tick(0.5);
      expect(w.record.stage === 2 ? w.record.step : -1).toBe(i);
      w.combat.debugDestroy(tender);
      w.tick(0.5);
    }
    expect(stageOf(TROJANS, w.record)!.kind).toBe('rescue');
    expect(w.wallet.credits).toBe(TROJANS.chain[2]!.reward);
    // He puts a price on the pilot's head for it.
    expect(w.story.hunters).toEqual(['harrow']);
  });

  it('sabotage: a moored tender stays where she is while the fight goes on round her', () => {
    const w = world(at(2).story);
    const site = TROJANS.tenders[0]!;
    w.go(site, 1500);
    w.tick(0.5);
    const tender = w.combat.enemies.find((enemy) => enemy.name === 'Fuel tender')!;
    // Ten seconds of fighting, with a ship for them to shoot at close by.
    w.ward.place(w.pilot, new Vector3(0, 0, -1));
    for (let t = 0; t < 10; t += 1 / 30) w.combat.update(1 / 30, w.ward);
    expect(tender.position.distanceTo(site)).toBeLessThan(5);
  });

  it('rescue: reach her, hold off two wings while she relights, and see her to the hold', () => {
    const w = world(at(3).story);
    const hold = holdPosition(TROJANS);
    expect(w.run.targets()[0]!.label).toBe('Vale\'s beacon');
    w.go(TROJANS.beacon, 5000);
    w.tick(0.5);
    expect(w.ward.showing).toBe(true);
    expect(w.record.step).toBe(0);
    w.go(TROJANS.beacon, 800);
    w.tick(0.5);
    expect(w.record.step).toBe(1);
    expect(w.combat.ward).toBe(w.ward);
    // The first wing comes after a breath, and goes for her, not the pilot.
    w.tick(5);
    expect(w.combat.enemies).toHaveLength(2);
    expect(w.combat.enemies.every((enemy) => enemy.huntsWard)).toBe(true);
    expect(w.sweep()).toBe(2);
    w.tick(6);
    expect(w.combat.enemies).toHaveLength(3);
    w.sweep();
    w.tick(0.5);
    expect(w.record.step).toBe(2);
    // She flies for the hold, with one more wing on the way.
    const start = w.ward.state.position.distanceTo(hold);
    let ambushed = false;
    for (let i = 0; i < 400 && w.record.stage === 3; i++) {
      w.go(w.ward.state.position, 300);
      w.tick(0.25);
      if (w.combat.enemies.length > 0) {
        ambushed = true;
        w.sweep();
      }
    }
    expect(ambushed).toBe(true);
    expect(start).toBeGreaterThan(5000);
    expect(stageOf(TROJANS, w.record)!.kind).toBe('assault');
    expect(w.ward.showing).toBe(false);
    expect(w.combat.ward).toBeNull();
    expect(w.wallet.credits).toBe(TROJANS.chain[3]!.reward);
    expect(w.story.hunters).toEqual(['nine']);
  });

  it('rescue: if she is shot up, or left behind, she goes to ground and it starts again', () => {
    const w = world(at(3).story);
    w.go(TROJANS.beacon, 800);
    w.tick(1);
    expect(w.record.step).toBe(1);
    expect(w.run.wardHit(100)).toBe(true);
    expect(w.run.wardHealth).toBeLessThan(1);
    expect(w.record.step).toBe(1);
    w.run.wardHit(5000);
    expect(w.record.step).toBe(0);
    expect(w.ward.showing).toBe(false);
    expect(w.combat.ward).toBeNull();
    expect(w.said.at(-1)).toMatch(/go back for her/);
    // Again, and this time the pilot flies off.
    w.tick(1);
    expect(w.record.step).toBe(1);
    w.go(TROJANS.beacon, 20_000);
    w.tick(1);
    expect(w.record.step).toBe(0);
    expect(w.said.at(-1)).toMatch(/left Vale behind/);
    // A shot at some other ship under escort is not the story's business.
    expect(w.run.wardHit(10)).toBe(false);
  });

  it('assault: his screen first, then the man himself, and the sector is free', () => {
    const w = world(at(4).story);
    const lair = navPointById(TROJANS.lair)!.pos;
    w.go(lair, 4000);
    w.tick(0.5);
    expect(w.combat.enemies).toHaveLength(4);
    expect(w.said.at(-1)).toMatch(/^The Tallyman: /);
    w.sweep();
    w.tick(0.5);
    expect(w.record.step).toBe(1);
    w.tick(0.5);
    const boss = w.combat.enemies.find((enemy) => enemy.name === 'The Tallyman')!;
    expect(boss.def.kind).toBe('carrier');
    expect(boss.bounty).toBe('story:trojans:boss');
    w.combat.debugDestroy(boss);
    expect(w.record.free).toBe(true);
    expect(w.wallet.credits).toBe(TROJANS.chain[4]!.reward);
    expect(w.news.join(' | ')).toMatch(/Tempest Trojans are free/);
    expect(w.record.raidAt).toBeGreaterThan(w.clock.playTime);
    expect(w.run.objective()).toBeNull();
    expect(w.run.quiet(sectorCentre(TROJANS))).toBe(true);
  });

  it('a whole sector, start to finish, pays what its missions promise', () => {
    const w = world();
    // The scouting alone does not pay for the hold: the pilot brings some of their own.
    const own = HOLD_COST.credits - TROJANS.chain[0]!.reward;
    expect(own).toBeGreaterThan(0);
    w.wallet.credits = own;
    w.run.join();
    for (const post of TROJANS.posts) {
      w.go(post, 200);
      w.tick(SCAN_SECONDS + 0.5);
    }
    w.go(holdPosition(TROJANS), 2000);
    w.tick(0.5);
    w.sweep();
    w.tick(0.5);
    w.wallet.ore = HOLD_COST.ore;
    expect(w.run.buildHold(TROJANS.id)).toBe('ok');
    expect(w.wallet.credits).toBe(0);
    for (const site of TROJANS.tenders) {
      w.combat.clear();
      w.go(site, 1500);
      w.tick(0.5);
      w.sweep();
      w.tick(0.5);
    }
    w.combat.clear();
    w.go(TROJANS.beacon, 500);
    for (let i = 0; i < 600 && w.record.stage === 3; i++) {
      if (w.ward.showing) w.go(w.ward.state.position, 300);
      w.tick(0.25);
      w.sweep();
    }
    w.combat.clear();
    w.go(navPointById(TROJANS.lair)!.pos, 3000);
    for (let i = 0; i < 40 && !w.record.free; i++) {
      w.tick(0.5);
      w.sweep();
    }
    expect(w.record.free).toBe(true);
    const promised = TROJANS.chain.reduce((sum, stage) => sum + stage.reward, 0);
    // Hunters who caught up on the way were shot down with the rest, and paid for.
    const bounties = w.kills
      .filter((enemy) => enemy.bounty.startsWith('hunter:'))
      .reduce((sum, enemy) => sum + (NAMED_HUNTERS[enemy.bounty.slice(7)]?.bounty ?? HEAT_HUNTER_BOUNTY), 0);
    expect(w.wallet.credits).toBe(promised - TROJANS.chain[0]!.reward + bounties);
    // By the end the gang wants this pilot badly.
    expect(w.story.heat).toBeGreaterThanOrEqual(HUNTED);
  });
});

describe('hunters, raids and defences as they are flown', () => {
  it('a named hunter finds the pilot in open space, says so, and pays when brought down', () => {
    const story = at(3).story;
    story.hunters = ['harrow'];
    const w = world(story);
    w.flags.nearPort = true;
    w.tick(2);
    expect(w.combat.enemies).toHaveLength(0);
    w.flags.nearPort = false;
    w.tick(0.5);
    expect(w.combat.enemies).toHaveLength(1);
    const hunter = w.combat.enemies[0]!;
    expect(hunter.name).toBe('Cass Harrow');
    expect(hunter.boss).toBe(true);
    // Astern of the pilot: a tail, not a roadblock.
    expect(hunter.position.z).toBeGreaterThan(w.pilot.z);
    expect(w.said.at(-1)).toMatch(/^Cass Harrow: /);
    expect(w.news.at(-1)).toMatch(/on your tail/);
    w.combat.debugDestroy(hunter);
    expect(w.wallet.credits).toBe(NAMED_HUNTERS.harrow!.bounty);
    expect(w.story.huntersDown).toEqual(['harrow']);
    // No other comes straight after.
    w.story.heat = 90;
    w.tick(5);
    expect(w.combat.enemies).toHaveLength(0);
  });

  it('a hunter shaken off comes again; heat brings the nameless ones, with a wingman when it is high', () => {
    const story = at(0).story;
    story.heat = 90;
    const w = world(story);
    w.tick(0.5);
    expect(w.combat.enemies).toHaveLength(2);
    expect(w.combat.enemies[0]!.name).toMatch(/^Hunter /);
    // Shaken off: docked, say.
    w.combat.clear();
    w.run.reset();
    w.clock.playTime += hunterGap(90) + 1;
    w.story.heat = 90;
    w.tick(0.5);
    expect(w.combat.enemies.length).toBeGreaterThan(0);
  });

  it('docking cools the pilot off, and a hold of their own does it best', () => {
    const story = at(2).story;
    story.heat = 60;
    const w = world(story);
    w.run.docked('meridia-orbital');
    expect(w.story.heat).toBe(60 - COOL_AT_PORT);
    w.run.docked(TROJANS.hold.id);
    expect(w.story.heat).toBe(60 - COOL_AT_PORT - COOL_AT_HOLD);
    // A rock not yet built on is only a rock.
    const early = world(at(1, 1).story);
    early.story.heat = 60;
    early.run.docked(TROJANS.hold.id);
    expect(early.story.heat).toBe(60 - COOL_AT_PORT);
  });

  it('heat can be bought off, at a price', () => {
    const story = at(0).story;
    story.heat = 60;
    const w = world(story);
    expect(w.run.payOff()).toBe(false);
    w.wallet.credits = 5000;
    expect(w.run.payOff()).toBe(true);
    expect(w.story.heat).toBe(0);
    expect(w.wallet.credits).toBe(5000 - payOffPrice(60));
    expect(w.run.payOff()).toBe(false);
  });

  it('a raid is told to the pilot wherever they are, fought in the sector, and pays when broken', () => {
    const story = cleanStory({ joined: true, sectors: { trojans: { free: true, raidAt: 10 } } });
    const w = world(story);
    w.tick(12);
    expect(w.record.raid).toBeGreaterThan(0);
    expect(w.said.at(-1)).toMatch(/Raiders are in the Tempest Trojans/);
    expect(w.run.objective()!.urgent).toBe(true);
    expect(w.run.targets()[0]!.label).toMatch(/^Raid · \d:\d\d$/);
    // Nothing to fight until the pilot gets there.
    expect(w.combat.enemies).toHaveLength(0);
    w.go(sectorCentre(TROJANS), 1000);
    w.tick(0.5);
    const size = raidSize(w.record.raidStrength, 0);
    expect(w.combat.enemies).toHaveLength(size);
    // Some shot down, the rest lost sight of: only the rest come back.
    w.combat.debugDestroy(w.combat.enemies[0]!);
    w.combat.clear();
    w.tick(0.5);
    expect(w.combat.enemies).toHaveLength(size - 1);
    w.sweep();
    expect(w.record.raid).toBe(0);
    expect(w.record.free).toBe(true);
    expect(w.wallet.credits).toBeGreaterThanOrEqual(800);
    expect(w.said.at(-1)).toMatch(/Raid broken/);
    expect(w.record.raidAt).toBeGreaterThan(w.clock.playTime);
  });

  it('a raid nobody answers takes the sector back, and the pilot is told', () => {
    const story = cleanStory({ joined: true, sectors: { trojans: { free: true, raidAt: 5 } } });
    const w = world(story);
    w.tick(6 + RAID_WINDOW[0]! + 1);
    expect(w.record.free).toBe(false);
    expect(w.said.at(-1)).toMatch(/have fallen/);
    expect(w.run.objective()!.title).toBe('Break the Tallyman');
    expect(w.run.quiet(sectorCentre(TROJANS))).toBe(false);
  });

  it('defences are bought in order with credits, and a fortress ends a raid under way', () => {
    const story = cleanStory({ joined: true, sectors: { trojans: { free: true, raid: 200, raidStrength: 2 } } });
    const w = world(story);
    expect(w.run.buyDefence(TROJANS.id)).toBe(false);
    w.wallet.credits = 8000 + 20_000 + 45_000;
    expect(w.run.buyDefence(TROJANS.id)).toBe(true);
    expect(w.record.defence).toBe(1);
    expect(w.record.raid).toBe(200);
    expect(w.run.buyDefence(TROJANS.id)).toBe(true);
    expect(w.run.buyDefence(TROJANS.id)).toBe(true);
    expect(w.record.defence).toBe(3);
    expect(w.record.raid).toBe(0);
    expect(w.wallet.credits).toBe(0);
    expect(w.run.buyDefence(TROJANS.id)).toBe(false);
    // Not for a sector still held.
    const held = world(at(2).story);
    held.wallet.credits = 99_999;
    expect(held.run.buyDefence(TROJANS.id)).toBe(false);
  });

  it('shooting the gang\'s ships on their own ground is noticed', () => {
    const w = world(at(0).story);
    w.go(sectorCentre(TROJANS), 500);
    const wing = w.combat.spawnWing('pirate', w.pilot.clone().add(new Vector3(0, 0, -800)), 0, w.pilot, { count: 2 });
    for (const enemy of wing) w.combat.debugDestroy(enemy);
    expect(w.story.heat).toBe(4);
    // Elsewhere, pirates are only pirates.
    w.go(stationPosition(STATIONS[0]!), 30_000);
    for (const enemy of w.combat.spawnWing('pirate', w.pilot.clone().add(new Vector3(0, 0, -800)), 0, w.pilot, { count: 2 })) w.combat.debugDestroy(enemy);
    expect(w.story.heat).toBe(4);
  });
});
