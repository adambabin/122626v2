import { describe, expect, it } from 'vitest';
import { computeStats, DEFAULT_SHIP, FRAMES, frameById, MAX_UPGRADE, noUpgrades, PAINTS, partById, SLOTS, upgradePrice, validConfig, type FrameId } from '../src/ship/parts';
import { buildShipGeometry } from '../src/ship/shipgeo';
import { stationById, STATIONS, stationStar } from '../src/world/data';
import {
  buyShip,
  cleanHangar,
  factoryShip,
  ferryFee,
  ferryShip,
  frameTraits,
  HANGAR,
  holdNeeded,
  sellShip,
  shipTitle,
  shipValue,
  stationName,
  switchShip,
  upgradeSpend,
} from '../src/systems/hangar';
import { defaultSave, sanitizeSave } from '../src/systems/save';

const HOME = STATIONS[0]!.id;
const AWAY = STATIONS[1]!.id;

function rich() {
  const save = defaultSave();
  save.credits = 200_000;
  return save;
}

describe('airframes', () => {
  it('offers four, each one its own thing', () => {
    expect(FRAMES.map((f) => f.id).sort()).toEqual(['courier', 'freighter', 'interceptor', 'racer']);
    expect(new Set(FRAMES.map((f) => f.name)).size).toBe(FRAMES.length);
    for (const frame of FRAMES) {
      expect(frame.price).toBeGreaterThan(0);
      expect(frame.blurb.length).toBeGreaterThan(20);
      // Factory paint is on the paint chart, so the shipyard can show which swatch is on.
      for (const color of frame.paint) expect(PAINTS.some((p) => p.color === color)).toBe(true);
    }
  });

  it('leaves the courier exactly as ships were before there was a choice', () => {
    const courier = frameById('courier');
    expect(courier.mods).toEqual({});
    expect(courier.shape).toEqual([1, 1, 1]);
    const { frame: _frame, ...old } = DEFAULT_SHIP;
    expect(computeStats(old, noUpgrades())).toEqual(computeStats(DEFAULT_SHIP, noUpgrades()));
    expect(frameById(undefined).id).toBe('courier');
    expect(frameById('battleship').id).toBe('courier');
  });

  it('gives every other airframe something and takes something away', () => {
    for (const frame of FRAMES.filter((f) => f.id !== 'courier')) {
      const traits = frameTraits(frame);
      expect(traits.some((t) => t.better), frame.id).toBe(true);
      expect(traits.some((t) => !t.better), frame.id).toBe(true);
    }
    expect(frameTraits(frameById('courier'))).toEqual([]);
  });

  it('makes each one best at what it is for', () => {
    const stats = (frame: FrameId) => computeStats({ ...DEFAULT_SHIP, frame }, noUpgrades());
    const courier = stats('courier');
    const freighter = stats('freighter');
    const racer = stats('racer');
    const interceptor = stats('interceptor');
    expect(freighter.cargo).toBe(courier.cargo + 26);
    expect(freighter.hull).toBeGreaterThan(courier.hull * 1.4);
    expect(freighter.maxSpeed).toBeLessThan(courier.maxSpeed);
    expect(freighter.pitchRate).toBeLessThan(courier.pitchRate * 0.8);
    expect(racer.maxSpeed).toBeGreaterThan(courier.maxSpeed * 1.15);
    expect(racer.accel).toBeGreaterThan(courier.accel * 1.3);
    expect(racer.hull).toBeLessThan(courier.hull);
    expect(racer.laserDamage).toBeLessThan(courier.laserDamage);
    expect(interceptor.laserDamage).toBeGreaterThan(courier.laserDamage * 1.2);
    expect(interceptor.pitchRate).toBeGreaterThan(courier.pitchRate * 1.15);
    expect(interceptor.cargo).toBeLessThan(courier.cargo);
    // Fastest, toughest, hardest-hitting and roomiest are four different ships.
    const all = { courier, freighter, racer, interceptor };
    const best = (key: 'maxSpeed' | 'hull' | 'laserDamage' | 'cargo') => (Object.keys(all) as (keyof typeof all)[]).reduce((a, b) => (all[b][key] > all[a][key] ? b : a));
    expect([best('maxSpeed'), best('hull'), best('laserDamage'), best('cargo')]).toEqual(['racer', 'freighter', 'interceptor', 'freighter']);
  });

  it('never leaves a ship with less than no hold', () => {
    for (const frame of FRAMES) {
      for (const body of ['lance', 'hauler', 'manta', 'twin']) {
        const stats = computeStats({ ...DEFAULT_SHIP, frame: frame.id, body }, noUpgrades());
        expect(stats.cargo).toBeGreaterThanOrEqual(0);
        expect(Number.isInteger(stats.cargo)).toBe(true);
      }
    }
    // A racer keeps a couple of units even on the slimmest body.
    expect(computeStats({ ...DEFAULT_SHIP, frame: 'racer' }, noUpgrades()).cargo).toBeGreaterThanOrEqual(2);
  });

  it('reads a frame back from a save, and mends a bad one', () => {
    expect(validConfig({ ...DEFAULT_SHIP, frame: 'racer' }).frame).toBe('racer');
    expect(validConfig({ ...DEFAULT_SHIP, frame: 'dreadnought' as FrameId }).frame).toBe('courier');
    const { frame: _frame, ...old } = DEFAULT_SHIP;
    expect(validConfig(old).frame).toBe('courier');
  });

  it('gives each airframe its own shape', () => {
    const width = (frame: FrameId) => {
      const geo = buildShipGeometry({ ...DEFAULT_SHIP, frame });
      geo.hull.computeBoundingBox();
      const box = geo.hull.boundingBox!;
      return { x: box.max.x - box.min.x, y: box.max.y - box.min.y, z: box.max.z - box.min.z, radius: geo.radius, eye: geo.eye.clone(), nozzle: geo.nozzles[0]!.pos.clone(), count: geo.hull.getAttribute('position').count };
    };
    const courier = width('courier');
    const freighter = width('freighter');
    const racer = width('racer');
    const interceptor = width('interceptor');
    expect(freighter.y).toBeGreaterThan(courier.y * 1.25);
    expect(freighter.radius).toBeGreaterThan(courier.radius * 1.08);
    expect(racer.z).toBeGreaterThan(courier.z * 1.12);
    expect(racer.y).toBeLessThan(courier.y);
    expect(interceptor.y).toBeLessThan(courier.y * 0.95);
    // Each carries something of its own, so it is more than the courier stretched.
    for (const other of [freighter, racer, interceptor]) expect(other.count).toBeGreaterThan(courier.count);
    // The pilot's eye and the engine move with the hull they are part of.
    expect(freighter.eye.y).toBeCloseTo(courier.eye.y * 1.3, 5);
    expect(racer.nozzle.z).toBeCloseTo(courier.nozzle.z * 1.18, 5);
    // Normals are still unit length after an uneven stretch.
    const normal = buildShipGeometry({ ...DEFAULT_SHIP, frame: 'freighter' }).hull.getAttribute('normal');
    for (let i = 0; i < normal.count; i += 37) expect(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1, 3);
  });
});

