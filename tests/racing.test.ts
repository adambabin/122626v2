import { Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { computeStats, DEFAULT_SHIP, noUpgrades } from '../src/ship/parts';
import { raceOrigin, RACES, type RaceDef } from '../src/world/data';
import { ghostAt, splitDelta } from '../src/systems/ghost';
import { buildGates, courseLength, medalFor, passedGate, payoutFor, prizeFor, Racing, type Gate, type Medal, type RaceResult } from '../src/systems/racing';

const stock = computeStats(DEFAULT_SHIP, noUpgrades());
const MEDALS: readonly [number, number, number] = [30, 40, 60];
const race: RaceDef = { id: 'test', name: 'Test', path: [[0, 0, 0], [1000, 0, 0]], gates: 2, gateRadius: 50, medals: [30, 40, 60], prize: 1000, blurb: '' };

/** A gate at the origin that is flown through along +Z. */
const gate: Gate = { position: new Vector3(0, 0, 0), normal: new Vector3(0, 0, 1) };
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

describe('buildGates', () => {
  it('lays out the declared number of gates, starting at the course origin', () => {
    for (const def of RACES) {
      const gates = buildGates(def);
      expect(gates).toHaveLength(def.gates);
      expect(gates[0]!.position.distanceTo(raceOrigin(def.id))).toBeLessThan(1e-6);
      for (const g of gates) {
        expect(g.normal.length()).toBeCloseTo(1, 9);
        expect(g.position.toArray().every(Number.isFinite)).toBe(true);
      }
    }
  });

  it('is deterministic and returns fresh vectors', () => {
    for (const def of RACES) {
      const a = buildGates(def);
      const b = buildGates(def);
      a.forEach((g, i) => {
        expect(g.position.equals(b[i]!.position)).toBe(true);
        expect(g.normal.equals(b[i]!.normal)).toBe(true);
        expect(g.position).not.toBe(b[i]!.position);
      });
    }
  });

  it('faces every gate along the direction of travel', () => {
    for (const def of RACES) {
      const gates = buildGates(def);
      for (let i = 0; i < gates.length - 1; i++) {
        const toNext = gates[i + 1]!.position.clone().sub(gates[i]!.position).normalize();
        // The next gate is ahead of this one, and reached without a hairpin.
        expect(toNext.dot(gates[i]!.normal), `${def.id} gate ${i}`).toBeGreaterThan(0.5);
        expect(toNext.dot(gates[i + 1]!.normal), `${def.id} gate ${i + 1}`).toBeGreaterThan(0.5);
      }
    }
  });

  it('spaces gates evenly along the course', () => {
    for (const def of RACES) {
      const gates = buildGates(def);
      const expected = courseLength(def) / (def.gates - 1);
      for (let i = 1; i < gates.length; i++) {
        const chord = gates[i]!.position.distanceTo(gates[i - 1]!.position);
        expect(chord).toBeLessThanOrEqual(expected * 1.01);
        expect(chord).toBeGreaterThan(expected * 0.8);
      }
    }
  });

  it('can be flown gate to gate in a straight line through every ring', () => {
    for (const def of RACES) {
      const gates = buildGates(def);
      for (let i = 0; i < gates.length; i++) {
        const g = gates[i]!;
        const from = i === 0 ? g.position.clone().addScaledVector(g.normal, -200) : gates[i - 1]!.position;
        const beyond = g.position.clone().add(g.position.clone().sub(from).normalize().multiplyScalar(20));
        expect(passedGate(from, beyond, g, def.gateRadius), `${def.id} gate ${i}`).toBe(true);
      }
    }
  });
});

describe('passedGate', () => {
  it('counts a pass through the middle', () => {
    expect(passedGate(v(0, 0, -10), v(0, 0, 10), gate, 50)).toBe(true);
    expect(passedGate(v(20, -15, -300), v(25, -10, 4), gate, 50)).toBe(true);
  });

  it('counts a pass anywhere inside the ring, with a little grace at the rim', () => {
    expect(passedGate(v(49, 0, -5), v(49, 0, 5), gate, 50)).toBe(true);
    expect(passedGate(v(0, 53, -5), v(0, 53, 5), gate, 50)).toBe(true);
  });

  it('rejects a pass wide of the ring', () => {
    expect(passedGate(v(60, 0, -5), v(60, 0, 5), gate, 50)).toBe(false);
    expect(passedGate(v(0, -200, -5), v(0, -200, 5), gate, 50)).toBe(false);
    expect(passedGate(v(40, 40, -5), v(40, 40, 5), gate, 50)).toBe(false);
  });

  it('judges where the path crosses the plane, not where the frame ended', () => {
    // Starts wide, ends wide, but threads the centre of the ring on the way.
    expect(passedGate(v(-300, 0, -300), v(300, 0, 300), gate, 50)).toBe(true);
    // Starts near the axis but crosses the plane far outside.
    expect(passedGate(v(0, 0, -1), v(4000, 0, 39), gate, 50)).toBe(false);
  });

  it('rejects flying through backwards', () => {
    expect(passedGate(v(0, 0, 10), v(0, 0, -10), gate, 50)).toBe(false);
  });

  it('rejects moves that never reach or never leave the plane', () => {
    expect(passedGate(v(0, 0, -30), v(0, 0, -5), gate, 50)).toBe(false);
    expect(passedGate(v(0, 0, 5), v(0, 0, 30), gate, 50)).toBe(false);
    expect(passedGate(v(-20, 0, -5), v(20, 0, -5), gate, 50)).toBe(false);
    expect(passedGate(v(0, 0, -5), v(0, 0, -5), gate, 50)).toBe(false);
  });

  it('counts each crossing once across consecutive frames', () => {
    const steps = [v(0, 0, -30), v(0, 0, -10), v(0, 0, 0), v(0, 0, 10), v(0, 0, 30)];
    let passes = 0;
    for (let i = 1; i < steps.length; i++) if (passedGate(steps[i - 1]!, steps[i]!, gate, 50)) passes++;
    expect(passes).toBe(1);
  });

  it('cannot be tunnelled through at boost speed and a poor frame rate', () => {
    // 1500 units/s at 20 fps = 75 units per frame, more than the gate is deep.
    expect(passedGate(v(3, 2, -40), v(3, 2, 35), gate, 50)).toBe(true);
    expect(passedGate(v(0, 0, -20_000), v(0, 0, 20_000), gate, 50)).toBe(true);
  });

  it('works for a gate with any position and heading', () => {
    const tilted: Gate = { position: v(1000, -200, 5000), normal: v(1, 2, -2).normalize() };
    const before = tilted.position.clone().addScaledVector(tilted.normal, -40);
    const after = tilted.position.clone().addScaledVector(tilted.normal, 40);
    expect(passedGate(before, after, tilted, 60)).toBe(true);
    expect(passedGate(after, before, tilted, 60)).toBe(false);
    const side = v(2, -1, 0).normalize().multiplyScalar(90);
    expect(passedGate(before.clone().add(side), after.clone().add(side), tilted, 60)).toBe(false);
  });
});

describe('medals and prizes', () => {
  it('awards medals on inclusive time boundaries', () => {
    const cases: [number, Medal][] = [[0.1, 'gold'], [30, 'gold'], [30.001, 'silver'], [40, 'silver'], [40.001, 'bronze'], [60, 'bronze'], [60.001, 'none'], [9999, 'none']];
    for (const [time, medal] of cases) expect(medalFor(time, MEDALS), `${time}s`).toBe(medal);
  });

  it('pays more for better medals, the full prize for gold, and a token for finishing', () => {
    expect(prizeFor('gold', 1000)).toBe(1000);
    expect(prizeFor('gold', 1000)).toBeGreaterThan(prizeFor('silver', 1000));
    expect(prizeFor('silver', 1000)).toBeGreaterThan(prizeFor('bronze', 1000));
    expect(prizeFor('bronze', 1000)).toBeGreaterThan(prizeFor('none', 1000));
    expect(prizeFor('none', 1000)).toBeGreaterThan(0);
    for (const medal of ['gold', 'silver', 'bronze', 'none'] as const) expect(Number.isInteger(prizeFor(medal, 2200))).toBe(true);
  });
});

describe('payoutFor', () => {
  const purse = (medal: Medal) => prizeFor(medal, race.prize);
  const fee = Math.round(race.prize * 0.08);

  it('pays the medal purse on a first finish', () => {
    expect(payoutFor(25, undefined, race)).toBe(purse('gold'));
    expect(payoutFor(35, undefined, race)).toBe(purse('silver'));
    expect(payoutFor(55, undefined, race)).toBe(purse('bronze'));
    expect(payoutFor(500, undefined, race)).toBe(purse('none'));
  });

  it('pays only the step up when a better medal is earned', () => {
    expect(payoutFor(25, 55, race)).toBe(purse('gold') - purse('bronze'));
    expect(payoutFor(25, 35, race)).toBe(purse('gold') - purse('silver'));
    expect(payoutFor(35, 55, race)).toBe(purse('silver') - purse('bronze'));
    expect(payoutFor(55, 500, race)).toBe(purse('bronze') - purse('none'));
  });

  it('pays a small appearance fee for repeats and slower runs', () => {
    expect(payoutFor(25, 26, race)).toBe(fee);
    expect(payoutFor(24, 25, race)).toBe(fee);
    expect(payoutFor(55, 25, race)).toBe(fee);
    expect(payoutFor(500, 25, race)).toBe(fee);
    expect(payoutFor(490, 500, race)).toBe(fee);
    expect(fee).toBeGreaterThan(0);
    expect(fee).toBeLessThan(purse('none') + 1);
  });

  it('never pays a repeat more than the first-time purse', () => {
    for (const previous of [20, 30, 35, 40, 55, 60, 80, 500]) {
      for (const time of [20, 30, 35, 40, 55, 60, 80, 500]) {
        expect(payoutFor(time, previous, race)).toBeLessThanOrEqual(payoutFor(time, undefined, race));
        expect(payoutFor(time, previous, race)).toBeGreaterThan(0);
      }
    }
  });

  it('climbing the podium one step at a time pays exactly the gold purse in total', () => {
    let best: number | undefined;
    let total = 0;
    for (const time of [500, 55, 35, 25]) {
      total += payoutFor(time, best, race);
      best = best === undefined ? time : Math.min(best, time);
    }
    expect(total).toBe(purse('gold'));
  });

  it('makes grinding one course a poor way to earn', () => {
    for (const def of RACES) {
      const gold = def.medals[0];
      const perMinute = (payoutFor(gold, gold, def) / gold) * 60;
      // A repeat gold run earns far less per minute than its first-time purse.
      expect(payoutFor(gold, gold, def)).toBeLessThan(def.prize * 0.15);
      expect(perMinute).toBeLessThan(600);
    }
  });
});

describe('course tuning', () => {
  it('uses strictly increasing medal times and sensible prizes', () => {
    for (const def of RACES) {
      expect(def.medals[0]).toBeGreaterThan(0);
      expect(def.medals[1]).toBeGreaterThan(def.medals[0]);
      expect(def.medals[2]).toBeGreaterThan(def.medals[1]);
      expect(def.prize).toBeGreaterThanOrEqual(500);
      expect(def.gateRadius).toBeGreaterThanOrEqual(40);
      expect(def.gates).toBeGreaterThanOrEqual(6);
      // Racing draws one instanced mesh with a fixed capacity of 16 gates.
      expect(def.gates).toBeLessThanOrEqual(16);
      expect(def.path.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('makes gold achievable but demanding on the starter ship', () => {
    for (const def of RACES) {
      const length = courseLength(def);
      // Flat out on boost the whole way beats gold with room for mistakes…
      expect(length / 620, def.id).toBeLessThan(def.medals[0]);
      expect(length / stock.boostSpeed, def.id).toBeLessThan(def.medals[0] * 0.8);
      // …boost that the reactor can sustain (about two thirds of the time) still makes it…
      const sustained = stock.boostSpeed * 0.66 + stock.maxSpeed * 0.34;
      expect(length / sustained, def.id).toBeLessThan(def.medals[0] * 0.95);
      // …but cruising round at normal speed does not, and gold is never a formality.
      expect(length / stock.maxSpeed, def.id).toBeGreaterThan(def.medals[0]);
      expect(def.medals[0], def.id).toBeLessThan(length / 200);
    }
  });

  it('lets a careful pilot who never boosts still take bronze', () => {
    for (const def of RACES) {
      expect(courseLength(def) / stock.maxSpeed, def.id).toBeLessThan(def.medals[2] * 0.9);
    }
  });

  it('measures the same course length in local and world space', () => {
    for (const def of RACES) {
      const gates = buildGates(def);
      let chords = 0;
      for (let i = 1; i < gates.length; i++) chords += gates[i]!.position.distanceTo(gates[i - 1]!.position);
      const length = courseLength(def);
      expect(chords).toBeLessThanOrEqual(length + 1e-6);
      expect(chords).toBeGreaterThan(length * 0.9);
      expect(length).toBeGreaterThan(5000);
      expect(length).toBeLessThan(40_000);
    }
  });
});

describe('a race flown from start to finish', () => {
  /** Flies straight from gate to gate at a steady speed, 60 frames a second. */
  function fly(racing: Racing, def: RaceDef, speed: number, best: Record<string, number>): void {
    const gates = buildGates(def);
    const position = gates[0]!.position.clone().addScaledVector(gates[0]!.normal, -300);
    const dt = 1 / 60;
    racing.update(dt, position, best);
    const targets = [...gates.map((g) => g.position), gates[gates.length - 1]!.position.clone().addScaledVector(gates[gates.length - 1]!.normal, 200)];
    for (const target of targets) {
      for (let guard = 0; guard < 100_000; guard++) {
        const to = target.clone().sub(position);
        const distance = to.length();
        if (distance < speed * dt) {
          position.copy(target);
          racing.update(dt, position, best);
          break;
        }
        position.addScaledVector(to, (speed * dt) / distance);
        racing.update(dt, position, best);
      }
    }
  }

  function track(): { racing: Racing; results: RaceResult[]; gates: { index: number; total: number; elapsed: number }[]; starts: string[]; aborts: string[] } {
    const results: RaceResult[] = [];
    const gates: { index: number; total: number; elapsed: number }[] = [];
    const starts: string[] = [];
    const aborts: string[] = [];
    const racing = new Racing(new Scene(), {
      onStart: (def) => starts.push(def.id),
      onGate: (index, total, elapsed) => gates.push({ index, total, elapsed }),
      onFinish: (result) => results.push(result),
      onAbort: (reason) => aborts.push(reason),
    });
    return { racing, results, gates, starts, aborts };
  }

  it('finishes every course, with a time, a medal and a run to race against', () => {
    for (const def of RACES) {
      const t = track();
      fly(t.racing, def, 450, {});
      expect(t.starts, def.id).toEqual([def.id]);
      expect(t.aborts, def.id).toEqual([]);
      expect(t.results, def.id).toHaveLength(1);
      const result = t.results[0]!;
      // Straight lines between gates are a little shorter than the curve.
      expect(result.time).toBeGreaterThan((courseLength(def) * 0.9) / 450);
      expect(result.time).toBeLessThan(courseLength(def) / 450 + 1);
      expect(result.medal, def.id).toBe(medalFor(result.time, def.medals));
      expect(result.best).toBe(true);
      // Every gate after the start is called with the clock, in order.
      expect(t.gates.map((g) => g.index)).toEqual(Array.from({ length: def.gates - 2 }, (_, i) => i + 2));
      expect(t.gates.every((g, i) => i === 0 || g.elapsed > t.gates[i - 1]!.elapsed)).toBe(true);
      // The run: a split for every gate after the start, the last one being the finish.
      expect(result.run.time).toBe(result.time);
      expect(result.run.splits).toHaveLength(def.gates - 1);
      expect(result.run.splits[result.run.splits.length - 1]).toBe(result.time);
      expect(result.run.path.length / 3).toBeGreaterThan(result.time / 0.25);
      expect(result.run.path.slice(0, 3).every((n) => Math.abs(n) <= 8)).toBe(true);
    }
  });

  it('plays the run back along the course it was flown on', () => {
    const def = RACES[0]!;
    const t = track();
    fly(t.racing, def, 450, {});
    const run = t.results[0]!.run;
    const gates = buildGates(def);
    const at = new Vector3();
    // At each split the ghost is at that gate.
    run.splits.forEach((split, i) => {
      expect(ghostAt(run, split, gates[0]!.position, at)).toBe(true);
      expect(at.distanceTo(gates[i + 1]!.position), `gate ${i + 1}`).toBeLessThan(40);
    });
  });

  it('knows a faster run from a slower one', () => {
    const def = RACES[0]!;
    const first = track();
    fly(first.racing, def, 400, {});
    const slow = first.results[0]!;
    const second = track();
    fly(second.racing, def, 480, { [def.id]: slow.time });
    const fast = second.results[0]!;
    expect(fast.best).toBe(true);
    expect(fast.time).toBeLessThan(slow.time);
    // Against the slow ghost, the fast run is ahead at every gate and pulling away.
    const deltas = fast.run.splits.map((split, i) => splitDelta(slow.run, i + 1, split)!);
    expect(deltas.every((delta) => delta < 0)).toBe(true);
    expect(deltas[deltas.length - 1]).toBeLessThan(deltas[0]!);
    const third = track();
    fly(third.racing, def, 300, { [def.id]: fast.time });
    expect(third.results[0]!.best).toBe(false);
  });

  it('keeps no run from a race that was abandoned', () => {
    const def = RACES[0]!;
    const t = track();
    const gates = buildGates(def);
    const position = gates[0]!.position.clone().addScaledVector(gates[0]!.normal, -100);
    t.racing.update(1 / 60, position, {});
    position.copy(gates[0]!.position).addScaledVector(gates[0]!.normal, 50);
    t.racing.update(1 / 60, position, {});
    expect(t.starts).toEqual([def.id]);
    t.racing.abort('Docked');
    expect(t.aborts).toEqual(['Docked']);
    expect(t.racing.active).toBeNull();
    expect(t.results).toEqual([]);
  });
});
