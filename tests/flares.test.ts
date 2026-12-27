import { describe, expect, it } from 'vitest';
import { ENEMIES } from '../src/systems/factions';
import { beepGap, canLaunch, carriesMissiles, FLARE, flareState, fooled, SEEKER, wouldFool, type LauncherDef } from '../src/systems/flares';
import { computeStats, DEFAULT_SHIP, noUpgrades } from '../src/ship/parts';

const launcher: LauncherDef = { fromTier: 1, every: [11, 17], min: 700, max: 3200, cone: 0.5 };

describe('who launches, and when', () => {
  it('gives missiles to seasoned crews and wanted pilots only', () => {
    expect(carriesMissiles(launcher, 0, false)).toBe(false);
    expect(carriesMissiles(launcher, 1, false)).toBe(true);
    expect(carriesMissiles(launcher, 3, false)).toBe(true);
    expect(carriesMissiles(launcher, 0, true)).toBe(true);
    expect(carriesMissiles(undefined, 3, true)).toBe(false);
  });

  it('fires only with the quarry ahead and at a sensible distance', () => {
    expect(canLaunch(launcher, 1500, 0.1)).toBe(true);
    expect(canLaunch(launcher, 1500, -0.4)).toBe(true);
    expect(canLaunch(launcher, 1500, 0.8)).toBe(false);
    expect(canLaunch(launcher, 300, 0)).toBe(false);
    expect(canLaunch(launcher, 5000, 0)).toBe(false);
  });

  it('arms pirates, and leaves a new pilot\'s first raiders without', () => {
    const pirate = ENEMIES.raider.abilities.missiles!;
    expect(pirate).toBeDefined();
    expect(pirate.fromTier).toBeGreaterThanOrEqual(1);
    expect(pirate.every[0]).toBeGreaterThan(FLARE.cooldown);
    expect(pirate.min).toBeLessThan(pirate.max);
    // Missiles are the pirates' trick: the alien factions keep their own.
    for (const kind of ['needle', 'broodmother', 'lancer', 'bulwark', 'shard', 'prism'] as const) expect(ENEMIES[kind].abilities.missiles).toBeUndefined();
  });
});

describe('the missile', () => {
  it('cannot be outrun, but turns worse than the ship it chases', () => {
    const stats = computeStats(DEFAULT_SHIP, noUpgrades());
    expect(SEEKER.speed).toBeGreaterThan(stats.boostSpeed);
    expect(SEEKER.turn).toBeLessThan(3.2);
    // One hit hurts but never kills a healthy ship outright.
    expect(SEEKER.damage).toBeLessThan(stats.shield);
    expect(SEEKER.life * SEEKER.speed).toBeGreaterThan(launcher.max);
  });
});

describe('flares', () => {
  it('fool a missile that is close while they burn', () => {
    expect(fooled(600, 0.5)).toBe(true);
    expect(fooled(FLARE.range, 0)).toBe(true);
    expect(fooled(FLARE.range + 1, 0.5)).toBe(false);
    expect(fooled(600, FLARE.burn)).toBe(false);
    expect(fooled(600, FLARE.burn + 3)).toBe(false);
  });

  it('are wasted when let go too early', () => {
    // Launched from far off: the flare would burn out before the missile came near.
    expect(wouldFool(3200, SEEKER.speed)).toBe(false);
    expect(wouldFool(1800, SEEKER.speed)).toBe(true);
    expect(wouldFool(900, 0)).toBe(true);
    // A missile flying away (lost, or still turning) is judged on distance alone.
    expect(wouldFool(2000, -400)).toBe(false);
    expect(wouldFool(1100, -400)).toBe(true);
  });

  it('never light the button for a flare that would fail', () => {
    // Fly a missile straight in at a steady closing speed and let the flare go the moment the button says so.
    for (const closing of [200, 460, 720, 980, 1300]) {
      let distance = 3200;
      const dt = 1 / 60;
      while (!wouldFool(distance, closing) && distance > 0) distance -= closing * dt;
      let age = 0;
      let caught = false;
      while (age < FLARE.burn) {
        if (fooled(distance, age)) {
          caught = true;
          break;
        }
        distance -= closing * dt;
        age += dt;
      }
      expect(caught, `closing at ${closing}`).toBe(true);
    }
  });

  it('show the right thing on the button', () => {
    expect(flareState(false, 0, 500, 700)).toBe('hidden');
    expect(flareState(false, 3, 500, 700)).toBe('hidden');
    expect(flareState(true, 2, 500, 700)).toBe('cooling');
    expect(flareState(true, 0, 3200, 700)).toBe('wait');
    expect(flareState(true, 0, 1000, 700)).toBe('ready');
  });

  it('beep faster as the missile closes', () => {
    expect(beepGap(3200)).toBeGreaterThan(beepGap(1200));
    expect(beepGap(1200)).toBeGreaterThan(beepGap(200));
    expect(beepGap(0)).toBeGreaterThan(0.1);
    expect(beepGap(99_999)).toBeLessThanOrEqual(0.7);
  });
});
