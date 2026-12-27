import { hashString, Rng } from '../engine/rng';
import { navPointById, navPoints, POIS, starAt, stationPosition, stationStar, STATIONS, SUN, systemOf, type StationDef } from '../world/data';
import { markBrief, markName, TERRITORIES } from './factions';

/**
 * Mission board. Offers are generated deterministically from the station and
 * the market day, so the board is stable while you are docked, refreshes as
 * time passes, and needs no storage beyond the missions you actually accept.
 */

export type MissionKind = 'delivery' | 'courier' | 'bounty' | 'survey' | 'passenger' | 'escort';

export interface Mission {
  id: string;
  kind: MissionKind;
  title: string;
  text: string;
  /** Station that issued the contract. */
  from: string;
  /** Nav point to reach: a station (delivery, courier) or a location (bounty, survey). */
  target: string;
  reward: number;
  /** Cargo units the contract occupies while active. */
  cargo: number;
  /** Seconds remaining for timed contracts; 0 = no deadline. */
  timeLeft: number;
  /** Bounty: the pilot to hunt down. Escort: the shuttle's name. */
  mark: string;
  /** Passenger only: how the ride is going, 1 down to 0. The fare follows it. */
  comfort: number;
}

export const MAX_ACTIVE_MISSIONS = 3;

const FREIGHT = ['machine parts', 'seed stock', 'reactor shielding', 'medical scanners', 'survey drones', 'coolant', 'hull plating', 'water filters'];
const TRAVELLERS = ['A survey geologist', 'A pair of reactor engineers', 'A station doctor', 'A Guild auditor', 'A retired pilot', 'A composer and her instruments', 'A newly qualified navigator'];
const SHUTTLES = ['Marigold', 'Tern', 'Brightwater', 'Sparrowhawk', 'Longreach', 'Juniper', 'Calliope', 'Early Frost'];
const PARCELS = ['an encrypted data core', 'a diplomatic pouch', 'a transplant organ', 'prototype firmware', 'a sealed evidence case', 'a rare vintage'];

function distanceBetween(station: StationDef, targetId: string): number {
  const target = navPointById(targetId);
  if (!target) return 0;
  return stationPosition(station).distanceTo(target.pos);
}

const round50 = (n: number): number => Math.round(n / 50) * 50;

/** How much more a contract pays in Carrow than the same work would in Helion. */
export const FRONTIER_PAY = 1.5;

