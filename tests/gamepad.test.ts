import { describe, expect, it } from 'vitest';
import { PadReader, pickPad, usablePad, type PadLike } from '../src/systems/gamepad';

/** A standard-layout pad at rest, with the named buttons held and axes set. */
function pad(options: { axes?: number[]; held?: number[]; values?: Record<number, number>; mapping?: string; connected?: boolean; buttons?: number } = {}): PadLike {
  const count = options.buttons ?? 17;
  return {
    connected: options.connected ?? true,
    mapping: options.mapping ?? 'standard',
    axes: options.axes ?? [0, 0, 0, 0],
    buttons: Array.from({ length: count }, (_, i) => ({ pressed: options.held?.includes(i) ?? false, value: options.values?.[i] ?? (options.held?.includes(i) ? 1 : 0) })),
  };
}

describe('usablePad and pickPad', () => {
  it('wants a connected pad with sticks and buttons', () => {
    expect(usablePad(pad())).toBe(true);
    expect(usablePad(null)).toBe(false);
    expect(usablePad(undefined)).toBe(false);
    expect(usablePad(pad({ connected: false }))).toBe(false);
    expect(usablePad(pad({ axes: [0] }))).toBe(false);
    expect(usablePad(pad({ buttons: 4 }))).toBe(false);
  });

  it('prefers the standard layout, skips gaps, and copes with nothing', () => {
    const odd = pad({ mapping: '' });
    const standard = pad();
    expect(pickPad([null, odd, standard])).toBe(standard);
    expect(pickPad([odd, null])).toBe(odd);
    expect(pickPad([null, null, pad({ connected: false })])).toBeNull();
    expect(pickPad([])).toBeNull();
    expect(pickPad(null)).toBeNull();
  });
});

describe('PadReader', () => {
  it('is neutral with no pad', () => {
    const frame = new PadReader().read(null);
    expect(frame).toEqual({ active: false, x: 0, y: 0, roll: 0, throttle: 0, fire: false, boost: false, brake: false, taps: [], start: false });
  });

  it('reads the sticks: left steers, right rolls and sets speed', () => {
    const frame = new PadReader().read(pad({ axes: [0.5, -0.25, -1, -0.8] }));
    expect(frame.active).toBe(true);
    expect(frame.x).toBe(0.5);
    expect(frame.y).toBe(-0.25);
    expect(frame.roll).toBe(-1);
    // Right stick pushed up asks for more speed.
    expect(frame.throttle).toBeCloseTo(0.8, 6);
  });

  it('clamps wild axes and ignores missing or broken ones', () => {
    const frame = new PadReader().read(pad({ axes: [7, Number.NaN] }));
    expect(frame.x).toBe(1);
    expect(frame.y).toBe(0);
    expect(frame.roll).toBe(0);
    expect(frame.throttle).toBe(0);
  });

  it('holds fire, brake and boost for as long as they are down', () => {
    const reader = new PadReader();
    for (let i = 0; i < 3; i++) {
      const frame = reader.read(pad({ held: [0, 6, 7] }));
      expect(frame.fire && frame.brake && frame.boost).toBe(true);
    }
    const released = reader.read(pad());
    expect(released.fire || released.brake || released.boost).toBe(false);
  });

  it('counts a trigger pulled part of the way, but not one barely touched', () => {
    const reader = new PadReader();
    expect(reader.read(pad({ values: { 7: 0.5 } })).fire).toBe(true);
    expect(reader.read(pad({ values: { 7: 0.1 } })).fire).toBe(false);
  });

  it('turns a press into one tap, however long the button is held', () => {
    const reader = new PadReader();
    reader.read(pad());
    expect(reader.read(pad({ held: [1] })).taps).toEqual(['missile']);
    expect(reader.read(pad({ held: [1] })).taps).toEqual([]);
    expect(reader.read(pad({ held: [1] })).taps).toEqual([]);
    expect(reader.read(pad()).taps).toEqual([]);
    expect(reader.read(pad({ held: [1] })).taps).toEqual(['missile']);
  });

  it('maps every action button', () => {
    const reader = new PadReader();
    reader.read(pad());
    const frame = reader.read(pad({ held: [1, 2, 3, 4, 5, 8, 14, 15] }));
    expect([...frame.taps].sort()).toEqual(['assist', 'camera', 'cruise', 'dock', 'map', 'missile', 'ship', 'target']);
    expect(frame.start).toBe(false);
  });

  it('reports Start once per press', () => {
    const reader = new PadReader();
    reader.read(pad());
    expect(reader.read(pad({ held: [9] })).start).toBe(true);
    expect(reader.read(pad({ held: [9] })).start).toBe(false);
    reader.read(pad());
    expect(reader.read(pad({ held: [9] })).start).toBe(true);
  });

  it('does not fire off a press for a button already down when the pad appears', () => {
    const reader = new PadReader();
    // The press that wakes the pad up is not also a command.
    expect(reader.read(pad({ held: [9, 1] }))).toMatchObject({ start: false, taps: [] });
    reader.read(pad());
    expect(reader.read(pad({ held: [9] })).start).toBe(true);
    // Unplugged and back with a button held: the same.
    reader.read(null);
    expect(reader.read(pad({ held: [2] })).taps).toEqual([]);
  });

  it('uses the d-pad for speed, and adds it to the stick without overshooting', () => {
    const reader = new PadReader();
    expect(reader.read(pad({ held: [12] })).throttle).toBe(1);
    expect(reader.read(pad({ held: [13] })).throttle).toBe(-1);
    expect(reader.read(pad({ held: [12], axes: [0, 0, 0, -1] })).throttle).toBe(1);
    expect(reader.read(pad({ held: [12, 13] })).throttle).toBe(0);
  });
});
