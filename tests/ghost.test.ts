import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { cleanGhost, formatDelta, ghostAt, GHOST_SAMPLES, GHOST_STEP, GhostRecorder, splitDelta, type GhostRun } from '../src/systems/ghost';
import { defaultSave, sanitizeSave } from '../src/systems/save';
import { RACES } from '../src/world/data';

const ORIGIN = new Vector3(1000, -200, 5000);

/** Flies a straight line at 400 units a second along +x for `seconds`, at 60 frames a second. */
function record(seconds: number, gates: number[] = []): GhostRun {
  const recorder = new GhostRecorder();
  const position = ORIGIN.clone();
  recorder.start(ORIGIN, position);
  const dt = 1 / 60;
  let elapsed = 0;
  const pending = [...gates];
  while (elapsed + dt < seconds) {
    elapsed += dt;
    position.x = ORIGIN.x + 400 * elapsed;
    recorder.sample(elapsed, position);
    if (pending.length && elapsed >= pending[0]!) recorder.gate(pending.shift()!);
  }
  position.x = ORIGIN.x + 400 * seconds;
  return recorder.finish(seconds, position);
}

describe('GhostRecorder', () => {
  it('keeps one position every quarter second, plus the finish', () => {
    const run = record(10);
    expect(run.time).toBe(10);
    expect(run.path.length % 3).toBe(0);
    const samples = run.path.length / 3;
    expect(samples).toBeGreaterThanOrEqual(10 / GHOST_STEP);
    expect(samples).toBeLessThanOrEqual(10 / GHOST_STEP + 2);
    // Relative to the start gate, in whole units.
    expect(run.path.slice(0, 3)).toEqual([0, 0, 0]);
    expect(run.path.every(Number.isInteger)).toBe(true);
    expect(run.path[run.path.length - 3]).toBe(4000);
  });

  it('does not depend on the frame rate', () => {
    const recorder = new GhostRecorder();
    const position = ORIGIN.clone();
    recorder.start(ORIGIN, position);
    // One long stall of two seconds, then the finish.
    position.x += 800;
    recorder.sample(2, position);
    const run = recorder.finish(2.1, position);
    expect(run.path.length / 3).toBe(Math.floor(2 / GHOST_STEP) + 2);
  });

  it('stops growing after five minutes', () => {
    const recorder = new GhostRecorder();
    recorder.start(ORIGIN, ORIGIN);
    recorder.sample(4000, ORIGIN);
    expect(recorder.finish(4000, ORIGIN).path.length / 3).toBe(GHOST_SAMPLES);
  });

  it('records nothing once cancelled', () => {
    const recorder = new GhostRecorder();
    recorder.start(ORIGIN, ORIGIN);
    recorder.cancel();
    recorder.sample(3, ORIGIN);
    recorder.gate(3);
    const run = recorder.finish(3, ORIGIN);
    expect(run.path.length).toBe(3);
    expect(run.splits).toEqual([]);
  });
});

describe('ghostAt', () => {
  const run = record(10);
  const out = new Vector3();

  it('plays the run back where it was flown', () => {
    for (const t of [0, 0.1, 1, 3.33, 7.9, 9.95, 10]) {
      expect(ghostAt(run, t, ORIGIN, out), `t=${t}`).toBe(true);
      expect(out.x).toBeCloseTo(ORIGIN.x + 400 * t, -1);
      expect(out.y).toBeCloseTo(ORIGIN.y, 6);
      expect(out.z).toBeCloseTo(ORIGIN.z, 6);
    }
  });

  it('moves smoothly between samples', () => {
    let last = -Infinity;
    for (let t = 0; t <= 10; t += 0.05) {
      ghostAt(run, t, ORIGIN, out);
      expect(out.x).toBeGreaterThanOrEqual(last);
      expect(out.x - last === Infinity || out.x - last < 400 * 0.05 + 3).toBe(true);
      last = out.x;
    }
  });

  it('is gone once it has finished, and before it starts', () => {
    expect(ghostAt(run, 10.01, ORIGIN, out)).toBe(false);
    expect(ghostAt(run, -1, ORIGIN, out)).toBe(false);
    expect(ghostAt({ time: 5, splits: [], path: [0, 0, 0] }, 1, ORIGIN, out)).toBe(false);
  });
});

describe('splits', () => {
  const run = record(10, [2, 4.5, 8]);

  it('remembers the clock at each gate', () => {
    expect(run.splits).toEqual([2, 4.5, 8]);
  });

  it('says how far ahead or behind the pilot is', () => {
    expect(splitDelta(run, 1, 1.5)).toBeCloseTo(-0.5);
    expect(splitDelta(run, 2, 5)).toBeCloseTo(0.5);
    expect(splitDelta(run, 4, 9)).toBeNull();
    expect(splitDelta(undefined, 1, 2)).toBeNull();
  });

  it('writes the gap the way a timing screen does', () => {
    expect(formatDelta(-0.416)).toBe('\u22120.42');
    expect(formatDelta(1.3)).toBe('+1.30');
    expect(formatDelta(0)).toBe('\u22120.00');
  });
});

describe('ghosts in the save', () => {
  it('reads a good run back unchanged', () => {
    const run = record(6, [2, 4]);
    expect(cleanGhost(JSON.parse(JSON.stringify(run)))).toEqual(run);
  });

  it('throws out anything that is not a run', () => {
    const good = record(6, [2, 4]);
    expect(cleanGhost(null)).toBeNull();
    expect(cleanGhost('ghost')).toBeNull();
    expect(cleanGhost({ ...good, time: -1 })).toBeNull();
    expect(cleanGhost({ ...good, time: 'fast' })).toBeNull();
    expect(cleanGhost({ ...good, path: [1, 2] })).toBeNull();
    expect(cleanGhost({ ...good, path: [0, 0, 0, 1, 2, Infinity] })).toBeNull();
    expect(cleanGhost({ ...good, path: new Array(GHOST_SAMPLES * 3 + 3).fill(0) })).toBeNull();
    expect(cleanGhost({ ...good, splits: [4, 2] })).toBeNull();
    expect(cleanGhost({ ...good, splits: [2, 99] })).toBeNull();
    expect(cleanGhost({ ...good, splits: 'none' })).toBeNull();
  });

  it('keeps ghosts for real courses only, and survives a save without any', () => {
    const save = defaultSave();
    const run = record(6, [2, 4]);
    save.raceGhost = { [RACES[0]!.id]: run, 'no-such-course': run };
    const back = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(Object.keys(back.raceGhost)).toEqual([RACES[0]!.id]);
    expect(back.raceGhost[RACES[0]!.id]).toEqual(run);
    const old = JSON.parse(JSON.stringify(save));
    delete old.raceGhost;
    expect(sanitizeSave(old).raceGhost).toEqual({});
    expect(sanitizeSave({ raceGhost: { [RACES[0]!.id]: 'junk' } }).raceGhost).toEqual({});
  });
});
