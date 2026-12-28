import { describe, expect, it } from 'vitest';
import { DEFAULT_SHIP, MAX_UPGRADE, noUpgrades, partById, PARTS, SLOTS, UPGRADES } from '../src/ship/parts';
import { navPointById, navPoints, RACES, STATIONS, stationById } from '../src/world/data';
import { COMMODITIES } from '../src/systems/economy';
import { generateBoard } from '../src/systems/missions';
import {
  AIM_CONE,
  clearSave,
  DEFAULT_SETTINGS,
  defaultSave,
  loadSave,
  MAX_MISSILES,
  sanitizeSave,
  SAVE_KEY,
  SAVE_VERSION,
  STARTING_MISSILES,
  writeSave,
  type KeyValueStore,
  type SaveData,
} from '../src/systems/save';
import { FACTION_IDS } from '../src/systems/factions';

class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

const brokenStore: KeyValueStore = {
  getItem() {
    throw new Error('SecurityError');
  },
  setItem() {
    throw new Error('QuotaExceededError');
  },
  removeItem() {
    throw new Error('SecurityError');
  },
};

const commodityIds = new Set(COMMODITIES.map((c) => c.id));
const partIds = new Set(PARTS.map((p) => p.id));

/** Everything the rest of the game assumes about a save, whatever it was built from. */
function expectValid(save: SaveData): void {
  expect(save.version).toBe(SAVE_VERSION);
  expect(Number.isInteger(save.credits)).toBe(true);
  expect(save.credits).toBeGreaterThanOrEqual(0);
  expect(save.credits).toBeLessThanOrEqual(1e9);

  for (const slot of SLOTS) expect(partById(save.ship[slot]).slot).toBe(slot);
  for (const key of ['primary', 'secondary', 'glow'] as const) {
    expect(Number.isInteger(save.ship[key])).toBe(true);
    expect(save.ship[key]).toBeGreaterThanOrEqual(0);
    expect(save.ship[key]).toBeLessThanOrEqual(0xffffff);
  }
  expect(new Set(save.ownedParts).size).toBe(save.ownedParts.length);
  for (const id of save.ownedParts) expect(partIds.has(id)).toBe(true);
  for (const part of PARTS.filter((p) => p.price === 0)) expect(save.ownedParts).toContain(part.id);

  expect(Object.keys(save.upgrades).sort()).toEqual(UPGRADES.map((u) => u.id).sort());
  for (const level of Object.values(save.upgrades)) {
    expect(Number.isInteger(level)).toBe(true);
    expect(level).toBeGreaterThanOrEqual(0);
    expect(level).toBeLessThanOrEqual(MAX_UPGRADE);
  }

  expect(Object.getPrototypeOf(save.cargo)).toBe(Object.prototype);
  for (const [id, quantity] of Object.entries(save.cargo)) {
    expect(commodityIds.has(id)).toBe(true);
    expect(Number.isInteger(quantity)).toBe(true);
    expect(quantity).toBeGreaterThan(0);
  }

  expect(Number.isInteger(save.missiles)).toBe(true);
  expect(save.missiles).toBeGreaterThanOrEqual(0);
  expect(save.missiles).toBeLessThanOrEqual(MAX_MISSILES);
  expect(save.hull).toBeGreaterThan(0);
  expect(save.hull).toBeLessThanOrEqual(1);

  expect(new Set(save.discovered).size).toBe(save.discovered.length);
  for (const id of save.discovered) expect(navPointById(id)).toBeDefined();
  expect(STATIONS.some((s) => s.id === save.station)).toBe(true);

  expect(save.missions.length).toBeLessThanOrEqual(3);
  for (const mission of save.missions) {
    expect(navPointById(mission.target)).toBeDefined();
    expect(STATIONS.some((s) => s.id === mission.from)).toBe(true);
    expect(mission.reward).toBeGreaterThanOrEqual(0);
    expect(mission.cargo).toBeGreaterThanOrEqual(0);
    expect(mission.timeLeft).toBeGreaterThanOrEqual(0);
  }
  expect(save.taken.length).toBeLessThanOrEqual(60);
  expect(save.taken.every((id) => typeof id === 'string')).toBe(true);
  expect(save.missionsDone).toBeGreaterThanOrEqual(0);
  expect(save.kills).toBeGreaterThanOrEqual(0);
  expect(Object.keys(save.killsBy).sort()).toEqual([...FACTION_IDS].sort());
  for (const faction of FACTION_IDS) {
    expect(Number.isInteger(save.killsBy[faction]), faction).toBe(true);
    expect(save.killsBy[faction], faction).toBeGreaterThanOrEqual(0);
  }
  expect(save.met.every((id) => FACTION_IDS.includes(id))).toBe(true);
  expect(new Set(save.met).size).toBe(save.met.length);
  expect(save.playTime).toBeGreaterThanOrEqual(0);
  expect(Number.isFinite(save.playTime)).toBe(true);
  for (const time of Object.values(save.raceBest)) {
    expect(Number.isFinite(time)).toBe(true);
    expect(time).toBeGreaterThan(0);
  }
  expect(typeof save.tutorial).toBe('boolean');

  const s = save.settings;
  expect(['touch', 'tilt']).toContain(s.control);
  expect(['auto', 'low', 'medium', 'high']).toContain(s.quality);
  expect(typeof s.invertY).toBe('boolean');
  expect(typeof s.assist).toBe('boolean');
  expect(typeof s.rollButtons).toBe('boolean');
  expect(s.sensitivity).toBeGreaterThanOrEqual(0.5);
  expect(s.sensitivity).toBeLessThanOrEqual(1.5);
  for (const volume of [s.sfx, s.music]) {
    expect(volume).toBeGreaterThanOrEqual(0);
    expect(volume).toBeLessThanOrEqual(1);
  }
  expect([0, 1, 2]).toContain(s.camera);
  expect(['minimal', 'full']).toContain(s.hud);
  expect(typeof s.muted).toBe('boolean');
  // Must survive storage unchanged.
  expect(JSON.parse(JSON.stringify(save))).toEqual(save);
}

