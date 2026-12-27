import { DataTexture, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ShipState, stepFlight, type FlightEnv, type FlightInput } from '../src/ship/flight';
import { computeStats, DEFAULT_SHIP, noUpgrades } from '../src/ship/parts';
import { buildAlienGeometry } from '../src/ship/aliengeo';
import { ShipAssets, ShipModel } from '../src/ship/shipmesh';
import { Combat, MAX_ENEMIES, type CombatEvents, type Enemy, type PlayerCombatant } from '../src/systems/combat';
import { CARRIER, carrierAt, carrierDue, CarrierFight, carrierIndex, carrierTag, segmentDistanceSq, stageAt, wantedUntilCarrier, type CarrierCue } from '../src/systems/carrier';
import { armourFactor, ENEMIES, toughness } from '../src/systems/factions';
import { Effects } from '../src/systems/fx';
import { defaultSave, sanitizeSave } from '../src/systems/save';
import { wantedIndex, wantedTag } from '../src/systems/wanted';
import { navPointById } from '../src/world/data';
import type { Asteroids } from '../src/world/asteroids';

const DT = 1 / 60;
const FAR = new Vector3(0, 400_000, 0);
const ENV: FlightEnv = { cruiseLimit: 0, massLocked: true };
const DEF = ENEMIES.carrier;

describe('when she comes out', () => {
  it('takes three wanted pirates for the first, and three more for each after', () => {
    expect(carrierDue(0, 0)).toBeNull();
    expect(carrierDue(2, 0)).toBeNull();
    expect(carrierDue(3, 0)?.index).toBe(0);
    expect(carrierDue(5, 0)?.index).toBe(0);
    // With the first destroyed, the next waits for three more.
    expect(carrierDue(5, 1)).toBeNull();
    expect(carrierDue(6, 1)?.index).toBe(1);
    expect(wantedUntilCarrier(0, 0)).toBe(CARRIER.every);
    expect(wantedUntilCarrier(1, 0)).toBe(2);
    expect(wantedUntilCarrier(3, 0)).toBe(0);
    expect(wantedUntilCarrier(4, 1)).toBe(2);
    expect(wantedUntilCarrier(-3, -1)).toBe(CARRIER.every);
  });

  it('gives each one a name, a haunt on the map and a bigger prize than the last', () => {
    let last = 0;
    const names = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const def = carrierAt(i);
      expect(def.index).toBe(i);
      expect(def.name.length).toBeGreaterThan(3);
      expect(navPointById(def.haunt), def.haunt).toBeTruthy();
      expect(def.prize).toBeGreaterThanOrEqual(last);
      expect(def.prize).toBeLessThanOrEqual(CARRIER.prizeMax);
      expect(def.tier).toBeGreaterThanOrEqual(0);
      expect(def.tier).toBeLessThanOrEqual(3);
      last = def.prize;
      names.add(def.name);
    }
    expect(names.size).toBe(CARRIER.names.length);
    expect(carrierAt(0).prize).toBe(CARRIER.prize);
    expect(carrierAt(1).prize).toBe(CARRIER.prize + CARRIER.prizeStep);
    expect(carrierAt(99).prize).toBe(CARRIER.prizeMax);
    expect(carrierAt(-4)).toEqual(carrierAt(0));
    // Worth far more than any pirate on the board when she first appears.
    expect(carrierAt(0).prize).toBeGreaterThan(4000);
  });

  it('tags her so her end is told from a wanted pirate\'s', () => {
    expect(carrierIndex(carrierTag(0))).toBe(0);
    expect(carrierIndex(carrierTag(7))).toBe(7);
    expect(carrierIndex(wantedTag(2))).toBe(-1);
    expect(wantedIndex(carrierTag(2))).toBe(-1);
    expect(carrierIndex('')).toBe(-1);
    expect(carrierIndex('carrier:x')).toBe(-1);
    expect(carrierIndex('carrier:-1')).toBe(-1);
    expect(carrierIndex('carrier:1.5')).toBe(-1);
  });

  it('is remembered in the save', () => {
    const save = defaultSave();
    expect(save.carriersDown).toBe(0);
    save.carriersDown = 2;
    expect(sanitizeSave(JSON.parse(JSON.stringify(save))).carriersDown).toBe(2);
    expect(sanitizeSave({ carriersDown: -5 }).carriersDown).toBe(0);
    expect(sanitizeSave({ carriersDown: 'many' }).carriersDown).toBe(0);
    expect(sanitizeSave({}).carriersDown).toBe(0);
  });
});

