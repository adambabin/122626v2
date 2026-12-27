import { navPointById, navPoints, RACES, type NavPoint } from '../world/data';
import { ENEMIES, FACTION_IDS, FACTIONS, TERRITORIES, type FactionId } from './factions';
import { medalFor, type Medal } from './racing';
import type { SaveData } from './save';

/**
 * The pilot's logbook: everything the save knows, arranged for reading.
 * Places found, who has been met and how to fight them, and race records.
 * It is built from the save alone, so it can be shown anywhere and tested
 * without a screen.
 */

export interface LogPlace {
  id: string;
  name: string;
  blurb: string;
}

export interface LogGroup {
  title: string;
  found: LogPlace[];
  total: number;
}

export interface LogFaction {
  id: FactionId;
  met: boolean;
  /** Name, or a placeholder until first contact. */
  name: string;
  blurb: string;
  /** How to fight them. Empty until met. */
  tip: string;
  /** Ship classes they fly. Empty until met. */
  ships: string[];
  kills: number;
  /** Places they hold. Named only where the pilot has been; the rest stay rumours. */
  haunts: string[];
}

export interface LogRace {
  id: string;
  name: string;
  known: boolean;
  best: number | null;
  medal: Medal;
  /** The next medal up and the time that earns it, or null at gold. */
  next: { medal: Exclude<Medal, 'none'>; time: number } | null;
}

export interface Logbook {
  found: number;
  total: number;
  groups: LogGroup[];
  factions: LogFaction[];
  races: LogRace[];
  kills: number;
  contracts: number;
  /** Wanted pirates brought down. */
  wanted: number;
  /** Whole seconds flown. */
  flown: number;
}

const GROUPS: readonly { title: string; types: readonly NavPoint['type'][] }[] = [
  { title: 'Worlds', types: ['star', 'planet', 'moon'] },
  { title: 'Stations', types: ['station'] },
  { title: 'Jump gates', types: ['gate'] },
  { title: 'Asteroid fields', types: ['field'] },
  { title: 'Sights', types: ['poi'] },
  { title: 'Race courses', types: ['race'] },
];

function nextMedal(race: { medals: readonly [number, number, number] }, medal: Medal): LogRace['next'] {
  if (medal === 'gold') return null;
  if (medal === 'silver') return { medal: 'gold', time: race.medals[0] };
  if (medal === 'bronze') return { medal: 'silver', time: race.medals[1] };
  return { medal: 'bronze', time: race.medals[2] };
}

export function buildLogbook(save: SaveData): Logbook {
  const found = new Set(save.discovered);
  const points = navPoints();

  const groups: LogGroup[] = GROUPS.map((group) => {
    const members = points.filter((point) => group.types.includes(point.type));
    return {
      title: group.title,
      total: members.length,
      found: members.filter((point) => found.has(point.id)).map((point) => ({ id: point.id, name: point.name, blurb: point.blurb })),
    };
  });

  const factions: LogFaction[] = FACTION_IDS.map((id) => {
    const def = FACTIONS[id];
    const met = save.met.includes(id) || (save.killsBy[id] ?? 0) > 0;
    const anchors = [...new Set(TERRITORIES.filter((t) => t.faction === id).map((t) => t.anchor))];
    const haunts = anchors.filter((anchor) => found.has(anchor)).map((anchor) => navPointById(anchor)?.name ?? anchor);
    return {
      id,
      met,
      name: met ? def.name : 'Unknown contact',
      blurb: met ? def.blurb : 'Not yet met. Other pilots tell stories.',
      tip: met ? def.tip : '',
      ships: met
        ? Object.values(ENEMIES)
            // A faction's great ship goes in the book once the pilot has brought one down, not before.
            .filter((enemy) => enemy.faction === id && (!enemy.great || (id !== 'pirate' && save.bossesDown[id] > 0)))
            .map((enemy) => enemy.label)
        : [],
      kills: save.killsBy[id] ?? 0,
      haunts: met ? haunts : [],
    };
  });

  const races: LogRace[] = RACES.map((race) => {
    const best = save.raceBest[race.id] ?? null;
    const medal = best === null ? 'none' : medalFor(best, race.medals);
    return { id: race.id, name: race.name, known: found.has(race.id) || best !== null, best, medal, next: nextMedal(race, medal) };
  });

  return {
    found: groups.reduce((sum, group) => sum + group.found.length, 0),
    total: points.length,
    groups,
    factions,
    races,
    kills: save.kills,
    contracts: save.missionsDone,
    wanted: save.wantedTaken.length,
    flown: Math.floor(save.playTime),
  };
}