/** A mid-game save with something in every field. */
function richSave(): SaveData {
  const save = defaultSave();
  const station = stationById('dustport');
  save.credits = 48_250;
  save.ownedParts.push('ion', 'hauler', 'bubble');
  save.ship = { ...DEFAULT_SHIP, engines: 'ion', body: 'hauler', nose: 'bubble', primary: 0x2c58b0, glow: 0xb070ff };
  save.upgrades = { engine: 3, shield: 2, hull: 1, weapon: 5, cargo: 4, cruise: 0, mining: 1 };
  save.cargo = { ore: 7, luxuries: 2 };
  save.missiles = 6;
  save.hull = 0.62;
  save.discovered.push('tempest', 'skydock', 'obelisk', 'shards-a');
  save.station = station.id;
  save.missions = generateBoard(station, 3, new Set()).slice(0, 3);
  save.taken = save.missions.map((m) => m.id);
  save.missionsDone = 12;
  save.raceBest = { 'meridia-circuit': 41.25 };
  save.kills = 9;
  save.killsBy = { pirate: 4, quillid: 3, dreth: 1, nacre: 1 };
  save.met = ['pirate', 'quillid', 'nacre'];
  save.playTime = 5432.1;
  save.tutorial = true;
  save.settings = { control: 'tilt', invertY: true, sensitivity: 1.3, assist: false, rollButtons: true, voice: false, quality: 'high', sfx: 0.4, music: 0, camera: 2, hud: 'full', muted: true, aimHelp: 'strong', leftHanded: true, autoFire: false, frameRate: 'saver', layout: { fire: { x: -0.1, y: -0.05, scale: 1.3 }, throttle: { x: 0.03, y: 0, scale: 0.9 } } };
  return save;
}