describe('buying a ship', () => {
  it('puts a factory-fresh one in the hangar here', () => {
    const save = rich();
    expect(buyShip(save, 'freighter', HOME)).toBe('ok');
    expect(save.credits).toBe(200_000 - frameById('freighter').price);
    expect(save.hangar).toHaveLength(1);
    const bought = save.hangar[0]!;
    expect(bought.station).toBe(HOME);
    expect(bought.ship.frame).toBe('freighter');
    expect(bought.hull).toBe(1);
    expect(bought.upgrades).toEqual(noUpgrades());
    expect(bought.weapon).toBe('pulse');
    expect(bought.name).toBe('');
    // Nothing on it that has to be bought first.
    for (const slot of SLOTS) expect(partById(bought.ship[slot]).price === 0 || save.ownedParts.includes(bought.ship[slot])).toBe(true);
    // The ship being flown is untouched.
    expect(save.ship).toEqual(DEFAULT_SHIP);
  });

  it('wears its factory colours', () => {
    for (const frame of FRAMES) {
      const ship = factoryShip(frame.id);
      expect([ship.primary, ship.secondary]).toEqual([...frame.paint]);
      expect(ship.frame).toBe(frame.id);
    }
  });

  it('is refused without the credits, and when the hangar is full', () => {
    const poor = defaultSave();
    poor.credits = frameById('racer').price - 1;
    expect(buyShip(poor, 'racer', HOME)).toBe('credits');
    expect(poor.hangar).toHaveLength(0);
    expect(poor.credits).toBe(frameById('racer').price - 1);

    const save = rich();
    for (let i = 0; i < HANGAR.max - 1; i++) expect(buyShip(save, 'courier', HOME)).toBe('ok');
    const before = save.credits;
    expect(buyShip(save, 'courier', HOME)).toBe('full');
    expect(save.credits).toBe(before);
    // The one being flown counts toward the limit.
    expect(save.hangar.length + 1).toBe(HANGAR.max);
  });
});

