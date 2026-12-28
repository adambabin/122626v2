import { Vector3 } from 'three';
import { addStation, navPointById, type StationDef } from '../world/data';
import type { Rng } from '../engine/rng';
import { FACTIONS, TERRITORIES, territoryCentre, type FactionId } from './factions';

/**
 * The story: take back the lanes.
 *
 * Pirate gangs and the three alien powers hold the outer lanes. The League of
 * Free Stations hires the pilot, a courier, to win them back one sector at a
 * time. A sector is freed by a short chain of written missions; in the middle
 * of it the pilot takes a rock in the enemy's ground and has it made a hold
 * (a safe house). The more the gang is hurt the more it pays hunters to tail
 * the pilot. A freed sector is safe to cross, but it is raided, and falls
 * again unless the pilot comes or has paid for its defence.
 *
 * This module is the rules and the words. It keeps no state of its own: what
 * has happened lives in the save (StoryRecord), and the ships and markers in
 * space are put there by StoryRun.
 */

// ---------------------------------------------------------------------------
// The people
// ---------------------------------------------------------------------------

/** Who is on the radio. */
export const OKAFOR = 'Cmdr Okafor';
export const MAREN = 'Dov Maren';
export const VALE = 'Suri Vale';

export interface Line {
  who: string;
  text: string;
}

// ---------------------------------------------------------------------------
// Sectors and their missions
// ---------------------------------------------------------------------------

export type StageKind = 'scout' | 'hold' | 'sabotage' | 'rescue' | 'assault';

export interface Stage {
  id: string;
  kind: StageKind;
  title: string;
  /** Who asks for it. */
  by: string;
  /** What they say: shown on the League screen. */
  brief: string;
  /** The same in a breath, for the radio when it begins. */
  call: string;
  /** Parts to it: posts to listen at, tenders to burn, and so on. */
  steps: number;
  /** Credits paid when it is done. */
  reward: number;
  /** How much the gang minds. */
  heat: number;
  /** Said when it is done. */
  done: readonly Line[];
  /** A named hunter set on the pilot when it is done. */
  hunter?: string;
}

export interface SectorDef {
  id: string;
  name: string;
  /** Who holds it. */
  holder: string;
  faction: FactionId;
  /** The territories that make it up: what goes quiet when it is freed. */
  territories: readonly string[];
  /** Nav point at its middle, and how far out it reaches. */
  anchor: string;
  radius: number;
  chain: readonly Stage[];
  /** The rock that becomes the pilot's hold. */
  hold: StationDef;
  /** What the hold is called before it is one. */
  ruin: string;
  /** Where the scouting is done, where the fuel is moored, where the lost pilot waits. */
  posts: readonly Vector3[];
  tenders: readonly Vector3[];
  beacon: Vector3;
  /** Nav point of the gang's house, where it ends. */
  lair: string;
  boss: string;
}

/** What the hold costs to build: pay, and plate for the hull. */
export const HOLD_COST = { credits: 2000, ore: 4 } as const;

const TROJANS: [number, number, number] = [-601_400, -4800, -218_900];
const inTrojans = (x: number, y: number, z: number): Vector3 => new Vector3(TROJANS[0] + x, TROJANS[1] + y, TROJANS[2] + z);

const TROJAN_HOLD: StationDef = {
  id: 'trojan-hold',
  name: 'Trojan Hold',
  kind: 'mining',
  body: null,
  offset: [TROJANS[0] + 3000, TROJANS[1] + 1500, TROJANS[2] - 3500],
  seed: 21,
  blurb: 'An old survey outpost on a Trojan rock, made a League hold: a berth, a workshop and a bunk, deep in the gang\'s own field.',
};
addStation(TROJAN_HOLD);

