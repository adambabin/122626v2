import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Scene,
} from 'three';
import { Rng } from '../engine/rng';
import { ShipState, steerToward, stepFlight, type FlightEnv, type FlightInput } from '../ship/flight';
import { computeStats, noUpgrades, PARTS, type ShipConfig, type ShipStats } from '../ship/parts';
import { loft, ring } from '../ship/shipgeo';
import { ShipModel, type ShipAssets } from '../ship/shipmesh';
import type { Asteroids, RockHit } from '../world/asteroids';
import type { Station } from '../world/stations';
import type { Effects } from './fx';

const MAX_BOLTS = 128;
const BOLT_SPEED = 2600;
const BOLT_LIFE = 1.5;
const MAX_MISSILES = 4;
const MISSILE_SPEED = 1150;
const MISSILE_DAMAGE = 150;
const FORWARD = new Vector3(0, 0, -1);
const PLAYER_BOLT = new Color(0.45, 1, 0.75);
const PIRATE_BOLT = new Color(1, 0.3, 0.2);
const ENV: FlightEnv = { cruiseLimit: 0, massLocked: true };

/** Anything the player can lock on to. */
export interface Target {
  name: string;
  readonly position: Vector3;
  readonly velocity: Vector3;
  radius: number;
  hull: number;
  hullMax: number;
  shield: number;
  shieldMax: number;
  alive: boolean;
  boss: boolean;
}

/** The slice of the player ship that combat needs to know about. */
export interface PlayerCombatant {
  state: ShipState;
  stats: ShipStats;
  model: ShipModel;
  radius: number;
  energy: number;
  alive: boolean;
}

export interface CombatEvents {
  onPlayerHit(damage: number, from: Vector3): void;
  onPirateDestroyed(pirate: Pirate): void;
  onRockDestroyed(hit: RockHit): void;
  onShot(byPlayer: boolean, at: Vector3): void;
  onExplosion(at: Vector3, big: boolean): void;
}

type AiMode = 'approach' | 'attack' | 'break';

const PIRATE_PAINTS = [0x2a1c1c, 0x1c1f26, 0x3a2a1c, 0x24242a];
const PIRATE_ACCENTS = [0xb0201c, 0xd96a1c, 0x8a1c5a, 0xc8b020];
const PIRATE_NAMES = ['Raider', 'Marauder', 'Cutthroat', 'Jackal', 'Reaver', 'Corsair'];

function randomPirateConfig(rng: Rng): ShipConfig {
  const pick = (slot: ShipConfig[keyof ShipConfig] extends never ? never : 'nose' | 'body' | 'wings' | 'engines' | 'tail') =>
    rng.pick(PARTS.filter((p) => p.slot === slot)).id;
  return {
    nose: pick('nose'),
    body: pick('body'),
    wings: pick('wings'),
    engines: pick('engines'),
    tail: pick('tail'),
    primary: rng.pick(PIRATE_PAINTS),
    secondary: rng.pick(PIRATE_ACCENTS),
    glow: 0xff5a3a,
  };
}

export class Pirate implements Target {
  readonly state = new ShipState();
  readonly model: ShipModel;
  readonly stats: ShipStats;
  name: string;
  radius: number;
  hull: number;
  hullMax: number;
  shield: number;
  shieldMax: number;
  alive = true;
  boss: boolean;
  /** Hull colour, which its wreckage keeps. */
  readonly paint: number;
  /** Mission id this pirate belongs to, if it is a bounty mark. */
  bounty = '';
  mode: AiMode = 'approach';
  timer = 0;
  cooldown = 0;
  burst = 0;
  sinceHit = 99;
  farTime = 0;
  readonly breakPoint = new Vector3();
  readonly input: FlightInput = { pitch: 0, yaw: 0, roll: 0, throttle: 1, boost: false, brake: false, assist: true, cruise: false };

  constructor(assets: ShipAssets, rng: Rng, boss: boolean, name: string, tier: number) {
    const config = randomPirateConfig(rng);
    this.paint = config.primary;
    this.model = new ShipModel(assets, config, { singleGlow: true });
    const stats = computeStats(config, noUpgrades());
    // Pirates fly a touch slower than a stock player ship so skill wins.
    stats.maxSpeed *= 0.88;
    stats.boostSpeed *= 0.8;
    stats.pitchRate *= 0.85;
    stats.yawRate *= 0.9;
    this.stats = stats;
    this.boss = boss;
    this.name = name;
    this.radius = Math.max(9, this.model.geo.radius * 0.9);
    this.hullMax = (boss ? 240 : 70) * (1 + tier * 0.25);
    this.shieldMax = (boss ? 160 : 45) * (1 + tier * 0.25);
    this.hull = this.hullMax;
    this.shield = this.shieldMax;
    if (boss) this.model.group.scale.setScalar(1.35);
  }