describe('changing ships', () => {
  it('takes the stored ship out and leaves the other in its place', () => {
    const save = rich();
    save.shipName = 'Old Faithful';
    save.upgrades.engine = 2;
    save.hull = 0.6;
    save.ownedWeapons.push('cannon');
    save.weapon = 'cannon';
    buyShip(save, 'interceptor', HOME);
    save.hangar[0]!.name = 'Needle';
    save.hangar[0]!.upgrades.weapon = 3;
    save.missiles = 5;

    expect(switchShip(save, 0, HOME)).toBe('ok');
    expect(save.ship.frame).toBe('interceptor');
    expect(save.shipName).toBe('Needle');
    expect(save.upgrades.weapon).toBe(3);
    expect(save.upgrades.engine).toBe(0);
    expect(save.hull).toBe(1);
    expect(save.weapon).toBe('pulse');
    // Missiles go across with the pilot.
    expect(save.missiles).toBe(5);
    expect(save.hangar).toHaveLength(1);
    expect(save.hangar[0]).toEqual({ ship: DEFAULT_SHIP, name: 'Old Faithful', upgrades: { ...noUpgrades(), engine: 2 }, weapon: 'cannon', hull: 0.6, station: HOME });

    // And back again: everything as it was.
    expect(switchShip(save, 0, HOME)).toBe('ok');
    expect(save.ship).toEqual(DEFAULT_SHIP);
    expect(save.shipName).toBe('Old Faithful');
    expect(save.upgrades.engine).toBe(2);
    expect(save.hull).toBe(0.6);
    expect(save.weapon).toBe('cannon');
    expect(save.hangar[0]!.ship.frame).toBe('interceptor');
    expect(save.hangar[0]!.name).toBe('Needle');
  });

  it('only works where the ship is kept', () => {
    const save = rich();
    buyShip(save, 'racer', AWAY);
    expect(switchShip(save, 0, HOME)).toBe('away');
    expect(save.ship.frame).toBe('courier');
    expect(switchShip(save, 3, HOME)).toBe('missing');
    expect(switchShip(save, -1, HOME)).toBe('missing');
  });

  it('refuses a ship whose hold will not take what is aboard', () => {
    const save = rich();
    buyShip(save, 'racer', HOME);
    const racerHold = computeStats(save.hangar[0]!.ship, noUpgrades()).cargo;
    save.cargo = { ore: racerHold + 1 };
    expect(switchShip(save, 0, HOME)).toBe('cargo');
    expect(save.ship.frame).toBe('courier');
    save.cargo = { ore: racerHold };
    expect(switchShip(save, 0, HOME)).toBe('ok');
    // Cargo went across untouched.
    expect(save.cargo).toEqual({ ore: racerHold });
  });

  it('counts freight under contract as well as the pilot\'s own', () => {
    const save = rich();
    buyShip(save, 'racer', HOME);
    const racerHold = computeStats(save.hangar[0]!.ship, noUpgrades()).cargo;
    save.cargo = { ore: 1 };
    save.missions = [{ id: 'm', kind: 'delivery', title: '', text: '', from: HOME, target: AWAY, reward: 100, cargo: racerHold, timeLeft: 0, progress: 0, goal: 0 } as never];
    expect(holdNeeded(save)).toBe(racerHold + 1);
    expect(switchShip(save, 0, HOME)).toBe('cargo');
  });

  it('falls back to the standard guns if the stored ship\'s are no longer owned', () => {
    const save = rich();
    buyShip(save, 'interceptor', HOME);
    save.hangar[0]!.weapon = 'cannon';
    expect(save.ownedWeapons).not.toContain('cannon');
    switchShip(save, 0, HOME);
    expect(save.weapon).toBe('pulse');
  });
});

