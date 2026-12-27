import { Vector3 } from 'three';

/**
 * A ghost is the pilot's own best run on a course, kept so the next attempt
 * can be flown against it: where the ship was every quarter of a second, and
 * the clock at each gate.
 *
 * Positions are stored relative to the start gate and rounded to whole
 * units, so a run is a few kilobytes in the save rather than a film.
 */

/** Seconds between recorded positions. */
export const GHOST_STEP = 0.25;
/** The longest run kept: five minutes is far past any bronze time. */
export const GHOST_SAMPLES = 1200;

export interface GhostRun {
  /** Finishing time, seconds. */
  time: number;
  /** The clock as each gate after the start was passed. */
  splits: number[];
  /** x, y, z triples relative to the start gate, one every GHOST_STEP seconds. */
  path: number[];
}

const tmp = new Vector3();

/** Writes down a run as it is flown. */
export class GhostRecorder {
  private readonly origin = new Vector3();
  private readonly last = new Vector3();
  private lastElapsed = 0;
  private path: number[] = [];
  private splits: number[] = [];
  private recording = false;

  start(origin: Vector3, position: Vector3): void {
    this.origin.copy(origin);
    this.path = [];
    this.splits = [];
    this.recording = true;
    this.last.copy(position);
    this.lastElapsed = 0;
    this.push(position);
  }

  private push(position: Vector3): void {
    this.path.push(Math.round(position.x - this.origin.x), Math.round(position.y - this.origin.y), Math.round(position.z - this.origin.z));
  }

  /** Call every frame of the race with the race clock. */
  sample(elapsed: number, position: Vector3): void {
    if (!this.recording) return;
    // One sample per step however long the frame took, each placed where the ship was at that
    // exact moment: between the last frame's position and this one's.
    const span = elapsed - this.lastElapsed;
    while (this.path.length / 3 <= elapsed / GHOST_STEP && this.path.length / 3 < GHOST_SAMPLES) {
      const due = (this.path.length / 3) * GHOST_STEP;
      const t = span > 1e-9 ? Math.max(0, Math.min(1, (due - this.lastElapsed) / span)) : 1;
      this.push(tmp.copy(this.last).lerp(position, t));
    }
    this.last.copy(position);
    this.lastElapsed = elapsed;
  }

  gate(elapsed: number): void {
    if (this.recording) this.splits.push(elapsed);
  }

  /** Ends the recording and hands over the run. */
  finish(time: number, position: Vector3): GhostRun {
    if (this.recording && this.path.length / 3 < GHOST_SAMPLES) this.push(position);
    this.recording = false;
    return { time, splits: this.splits, path: this.path };
  }

  cancel(): void {
    this.recording = false;
  }
}

/**
 * Where the ghost is at a moment of the race.
 * @returns false once the ghost has finished (or there is nothing to show)
 */
export function ghostAt(run: GhostRun, elapsed: number, origin: Vector3, out: Vector3): boolean {
  const count = Math.floor(run.path.length / 3);
  if (count < 2 || elapsed < 0 || elapsed > run.time) return false;
  // The last sample is the finish itself, which need not fall on a step.
  const last = count - 1;
  const lastStep = (last - 1) * GHOST_STEP;
  let a: number;
  let t: number;
  if (elapsed >= lastStep) {
    a = last - 1;
    const span = Math.max(1e-6, run.time - lastStep);
    t = Math.min(1, (elapsed - lastStep) / span);
  } else {
    a = Math.floor(elapsed / GHOST_STEP);
    t = elapsed / GHOST_STEP - a;
  }
  const i = a * 3;
  const p = run.path;
  out.set(p[i]! + (p[i + 3]! - p[i]!) * t, p[i + 1]! + (p[i + 4]! - p[i + 1]!) * t, p[i + 2]! + (p[i + 5]! - p[i + 2]!) * t).add(origin);
  return true;
}

/**
 * How the pilot stands against the ghost at a gate: negative is ahead.
 * @param gate 1 for the first gate after the start
 */
export function splitDelta(run: GhostRun | undefined, gate: number, elapsed: number): number | null {
  const split = run?.splits[gate - 1];
  return split === undefined ? null : elapsed - split;
}

/** "−0.42" when ahead, "+1.30" when behind. */
export function formatDelta(delta: number): string {
  const rounded = Math.round(delta * 100) / 100;
  return `${rounded <= 0 ? '\u2212' : '+'}${Math.abs(rounded).toFixed(2)}`;
}

/** A run read back from a save, or null if it is not one. */
export function cleanGhost(raw: unknown): GhostRun | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const time = r.time;
  if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) return null;
  if (!Array.isArray(r.path) || !Array.isArray(r.splits)) return null;
  const path = r.path as unknown[];
  if (path.length < 6 || path.length % 3 !== 0 || path.length > GHOST_SAMPLES * 3) return null;
  if (!path.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e6)) return null;
  const splits = r.splits as unknown[];
  if (splits.length > 64) return null;
  let previous = 0;
  for (const split of splits) {
    if (typeof split !== 'number' || !Number.isFinite(split) || split < previous || split > time + 1e-6) return null;
    previous = split;
  }
  return { time, splits: splits as number[], path: (path as number[]).map(Math.round) };
}