describe('defaultSave', () => {
  it('is a valid save', () => {
    expectValid(defaultSave());
  });

  it('starts a new pilot at Meridia Orbital with a little money and a full rack', () => {
    const save = defaultSave();
    expect(save.station).toBe('meridia-orbital');
    expect(save.credits).toBeGreaterThan(0);
    expect(save.missiles).toBe(STARTING_MISSILES);
    expect(STARTING_MISSILES).toBeLessThanOrEqual(MAX_MISSILES);
    expect(save.hull).toBe(1);
    expect(save.missions).toEqual([]);
    expect(save.cargo).toEqual({});
    expect(save.upgrades).toEqual(noUpgrades());
    expect(save.ship).toEqual(DEFAULT_SHIP);
    expect(save.discovered).toContain(save.station);
    expect(save.settings).toEqual(DEFAULT_SETTINGS);
    expect(save.tutorial).toBe(false);
  });

  it('returns independent copies', () => {
    const a = defaultSave();
    a.credits = 0;
    a.ship.nose = 'hammer';
    a.ownedParts.push('ion');
    a.cargo.ore = 5;
    a.discovered.push('nyx');
    a.settings.control = 'tilt';
    a.upgrades.engine = 5;
    const b = defaultSave();
    expect(b.credits).toBeGreaterThan(0);
    expect(b.ship).toEqual(DEFAULT_SHIP);
    expect(b.ownedParts).not.toContain('ion');
    expect(b.cargo).toEqual({});
    expect(b.discovered).not.toContain('nyx');
    expect(b.settings).toEqual(DEFAULT_SETTINGS);
    expect(b.upgrades).toEqual(noUpgrades());
    expect(DEFAULT_SHIP.nose).toBe('dart');
  });
});