describe('how the fight goes', () => {
  it('has three stages by the hull she has left', () => {
    expect(stageAt(1)).toBe('guns');
    expect(stageAt(CARRIER.scramble + 0.01)).toBe('guns');
    expect(stageAt(CARRIER.scramble)).toBe('scramble');
    expect(stageAt(CARRIER.run + 0.01)).toBe('scramble');
    expect(stageAt(CARRIER.run)).toBe('run');
    expect(stageAt(0)).toBe('run');
    expect(CARRIER.scramble).toBeGreaterThan(CARRIER.run);
  });

  it('calls each stage once, in order', () => {
    const fight = new CarrierFight(carrierAt(0));
    const cues: CarrierCue[] = [];
    for (let health = 1; health > 0.3; health -= 0.01) cues.push(...fight.update(DT, health));
    expect(cues).toEqual([{ kind: 'scramble' }]);
    expect(fight.stage).toBe('scramble');
    expect(fight.jumpIn).toBe(-1);
    cues.length = 0;
    cues.push(...fight.update(DT, 0.2));
    expect(cues[0]).toEqual({ kind: 'run', seconds: CARRIER.jump });
    expect(fight.stage).toBe('run');
    expect(fight.jumpIn).toBeCloseTo(CARRIER.jump - DT, 5);
  });

  it('goes through two stages at once if hit hard enough', () => {
    const fight = new CarrierFight(carrierAt(0));
    expect(fight.update(0, 0.1).map((c) => c.kind)).toEqual(['scramble', 'run']);
    expect(fight.jumpIn).toBe(CARRIER.jump);
  });

  it('counts her down to the jump and then she is gone', () => {
    const fight = new CarrierFight(carrierAt(0));
    fight.update(0, 0.2);
    const cues: CarrierCue[] = [];
    let time = 0;
    while (!fight.gone && time < CARRIER.jump + 5) {
      cues.push(...fight.update(DT, 0.2));
      time += DT;
    }
    expect(fight.gone).toBe(true);
    expect(time).toBeGreaterThan(CARRIER.jump - 0.1);
    expect(time).toBeLessThan(CARRIER.jump + 0.1);
    expect(cues.map((c) => (c.kind === 'count' ? c.seconds : c.kind))).toEqual([...CARRIER.calls, 'gone']);
    // And says nothing more.
    expect(fight.update(1, 0.2)).toEqual([]);
    expect(fight.update(1, 0)).toEqual([]);
  });

  it('never goes back a stage, whatever her shields do', () => {
    const fight = new CarrierFight(carrierAt(0));
    fight.update(DT, 0.5);
    expect(fight.update(DT, 0.9)).toEqual([]);
    expect(fight.stage).toBe('scramble');
    fight.update(DT, 0.1);
    fight.update(DT, 1);
    expect(fight.stage).toBe('run');
    expect(fight.jumpIn).toBeLessThan(CARRIER.jump);
  });

  it('leaves time to finish her once she runs', () => {
    // A stock ship astern of her, firing steadily, can get through what she has left before the count runs out.
    const stock = computeStats(DEFAULT_SHIP, noUpgrades());
    const left = DEF.hull * toughness(0, true, true) * CARRIER.run;
    // Two bolts a pull, five pulls a second at best; allow a third of that for a real pilot.
    const realistic = stock.laserDamage * 2 * 5 * 0.33;
    expect(left / realistic).toBeLessThan(CARRIER.jump);
    for (const call of CARRIER.calls) expect(call).toBeLessThan(CARRIER.jump);
  });
});

