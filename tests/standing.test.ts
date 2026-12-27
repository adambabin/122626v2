import { describe, expect, it } from 'vitest';
import { buyPrice, COMMODITIES, sellPrice } from '../src/systems/economy';
import type { Mission } from '../src/systems/missions';
import { gainStanding, GAINS, nextRank, perks, rankFor, RANKS, STANDING_MAX, standingAt, withStanding, type Standing } from '../src/systems/standing';
import { collectWanted, MAX_BOUNTY, wantedAt, wantedBoard, wantedIndex, wantedTag } from '../src/systems/wanted';
import { navPoints, STATIONS } from '../src/world/data';
import { TERRITORIES } from '../src/systems/factions';
import { acceptMission, buyCommodity, completeDeliveries, completeMission, sellCommodity } from '../src/systems/progress';
import { defaultSave, sanitizeSave } from '../src/systems/save';
import { computeStats } from '../src/ship/parts';
import { promotions, tradeEdge } from '../src/systems/standing';

const JOB: Mission = { id: 'm1', kind: 'delivery', title: 'Freight', text: '', from: 'meridia-orbital', target: 'x', reward: 1000, cargo: 2, timeLeft: 0, mark: '', comfort: 1 };

describe('standing', () => {
  it('starts everyone as a stranger with no favours', () => {
    expect(standingAt({}, 'anywhere')).toBe(0);
    expect(rankFor(0).name).toBe('Stranger');
    expect(rankFor(0).pay).toBe(0);
    expect(perks(rankFor(0))).toMatch(/no favours/i);
  });

  it('rises through the ranks in order and stops at the top', () => {
    const standing: Standing = {};
    const seen: string[] = [];
    for (let i = 0; i < 40; i++) {
      const gain = gainStanding(standing, 'a', GAINS.contract);
      if (gain.promoted) seen.push(gain.rank.name);
    }
    expect(seen).toEqual(['Known', 'Trusted', 'Honoured']);
    expect(standingAt(standing, 'a')).toBe(STANDING_MAX);
    expect(nextRank(STANDING_MAX)).toBeNull();
    // Each station keeps its own count.
    expect(standingAt(standing, 'b')).toBe(0);
  });

  it('never falls, whatever it is handed', () => {
    const standing: Standing = { a: 20 };
    for (const bad of [-5, NaN, -Infinity]) {
      gainStanding(standing, 'a', bad);
      expect(standingAt(standing, 'a')).toBe(20);
    }
    expect(standingAt({ a: -3 }, 'a')).toBe(0);
    expect(standingAt({ a: 1e9 }, 'a')).toBe(STANDING_MAX);
    expect(standingAt({ a: 'lots' as unknown as number }, 'a')).toBe(0);
  });

  it('says how far the next rank is', () => {
    expect(nextRank(0)).toEqual({ rank: RANKS[1], need: 15 });
    expect(nextRank(39.5)).toEqual({ rank: RANKS[2], need: 1 });
    expect(nextRank(40)!.rank.name).toBe('Honoured');
  });

  it('pays more on contracts as standing grows, and leaves a stranger\'s offer alone', () => {
    expect(withStanding(JOB, 0)).toBe(JOB);
    expect(withStanding(JOB, 15).reward).toBe(1050);
    expect(withStanding(JOB, 40).reward).toBe(1100);
    expect(withStanding(JOB, 100).reward).toBe(1150);
    expect(JOB.reward).toBe(1000);
    expect(perks(rankFor(40))).toBe('contracts pay 10% more, market prices 2% better');
  });

  it('orders its ranks, each better than the last', () => {
    for (let i = 1; i < RANKS.length; i++) {
      expect(RANKS[i]!.from).toBeGreaterThan(RANKS[i - 1]!.from);
      expect(RANKS[i]!.pay).toBeGreaterThan(RANKS[i - 1]!.pay);
      expect(RANKS[i]!.trade).toBeGreaterThan(RANKS[i - 1]!.trade);
    }
    expect(RANKS[RANKS.length - 1]!.from).toBeLessThan(STANDING_MAX);
  });
});

describe('market prices with standing', () => {
  it('improves both ways with rank', () => {
    const station = STATIONS[0]!;
    const top = RANKS[RANKS.length - 1]!.trade;
    let better = 0;
    for (const commodity of COMMODITIES) {
      expect(buyPrice(station, commodity.id, 3, top)).toBeLessThanOrEqual(buyPrice(station, commodity.id, 3));
      expect(sellPrice(station, commodity.id, 3, top)).toBeGreaterThanOrEqual(sellPrice(station, commodity.id, 3));
      if (buyPrice(station, commodity.id, 3, top) < buyPrice(station, commodity.id, 3)) better++;
    }
    expect(better).toBeGreaterThan(COMMODITIES.length / 2);
  });

  it('never lets anyone buy and sell at the same station for a profit', () => {
    for (const station of STATIONS) {
      for (const commodity of COMMODITIES) {
        for (let day = 0; day < 12; day++) {
          for (const rank of RANKS) {
            expect(sellPrice(station, commodity.id, day, rank.trade)).toBeLessThan(buyPrice(station, commodity.id, day, rank.trade));
          }
        }
      }
    }
  });
});

