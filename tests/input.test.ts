import { describe, expect, it } from 'vitest';
import { angleDelta, shapeAxis, snapThrottle, tiltAngles } from '../src/systems/input';

describe('shapeAxis', () => {
  it('returns zero inside the dead zone', () => {
    expect(shapeAxis(0)).toBe(0);
    expect(shapeAxis(0.05)).toBe(0);
    expect(shapeAxis(-0.05)).toBe(0);
    expect(shapeAxis(0.07)).toBe(0);
    expect(shapeAxis(0.2, 0.25)).toBe(0);
  });

  it('reaches exactly full deflection at the edge and clamps beyond it', () => {
    expect(shapeAxis(1)).toBe(1);
    expect(shapeAxis(-1)).toBe(-1);
    expect(shapeAxis(1.8)).toBe(1);
    expect(shapeAxis(-40)).toBe(-1);
  });

  it('is odd-symmetric', () => {
    for (let v = 0; v <= 1.2; v += 0.03) expect(shapeAxis(-v)).toBeCloseTo(-shapeAxis(v), 12);
  });

  it('rises monotonically with no jump at the dead-zone edge', () => {
    let last = -1;
    for (let v = -1.5; v <= 1.5; v += 0.005) {
      const out = shapeAxis(v);
      expect(out).toBeGreaterThanOrEqual(last);
      expect(out - last).toBeLessThan(0.02 + (last === -1 ? 1 : 0));
      expect(Math.abs(out)).toBeLessThanOrEqual(1);
      last = out;
    }
    expect(shapeAxis(0.0701)).toBeLessThan(0.001);
  });

  it('is gentler than linear near the centre for fine aiming', () => {
    expect(shapeAxis(0.3)).toBeGreaterThan(0);
    expect(shapeAxis(0.3)).toBeLessThan(0.3);
    expect(shapeAxis(0.6)).toBeLessThan(0.6);
  });
});

describe('tiltAngles', () => {
  const g = 9.81;

  it('reads zero for a phone held upright in landscape', () => {
    const { steer, pitch } = tiltAngles(g, 0, 0);
    expect(steer).toBeCloseTo(0, 12);
    expect(pitch).toBeCloseTo(0, 12);
  });

  it('measures steering as rotation about the screen normal', () => {
    for (const angle of [-0.6, -0.2, 0.1, 0.45]) {
      const t = tiltAngles(Math.cos(angle) * g, Math.sin(angle) * g, 0);
      expect(t.steer).toBeCloseTo(angle, 10);
      expect(t.pitch).toBeCloseTo(0, 10);
    }
  });

  it('measures pitch as how far the screen leans back, independent of steering', () => {
    for (const lean of [-0.5, 0.2, 0.7]) {
      for (const steer of [0, 0.3, -0.3]) {
        const flat = Math.cos(lean) * g;
        const t = tiltAngles(Math.cos(steer) * flat, Math.sin(steer) * flat, -Math.sin(lean) * g);
        expect(t.pitch).toBeCloseTo(lean, 10);
        expect(t.steer).toBeCloseTo(steer, 10);
      }
    }
  });

  it('reads the opposite landscape orientation as a half turn, which calibration absorbs', () => {
    expect(Math.abs(tiltAngles(-g, 0, 0).steer)).toBeCloseTo(Math.PI, 10);
    // A small wheel turn reads as the same small change either way up.
    const a = tiltAngles(-Math.cos(0.2) * g, -Math.sin(0.2) * g, 0).steer;
    const b = tiltAngles(-g, 0, 0).steer;
    expect(angleDelta(a, b)).toBeCloseTo(0.2, 10);
  });

  it('does not depend on the strength of gravity and never yields NaN', () => {
    const a = tiltAngles(3, 1, -2);
    const b = tiltAngles(30, 10, -20);
    expect(b.steer).toBeCloseTo(a.steer, 12);
    expect(b.pitch).toBeCloseTo(a.pitch, 12);
    const zero = tiltAngles(0, 0, 0);
    expect(Math.abs(zero.steer)).toBe(0);
    expect(Math.abs(zero.pitch)).toBe(0);
    expect(tiltAngles(0, 0, -g).pitch).toBeCloseTo(Math.PI / 2, 10);
  });
});

describe('angleDelta', () => {
  it('is a plain difference for nearby angles', () => {
    expect(angleDelta(0.3, 0.1)).toBeCloseTo(0.2, 12);
    expect(angleDelta(0.1, 0.3)).toBeCloseTo(-0.2, 12);
    expect(angleDelta(1.2, 1.2)).toBe(0);
  });

  it('takes the short way round across ±π', () => {
    expect(angleDelta(3.1, -3.1)).toBeCloseTo(6.2 - Math.PI * 2, 10);
    expect(angleDelta(-3.1, 3.1)).toBeCloseTo(Math.PI * 2 - 6.2, 10);
  });

  it('always lands in [-π, π], even after many turns', () => {
    for (let a = -20; a <= 20; a += 0.37) {
      for (let b = -20; b <= 20; b += 1.13) {
        const d = angleDelta(a, b);
        expect(d).toBeGreaterThanOrEqual(-Math.PI - 1e-9);
        expect(d).toBeLessThanOrEqual(Math.PI + 1e-9);
        // Same angle modulo a full turn.
        expect(Math.cos(d)).toBeCloseTo(Math.cos(a - b), 9);
        expect(Math.sin(d)).toBeCloseTo(Math.sin(a - b), 9);
      }
    }
    expect(angleDelta(10 * Math.PI + 0.1, 0)).toBeCloseTo(0.1, 9);
  });
});

describe('snapThrottle', () => {
  it('snaps to stop and to full near the ends, and leaves the middle alone', () => {
    expect(snapThrottle(0)).toBe(0);
    expect(snapThrottle(0.05)).toBe(0);
    expect(snapThrottle(0.06)).toBe(0.06);
    expect(snapThrottle(0.5)).toBe(0.5);
    expect(snapThrottle(0.94)).toBe(0.94);
    expect(snapThrottle(0.95)).toBe(1);
    expect(snapThrottle(1)).toBe(1);
  });

  it('lets small steps climb out of either end when they add to the unsnapped value', () => {
    // What the keys and a controller do: a step far smaller than the snap, sixty times a second.
    let raw = 0;
    let shown = 0;
    for (let i = 0; i < 120; i++) {
      raw = Math.min(1, raw + 0.012);
      shown = snapThrottle(raw);
    }
    expect(shown).toBe(1);
    for (let i = 0; i < 120; i++) {
      raw = Math.max(0, raw - 0.012);
      shown = snapThrottle(raw);
    }
    expect(shown).toBe(0);
    // Stepping from the snapped value instead never gets anywhere: the bug this guards against.
    let stuck = 0;
    for (let i = 0; i < 120; i++) stuck = snapThrottle(stuck + 0.012);
    expect(stuck).toBe(0);
  });
});