describe('having a ship brought over', () => {
  it('costs nothing where it already is, and more the farther it comes', () => {
    expect(ferryFee(HOME, HOME)).toBe(0);
    const fees = STATIONS.filter((s) => s.id !== HOME).map((s) => ferryFee(HOME, s.id));
    for (const fee of fees) {
      expect(fee).toBeGreaterThanOrEqual(HANGAR.ferryBase);
      expect(fee % 50).toBe(0);
      // Never so dear that selling up and buying again is the better deal.
      expect(fee).toBeLessThan(frameById('courier').price * (1 - HANGAR.resale));
    }
    expect(new Set(fees).size).toBeGreaterThan(1);
    for (const s of STATIONS) expect(ferryFee(HOME, s.id)).toBe(ferryFee(s.id, HOME));
    // A ship brought through the gate costs more than one brought from anywhere this side of it.
    const home = stationById(HOME);
    const near = STATIONS.filter((s) => s.id !== HOME && stationStar(s) === stationStar(home)).map((s) => ferryFee(HOME, s.id));
    const far = STATIONS.filter((s) => stationStar(s) !== stationStar(home)).map((s) => ferryFee(HOME, s.id));
    expect(far.length).toBeGreaterThan(0);
    expect(Math.min(...far)).toBeGreaterThan(Math.max(...near));
    expect(Math.max(...far)).toBeLessThanOrEqual(HANGAR.ferryCap);
    expect(ferryFee('nowhere', HOME)).toBe(HANGAR.ferryBase);
  });

  it('pays the fee and moves the ship', () => {
    const save = rich();
    buyShip(save, 'freighter', AWAY);
    const before = save.credits;
    const fee = ferryFee(AWAY, HOME);
    expect(ferryShip(save, 0, HOME)).toBe(fee);
    expect(save.credits).toBe(before - fee);
    expect(save.hangar[0]!.station).toBe(HOME);
    expect(switchShip(save, 0, HOME)).toBe('ok');
  });

  it('is refused when it is already here, or the pilot cannot pay', () => {
    const save = rich();
    buyShip(save, 'freighter', AWAY);
    save.credits = ferryFee(AWAY, HOME) - 1;
    expect(ferryShip(save, 0, HOME)).toBe(-1);
    expect(save.hangar[0]!.station).toBe(AWAY);
    save.credits = 10_000;
    expect(ferryShip(save, 0, AWAY)).toBe(-1);
    expect(ferryShip(save, 4, HOME)).toBe(-1);
    expect(save.credits).toBe(10_000);
  });
});

describe('selling a ship', () => {
  it('pays part of the airframe and half the work done on it', () => {
    const save = rich();
    buyShip(save, 'racer', HOME);
    const stored = save.hangar[0]!;
    stored.upgrades.engine = 2;
    stored.upgrades.cargo = 1;
    const spend = upgradePrice('engine', 0) + upgradePrice('engine', 1) + upgradePrice('cargo', 0);
    expect(upgradeSpend(stored.upgrades)).toBe(spend);
    const value = Math.round(frameById('racer').price * HANGAR.resale + spend * HANGAR.upgradeResale);
    expect(shipValue(stored.ship, stored.upgrades)).toBe(value);
    const before = save.credits;
    expect(sellShip(save, 0)).toBe(value);
    expect(save.credits).toBe(before + value);
    expect(save.hangar).toHaveLength(0);
    expect(sellShip(save, 0)).toBe(-1);
  });

  it('is never a way to make money', () => {
    for (const frame of FRAMES) {
      const maxed = noUpgrades();
      for (const key of Object.keys(maxed) as (keyof typeof maxed)[]) maxed[key] = MAX_UPGRADE;
      expect(shipValue(factoryShip(frame.id), noUpgrades())).toBeLessThan(frame.price);
      expect(shipValue(factoryShip(frame.id), maxed)).toBeLessThan(frame.price + upgradeSpend(maxed));
    }
  });
});

