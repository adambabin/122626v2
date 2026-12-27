import { describe, expect, it } from 'vitest';
import { BURN_BELOW, DamageEmitter, damageRates, damageStage, engineFlicker, SPARK_BELOW, VENT_BELOW } from '../src/systems/damage';

describe('damageStage', () => {
  it('steps through sound, sparking, venting and burning as the hull fails', () => {
    expect(damageStage(1)).toBe(0);
    expect(damageStage(SPARK_BELOW)).toBe(0);
    expect(damageStage(SPARK_BELOW - 0.01)).toBe(1);
    expect(damageStage(VENT_BELOW)).toBe(1);
    expect(damageStage(VENT_BELOW - 0.01)).toBe(2);
    expect(damageStage(BURN_BELOW)).toBe(2);
    expect(damageStage(BURN_BELOW - 0.01)).toBe(3);
    expect(damageStage(0)).toBe(3);
  });

  it('treats nonsense as a sound hull rather than a fire', () => {
    expect(damageStage(Number.NaN)).toBe(0);
    expect(damageRates(Number.NaN)).toEqual({ vent: 0, fire: 0, sparks: 0 });
    expect(damageRates(7)).toEqual({ vent: 0, fire: 0, sparks: 0 });
  });
});

describe('damageRates', () => {
  it('gives off nothing from a healthy ship', () => {
    for (const f of [1, 0.9, 0.61, SPARK_BELOW]) expect(damageRates(f)).toEqual({ vent: 0, fire: 0, sparks: 0 });
  });

  it('never eases off as the hull gets worse', () => {
    let previous = damageRates(1);
    for (let f = 1; f >= -0.05; f -= 0.01) {
      const now = damageRates(f);
      expect(now.sparks).toBeGreaterThanOrEqual(previous.sparks);
      expect(now.vent).toBeGreaterThanOrEqual(previous.vent);
      expect(now.fire).toBeGreaterThanOrEqual(previous.fire);
      for (const value of Object.values(now)) expect(Number.isFinite(value) && value >= 0).toBe(true);
      previous = now;
    }
  });

  it('adds each sign of damage at its own threshold', () => {
    expect(damageRates(0.5)).toMatchObject({ vent: 0, fire: 0 });
    expect(damageRates(0.5).sparks).toBeGreaterThan(0);
    expect(damageRates(0.3).vent).toBeGreaterThan(0);
    expect(damageRates(0.3).fire).toBe(0);
    expect(damageRates(0.1).fire).toBeGreaterThan(0);
  });

  it('stays within what the particle pool can carry for a full fight', () => {
    // Worst case: a ship on its last legs. Lifetimes are about 1.2 s gas, 0.4 s flame, 0.4 s sparks of 5 particles.
    const worst = damageRates(0);
    const alive = worst.vent * 1.2 + worst.fire * 0.4 + worst.sparks * 5 * 0.4;
    // The player and twelve enemies at 70 % output, all burning at once, against a pool of 960.
    expect(alive * (1 + 12 * 0.7)).toBeLessThan(480);
  });
});

describe('DamageEmitter', () => {
  const run = (fraction: number, dt: number, seconds: number, intensity = 1) => {
    const emitter = new DamageEmitter();
    const total = { vent: 0, fire: 0, sparks: 0 };
    for (let t = 0; t < seconds - 1e-9; t += dt) {
      const burst = emitter.step(fraction, dt, intensity);
      total.vent += burst.vent;
      total.fire += burst.fire;
      total.sparks += burst.sparks;
    }
    return total;
  };

  it('emits the same amount at any frame rate', () => {
    for (const fraction of [0.5, 0.3, 0.1, 0]) {
      const rates = damageRates(fraction);
      for (const dt of [1 / 120, 1 / 60, 1 / 30, 0.05]) {
        const total = run(fraction, dt, 20);
        expect(Math.abs(total.vent - rates.vent * 20), `vent ${fraction} ${dt}`).toBeLessThanOrEqual(1.5);
        expect(Math.abs(total.fire - rates.fire * 20), `fire ${fraction} ${dt}`).toBeLessThanOrEqual(1.5);
        expect(Math.abs(total.sparks - rates.sparks * 20), `sparks ${fraction} ${dt}`).toBeLessThanOrEqual(1.5);
      }
    }
  });

  it('emits whole particles only, and nothing from a sound hull', () => {
    const emitter = new DamageEmitter();
    for (let i = 0; i < 600; i++) {
      const burst = emitter.step(0.05, 1 / 60);
      for (const n of [burst.vent, burst.fire, burst.sparks]) expect(Number.isInteger(n) && n >= 0).toBe(true);
    }
    expect(run(0.8, 1 / 60, 30)).toEqual({ vent: 0, fire: 0, sparks: 0 });
  });

  it('scales with intensity', () => {
    const full = run(0.05, 1 / 60, 20);
    const half = run(0.05, 1 / 60, 20, 0.5);
    expect(half.vent).toBeGreaterThan(full.vent * 0.4);
    expect(half.vent).toBeLessThan(full.vent * 0.6);
    expect(run(0.05, 1 / 60, 20, 0)).toEqual({ vent: 0, fire: 0, sparks: 0 });
  });

  it('flags the frame the hull drops into a worse stage, once', () => {
    const emitter = new DamageEmitter();
    expect(emitter.step(0.9, 0.016).worsened).toBe(false);
    expect(emitter.step(0.5, 0.016).worsened).toBe(true);
    expect(emitter.step(0.5, 0.016).worsened).toBe(false);
    expect(emitter.step(0.45, 0.016).worsened).toBe(false);
    expect(emitter.step(0.2, 0.016).worsened).toBe(true);
    expect(emitter.step(0.1, 0.016).worsened).toBe(true);
    expect(emitter.step(0.1, 0.016).worsened).toBe(false);
    // Repairs do not flash; taking the same damage again after a repair does.
    expect(emitter.step(0.9, 0.016).worsened).toBe(false);
    expect(emitter.step(0.1, 0.016).worsened).toBe(true);
    emitter.reset();
    expect(emitter.step(0.5, 0.016).worsened).toBe(true);
  });

  it('survives a zero or negative time step', () => {
    const emitter = new DamageEmitter();
    expect(emitter.step(0, 0)).toMatchObject({ vent: 0, fire: 0, sparks: 0 });
    expect(emitter.step(0, -1)).toMatchObject({ vent: 0, fire: 0, sparks: 0 });
  });
});

describe('engineFlicker', () => {
  it('leaves a ship that is not burning alone', () => {
    for (let t = 0; t < 30; t += 0.037) {
      expect(engineFlicker(1, t)).toBe(1);
      expect(engineFlicker(BURN_BELOW, t)).toBe(1);
    }
  });

  it('stutters a burning ship: mostly lit, sometimes not, never dead or over-bright', () => {
    let dips = 0;
    let samples = 0;
    for (let t = 0; t < 60; t += 1 / 60) {
      const value = engineFlicker(0.05, t);
      expect(value).toBeGreaterThanOrEqual(0.3);
      expect(value).toBeLessThanOrEqual(1);
      if (value < 0.5) dips++;
      samples++;
    }
    expect(dips / samples).toBeGreaterThan(0.03);
    expect(dips / samples).toBeLessThan(0.35);
  });
});
