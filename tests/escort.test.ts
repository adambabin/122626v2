import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ESCORT, escortLane, escortMeet, escortPay, EscortRun, waveShips, type EscortOutcome } from '../src/systems/escort';
import { STATION_SAFE_RANGE } from '../src/systems/factions';
import { segmentBlocked } from '../src/world/bodies';
import { stationPosition, STATIONS } from '../src/world/data';

const DT = 0.1;

/** Runs the shuttle until something other than nothing happens, or `seconds` pass. */
function until(run: EscortRun, seconds: number, distance = 300, cruising = false, kills = 0): EscortOutcome {
  for (let t = 0; t < seconds; t += DT) {
    const out = run.update(DT, distance, cruising, kills);
    if (out.type !== 'none') return out;
  }
  return { type: 'none' };
}

describe('the plan of an escort', () => {
  it('meets outside the range in which nobody attacks, and ends where shuttles jump', () => {
    expect(ESCORT.meet).toBeGreaterThan(STATION_SAFE_RANGE);
    expect(ESCORT.meet + ESCORT.run).toBeLessThanOrEqual(15_000);
  });

  it('is slow enough to fly alongside without boosting, and over in about half a minute', () => {
    expect(ESCORT.speed).toBeLessThan(260 * 0.8);
    const seconds = ESCORT.run / ESCORT.speed;
    expect(seconds).toBeGreaterThan(25);
    expect(seconds).toBeLessThan(45);
  });

  it('brings raiders twice, the first soon after the start, the last with time to fight it', () => {
    expect(ESCORT.waves).toHaveLength(2);
    expect(ESCORT.waves[0]!.at).toBeLessThan(0.2);
    expect(ESCORT.waves[1]!.at).toBeGreaterThan(0.4);
    expect(ESCORT.waves[1]!.at).toBeLessThan(0.7);
    expect(waveShips(0, 0)).toBe(2);
    expect(waveShips(1, 0)).toBe(2);
    // A seasoned pilot gets one more each time.
    expect(waveShips(0, ESCORT.veteran)).toBe(3);
    expect(waveShips(5, 99)).toBe(0);
  });
});

describe('EscortRun', () => {
  it('waits for the pilot to come alongside, out of cruise', () => {
    const run = new EscortRun('m', 'Tern');
    expect(until(run, 30, ESCORT.start + 500).type).toBe('none');
    // Passing by at cruise does not count.
    expect(until(run, 30, 200, true).type).toBe('none');
    expect(run.stage).toBe('waiting');
    expect(run.flown).toBe(0);
    expect(until(run, 1, ESCORT.start - 100).type).toBe('started');
    expect(run.stage).toBe('under-way');
  });

  it('flies the run, is ambushed twice, and gets away', () => {
    const run = new EscortRun('m', 'Tern');
    expect(until(run, 1).type).toBe('started');
    const first = until(run, 60);
    expect(first).toEqual({ type: 'ambush', ships: 2, wave: 0 });
    expect(run.progress).toBeCloseTo(ESCORT.waves[0]!.at, 1);
    const second = until(run, 60);
    expect(second).toEqual({ type: 'ambush', ships: 2, wave: 1 });
    expect(run.progress).toBeCloseTo(ESCORT.waves[1]!.at, 1);
    const end = until(run, 60);
    expect(end).toEqual({ type: 'away', hull: 1 });
    expect(run.stage).toBe('away');
    // Nothing more happens to a shuttle that has gone.
    expect(until(run, 10).type).toBe('none');
    expect(run.hit(50)).toBe(false);
  });

  it('keeps going once under way, wherever the pilot is', () => {
    const run = new EscortRun('m', 'Tern');
    until(run, 1);
    until(run, 60, 30_000);
    until(run, 60, 30_000, true);
    expect(until(run, 60, 30_000).type).toBe('away');
  });

  it('takes damage only while under way, and is lost at nothing', () => {
    const run = new EscortRun('m', 'Tern');
    expect(run.hit(100)).toBe(false);
    expect(run.hull).toBe(ESCORT.hull);
    until(run, 1);
    expect(run.underFire).toBe(false);
    expect(run.hit(100)).toBe(false);
    expect(run.underFire).toBe(true);
    expect(run.hullLeft).toBeCloseTo(1 - 100 / ESCORT.hull, 6);
    expect(run.hit(0)).toBe(false);
    expect(run.hit(ESCORT.hull)).toBe(true);
    expect(run.stage).toBe('lost');
    expect(run.hull).toBe(0);
    // A lost shuttle neither flies on nor arrives.
    expect(until(run, 120).type).toBe('none');
  });

  it('stops being under fire a few seconds after the last hit', () => {
    const run = new EscortRun('m', 'Tern');
    until(run, 1);
    run.hit(10);
    run.update(2, 300, false, 0);
    expect(run.underFire).toBe(true);
    run.update(3, 300, false, 0);
    expect(run.underFire).toBe(false);
  });

  it('reports the hull it got away with', () => {
    const run = new EscortRun('m', 'Tern');
    until(run, 1);
    run.hit(ESCORT.hull * 0.4);
    until(run, 60);
    until(run, 60);
    const end = until(run, 60);
    expect(end.type).toBe('away');
    if (end.type === 'away') expect(end.hull).toBeCloseTo(0.6, 6);
  });

  it('can stand a first pass, but not a wing left to it', () => {
    // A raider's burst is four bolts of seven, and it gets off about three on a pass.
    const pass = 4 * 7 * 3;
    // Two raiders' first pass leaves the bonus within reach...
    expect(ESCORT.hull * (1 - ESCORT.bonusAbove)).toBeGreaterThan(2 * pass);
    // ...and ten passes do not leave a shuttle.
    expect(ESCORT.hull).toBeLessThan(10 * pass);
    // Raiders arrive out of their own range, so there is a moment to meet them.
    expect(ESCORT.ahead).toBeGreaterThan(2800 + 500);
  });
});