export function generateBoard(station: StationDef, day: number, taken: ReadonlySet<string>): Mission[] {
  const rng = new Rng(hashString(`${station.id}:board:${day}`));
  // A board offers work in its own system: nobody posts a rush job to the far side of the gate.
  const here = stationStar(station);
  const others = STATIONS.filter((s) => s.id !== station.id && stationStar(s) === here);
  const grounds = TERRITORIES.filter((t) => systemOf(t.anchor) === here);
  // Carrow is further from help, and pays for it.
  const premium = here === SUN ? 1 : FRONTIER_PAY;
  const pay = (credits: number): number => round50(credits * premium);
  const offers: Mission[] = [];
  const add = (mission: Omit<Mission, 'id' | 'from' | 'comfort'>) => {
    const id = `${station.id}:${day}:${offers.length}`;
    offers.push({ ...mission, id, from: station.id, comfort: 1 });
  };

  for (let i = 0; i < 2; i++) {
    const dest = rng.pick(others);
    const cargo = rng.int(2, 6);
    const goods = rng.pick(FREIGHT);
    const distance = distanceBetween(station, dest.id);
    add({
      kind: 'delivery',
      title: `Freight to ${dest.name}`,
      text: `Haul ${cargo} units of ${goods} to ${dest.name}. Needs ${cargo} free cargo space.`,
      target: dest.id,
      reward: pay(250 + distance * 0.0019 + cargo * 45),
      cargo,
      timeLeft: 0,
      mark: '',
    });
  }

  {
    const dest = rng.pick(others);
    const distance = distanceBetween(station, dest.id);
    add({
      kind: 'courier',
      title: `Rush courier to ${dest.name}`,
      text: `Carry ${rng.pick(PARCELS)} to ${dest.name} before the clock runs out. No cargo space needed.`,
      target: dest.id,
      reward: pay(450 + distance * 0.0028),
      cargo: 0,
      timeLeft: Math.round(75 + distance / 11_000),
      mark: '',
    });
  }

  {
    // Wherever a faction holds ground, someone wants its leader gone.
    const territory = rng.pick(grounds);
    const zone = territory.anchor;
    const where = navPointById(zone)!;
    const mark = markName(territory.faction, rng);
    const tier = rng.int(1, 3);
    add({
      kind: 'bounty',
      title: `Bounty: ${mark}`,
      text: markBrief(territory.faction, mark, where.name),
      target: zone,
      reward: pay(900 + tier * 700 + distanceBetween(station, zone) * 0.0006 + (territory.faction === 'pirate' ? 0 : 600)),
      cargo: 0,
      timeLeft: 0,
      mark,
    });
  }

  {
    const sites = [
      ...navPoints().filter((p) => (p.type === 'planet' || p.type === 'moon') && starAt(p.pos) === here).map((p) => p.id),
      ...POIS.filter((p) => p.kind !== 'hideout' && systemOf(p.id) === here).map((p) => p.id),
    ];
    const site = rng.pick(sites);
    const where = navPointById(site)!;
    add({
      kind: 'survey',
      title: `Survey ${where.name}`,
      text: `The Guild wants fresh close-range sensor readings of ${where.name}. Fly in until the scan completes.`,
      target: site,
      reward: pay(300 + distanceBetween(station, site) * 0.0018),
      cargo: 0,
      timeLeft: 0,
      mark: '',
    });
  }

  // New kinds are added after the old ones, so the rest of a day's board is as it always was.
  {
    const dest = rng.pick(others);
    const seats = rng.int(1, 3);
    const distance = distanceBetween(station, dest.id);
    add({
      kind: 'passenger',
      title: `Passage to ${dest.name}`,
      text: `${rng.pick(TRAVELLERS)} wants a quiet ride to ${dest.name}. Hits and hard burns spoil the fare; a smooth trip is tipped. Needs ${seats} free cargo space.`,
      target: dest.id,
      reward: pay(400 + distance * 0.0024 + seats * 70),
      cargo: seats,
      timeLeft: 0,
      mark: '',
    });
  }

  {
    const dest = rng.pick(others);
    const shuttle = rng.pick(SHUTTLES);
    add({
      kind: 'escort',
      title: `Escort the ${shuttle} out`,
      text: `The shuttle ${shuttle} is leaving for ${dest.name}, and raiders have been seen off the lanes. Meet her at the lane's edge and keep them off her until she jumps. Pays a quarter more if she is barely scratched.`,
      target: dest.id,
      reward: pay(rng.range(850, 1250)),
      cargo: 0,
      timeLeft: 0,
      mark: shuttle,
    });
  }

  return offers.filter((m) => !taken.has(m.id));
}

export function missionCargo(missions: readonly Mission[]): number {
  let total = 0;
  for (const m of missions) total += m.cargo;
  return total;
}

const KINDS: readonly MissionKind[] = ['delivery', 'courier', 'bounty', 'survey', 'passenger', 'escort'];

/** Validates a mission loaded from storage; returns null if it is unusable. */
export function sanitizeMission(raw: unknown): Mission | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = KINDS.find((k) => k === r.kind);
  if (!kind || typeof r.id !== 'string' || typeof r.target !== 'string' || typeof r.from !== 'string') return null;
  if (!navPointById(r.target) || !STATIONS.some((s) => s.id === r.from)) return null;
  const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  return {
    id: r.id,
    kind,
    title: typeof r.title === 'string' ? r.title.slice(0, 80) : 'Contract',
    text: typeof r.text === 'string' ? r.text.slice(0, 240) : '',
    from: r.from,
    target: r.target,
    reward: Math.max(0, Math.round(finite(r.reward, 0))),
    cargo: Math.max(0, Math.round(finite(r.cargo, 0))),
    timeLeft: Math.max(0, finite(r.timeLeft, 0)),
    mark: typeof r.mark === 'string' ? r.mark.slice(0, 40) : '',
    comfort: Math.max(0, Math.min(1, finite(r.comfort, 1))),
  };
}
