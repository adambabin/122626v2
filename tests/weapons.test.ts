import { describe, expect, it } from 'vitest';
import { computeStats, DEFAULT_SHIP, noUpgrades } from '../src/ship/parts';
import { boltLife, damageRate, energyRate, isWeaponId, weaponById, weaponChanges, WEAPON_IDS, WEAPONS } from '../src/ship/weapons';
import { buyWeapon, fitWeapon } from '../src/systems/progress';
import { defaultSave, sanitizeSave } from '../src/systems/save';

const stats = computeStats(DEFAULT_SHIP, noUpgrades());

describe('the weapons', () => {
  it('are the stock pulse lasers, a beam and a cannon', () => {
    expect(WEAPON_IDS).toEqual(['pulse', 'beam', 'cannon']);
    expect(Object.keys(WEAPONS).sort()).toEqual([...WEAPON_IDS].sort());
    for (const id of WEAPON_IDS) {
      const weapon = WEAPONS[id];
      expect(weapon.id).toBe(id);
      expect(weapon.name.length).toBeGreaterThan(3);
      expect(weapon.blurb.length).toBeGreaterThan(20);
      expect(weapon.blurb.length).toBeLessThanOrEqual(140);
      expect(weapon.best.length).toBeGreaterThan(5);
    }
    expect(new Set(WEAPON_IDS.map((id) => WEAPONS[id].name)).size).toBe(3);
  });

  it('keep the pulse lasers exactly as they have always been', () => {
    const pulse = WEAPONS.pulse;
    expect(pulse.price).toBe(0);
    expect([pulse.gap, pulse.quadGap, pulse.bolts, pulse.damage, pulse.energy, pulse.speed]).toEqual([0.19, 0.14, 2, 1, 3.2, 2600]);
    // A bolt lived a second and a half.
    expect(boltLife(pulse)).toBeCloseTo(1.5, 6);
    expect(pulse.pierce).toBe(0);
  });

  it('are a choice, not a ladder: none does much more damage than another', () => {
    const pulse = damageRate(WEAPONS.pulse);
    for (const id of WEAPON_IDS) {
      const ratio = damageRate(WEAPONS[id]) / pulse;
      expect(ratio, id).toBeGreaterThan(0.75);
      expect(ratio, id).toBeLessThan(1.25);
      // The same holds on a ship with four gun mounts.
      const quad = damageRate(WEAPONS[id], true) / damageRate(WEAPONS.pulse, true);
      expect(quad, `${id} quad`).toBeGreaterThan(0.55);
      expect(quad, `${id} quad`).toBeLessThan(1.25);
    }
  });

  it('trade something for what they are good at', () => {
    const { pulse, beam, cannon } = WEAPONS;
    // The beam cannot miss, so it does less, reaches less and drinks more.
    expect(beam.kind).toBe('beam');
    expect(beam.speed).toBe(0);
    expect(damageRate(beam)).toBeLessThan(damageRate(pulse));
    expect(beam.range).toBeLessThan(pulse.range / 2);
    expect(energyRate(beam)).toBeGreaterThan(energyRate(pulse));
    // The cannon hits hardest and gets through armour, but its shell is slow and its shots far apart.
    expect(damageRate(cannon)).toBeGreaterThan(damageRate(pulse));
    expect(cannon.pierce).toBeGreaterThan(0);
    expect(cannon.pierce).toBeLessThan(1);
    expect(cannon.speed).toBeLessThan(pulse.speed);
    expect(cannon.gap).toBeGreaterThan(pulse.gap * 3);
    expect(cannon.bolts * cannon.damage).toBeGreaterThan(pulse.bolts * pulse.damage * 4);
    // A shell still reaches as far as a bolt.
    expect(boltLife(cannon) * cannon.speed).toBeCloseTo(pulse.range, 6);
  });

  it('can all be fired for a good while on a stock ship', () => {
    for (const id of WEAPON_IDS) {
      const weapon = WEAPONS[id];
      const drain = energyRate(weapon) - stats.energyRegen;
      // With the reactor running, a full bank lasts at least fifteen seconds of holding the trigger.
      expect(drain <= 0 || stats.energy / drain > 15, id).toBe(true);
      // And a single shot never costs more than a fifth of the bank.
      if (weapon.kind === 'bolt') expect(weapon.energy).toBeLessThan(stats.energy / 5);
    }
  });

  it('cost about what a good part does, and the stock guns nothing', () => {
    expect(WEAPONS.beam.price).toBeGreaterThan(2000);
    expect(WEAPONS.cannon.price).toBeGreaterThan(2000);
    expect(WEAPONS.beam.price).toBeLessThan(8000);
    expect(WEAPONS.cannon.price).toBeLessThan(8000);
  });

  it('are found by id, with the stock guns for anything unknown', () => {
    expect(weaponById('cannon')).toBe(WEAPONS.cannon);
    expect(weaponById('death-ray')).toBe(WEAPONS.pulse);
    expect(isWeaponId('beam')).toBe(true);
    expect(isWeaponId('death-ray')).toBe(false);
    expect(isWeaponId(7)).toBe(false);
  });
});

