import { DataTexture, Scene, Vector3, Quaternion } from 'three';
import { describe, expect, it } from 'vitest';
import { ShipState, stepFlight, type FlightEnv, type FlightInput } from '../src/ship/flight';
import { computeStats, DEFAULT_SHIP, noUpgrades } from '../src/ship/parts';
import { ShipAssets, ShipModel } from '../src/ship/shipmesh';
import { WEAPONS, type WeaponId } from '../src/ship/weapons';
import { MURK } from '../src/systems/nebula';
import { Combat, MAX_ENEMIES, type AbilityCue, type CombatEvents, type Enemy, type PlayerCombatant } from '../src/systems/combat';
import { AUTO_CONE, AUTO_REACH } from '../src/systems/onethumb';
import { ESCORT } from '../src/systems/escort';
import { ENEMIES, FACTION_IDS, wingFor, type FactionId } from '../src/systems/factions';
import { FLARE, SEEKER, wouldFool } from '../src/systems/flares';
import { Effects } from '../src/systems/fx';
import { Rng } from '../src/engine/rng';
import type { Asteroids } from '../src/world/asteroids';

/**
 * Whole battles, flown without a screen. The world here is empty space a
 * long way from any planet, so what is measured is the ships and nothing else.
 */

const DT = 1 / 60;
const FAR = new Vector3(0, 400_000, 0);
const ENV: FlightEnv = { cruiseLimit: 0, massLocked: true };

interface Tally {
  shots: number;
  playerShots: number;
  hits: number;
  damage: number;
  drained: number;
  kills: Enemy[];
  cues: Record<AbilityCue, number>;
  inbound: number;
  fooled: number;
  wardHits: number;
  wardDamage: number;
}