describe('the closest two lines come', () => {
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  it('measures crossing, parallel, end-on and degenerate cases', () => {
    // Crossing at right angles, 5 apart.
    expect(segmentDistanceSq(v(-10, 5, 0), v(10, 5, 0), v(0, 0, -10), v(0, 0, 10))).toBeCloseTo(25, 6);
    // Parallel, 3 apart.
    expect(segmentDistanceSq(v(0, 3, 0), v(10, 3, 0), v(0, 0, 0), v(10, 0, 0))).toBeCloseTo(9, 6);
    // End to end along one line, 4 apart.
    expect(segmentDistanceSq(v(14, 0, 0), v(20, 0, 0), v(0, 0, 0), v(10, 0, 0))).toBeCloseTo(16, 6);
    // Touching.
    expect(segmentDistanceSq(v(-1, 0, 0), v(1, 0, 0), v(0, -1, 0), v(0, 1, 0))).toBeCloseTo(0, 6);
    // A point against a line: beside it, and off its end.
    expect(segmentDistanceSq(v(5, 7, 0), v(5, 7, 0), v(0, 0, 0), v(10, 0, 0))).toBeCloseTo(49, 6);
    expect(segmentDistanceSq(v(13, 4, 0), v(13, 4, 0), v(0, 0, 0), v(10, 0, 0))).toBeCloseTo(25, 6);
    // A line against a point, and two points.
    expect(segmentDistanceSq(v(0, 0, 0), v(10, 0, 0), v(5, 2, 0), v(5, 2, 0))).toBeCloseTo(4, 6);
    expect(segmentDistanceSq(v(1, 1, 1), v(1, 1, 1), v(1, 1, 4), v(1, 1, 4))).toBeCloseTo(9, 6);
  });

  it('says where on the second line that was', () => {
    const at = new Vector3();
    segmentDistanceSq(v(3, 9, 0), v(3, 9, 0), v(0, 0, 0), v(10, 0, 0), at);
    expect(at.toArray()).toEqual([3, 0, 0]);
    segmentDistanceSq(v(30, 9, 0), v(30, 9, 0), v(0, 0, 0), v(10, 0, 0), at);
    expect(at.toArray()).toEqual([10, 0, 0]);
  });

  it('agrees with a brute-force search', () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed / 2147483647) * 40 - 20;
    };
    for (let n = 0; n < 60; n++) {
      const [p0, p1, q0, q1] = [v(rand(), rand(), rand()), v(rand(), rand(), rand()), v(rand(), rand(), rand()), v(rand(), rand(), rand())];
      let best = Infinity;
      const a = new Vector3();
      const b = new Vector3();
      for (let i = 0; i <= 60; i++) {
        a.lerpVectors(p0, p1, i / 60);
        for (let j = 0; j <= 60; j++) best = Math.min(best, a.distanceToSquared(b.lerpVectors(q0, q1, j / 60)));
      }
      const exact = segmentDistanceSq(p0, p1, q0, q1);
      expect(exact).toBeLessThanOrEqual(best + 1e-6);
      expect(Math.sqrt(best) - Math.sqrt(exact)).toBeLessThan(0.6);
    }
  });
});