export const SECTORS: readonly SectorDef[] = [
  {
    id: 'trojans',
    name: 'Tempest Trojans',
    holder: 'the Blackwake gang',
    faction: 'pirate',
    territories: ['pirate-trojans', 'pirate-blackwake'],
    anchor: 'trojans',
    radius: 9000,
    hold: TROJAN_HOLD,
    ruin: 'Old survey outpost',
    posts: [inTrojans(4300, 500, 1200), inTrojans(-1000, -600, -4400), inTrojans(-4200, 400, 800)],
    tenders: [inTrojans(1500, -300, 3800), inTrojans(-3600, 200, -1500), inTrojans(2200, 400, -600)],
    beacon: inTrojans(-800, 300, 2600),
    lair: 'blackwake',
    boss: 'The Tallyman',
    chain: [
      {
        id: 'scout', kind: 'scout', title: 'Eyes on the Trojans', by: OKAFOR, steps: 3, reward: 1200, heat: 8,
        call: 'Three listening points are on your display. Hold near each until the scan is done.',
        brief: 'The Blackwake gang holds the Tempest Trojans and robs every hauler on that lane. Before the League moves I need to see their house. Fly to three listening points in the field and hold at each while your scanner works.',
        done: [{ who: OKAFOR, text: 'That is all three. I can see their moorings, their fuel, and an old survey outpost they keep a lookout on.' }],
      },
      {
        id: 'hold', kind: 'hold', title: 'A place to stand', by: MAREN, steps: 2, reward: 0, heat: 10,
        call: 'Dov Maren, League stores. Clear the lookouts off that old outpost and I will make it a hold for you.',
        brief: 'Nobody takes a field from six hundred kilometres off. Drive the lookouts off that old outpost, then dock there: for 2,000 credits and 4 ore I will make it a hold. The rocks round it are full of ore.',
        done: [{ who: MAREN, text: 'She is yours. Repair here, rearm here, and if they knock you down, this is where you wake up.' }],
      },
      {
        id: 'sabotage', kind: 'sabotage', title: 'Starve them', by: OKAFOR, steps: 3, reward: 2500, heat: 18,
        call: 'Three fuel tenders are moored in the field. Burn them and his raiders stay home.',
        brief: 'Their raiders fly on stolen fuel. Three tenders are moored among the rocks, each with a guard. Burn all three and the Tallyman\'s ships stay home.',
        done: [{ who: OKAFOR, text: 'Three tenders burning. He will put a price on your head for that. Watch behind you.' }],
        hunter: 'harrow',
      },
      {
        id: 'rescue', kind: 'rescue', title: 'Bring her home', by: OKAFOR, steps: 3, reward: 3000, heat: 12,
        call: 'Suri Vale is down in the field. Her beacon is on your display. Bring her to your hold.',
        brief: 'Suri Vale went in to count their ships and has not come out. Her beacon is in the field. Reach her, keep them off her while she relights, and see her back to your hold.',
        done: [{ who: VALE, text: 'Vale, moored at your hold. I owe you a ship and likely a life. I counted nine hulls at Blackwake, and one of them is his.' }],
        hunter: 'nine',
      },
      {
        id: 'assault', kind: 'assault', title: 'Break the Tallyman', by: OKAFOR, steps: 2, reward: 6000, heat: 0,
        call: 'Go to Blackwake. Break the ships he sends, and when he comes himself, finish it.',
        brief: 'No fuel, no eyes, and we have his numbers. Go to Blackwake. Break the ships he sends out, and when he comes himself, finish it.',
        done: [
          { who: OKAFOR, text: 'Blackwake has gone dark. The Trojans are free, and every hauler on that lane can fly it again. Now we have to keep it.' },
          { who: MAREN, text: 'A free lane gets raided. Buy it a patrol on the League screen, or come running when they do.' },
        ],
      },
    ],
  },
];

export function sectorById(id: string): SectorDef | undefined {
  return SECTORS.find((sector) => sector.id === id);
}

