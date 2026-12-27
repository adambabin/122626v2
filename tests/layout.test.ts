import { describe, expect, it } from 'vitest';
import {
  clampPlacement,
  cleanLayout,
  CONTROL_IDS,
  CONTROL_NAMES,
  controlAt,
  crowded,
  flipLayout,
  HOME,
  homeBox,
  isHome,
  overlap,
  placedBox,
  placementOf,
  resized,
  SIDED,
  SIZE,
  smallest,
  withPlacement,
  type Box,
  type ControlLayout,
  type Screen,
} from '../src/systems/layout';
import { defaultSave, sanitizeSave } from '../src/systems/save';

// An iPhone on its side, with the notch on the left and the home bar below.
const screen: Screen = { width: 844, height: 390, left: 47, right: 47, top: 0, bottom: 21 };
const fire: Box = { left: 700, top: 255, width: 90, height: 90 };
const small: Box = { left: 500, top: 100, width: 50, height: 50 };

describe('the controls that can be arranged', () => {
  it('are every button the pilot flies with, each with a name', () => {
    expect(new Set(CONTROL_IDS).size).toBe(CONTROL_IDS.length);
    for (const id of ['fire', 'boost', 'brake', 'missile', 'flare', 'target', 'cruise', 'dock', 'throttle'] as const) expect(CONTROL_IDS).toContain(id);
    for (const id of CONTROL_IDS) expect(CONTROL_NAMES[id].length).toBeGreaterThan(2);
  });

  it('know which of them change sides for a left-handed pilot', () => {
    for (const id of ['fire', 'boost', 'brake', 'missile', 'flare', 'target', 'throttle'] as const) expect(SIDED.has(id)).toBe(true);
    for (const id of ['cruise', 'dock', 'rollLeft', 'rollRight'] as const) expect(SIDED.has(id)).toBe(false);
  });
});

describe('placing a control', () => {
  it('leaves it at home until it is moved', () => {
    expect(isHome(HOME)).toBe(true);
    expect(placementOf({}, 'fire')).toEqual(HOME);
    expect(placedBox(fire, HOME, screen)).toEqual(fire);
  });

  it('shifts by a share of the screen and grows about the centre', () => {
    const box = placedBox(fire, { x: -0.1, y: -0.2, scale: 1.5 }, screen);
    expect(box.width).toBeCloseTo(135, 6);
    expect(box.height).toBeCloseTo(135, 6);
    expect(box.left + box.width / 2).toBeCloseTo(745 - 84.4, 6);
    expect(box.top + box.height / 2).toBeCloseTo(300 - 78, 6);
  });

  it('can be undone: the home is recovered from where a control is now', () => {
    for (const p of [{ x: 0.12, y: -0.3, scale: 0.8 }, { x: -0.4, y: 0.05, scale: 1.6 }, HOME]) {
      const back = homeBox(placedBox(fire, p, screen), p, screen);
      expect(back.left).toBeCloseTo(fire.left, 6);
      expect(back.top).toBeCloseTo(fire.top, 6);
      expect(back.width).toBeCloseTo(fire.width, 6);
      expect(back.height).toBeCloseTo(fire.height, 6);
    }
  });

  it('means the same on a bigger screen: the shift scales with it', () => {
    const p = { x: -0.25, y: -0.1, scale: 1 };
    const big: Screen = { width: 1688, height: 780, left: 0, right: 0, top: 0, bottom: 0 };
    const a = placedBox(fire, p, screen);
    const b = placedBox(fire, p, big);
    expect(b.left - fire.left).toBeCloseTo((a.left - fire.left) * 2, 6);
    expect(b.top - fire.top).toBeCloseTo((a.top - fire.top) * 2, 6);
  });
});

