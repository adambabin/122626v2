import { describe, expect, it } from 'vitest';
import { navPointById, POIS, STARS, stationPosition, STATIONS, stationById, stationStar, SUN, systemOf } from '../src/world/data';
import { FACTION_IDS, factionAt, TERRITORIES } from '../src/systems/factions';
import { FRONTIER_PAY, generateBoard, MAX_ACTIVE_MISSIONS, missionCargo, sanitizeMission, type Mission } from '../src/systems/missions';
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

  it('offers two freight runs, a courier job, a bounty, a survey, a passenger and an escort', () => {
    for (const station of STATIONS) {
      const kinds = generateBoard(station, 9, NONE).map((m) => m.kind);
      expect(kinds).toEqual(['delivery', 'delivery', 'courier', 'bounty', 'survey', 'passenger', 'escort']);
    }
    expect(MAX_ACTIVE_MISSIONS).toBeGreaterThanOrEqual(1);
  });

  it('offers passage for a traveller who takes up room and starts out content', () => {
    for (const station of STATIONS) {
      for (const day of DAYS) {
        const passage = generateBoard(station, day, NONE).find((m) => m.kind === 'passenger')!;
        expect(passage.title).toMatch(/^Passage to /);
        expect(passage.target).not.toBe(station.id);
        expect(STATIONS.some((s) => s.id === passage.target)).toBe(true);
        expect(passage.cargo).toBeGreaterThanOrEqual(1);
        expect(passage.cargo).toBeLessThanOrEqual(3);
        expect(passage.comfort).toBe(1);
        expect(passage.timeLeft).toBe(0);
        expect(passage.text).toMatch(/quiet ride/);
        expect(passage.text.length).toBeLessThanOrEqual(240);
        // Better paid than hauling the same amount of freight the same way, since it can be spoiled.
        expect(passage.reward).toBeGreaterThanOrEqual(450);
        expect(passage.reward % 50).toBe(0);
      }
    }
  });

  it('keeps every job inside the system that posted it', () => {
    everyBoard((mission) => {
      expect(systemOf(mission.target), `${mission.from} ${mission.kind} -> ${mission.target}`).toBe(systemOf(mission.from));
    });
  });

  it('pays half as much again for the same work in Carrow', () => {
    expect(FRONTIER_PAY).toBe(1.5);
    // The same kinds of job, averaged over many days, on either side of the gate.
    const mean = (star: (typeof STARS)[number], kind: Mission['kind']) => {
      let sum = 0;
      let count = 0;
      everyBoard((mission) => {
        if (mission.kind !== kind || systemOf(mission.from) !== star) return;
        sum += mission.reward;
        count++;
      });
      expect(count).toBeGreaterThan(0);
      return sum / count;
    };
    const carrow = STARS.find((star) => star !== SUN)!;
    for (const kind of ['courier', 'passenger', 'escort', 'survey'] as const) {
      const ratio = mean(carrow, kind) / mean(SUN, kind);
      expect(ratio, kind).toBeGreaterThan(1.2);
      expect(ratio, kind).toBeLessThan(2.4);
    }
  });

  it('sends Carrow\'s bounties after Carrow\'s raiders, who are never a pilot\'s first fight', () => {
    const marks = new Set<string>();
    everyBoard((mission) => {
      if (mission.kind !== 'bounty') return;
      const territory = TERRITORIES.find((t) => t.anchor === mission.target)!;
      expect(territory, mission.target).toBeDefined();
      expect(systemOf(territory.anchor)).toBe(systemOf(mission.from));
      if (systemOf(mission.from) !== SUN) {
        marks.add(territory.id);
        expect(territory.tier, territory.id).toBeGreaterThanOrEqual(1);
      }
    });
    expect(marks.size).toBeGreaterThan(1);
  });

  it('offers an escort for a named shuttle leaving that station', () => {
    const names = new Set<string>();
    for (const station of STATIONS) {
      for (const day of DAYS) {
        const escort = generateBoard(station, day, NONE).find((m) => m.kind === 'escort')!;
        expect(escort.mark.length).toBeGreaterThan(2);
        names.add(escort.mark);
        expect(escort.title).toBe(`Escort the ${escort.mark} out`);
        expect(escort.text).toContain(escort.mark);
        expect(escort.text.length).toBeLessThanOrEqual(240);
        expect(escort.target).not.toBe(station.id);
        expect(STATIONS.some((s) => s.id === escort.target)).toBe(true);
        expect(escort.cargo).toBe(0);
        const premium = stationStar(station) === SUN ? 1 : FRONTIER_PAY;
        expect(escort.reward).toBeGreaterThanOrEqual(850 * premium);
        expect(escort.reward).toBeLessThanOrEqual(1250 * premium);
      }
    }
    expect(names.size).toBeGreaterThan(4);
  });

  it('leaves the rest of a day\'s board as it was before passengers and escorts', () => {
    // Offers are numbered in order, and the new kinds come last.
    const board = generateBoard(stationById('meridia-orbital'), 3, NONE);
    expect(board.map((m) => m.id)).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => `meridia-orbital:3:${i}`));
    expect(board.slice(0, 5).map((m) => m.kind)).toEqual(['delivery', 'delivery', 'courier', 'bounty', 'survey']);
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
      } else if (mission.kind !== 'escort') {
        // Only a bounty names a pilot. (An escort names its shuttle, checked with the escorts.)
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
    // Like for like: Carrow pays a premium, so its hauls are ranked among themselves.
    const byCargo = new Map<string, { distance: number; reward: number }[]>();
    everyBoard((mission) => {
      if (mission.kind !== 'delivery') return;
      const distance = stationPosition(stationById(mission.from)).distanceTo(navPointById(mission.target)!.pos);
      const key = `${systemOf(mission.from).id}:${mission.cargo}`;
      const list = byCargo.get(key) ?? [];
      list.push({ distance, reward: mission.reward });
      byCargo.set(key, list);
    });
    for (const list of byCargo.values()) {
      list.sort((a, b) => a.distance - b.distance);
      for (let i = 1; i < list.length; i++) expect(list[i]!.reward).toBeGreaterThanOrEqual(list[i - 1]!.reward);
    }
  });

  it('only freight and passengers take cargo space, and never more than the starter ship holds', () => {
    everyBoard((mission) => {
      if (mission.kind === 'delivery' || mission.kind === 'passenger') {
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
    const passage = board.find((m) => m.kind === 'passenger')!;
    expect(missionCargo(board)).toBe(board[0]!.cargo + board[1]!.cargo + passage.cargo);
    expect(missionCargo(board.slice(2, 5))).toBe(0);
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
    expect(Object.keys(mission).sort()).toEqual(['cargo', 'comfort', 'from', 'id', 'kind', 'mark', 'reward', 'target', 'text', 'timeLeft', 'title']);
    expect(mission).not.toBe(raw);
  });

  it('keeps a passenger\'s comfort, mends a broken one, and gives old saves a full one', () => {
    expect(sanitizeMission({ ...valid(), kind: 'passenger', comfort: 0.42 })!.comfort).toBe(0.42);
    expect(sanitizeMission({ ...valid(), kind: 'passenger', comfort: 7 })!.comfort).toBe(1);
    expect(sanitizeMission({ ...valid(), kind: 'passenger', comfort: -1 })!.comfort).toBe(0);
    expect(sanitizeMission({ ...valid(), kind: 'passenger', comfort: 'fine' })!.comfort).toBe(1);
    // A contract saved before passengers existed.
    const { comfort: _none, ...old } = valid();
    expect(sanitizeMission(old)!.comfort).toBe(1);
    expect(sanitizeMission({ ...valid(), kind: 'escort', mark: 'Tern' })!.kind).toBe('escort');
  });
});
