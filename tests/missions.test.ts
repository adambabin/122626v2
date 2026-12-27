import { describe, expect, it } from 'vitest';
import { navPointById, POIS, stationPosition, STATIONS, stationById } from '../src/world/data';
import { FACTION_IDS, factionAt } from '../src/systems/factions';
import { generateBoard, MAX_ACTIVE_MISSIONS, missionCargo, sanitizeMission, type Mission } from '../src/systems/missions';
import { computeStats, DEFAULT_SHIP, noUpgrades } from '../src/ship/parts';

const NONE: ReadonlySet<string> = new Set();
const DAYS = Array.from({ length: 60 }, (_, day) => day);
const stationIds = new Set(STATIONS.map((s) => s.id));
const stock = computeStats(DEFAULT_SHIP, noUpgrades());

function everyBoard(visit: (mission: Mission, board: Mission[]) => void): void {
  for (const station of STATIONS) {
    for (const day of DAYS) {
      const board = generateBoard(station, day, NONE);
      for (const mission of board) visit(mission, board);
    }
  }
}

describe('generateBoard', () => {
  it('is deterministic for a station and day', () => {
    for (const station of STATIONS) {
      expect(generateBoard(station, 4, NONE)).toEqual(generateBoard(station, 4, NONE));
    }
  });

  it('changes from day to day and from station to station', () => {
    const hub = stationById('meridia-orbital');
    const titles = (board: Mission[]) => board.map((m) => `${m.title}|${m.reward}`).join(';');
    const days = new Set(DAYS.map((day) => titles(generateBoard(hub, day, NONE))));
    expect(days.size).toBeGreaterThan(DAYS.length * 0.9);
    const stations = new Set(STATIONS.map((s) => titles(generateBoard(s, 0, NONE))));
    expect(stations.size).toBe(STATIONS.length);
  });

  it('offers two freight runs, a courier job, a bounty and a survey', () => {
    for (const station of STATIONS) {
      const kinds = generateBoard(station, 9, NONE).map((m) => m.kind);
      expect(kinds).toEqual(['delivery', 'delivery', 'courier', 'bounty', 'survey']);
    }
    expect(MAX_ACTIVE_MISSIONS).toBeGreaterThanOrEqual(1);
  });

  it('gives every offer a unique id tied to its station and day', () => {
    const seen = new Set<string>();
    for (const station of STATIONS) {
      for (const day of DAYS) {
        for (const mission of generateBoard(station, day, NONE)) {
          expect(seen.has(mission.id)).toBe(false);
          seen.add(mission.id);
          expect(mission.id.startsWith(`${station.id}:${day}:`)).toBe(true);
          expect(mission.from).toBe(station.id);
          expect(mission.id.length).toBeLessThanOrEqual(80);
        }
      }
    }
  });

  it('hides contracts that were already taken, without reshuffling the rest', () => {
    const station = stationById('skydock');
    const full = generateBoard(station, 2, NONE);
    const taken = new Set([full[1]!.id, full[3]!.id]);
    const rest = generateBoard(station, 2, taken);
    expect(rest).toEqual(full.filter((m) => !taken.has(m.id)));
    expect(generateBoard(station, 2, new Set(full.map((m) => m.id)))).toEqual([]);
  });

  it('sends freight and couriers to another station, never back to the sender', () => {
    everyBoard((mission) => {
      if (mission.kind !== 'delivery' && mission.kind !== 'courier') return;
      expect(stationIds.has(mission.target)).toBe(true);
      expect(mission.target).not.toBe(mission.from);
    });
  });

  it('points bounties at ground a faction holds and surveys at real places', () => {
    const hideouts = new Set(POIS.filter((p) => p.kind === 'hideout').map((p) => p.id));
    const marked = new Set<string>();
    everyBoard((mission) => {
      const target = navPointById(mission.target);
      expect(target, mission.target).toBeDefined();
      if (mission.kind === 'bounty') {
        const faction = factionAt(mission.target);
        expect(faction, mission.target).not.toBeNull();
        marked.add(faction!);
        expect(mission.mark.length).toBeGreaterThan(2);
        expect(mission.title).toContain(mission.mark);
        expect(mission.text).toContain(mission.mark);
        expect(mission.text).toContain(target!.name);
        // Aliens are not given pirate names, nor pirates alien ones.
        expect(/^(Broodmother|Warden|The) /.test(mission.mark)).toBe(faction !== 'pirate');
      } else {
        expect(mission.mark).toBe('');
      }
      if (mission.kind === 'survey') {
        expect(['planet', 'moon', 'poi']).toContain(target!.type);
        expect(hideouts.has(mission.target)).toBe(false);
      }
    });
    // Over two months of boards, every faction gets a price on its head.
    expect([...marked].sort()).toEqual([...FACTION_IDS].sort());
  });

  it('pays a sensible, positive reward rounded to 50 credits', () => {
    everyBoard((mission) => {
      expect(mission.reward).toBeGreaterThanOrEqual(250);
      expect(mission.reward).toBeLessThanOrEqual(12_000);
      expect(mission.reward % 50).toBe(0);
      expect(mission.title.length).toBeGreaterThan(0);
      expect(mission.title.length).toBeLessThanOrEqual(80);
      expect(mission.text.length).toBeGreaterThan(0);
      expect(mission.text.length).toBeLessThanOrEqual(240);
    });
  });

  it('pays more for longer hauls of the same size', () => {
    const byCargo = new Map<number, { distance: number; reward: number }[]>();
    everyBoard((mission) => {
      if (mission.kind !== 'delivery') return;
      const distance = stationPosition(stationById(mission.from)).distanceTo(navPointById(mission.target)!.pos);
      const list = byCargo.get(mission.cargo) ?? [];
      list.push({ distance, reward: mission.reward });
      byCargo.set(mission.cargo, list);
    });
    for (const list of byCargo.values()) {
      list.sort((a, b) => a.distance - b.distance);
      for (let i = 1; i < list.length; i++) expect(list[i]!.reward).toBeGreaterThanOrEqual(list[i - 1]!.reward);
    }
  });

  it('only freight takes cargo space, and never more than the starter ship holds', () => {
    everyBoard((mission) => {
      if (mission.kind === 'delivery') {
        expect(Number.isInteger(mission.cargo)).toBe(true);
        expect(mission.cargo).toBeGreaterThanOrEqual(1);
        expect(mission.cargo).toBeLessThanOrEqual(stock.cargo);
      } else {
        expect(mission.cargo).toBe(0);
      }
    });
  });

  it('only couriers are timed, and the clock is beatable with the starter ship', () => {
    everyBoard((mission) => {
      if (mission.kind !== 'courier') {
        expect(mission.timeLeft).toBe(0);
        return;
      }
      const distance = stationPosition(stationById(mission.from)).distanceTo(navPointById(mission.target)!.pos);
      // Undock and clear the mass lock, spool up, cross at well under top cruise
      // speed (the drive throttles down near planets), then slow down and dock.
      const needed = 60 + distance / (stock.cruiseSpeed * 0.5);
      expect(mission.timeLeft).toBeGreaterThan(needed);
      // …but it should still feel like a rush job.
      expect(mission.timeLeft).toBeLessThan(needed * 4 + 60);
    });
  });
});

