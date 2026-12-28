import { isWeaponId, type WeaponId } from '../ship/weapons';
import type { QualityLevel } from '../engine/quality';
import { cleanShipName } from '../ship/livery';
import { DEFAULT_SHIP, MAX_UPGRADE, noUpgrades, PARTS, SLOTS, UPGRADES, validConfig, type ShipConfig, type Upgrades } from '../ship/parts';
import { navPoints, RACES, STATIONS } from '../world/data';
import { COMMODITIES, PRESSURE_LIMIT, pressureKey } from './economy';
import { sanitizeMission, type Mission } from './missions';
import { FACTION_IDS, type FactionId } from './factions';
import { BOSS_FACTIONS, type BossFaction } from './bosses';
import { cleanGhost, type GhostRun } from './ghost';
import { cleanHangar, type StoredShip } from './hangar';
import { cleanLayout, type ControlLayout } from './layout';
import { cleanSchool, freshSchool, type SchoolRecord } from './school';
import { cleanStory, freshStory, openHolds, type StoryRecord } from './story';

/**
 * Persistent player progress. Everything is plain JSON in localStorage (which
 * maps to on-device storage in the App Store WKWebView build too). Loading is
 * defensive: a corrupt, tampered or older-version save can never crash the
 * game — unknown values fall back to sane defaults field by field.
 */

export const SAVE_KEY = 'vg18.save';
export const SAVE_VERSION = 1;

export interface Settings {
  control: 'touch' | 'tilt';
  invertY: boolean;
  /** Steering sensitivity multiplier, 0.5 – 1.5. */
  sensitivity: number;
  /** Flight assist on = arcade handling, off = Newtonian. */
  assist: boolean;
  rollButtons: boolean;
  /** The ship's computer speaks its warnings. */
  voice: boolean;
  quality: QualityLevel;
  sfx: number;
  music: number;
  /** Camera mode index, restored on launch. */
  camera: number;
  /** Minimal shows only what matters right now; full keeps every readout up. */
  hud: 'minimal' | 'full';
  muted: boolean;
  /** How far off the nose a shot is still pulled onto the target. */
  aimHelp: AimHelp;
  /** Mirrors the touch controls: steering on the right, buttons on the left. */
  leftHanded: boolean;
  /** With the phone upright, the guns open up by themselves when the nose is on a hostile. */
  autoFire: boolean;
  /** Where the pilot has moved the touch controls to, and how big they made them. Empty means as designed. */
  layout: ControlLayout;
  /** 'saver' halves the frame rate to spare the battery. */
  frameRate: 'full' | 'saver';
}

export type AimHelp = 'off' | 'normal' | 'strong';

/** Half-angle of the aim-help cone in radians, per setting. */
export const AIM_CONE: Readonly<Record<AimHelp, number>> = { off: 0, normal: 0.13, strong: 0.24 };