describe('keeping a control usable', () => {
  const inside = (box: Box, margin = 4): boolean =>
    box.left >= screen.left + margin - 1e-6 &&
    box.top >= screen.top + margin - 1e-6 &&
    box.left + box.width <= screen.width - screen.right - margin + 1e-6 &&
    box.top + box.height <= screen.height - screen.bottom - margin + 1e-6;

  it('does not change a placement that is already fine', () => {
    const p = { x: -0.2, y: -0.3, scale: 1.2 };
    const clamped = clampPlacement(fire, p, screen);
    expect(clamped.x).toBeCloseTo(p.x, 9);
    expect(clamped.y).toBeCloseTo(p.y, 9);
    expect(clamped.scale).toBe(p.scale);
  });

  it('keeps the whole control on screen, clear of the notch and the home bar', () => {
    for (const p of [
      { x: 1, y: 1, scale: 1 },
      { x: -1, y: -1, scale: 1 },
      { x: 0.5, y: -0.9, scale: 1.6 },
      { x: -0.95, y: 0.4, scale: 0.7 },
      { x: 0.02, y: 0.3, scale: 1.3 },
    ]) {
      const clamped = clampPlacement(fire, p, screen);
      expect(inside(placedBox(fire, clamped, screen)), JSON.stringify(p)).toBe(true);
    }
    // Even at home: a control whose own place runs under the phone's edge is brought in.
    const edge: Box = { left: 800, top: 340, width: 60, height: 60 };
    expect(inside(placedBox(edge, clampPlacement(edge, HOME, screen), screen))).toBe(true);
  });

  it('keeps sizes within what a thumb can use', () => {
    expect(clampPlacement(fire, { x: 0, y: 0, scale: 5 }, screen).scale).toBe(SIZE.max);
    expect(clampPlacement(fire, { x: 0, y: 0, scale: 0.1 }, screen).scale).toBe(SIZE.min);
    // A small button may not be shrunk below a thumb's width.
    expect(smallest(small)).toBeCloseTo(SIZE.touch / 50, 9);
    const shrunk = clampPlacement(small, { x: 0, y: 0, scale: 0.5 }, screen);
    expect(shrunk.scale).toBeCloseTo(0.8, 9);
    expect(placedBox(small, shrunk, screen).width).toBeGreaterThanOrEqual(SIZE.touch - 1e-6);
    // One already smaller than that is left at its own size, not forced up.
    expect(smallest({ left: 0, top: 0, width: 30, height: 30 })).toBe(1);
    // The tall speed strip can only grow as far as the screen has room.
    const strip: Box = { left: 60, top: 117, width: 36, height: 240 };
    const grown = clampPlacement(strip, { x: 0, y: 0, scale: 1.6 }, screen);
    expect(grown.scale).toBeLessThan(1.6);
    expect(inside(placedBox(strip, grown, screen))).toBe(true);
  });

  it('steps a size up and down within the limits', () => {
    expect(resized(HOME, 1).scale).toBeCloseTo(1.1, 9);
    expect(resized(HOME, -2).scale).toBeCloseTo(0.8, 9);
    let p = HOME;
    for (let i = 0; i < 20; i++) p = resized(p, 1);
    expect(p.scale).toBe(SIZE.max);
    for (let i = 0; i < 20; i++) p = resized(p, -1);
    expect(p.scale).toBe(SIZE.min);
    // Stepping does not drift: ten up and ten down is home again.
    p = HOME;
    for (let i = 0; i < 5; i++) p = resized(p, 1);
    for (let i = 0; i < 5; i++) p = resized(p, -1);
    expect(isHome(p)).toBe(true);
    // The place is left alone.
    expect(resized({ x: 0.1, y: 0.2, scale: 1 }, 1)).toMatchObject({ x: 0.1, y: 0.2 });
  });
});

