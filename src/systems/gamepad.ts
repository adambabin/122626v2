import type { Action } from './input';

/**
 * Game controllers. Safari on iPhone speaks the standard Gamepad API to
 * Xbox, PlayStation and MFi controllers, all of which report the "standard"
 * layout this module reads. Nothing here touches the browser: it turns one
 * snapshot of a pad into what the pilot is asking for, so it can be tested
 * with made-up pads.
 *
 *   left stick      steer (pull back to climb)
 *   right stick     left/right roll, up/down speed
 *   right trigger   fire            left trigger   brake
 *   A / cross       boost (hold)    B / circle     missile
 *   X / square      next target     Y / triangle   change view
 *   left bumper     cruise drive    right bumper   dock
 *   d-pad up/down   speed           d-pad left     flight assist
 *   d-pad right     ship screen     Start          pause, or close a menu
 *   Back / Select   map             stick click    flare
 */

/** The parts of a browser Gamepad this module reads. */
export interface PadLike {
  readonly connected?: boolean;
  readonly mapping?: string;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

export interface PadFrame {
  /** True when a usable pad was read. Everything else is neutral when false. */
  active: boolean;
  /** Raw stick positions, −1 to 1. `y` positive is the stick pulled back. */
  x: number;
  y: number;
  roll: number;
  /** Speed change asked for, −1 (slower) to 1 (faster). */
  throttle: number;
  fire: boolean;
  boost: boolean;
  brake: boolean;
  /** Buttons that went down since the last read, as game actions. */
  taps: Action[];
  /** Start went down: pause, or back out of whatever is open. */
  start: boolean;
}

const TAPS: readonly (readonly [number, Action])[] = [
  [1, 'missile'],
  [10, 'flare'],
  [11, 'flare'],
  [2, 'target'],
  [3, 'camera'],
  [4, 'cruise'],
  [5, 'dock'],
  [8, 'map'],
  [14, 'assist'],
  [15, 'ship'],
];
const START = 9;
/** How far a trigger must be pulled to count. */
const TRIGGER = 0.3;

const axis = (pad: PadLike, index: number): number => {
  const value = pad.axes[index];
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(-1, value)) : 0;
};
const down = (pad: PadLike, index: number): boolean => {
  const button = pad.buttons[index];
  return !!button && (button.pressed || button.value > TRIGGER);
};

/** A pad worth reading: connected, with two sticks' worth of axes and a full set of buttons. */
export function usablePad(pad: PadLike | null | undefined): pad is PadLike {
  return !!pad && pad.connected !== false && pad.axes.length >= 2 && pad.buttons.length >= 10;
}

/** The first usable pad in what `navigator.getGamepads()` returned, preferring one with the standard layout. */
export function pickPad(pads: readonly (PadLike | null)[] | null | undefined): PadLike | null {
  if (!pads) return null;
  let fallback: PadLike | null = null;
  for (const pad of pads) {
    if (!usablePad(pad)) continue;
    if (pad.mapping === 'standard') return pad;
    fallback ??= pad;
  }
  return fallback;
}

export class PadReader {
  private readonly was: boolean[] = [];
  private readonly frame: PadFrame = { active: false, x: 0, y: 0, roll: 0, throttle: 0, fire: false, boost: false, brake: false, taps: [], start: false };

  /** Reads one snapshot. The returned object is reused: copy anything kept. */
  read(pad: PadLike | null): PadFrame {
    const frame = this.frame;
    frame.taps.length = 0;
    frame.start = false;
    if (!usablePad(pad)) {
      frame.active = false;
      frame.x = frame.y = frame.roll = frame.throttle = 0;
      frame.fire = frame.boost = frame.brake = false;
      // Forget what was held, so a button still down when the pad returns does not count as a press... and one pressed anew does.
      this.was.length = 0;
      return frame;
    }
    frame.active = true;
    frame.x = axis(pad, 0);
    frame.y = axis(pad, 1);
    frame.roll = axis(pad, 2);
    // Stick up is negative; up means faster. The d-pad does the same in steps.
    frame.throttle = Math.min(1, Math.max(-1, -axis(pad, 3) + (down(pad, 12) ? 1 : 0) - (down(pad, 13) ? 1 : 0)));
    frame.fire = down(pad, 7);
    frame.brake = down(pad, 6);
    frame.boost = down(pad, 0);
    for (const [index, action] of TAPS) {
      const now = down(pad, index);
      if (now && this.was[index] === false) frame.taps.push(action);
      this.was[index] = now;
    }
    const start = down(pad, START);
    frame.start = start && this.was[START] === false;
    this.was[START] = start;
    return frame;
  }
}