describe('the ship herself', () => {
  it('is a capital ship and nothing like a raider', () => {
    expect(DEF.faction).toBe('pirate');
    expect(DEF.heavy).toBe(true);
    expect(DEF.ai.capital).toBe(true);
    expect(DEF.hull).toBeGreaterThan(ENEMIES.raider.hull * 15);
    expect(DEF.speed).toBeLessThan(ENEMIES.raider.speed / 2);
    expect(DEF.pitch).toBeLessThan(0.2);
    expect(DEF.keel!.half).toBeGreaterThan(DEF.keel!.beam * 2.5);
    // Guns and launchers that bear all round.
    expect(DEF.weapon.cone).toBeGreaterThanOrEqual(Math.PI);
    expect(DEF.abilities.missiles!.cone).toBeGreaterThanOrEqual(Math.PI);
    // Flak a pilot can slide out from under.
    expect(DEF.weapon.speed).toBeLessThan(ENEMIES.raider.weapon.speed);
    // What she launches is her own side's, and never more than the scene can hold.
    const spawn = DEF.abilities.spawn!;
    expect(ENEMIES[spawn.kind].faction).toBe('pirate');
    expect(spawn.max + CARRIER.scrambleExtra + 1).toBeLessThan(MAX_ENEMIES);
  });

  it('is plated everywhere but the stern', () => {
    const forward = new Vector3(0, 0, -1);
    // The direction a shot travels when fired from `degrees` off her bow.
    const shotFrom = (degrees: number) => {
      const a = (degrees * Math.PI) / 180;
      return new Vector3(Math.sin(a), 0, -Math.cos(a)).multiplyScalar(-1);
    };
    const armour = DEF.abilities.frontArmour!;
    for (const degrees of [0, 45, 90, 120]) expect(armourFactor(DEF, shotFrom(degrees), forward), `${degrees}`).toBe(armour.through);
    for (const degrees of [135, 160, 180]) expect(armourFactor(DEF, shotFrom(degrees), forward), `${degrees}`).toBe(1);
    expect(armour.through).toBeLessThan(0.5);
    expect(armour.through).toBeGreaterThan(0.1);
    // The way in is a cone astern wide enough to hold, not a keyhole.
    expect(Math.PI - armour.arc).toBeGreaterThan(0.7);
  });

  it('has a hull to match: long, turreted on every face, engines across the stern', () => {
    const geo = buildAlienGeometry('carrier');
    geo.hull.computeBoundingBox();
    const box = geo.hull.boundingBox!;
    const length = box.max.z - box.min.z;
    const width = box.max.x - box.min.x;
    expect(length).toBeGreaterThan(220);
    expect(length).toBeGreaterThan(width * 3);
    // Far bigger than anything else that flies, and still smaller than the smallest station.
    expect(length).toBeGreaterThan(buildAlienGeometry('bulwark').radius * 4);
    // (Stations are built 210 to 400 across the half.)
    expect(length / 2).toBeLessThan(200);
    // The numbers the rules use are the numbers the model has: the hull fits the shape shots are tested against.
    const keel = DEF.keel!;
    expect(keel.half + keel.beam).toBeGreaterThan(length / 2);
    expect(keel.half + keel.beam - length / 2).toBeLessThan(12);
    expect(Math.abs(width / 2 - keel.beam * 1.15)).toBeLessThan(4);
    // The island stands on the deck, inside the one knob.
    const [kx, ky, kz, kr] = keel.knobs[0]!;
    expect(Math.hypot(geo.eye.x - kx, geo.eye.y - ky, geo.eye.z - kz)).toBeLessThan(kr + 8);
    expect(ky + kr).toBeGreaterThan(keel.beam);
    expect(geo.muzzles.length).toBeGreaterThanOrEqual(6);
    for (const axis of ['x', 'y'] as const) {
      expect(geo.muzzles.some((m) => m[axis] > 5), `turret on +${axis}`).toBe(true);
      expect(geo.muzzles.some((m) => m[axis] < -5), `turret on -${axis}`).toBe(true);
    }
    expect(geo.muzzles.some((m) => m.z < -20) && geo.muzzles.some((m) => m.z > 20)).toBe(true);
    expect(geo.nozzles.length).toBeGreaterThanOrEqual(5);
    for (const nozzle of geo.nozzles) expect(nozzle.pos.z).toBeGreaterThan(100);
    const position = geo.hull.getAttribute('position');
    expect(position.count % 3).toBe(0);
    for (let i = 0; i < position.array.length; i++) expect(Number.isFinite(position.array[i])).toBe(true);
    expect(position.count / 3).toBeLessThan(6000);
    geo.hull.dispose();
    geo.lights.dispose();
  });
});

// --- Flown without a screen ---------------------------------------------------

interface Tally {
  shots: number;
  hits: number;
  damage: number;
  kills: Enemy[];
  deflects: number;
  spawns: number;
  inbound: number;
  explosions: number;
}

function arena(): { combat: Combat; player: PlayerCombatant; tally: Tally; scene: Scene } {
  const texture = new DataTexture(new Uint8Array(4), 1, 1);
  const scene = new Scene();
  const assets = new ShipAssets(texture, null, texture);
  const fx = new Effects(scene, texture, 16, 1);
  const tally: Tally = { shots: 0, hits: 0, damage: 0, kills: [], deflects: 0, spawns: 0, inbound: 0, explosions: 0 };
  const events: CombatEvents = {
    onPlayerHit: (damage) => {
      tally.hits++;
      tally.damage += damage;
    },
    onPlayerDrain: () => undefined,
    onEnemyDestroyed: (enemy) => tally.kills.push(enemy),
    onRockDestroyed: () => undefined,
    onShot: (byPlayer) => {
      if (!byPlayer) tally.shots++;
    },
    onExplosion: () => {
      tally.explosions++;
    },
    onAbility: (cue) => {
      if (cue === 'deflect') tally.deflects++;
      if (cue === 'spawn') tally.spawns++;
    },
    onMissileInbound: () => {
      tally.inbound++;
    },
    onMissileFooled: () => undefined,
    onWardHit: () => undefined,
  };
  const rocks = { overlap: () => null } as unknown as Asteroids;
  const combat = new Combat(scene, assets, fx, rocks, [], events);
  const stats = computeStats(DEFAULT_SHIP, noUpgrades());
  const state = new ShipState();
  state.position.copy(FAR);
  const player: PlayerCombatant = { state, stats, model: new ShipModel(assets, DEFAULT_SHIP), radius: 8, energy: stats.energy, alive: true };
  return { combat, player, tally, scene };
}

