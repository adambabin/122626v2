import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { ABANDON_RANGE, DISTRESS_ARRIVE, eligible, EventDirector, EVENTS, PODS, rescueReward, type Conditions } from '../src/systems/events';
import { MURK } from '../src/systems/nebula';

const FREE: Conditions = { flying: true, cruising: false, racing: false, docking: false, hostiles: 0, clear: true };
const DT = 0.25;

/** Runs the director until it reports something other than 'none', or time runs out. */
function until(director: EventDirector, seconds: number, now: Conditions, distance: number, hostiles = 0) {
  for (let t = 0; t < seconds; t += DT) {
    const outcome = director.update(DT, now, distance, hostiles);
    if (outcome.type !== 'none') return { outcome, time: t + DT };
  }
  return { outcome: { type: 'none' as const }, time: seconds };
}

describe('eligible', () => {
  it('needs a pilot flying free: no cruise, race, docking or fight', () => {
    expect(eligible(FREE)).toBe(true);
    expect(eligible({ ...FREE, flying: false })).toBe(false);
    expect(eligible({ ...FREE, cruising: true })).toBe(false);
    expect(eligible({ ...FREE, racing: true })).toBe(false);
    expect(eligible({ ...FREE, docking: true })).toBe(false);
    expect(eligible({ ...FREE, hostiles: 1 })).toBe(false);
    expect(eligible({ ...FREE, clear: false })).toBe(false);
  });
});

describe('EventDirector', () => {
  it('waits before the first event, and only counts time flying free', () => {
    const director = new EventDirector(new Rng(1), 50);
    expect(until(director, 49, FREE, Infinity).outcome.type).toBe('none');
    // Time at cruise, in a fight or docked does not count.
    for (const busy of [{ ...FREE, cruising: true }, { ...FREE, hostiles: 2 }, { ...FREE, flying: false }, { ...FREE, racing: true }]) {
      expect(until(director, 300, busy, Infinity).outcome.type).toBe('none');
    }
    const started = until(director, 5, FREE, Infinity);
    expect(started.outcome.type).toBe('start');
    expect(director.active).not.toBeNull();
  });

  it('runs one event at a time and leaves a gap before the next', () => {
    const director = new EventDirector(new Rng(2), 1);
    expect(until(director, 5, FREE, 5000).outcome.type).toBe('start');
    const kind = director.active!.kind;
    // Nothing new starts while one is open.
    const next = until(director, EVENTS[kind].life + 5, FREE, 5000);
    expect(next.outcome).toEqual({ type: 'lapsed', kind });
    expect(director.active).toBeNull();
    const gap = until(director, 400, FREE, Infinity);
    expect(gap.outcome.type).toBe('start');
    expect(gap.time).toBeGreaterThanOrEqual(80);
    expect(gap.time).toBeLessThanOrEqual(151);
  });

  it('offers both kinds over time', () => {
    const seen = new Set<string>();
    const director = new EventDirector(new Rng(3), 1);
    for (let i = 0; i < 40; i++) {
      const started = until(director, 400, FREE, 5000);
      if (started.outcome.type === 'start') seen.add(started.outcome.kind);
      until(director, 400, FREE, 5000);
    }
    expect([...seen].sort()).toEqual(['distress', 'salvage']);
  });

  it('turns a distress call into a fight on arrival, and pays when the raiders are gone', () => {
    const director = new EventDirector(new Rng(4));
    expect(director.begin('distress')).toEqual({ type: 'start', kind: 'distress' });
    expect(until(director, 10, FREE, DISTRESS_ARRIVE + 500).outcome.type).toBe('none');
    // Passing by at cruise does not count as turning up.
    expect(until(director, 5, { ...FREE, cruising: true }, 100).outcome.type).toBe('none');
    expect(director.update(DT, FREE, DISTRESS_ARRIVE - 1, 0)).toEqual({ type: 'arrived' });
    expect(director.active!.stage).toBe('fight');
    // The raiders arrive; while any are left there is no result, however long it takes.
    expect(until(director, 300, { ...FREE, hostiles: 3 }, 500, 3).outcome.type).toBe('none');
    expect(until(director, 5, FREE, 500, 0).outcome).toEqual({ type: 'won' });
    expect(director.active).toBeNull();
  });

  it('does not call a rescue won in the instant before the raiders appear', () => {
    const director = new EventDirector(new Rng(5));
    director.begin('distress');
    director.update(DT, FREE, 100, 0);
    expect(director.update(DT, FREE, 100, 0).type).toBe('none');
    expect(director.update(DT, { ...FREE, hostiles: 2 }, 100, 2).type).toBe('none');
  });

  it('lets a call lapse if nobody comes', () => {
    const director = new EventDirector(new Rng(6));
    director.begin('distress');
    const lapsed = until(director, 500, FREE, 6000);
    expect(lapsed.outcome).toEqual({ type: 'lapsed', kind: 'distress' });
    expect(lapsed.time).toBeGreaterThan(EVENTS.distress.life);
    expect(lapsed.time).toBeLessThan(EVENTS.distress.life + 1);
  });

  it('counts pods down and ends with the last', () => {
    const director = new EventDirector(new Rng(7));
    director.begin('salvage');
    expect(director.active!.pods).toBe(PODS);
    for (let left = PODS - 1; left >= 0; left--) expect(director.scoop()).toBe(left);
    expect(director.active).toBeNull();
    // Nothing left to scoop, and nothing to scoop from a distress call.
    expect(director.scoop()).toBe(0);
    director.begin('distress');
    expect(director.scoop()).toBe(0);
    expect(director.active).not.toBeNull();
  });

  it('drops the event quietly when the pilot dies, docks or flies far away', () => {
    for (const kind of ['distress', 'salvage'] as const) {
      const gone = new EventDirector(new Rng(8));
      gone.begin(kind);
      expect(gone.update(DT, { ...FREE, flying: false }, 500, 0)).toEqual({ type: 'dropped' });
      expect(gone.active).toBeNull();
      const far = new EventDirector(new Rng(9));
      far.begin(kind);
      expect(far.update(DT, FREE, ABANDON_RANGE + 1, 0)).toEqual({ type: 'dropped' });
    }
    // Losing the ship mid-rescue ends it too.
    const lost = new EventDirector(new Rng(10));
    lost.begin('distress');
    lost.update(DT, FREE, 100, 0);
    expect(lost.update(DT, { ...FREE, flying: false, hostiles: 2 }, 100, 2)).toEqual({ type: 'dropped' });
  });

  it('keeps an open event open through a fight or a cruise', () => {
    const director = new EventDirector(new Rng(11));
    director.begin('salvage');
    expect(until(director, 20, { ...FREE, hostiles: 2 }, 3000, 2).outcome.type).toBe('none');
    expect(until(director, 20, { ...FREE, cruising: true }, 3000).outcome.type).toBe('none');
    expect(director.active!.pods).toBe(PODS);
  });
});