/** What the League says when the pilot signs on. */
export const WELCOME: Line = { who: OKAFOR, text: 'Ines Okafor, League of Free Stations. The outer lanes belong to gangs and worse. Help us take them back, one sector at a time. The Trojans first.' };

/** What a port's notice board says until the pilot has signed on. */
export const CALL = 'The League of Free Stations is asking for pilots. See the League tab.';

const anchors = new Map<string, Vector3>();
const scratch = new Vector3();

export function sectorCentre(sector: SectorDef): Vector3 {
  let at = anchors.get(sector.id);
  if (!at) {
    const point = navPointById(sector.anchor);
    if (!point) throw new Error(`Sector ${sector.id} has no anchor ${sector.anchor}`);
    at = point.pos.clone();
    anchors.set(sector.id, at);
  }
  return at;
}

export function holdPosition(sector: SectorDef, out = new Vector3()): Vector3 {
  return out.fromArray(sector.hold.offset);
}

/**
   * The way the rescued pilot flies home, as a string of spheres to be kept
   * clear of rock: the channel the old survey crews cut from their outpost.
   */
export function homeLane(sector: SectorDef): { pos: Vector3; radius: number }[] {
  const from = sector.beacon;
  const to = holdPosition(sector);
  const length = from.distanceTo(to);
  const out: { pos: Vector3; radius: number }[] = [];
  for (let d = 0; d <= length; d += 140) out.push({ pos: from.clone().lerp(to, d / length), radius: 130 });
  return out;
}

export function inSector(sector: SectorDef, position: Vector3): boolean {
  return position.distanceToSquared(sectorCentre(sector)) <= sector.radius * sector.radius;
}

/** Ground the story has not reached yet: held, named on the chart, and not to be won in this version. */
export interface Unwritten {
  id: string;
  name: string;
  holder: string;
  centre: Vector3;
  radius: number;
}

let unwrittenCache: Unwritten[] | null = null;

export function unwrittenSectors(): readonly Unwritten[] {
  if (unwrittenCache) return unwrittenCache;
  const written = new Set(SECTORS.flatMap((sector) => sector.territories));
  unwrittenCache = TERRITORIES.filter((territory) => !written.has(territory.id)).map((territory) => ({
    id: territory.id,
    name: navPointById(territory.anchor)?.name ?? territory.anchor,
    holder: territory.faction === 'pirate' ? 'pirates' : `the ${FACTIONS[territory.faction].name}`,
    centre: territoryCentre(territory),
    radius: territory.radius,
  }));
  return unwrittenCache;
}

// ---------------------------------------------------------------------------
// What the save keeps
// ---------------------------------------------------------------------------

export interface SectorRecord {
  /** The mission the pilot is on; the chain's length once the sector is free. */
  stage: number;
  /** How far into it. */
  step: number;
  /** The hold: 0 not the pilot's, 1 cleared and waiting to be built, 2 built. */
  hold: number;
  free: boolean;
  /** 0 none, 1 patrol, 2 garrison, 3 fortress. */
  defence: number;
  /** Flight time (the save's playTime) at which the next raid begins; 0 when none is due. */
  raidAt: number;
  /** Seconds of flying a raid under way has left before the sector falls; 0 when there is none. */
  raid: number;
  /** How strong that raid is, 1 to 3. */
  raidStrength: number;
  /** Times the sector has been lost after being freed. */
  lost: number;
}

export interface StoryRecord {
  /** The pilot has taken the League's work. */
  joined: boolean;
  /** How badly the gangs want the pilot, 0 to 100. */
  heat: number;
  /** Named hunters set on the pilot and not yet met, oldest first. */
  hunters: string[];
  /** Named hunters brought down. */
  huntersDown: string[];
  /** Flight time before which no hunter comes. */
  hunterAt: number;
  sectors: Record<string, SectorRecord>;
}

function freshSector(): SectorRecord {
  return { stage: 0, step: 0, hold: 0, free: false, defence: 0, raidAt: 0, raid: 0, raidStrength: 0, lost: 0 };
}

