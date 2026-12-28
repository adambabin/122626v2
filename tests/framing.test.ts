import { describe, expect, it } from 'vitest';
import { displayFloor, fovForScreen, isTall, liftForScreen, THUMB_ZONE, viewCentre } from '../src/engine/framing';

describe('which way up the phone is', () => {
  it('calls a screen tall only when it is taller than it is wide', () => {
    expect(isTall(390, 844)).toBe(true);
    expect(isTall(844, 390)).toBe(false);
    expect(isTall(800, 800)).toBe(false);
  });
});

describe('the picture on a tall screen', () => {
  it('leaves a wide or square screen exactly as it was', () => {
    for (const aspect of [1, 1.33, 16 / 9, 844 / 390, 2.4]) {
      expect(fovForScreen(62, aspect)).toBe(62);
      expect(fovForScreen(75, aspect)).toBe(75);
      expect(liftForScreen(aspect)).toBe(0);
    }
  });

  it('opens the view up on a tall screen, so the ship still has room either side', () => {
    const phone = fovForScreen(62, 390 / 844);
    expect(phone).toBeGreaterThan(88);
    expect(phone).toBeLessThan(105);
    // Width seen: nearly twice what the same phone would show unwidened, and over a third of what it shows on its side.
    const half = (deg: number) => Math.tan((deg * Math.PI) / 360);
    const wide = half(62) * (844 / 390);
    const tall = half(phone) * (390 / 844);
    const untouched = half(62) * (390 / 844);
    expect(tall / untouched).toBeGreaterThan(1.8);
    expect(tall / wide).toBeGreaterThan(0.35);
  });

  it('widens more the narrower the screen, without ever turning inside out', () => {
    let last = 62;
    for (const aspect of [0.95, 0.8, 0.65, 0.5, 0.46, 0.4, 0.3, 0.1, 0.01]) {
      const fov = fovForScreen(62, aspect);
      expect(fov).toBeGreaterThanOrEqual(last - 1e-9);
      expect(fov).toBeLessThan(125);
      last = fov;
    }
    expect(Number.isFinite(fovForScreen(62, 0))).toBe(true);
    expect(fovForScreen(62, Number.NaN)).toBe(62);
  });

  it('keeps the speed feel: a wider view at speed is still wider on a tall screen', () => {
    expect(fovForScreen(80, 0.46)).toBeGreaterThan(fovForScreen(62, 0.46));
  });

  it('lifts the view so the ship flies above the thumb, and never by much', () => {
    const lift = liftForScreen(390 / 844);
    expect(lift).toBeGreaterThan(0.1);
    expect(lift).toBeLessThanOrEqual(0.14);
    expect(liftForScreen(0.9)).toBeLessThan(lift);
    expect(liftForScreen(0.01)).toBeLessThanOrEqual(0.14);
    expect(liftForScreen(Number.NaN)).toBe(0);
    // The middle of the view lands in the upper part, clear of the thumb's half.
    expect(viewCentre(lift)).toBeCloseTo(0.5 - lift);
    expect(viewCentre(lift)).toBeLessThan(THUMB_ZONE - 0.1);
    expect(viewCentre(0)).toBe(0.5);
  });

  it('keeps the flight display above the thumb on a tall screen only', () => {
    expect(displayFloor(844, 390)).toBe(390);
    expect(displayFloor(390, 844)).toBeCloseTo(844 * THUMB_ZONE);
    expect(displayFloor(390, 844)).toBeGreaterThan(viewCentre(liftForScreen(390 / 844)) * 844 + 100);
  });
});