describe('what the shipyard says a weapon would change', () => {
  const text = (from: keyof typeof WEAPONS, to: keyof typeof WEAPONS) => weaponChanges(WEAPONS[from], WEAPONS[to]).map((line) => `${line.label} ${line.text}${line.better ? ' (better)' : line.better === false ? ' (worse)' : ''}`);

  it('says nothing about the weapon already fitted', () => {
    for (const id of WEAPON_IDS) expect(weaponChanges(WEAPONS[id], WEAPONS[id])).toEqual([]);
  });

  it('puts the beam against the pulse lasers', () => {
    expect(text('pulse', 'beam')).toEqual(['Damage \u221218% (worse)', 'Range \u221259% (worse)', 'Energy use +25% (worse)', 'Shot instant (better)']);
  });

  it('puts the cannon against the pulse lasers', () => {
    expect(text('pulse', 'cannon')).toEqual(['Damage +14% (better)', 'Shot speed \u221227% (worse)', 'Through armour 50% (better)']);
  });

  it('runs the other way when going back', () => {
    expect(text('beam', 'pulse')).toContain('Shot has to be led (worse)');
    expect(text('beam', 'pulse')).toContain('Damage +22% (better)');
    expect(text('cannon', 'pulse')).toContain('Through armour 0% (worse)');
  });

  it('always has something to say about a different weapon', () => {
    for (const from of WEAPON_IDS) for (const to of WEAPON_IDS) if (from !== to) expect(weaponChanges(WEAPONS[from], WEAPONS[to]).length, `${from} to ${to}`).toBeGreaterThan(1);
  });
});

describe('buying and fitting', () => {
  it('starts every pilot with the pulse lasers fitted and owned', () => {
    const save = defaultSave();
    expect(save.weapon).toBe('pulse');
    expect(save.ownedWeapons).toEqual(['pulse']);
  });

  it('sells a weapon once, for its price, and does not fit it unasked', () => {
    const save = defaultSave();
    save.credits = 5000;
    expect(buyWeapon(save, 'beam')).toBe(true);
    expect(save.credits).toBe(5000 - WEAPONS.beam.price);
    expect(save.ownedWeapons).toEqual(['pulse', 'beam']);
    expect(save.weapon).toBe('pulse');
    // Already owned.
    expect(buyWeapon(save, 'beam')).toBe(false);
    expect(buyWeapon(save, 'pulse')).toBe(false);
    // Not enough left for the cannon.
    expect(buyWeapon(save, 'cannon')).toBe(false);
    expect(save.credits).toBe(5000 - WEAPONS.beam.price);
  });

  it('fits what is owned and keeps the guns taken off', () => {
    const save = defaultSave();
    save.credits = 20_000;
    expect(fitWeapon(save, 'cannon')).toBe(false);
    buyWeapon(save, 'cannon');
    expect(fitWeapon(save, 'cannon')).toBe(true);
    expect(save.weapon).toBe('cannon');
    // Fitting what is fitted changes nothing.
    expect(fitWeapon(save, 'cannon')).toBe(false);
    expect(fitWeapon(save, 'pulse')).toBe(true);
    expect(save.ownedWeapons).toEqual(['pulse', 'cannon']);
    // Going back costs nothing.
    expect(save.credits).toBe(20_000 - WEAPONS.cannon.price);
  });

  it('survives a save and a load, and mends a broken record', () => {
    const save = defaultSave();
    save.credits = 20_000;
    buyWeapon(save, 'beam');
    fitWeapon(save, 'beam');
    const loaded = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(loaded.weapon).toBe('beam');
    expect(loaded.ownedWeapons).toEqual(['pulse', 'beam']);

    const old = JSON.parse(JSON.stringify(defaultSave()));
    delete old.weapon;
    delete old.ownedWeapons;
    expect(sanitizeSave(old).weapon).toBe('pulse');
    expect(sanitizeSave(old).ownedWeapons).toEqual(['pulse']);

    // A weapon fitted that was never bought, or that does not exist.
    expect(sanitizeSave({ ...old, weapon: 'cannon', ownedWeapons: ['beam'] }).weapon).toBe('pulse');
    expect(sanitizeSave({ ...old, weapon: 'death-ray', ownedWeapons: ['death-ray', 'beam', 'beam', 3] }).ownedWeapons).toEqual(['pulse', 'beam']);
    expect(sanitizeSave({ ...old, weapon: 'beam', ownedWeapons: 'all of them' }).weapon).toBe('pulse');
  });
});