export function freshStory(): StoryRecord {
  const sectors: Record<string, SectorRecord> = {};
  for (const sector of SECTORS) sectors[sector.id] = freshSector();
  return { joined: false, heat: 0, hunters: [], huntersDown: [], hunterAt: 0, sectors };
}

const whole = (v: unknown, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : min);
const amount = (v: unknown, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);

/** A valid record from whatever was stored. */
export function cleanStory(raw: unknown): StoryRecord {
  const story = freshStory();
  if (!raw || typeof raw !== 'object') return story;
  const r = raw as Record<string, unknown>;
  story.joined = r.joined === true;
  story.heat = amount(r.heat, 0, HEAT_MAX);
  story.hunterAt = amount(r.hunterAt, 0, 1e9);
  const names = (v: unknown): string[] => {
    const out: string[] = [];
    if (Array.isArray(v)) for (const id of v) if (typeof id === 'string' && id in NAMED_HUNTERS && !out.includes(id)) out.push(id);
    return out;
  };
  story.huntersDown = names(r.huntersDown);
  story.hunters = names(r.hunters).filter((id) => !story.huntersDown.includes(id));
  const sectors = r.sectors && typeof r.sectors === 'object' ? (r.sectors as Record<string, unknown>) : {};
  for (const sector of SECTORS) {
    const s = sectors[sector.id];
    if (!s || typeof s !== 'object') continue;
    const from = s as Record<string, unknown>;
    const record = story.sectors[sector.id]!;
    record.lost = whole(from.lost, 0, 999);
    record.free = from.free === true;
    record.stage = record.free ? sector.chain.length : whole(from.stage, 0, sector.chain.length - 1);
    const stage = sector.chain[record.stage];
    record.step = stage ? whole(from.step, 0, stage.steps - 1) : 0;
    // The hold follows from the missions: built once its mission is past, cleared once that mission's first part is done.
    const holdStage = sector.chain.findIndex((entry) => entry.kind === 'hold');
    record.hold = record.stage > holdStage ? 2 : record.stage === holdStage ? record.step : 0;
    // Defences paid for are kept even if the sector is lost: they stand again when it is won back.
    record.defence = whole(from.defence, 0, DEFENCES.length);
    record.raidAt = record.free ? amount(from.raidAt, 0, 1e9) : 0;
    record.raid = record.free ? amount(from.raid, 0, RAID_WINDOW[RAID_WINDOW.length - 1]!) : 0;
    record.raidStrength = record.raid > 0 ? whole(from.raidStrength, 1, 3) : 0;
  }
  return story;
}

/** True once a pilot may dock at a sector's rock: to build on it, or because it is theirs. */
export function holdOpen(record: SectorRecord): boolean {
  return record.hold >= 1;
}

export function holdBuilt(record: SectorRecord): boolean {
  return record.hold >= 2;
}

/** Ids of the holds a pilot may dock at, which the save may name as the port to wake up in. */
export function openHolds(story: StoryRecord): string[] {
  return SECTORS.filter((sector) => holdOpen(story.sectors[sector.id]!)).map((sector) => sector.hold.id);
}

/** The sector a hold belongs to. */
export function sectorOfHold(stationId: string): SectorDef | undefined {
  return SECTORS.find((sector) => sector.hold.id === stationId);
}

export function holdName(sector: SectorDef, record: SectorRecord): string {
  return holdBuilt(record) ? sector.hold.name : sector.ruin;
}

// ---------------------------------------------------------------------------
// Getting on with a sector
// ---------------------------------------------------------------------------

export function stageOf(sector: SectorDef, record: SectorRecord): Stage | null {
  return record.free ? null : (sector.chain[record.stage] ?? null);
}

export type Progress = 'step' | 'stage' | 'freed';

/**
 * One part of the mission in hand is done.
 * @returns whether that was a step, the whole mission, or the last mission of the sector
 */
