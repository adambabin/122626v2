/**
 * The alien factions' own great ships: one boss each, to stand beside the
 * pirates' carrier.
 *
 * The ladder is the same for every faction. Bounty contracts are posted on
 * named leaders (the mini-bosses); bring down enough of one faction's and
 * that faction sends out the ship they answer to, with a price on her that
 * every board posts. She lies in the faction's own ground until she is
 * destroyed, and pays on the spot: no contract to accept.
 *
 * Each fight turns once, at half her hull: the Hive Queen wakes her whole
 * brood, the Dreadnought calls in her lancers, the Heart splinters into
 * shards. Rules and bookkeeping only: the ships themselves are enemy classes
 * like any other (systems/factions.ts), flown by the combat system.
 */
import type { EnemyKind, FactionId } from './factions';

export type BossFaction = Exclude<FactionId, 'pirate'>;
export const BOSS_FACTIONS: readonly BossFaction[] = ['quillid', 'dreth', 'nacre'];

interface BossLine {
  kind: EnemyKind;
  /** What she is: "Hive Queen". */
  title: string;
  names: readonly string[];
  /** Nav points she lies off, in turn: always the faction's own ground, in the first system. */
  haunts: readonly string[];
  prize: number;
  /** What flies with her when she is found. */
  escorts: readonly EnemyKind[];
  /** Young she may have out beyond her usual few once the fight turns. */
  furyYoung: number;
  /** The board's line on what she is, and on how to fight her. */
  brief: string;
  advice: string;
  /** Said when the fight turns. */
  fury: string;
}

export const BOSSES = {
  /** Bounty marks of a faction brought down for each boss that comes out. */
  every: 2,
  prizeStep: 3_000,
  prizeMax: 24_000,
  /** Hull left when the fight turns. */
  fury: 0.5,
  /** How close to her haunt the pilot has to come to find her. */
  range: 6000,
  /** Seconds before she is back at her haunt after the pilot gets away. */
  back: 180,
  /** Seconds after she is first sent out before she can turn up: never on top of the fight that brought her. */
  breather: 90,
  lines: {
    quillid: {
      kind: 'queen', title: 'Hive Queen', names: ['Ixxa', 'Thessk-Mother', 'Vyxa the Many', 'Old Qorr'], haunts: ['graveyard', 'viridia'], prize: 9_000,
      escorts: ['needle', 'needle', 'needle'], furyYoung: 3,
      brief: 'The mother of the hive, and she never stops laying',
      advice: 'Her young die to a burst but she makes more: put your fire into her, and clear the swarm only when it is on you.',
      fury: 'The whole brood is waking',
    },
    dreth: {
      kind: 'dreadnought', title: 'Dreadnought', names: ["Korvath's Anvil", "Ulgrim's Oath", 'Morrun Unbroken', 'The Long Watch'], haunts: ['cryon', 'amberon'], prize: 11_000,
      escorts: ['lancer', 'lancer'], furyYoung: 2,
      brief: 'The heaviest ship the Dreth have, plated like a vault door',
      advice: 'Her bow turns nearly everything: get behind her. Her main gun glows before it fires. Do not be where it is pointing.',
      fury: 'She is calling in her lancers',
    },
    nacre: {
      kind: 'heart', title: 'Heart', names: ['of the First Facet', 'of the Unbroken Facet', 'of the Still Facet', 'of the Deep Facet'], haunts: ['nyx', 'obelisk', 'lantern'], prize: 10_000,
      escorts: ['shard', 'shard'], furyYoung: 3,
      brief: 'The crystal the Nacre grow from: it drinks a ship dry and mends itself',
      advice: 'Its shields mend if you let up, and its beam drains your guns: stay out past the beam, close for a pass, and keep hitting.',
      fury: 'It is splintering',
    },
  } satisfies Record<BossFaction, BossLine>,
} as const;

export interface BossDef {
  faction: BossFaction;
  /** How many of this faction's bosses have been destroyed before this one. */
  index: number;
  kind: EnemyKind;
  title: string;
  name: string;
  haunt: string;
  prize: number;
  /** How hard she and her escort are, 0–3. A boss is never a first fight. */
  tier: number;
  escorts: readonly EnemyKind[];
  furyYoung: number;
  brief: string;
  advice: string;
  fury: string;
}

export function bossAt(faction: BossFaction, index: number): BossDef {
  const i = Math.max(0, Math.floor(index));
  const line: BossLine = BOSSES.lines[faction];
  return {
    faction,
    index: i,
    kind: line.kind,
    title: line.title,
    name: line.names[i % line.names.length]!,
    haunt: line.haunts[i % line.haunts.length]!,
    prize: Math.min(BOSSES.prizeMax, line.prize + BOSSES.prizeStep * i),
    tier: Math.min(3, 1 + i),
    escorts: line.escorts,
    furyYoung: line.furyYoung,
    brief: line.brief,
    advice: line.advice,
    fury: line.fury,
  };
}

/** What she is called in the middle of a sentence: "the Hive Queen Ixxa". */
export function bossName(def: BossDef): string {
  return `the ${def.title} ${def.name}`;
}

/** What she is called where room is short, as over her target box: "Hive Queen Ixxa". */
export function bossCall(def: BossDef): string {
  return `${def.title} ${def.name}`;
}

/** What she is called at the head of one, and on the board: "The Hive Queen Ixxa". */
export function bossTitle(def: BossDef): string {
  return `The ${def.title} ${def.name}`;
}

/** Bounty marks of the faction still to bring down before its boss comes out; 0 when she is out now. */
export function marksUntilBoss(marksDown: number, bossesDown: number): number {
  return Math.max(0, BOSSES.every * (Math.max(0, Math.floor(bossesDown)) + 1) - Math.max(0, Math.floor(marksDown)));
}

/** The faction's boss that is out now, or null if they have not been stung enough yet. */
export function bossDue(faction: BossFaction, marksDown: number, bossesDown: number): BossDef | null {
  return marksUntilBoss(marksDown, bossesDown) === 0 ? bossAt(faction, bossesDown) : null;
}

/** Every boss that is out now. */
export function bossesDue(marksDown: Readonly<Record<FactionId, number>>, bossesDown: Readonly<Record<BossFaction, number>>): BossDef[] {
  const out: BossDef[] = [];
  for (const faction of BOSS_FACTIONS) {
    const boss = bossDue(faction, marksDown[faction], bossesDown[faction]);
    if (boss) out.push(boss);
  }
  return out;
}

const PREFIX = 'boss:';

/** The tag a boss carries, so her destruction can be told from a carrier's, a wanted pirate's or a contract's. */
export function bossTag(faction: BossFaction, index: number): string {
  return `${PREFIX}${faction}:${index}`;
}

/** Whose boss a tag is and which, or null when the tag is not a boss's. */
export function bossFromTag(tag: string): { faction: BossFaction; index: number } | null {
  if (!tag.startsWith(PREFIX)) return null;
  const [faction, number, ...rest] = tag.slice(PREFIX.length).split(':');
  const index = Number(number);
  if (rest.length > 0 || number === '' || !Number.isInteger(index) || index < 0) return null;
  return (BOSS_FACTIONS as readonly string[]).includes(faction ?? '') ? { faction: faction as BossFaction, index } : null;
}

/** One meeting with a boss: it turns once, when she is half done for. */
export class BossFight {
  furious = false;

  constructor(readonly def: BossDef) {}

  /**
   * @param health her hull, 0–1
   * @returns true the one time the fight turns
   */
  update(health: number): boolean {
    if (this.furious || health > BOSSES.fury) return false;
    this.furious = true;
    return true;
  }
}
