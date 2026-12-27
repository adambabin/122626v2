import {
  AdditiveBlending,
  CatmullRomCurve3,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  TorusGeometry,
  Vector3,
  type Scene,
} from 'three';
import { raceLocal, raceOrigin, RACES, type RaceDef } from '../world/data';
import { GhostRecorder, type GhostRun } from './ghost';

/**
 * Time-trial racing. Each course is a string of ring gates through a scenic
 * hazard: fly through the green start gate to begin, hit every gate in order,
 * beat the medal times.
 */

export interface Gate {
  position: Vector3;
  /** Unit direction of travel through the gate. */
  normal: Vector3;
}

export type Medal = 'gold' | 'silver' | 'bronze' | 'none';

/** World-space gates for a course, evenly spaced along a smooth curve. */
export function buildGates(race: RaceDef): Gate[] {
  const origin = raceOrigin(race.id);
  const points = race.path.map((p) => raceLocal(race.id, p).add(origin));
  const curve = new CatmullRomCurve3(points, false, 'catmullrom', 0.5);
  const gates: Gate[] = [];
  for (let i = 0; i < race.gates; i++) {
    const u = i / (race.gates - 1);
    gates.push({ position: curve.getPointAt(u), normal: curve.getTangentAt(u).normalize() });
  }
  return gates;
}

export function courseLength(race: RaceDef): number {
  return new CatmullRomCurve3(race.path.map((p) => new Vector3(p[0], p[1], p[2])), false, 'catmullrom', 0.5).getLength();
}

export function medalFor(time: number, medals: readonly [number, number, number]): Medal {
  return time <= medals[0] ? 'gold' : time <= medals[1] ? 'silver' : time <= medals[2] ? 'bronze' : 'none';
}

/** Prize money: full prize for gold, less for lower medals, a token for finishing. */
export function prizeFor(medal: Medal, prize: number): number {
  return Math.round(prize * (medal === 'gold' ? 1 : medal === 'silver' ? 0.6 : medal === 'bronze' ? 0.35 : 0.1));
}

/**
 * What a finish actually pays. A medal's purse is paid once: beating an earlier
 * result pays the step up to the new medal, and repeat runs earn a small
 * appearance fee, so grinding one course is never the best way to get rich.
 */
export function payoutFor(time: number, previousBest: number | undefined, race: RaceDef): number {
  const purse = prizeFor(medalFor(time, race.medals), race.prize);
  if (previousBest === undefined) return purse;
  const banked = prizeFor(medalFor(previousBest, race.medals), race.prize);
  return Math.max(purse - banked, Math.round(race.prize * 0.08));
}

const tmpA = new Vector3();
const tmpB = new Vector3();

/** True if the move prev→cur passed through the gate's opening. */
export function passedGate(prev: Vector3, cur: Vector3, gate: Gate, radius: number): boolean {
  const before = tmpA.subVectors(prev, gate.position).dot(gate.normal);
  const after = tmpB.subVectors(cur, gate.position).dot(gate.normal);
  // Generous: either cross the plane inside the ring, or brush within the ring's sphere.
  if (before <= 0 && after > 0) {
    const t = before / (before - after);
    const hit = tmpA.copy(prev).lerp(cur, t);
    return hit.distanceToSquared(gate.position) <= radius * radius * 1.2;
  }
  return false;
}

export interface RaceResult {
  race: RaceDef;
  time: number;
  medal: Medal;
  prize: number;
  best: boolean;
  /** The run as flown, to race against next time. */
  run: GhostRun;
}

export interface RaceEvents {
  onStart(race: RaceDef): void;
  /** @param elapsed the race clock as the gate was passed */
  onGate(index: number, total: number, elapsed: number): void;
  onFinish(result: RaceResult): void;
  onAbort(reason: string): void;
}

interface Course {
  def: RaceDef;
  gates: Gate[];
}

const MAX_GATES = 16;
const SHOW_RANGE = 40_000;
const NEXT = new Color(0.35, 1.6, 0.6);
const SOON = new Color(0.25, 0.8, 1.3);
const LATER = new Color(0.08, 0.22, 0.4);
const HIDDEN = new Matrix4().makeScale(0, 0, 0);
const Z = new Vector3(0, 0, 1);