  get position(): Vector3 {
    return this.state.position;
  }

  get velocity(): Vector3 {
    return this.state.velocity;
  }
}

interface Missile {
  mesh: Mesh;
  glow: Sprite;
  active: boolean;
  life: number;
  position: Vector3;
  velocity: Vector3;
  target: Target | null;
}

const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpC = new Vector3();
const tmpQ = new Quaternion();
const tmpM = new Matrix4();
const tmpScale = new Vector3(1, 1, 1);
const steer = { pitch: 0, yaw: 0 };

/** Closest-approach test between segment p0→p1 and a sphere. */
function segmentHitsSphere(p0: Vector3, p1: Vector3, center: Vector3, radius: number): boolean {
  const d = tmpA.subVectors(p1, p0);
  const f = tmpB.subVectors(center, p0);
  const lengthSq = d.lengthSq();
  const t = lengthSq > 0 ? Math.min(1, Math.max(0, f.dot(d) / lengthSq)) : 0;
  return tmpC.copy(p0).addScaledVector(d, t).distanceToSquared(center) <= radius * radius;
}

export class Combat {
  readonly pirates: Pirate[] = [];
  /** Currently locked target, if any. */
  target: Target | null = null;

  // Bolt pool (structure of arrays; world positions in float64).
  private readonly boltPos = new Float64Array(MAX_BOLTS * 3);
  private readonly boltVel = new Float32Array(MAX_BOLTS * 3);
  private readonly boltQuat = new Float32Array(MAX_BOLTS * 4);
  private readonly boltLife = new Float32Array(MAX_BOLTS);
  private readonly boltDamage = new Float32Array(MAX_BOLTS);
  private readonly boltMine = new Uint8Array(MAX_BOLTS);
  private boltCount = 0;
  private readonly boltMesh: InstancedMesh;

  private readonly missiles: Missile[] = [];
  private readonly rng = new Rng(9001);
  private fireCooldown = 0;
  private muzzleIndex = 0;
  private readonly prev = new Vector3();
  private readonly cur = new Vector3();