export interface SaveData {
  version: number;
  credits: number;
  ship: ShipConfig;
  /** What the pilot calls the ship; empty until they name it. */
  shipName: string;
  /** The pilot's other ships, each kept at a station. The one being flown is not among them. */
  hangar: StoredShip[];
  ownedParts: string[];
  /** The guns fitted, and those bought. */
  weapon: WeaponId;
  ownedWeapons: WeaponId[];
  upgrades: Upgrades;
  cargo: Record<string, number>;
  missiles: number;
  /** Hull damage carried between sessions, as a 0–1 fraction of max hull. */
  hull: number;
  discovered: string[];
  /** Last station docked at: the respawn point. */
  station: string;
  missions: Mission[];
  /** Contract ids already accepted this market day, so they don't reappear on boards. */
  taken: string[];
  missionsDone: number;
  raceBest: Record<string, number>;
  /** The pilot's best run on each course, to race against. */
  raceGhost: Record<string, GhostRun>;
  kills: number;
  /** Kills by faction, for the record and for what comes of it later. */
  killsBy: Record<FactionId, number>;
  /** Factions already met, so each is introduced once. */
  met: FactionId[];
  /** How well each station knows the pilot, 0–100 by station id. */
  standing: Record<string, number>;
  /** Wanted pirates brought down, by their place on the list. */
  wantedTaken: number[];
  /** Pirate carriers destroyed. */
  carriersDown: number;
  /** Bounty contracts collected on each faction's named leaders: enough of one faction's brings out its boss. */
  marksDown: Record<FactionId, number>;
  /** Each alien faction's great ships destroyed. */
  bossesDown: Record<BossFaction, number>;
  /** Prices the pilot's own trading has moved: net units sold lately, by station and commodity. */
  pressure: Record<string, number>;
  /** Seconds of flight time; drives market drift and mission refresh. */
  playTime: number;
  tutorial: boolean;
  /** Flight school: which lesson the pilot is on. */
  school: SchoolRecord;
  /** The League's war for the lanes: sectors won, holds built, and how badly the gangs want the pilot. */
  story: StoryRecord;
  settings: Settings;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  control: 'touch',
  invertY: false,
  sensitivity: 1,
  assist: true,
  rollButtons: false,
  voice: true,
  quality: 'auto',
  sfx: 0.8,
  music: 0.5,
  camera: 0,
  hud: 'minimal',
  muted: false,
  aimHelp: 'normal',
  leftHanded: false,
  autoFire: true,
  layout: {},
  frameRate: 'full',
};

export const STARTING_MISSILES = 4;
export const MAX_MISSILES = 8;

export function defaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    credits: 2500,
    ship: { ...DEFAULT_SHIP },
    shipName: '',
    hangar: [],
    // Everything free, plus whatever the starter ship is built from.
    ownedParts: [...new Set([...PARTS.filter((p) => p.price === 0).map((p) => p.id), ...SLOTS.map((slot) => DEFAULT_SHIP[slot])])],
    weapon: 'pulse',
    ownedWeapons: ['pulse'],
    upgrades: noUpgrades(),
    cargo: {},
    missiles: STARTING_MISSILES,
    hull: 1,
    discovered: ['helion', 'meridia', 'meridia-orbital'],
    station: 'meridia-orbital',
    missions: [],
    taken: [],
    missionsDone: 0,
    raceBest: {},
    raceGhost: {},
    kills: 0,
    killsBy: { pirate: 0, quillid: 0, dreth: 0, nacre: 0 },
    met: [],
    standing: {},
    wantedTaken: [],
    carriersDown: 0,
    marksDown: { pirate: 0, quillid: 0, dreth: 0, nacre: 0 },
    bossesDown: { quillid: 0, dreth: 0, nacre: 0 },
    pressure: {},
    playTime: 0,
    tutorial: false,
    school: freshSchool(),
    story: freshStory(),
    settings: { ...DEFAULT_SETTINGS, layout: {} },
  };
}

