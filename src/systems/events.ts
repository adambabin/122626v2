import type { Rng } from '../engine/rng';
import { MURK } from './nebula';

/**
 * Things that happen out in space without being asked for: a freighter
 * calling for help, cargo pods adrift. One at a time, never during a fight,
 * a race or a docking, and never at cruise. This is the whole state machine;
 * the game supplies distances and draws the props, so the rules can be
 * tested without a screen.
 */

export type EventKind = 'distress' | 'salvage';

export interface EventDef {
  kind: EventKind;
  /** Seconds the event stays open before it lapses. */
  life: number;
  /** How far ahead of the ship it turns up. */
  distance: readonly [number, number];
  /** Toast when it starts. */
  call: string;
  /** Marker label. */
  label: string;
  /** Toast when it lapses. */
  gone: string;
}

export const EVENTS: Readonly<Record<EventKind, EventDef>> = {
  distress: {
    kind: 'distress',
    life: 120,
    distance: [5000, 8000],
    call: 'Distress call: a freighter is under attack. Follow the marker.',
    label: 'Distress call',
    gone: 'The distress call has gone silent.',
  },
  salvage: {
    kind: 'salvage',
    life: 150,
    distance: [2500, 4500],
    call: 'Cargo pods adrift nearby. Fly through them to scoop them up.',
    label: 'Cargo adrift',
    gone: 'The cargo pods have drifted out of range.',
  },
};

/** Within this of a stricken freighter, the raiders turn on the new arrival. */
export const DISTRESS_ARRIVE = 2600;
/** A pod this close to the ship is scooped. */
export const SCOOP_RANGE = 48;
export const PODS = 3;
/** Leave an event this far behind and it is dropped without comment. */
export const ABANDON_RANGE = 40_000;
/** Paid when the hold has no room for a pod's contents. */
export const POD_SCRAP = 150;

export function rescueReward(tier: number): number {
  return 500 + 150 * Math.max(0, Math.min(3, Math.floor(tier)));
}

export interface Conditions {
  /** In flight and alive. */
  flying: boolean;
  cruising: boolean;
  racing: boolean;
  docking: boolean;
  /** Hostiles already in the fight. */
  hostiles: number;
  /** Far enough from any station that a fight can break out. Only matters for starting an event. */
  clear: boolean;
  /** Inside a nebula, where finds come sooner and are always cargo adrift. */
  cloud?: boolean;
}

/** May a new event begin now? */
export function eligible(now: Conditions): boolean {
  return now.flying && now.clear && !now.cruising && !now.racing && !now.docking && now.hostiles === 0;
}

export interface ActiveEvent {
  kind: EventKind;
  age: number;
  /** A distress call becomes a fight when the pilot arrives. */
  stage: 'call' | 'fight';
  /** Seconds since the fight began. */
  fought: number;
  /** Pods still adrift. */
  pods: number;
  /** Found inside a nebula: the pods hold dear things. */
  rich: boolean;
}

export type Outcome =
  | { type: 'none' }
  | { type: 'start'; kind: EventKind }
  | { type: 'arrived' }
  | { type: 'won' }
  | { type: 'lapsed'; kind: EventKind }
  | { type: 'dropped' };

const NONE: Outcome = { type: 'none' };

export class EventDirector {
  active: ActiveEvent | null = null;
  /** Whether the pod last scooped came from a nebula. */
  lastRich = false;
  private timer: number;

  constructor(
    private readonly rng: Rng,
    first = 50,
  ) {
    this.timer = first;
  }

  /**
   * Advances the clock.
   * @param distance from the ship to the active event; ignored when there is none
   * @param hostiles ships still fighting
   */
  update(dt: number, now: Conditions, distance: number, hostiles: number): Outcome {
    const active = this.active;
    if (!active) {
      if (!eligible(now)) return NONE;
      // Ships that went into a nebula and did not come out left their cargo there.
      this.timer -= dt * (now.cloud ? MURK.finds : 1);
      if (this.timer > 0) return NONE;
      if (now.cloud) return this.begin('salvage', true);
      return this.begin(this.rng.next() < 0.45 ? 'distress' : 'salvage');
    }
    // The pilot died, docked or went back to the title screen: nothing to resolve.
    if (!now.flying) return this.drop();
    if (distance > ABANDON_RANGE) return this.drop();

    if (active.stage === 'fight') {
      active.fought += dt;
      // A moment's grace so the raiders have arrived before their absence counts as a win.
      if (hostiles === 0 && active.fought > 1) {
        this.active = null;
        return { type: 'won' };
      }
      return NONE;
    }

    active.age += dt;
    if (active.kind === 'distress' && distance < DISTRESS_ARRIVE && !now.cruising) {
      active.stage = 'fight';
      active.fought = 0;
      return { type: 'arrived' };
    }
    if (active.age > EVENTS[active.kind].life) {
      this.active = null;
      return { type: 'lapsed', kind: active.kind };
    }
    return NONE;
  }

  /** Starts an event now, whatever the timer says. */
  begin(kind: EventKind, rich = false): Outcome {
    this.active = { kind, age: 0, stage: 'call', fought: 0, pods: kind === 'salvage' ? PODS : 0, rich: rich && kind === 'salvage' };
    this.timer = this.rng.range(80, 150);
    return { type: 'start', kind };
  }

  /** A pod was scooped. Returns how many are left; the event ends with the last one. */
  scoop(): number {
    const active = this.active;
    if (!active || active.kind !== 'salvage' || active.pods <= 0) return 0;
    this.lastRich = active.rich;
    active.pods--;
    if (active.pods === 0) this.active = null;
    return active.pods;
  }

  private drop(): Outcome {
    this.active = null;
    return { type: 'dropped' };
  }
}
