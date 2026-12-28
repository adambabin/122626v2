import { describe, expect, it } from 'vitest';
import { AUTO_CONE, AUTO_REACH, BURN_SECONDS, BURST_SECONDS, TapActions } from '../src/systems/onethumb';

const DT = 1 / 60;
function run(taps: TapActions, seconds: number): void {
  for (let t = 0; t < seconds - 1e-9; t += DT) taps.update(DT);
}

describe('flying with one thumb: nothing is held', () => {
  it('starts with everything off', () => {
    const taps = new TapActions();
    expect(taps.burn).toBe(0);
    expect(taps.burst).toBe(0);
    expect(taps.braking).toBe(false);
  });

  it('burns for three seconds on one tap of Boost, then stops by itself', () => {
    const taps = new TapActions();
    taps.tapBoost();
    expect(taps.burn).toBe(BURN_SECONDS);
    run(taps, BURN_SECONDS - 0.5);
    expect(taps.burn).toBeGreaterThan(0);
    run(taps, 0.6);
    expect(taps.burn).toBe(0);
    run(taps, 5);
    expect(taps.burn).toBe(0);
  });

  it('cuts a burn short on a second tap', () => {
    const taps = new TapActions();
    taps.tapBoost();
    run(taps, 1);
    taps.tapBoost();
    expect(taps.burn).toBe(0);
    taps.tapBoost();
    expect(taps.burn).toBe(BURN_SECONDS);
  });

  it('shoots for two seconds on one tap of Fire, and a second tap stops it', () => {
    const taps = new TapActions();
    taps.tapFire();
    expect(taps.burst).toBe(BURST_SECONDS);
    run(taps, 1);
    expect(taps.burst).toBeGreaterThan(0);
    taps.tapFire();
    expect(taps.burst).toBe(0);
    taps.tapFire();
    run(taps, BURST_SECONDS + 0.1);
    expect(taps.burst).toBe(0);
  });

  it('keeps the brake on until it is tapped again', () => {
    const taps = new TapActions();
    taps.tapBrake();
    run(taps, 30);
    expect(taps.braking).toBe(true);
    taps.tapBrake();
    expect(taps.braking).toBe(false);
  });

  it('never boosts and brakes at once', () => {
    const taps = new TapActions();
    taps.tapBoost();
    taps.tapBrake();
    expect(taps.braking).toBe(true);
    expect(taps.burn).toBe(0);
    taps.tapBoost();
    expect(taps.braking).toBe(false);
    expect(taps.burn).toBe(BURN_SECONDS);
    // Cutting a burn short does not bring the brake back.
    taps.tapBoost();
    expect(taps.braking).toBe(false);
  });

  it('lets the brake go when a speed is set', () => {
    const taps = new TapActions();
    taps.tapBrake();
    taps.speedSet();
    expect(taps.braking).toBe(false);
  });

  it('firing does not disturb boost or brake', () => {
    const taps = new TapActions();
    taps.tapBrake();
    taps.tapFire();
    expect(taps.braking).toBe(true);
    taps.tapBrake();
    taps.tapBoost();
    taps.tapFire();
    expect(taps.burn).toBe(BURN_SECONDS);
  });

  it('clears everything when a menu comes up or the phone is turned', () => {
    const taps = new TapActions();
    taps.tapBoost();
    taps.tapFire();
    taps.tapBrake();
    taps.tapFire();
    taps.clear();
    expect(taps.burn).toBe(0);
    expect(taps.burst).toBe(0);
    expect(taps.braking).toBe(false);
  });

  it('never runs a timer below zero, whatever the step', () => {
    const taps = new TapActions();
    taps.tapBoost();
    taps.tapFire();
    taps.update(100);
    expect(taps.burn).toBe(0);
    expect(taps.burst).toBe(0);
    taps.update(0);
    expect(taps.burn).toBe(0);
  });

  it('fires by itself only when the nose is nearly on, and only at fighting range', () => {
    expect(AUTO_CONE).toBeGreaterThan(0.02);
    expect(AUTO_CONE).toBeLessThan(0.12);
    expect(AUTO_REACH).toBeGreaterThan(1000);
    expect(AUTO_REACH).toBeLessThan(4000);
  });
});