export function advance(sector: SectorDef, record: SectorRecord): Progress {
  const stage = stageOf(sector, record);
  if (!stage) return 'freed';
  record.step++;
  if (stage.kind === 'hold') record.hold = Math.max(record.hold, Math.min(2, record.step));
  if (record.step < stage.steps) return 'step';
  record.step = 0;
  record.stage++;
  if (record.stage < sector.chain.length) return 'stage';
  record.free = true;
  record.raid = 0;
  record.raidStrength = 0;
  return 'freed';
}

/** A mission that went wrong starts again from its first part. */
export function restartStage(record: SectorRecord): void {
  record.step = 0;
}

/** What the pilot is asked to do right now, in a few words. */
export function objective(sector: SectorDef, record: SectorRecord): string {
  const stage = stageOf(sector, record);
  if (!stage) return record.raid > 0 ? `Raid on the ${sector.name}: ${clock(record.raid)} left` : '';
  switch (stage.kind) {
    case 'scout':
      return `Hold at listening point ${record.step + 1} of ${stage.steps}`;
    case 'hold':
      return record.step === 0 ? 'Drive the lookouts off the old outpost' : `Dock at the outpost and build the hold (${HOLD_COST.credits.toLocaleString('en-US')} cr, ${HOLD_COST.ore} ore)`;
    case 'sabotage':
      return `Burn the fuel tenders: ${record.step} of ${stage.steps} done`;
    case 'rescue':
      return record.step === 0 ? 'Reach Vale\'s beacon in the field' : record.step === 1 ? 'Keep them off Vale while she relights' : 'See Vale to your hold';
    case 'assault':
      return record.step === 0 ? 'Break the ships at Blackwake' : `Destroy ${sector.boss}`;
  }
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Who leads the gang's ships at the end: the boss the first time, whoever took his chair after that. */
export function bossName(sector: SectorDef, record: SectorRecord): string {
  const heirs = ['Captain Sable', 'Red Kessler', 'Iron Hask', 'Pale Draven'];
  return record.lost === 0 ? sector.boss : heirs[(record.lost - 1) % heirs.length]!;
}

// ---------------------------------------------------------------------------
// Heat and hunters
// ---------------------------------------------------------------------------

export const HEAT_MAX = 100;
/** From here up, hunters come without being sent for. */
export const HUNTED = 50;
export const MARKED = 75;
/** Flying time for heat to halve by itself. */
export const HEAT_HALF_LIFE = 480;
/** What a quiet berth takes off: any port, and the pilot's own hold. */
export const COOL_AT_PORT = 15;
export const COOL_AT_HOLD = 35;
/** Credits to buy off one point of heat. */
export const PAY_OFF_RATE = 30;
/** Heat for each of the gang's ships shot down on its own ground. */
export const HEAT_PER_KILL = 2;

export type HeatLevel = 'Unknown' | 'Noticed' | 'Hunted' | 'Marked';

export function heatLevel(heat: number): HeatLevel {
  return heat >= MARKED ? 'Marked' : heat >= HUNTED ? 'Hunted' : heat >= 25 ? 'Noticed' : 'Unknown';
}

export function addHeat(story: StoryRecord, points: number): void {
  story.heat = Math.min(HEAT_MAX, Math.max(0, story.heat + points));
}

export function coolHeat(story: StoryRecord, dt: number): void {
  story.heat *= Math.pow(0.5, Math.max(0, dt) / HEAT_HALF_LIFE);
  if (story.heat < 0.5) story.heat = 0;
}

export function payOffPrice(heat: number): number {
  return Math.ceil(heat) * PAY_OFF_RATE;
}

export interface Hunter {
  id: string;
  name: string;
  tier: number;
  /** Raiders flying with them. */
  wing: number;
  /** Credits the League pays for them. */
  bounty: number;
  /** What they say when they find the pilot. */
  hello: string;
}

/** Hunters the story sends: each comes once, and keeps coming until brought down. */
export const NAMED_HUNTERS: Readonly<Record<string, Hunter>> = {
  harrow: { id: 'harrow', name: 'Cass Harrow', tier: 2, wing: 0, bounty: 1800, hello: 'Courier. The Tallyman pays well for you, and I do not miss.' },
  nine: { id: 'nine', name: 'Old Nine', tier: 3, wing: 1, bounty: 2600, hello: 'Nine contracts, nine kills. You make ten.' },
};

const HUNTER_NAMES = ['Dray', 'Kell', 'Sorrow', 'Vane', 'Latch', 'Brine', 'Teck', 'Marl'];
/** Credits for a hunter the gang's money brought, and what bringing one down takes off the heat. */
export const HEAT_HUNTER_BOUNTY = 900;
export const HUNTER_DOWN_COOLS = 20;

/**
 * The hunter due now, if any: a named one first, else one the heat has brought.
 * A named hunter does not wait for heat; the others come only to a pilot who is Hunted.
 */
export function hunterDue(story: StoryRecord, playTime: number, rng: Rng): Hunter | null {
  if (!story.joined || playTime < story.hunterAt) return null;
  const named = story.hunters[0];
  if (named && NAMED_HUNTERS[named]) return NAMED_HUNTERS[named]!;
  if (story.heat < HUNTED) return null;
  const marked = story.heat >= MARKED;
  return { id: 'heat', name: `Hunter ${rng.pick(HUNTER_NAMES)}`, tier: marked ? 2 : 1, wing: marked ? 1 : 0, bounty: HEAT_HUNTER_BOUNTY, hello: '' };
}

/** Flying time before the next hunter may come: sooner the hotter the pilot is. */
export function hunterGap(heat: number): number {
  return 360 - Math.min(HEAT_MAX, Math.max(0, heat)) * 1.8;
}

/**
 * A hunter is down.
 * @returns credits the League pays for them
 */
export function hunterDown(story: StoryRecord, id: string): number {
  addHeat(story, -HUNTER_DOWN_COOLS);
  const named = NAMED_HUNTERS[id];
  if (!named) return HEAT_HUNTER_BOUNTY;
  story.hunters = story.hunters.filter((entry) => entry !== id);
  if (!story.huntersDown.includes(id)) story.huntersDown.push(id);
  return named.bounty;
}

// ---------------------------------------------------------------------------
// Keeping what was won
// ---------------------------------------------------------------------------

export interface Defence {
  level: number;
  name: string;
  price: number;
  text: string;
}

export const DEFENCES: readonly Defence[] = [
  { level: 1, name: 'Patrol', price: 8000, text: 'Two League cutters fly the lane. Raids come less often, are a ship weaker, and take twice as long to win.' },
  { level: 2, name: 'Garrison', price: 20_000, text: 'Gun platforms at the hold. Ordinary raids are beaten off without you; only the heaviest get through.' },
  { level: 3, name: 'Fortress', price: 45_000, text: 'Holds against anything. This sector never falls again.' },
];

export function defenceName(level: number): string {
  return DEFENCES[level - 1]?.name ?? 'None';
}

/** The next level a sector can be given, or null when it has them all or is not free. */
export function nextDefence(record: SectorRecord): Defence | null {
  return record.free ? (DEFENCES[record.defence] ?? null) : null;
}

/** Flying time between raids by defence level, least and most. A fortress is not raided. */
const RAID_GAP: readonly [number, number][] = [[600, 900], [900, 1300], [1200, 1800]];
/** Flying time a raid takes to win the sector, by defence level. */
export const RAID_WINDOW: readonly number[] = [300, 600, 600];
/** Credits for breaking a raid, for each point of its strength. */
export const RAID_PAY = 800;

export function scheduleRaid(record: SectorRecord, playTime: number, rng: Rng): void {
  const gap = RAID_GAP[record.defence];
  record.raidAt = record.free && gap ? playTime + rng.range(gap[0], gap[1]) : 0;
}

/** Ships in a raid of this strength against this defence. */
export function raidSize(strength: number, defence: number): number {
  return Math.max(2, 2 + strength - (defence >= 1 ? 1 : 0));
}

export type RaidNews = 'begun' | 'repelled' | 'fallen';

/**
 * Moves a freed sector's raids on by `dt` seconds of flying.
 * @returns what happened this moment, if anything
 */
export function tendRaids(sector: SectorDef, record: SectorRecord, playTime: number, dt: number, rng: Rng): RaidNews | null {
  if (!record.free) return null;
  if (record.raid > 0) {
    record.raid -= dt;
    if (record.raid > 0) return null;
    // Nobody came, or not in time: the gang has it back, and only its last fight need be won again.
    record.raid = 0;
    record.raidStrength = 0;
    record.raidAt = 0;
    record.free = false;
    record.lost++;
    record.stage = sector.chain.length - 1;
    record.step = 0;
    return 'fallen';
  }
  if (record.defence >= DEFENCES.length) {
    record.raidAt = 0;
    return null;
  }
  if (record.raidAt <= 0) {
    scheduleRaid(record, playTime, rng);
    return null;
  }
  if (playTime < record.raidAt) return null;
  const strength = rng.int(1, 3);
  if (record.defence >= 2 && strength < 3) {
    scheduleRaid(record, playTime, rng);
    return 'repelled';
  }
  record.raid = RAID_WINDOW[record.defence] ?? RAID_WINDOW[0]!;
  record.raidStrength = strength;
  record.raidAt = 0;
  return 'begun';
}

/**
 * The pilot has broken the raid.
 * @returns credits paid
 */
export function raidBroken(record: SectorRecord, playTime: number, rng: Rng): number {
  const pay = RAID_PAY * Math.max(1, record.raidStrength);
  record.raid = 0;
  record.raidStrength = 0;
  scheduleRaid(record, playTime, rng);
  return pay;
}

export function raidLine(sector: SectorDef, record: SectorRecord, news: RaidNews): Line {
  if (news === 'repelled') return { who: MAREN, text: `The garrison at the ${sector.name} beat off a raid without you. Money well spent.` };
  if (news === 'fallen') return { who: OKAFOR, text: `The ${sector.name} have fallen. A new captain flies the gang's flag from Blackwake. Break them again and the lane is ours.` };
  const minutes = Math.round(record.raid / 60);
  return record.defence >= 1
    ? { who: OKAFOR, text: `Raiders are in the ${sector.name}. The patrol is holding them: you have ${minutes} minutes of flying to get there.` }
    : { who: OKAFOR, text: `Raiders are in the ${sector.name} and nothing stands in their way. In ${minutes} minutes of flying the sector falls.` };
}

/** How far round a hold the gang's ships do not come looking. */
export const HOLD_QUIET = 3000;

/** True where no gang ships come out to meet a pilot: a freed sector, and the water round a hold of the pilot's own. */
export function quietAt(story: StoryRecord, position: Vector3): boolean {
  for (const sector of SECTORS) {
    const record = story.sectors[sector.id]!;
    if (holdOpen(record) && position.distanceToSquared(holdPosition(sector, scratch)) <= HOLD_QUIET * HOLD_QUIET) return true;
    if (!record.free || record.raid > 0) continue;
    for (const id of sector.territories) {
      const territory = TERRITORIES.find((t) => t.id === id);
      if (territory && position.distanceToSquared(territoryCentre(territory)) <= territory.radius * territory.radius) return true;
    }
  }
  return false;
}

/** How a sector stands, for the chart and the League screen. */
export type Standing = 'held' | 'free' | 'raid';

export function standingOf(record: SectorRecord): Standing {
  return !record.free ? 'held' : record.raid > 0 ? 'raid' : 'free';
}