describe('rescueReward', () => {
  it('pays more for a harder fight, within bounds', () => {
    expect(rescueReward(0)).toBe(500);
    expect(rescueReward(2)).toBeGreaterThan(rescueReward(1));
    expect(rescueReward(99)).toBe(rescueReward(3));
    expect(rescueReward(-4)).toBe(rescueReward(0));
  });

  it('describes every event', () => {
    for (const def of Object.values(EVENTS)) {
      expect(def.life).toBeGreaterThan(60);
      expect(def.distance[0]).toBeGreaterThan(1500);
      expect(def.distance[1]).toBeGreaterThan(def.distance[0]);
      expect(def.distance[1]).toBeLessThan(ABANDON_RANGE);
      for (const text of [def.call, def.label, def.gone]) expect(text.length).toBeGreaterThan(8);
    }
  });
});

describe('finds inside a nebula', () => {
  const CLOUD: Conditions = { ...FREE, cloud: true };

  it('turn up sooner than in open space', () => {
    const open = until(new EventDirector(new Rng(4), 50), 200, FREE, 0);
    const inside = until(new EventDirector(new Rng(4), 50), 200, CLOUD, 0);
    expect(open.outcome.type).toBe('start');
    expect(inside.outcome.type).toBe('start');
    expect(inside.time).toBeCloseTo(open.time / MURK.finds, 0);
  });

  it('are always cargo adrift, never a call for help, and the pods are rich ones', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const director = new EventDirector(new Rng(seed), 5);
      const { outcome } = until(director, 30, CLOUD, 0);
      expect(outcome).toEqual({ type: 'start', kind: 'salvage' });
      expect(director.active?.rich).toBe(true);
      expect(director.active?.pods).toBe(PODS);
    }
  });

  it('remember that each pod was a rich one as it is scooped', () => {
    const director = new EventDirector(new Rng(2), 5);
    until(director, 30, CLOUD, 0);
    expect(director.lastRich).toBe(false);
    for (let left = PODS - 1; left >= 0; left--) {
      expect(director.scoop()).toBe(left);
      expect(director.lastRich).toBe(true);
    }
    expect(director.active).toBeNull();
  });

  it('are ordinary pods in open space, whatever came before', () => {
    const director = new EventDirector(new Rng(2), 5);
    until(director, 30, CLOUD, 0);
    director.scoop();
    director.active = null;
    director.begin('salvage');
    expect(director.active!.rich).toBe(false);
    director.scoop();
    expect(director.lastRich).toBe(false);
    // A call for help is never rich, even if asked for.
    director.active = null;
    director.begin('distress', true);
    expect(director.active!.rich).toBe(false);
  });

  it('still wait for a fight, a race or a docking to be over', () => {
    const director = new EventDirector(new Rng(3), 5);
    expect(until(director, 60, { ...CLOUD, hostiles: 2 }, 0).outcome.type).toBe('none');
    expect(until(director, 60, { ...CLOUD, docking: true }, 0).outcome.type).toBe('none');
    expect(until(director, 60, CLOUD, 0).outcome.type).toBe('start');
  });
});