const idle = (): FlightInput => ({ pitch: 0, yaw: 0, roll: 0, throttle: 0, boost: false, brake: false, assist: true, cruise: false });

/** A carrier `distance` ahead of the pilot, with no escorts, sitting still with her bow along `heading`. */
function meet(a: ReturnType<typeof arena>, distance: number, heading: Vector3, escorts = 0): Enemy {
  const at = a.player.state.position.clone().addScaledVector(a.player.state.forward, distance);
  const carrier = a.combat.spawnCarrier(at, 0, a.player.state.position, 'Long Debt', carrierTag(0), escorts);
  carrier.state.quaternion.setFromUnitVectors(new Vector3(0, 0, -1), heading.clone().normalize());
  carrier.state.forward.copy(heading).normalize();
  carrier.state.velocity.set(0, 0, 0);
  return carrier;
}

function run(a: ReturnType<typeof arena>, seconds: number, each?: (time: number) => void): void {
  for (let t = 0; t < seconds; t += DT) {
    each?.(t);
    a.combat.update(DT, a.player);
  }
}

describe('the carrier in battle', () => {
  it('arrives as the mark, with her escorts, far tougher than anything else afloat', () => {
    const a = arena();
    const carrier = a.combat.spawnCarrier(a.player.state.position.clone().add(new Vector3(0, 0, -3000)), 0, a.player.state.position, 'Long Debt', carrierTag(0), CARRIER.escorts);
    expect(carrier.def.kind).toBe('carrier');
    expect(carrier.name).toBe('Long Debt');
    expect(carrier.boss).toBe(true);
    expect(carrier.bounty).toBe(carrierTag(0));
    expect(carrier.hullMax).toBe(DEF.hull * toughness(0, true, true));
    expect(carrier.radius).toBeGreaterThan(60);
    // Not scaled up for being the mark: the rules' keel is the model's.
    expect(carrier.model.group.scale.x).toBe(1);
    expect(a.combat.enemies).toHaveLength(1 + CARRIER.escorts);
    const escorts = a.combat.enemies.filter((e) => e !== carrier);
    for (const escort of escorts) {
      expect(escort.def.kind).toBe('raider');
      expect(escort.mother).toBe(carrier);
      expect(escort.bounty).toBe('');
    }
    expect(carrier.children).toBe(CARRIER.escorts);
    // Broadside on: her length lies across the line to the pilot.
    const toPlayer = a.player.state.position.clone().sub(carrier.position).normalize();
    expect(Math.abs(toPlayer.dot(carrier.state.forward))).toBeLessThan(0.2);
  });

  it('fires on a pilot she is not pointing at', () => {
    const a = arena();
    // Bow pointing straight up, the pilot off her beam.
    const carrier = meet(a, 2200, new Vector3(0, 1, 0));
    carrier.missileTimer = 999;
    carrier.spawnTimer = 999;
    run(a, 12);
    expect(a.tally.shots).toBeGreaterThan(5);
    expect(carrier.mode).toBe('attack');
    // And from astern as well.
    const b = arena();
    const other = meet(b, 2200, b.player.state.forward.clone());
    other.missileTimer = 999;
    other.spawnTimer = 999;
    run(b, 12);
    expect(b.tally.shots).toBeGreaterThan(5);
  });

  it('launches raiders from under her belly, up to her limit, and more when told to scramble', () => {
    const a = arena();
    const carrier = meet(a, 2500, new Vector3(1, 0, 0));
    carrier.missileTimer = 999;
    const spawn = DEF.abilities.spawn!;
    run(a, spawn.every * 3 + 2);
    expect(a.tally.spawns).toBeGreaterThan(0);
    expect(carrier.children).toBe(spawn.max);
    expect(a.combat.enemies.filter((e) => e.mother === carrier)).toHaveLength(spawn.max);
    for (const young of a.combat.enemies.filter((e) => e.mother === carrier)) expect(young.def.kind).toBe('raider');
    // Scramble: the limit goes up and the next clutch goes at once.
    carrier.extraYoung = CARRIER.scrambleExtra;
    carrier.spawnTimer = 0;
    run(a, 0.5);
    expect(carrier.children).toBe(spawn.max + CARRIER.scrambleExtra);
    expect(a.combat.enemies.length).toBeLessThanOrEqual(MAX_ENEMIES);
  });

  it('lets a shot over her deck go by, and takes one on the hull', () => {
    const keel = DEF.keel!;
    const fire = (above: number): { lost: number; inBall: boolean } => {
      const a = arena();
      // No aim help: the shot goes exactly where the nose points.
      a.combat.aimCone = 0;
      // Her length lies across the pilot's nose.
      const carrier = meet(a, 600, new Vector3(1, 0, 0));
      carrier.cooldown = 999;
      carrier.missileTimer = 999;
      carrier.spawnTimer = 999;
      const before = carrier.shield + carrier.hull;
      // Lift the pilot so the shot passes `above` her keel.
      a.player.state.position.y += above;
      for (let t = 0; t < 0.6; t += DT) {
        a.combat.firePlayer(a.player, DT, t === 0);
        carrier.cooldown = 999;
        a.combat.update(DT, a.player);
      }
      return { lost: before - (carrier.shield + carrier.hull), inBall: above < carrier.radius * 1.25 };
    };
    // Along her keel: a hit. Well clear of her deck, though still inside the ball that holds her whole length: a miss.
    expect(fire(4).lost).toBeGreaterThan(0);
    expect(fire(keel.beam * 0.9).lost).toBeGreaterThan(0);
    const over = fire(keel.beam * 2.4);
    expect(over.inBall).toBe(true);
    expect(over.lost).toBe(0);
  });

  it('is solid where her island stands on the deck', () => {
    const keel = DEF.keel!;
    const knob = keel.knobs[0]!;
    // A shot above the hull proper, level with the bridge: through the island, or along the bare deck beside it.
    const fire = (aside: number): number => {
      const a = arena();
      a.combat.aimCone = 0;
      const carrier = meet(a, 600, new Vector3(1, 0, 0));
      carrier.cooldown = 999;
      carrier.missileTimer = 999;
      carrier.spawnTimer = 999;
      const before = carrier.shield + carrier.hull;
      const island = new Vector3(knob[0], knob[1], knob[2]).applyQuaternion(carrier.state.quaternion).add(carrier.position);
      const height = keel.beam * 1.15 + 4;
      expect(height - knob[1]).toBeLessThan(knob[3] - 2);
      a.player.state.position.set(island.x + aside, carrier.position.y + height, a.player.state.position.z);
      for (let t = 0; t < 0.6; t += DT) {
        a.combat.firePlayer(a.player, DT, t === 0);
        carrier.cooldown = 999;
        a.combat.update(DT, a.player);
      }
      return before - (carrier.shield + carrier.hull);
    };
    expect(fire(0)).toBeGreaterThan(0);
    expect(fire(knob[3] * 3)).toBe(0);
    expect(fire(-knob[3] * 3)).toBe(0);

    // And the pilot cannot fly through it either.
    const a = arena();
    const carrier = meet(a, 500, new Vector3(1, 0, 0));
    const island = new Vector3(knob[0], knob[1], knob[2]).applyQuaternion(carrier.state.quaternion).add(carrier.position);
    a.player.state.position.set(island.x, island.y + 6, a.player.state.position.z);
    const input = idle();
    input.throttle = 1;
    let nearest = Infinity;
    for (let t = 0; t < 6; t += DT) {
      carrier.cooldown = 999;
      carrier.missileTimer = 999;
      carrier.spawnTimer = 999;
      stepFlight(a.player.state, input, a.player.stats, ENV, DT);
      a.combat.update(DT, a.player);
      island.set(knob[0], knob[1], knob[2]).applyQuaternion(carrier.state.quaternion).add(carrier.position);
      nearest = Math.min(nearest, a.player.state.position.distanceTo(island));
    }
    expect(nearest).toBeGreaterThanOrEqual(knob[3] + a.player.radius - 0.5);
    expect(a.tally.hits).toBeGreaterThan(0);
  });

  it('turns fire from ahead and abeam, and is hurt properly from astern', () => {
    const hurt = (heading: Vector3): { lost: number; deflects: number } => {
      const a = arena();
      const carrier = meet(a, 500, heading);
      carrier.cooldown = 999;
      carrier.missileTimer = 999;
      carrier.spawnTimer = 999;
      const before = carrier.shield + carrier.hull;
      for (let t = 0; t < 2; t += DT) {
        a.combat.firePlayer(a.player, DT, true);
        carrier.cooldown = 999;
        a.combat.update(DT, a.player);
      }
      return { lost: before - (carrier.shield + carrier.hull), deflects: a.tally.deflects };
    };
    const a = arena();
    const ahead = a.player.state.forward.clone();
    // Her bow toward the pilot; her beam; her stern.
    const bow = hurt(ahead.clone().negate());
    const beam = hurt(new Vector3(1, 0, 0));
    const stern = hurt(ahead);
    expect(bow.lost).toBeGreaterThan(0);
    expect(bow.deflects).toBeGreaterThan(0);
    expect(beam.deflects).toBeGreaterThan(0);
    expect(stern.deflects).toBe(0);
    const through = DEF.abilities.frontArmour!.through;
    expect(bow.lost / stern.lost).toBeCloseTo(through, 1);
    expect(beam.lost / stern.lost).toBeCloseTo(through, 1);
  });

  it('cannot be flown through', () => {
    const a = arena();
    const carrier = meet(a, 400, new Vector3(1, 0, 0));
    carrier.cooldown = 999;
    carrier.missileTimer = 999;
    carrier.spawnTimer = 999;
    const input = idle();
    input.throttle = 1;
    const keel = DEF.keel!;
    let nearest = Infinity;
    for (let t = 0; t < 6; t += DT) {
      carrier.cooldown = 999;
      stepFlight(a.player.state, input, a.player.stats, ENV, DT);
      a.combat.update(DT, a.player);
      nearest = Math.min(nearest, a.player.state.position.distanceTo(carrier.position));
    }
    // Never inside the plating, and the knock was felt.
    expect(nearest).toBeGreaterThanOrEqual(keel.beam + a.player.radius - 0.5);
    expect(a.tally.hits).toBeGreaterThan(0);
    expect(a.tally.damage).toBeGreaterThan(5);
    expect(a.tally.damage).toBeLessThan(a.player.stats.shield + a.player.stats.hull);
  });

  it('runs when told to, away from the pilot, guns still going', () => {
    const a = arena();
    const carrier = meet(a, 1500, new Vector3(1, 0, 0));
    carrier.missileTimer = 999;
    carrier.spawnTimer = 999;
    carrier.fleeing = true;
    const start = carrier.position.distanceTo(a.player.state.position);
    run(a, 25);
    const end = carrier.position.distanceTo(a.player.state.position);
    expect(end).toBeGreaterThan(start + 600);
    // Her bow has come round away from the pilot.
    const away = carrier.position.clone().sub(a.player.state.position).normalize();
    expect(away.dot(carrier.state.forward)).toBeGreaterThan(0.6);
    expect(a.tally.shots).toBeGreaterThan(5);
    // She launches nothing more while she runs.
    carrier.spawnTimer = 0;
    run(a, 1);
    expect(a.tally.spawns).toBe(0);
  });

  it('jumps away with nothing paid, and blows up along her length when she is beaten', () => {
    const a = arena();
    const carrier = meet(a, 1500, new Vector3(1, 0, 0), 1);
    a.combat.target = carrier;
    a.combat.jumpAway(carrier);
    expect(a.combat.enemies.includes(carrier)).toBe(false);
    expect(carrier.alive).toBe(false);
    expect(a.tally.kills).toHaveLength(0);
    expect(a.combat.target).toBeNull();
    // Her escort stays to fight.
    expect(a.combat.enemies).toHaveLength(1);
    // Asking twice does nothing.
    a.combat.jumpAway(carrier);
    expect(a.combat.enemies).toHaveLength(1);

    const b = arena();
    const other = meet(b, 400, b.player.state.forward.clone());
    other.hull = 1;
    other.shield = 0;
    for (let t = 0; t < 2 && b.tally.kills.length === 0; t += DT) {
      b.combat.firePlayer(b.player, DT, true);
      b.combat.update(DT, b.player);
    }
    expect(b.tally.kills).toEqual([other]);
    expect(b.tally.explosions).toBeGreaterThan(0);
    expect(b.combat.enemies).toHaveLength(0);
  });
});