/** Minimal storage surface so tests (and private-mode Safari) can swap it out. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const num = (v: unknown, fallback: number, min = -Infinity, max = Infinity): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

function stringList(v: unknown, allowed: (id: string) => boolean): string[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<string>();
  for (const item of v) if (typeof item === 'string' && allowed(item)) out.add(item);
  return [...out];
}

/** Rebuilds a valid SaveData from arbitrary parsed JSON. */
export function sanitizeSave(raw: unknown): SaveData {
  const base = defaultSave();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;

  const partIds = new Set(PARTS.map((p) => p.id));
  const navIds = new Set(navPoints().map((p) => p.id));
  const stationIds = new Set(STATIONS.map((s) => s.id));
  const commodityIds = new Set(COMMODITIES.map((c) => c.id));

  const save: SaveData = { ...base };
  save.credits = Math.round(num(r.credits, base.credits, 0, 1e9));
  save.ship = validConfig(r.ship as Partial<ShipConfig> | undefined);
  save.shipName = cleanShipName(r.shipName);
  save.ownedParts = [...new Set([...base.ownedParts, ...stringList(r.ownedParts, (id) => partIds.has(id))])];
  save.ownedWeapons = [...new Set<WeaponId>(['pulse', ...stringList(r.ownedWeapons, isWeaponId).filter(isWeaponId)])];
  save.weapon = isWeaponId(r.weapon) && save.ownedWeapons.includes(r.weapon) ? r.weapon : 'pulse';
  // A ship can only fly parts the pilot owns.
  for (const slot of SLOTS) {
    if (!save.ownedParts.includes(save.ship[slot])) save.ship[slot] = DEFAULT_SHIP[slot];
  }

  const upgrades = noUpgrades();
  const rawUpgrades = (r.upgrades ?? {}) as Record<string, unknown>;
  for (const def of UPGRADES) upgrades[def.id] = Math.round(num(rawUpgrades[def.id], 0, 0, MAX_UPGRADE));
  save.upgrades = upgrades;

  const cargo: Record<string, number> = {};
  const rawCargo = (r.cargo ?? {}) as Record<string, unknown>;
  for (const id of commodityIds) {
    const qty = Math.floor(num(rawCargo[id], 0, 0, 999));
    if (qty > 0) cargo[id] = qty;
  }
  save.cargo = cargo;

  save.missiles = Math.round(num(r.missiles, base.missiles, 0, MAX_MISSILES));
  save.hull = num(r.hull, 1, 0.05, 1);
  save.discovered = [...new Set([...base.discovered, ...stringList(r.discovered, (id) => navIds.has(id))])];
  save.story = cleanStory(r.story);
  // A pilot may wake at a station, or at a hold of their own.
  const holds = openHolds(save.story);
  save.station = typeof r.station === 'string' && (stationIds.has(r.station) || holds.includes(r.station)) ? r.station : base.station;
  // Stored ships follow the same rules as the one being flown: owned parts, owned guns. They are kept at stations, never at a hold.
  save.hangar = cleanHangar(r.hangar, stationIds.has(save.station) ? save.station : base.station);
  for (const stored of save.hangar) {
    for (const slot of SLOTS) if (!save.ownedParts.includes(stored.ship[slot])) stored.ship[slot] = DEFAULT_SHIP[slot];
    if (!save.ownedWeapons.includes(stored.weapon)) stored.weapon = 'pulse';
  }
  save.missions = Array.isArray(r.missions)
    ? r.missions.map(sanitizeMission).filter((m): m is Mission => m !== null).slice(0, 3)
    : [];
  save.taken = stringList(r.taken, (id) => id.length <= 80).slice(-60);
  save.missionsDone = Math.round(num(r.missionsDone, 0, 0, 1e6));

  const raceBest: Record<string, number> = {};
  const rawBest = (r.raceBest ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(rawBest)) {
    const time = num(rawBest[key], NaN, 1, 36000);
    if (navIds.has(key) && Number.isFinite(time)) raceBest[key] = time;
  }
  save.raceBest = raceBest;
  const raceGhost: Record<string, GhostRun> = {};
  const rawGhost = (r.raceGhost && typeof r.raceGhost === 'object' ? r.raceGhost : {}) as Record<string, unknown>;
  for (const race of RACES) {
    const run = cleanGhost(rawGhost[race.id]);
    if (run) raceGhost[race.id] = run;
  }
  save.raceGhost = raceGhost;
  save.kills = Math.round(num(r.kills, 0, 0, 1e6));
  const rawKills = (r.killsBy ?? {}) as Record<string, unknown>;
  for (const faction of FACTION_IDS) save.killsBy[faction] = Math.round(num(rawKills[faction], 0, 0, 1e6));
  // Saves from before factions were tracked: every kill then was a pirate.
  if (r.killsBy === undefined) save.killsBy.pirate = save.kills;
  save.met = [...new Set(stringList(r.met, (id) => (FACTION_IDS as readonly string[]).includes(id)) as FactionId[])];
  const rawStanding = (r.standing ?? {}) as Record<string, unknown>;
  for (const station of STATIONS) {
    const value = num(rawStanding[station.id], 0, 0, 100);
    if (value > 0) save.standing[station.id] = value;
  }
  save.carriersDown = Math.round(num(r.carriersDown, 0, 0, 10_000));
  const rawMarks = (r.marksDown ?? {}) as Record<string, unknown>;
  for (const faction of FACTION_IDS) save.marksDown[faction] = Math.round(num(rawMarks[faction], 0, 0, 100_000));
  const rawBosses = (r.bossesDown ?? {}) as Record<string, unknown>;
  for (const faction of BOSS_FACTIONS) save.bossesDown[faction] = Math.round(num(rawBosses[faction], 0, 0, 10_000));
  if (Array.isArray(r.wantedTaken)) {
    const taken = r.wantedTaken.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < 100_000);
    save.wantedTaken = [...new Set(taken)].slice(0, 2000);
  }
  const rawPressure = (r.pressure ?? {}) as Record<string, unknown>;
  for (const station of STATIONS) {
    for (const commodity of COMMODITIES) {
      const key = pressureKey(station.id, commodity.id);
      const value = num(rawPressure[key], 0, -PRESSURE_LIMIT, PRESSURE_LIMIT);
      if (value !== 0) save.pressure[key] = value;
    }
  }
  save.playTime = num(r.playTime, 0, 0, 1e9);
  save.tutorial = bool(r.tutorial, false);
  save.school = cleanSchool(r.school, new Set(STATIONS.map((s) => s.id)));

  const s = (r.settings ?? {}) as Record<string, unknown>;
  save.settings = {
    control: s.control === 'tilt' ? 'tilt' : 'touch',
    invertY: bool(s.invertY, false),
    sensitivity: num(s.sensitivity, 1, 0.5, 1.5),
    assist: bool(s.assist, true),
    rollButtons: bool(s.rollButtons, false),
    voice: bool(s.voice, true),
    quality: s.quality === 'low' || s.quality === 'medium' || s.quality === 'high' ? s.quality : 'auto',
    sfx: num(s.sfx, DEFAULT_SETTINGS.sfx, 0, 1),
    music: num(s.music, DEFAULT_SETTINGS.music, 0, 1),
    camera: Math.round(num(s.camera, 0, 0, 2)),
    hud: s.hud === 'full' ? 'full' : 'minimal',
    muted: bool(s.muted, false),
    aimHelp: s.aimHelp === 'off' || s.aimHelp === 'strong' ? s.aimHelp : 'normal',
    leftHanded: bool(s.leftHanded, false),
    autoFire: bool(s.autoFire, true),
    layout: cleanLayout(s.layout),
    frameRate: s.frameRate === 'saver' ? 'saver' : 'full',
  };
  return save;
}

export function loadSave(store: KeyValueStore | null): { save: SaveData; existed: boolean } {
  if (!store) return { save: defaultSave(), existed: false };
  try {
    const text = store.getItem(SAVE_KEY);
    if (!text) return { save: defaultSave(), existed: false };
    return { save: sanitizeSave(JSON.parse(text)), existed: true };
  } catch {
    return { save: defaultSave(), existed: false };
  }
}

/** Returns false if the device refused the write (private mode, quota). */
export function writeSave(store: KeyValueStore | null, save: SaveData): boolean {
  if (!store) return false;
  try {
    store.setItem(SAVE_KEY, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
}

export function clearSave(store: KeyValueStore | null): void {
  try {
    store?.removeItem(SAVE_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** localStorage, or null where it is unavailable (some private-browsing modes). */
export function deviceStore(): KeyValueStore | null {
  try {
    const store = window.localStorage;
    const probe = '__vg18_probe__';
    store.setItem(probe, '1');
    store.removeItem(probe);
    return store;
  } catch {
    return null;
  }
}
