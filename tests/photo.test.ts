import { describe, expect, it } from 'vitest';
import { clampDistance, DISTANCE_MAX, DISTANCE_MIN, dragOrbit, photoName, pinchDistance, PITCH_LIMIT, stepDistance, ZOOM_STEP } from '../src/systems/photo';

describe('camera distance', () => {
  it('stays within its limits, and survives nonsense', () => {
    expect(clampDistance(1)).toBe(1);
    expect(clampDistance(0.01)).toBe(DISTANCE_MIN);
    expect(clampDistance(1e6)).toBe(DISTANCE_MAX);
    expect(clampDistance(NaN)).toBe(1);
    expect(clampDistance(-3)).toBe(1);
  });

  it('steps in and out by the same amount', () => {
    const closer = stepDistance(1, 1);
    expect(closer).toBeCloseTo(1 / ZOOM_STEP);
    expect(stepDistance(closer, -1)).toBeCloseTo(1);
    // Pressing forever stops at the limits rather than going through the ship or off to infinity.
    let d = 1;
    for (let i = 0; i < 50; i++) d = stepDistance(d, 1);
    expect(d).toBe(DISTANCE_MIN);
    for (let i = 0; i < 50; i++) d = stepDistance(d, -1);
    expect(d).toBe(DISTANCE_MAX);
  });

  it('comes in as two fingers spread, and out as they close', () => {
    expect(pinchDistance(2, 100, 200)).toBeCloseTo(1);
    expect(pinchDistance(2, 200, 100)).toBeCloseTo(4);
    expect(pinchDistance(1, 100, 100)).toBe(1);
    expect(pinchDistance(1, 100, 1e6)).toBe(DISTANCE_MIN);
  });

  it('ignores a pinch with the fingers on top of each other', () => {
    expect(pinchDistance(2, 0, 150)).toBe(2);
    expect(pinchDistance(2, 150, 0)).toBe(2);
    expect(pinchDistance(2, NaN, 150)).toBe(2);
  });
});

describe('dragOrbit', () => {
  it('swings round with a sideways drag and tips with an up-and-down one', () => {
    const orbit = dragOrbit({ yaw: 0, pitch: 0 }, 100, 0);
    expect(orbit.yaw).toBeLessThan(0);
    expect(orbit.pitch).toBe(0);
    const tipped = dragOrbit({ yaw: 0, pitch: 0 }, 0, 50);
    expect(tipped.yaw).toBeCloseTo(0);
    expect(tipped.pitch).toBeGreaterThan(0);
  });

  it('never goes over the top', () => {
    expect(dragOrbit({ yaw: 0, pitch: 0 }, 0, 1e5).pitch).toBe(PITCH_LIMIT);
    expect(dragOrbit({ yaw: 0, pitch: 0 }, 0, -1e5).pitch).toBe(-PITCH_LIMIT);
    expect(PITCH_LIMIT).toBeLessThan(Math.PI / 2);
    expect(dragOrbit({ yaw: 0, pitch: 0 }, 0, 1e5, 0.9).pitch).toBe(0.9);
  });

  it('turns all the way round without limit', () => {
    expect(Math.abs(dragOrbit({ yaw: 0, pitch: 0 }, 5000, 0).yaw)).toBeGreaterThan(Math.PI * 2);
  });
});

describe('photoName', () => {
  it('names a picture by when it was taken, so they sort in order', () => {
    expect(photoName(new Date(2026, 11, 27, 9, 5, 3))).toBe('vg18-20261227-090503.jpg');
    const earlier = photoName(new Date(2026, 0, 2, 23, 59, 59));
    const later = photoName(new Date(2026, 0, 3, 0, 0, 0));
    expect(earlier < later).toBe(true);
  });
});