describe('a saved arrangement', () => {
  it('keeps only what was moved', () => {
    let layout: ControlLayout = {};
    layout = withPlacement(layout, 'fire', { x: -0.1, y: 0, scale: 1.2 });
    layout = withPlacement(layout, 'boost', HOME);
    expect(Object.keys(layout)).toEqual(['fire']);
    layout = withPlacement(layout, 'fire', HOME);
    expect(layout).toEqual({});
  });

  it('does not change the layout it was given', () => {
    const before: ControlLayout = { fire: { x: 0.1, y: 0.1, scale: 1 } };
    const after = withPlacement(before, 'brake', { x: 0, y: -0.1, scale: 1 });
    expect(Object.keys(before)).toEqual(['fire']);
    expect(Object.keys(after).sort()).toEqual(['brake', 'fire']);
  });

  it('survives whatever is in the save', () => {
    expect(cleanLayout(undefined)).toEqual({});
    expect(cleanLayout('fire')).toEqual({});
    expect(cleanLayout({ fire: null, boost: 7, nonsense: { x: 1, y: 1, scale: 1 } })).toEqual({});
    const cleaned = cleanLayout({ fire: { x: 9, y: 'up', scale: 99 }, brake: { x: -0.2, y: 0.1, scale: Number.NaN }, dock: { x: 0, y: 0, scale: 1 } });
    expect(cleaned.fire).toEqual({ x: 1, y: 0, scale: SIZE.max });
    expect(cleaned.brake).toEqual({ x: -0.2, y: 0.1, scale: 1 });
    expect(cleaned.dock).toBeUndefined();
  });

  it('is kept with the pilot\'s settings, and an old save simply has none', () => {
    expect(defaultSave().settings.layout).toEqual({});
    const old = JSON.parse(JSON.stringify(defaultSave())) as { settings: Record<string, unknown> };
    delete old.settings.layout;
    expect(sanitizeSave(old).settings.layout).toEqual({});
    const save = defaultSave();
    save.settings.layout = { fire: { x: -0.1, y: -0.05, scale: 1.3 } };
    expect(sanitizeSave(JSON.parse(JSON.stringify(save))).settings.layout).toEqual({ fire: { x: -0.1, y: -0.05, scale: 1.3 } });
    const bad = JSON.parse(JSON.stringify(save)) as { settings: Record<string, unknown> };
    bad.settings.layout = { fire: { x: 'left', y: 4, scale: -3 } };
    expect(sanitizeSave(bad).settings.layout).toEqual({ fire: { x: 0, y: 1, scale: SIZE.min } });
  });

  it('mirrors for the other hand: sided controls swap, centre ones stay', () => {
    const layout: ControlLayout = { fire: { x: -0.1, y: -0.05, scale: 1.3 }, throttle: { x: 0.04, y: 0, scale: 1 }, cruise: { x: 0.06, y: -0.1, scale: 0.9 } };
    const flipped = flipLayout(layout);
    expect(flipped.fire).toEqual({ x: 0.1, y: -0.05, scale: 1.3 });
    expect(flipped.throttle).toEqual({ x: -0.04, y: 0, scale: 1 });
    expect(flipped.cruise).toEqual({ x: 0.06, y: -0.1, scale: 0.9 });
    // Twice is back where it started, and nothing appears from nowhere.
    expect(flipLayout(flipped)).toEqual(layout);
    expect(Object.keys(flipped).sort()).toEqual(Object.keys(layout).sort());
    expect(flipLayout({})).toEqual({});
    // The original is not touched.
    expect(layout.fire!.x).toBe(-0.1);
  });
});

describe('controls on top of each other', () => {
  const a: Box = { left: 100, top: 100, width: 80, height: 80 };

  it('measures how much of the smaller is covered', () => {
    expect(overlap(a, { left: 300, top: 100, width: 80, height: 80 })).toBe(0);
    expect(overlap(a, { left: 180, top: 100, width: 80, height: 80 })).toBe(0);
    expect(overlap(a, a)).toBe(1);
    expect(overlap(a, { left: 140, top: 100, width: 80, height: 80 })).toBeCloseTo(0.5, 9);
    // A small one inside a big one is wholly covered.
    expect(overlap(a, { left: 120, top: 120, width: 20, height: 20 })).toBe(1);
    expect(overlap({ left: 120, top: 120, width: 20, height: 20 }, a)).toBe(1);
  });

  it('names the pairs that are in each other\'s way', () => {
    expect(crowded({ fire: a, boost: { left: 300, top: 100, width: 80, height: 80 } })).toEqual([]);
    // Touching edges, or a sliver, is fine.
    expect(crowded({ fire: a, boost: { left: 170, top: 100, width: 80, height: 80 } })).toEqual([]);
    expect(crowded({ fire: a, boost: { left: 130, top: 100, width: 80, height: 80 }, brake: { left: 500, top: 0, width: 40, height: 40 } })).toEqual([['fire', 'boost']]);
    expect(crowded({})).toEqual([]);
  });

  it('picks the smallest control under a touch', () => {
    const boxes = { fire: a, target: { left: 120, top: 120, width: 30, height: 30 } };
    expect(controlAt(boxes, 110, 110)).toBe('fire');
    expect(controlAt(boxes, 130, 130)).toBe('target');
    expect(controlAt(boxes, 400, 300)).toBeNull();
    expect(controlAt({}, 10, 10)).toBeNull();
  });
});