  constructor(
    private readonly scene: Scene,
    private readonly assets: ShipAssets,
    private readonly fx: Effects,
    private readonly asteroids: Asteroids,
    private readonly stations: readonly Station[],
    private readonly events: CombatEvents,
  ) {
    const geometry = new BoxGeometry(0.55, 0.55, 18);
    const material = new MeshBasicMaterial({ color: 0xffffff, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
    this.boltMesh = new InstancedMesh(geometry, material, MAX_BOLTS);
    this.boltMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.boltMesh.count = 0;
    this.boltMesh.frustumCulled = false;
    this.boltMesh.setColorAt(0, PLAYER_BOLT);
    this.boltMesh.instanceColor!.setUsage(DynamicDrawUsage);
    scene.add(this.boltMesh);

    const missileGeometry = loft([ring(-2.2, 0.05, 0.05, 8), ring(-1.2, 0.28, 0.28, 8), ring(1.8, 0.28, 0.28, 8), ring(2.2, 0.18, 0.18, 8)]);
    missileGeometry.computeVertexNormals();
    const missileMaterial = new MeshBasicMaterial({ color: 0xd8dde4 });
    const glowMaterial = new SpriteMaterial({ map: assets.glow, color: 0xffb060, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
    for (let i = 0; i < MAX_MISSILES; i++) {
      const mesh = new Mesh(missileGeometry, missileMaterial);
      const glow = new Sprite(glowMaterial);
      glow.position.set(0, 0, 2.6);
      glow.scale.setScalar(7);
      mesh.add(glow);
      mesh.visible = false;
      scene.add(mesh);
      this.missiles.push({ mesh, glow, active: false, life: 0, position: new Vector3(), velocity: new Vector3(), target: null });
    }
  }

  // -------------------------------------------------------------------------
  // Spawning
  // -------------------------------------------------------------------------

  /**
   * Spawns a pirate wing around `center`, facing the player.
   * @param mark name of a bounty flagship to include, or '' for none
   */
  spawnWing(center: Vector3, count: number, tier: number, playerPosition: Vector3, mark = '', bountyId = ''): void {
    const rng = this.rng;
    for (let i = 0; i < count; i++) {
      const boss = mark !== '' && i === 0;
      const pirate = new Pirate(this.assets, rng, boss, boss ? mark : `${rng.pick(PIRATE_NAMES)} ${rng.int(11, 99)}`, tier);
      pirate.bounty = boss ? bountyId : '';
      pirate.state.position.set(rng.gauss(), rng.gauss() * 0.4, rng.gauss()).normalize().multiplyScalar(rng.range(300, 900)).add(center);
      tmpA.subVectors(playerPosition, pirate.state.position).normalize();
      pirate.state.quaternion.setFromUnitVectors(FORWARD, tmpA);
      pirate.state.velocity.copy(tmpA).multiplyScalar(pirate.stats.maxSpeed * 0.6);
      pirate.cooldown = rng.range(0.5, 2);
      this.scene.add(pirate.model.group);
      this.pirates.push(pirate);
    }
  }

  private removePirate(pirate: Pirate): void {
    const index = this.pirates.indexOf(pirate);
    if (index >= 0) this.pirates.splice(index, 1);
    this.scene.remove(pirate.model.group);
    pirate.model.dispose();
    pirate.alive = false;
    if (this.target === pirate) this.target = null;
  }

  /** Remove every hostile (docking, respawn, leaving the area). */
  clear(): void {
    for (const pirate of [...this.pirates]) this.removePirate(pirate);
    this.boltCount = 0;
    this.boltMesh.count = 0;
    for (const m of this.missiles) {
      m.active = false;
      m.mesh.visible = false;
    }
    this.target = null;
  }

  get hostileCount(): number {
    return this.pirates.length;
  }

  /** Lock the next hostile, nearest first. Returns the new target. */
  cycleTarget(from: Vector3): Target | null {
    if (this.pirates.length === 0) {
      this.target = null;
      return null;
    }
    const sorted = [...this.pirates].sort((a, b) => a.position.distanceToSquared(from) - b.position.distanceToSquared(from));
    const index = this.target ? sorted.indexOf(this.target as Pirate) : -1;
    this.target = sorted[(index + 1) % sorted.length]!;
    return this.target;
  }

  // -------------------------------------------------------------------------
  // Weapons
  // -------------------------------------------------------------------------

  private addBolt(origin: Vector3, direction: Vector3, inherit: Vector3, damage: number, mine: boolean): void {
    if (this.boltCount >= MAX_BOLTS) return;
    const i = this.boltCount++;
    this.boltPos[i * 3] = origin.x;
    this.boltPos[i * 3 + 1] = origin.y;
    this.boltPos[i * 3 + 2] = origin.z;
    this.boltVel[i * 3] = inherit.x + direction.x * BOLT_SPEED;
    this.boltVel[i * 3 + 1] = inherit.y + direction.y * BOLT_SPEED;
    this.boltVel[i * 3 + 2] = inherit.z + direction.z * BOLT_SPEED;
    tmpQ.setFromUnitVectors(FORWARD, direction);
    this.boltQuat[i * 4] = tmpQ.x;
    this.boltQuat[i * 4 + 1] = tmpQ.y;
    this.boltQuat[i * 4 + 2] = tmpQ.z;
    this.boltQuat[i * 4 + 3] = tmpQ.w;
    this.boltLife[i] = BOLT_LIFE;
    this.boltDamage[i] = damage;
    this.boltMine[i] = mine ? 1 : 0;
    this.boltMesh.setColorAt(i, mine ? PLAYER_BOLT : PIRATE_BOLT);
    this.boltMesh.instanceColor!.needsUpdate = true;
  }

  /** Point to aim at so a bolt meets a moving target. */
  leadPoint(shooter: ShipState, target: Target, out: Vector3): Vector3 {
    const relVel = tmpA.subVectors(target.velocity, shooter.velocity);
    let t = shooter.position.distanceTo(target.position) / BOLT_SPEED;
    out.copy(target.position).addScaledVector(relVel, t);
    t = shooter.position.distanceTo(out) / BOLT_SPEED;
    return out.copy(target.position).addScaledVector(relVel, t);
  }

  /**
   * Fires the player's lasers if the trigger is held and they are ready.
   * Shots bend a few degrees toward the locked target's lead point — on a
   * touchscreen that small assist is the difference between fun and futile.
   */
  firePlayer(player: PlayerCombatant, dt: number, trigger: boolean): void {
    this.fireCooldown -= dt;
    if (!trigger || this.fireCooldown > 0 || !player.alive) return;
    const cost = 3.2;
    if (player.energy < cost) return;
    const muzzles = player.model.geo.muzzles;
    if (muzzles.length === 0) return;
    player.energy -= cost;
    this.fireCooldown = muzzles.length >= 4 ? 0.14 : 0.19;

    const state = player.state;
    const aim = tmpC;
    let assisted = false;
    const target = this.target ?? this.nearestInCone(state, 0.2, 4500);
    if (target) {
      this.leadPoint(state, target, aim);
      const toAim = tmpB.subVectors(aim, state.position).normalize();
      assisted = toAim.dot(state.forward) > Math.cos(0.13);
    }
    if (!assisted) aim.copy(state.position).addScaledVector(state.forward, 1800);

    for (let k = 0; k < 2; k++) {
      const local = muzzles[(this.muzzleIndex + k) % muzzles.length]!;
      const origin = this.cur.copy(local).applyQuaternion(state.quaternion).add(state.position);
      const direction = this.prev.subVectors(aim, origin).normalize();
      this.addBolt(origin, direction, state.velocity, player.stats.laserDamage, true);
    }
    this.muzzleIndex = (this.muzzleIndex + 2) % muzzles.length;
    this.events.onShot(true, state.position);
  }

  private nearestInCone(state: ShipState, halfAngle: number, range: number): Target | null {
    let best: Target | null = null;
    let bestDot = Math.cos(halfAngle);
    for (const pirate of this.pirates) {
      const to = tmpA.subVectors(pirate.position, state.position);
      const distance = to.length();
      if (distance > range) continue;
      const dot = to.dot(state.forward) / Math.max(distance, 1);
      if (dot > bestDot) {
        bestDot = dot;
        best = pirate;
      }
    }
    return best;
  }

  /** Launches a homing missile at the locked (or nearest in view) target. Returns false if none. */
  fireMissile(player: PlayerCombatant): boolean {
    const target = this.target ?? this.nearestInCone(player.state, 0.6, 9000);
    if (!target) return false;
    const missile = this.missiles.find((m) => !m.active);
    if (!missile) return false;
    const state = player.state;
    missile.active = true;
    missile.life = 9;
    missile.target = target;
    missile.position.copy(state.position).addScaledVector(state.forward, 6).addScaledVector(tmpA.set(0, -1.5, 0).applyQuaternion(state.quaternion), 1);
    missile.velocity.copy(state.velocity).addScaledVector(state.forward, 300);
    missile.mesh.visible = true;
    this.events.onShot(true, state.position);
    return true;
  }

  // -------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------

  private damageTarget(target: Target, amount: number): boolean {
    const absorbed = Math.min(target.shield, amount);
    target.shield -= absorbed;
    target.hull -= amount - absorbed;
    if (target instanceof Pirate) target.sinceHit = 0;
    return target.hull <= 0;
  }

  private destroyPirate(pirate: Pirate): void {
    this.fx.detonate(pirate.position, pirate.radius * (pirate.boss ? 1.3 : 0.8), pirate.velocity, pirate.boss ? 22 : 11, pirate.paint);
    this.events.onExplosion(pirate.position, pirate.boss);
    this.events.onPirateDestroyed(pirate);
    this.removePirate(pirate);
  }

  private updatePirate(pirate: Pirate, player: PlayerCombatant, dt: number): void {
    const state = pirate.state;
    const input = pirate.input;
    const toPlayer = tmpA.subVectors(player.state.position, state.position);
    const distance = toPlayer.length();
    pirate.timer -= dt;
    pirate.cooldown -= dt;
    pirate.sinceHit += dt;
    if (pirate.sinceHit > 6) pirate.shield = Math.min(pirate.shieldMax, pirate.shield + pirate.shieldMax * 0.05 * dt);

    let aimAngle = Math.PI;
    if (pirate.mode === 'break') {
      steerToward(state, pirate.breakPoint, steer);
      input.boost = true;
      if (pirate.timer <= 0) pirate.mode = 'approach';
    } else {
      const aim = this.leadPoint(state, playerAsTarget(player), tmpC);
      aimAngle = steerToward(state, aim, steer, 2.6);
      input.boost = distance > 1500;
      if (pirate.mode === 'approach' && distance < 2400 && aimAngle < 0.3) pirate.mode = 'attack';
      if (distance < 260 || (pirate.mode === 'attack' && distance < 420 && aimAngle > 0.8)) {
        // Fly-through: peel off to a point beyond and to the side of the player.
        pirate.mode = 'break';
        pirate.timer = this.rng.range(2, 3.4);
        pirate.breakPoint
          .set(this.rng.gauss(), this.rng.gauss(), this.rng.gauss())
          .normalize()
          .multiplyScalar(1800)
          .add(state.position)
          .addScaledVector(state.forward, 2200);
      }
    }

    // Don't fly into rocks: if one lies just ahead, turn hard away from it.
    const ahead = tmpB.copy(state.position).addScaledVector(state.forward, Math.max(120, state.speed * 0.7));
    const rock = this.asteroids.overlap(ahead, pirate.radius + 30);
    if (rock) {
      const away = tmpC.subVectors(ahead, rock.center).normalize().multiplyScalar(600).add(state.position).addScaledVector(state.forward, 200);
      steerToward(state, away, steer, 4);
    }

    input.pitch = steer.pitch;
    input.yaw = steer.yaw;
    input.throttle = pirate.mode === 'attack' && distance < 700 ? 0.75 : 1;
    stepFlight(state, input, pirate.stats, ENV, dt);

    // Gunnery: short bursts when roughly lined up. Shots are laid on the
    // player's lead point with some scatter, so range and jinking both matter.
    if (pirate.mode === 'attack' && player.alive && distance < 2800 && aimAngle < 0.22 && pirate.cooldown <= 0) {
      const spread = 0.011;
      const origin = tmpC.copy(state.position).addScaledVector(state.forward, pirate.radius);
      const lead = this.leadPoint(state, playerAsTarget(player), tmpB);
      const direction = tmpA.subVectors(lead, origin).normalize();
      direction.x += this.rng.gauss() * spread;
      direction.y += this.rng.gauss() * spread;
      direction.z += this.rng.gauss() * spread;
      direction.normalize();
      this.addBolt(origin, direction, state.velocity, pirate.boss ? 10 : 7, false);
      this.events.onShot(false, state.position);
      pirate.burst++;
      if (pirate.burst >= (pirate.boss ? 6 : 4)) {
        pirate.burst = 0;
        pirate.cooldown = this.rng.range(1.1, 2);
      } else {
        pirate.cooldown = 0.16;
      }
    }

    pirate.model.group.position.copy(state.position);
    pirate.model.group.quaternion.copy(state.quaternion);
    pirate.model.visual.rotation.z = -state.angular.y * 0.5;
    pirate.model.setThrust(state.boosting ? 1.6 : 0.9, performance.now() / 1000);

    // Lose interest if the player has left the area.
    pirate.farTime = distance > 32_000 ? pirate.farTime + dt : 0;
  }

  update(dt: number, player: PlayerCombatant): void {
    // --- Pirates -----------------------------------------------------------
    for (let i = this.pirates.length - 1; i >= 0; i--) {
      const pirate = this.pirates[i]!;
      this.updatePirate(pirate, player, dt);
      if (pirate.farTime > 8) this.removePirate(pirate);
    }

    // --- Bolts -------------------------------------------------------------
    const prev = this.prev;
    const cur = this.cur;
    let i = 0;
    while (i < this.boltCount) {
      prev.set(this.boltPos[i * 3]!, this.boltPos[i * 3 + 1]!, this.boltPos[i * 3 + 2]!);
      cur.set(prev.x + this.boltVel[i * 3]! * dt, prev.y + this.boltVel[i * 3 + 1]! * dt, prev.z + this.boltVel[i * 3 + 2]! * dt);
      const mine = this.boltMine[i] === 1;
      const damage = this.boltDamage[i]!;
      let spent = (this.boltLife[i]! -= dt) <= 0;

      if (!spent && mine) {
        for (const pirate of this.pirates) {
          if (segmentHitsSphere(prev, cur, pirate.position, pirate.radius * 1.25)) {
            this.fx.spark(cur, pirate.shield > 0 ? 0x6ac8ff : 0xffb060, 1.4);
            if (this.damageTarget(pirate, damage)) this.destroyPirate(pirate);
            spent = true;
            break;
          }
        }
      } else if (!spent && player.alive && segmentHitsSphere(prev, cur, player.state.position, player.radius * 1.3)) {
        this.fx.spark(cur, 0xff7040, 1.2);
        this.events.onPlayerHit(damage, prev);
        spent = true;
      }

      if (!spent) {
        const rock = this.asteroids.overlap(cur, 2);
        if (rock) {
          this.fx.spark(cur, 0xffd0a0, 1);
          if (mine && rock.field.damage(rock.index, damage)) {
            this.fx.explosion(rock.center, rock.radius * 0.7, undefined, 0xc8a078);
            this.events.onRockDestroyed(rock);
          }
          spent = true;
        }
      }
      if (!spent) {
        for (const station of this.stations) {
          if (station.group.visible && cur.distanceToSquared(station.position) < (station.radius * 0.5) ** 2) {
            this.fx.spark(cur, 0xffffff, 1);
            spent = true;
            break;
          }
        }
      }

      if (spent) {
        const last = --this.boltCount;
        if (i !== last) {
          this.boltPos.copyWithin(i * 3, last * 3, last * 3 + 3);
          this.boltVel.copyWithin(i * 3, last * 3, last * 3 + 3);
          this.boltQuat.copyWithin(i * 4, last * 4, last * 4 + 4);
          this.boltLife[i] = this.boltLife[last]!;
          this.boltDamage[i] = this.boltDamage[last]!;
          this.boltMine[i] = this.boltMine[last]!;
          this.boltMesh.setColorAt(i, this.boltMine[i] ? PLAYER_BOLT : PIRATE_BOLT);
          this.boltMesh.instanceColor!.needsUpdate = true;
        }
        continue;
      }
      this.boltPos[i * 3] = cur.x;
      this.boltPos[i * 3 + 1] = cur.y;
      this.boltPos[i * 3 + 2] = cur.z;
      i++;
    }

    // Instance matrices are written relative to the player so float32 stays precise.
    const origin = player.state.position;
    this.boltMesh.position.copy(origin);
    for (let k = 0; k < this.boltCount; k++) {
      tmpA.set(this.boltPos[k * 3]! - origin.x, this.boltPos[k * 3 + 1]! - origin.y, this.boltPos[k * 3 + 2]! - origin.z);
      tmpQ.set(this.boltQuat[k * 4]!, this.boltQuat[k * 4 + 1]!, this.boltQuat[k * 4 + 2]!, this.boltQuat[k * 4 + 3]!);
      this.boltMesh.setMatrixAt(k, tmpM.compose(tmpA, tmpQ, tmpScale));
    }
    this.boltMesh.count = this.boltCount;
    if (this.boltCount > 0) this.boltMesh.instanceMatrix.needsUpdate = true;

    // --- Missiles ----------------------------------------------------------
    for (const missile of this.missiles) {
      if (!missile.active) continue;
      missile.life -= dt;
      const target = missile.target;
      let detonate = missile.life <= 0;
      if (target && target.alive) {
        const to = tmpA.subVectors(target.position, missile.position);
        const distance = to.length();
        if (distance < target.radius + 14) detonate = true;
        // Proportional pursuit: bend velocity toward the target, then hold speed.
        to.multiplyScalar(MISSILE_SPEED / Math.max(distance, 1));
        missile.velocity.lerp(to.add(target.velocity), Math.min(1, dt * 3.2));
      }
      missile.position.addScaledVector(missile.velocity, dt);
      if (!detonate && this.asteroids.overlap(missile.position, 3)) detonate = true;
      if (detonate) {
        this.fx.explosion(missile.position, 9, undefined, 0xffc070);
        this.events.onExplosion(missile.position, false);
        for (const pirate of [...this.pirates]) {
          if (pirate.position.distanceTo(missile.position) < pirate.radius + 45 && this.damageTarget(pirate, MISSILE_DAMAGE)) this.destroyPirate(pirate);
        }
        missile.active = false;
        missile.mesh.visible = false;
        continue;
      }
      missile.mesh.position.copy(missile.position);
      if (missile.velocity.lengthSq() > 1) missile.mesh.quaternion.setFromUnitVectors(FORWARD, tmpA.copy(missile.velocity).normalize());
      if (this.rng.chance(dt * 40)) this.fx.puff(missile.position, 3.5, 0.6, 0x8a8f98);
    }
  }

  dispose(): void {
    this.clear();
    this.boltMesh.geometry.dispose();
    (this.boltMesh.material as MeshBasicMaterial).dispose();
  }
}

// A lightweight Target view of the player, reused to avoid allocation.
const playerTarget: Target = {
  name: 'You',
  position: new Vector3(),
  velocity: new Vector3(),
  radius: 8,
  hull: 1,
  hullMax: 1,
  shield: 0,
  shieldMax: 0,
  alive: true,
  boss: false,
};

function playerAsTarget(player: PlayerCombatant): Target {
  playerTarget.position.copy(player.state.position);
  playerTarget.velocity.copy(player.state.velocity);
  return playerTarget;
}