describe('sanitizeSave', () => {
  it('round-trips a fresh save', () => {
    expect(sanitizeSave(defaultSave())).toEqual(defaultSave());
    expect(sanitizeSave(JSON.parse(JSON.stringify(defaultSave())))).toEqual(defaultSave());
  });

  it('round-trips a mid-game save through JSON without losing anything', () => {
    const save = richSave();
    expectValid(save);
    const restored = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(restored).toEqual(save);
    expect(sanitizeSave(restored)).toEqual(restored);
  });

  it('returns a fresh default for anything that is not an object', () => {
    for (const junk of [null, undefined, 0, 42, NaN, 'save', '', true, false, Symbol('x'), () => 1]) {
      expect(sanitizeSave(junk)).toEqual(defaultSave());
    }
  });

  it('survives structurally wrong input', () => {
    const garbage: unknown[] = [
      [],
      [1, 2, 3],
      {},
      { credits: 'lots', ship: 'fast', ownedParts: 'all', upgrades: 7, cargo: 'full', missions: 'none', settings: 'x', raceBest: 'quick', discovered: 5, taken: {} },
      { credits: null, ship: null, ownedParts: null, upgrades: null, cargo: null, missions: null, settings: null, raceBest: null, discovered: null, taken: null, station: null },
      { ship: [], ownedParts: {}, upgrades: [], cargo: [], missions: {}, settings: [], raceBest: [], discovered: {}, taken: 'abc' },
      { ownedParts: [1, null, {}, ['delta'], 'ion', 'ion', 'nonsense'], discovered: [null, 3, 'nyx', 'atlantis'], taken: [5, 'x'.repeat(500), 'ok'] },
      { missions: [null, 4, 'm', {}, { id: 'x', kind: 'heist', target: 'nyx', from: 'dustport' }, { id: 'y', kind: 'survey', target: 'nowhere', from: 'dustport' }] },
      { version: 999, extra: { deeply: { nested: [1, 2, 3] } }, credits: -1e30, hull: -5, missiles: 1e9, playTime: -1, kills: -4, missionsDone: 2.7 },
      { credits: Infinity, hull: Infinity, missiles: -Infinity, playTime: NaN, kills: NaN, settings: { sensitivity: NaN, sfx: Infinity, music: -3, camera: 99, quality: 'ultra', control: 'mind' } },
      { cargo: { ore: -4, water: 2.9, food: 1e9, unobtainium: 5, fuel: 'x', alloys: NaN } },
      { killsBy: 'many', met: 'everyone' },
      { killsBy: { pirate: -3, quillid: 2.6, dreth: NaN, nacre: '9', vogons: 4 }, met: ['nacre', 'nacre', 'vogons', 7, null, 'pirate'] },
      { upgrades: { engine: 99, shield: -3, hull: 2.6, weapon: 'max', cargo: NaN, cruise: Infinity, warp: 5 } },
      { raceBest: { 'meridia-circuit': 0.001, 'shard-slalom': 'fast', 'ringfall-run': NaN, 'made-up': 30, constructor: 12 } },
    ];
    for (const raw of garbage) expectValid(sanitizeSave(raw));
  });

  it('counts every kill in an older save as a pirate, since that is all there was', () => {
    const old = sanitizeSave({ kills: 14 });
    expect(old.killsBy).toEqual({ pirate: 14, quillid: 0, dreth: 0, nacre: 0 });
    expect(old.met).toEqual([]);
    const current = sanitizeSave({ kills: 14, killsBy: { pirate: 2, nacre: 5 }, met: ['nacre', 'nacre', 'dreth', 'nobody'] });
    expect(current.killsBy).toEqual({ pirate: 2, quillid: 0, dreth: 0, nacre: 5 });
    expect(current.met).toEqual(['nacre', 'dreth']);
  });

  it('clamps and rounds credits', () => {
    const fallback = defaultSave().credits;
    expect(sanitizeSave({ credits: -500 }).credits).toBe(0);
    expect(sanitizeSave({ credits: 1e15 }).credits).toBe(1e9);
    expect(sanitizeSave({ credits: 1234.6 }).credits).toBe(1235);
    expect(sanitizeSave({ credits: NaN }).credits).toBe(fallback);
    expect(sanitizeSave({ credits: Infinity }).credits).toBe(fallback);
    expect(sanitizeSave({ credits: '5000' }).credits).toBe(fallback);
    expect(sanitizeSave({ credits: 0 }).credits).toBe(0);
  });

  it('drops unknown parts and never loses the free ones', () => {
    const save = sanitizeSave({ ownedParts: ['ion', 'ion', 'plasma-cannon', 7] });
    expect(save.ownedParts.filter((id) => id === 'ion')).toHaveLength(1);
    expect(save.ownedParts).not.toContain('plasma-cannon');
    for (const part of PARTS.filter((p) => p.price === 0)) expect(save.ownedParts).toContain(part.id);
  });

  it('will not let a ship fly a part its pilot does not own', () => {
    const save = sanitizeSave({ ship: { ...DEFAULT_SHIP, engines: 'ion', nose: 'hammer' }, ownedParts: ['hammer'] });
    expect(save.ship.nose).toBe('hammer');
    expect(save.ship.engines).toBe(DEFAULT_SHIP.engines);
  });

  // Regression: unowned parts fall back to the starter ship's, which are paid parts, so
  // every save has to own those for the "only fly what you own" rule to hold.
  it('always ends with every fitted part owned', () => {
    for (const raw of [{}, defaultSave(), { ship: { wings: 'xfoil', tail: 'twinfin' } }, { ownedParts: ['ion'] }]) {
      const save = sanitizeSave(raw);
      for (const slot of SLOTS) expect(save.ownedParts, slot).toContain(save.ship[slot]);
    }
  });

  it('falls back to default parts for unknown or misplaced ship parts', () => {
    const save = sanitizeSave({ ship: { nose: 'delta', body: 'tardis', wings: 5, primary: 0x112233 } });
    expect(save.ship.nose).toBe(DEFAULT_SHIP.nose);
    expect(save.ship.body).toBe(DEFAULT_SHIP.body);
    expect(save.ship.wings).toBe(DEFAULT_SHIP.wings);
    expect(save.ship.primary).toBe(0x112233);
  });

  it('clamps upgrade levels', () => {
    const save = sanitizeSave({ upgrades: { engine: 99, shield: -3, hull: 2.6, weapon: 'max', cargo: 4 } });
    expect(save.upgrades).toEqual({ engine: MAX_UPGRADE, shield: 0, hull: 3, weapon: 0, cargo: 4, cruise: 0, mining: 0 });
  });

  it('keeps only real, positive, whole cargo', () => {
    const save = sanitizeSave({ cargo: { ore: 4, water: 2.9, food: -1, fuel: 0, luxuries: 5000, spice: 3 } });
    expect(save.cargo).toEqual({ ore: 4, water: 2, luxuries: 999 });
  });

  it('clamps missiles and hull', () => {
    expect(sanitizeSave({ missiles: 500 }).missiles).toBe(MAX_MISSILES);
    expect(sanitizeSave({ missiles: -2 }).missiles).toBe(0);
    expect(sanitizeSave({ missiles: 2.4 }).missiles).toBe(2);
    expect(sanitizeSave({ hull: 0 }).hull).toBeGreaterThan(0);
    expect(sanitizeSave({ hull: 7 }).hull).toBe(1);
    expect(sanitizeSave({ hull: 0.4 }).hull).toBe(0.4);
    expect(sanitizeSave({ hull: 'ok' }).hull).toBe(1);
  });

  it('keeps only real places in the discovery log and the respawn point', () => {
    const save = sanitizeSave({ discovered: ['nyx', 'nyx', 'atlantis', 12, 'obelisk'], station: 'deep-space-nine' });
    expect(save.discovered).toContain('nyx');
    expect(save.discovered).toContain('obelisk');
    expect(save.discovered).not.toContain('atlantis');
    expect(save.discovered.filter((id) => id === 'nyx')).toHaveLength(1);
    for (const id of defaultSave().discovered) expect(save.discovered).toContain(id);
    expect(save.station).toBe('meridia-orbital');
    expect(sanitizeSave({ station: 'coldharbor' }).station).toBe('coldharbor');
  });

  it('filters contracts and caps how many can be active', () => {
    const board = [...generateBoard(stationById('anvil'), 1, new Set()), ...generateBoard(stationById('skydock'), 1, new Set())];
    const save = sanitizeSave({ missions: [null, { kind: 'delivery' }, ...board] });
    expect(save.missions).toHaveLength(3);
    expect(save.missions).toEqual(board.slice(0, 3));
  });

  it('bounds the list of taken contract ids', () => {
    const ids = Array.from({ length: 200 }, (_, i) => `anvil:${i}:0`);
    const save = sanitizeSave({ taken: [...ids, 'x'.repeat(81), 9, ids[0]] });
    expect(save.taken).toHaveLength(60);
    expect(save.taken[59]).toBe(ids[199]);
    expect(new Set(save.taken).size).toBe(60);
  });

  it('keeps best times only for real races and plausible times', () => {
    const save = sanitizeSave({ raceBest: { 'meridia-circuit': 44.5, 'shard-slalom': NaN, 'ringfall-run': 'x', 'made-up': 30, __proto__: 5 } });
    expect(save.raceBest).toEqual({ 'meridia-circuit': 44.5 });
    expect(sanitizeSave({ raceBest: { 'meridia-circuit': -4 } }).raceBest['meridia-circuit']).toBeGreaterThan(0);
    expect(sanitizeSave({ raceBest: { 'meridia-circuit': 1e12 } }).raceBest['meridia-circuit']).toBeLessThanOrEqual(36_000);
    for (const race of RACES) expect(navPointById(race.id)?.type).toBe('race');
  });

  it('sanitises every setting independently', () => {
    const s = sanitizeSave({ settings: { control: 'tilt', invertY: 'yes', sensitivity: 9, assist: false, rollButtons: 1, quality: 'low', sfx: -1, music: 0.25, camera: 1.6, hud: 'full', muted: 'no' } }).settings;
    expect(s).toEqual({ control: 'tilt', invertY: false, sensitivity: 1.5, assist: false, rollButtons: false, voice: true, quality: 'low', sfx: 0, music: 0.25, camera: 2, hud: 'full', muted: false, aimHelp: 'normal', leftHanded: false, autoFire: true, frameRate: 'full', layout: {} });
    // A save from before these settings existed gets the defaults: minimal display, sound on.
    const old = sanitizeSave({ settings: { control: 'tilt', sfx: 0.3 } }).settings;
    expect(old.hud).toBe('minimal');
    expect(old.muted).toBe(false);
    expect(sanitizeSave({ settings: { hud: 'everything', muted: true } }).settings).toMatchObject({ hud: 'minimal', muted: true });
    // Aim help, handedness and frame rate: kept when valid, defaulted when missing or junk.
    expect(old).toMatchObject({ aimHelp: 'normal', leftHanded: false, frameRate: 'full' });
    expect(sanitizeSave({ settings: { aimHelp: 'off', leftHanded: true, frameRate: 'saver' } }).settings).toMatchObject({ aimHelp: 'off', leftHanded: true, frameRate: 'saver' });
    expect(sanitizeSave({ settings: { aimHelp: 'strong' } }).settings.aimHelp).toBe('strong');
    expect(sanitizeSave({ settings: { aimHelp: 'aimbot', leftHanded: 'yes', frameRate: 240 } }).settings).toMatchObject({ aimHelp: 'normal', leftHanded: false, frameRate: 'full' });
    // Guns that fire by themselves with the phone upright: on unless switched off.
    expect(old.autoFire).toBe(true);
    expect(sanitizeSave({ settings: { autoFire: false } }).settings.autoFire).toBe(false);
    expect(sanitizeSave({ settings: { autoFire: 'always' } }).settings.autoFire).toBe(true);
    // The ship's voice: on unless switched off.
    expect(old.voice).toBe(true);
    expect(sanitizeSave({ settings: { voice: false } }).settings.voice).toBe(false);
    expect(sanitizeSave({ settings: { voice: 'loud' } }).settings.voice).toBe(true);
    expect(AIM_CONE.off).toBe(0);
    expect(AIM_CONE.strong).toBeGreaterThan(AIM_CONE.normal);
    expect(AIM_CONE.strong).toBeLessThan(0.35);
    expect(sanitizeSave({ settings: { control: 'joystick', quality: 'ultra', camera: -4, sensitivity: 0.1 } }).settings).toEqual({ ...DEFAULT_SETTINGS, sensitivity: 0.5 });
  });

  it('always stamps the current version and ignores unknown fields', () => {
    const save = sanitizeSave({ version: 0, cheats: true, credits: 10 }) as SaveData & { cheats?: boolean };
    expect(save.version).toBe(SAVE_VERSION);
    expect(save.cheats).toBeUndefined();
    expect(save.credits).toBe(10);
  });

  it('is immune to prototype-pollution payloads', () => {
    const payload = '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"cargo":{"__proto__":{"ore":50}},"upgrades":{"__proto__":{"engine":5}},"settings":{"__proto__":{"control":"tilt"}},"ship":{"__proto__":{"nose":"hammer"}},"raceBest":{"__proto__":{"meridia-circuit":1}}}';
    const save = sanitizeSave(JSON.parse(payload));
    expectValid(save);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    expect((save as unknown as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(save.cargo)).toEqual([]);
    expect(Object.keys(save.raceBest)).toEqual([]);
    expect(save.upgrades).toEqual(noUpgrades());
    expect(save.settings.control).toBe('touch');
    expect(save.ship.nose).toBe(DEFAULT_SHIP.nose);
  });

  it('does not share state with its input or with other saves', () => {
    const raw = JSON.parse(JSON.stringify(richSave())) as SaveData;
    const save = sanitizeSave(raw);
    save.cargo.ore = 999;
    save.ownedParts.push('quad');
    save.missions[0]!.reward = 1;
    save.settings.sfx = 0;
    save.ship.nose = 'dart';
    expect(raw).toEqual(JSON.parse(JSON.stringify(richSave())));
    expect(sanitizeSave({}).ownedParts).not.toContain('quad');
  });

  it('accepts every nav point as a discovery', () => {
    const all = navPoints().map((p) => p.id);
    expect(sanitizeSave({ discovered: all }).discovered.sort()).toEqual([...all].sort());
  });
});

describe('loadSave / writeSave / clearSave', () => {
  it('starts fresh when nothing is stored', () => {
    const result = loadSave(new MemoryStore());
    expect(result.existed).toBe(false);
    expect(result.save).toEqual(defaultSave());
  });

  it('writes under the save key and loads the same data back', () => {
    const store = new MemoryStore();
    const save = richSave();
    expect(writeSave(store, save)).toBe(true);
    expect([...store.data.keys()]).toEqual([SAVE_KEY]);
    const loaded = loadSave(store);
    expect(loaded.existed).toBe(true);
    expect(loaded.save).toEqual(save);
    expect(loaded.save).not.toBe(save);
  });

  it('recovers from corrupt JSON by starting fresh', () => {
    for (const text of ['{not json', '{"credits": 12', 'undefined', '\u0000\u0001', '[1,2', '{"credits":}']) {
      const store = new MemoryStore();
      store.setItem(SAVE_KEY, text);
      const result = loadSave(store);
      expect(result.existed).toBe(false);
      expect(result.save).toEqual(defaultSave());
    }
  });

  it('repairs valid JSON holding a damaged save', () => {
    const store = new MemoryStore();
    store.setItem(SAVE_KEY, JSON.stringify({ credits: 777, station: 'nowhere', ship: { engines: 'flux' }, cargo: { ore: -1 } }));
    const result = loadSave(store);
    expect(result.existed).toBe(true);
    expect(result.save.credits).toBe(777);
    expectValid(result.save);
    for (const text of ['null', '5', '"hello"', '[]', 'true']) {
      store.setItem(SAVE_KEY, text);
      expectValid(loadSave(store).save);
    }
  });

  it('copes with storage being unavailable or throwing', () => {
    expect(loadSave(null)).toEqual({ save: defaultSave(), existed: false });
    expect(loadSave(brokenStore)).toEqual({ save: defaultSave(), existed: false });
    expect(writeSave(null, defaultSave())).toBe(false);
    expect(writeSave(brokenStore, defaultSave())).toBe(false);
    expect(() => clearSave(null)).not.toThrow();
    expect(() => clearSave(brokenStore)).not.toThrow();
  });

  it('clearSave() removes only the save', () => {
    const store = new MemoryStore();
    store.setItem('other-app', 'keep me');
    writeSave(store, defaultSave());
    clearSave(store);
    expect(store.getItem(SAVE_KEY)).toBeNull();
    expect(store.getItem('other-app')).toBe('keep me');
    expect(loadSave(store).existed).toBe(false);
  });

  it('stores a compact save that fits comfortably in localStorage', () => {
    const store = new MemoryStore();
    const save = richSave();
    save.discovered = navPoints().map((p) => p.id);
    save.ownedParts = PARTS.map((p) => p.id);
    save.taken = Array.from({ length: 60 }, (_, i) => `meridia-orbital:${1000 + i}:4`);
    writeSave(store, save);
    expect(store.getItem(SAVE_KEY)!.length).toBeLessThan(20_000);
  });
});
