import type { Mission } from './missions';

/**
 * Standing: how well each station knows the pilot. It only ever grows, from
 * work done for that station, and what it buys is modest on purpose: a
 * little more on contracts, a little off the market spread. Kept as plain
 * numbers on the save so it can be tested without a station in sight.
 */

export const STANDING_MAX = 100;

export interface Rank {
  name: string;
  /** Standing at which the rank begins. */
  from: number;
  /** Extra paid on this station's contracts, as a fraction. */
  pay: number;
  /** Price edge on this station's market, each way, as a fraction. Must stay under the market's spread. */
  trade: number;
}

export const RANKS: readonly Rank[] = [
  { name: 'Stranger', from: 0, pay: 0, trade: 0 },
  { name: 'Known', from: 15, pay: 0.05, trade: 0.01 },
  { name: 'Trusted', from: 40, pay: 0.1, trade: 0.02 },
  { name: 'Honoured', from: 75, pay: 0.15, trade: 0.03 },
];

/** What each kind of good turn is worth. */
export const GAINS = {
  /** Finishing a contract, to the station that posted it. */
  contract: 6,
  /** Handing freight in, to the station that received it. */
  delivered: 3,
  /** Bringing down a wanted pirate, to every station in that system. */
  wanted: 3,
  /** Destroying the pirates' carrier, to every station in that system. */
  carrier: 8,
  /** Saving a freighter, to the nearest station. */
  rescue: 4,
} as const;

export type Standing = Record<string, number>;

export function standingAt(standing: Readonly<Standing>, stationId: string): number {
  const value = standing[stationId];
  return typeof value === 'number' && value > 0 ? Math.min(STANDING_MAX, value) : 0;
}

export function rankFor(value: number): Rank {
  let rank = RANKS[0]!;
  for (const candidate of RANKS) if (value >= candidate.from) rank = candidate;
  return rank;
}

/** The rank above, and how much standing is still needed for it; null at the top. */
export function nextRank(value: number): { rank: Rank; need: number } | null {
  const next = RANKS.find((rank) => rank.from > value);
  return next ? { rank: next, need: Math.ceil(next.from - value) } : null;
}

export interface Gain {
  rank: Rank;
  /** True when this gain carried the pilot into a new rank. */
  promoted: boolean;
}

/** Adds standing at one station. Never lowers it, never passes the maximum. */
export function gainStanding(standing: Standing, stationId: string, amount: number): Gain {
  const before = standingAt(standing, stationId);
  const after = Math.min(STANDING_MAX, before + Math.max(0, Number.isFinite(amount) ? amount : 0));
  if (after > 0) standing[stationId] = after;
  const rank = rankFor(after);
  return { rank, promoted: rank !== rankFor(before) };
}

/** A contract as this station offers it to a pilot of this standing: the same job, better paid. */
export function withStanding(mission: Mission, value: number): Mission {
  const bonus = rankFor(value).pay;
  return bonus > 0 ? { ...mission, reward: Math.round((mission.reward * (1 + bonus)) / 10) * 10 } : mission;
}

/** The pilot's price edge on a station's market. */
export function tradeEdge(standing: Readonly<Standing>, stationId: string): number {
  return rankFor(standingAt(standing, stationId)).trade;
}

/** Stations where the pilot has risen a rank between two snapshots of their standing. */
export function promotions(before: Readonly<Standing>, after: Readonly<Standing>): { stationId: string; rank: Rank }[] {
  const risen: { stationId: string; rank: Rank }[] = [];
  for (const stationId of Object.keys(after)) {
    const rank = rankFor(standingAt(after, stationId));
    if (rank !== rankFor(standingAt(before, stationId))) risen.push({ stationId, rank });
  }
  return risen;
}

/** One line on what a rank is worth, for the station screen. */
export function perks(rank: Rank): string {
  if (rank.pay === 0) return 'No favours yet';
  return `contracts pay ${Math.round(rank.pay * 100)}% more, market prices ${Math.round(rank.trade * 100)}% better`;
}
