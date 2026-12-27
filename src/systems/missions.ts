import { hashString, Rng } from '../engine/rng';
import { FIELDS, navPointById, navPoints, POIS, stationPosition, STATIONS, type StationDef } from '../world/data';

/**
 * Mission board. Offers are generated deterministically from the station and
 * the market day, so the board is stable while you are docked, refreshes as
 * time passes, and needs no storage beyond the missions you actually accept.
 */

export type MissionKind = 'delivery' | 'courier' | 'bounty' | 'survey';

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
  /** Bounty only: the pilot to hunt down. */
  mark: string;
}

export const MAX_ACTIVE_MISSIONS = 3;

const FREIGHT = ['machine parts', 'seed stock', 'reactor shielding', 'medical scanners', 'survey drones', 'coolant', 'hull plating', 'water filters'];
const PARCELS = ['an encrypted data core', 'a diplomatic pouch', 'a transplant organ', 'prototype firmware', 'a sealed evidence case', 'a rare vintage'];
const FIRST = ['Red', 'Mad', 'Silent', 'Lucky', 'One-Eye', 'Iron', 'Pale', 'Old', 'Captain', 'Doc'];
const LAST = ['Vasko', 'Marrow', 'Okonkwo', 'Sable', 'Draven', 'Quill', 'Hask', 'Brandt', 'Voss', 'Kessler'];

function distanceBetween(station: StationDef, targetId: string): number {
  const target = navPointById(targetId);
  if (!target) return 0;
  return stationPosition(station).distanceTo(target.pos);
}

const round50 = (n: number): number => Math.round(n / 50) * 50;

export function generateBoard(station: StationDef, day: number, taken: ReadonlySet<string>): Mission[] {
  const rng = new Rng(hashString(`${station.id}:board:${day}`));
  const others = STATIONS.filter((s) => s.id !== station.id);
  const offers: Mission[] = [];
  const add = (mission: Omit<Mission, 'id' | 'from'>) => {
    const id = `${station.id}:${day}:${offers.length}`;
    offers.push({ ...mission, id, from: station.id });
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
      reward: round50(250 + distance * 0.0019 + cargo * 45),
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
      reward: round50(450 + distance * 0.0028),
      cargo: 0,
      timeLeft: Math.round(75 + distance / 11_000),
      mark: '',
    });
  }

  {
    const zones = [...FIELDS.filter((f) => !f.ice).map((f) => f.id), 'blackwake'];
    const zone = rng.pick(zones);
    const where = navPointById(zone)!;
    const mark = `${rng.pick(FIRST)} ${rng.pick(LAST)}`;
    const tier = rng.int(1, 3);
    add({
      kind: 'bounty',
      title: `Bounty: ${mark}`,
      text: `${mark} and crew are raiding shipping near ${where.name}. Destroy the flagship. Expect escorts.`,
      target: zone,
      reward: round50(900 + tier * 700 + distanceBetween(station, zone) * 0.0006),
      cargo: 0,
      timeLeft: 0,
      mark,
    });
  }

  {
    const sites = [...navPoints().filter((p) => p.type === 'planet' || p.type === 'moon').map((p) => p.id), ...POIS.filter((p) => p.kind !== 'hideout').map((p) => p.id)];
    const site = rng.pick(sites);
    const where = navPointById(site)!;
    add({
      kind: 'survey',
      title: `Survey ${where.name}`,
      text: `The Guild wants fresh close-range sensor readings of ${where.name}. Fly in until the scan completes.`,
      target: site,
      reward: round50(300 + distanceBetween(station, site) * 0.0018),
      cargo: 0,
      timeLeft: 0,
      mark: '',
    });
  }

  return offers.filter((m) => !taken.has(m.id));
}

export function missionCargo(missions: readonly Mission[]): number {
  let total = 0;
  for (const m of missions) total += m.cargo;
  return total;
}

const KINDS: readonly MissionKind[] = ['delivery', 'courier', 'bounty', 'survey'];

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
  };
}