describe('missionCargo', () => {
  it('sums the space contracts occupy', () => {
    expect(missionCargo([])).toBe(0);
    const board = generateBoard(stationById('meridia-orbital'), 1, NONE);
    expect(missionCargo(board)).toBe(board[0]!.cargo + board[1]!.cargo);
    expect(missionCargo(board.slice(2))).toBe(0);
  });
});

describe('sanitizeMission', () => {
  const valid = (): Mission => ({ ...generateBoard(stationById('dustport'), 7, NONE)[0]! });

  it('passes a generated mission through unchanged', () => {
    everyBoard((mission) => {
      expect(sanitizeMission(JSON.parse(JSON.stringify(mission)))).toEqual(mission);
    });
  });

  it('rejects things that are not missions', () => {
    for (const junk of [null, undefined, 0, 'mission', [], {}, { id: 'x' }, { ...valid(), id: 5 }, { ...valid(), kind: 'heist' }, { ...valid(), kind: undefined }]) {
      expect(sanitizeMission(junk)).toBeNull();
    }
  });

  it('rejects missions that point at places or stations that do not exist', () => {
    expect(sanitizeMission({ ...valid(), target: 'atlantis' })).toBeNull();
    expect(sanitizeMission({ ...valid(), target: 42 })).toBeNull();
    expect(sanitizeMission({ ...valid(), from: 'deep-space-nine' })).toBeNull();
    expect(sanitizeMission({ ...valid(), from: 'meridia' })).toBeNull();
  });

  it('repairs damaged numbers and strings instead of trusting them', () => {
    const fixed = sanitizeMission({ ...valid(), reward: -500, cargo: -3, timeLeft: NaN, title: 9, text: null, mark: {} })!;
    expect(fixed.reward).toBe(0);
    expect(fixed.cargo).toBe(0);
    expect(fixed.timeLeft).toBe(0);
    expect(fixed.title).toBe('Contract');
    expect(fixed.text).toBe('');
    expect(fixed.mark).toBe('');
    const rounded = sanitizeMission({ ...valid(), reward: 1234.6, cargo: 2.4, timeLeft: 31.5 })!;
    expect(rounded.reward).toBe(1235);
    expect(rounded.cargo).toBe(2);
    expect(rounded.timeLeft).toBe(31.5);
    const infinite = sanitizeMission({ ...valid(), reward: Infinity, cargo: Infinity, timeLeft: -Infinity })!;
    expect([infinite.reward, infinite.cargo, infinite.timeLeft]).toEqual([0, 0, 0]);
  });

  it('truncates over-long text', () => {
    const long = sanitizeMission({ ...valid(), title: 'T'.repeat(500), text: 'x'.repeat(5000), mark: 'm'.repeat(500) })!;
    expect(long.title).toHaveLength(80);
    expect(long.text).toHaveLength(240);
    expect(long.mark).toHaveLength(40);
  });

  it('returns a copy with only the known fields', () => {
    const raw = { ...valid(), bonus: 1_000_000, __proto__: { evil: true } };
    const mission = sanitizeMission(raw)!;
    expect(Object.keys(mission).sort()).toEqual(['cargo', 'from', 'id', 'kind', 'mark', 'reward', 'target', 'text', 'timeLeft', 'title']);
    expect(mission).not.toBe(raw);
  });
});