describe('escort pay', () => {
  it('pays the contract, and a quarter more for a shuttle barely scratched', () => {
    expect(ESCORT.bonusAbove).toBe(0.7);
    expect(escortPay(1000, 0.2)).toBe(1000);
    expect(escortPay(1000, ESCORT.bonusAbove - 0.01)).toBe(1000);
    expect(escortPay(1000, ESCORT.bonusAbove)).toBe(1250);
    expect(escortPay(1000, 1)).toBe(1250);
    expect(escortPay(985, 1) % 10).toBe(0);
  });
});

describe('the lane', () => {
  const out = new Vector3();
  const never = () => false;

  it('points from the station towards where the shuttle is bound', () => {
    const lane = escortLane(new Vector3(0, 0, 0), new Vector3(0, 0, -50_000), never, out);
    expect(lane.length()).toBeCloseTo(1, 6);
    expect(lane.z).toBeCloseTo(-1, 6);
    expect(escortMeet(new Vector3(10, 0, 0), lane, new Vector3()).toArray()).toEqual([10, 0, -ESCORT.meet]);
  });

  it('swings aside when something is in the way', () => {
    const from = new Vector3(0, 0, 0);
    const toward = new Vector3(40_000, 0, 0);
    // A body dead ahead: anything within 15 degrees of straight is blocked.
    const blocked = (a: Vector3, b: Vector3) => b.clone().sub(a).normalize().x > Math.cos(0.26);
    const lane = escortLane(from, toward, blocked, out);
    expect(lane.length()).toBeCloseTo(1, 6);
    expect(lane.x).toBeLessThan(Math.cos(0.26));
    // Still broadly the right way.
    expect(lane.x).toBeGreaterThan(0.7);
  });

  it('gives an answer even when it is boxed in, or going nowhere', () => {
    const lane = escortLane(new Vector3(), new Vector3(1000, 0, 0), () => true, out);
    expect(lane.length()).toBeCloseTo(1, 6);
    expect(escortLane(new Vector3(5, 5, 5), new Vector3(5, 5, 5), never, out).length()).toBeCloseTo(1, 6);
    // Straight up: there is no horizontal direction to take from the lane itself.
    expect(escortLane(new Vector3(), new Vector3(0, 9000, 0), () => true, out).length()).toBeCloseTo(1, 6);
  });

  it('finds a clear lane from every station to every other', () => {
    const from = new Vector3();
    const toward = new Vector3();
    const far = new Vector3();
    for (const a of STATIONS) {
      for (const b of STATIONS) {
        if (a === b) continue;
        stationPosition(a, from);
        stationPosition(b, toward);
        const lane = escortLane(from, toward, segmentBlocked, out);
        far.copy(from).addScaledVector(lane, ESCORT.meet + ESCORT.run);
        expect(segmentBlocked(from, far), `${a.id} to ${b.id}`).toBe(false);
      }
    }
  });
});