export class Racing {
  readonly courses: Course[] = RACES.map((def) => ({ def, gates: buildGates(def) }));
  /** Course being raced, or null. */
  active: Course | null = null;
  next = 0;
  elapsed = 0;
  private shown: Course | null = null;
  private readonly mesh: InstancedMesh;
  private readonly prev = new Vector3();
  private havePrev = false;
  private dirty = true;
  private readonly recorder = new GhostRecorder();

  constructor(
    scene: Scene,
    private readonly events: RaceEvents,
  ) {
    const geometry = new TorusGeometry(1, 0.035, 6, 40);
    const material = new MeshBasicMaterial({ color: 0xffffff, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
    this.mesh = new InstancedMesh(geometry, material, MAX_GATES);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.setColorAt(0, NEXT);
    scene.add(this.mesh);
  }

  /** Position of the gate the pilot should be heading for, if racing. */
  nextGate(): Gate | null {
    return this.active ? (this.active.gates[this.next] ?? null) : null;
  }

  /** Nearest course start within range, for the HUD prompt. */
  nearbyCourse(position: Vector3, range: number): Course | null {
    for (const course of this.courses) {
      if (course.gates[0]!.position.distanceTo(position) < range) return course;
    }
    return null;
  }

  abort(reason: string): void {
    if (!this.active) return;
    this.active = null;
    this.dirty = true;
    this.recorder.cancel();
    this.events.onAbort(reason);
  }

  private refresh(): void {
    const course = this.shown;
    this.mesh.visible = course !== null;
    if (!course) return;
    const q = new Quaternion();
    const m = new Matrix4();
    const s = new Vector3();
    const racing = this.active === course;
    course.gates.forEach((gate, i) => {
      // Before the start only the start gate shows; during a race, passed gates vanish.
      const visible = racing ? i >= this.next : i === 0;
      if (!visible) return this.mesh.setMatrixAt(i, HIDDEN);
      q.setFromUnitVectors(Z, gate.normal);
      s.setScalar(course.def.gateRadius);
      this.mesh.setMatrixAt(i, m.compose(gate.position, q, s));
      const ahead = i - this.next;
      this.mesh.setColorAt(i, !racing || ahead === 0 ? NEXT : ahead <= 2 ? SOON : LATER);
    });
    for (let i = course.gates.length; i < MAX_GATES; i++) this.mesh.setMatrixAt(i, HIDDEN);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  /**
   * @param bestTimes best time per race id, for flagging new records
   */
  update(dt: number, position: Vector3, bestTimes: Readonly<Record<string, number>>): void {
    // Show whichever course is being raced, else the nearest one in range.
    let show: Course | null = this.active;
    if (!show) show = this.nearbyCourse(position, SHOW_RANGE);
    if (show !== this.shown) {
      this.shown = show;
      this.dirty = true;
    }

    if (this.havePrev && show) {
      if (!this.active) {
        if (passedGate(this.prev, position, show.gates[0]!, show.def.gateRadius)) {
          this.active = show;
          this.next = 1;
          this.elapsed = 0;
          this.dirty = true;
          this.recorder.start(show.gates[0]!.position, position);
          this.events.onStart(show.def);
        }
      } else {
        this.elapsed += dt;
        this.recorder.sample(this.elapsed, position);
        const course = this.active;
        const gate = course.gates[this.next]!;
        if (passedGate(this.prev, position, gate, course.def.gateRadius)) {
          this.next++;
          this.dirty = true;
          this.recorder.gate(this.elapsed);
          if (this.next >= course.gates.length) {
            const medal = medalFor(this.elapsed, course.def.medals);
            const previous = bestTimes[course.def.id];
            const result: RaceResult = {
              race: course.def,
              time: this.elapsed,
              medal,
              prize: payoutFor(this.elapsed, previous, course.def),
              best: previous === undefined || this.elapsed < previous,
              run: this.recorder.finish(this.elapsed, position),
            };
            this.active = null;
            this.events.onFinish(result);
          } else {
            this.events.onGate(this.next, course.gates.length, this.elapsed);
          }
        } else if (position.distanceTo(gate.position) > 9000) {
          this.abort('Left the course');
        } else if (this.elapsed > course.def.medals[2] * 4) {
          this.abort('Out of time');
        }
      }
    }
    this.prev.copy(position);
    this.havePrev = true;
    if (this.dirty) {
      this.dirty = false;
      this.refresh();
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicMaterial).dispose();
  }
}