describe('wanted board', () => {
  it('posts three pirates, each worth more than the last', () => {
    const board = wantedBoard([]);
    expect(board.map((w) => w.index)).toEqual([0, 1, 2]);
    expect(board[1]!.bounty).toBeGreaterThan(board[0]!.bounty);
    expect(board[2]!.bounty).toBeGreaterThan(board[1]!.bounty);
  });

  it('replaces whoever is brought down with the next on the list', () => {
    expect(wantedBoard([1]).map((w) => w.index)).toEqual([0, 2, 3]);
    expect(wantedBoard([0, 1, 2, 5]).map((w) => w.index)).toEqual([3, 4, 6]);
  });

  it('gives every pirate a different name for a long way down the list', () => {
    const names = new Set(Array.from({ length: 90 }, (_, i) => wantedAt(i).name));
    expect(names.size).toBe(90);
  });

  it('keeps them on pirate ground that exists on the map', () => {
    const pirateGround = new Set(TERRITORIES.filter((t) => t.faction === 'pirate').map((t) => t.anchor));
    for (let i = 0; i < 40; i++) {
      const wanted = wantedAt(i);
      expect(pirateGround.has(wanted.haunt)).toBe(true);
      expect(navPoints().some((point) => point.id === wanted.haunt)).toBe(true);
      expect(wanted.tier).toBeGreaterThanOrEqual(0);
      expect(wanted.tier).toBeLessThanOrEqual(3);
      expect(wanted.bounty).toBeLessThanOrEqual(MAX_BOUNTY);
      expect(wanted.crime.length).toBeGreaterThan(5);
    }
    expect(wantedAt(1000).bounty).toBe(MAX_BOUNTY);
    expect(wantedAt(-4).index).toBe(0);
  });

  it('pays a bounty once', () => {
    const taken: number[] = [];
    expect(collectWanted(taken, 0)).toBe(wantedAt(0).bounty);
    expect(collectWanted(taken, 0)).toBe(0);
    expect(collectWanted(taken, -1)).toBe(0);
    expect(taken).toEqual([0]);
  });

  it('tells a wanted pirate from a contract mark by its tag', () => {
    expect(wantedIndex(wantedTag(7))).toBe(7);
    expect(wantedIndex('bounty-meridia-3')).toBe(-1);
    expect(wantedIndex('wanted:x')).toBe(-1);
    expect(wantedIndex('wanted:-2')).toBe(-1);
    expect(wantedIndex('')).toBe(-1);
  });
});

describe('standing in play', () => {
  const stats = (save = defaultSave()) => ({ ...computeStats(save.ship, save.upgrades), cargo: 40 });

  it('grows at the station that posted a contract, and at the one that received the freight', () => {
    const save = defaultSave();
    const [from, to] = [STATIONS[0]!.id, STATIONS[1]!.id];
    acceptMission(save, { ...JOB, id: 'd1', from, target: to }, stats(save));
    expect(completeDeliveries(save, to)).toHaveLength(1);
    expect(standingAt(save.standing, from)).toBe(GAINS.contract);
    expect(standingAt(save.standing, to)).toBe(GAINS.delivered);
    // A bounty has no receiving station: only the one that posted it is told.
    acceptMission(save, { ...JOB, id: 'b1', kind: 'bounty', cargo: 0, from, target: 'shards-a', mark: 'Someone' }, stats(save));
    completeMission(save, 'b1');
    expect(standingAt(save.standing, from)).toBe(GAINS.contract * 2);
    expect(Object.keys(save.standing).sort()).toEqual([from, to].sort());
  });

  it('reports a promotion once, at the station where it happened', () => {
    const save = defaultSave();
    const from = STATIONS[0]!.id;
    const risen: string[] = [];
    for (let i = 0; i < 4; i++) {
      const before = { ...save.standing };
      acceptMission(save, { ...JOB, id: `c${i}`, kind: 'bounty', cargo: 0, from, target: 'shards-a' }, stats(save));
      completeMission(save, `c${i}`);
      for (const p of promotions(before, save.standing)) risen.push(`${p.stationId}:${p.rank.name}`);
    }
    expect(risen).toEqual([`${from}:Known`]);
  });

  it('trades at better prices where the pilot is known', () => {
    const station = STATIONS[0]!;
    const stranger = defaultSave();
    const honoured = defaultSave();
    honoured.standing[station.id] = 100;
    expect(tradeEdge(honoured.standing, station.id)).toBeGreaterThan(0);
    expect(tradeEdge(honoured.standing, STATIONS[1]!.id)).toBe(0);
    stranger.credits = honoured.credits = 100_000;
    buyCommodity(stranger, station, 'medicine', 20, stats(stranger), 2);
    buyCommodity(honoured, station, 'medicine', 20, stats(honoured), 2);
    expect(honoured.credits).toBeGreaterThan(stranger.credits);
    const [a, b] = [stranger.credits, honoured.credits];
    sellCommodity(stranger, station, 'medicine', 20, 2);
    sellCommodity(honoured, station, 'medicine', 20, 2);
    expect(honoured.credits - b).toBeGreaterThan(stranger.credits - a);
    // Even so, buying and selling straight back loses money.
    expect(honoured.credits).toBeLessThan(100_000);
  });

  it('keeps standing and the wanted record across a save, and throws out nonsense', () => {
    const save = defaultSave();
    save.standing[STATIONS[2]!.id] = 42;
    save.wantedTaken = [0, 3];
    const back = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(back.standing).toEqual({ [STATIONS[2]!.id]: 42 });
    expect(back.wantedTaken).toEqual([0, 3]);
    const odd = sanitizeSave({ ...JSON.parse(JSON.stringify(save)), standing: { nowhere: 50, [STATIONS[0]!.id]: 9999, [STATIONS[1]!.id]: -4 }, wantedTaken: [1, 1, -2, 2.5, 'x', 7] });
    expect(odd.standing).toEqual({ [STATIONS[0]!.id]: 100 });
    expect(odd.wantedTaken).toEqual([1, 7]);
    // A save from before any of this existed.
    const old = JSON.parse(JSON.stringify(save));
    delete old.standing;
    delete old.wantedTaken;
    expect(sanitizeSave(old).standing).toEqual({});
    expect(sanitizeSave(old).wantedTaken).toEqual([]);
  });
});