function arena(): { combat: Combat; player: PlayerCombatant; tally: Tally; scene: Scene } {
  const texture = new DataTexture(new Uint8Array(4), 1, 1);
  const scene = new Scene();
  const assets = new ShipAssets(texture, null, texture);
  const fx = new Effects(scene, texture, 16, 1);
  const tally: Tally = { shots: 0, playerShots: 0, hits: 0, damage: 0, drained: 0, kills: [], cues: { blink: 0, charge: 0, deflect: 0, spawn: 0, drain: 0 }, inbound: 0, fooled: 0, wardHits: 0, wardDamage: 0 };
  const events: CombatEvents = {
    onPlayerHit: (damage) => {
      tally.hits++;
      tally.damage += damage;
    },
    onPlayerDrain: (energy) => {
      tally.drained += energy;
    },
    onEnemyDestroyed: (enemy) => tally.kills.push(enemy),
    onRockDestroyed: () => undefined,
    onShot: (byPlayer) => {
      if (byPlayer) tally.playerShots++;
      else tally.shots++;
    },
    onExplosion: () => undefined,
    onAbility: (cue) => {
      tally.cues[cue]++;
    },
    onMissileInbound: () => {
      tally.inbound++;
    },
    onMissileFooled: () => {
      tally.fooled++;
    },
    onWardHit: (damage) => {
      tally.wardHits++;
      tally.wardDamage += damage;
    },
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

function ahead(player: PlayerCombatant, distance: number): Vector3 {
  return player.state.position.clone().addScaledVector(player.state.forward, distance);
}

/** Flies the battle for `seconds`. `fly` may steer the player each step. */
function run(a: ReturnType<typeof arena>, seconds: number, fly?: (input: FlightInput, time: number) => void): void {
  const input = idle();
  for (let t = 0; t < seconds; t += DT) {
    if (fly) {
      fly(input, t);
      stepFlight(a.player.state, input, a.player.stats, ENV, DT);
    }
    a.combat.update(DT, a.player);
  }
}

function finite(v: Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

describe('wings in battle', () => {
  for (const faction of FACTION_IDS) {
    for (const tier of [0, 1, 2, 3]) {
      it(`${faction} tier ${tier} arrives, fights and stays sane`, () => {
        const a = arena();
        const wing = a.combat.spawnWing(faction, ahead(a.player, 2500), tier, a.player.state.position);
        expect(wing.length).toBeGreaterThan(0);
        expect(wing.map((e) => e.def.kind).sort()).toEqual(wingFor(faction, tier, new Rng(9001)).sort().slice(0, wing.length));
        for (const enemy of wing) {
          expect(enemy.faction).toBe(faction);
          expect(enemy.hull).toBeGreaterThan(0);
          expect(enemy.radius).toBeGreaterThanOrEqual(enemy.def.minRadius);
          expect(enemy.reward).toBeGreaterThan(0);
          expect(enemy.model.group.parent).toBe(a.scene);
        }
        run(a, 40);
        expect(a.combat.hostileCount).toBeLessThanOrEqual(MAX_ENEMIES);
        for (const enemy of a.combat.enemies) {
          expect(finite(enemy.position), enemy.def.kind).toBe(true);
          expect(finite(enemy.velocity), enemy.def.kind).toBe(true);
          // Nobody wanders off: the fight stays round the player.
          expect(enemy.position.distanceTo(a.player.state.position)).toBeLessThan(9000);
        }
        // A pilot who sits still gets shot at (or drained).
        expect(a.tally.shots + a.tally.cues.drain).toBeGreaterThan(0);
        expect(a.tally.damage + a.tally.drained).toBeGreaterThan(0);
      });
    }
  }

  it('never fields more ships than the scene allows, however long a Broodmother lives', () => {
    const a = arena();
    a.combat.spawnWing('quillid', ahead(a.player, 2000), 3, a.player.state.position);
    a.combat.spawnWing('quillid', ahead(a.player, 2400), 3, a.player.state.position);
    run(a, 90);
    expect(a.combat.hostileCount).toBeLessThanOrEqual(MAX_ENEMIES);
    expect(a.tally.cues.spawn).toBeGreaterThan(0);
    const mothers = a.combat.enemies.filter((e) => e.def.kind === 'broodmother');
    for (const mother of mothers) expect(mother.children).toBeLessThanOrEqual(ENEMIES.broodmother.abilities.spawn!.max);
  });

  it('clears the field completely', () => {
    const a = arena();
    for (const faction of FACTION_IDS) a.combat.spawnWing(faction, ahead(a.player, 2000), 2, a.player.state.position);
    run(a, 5);
    const groups = a.combat.enemies.map((e) => e.model.group);
    a.combat.clear();
    expect(a.combat.hostileCount).toBe(0);
    expect(a.combat.target).toBeNull();
    for (const group of groups) expect(group.parent).toBeNull();
  });

  it('gives a bounty mark its name and its contract, and makes it the flagship class', () => {
    for (const faction of FACTION_IDS) {
      const a = arena();
      const wing = a.combat.spawnWing(faction, ahead(a.player, 2500), 1, a.player.state.position, { count: 3, mark: 'The Mark', bountyId: 'job-1' });
      const marks = wing.filter((e) => e.boss);
      expect(marks).toHaveLength(1);
      const mark = marks[0]!;
      expect(mark.name).toBe('The Mark');
      expect(mark.bounty).toBe('job-1');
      expect(wing.filter((e) => e.bounty !== '')).toHaveLength(1);
      // Tougher than the same class in the rank and file.
      expect(mark.hullMax).toBeGreaterThan(ENEMIES[mark.def.kind].hull * 1.5);
      if (faction === 'pirate') expect(wing).toHaveLength(3);
    }
  });
});

describe('abilities', () => {
  /** Parks one enemy dead ahead, nose to nose or tail on, and holds it there. */
  function duel(faction: FactionId, kind: string, facing: 'head-on' | 'tail-on', distance = 600): { a: ReturnType<typeof arena>; enemy: Enemy } {
    const a = arena();
    let enemy: Enemy | undefined;
    for (let tier = 0; tier < 4 && !enemy; tier++) {
      a.combat.clear();
      enemy = a.combat.spawnWing(faction, ahead(a.player, distance), tier, a.player.state.position).find((e) => e.def.kind === kind);
    }
    if (!enemy) throw new Error(`no ${kind}`);
    // Escorts are sent far enough away to lose interest and leave.
    for (const other of a.combat.enemies) if (other !== enemy) other.state.position.set(0, -500_000, 0);
    enemy.state.position.copy(ahead(a.player, distance));
    const forward = a.player.state.forward.clone().multiplyScalar(facing === 'head-on' ? -1 : 1);
    enemy.state.quaternion.setFromUnitVectors(new Vector3(0, 0, -1), forward);
    enemy.state.forward.copy(forward);
    enemy.state.velocity.set(0, 0, 0);
    return { a, enemy };
  }

  /** Damage done by one second of the player's guns against a held target. */
  function volley(faction: FactionId, kind: string, facing: 'head-on' | 'tail-on'): { lost: number; deflects: number } {
    const { a, enemy } = duel(faction, kind, facing);
    const before = enemy.hull + enemy.shield;
    const hold = enemy.state.position.clone();
    const q = enemy.state.quaternion.clone();
    const f = enemy.state.forward.clone();
    for (let t = 0; t < 1; t += DT) {
      a.combat.firePlayer(a.player, DT, true);
      a.combat.update(DT, a.player);
      if (!enemy.alive) break;
      enemy.state.position.copy(hold);
      enemy.state.quaternion.copy(q);
      enemy.state.forward.copy(f);
      enemy.state.velocity.set(0, 0, 0);
      enemy.state.angular.set(0, 0, 0);
      enemy.sinceHit = 0;
    }
    return { lost: before - Math.max(0, enemy.hull) - Math.max(0, enemy.shield), deflects: a.tally.cues.deflect };
  }

  it("turns most of a head-on volley off a Dreth bow, and none from behind", () => {
    for (const kind of ['lancer', 'bulwark'] as const) {
      const front = volley('dreth', kind, 'head-on');
      const rear = volley('dreth', kind, 'tail-on');
      expect(front.deflects, kind).toBeGreaterThan(0);
      expect(rear.deflects, kind).toBe(0);
      expect(rear.lost, kind).toBeGreaterThan(front.lost * 2);
    }
  });

  it('has no armour on ships that should have none', () => {
    const front = volley('pirate', 'raider', 'head-on');
    const rear = volley('pirate', 'raider', 'tail-on');
    expect(front.deflects).toBe(0);
    expect(front.lost).toBeCloseTo(rear.lost, 0);
  });

  it('makes a Shard jump when it is hit, to somewhere near the player', () => {
    const { a, enemy } = duel('nacre', 'shard', 'tail-on');
    const start = enemy.position.clone();
    for (let t = 0; t < 6 && a.tally.cues.blink === 0; t += DT) {
      a.combat.firePlayer(a.player, DT, true);
      a.combat.update(DT, a.player);
    }
    expect(a.tally.cues.blink).toBeGreaterThan(0);
    expect(enemy.alive).toBe(true);
    expect(enemy.position.distanceTo(start)).toBeGreaterThan(200);
    const blink = ENEMIES.shard.abilities.blink!;
    expect(enemy.position.distanceTo(a.player.state.position)).toBeLessThan(blink.max + 400);
  });

  it('warns before a lance fires; it finds a pilot flying straight and misses one turning hard', () => {
    const fight = (fly?: (input: FlightInput, time: number) => void) => {
      const a = arena();
      a.combat.spawnWing('dreth', ahead(a.player, 2200), 0, a.player.state.position);
      run(a, 40, fly);
      return a.tally;
    };
    const still = fight();
    expect(still.cues.charge).toBeGreaterThan(0);
    // Each shot was announced first.
    expect(still.shots).toBeLessThanOrEqual(still.cues.charge);
    expect(still.hits).toBeGreaterThan(0);

    const straight = fight((input) => {
      input.throttle = 1;
    });
    expect(straight.shots).toBeGreaterThan(3);
    expect(straight.hits / straight.shots).toBeGreaterThan(0.6);

    const turning = fight((input, t) => {
      input.throttle = 1;
      input.pitch = Math.sin(t * 2.1) > 0 ? 1 : -1;
      input.yaw = Math.sin(t * 1.3) > 0 ? 1 : -1;
    });
    expect(turning.shots).toBeGreaterThan(3);
    expect(turning.hits / turning.shots).toBeLessThan(0.25);
  });

  it('drains power and shields with a Prism beam, but only inside its reach', () => {
    const { a, enemy } = duel('nacre', 'prism', 'head-on', 900);
    enemy.blinkTimer = 99;
    run(a, 2);
    expect(a.tally.cues.drain).toBeGreaterThan(0);
    expect(a.tally.drained).toBeGreaterThan(ENEMIES.prism.weapon.energyDrain);
    expect(a.tally.damage).toBe(0);

    const far = duel('nacre', 'prism', 'head-on', ENEMIES.prism.weapon.range + 2500);
    far.enemy.blinkTimer = 99;
    run(far.a, 0.5);
    expect(far.a.tally.drained).toBe(0);
  });

  it('lets a Broodmother launch young that belong to her and stop when she dies', () => {
    const { a, enemy } = duel('quillid', 'broodmother', 'head-on', 1800);
    run(a, 20);
    const young = a.combat.enemies.filter((e) => e.mother === enemy);
    expect(young.length).toBeGreaterThan(0);
    expect(enemy.children).toBe(young.length);
    for (const needle of young) expect(needle.def.kind).toBe('needle');
    const spawned = a.tally.cues.spawn;
    enemy.hull = 1;
    enemy.shield = 0;
    // Finish her with a missile from behind her guard.
    a.combat.target = enemy;
    for (let t = 0; t < 20 && enemy.alive; t += DT) {
      if (Math.floor(t) !== Math.floor(t + DT)) a.combat.fireMissile(a.player);
      a.combat.firePlayer(a.player, DT, true);
      a.combat.update(DT, a.player);
    }
    expect(enemy.alive).toBe(false);
    expect(a.tally.kills).toContain(enemy);
    run(a, 20);
    expect(a.tally.cues.spawn).toBe(spawned);
  });
});

describe('guns that open up by themselves (one thumb)', () => {
  /** A quiet raider pinned `angle` radians off the nose, `distance` away. */
  function pinned(angle: number, distance: number, cone = 0) {
    const a = arena();
    a.combat.aimCone = cone;
    const [enemy] = a.combat.spawnWing('pirate', ahead(a.player, distance), 0, a.player.state.position, { count: 1 });
    const spot = a.player.state.position.clone().add(new Vector3(Math.sin(angle), 0, -Math.cos(angle)).multiplyScalar(distance));
    enemy!.state.position.copy(spot);
    enemy!.state.velocity.set(0, 0, 0);
    enemy!.cooldown = 60;
    return { a, enemy: enemy!, spot };
  }

  it('says the nose is on a hostile dead ahead', () => {
    const { a } = pinned(0, 700);
    expect(a.combat.onTarget(a.player.state, AUTO_CONE, AUTO_REACH)).toBe(true);
  });

  it('says so a little off the nose, and not well off it', () => {
    expect((() => { const { a } = pinned(AUTO_CONE * 0.6, 700); return a.combat.onTarget(a.player.state, AUTO_CONE, AUTO_REACH); })()).toBe(true);
    expect((() => { const { a } = pinned(-AUTO_CONE * 0.6, 700); return a.combat.onTarget(a.player.state, AUTO_CONE, AUTO_REACH); })()).toBe(true);
    expect((() => { const { a } = pinned(AUTO_CONE * 2.5, 700); return a.combat.onTarget(a.player.state, AUTO_CONE, AUTO_REACH); })()).toBe(false);
    expect((() => { const { a } = pinned(Math.PI, 700); return a.combat.onTarget(a.player.state, AUTO_CONE, AUTO_REACH); })()).toBe(false);
  });

  it('holds fire on a hostile too far away to hit', () => {
    const { a } = pinned(0, AUTO_REACH + 600);
    expect(a.combat.onTarget(a.player.state, AUTO_CONE, AUTO_REACH)).toBe(false);
  });

  it('opens up wherever aim help would pull the shot on', () => {
    const wide = 0.13;
    const { a } = pinned(0.1, 700, wide);
    expect(a.combat.onTarget(a.player.state, AUTO_CONE, AUTO_REACH)).toBe(true);
    const strict = pinned(0.1, 700, 0);
    expect(strict.a.combat.onTarget(strict.a.player.state, AUTO_CONE, AUTO_REACH)).toBe(false);
  });

  it('has nothing to say with no one about', () => {
    const a = arena();
    expect(a.combat.onTarget(a.player.state, AUTO_CONE, AUTO_REACH)).toBe(false);
  });

  it('brings a raider down with no finger on the trigger', () => {
    const { a, enemy, spot } = pinned(0.02, 600, 0.09);
    let shots = 0;
    for (let t = 0; t < 12 && enemy.alive; t += DT) {
      enemy.state.position.copy(spot);
      enemy.state.velocity.set(0, 0, 0);
      enemy.cooldown = 5;
      const on = a.combat.onTarget(a.player.state, AUTO_CONE, AUTO_REACH);
      if (on) shots++;
      a.combat.firePlayer(a.player, DT, on);
      a.combat.update(DT, a.player);
    }
    expect(shots).toBeGreaterThan(0);
    expect(enemy.alive).toBe(false);
  });
});

describe('aim help', () => {
  /** Fires for two seconds at a raider pinned `angle` radians off the nose, and reports the damage it took. */
  function shootAt(angle: number, cone: number): number {
    const a = arena();
    a.combat.aimCone = cone;
    const [enemy] = a.combat.spawnWing('pirate', ahead(a.player, 700), 0, a.player.state.position, { count: 1 });
    const spot = a.player.state.position.clone().add(new Vector3(Math.sin(angle), 0, -Math.cos(angle)).multiplyScalar(700));
    const before = enemy!.hull + enemy!.shield;
    let lowest = before;
    for (let t = 0; t < 2; t += DT) {
      // Held in place and kept quiet, so only the player's aim is being measured.
      enemy!.state.position.copy(spot);
      enemy!.state.velocity.set(0, 0, 0);
      enemy!.cooldown = 5;
      a.combat.firePlayer(a.player, DT, true);
      a.combat.update(DT, a.player);
      if (enemy!.hull > 0) lowest = Math.min(lowest, enemy!.hull + enemy!.shield);
      else lowest = 0;
    }
    expect(a.tally.playerShots).toBeGreaterThan(5);
    return before - lowest;
  }

  it('hits whatever is dead ahead with or without help', () => {
    expect(shootAt(0, 0)).toBeGreaterThan(0);
    expect(shootAt(0, 0.13)).toBeGreaterThan(0);
  });

  it('off means the shot goes where the nose points', () => {
    expect(shootAt(0.08, 0)).toBe(0);
    expect(shootAt(0.2, 0)).toBe(0);
  });

  it('normal pulls a near miss onto the target, and no further', () => {
    expect(shootAt(0.08, 0.13)).toBeGreaterThan(0);
    expect(shootAt(0.2, 0.13)).toBe(0);
  });

  it('strong reaches wider, but still wants the target in front', () => {
    expect(shootAt(0.2, 0.24)).toBeGreaterThan(0);
    expect(shootAt(0.4, 0.24)).toBe(0);
    expect(shootAt(Math.PI, 0.24)).toBe(0);
  });
});

describe('enemy missiles and flares', () => {
  /** A missile coming straight at the ship from `distance` ahead, already at full speed. */
  function launch(a: ReturnType<typeof arena>, distance: number): void {
    const from = ahead(a.player, distance);
    const velocity = a.player.state.forward.clone().multiplyScalar(-SEEKER.speed);
    expect(a.combat.launchSeeker(from, velocity, null)).toBe(true);
  }

  it('finds a ship that does nothing about it', () => {
    const a = arena();
    launch(a, 2500);
    expect(a.tally.inbound).toBe(1);
    expect(a.combat.inbound).toBe(1);
    run(a, 8);
    expect(a.tally.hits).toBe(1);
    expect(a.tally.damage).toBe(SEEKER.damage);
    expect(a.combat.inbound).toBe(0);
  });

  it('is drawn off by a flare let go once it is close', () => {
    const a = arena();
    launch(a, 2500);
    const near = { distance: 0, closing: 0 };
    let waited = 0;
    while (waited < 8) {
      const seen = a.combat.nearestInbound(a.player, near);
      expect(seen).not.toBeNull();
      if (wouldFool(near.distance, near.closing)) break;
      a.combat.update(DT, a.player);
      waited += DT;
    }
    expect(near.closing).toBeGreaterThan(SEEKER.speed * 0.8);
    expect(a.combat.dropFlare(a.player)).toBe(true);
    run(a, 9);
    expect(a.tally.fooled).toBe(1);
    expect(a.combat.fooledCount).toBe(1);
    expect(a.tally.hits).toBe(0);
    expect(a.combat.inbound).toBe(0);
  });

  it('is not fooled by a flare let go the instant it launches from far off', () => {
    const a = arena();
    launch(a, 3200);
    expect(a.combat.dropFlare(a.player)).toBe(true);
    run(a, 9);
    expect(a.tally.fooled).toBe(0);
    expect(a.tally.hits).toBe(1);
  });

  it('draws off every missile close enough, with one flare', () => {
    const a = arena();
    launch(a, 1000);
    launch(a, 1100);
    expect(a.combat.inbound).toBe(2);
    expect(a.combat.dropFlare(a.player)).toBe(true);
    run(a, 9);
    expect(a.tally.fooled).toBe(2);
    expect(a.tally.hits).toBe(0);
  });

  it('takes a few seconds to ready the next flare', () => {
    const a = arena();
    expect(a.combat.dropFlare(a.player)).toBe(true);
    expect(a.combat.dropFlare(a.player)).toBe(false);
    run(a, FLARE.cooldown - 0.5);
    expect(a.combat.dropFlare(a.player)).toBe(false);
    run(a, 1);
    expect(a.combat.dropFlare(a.player)).toBe(true);
    // A wrecked ship lets nothing go.
    run(a, FLARE.cooldown + 0.1);
    a.player.alive = false;
    expect(a.combat.dropFlare(a.player)).toBe(false);
  });

  it('flies no more than four at once, and clears away with the battle', () => {
    const a = arena();
    for (let i = 0; i < 4; i++) launch(a, 2000 + i * 100);
    expect(a.combat.launchSeeker(ahead(a.player, 2000), new Vector3(), null)).toBe(false);
    a.combat.clear();
    expect(a.combat.inbound).toBe(0);
    expect(a.combat.flareCooldown).toBe(0);
    run(a, 6);
    expect(a.tally.hits).toBe(0);
  });

  it('comes from seasoned pirates, never from a new pilot\'s first raiders', () => {
    const green = arena();
    green.combat.spawnWing('pirate', ahead(green.player, 2000), 0, green.player.state.position);
    run(green, 45);
    expect(green.tally.inbound).toBe(0);

    const seasoned = arena();
    const wing = seasoned.combat.spawnWing('pirate', ahead(seasoned.player, 2000), 2, seasoned.player.state.position);
    expect(wing.every((enemy) => enemy.armed)).toBe(true);
    run(seasoned, 45);
    expect(seasoned.tally.inbound).toBeGreaterThan(0);
    // Not a barrage: each ship reloads for at least eleven seconds.
    expect(seasoned.tally.inbound).toBeLessThanOrEqual(wing.length * 4);
  });
});

describe('raiders sent after a ship the pilot is protecting', () => {
  /** A shuttle flying steadily down a lane, the pilot 700 off its beam, with raiders sent after it. */
  function escort(count = 2) {
    const a = arena();
    const state = new ShipState();
    const lane = a.player.state.forward.clone();
    // Off to one side: a pilot sitting dead astern would be in the path of every shot that missed.
    state.position.copy(a.player.state.position).add(new Vector3(700, 0, 0));
    state.forward.copy(lane);
    state.velocity.copy(lane).multiplyScalar(185);
    const ward: PlayerCombatant = { state, stats: a.player.stats, model: a.player.model, radius: 12.75, energy: 0, alive: true };
    a.combat.ward = ward;
    const hunters = a.combat.spawnHunters(state.position.clone().addScaledVector(lane, ESCORT.ahead), count, 0);
    const fly = (seconds: number) => {
      for (let t = 0; t < seconds; t += DT) {
        state.position.addScaledVector(state.velocity, DT);
        // The pilot keeps station behind it and does nothing else.
        a.player.state.position.addScaledVector(state.velocity, DT);
        a.combat.update(DT, a.player);
      }
    };
    return { a, ward, hunters, fly };
  }

  it('go for the shuttle and leave the pilot alone', () => {
    const { a, hunters, fly } = escort();
    expect(hunters).toHaveLength(2);
    expect(hunters.every((enemy) => enemy.huntsWard && enemy.faction === 'pirate')).toBe(true);
    fly(40);
    expect(a.tally.wardHits).toBeGreaterThan(8);
    expect(a.tally.wardDamage).toBeGreaterThan(50);
    // Nothing is aimed at the pilot. A stray shot may still find them.
    expect(a.tally.hits).toBeLessThan(a.tally.wardHits / 8);
  });

  it('would finish a shuttle left to them, but not in the first few seconds', () => {
    const { a, fly } = escort();
    fly(3);
    // They arrive out of range: a moment to get among them before a shot lands.
    expect(a.tally.wardDamage).toBe(0);
    fly(9);
    // The first pass leaves the bonus within reach.
    expect(a.tally.wardDamage).toBeLessThan(ESCORT.hull * (1 - ESCORT.bonusAbove));
    fly(48);
    // A minute unanswered is more than a shuttle's hull can take.
    expect(a.tally.wardDamage).toBeGreaterThan(ESCORT.hull);
  });

  it('turn on the pilot the moment the pilot hurts them', () => {
    const { a, hunters, fly } = escort();
    fly(6);
    const hurt = hunters[0]!;
    const wound = (a.combat as unknown as { damageEnemy(enemy: Enemy, amount: number, shot: Vector3 | null, at: Vector3): boolean }).damageEnemy.bind(a.combat);
    expect(wound(hurt, 5, null, hurt.position)).toBe(false);
    expect(hurt.huntsWard).toBe(false);
    expect(hunters[1]!.huntsWard).toBe(true);
    const before = a.tally.hits;
    fly(40);
    // The one that was shot comes for the pilot; the other carries on with the shuttle.
    expect(a.tally.hits).toBeGreaterThan(before);
    expect(hunters[1]!.huntsWard).toBe(true);
  });

  it('come for the pilot once the shuttle is gone', () => {
    const { a, ward, hunters, fly } = escort();
    fly(5);
    ward.alive = false;
    a.combat.ward = null;
    const wardHits = a.tally.wardHits;
    fly(40);
    expect(hunters.every((enemy) => !enemy.huntsWard)).toBe(true);
    expect(a.tally.wardHits).toBe(wardHits);
    expect(a.tally.hits).toBeGreaterThan(0);
  });

  it('carry no missiles for a shuttle, however seasoned', () => {
    const a = arena();
    const state = new ShipState();
    state.position.copy(ahead(a.player, 600));
    a.combat.ward = { state, stats: a.player.stats, model: a.player.model, radius: 12.75, energy: 0, alive: true };
    const hunters = a.combat.spawnHunters(ahead(a.player, 2600), 3, 3);
    expect(hunters.some((enemy) => enemy.armed)).toBe(true);
    run(a, 40);
    expect(a.tally.inbound).toBe(0);
    expect(a.combat.inbound).toBe(0);
  });

  it('never have their shots land on the pilot\'s own side by the pilot\'s hand', () => {
    // The pilot's shots pass through the shuttle: no friendly fire to punish a crowded fight.
    const a = arena();
    const state = new ShipState();
    state.position.copy(ahead(a.player, 300));
    a.combat.ward = { state, stats: a.player.stats, model: a.player.model, radius: 12.75, energy: 0, alive: true };
    for (let t = 0; t < 3; t += DT) {
      a.combat.firePlayer(a.player, DT, true);
      a.combat.update(DT, a.player);
    }
    expect(a.tally.playerShots).toBeGreaterThan(3);
    expect(a.tally.wardHits).toBe(0);
  });
});

describe('the pilot\'s choice of weapon', () => {
  /** Fires `weapon` for `seconds` at a `kind` pinned `distance` dead ahead, facing the pilot, and reports the damage done. */
  function fire(weapon: WeaponId, seconds: number, distance = 700, faction: FactionId = 'pirate', kind = 'raider', facing = true): { dealt: number; a: ReturnType<typeof arena> } {
    const a = arena();
    a.combat.weapon = WEAPONS[weapon];
    a.combat.aimCone = 0;
    let enemy: Enemy | undefined;
    // The big ships only turn out for a pilot with some kills behind them.
    for (let tier = 0; tier < 4 && !enemy; tier++) {
      a.combat.clear();
      enemy = a.combat.spawnWing(faction, ahead(a.player, distance), tier, a.player.state.position).find((e) => e.def.kind === kind);
    }
    expect(enemy, kind).toBeDefined();
    for (const other of [...a.combat.enemies]) if (other !== enemy) other.state.position.set(0, -900_000, 0);
    const spot = ahead(a.player, distance);
    const nose = a.player.state.forward.clone().multiplyScalar(facing ? -1 : 1);
    const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), nose);
    const start = enemy!.hull + enemy!.shield;
    let lowest = start;
    for (let t = 0; t < seconds; t += DT) {
      enemy!.state.position.copy(spot);
      enemy!.state.velocity.set(0, 0, 0);
      enemy!.state.quaternion.copy(turn);
      enemy!.state.forward.copy(nose);
      enemy!.cooldown = 5;
      enemy!.sinceHit = 0;
      a.player.energy = a.player.stats.energy;
      a.combat.firePlayer(a.player, DT, true);
      a.combat.update(DT, a.player);
      for (const other of a.combat.enemies) if (other !== enemy) other.state.position.set(0, -900_000, 0);
      lowest = enemy!.alive ? Math.min(lowest, enemy!.hull + enemy!.shield) : 0;
      if (!enemy!.alive) break;
    }
    return { dealt: start - lowest, a };
  }

  it('fires the pulse lasers as it always has', () => {
    const { dealt, a } = fire('pulse', 1.2);
    expect(a.tally.playerShots).toBeGreaterThan(4);
    expect(dealt).toBeGreaterThan(40);
    expect(a.combat.beamOn).toBe(false);
  });

  it('lands the beam the instant it is on target, with no bolts in the air', () => {
    const a = arena();
    a.combat.weapon = WEAPONS.beam;
    a.combat.aimCone = 0;
    const [enemy] = a.combat.spawnWing('pirate', ahead(a.player, 900), 0, a.player.state.position, { count: 1 });
    enemy!.state.position.copy(ahead(a.player, 900));
    enemy!.state.velocity.set(0, 0, 0);
    const before = enemy!.hull + enemy!.shield;
    a.combat.firePlayer(a.player, DT, true);
    // One frame, and it is already hurt: nothing had to fly there.
    expect(enemy!.hull + enemy!.shield).toBeLessThan(before);
    expect(a.combat.beamOn).toBe(true);
    expect((a.combat as unknown as { boltCount: number }).boltCount).toBe(0);
    // Let go, and it is off.
    a.combat.firePlayer(a.player, DT, false);
    expect(a.combat.beamOn).toBe(false);
  });

  it('does about what the figures say, each weapon against the same raider', () => {
    // A raider has 115 of hull and shield; one second is not enough to kill it with any of them.
    const pulse = fire('pulse', 1).dealt;
    const beam = fire('beam', 1).dealt;
    expect(beam / pulse).toBeGreaterThan(0.6);
    expect(beam / pulse).toBeLessThan(1.1);
    // The cannon's damage comes in lumps, so it is measured over longer, against something that lasts.
    const longPulse = fire('pulse', 4, 700, 'quillid', 'broodmother').dealt;
    const longCannon = fire('cannon', 4, 700, 'quillid', 'broodmother').dealt;
    expect(longCannon / longPulse).toBeGreaterThan(0.85);
    expect(longCannon / longPulse).toBeLessThan(1.45);
  });

  it('cannot reach with the beam what the pulse lasers can', () => {
    expect(fire('beam', 1.5, WEAPONS.beam.range + 400).dealt).toBe(0);
    expect(fire('pulse', 1.5, WEAPONS.beam.range + 400).dealt).toBeGreaterThan(0);
    expect(fire('beam', 1.5, WEAPONS.beam.range - 300).dealt).toBeGreaterThan(0);
  });

  it('gets half a cannon shell through Dreth bow armour that turns everything else', () => {
    // Head on: the bow plating faces the pilot.
    const pulse = fire('pulse', 3, 700, 'dreth', 'bulwark').dealt;
    const beam = fire('beam', 3, 700, 'dreth', 'bulwark').dealt;
    const cannon = fire('cannon', 3, 700, 'dreth', 'bulwark').dealt;
    expect(cannon).toBeGreaterThan(pulse * 2);
    expect(cannon).toBeGreaterThan(beam * 2);
    // From astern there is no armour to get through, and the cannon is only a little ahead.
    const pulseAstern = fire('pulse', 1.5, 700, 'dreth', 'bulwark', false).dealt;
    const cannonAstern = fire('cannon', 1.5, 700, 'dreth', 'bulwark', false).dealt;
    expect(cannonAstern / pulseAstern).toBeLessThan(1.6);
    // Half the time, and still more than the pulse lasers managed against the bow.
    expect(pulseAstern).toBeGreaterThan(pulse * 1.5);
  });

  it('stops the beam for want of energy, and lights it again in bursts', () => {
    const a = arena();
    a.combat.weapon = WEAPONS.beam;
    a.player.energy = 1;
    let lit = 0;
    for (let t = 0; t < 1; t += DT) {
      a.combat.firePlayer(a.player, DT, true);
      if (a.combat.beamOn) lit++;
    }
    // Not enough to start it at all.
    expect(lit).toBe(0);
    a.player.energy = 10;
    for (let t = 0; t < 1; t += DT) {
      a.combat.firePlayer(a.player, DT, true);
      if (a.combat.beamOn) lit++;
    }
    expect(lit).toBeGreaterThan(10);
    expect(lit).toBeLessThan(40);
    expect(a.player.energy).toBeLessThan(1);
    expect(a.player.energy).toBeGreaterThanOrEqual(0);
  });

  it('charges the cannon\'s energy by the shot and the beam\'s by the second', () => {
    const cannon = arena();
    cannon.combat.weapon = WEAPONS.cannon;
    cannon.combat.firePlayer(cannon.player, DT, true);
    expect(cannon.player.energy).toBeCloseTo(cannon.player.stats.energy - WEAPONS.cannon.energy, 6);
    // The next shell is most of a second away.
    for (let t = 0; t < 0.5; t += DT) cannon.combat.firePlayer(cannon.player, DT, true);
    expect(cannon.tally.playerShots).toBe(1);

    const beam = arena();
    beam.combat.weapon = WEAPONS.beam;
    for (let t = 0; t < 1 - 1e-9; t += DT) beam.combat.firePlayer(beam.player, DT, true);
    expect(beam.player.stats.energy - beam.player.energy).toBeCloseTo(WEAPONS.beam.energy, 0);
  });

  it('puts the beam away when the battle is cleared or the weapon changed', () => {
    const a = arena();
    a.combat.weapon = WEAPONS.beam;
    a.combat.firePlayer(a.player, DT, true);
    expect(a.combat.beamOn).toBe(true);
    a.combat.clear();
    expect(a.combat.beamOn).toBe(false);
    a.combat.firePlayer(a.player, DT, true);
    a.combat.weapon = WEAPONS.pulse;
    a.combat.firePlayer(a.player, DT, false);
    expect(a.combat.beamOn).toBe(false);
  });

  it('shows the pilot where to point: ahead of the target for bolts, at it for the beam', () => {
    const a = arena();
    const [enemy] = a.combat.spawnWing('pirate', ahead(a.player, 1200), 0, a.player.state.position, { count: 1 });
    enemy!.state.position.copy(ahead(a.player, 1200));
    enemy!.state.velocity.set(200, 0, 0);
    const out = new Vector3();
    a.combat.weapon = WEAPONS.beam;
    expect(a.combat.aimPoint(a.player.state, enemy!, out).distanceTo(enemy!.position)).toBe(0);
    a.combat.weapon = WEAPONS.pulse;
    const pulseLead = a.combat.aimPoint(a.player.state, enemy!, out).distanceTo(enemy!.position);
    a.combat.weapon = WEAPONS.cannon;
    const cannonLead = a.combat.aimPoint(a.player.state, enemy!, out).distanceTo(enemy!.position);
    expect(pulseLead).toBeGreaterThan(50);
    // The slower shell has to be put further ahead.
    expect(cannonLead).toBeGreaterThan(pulseLead * 1.2);
  });
});

describe('fighting in a nebula, where nobody sees far', () => {
  /** One raider held `distance` dead ahead, with sight closed in to `sight`. */
  function murk(distance: number, sight: number): { a: ReturnType<typeof arena>; enemy: Enemy } {
    const a = arena();
    a.combat.sight = sight;
    const [enemy] = a.combat.spawnWing('pirate', ahead(a.player, distance), 0, a.player.state.position, { count: 1 });
    enemy!.state.position.copy(ahead(a.player, distance));
    return { a, enemy: enemy! };
  }

  it('changes nothing in open space', () => {
    const a = arena();
    expect(a.combat.sight).toBe(Infinity);
    const [enemy] = a.combat.spawnWing('pirate', ahead(a.player, 2500), 0, a.player.state.position, { count: 1 });
    for (let t = 0; t < 12; t += DT) a.combat.update(DT, a.player);
    expect(enemy!.blind).toBe(0);
    expect(a.tally.shots).toBeGreaterThan(0);
  });

  it('keeps a raider that cannot see the pilot from shooting or launching', () => {
    const { a, enemy } = murk(2200, 1000);
    const hold = enemy.state.position.clone();
    for (let t = 0; t < 10; t += DT) {
      enemy.state.position.copy(hold);
      enemy.missileTimer = 0;
      a.combat.update(DT, a.player);
    }
    expect(a.tally.shots).toBe(0);
    expect(a.tally.hits).toBe(0);
    expect(a.tally.inbound).toBe(0);
    expect(enemy.blind).toBeGreaterThan(9);
  });

  it('lets it fight as usual once it is close enough to see', () => {
    const { a, enemy } = murk(700, 1000);
    const hold = enemy.state.position.clone();
    for (let t = 0; t < 6; t += DT) {
      enemy.state.position.copy(hold);
      a.combat.update(DT, a.player);
    }
    expect(enemy.blind).toBe(0);
    expect(a.tally.shots).toBeGreaterThan(0);
  });

  it('sends a blind raider to where the pilot was last seen, where it finds a pilot who stayed put', () => {
    const { a, enemy } = murk(3000, 1000);
    let found = -1;
    for (let t = 0; t < 30 && found < 0; t += DT) {
      a.combat.update(DT, a.player);
      if (enemy.blind === 0 && enemy.position.distanceTo(a.player.state.position) <= 1000) found = t;
    }
    // It arrived knowing where to look, and flew there.
    expect(found).toBeGreaterThan(3);
    expect(found).toBeLessThan(16);
    expect(a.combat.takeShaken()).toBe(0);
  });

  it('loses a pilot who moves off, and gives up after a while', () => {
    const { a, enemy } = murk(3000, 1000);
    // The pilot slips away at right angles, faster than the raider can cast about.
    const away = new Vector3(1, 0, 0);
    let gone = -1;
    for (let t = 0; t < 60 && gone < 0; t += DT) {
      a.player.state.position.addScaledVector(away, 260 * DT);
      a.combat.update(DT, a.player);
      if (!enemy.alive) gone = t;
    }
    expect(gone).toBeGreaterThan(MURK.lostAfter - 1);
    expect(gone).toBeLessThan(MURK.lostAfter + 20);
    expect(a.combat.hostileCount).toBe(0);
    expect(a.tally.kills).toEqual([]);
    // The game is told once, so it can say so.
    expect(a.combat.takeShaken()).toBe(1);
    expect(a.combat.takeShaken()).toBe(0);
  });

  it('never lets a mark with a price on its head wander off', () => {
    const a = arena();
    a.combat.sight = 1000;
    const wing = a.combat.spawnWing('pirate', ahead(a.player, 3000), 1, a.player.state.position, { count: 2, mark: 'The Mark', bountyId: 'job-1' });
    const away = new Vector3(1, 0, 0);
    for (let t = 0; t < 70; t += DT) {
      a.player.state.position.addScaledVector(away, 300 * DT);
      a.combat.update(DT, a.player);
    }
    // The escort gave up; the flagship is still out there to be found.
    expect(wing[0]!.alive).toBe(true);
    expect(wing[1]!.alive).toBe(false);
    expect(a.combat.takeShaken()).toBe(1);
  });

  it('will not lock what the sensors cannot make out, and drops a lock that goes out of sight', () => {
    const { a, enemy } = murk(2200, 1000);
    expect(a.combat.cycleTarget(a.player.state.position)).toBeNull();
    enemy.state.position.copy(ahead(a.player, 800));
    expect(a.combat.cycleTarget(a.player.state.position)).toBe(enemy);
    // It pulls away into the murk.
    enemy.state.position.copy(ahead(a.player, 1500));
    enemy.cooldown = 99;
    a.combat.update(DT, a.player);
    expect(a.combat.target).toBeNull();
    // And in open space a lock holds at any range.
    a.combat.sight = Infinity;
    expect(a.combat.cycleTarget(a.player.state.position)).toBe(enemy);
    enemy.state.position.copy(ahead(a.player, 20_000));
    a.combat.update(DT, a.player);
    expect(a.combat.target).toBe(enemy);
  });

  it('gives no aim help or missile lock on a ship out of sight', () => {
    const { a, enemy } = murk(1600, 1000);
    a.combat.aimCone = 0.13;
    const hold = enemy.state.position.clone();
    expect(a.combat.fireMissile(a.player)).toBe(false);
    enemy.state.position.copy(ahead(a.player, 900));
    expect(a.combat.fireMissile(a.player)).toBe(true);
    enemy.state.position.copy(hold);
  });

  it('blinds a missile too: it flies straight until it can see the ship again', () => {
    const a = arena();
    const [enemy] = a.combat.spawnWing('pirate', ahead(a.player, 2500), 3, a.player.state.position, { count: 1 });
    enemy!.state.position.set(0, -200_000, 0);
    // Launched from ahead and to the side, pointed well off the ship.
    const from = ahead(a.player, 2500).add(new Vector3(600, 0, 0));
    const heading = new Vector3(0, 0, 1).multiplyScalar(SEEKER.speed);
    const launch = (a.combat as unknown as { launchSeeker(from: Vector3, velocity: Vector3, by: Enemy): boolean }).launchSeeker.bind(a.combat);

    // In open space it turns in and hits.
    expect(launch(from, heading.clone(), enemy!)).toBe(true);
    for (let t = 0; t < SEEKER.life + 1; t += DT) a.combat.update(DT, a.player);
    expect(a.tally.hits).toBe(1);

    // In the murk the same shot passes by out of sight, and never turns.
    a.combat.sight = 400;
    expect(launch(from, heading.clone(), enemy!)).toBe(true);
    for (let t = 0; t < SEEKER.life + 1; t += DT) a.combat.update(DT, a.player);
    expect(a.tally.hits).toBe(1);
  });
});