describe('names and places', () => {
  it('calls a ship by its name, or by its class if it has none', () => {
    expect(shipTitle(factoryShip('freighter'), '')).toBe('Freighter');
    expect(shipTitle(factoryShip('freighter'), 'Big Lil')).toBe('Big Lil');
    expect(stationName(HOME)).toBe(STATIONS[0]!.name);
    expect(stationName('nowhere')).toBe('another station');
  });
});

describe('the hangar in a save', () => {
  it('comes back as it went in', () => {
    const save = rich();
    buyShip(save, 'freighter', HOME);
    buyShip(save, 'racer', AWAY);
    save.hangar[0]!.name = 'Big Lil';
    save.hangar[0]!.upgrades.cargo = 4;
    save.hangar[1]!.hull = 0.4;
    const back = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(back.hangar).toEqual(save.hangar);
  });

  it('is empty for a pilot from before there were hangars', () => {
    const old = JSON.parse(JSON.stringify(defaultSave()));
    delete old.hangar;
    delete old.ship.frame;
    const back = sanitizeSave(old);
    expect(back.hangar).toEqual([]);
    expect(back.ship.frame).toBe('courier');
  });

  it('mends what it can and drops what it cannot', () => {
    expect(cleanHangar(undefined, HOME)).toEqual([]);
    expect(cleanHangar('ships', HOME)).toEqual([]);
    const cleaned = cleanHangar(
      [
        null,
        42,
        { name: 'No ship' },
        { ship: { frame: 'racer', nose: 'nope', primary: 0x123456 }, name: '  Dart   of  Dawn  ', upgrades: { engine: 99, hull: -3, shield: 2.7, weapon: 'lots' }, weapon: 'deathray', hull: 7, station: 'atlantis' },
        { ship: {}, hull: -1, station: AWAY },
      ],
      HOME,
    );
    expect(cleaned).toHaveLength(2);
    const [first, second] = cleaned as [typeof cleaned[0], typeof cleaned[0]];
    expect(first!.ship.frame).toBe('racer');
    expect(first!.ship.nose).toBe(DEFAULT_SHIP.nose);
    expect(first!.ship.primary).toBe(0x123456);
    expect(first!.name).toBe('Dart of Dawn');
    expect(first!.upgrades).toEqual({ ...noUpgrades(), engine: MAX_UPGRADE, shield: 2 });
    expect(first!.weapon).toBe('pulse');
    expect(first!.hull).toBe(1);
    expect(first!.station).toBe(HOME);
    expect(second!.ship).toEqual(DEFAULT_SHIP);
    expect(second!.hull).toBe(0.05);
    expect(second!.station).toBe(AWAY);
    // Never more than the hangar holds.
    expect(cleanHangar(Array.from({ length: 20 }, () => ({ ship: {} })), HOME)).toHaveLength(HANGAR.max - 1);
  });

  it('strips parts and guns the pilot does not own from stored ships', () => {
    const save = rich();
    buyShip(save, 'interceptor', HOME);
    save.hangar[0]!.ship.wings = 'xfoil';
    save.hangar[0]!.weapon = 'cannon';
    const back = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(back.hangar[0]!.ship.wings).toBe(DEFAULT_SHIP.wings);
    expect(back.hangar[0]!.weapon).toBe('pulse');
    save.ownedParts.push('xfoil');
    save.ownedWeapons.push('cannon');
    const kept = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(kept.hangar[0]!.ship.wings).toBe('xfoil');
    expect(kept.hangar[0]!.weapon).toBe('cannon');
  });
});
