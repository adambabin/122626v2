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
import { alienGeometry } from '../ship/aliengeo';
import { ShipState, steerToward, stepFlight, type FlightEnv, type FlightInput } from '../ship/flight';
import { computeStats, DEFAULT_SHIP, noUpgrades, PARTS, type ShipConfig, type ShipStats } from '../ship/parts';
import { boltLife, WEAPONS, type ShipWeapon } from '../ship/weapons';
import { loft, ring } from '../ship/shipgeo';
import { ShipModel, type ShipAssets } from '../ship/shipmesh';
import type { Asteroids, RockHit } from '../world/asteroids';
import { canLaunch, carriesMissiles, FLARE, fooled, SEEKER } from './flares';
import { MURK } from './nebula';
import { SPHERES } from '../world/bodies';
import type { Station } from '../world/stations';
import { DamageEmitter, engineFlicker, SPARK_BELOW } from './damage';
import { armourFactor, blinkPoint, ENEMIES, FACTIONS, toughness, wingFor, type AbilityDef, type EnemyDef, type EnemyKind, type FactionId, type WeaponDef } from './factions';
import type { Effects } from './fx';
import { segmentDistanceSq } from './carrier';

const MAX_BOLTS = 160;
/** A broodmother's young included: more than this and the frame rate pays. */
export const MAX_ENEMIES = 12;
const MAX_BEAMS = 3;
/** Share of a lance's charge-up left when its aim is fixed. */
const LANCE_LOCK = 0.4;
/** Beyond this a wounded enemy is a speck: its smoke is not worth the particles. */
const WOUND_RANGE = 3500;
/** Where the damage shows, in ship radii: off-centre and aft, so it reads from behind and from the side. */
const WOUND_AT = new Vector3(0.22, 0.12, 0.35);
const WOUND_JET = new Vector3(0.74, 0.62, 0.26).normalize();
const BOLT_SPEED = 2600;
const MAX_MISSILES = 4;
/** Enemy missiles in flight at once, and flares burning at once. */
const MAX_SEEKERS = 4;
const MAX_FLARES = 2;
const MISSILE_SPEED = 1150;
const MISSILE_DAMAGE = 150;
const FORWARD = new Vector3(0, 0, -1);
const PLAYER_BOLT = new Color(0.45, 1, 0.75);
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

/** Things enemies do that the game may want to show, sound or explain. */
export type AbilityCue = 'blink' | 'charge' | 'deflect' | 'spawn' | 'drain';

export interface CombatEvents {
  onPlayerHit(damage: number, from: Vector3): void;
  /** A drain beam is on the player: amounts for this frame. */
  onPlayerDrain(energy: number, shield: number, from: Vector3): void;
  onEnemyDestroyed(enemy: Enemy): void;
  onRockDestroyed(hit: RockHit): void;
  /** @param sound 0 pulse, 1 heavy, 2 chime, 3 tick */
  onShot(byPlayer: boolean, at: Vector3, sound: number): void;
  onExplosion(at: Vector3, big: boolean): void;
  onAbility(cue: AbilityCue, at: Vector3, enemy: Enemy): void;
  /** A homing missile has been launched at the player. */
  onMissileInbound(from: Enemy | null): void;
  /** A flare has drawn a missile off. */
  onMissileFooled(): void;
  /** A shot has landed on the ship under the pilot's protection. */
  onWardHit(damage: number, at: Vector3): void;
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

/** Stock handling with an alien class's own flight envelope laid over it. */
function alienStats(def: EnemyDef): ShipStats {
  const stats = computeStats(DEFAULT_SHIP, noUpgrades());
  stats.maxSpeed = def.speed;
  stats.boostSpeed = def.boost;
  stats.accel = def.accel;
  stats.pitchRate = def.pitch;
  stats.yawRate = def.yaw;
  stats.rollRate = def.pitch * 1.6;
  return stats;
}

/** One hostile ship of any faction. */
export class Enemy implements Target {
  readonly state = new ShipState();
  readonly model: ShipModel;
  readonly stats: ShipStats;
  readonly def: EnemyDef;
  readonly faction: FactionId;
  name: string;
  radius: number;
  hull: number;
  hullMax: number;
  shield: number;
  shieldMax: number;
  alive = true;
  /** A bounty mark's flagship. */
  boss: boolean;
  /** Hull colour, which its wreckage keeps. */
  readonly paint: number;
  /** Credits paid for destroying it. */
  readonly reward: number;
  /** Mission id this ship belongs to, if it is a bounty mark. */
  bounty = '';
  mode: AiMode = 'approach';
  timer = 0;
  cooldown = 0;
  burst = 0;
  sinceHit = 99;
  farTime = 0;
  /** Seconds left on a lance's warning glow; 0 when not charging. */
  charge = 0;
  /** Where the lance will go: fixed a moment before it fires, which is the pilot's chance to move. */
  readonly aim = new Vector3();
  aimLocked = false;
  blinkTimer = 0;
  wantBlink = false;
  spawnTimer = 0;
  /** Young currently alive, and the mother they came from. */
  children = 0;
  mother: Enemy | null = null;
  /** Seconds the drain beam has been held on the player. */
  beamTime = 0;
  /** Seconds until it may launch its next missile, and whether it carries any. */
  missileTimer = 0;
  readonly armed: boolean;
  /** Sent after the ward rather than the pilot. Ends the moment the pilot hurts it. */
  huntsWard = false;
  /** A capital ship making off: she turns away and runs, guns still firing. */
  fleeing = false;
  /** Young she may have out beyond her class's usual limit. */
  extraYoung = 0;
  /** Where its quarry was when it last had sight of it, and for how long it has had none. */
  readonly lastSeen = new Vector3();
  blind = 0;
  muzzle = 0;
  readonly wound = new DamageEmitter();
  readonly breakPoint = new Vector3();
  readonly input: FlightInput = { pitch: 0, yaw: 0, roll: 0, throttle: 1, boost: false, brake: false, assist: true, cruise: false };
  /** The glow that warns a lance is about to fire. */
  private readonly tell: Sprite | null = null;

  constructor(assets: ShipAssets, rng: Rng, kind: EnemyKind, tier: number, flagship: boolean, name: string) {
    const def = ENEMIES[kind];
    this.def = def;
    this.faction = def.faction;
    this.boss = flagship;
    this.name = name;
    let scale = 1;
    if (kind === 'raider') {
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
      if (flagship) scale = 1.35;
    } else {
      this.paint = def.paint;
      const hull = def.faction === 'quillid' ? assets.chitin : def.faction === 'nacre' ? assets.crystal : assets.hull;
      this.model = new ShipModel(assets, { geo: alienGeometry(kind), glow: def.glow }, { singleGlow: !def.keel, shared: true, hull, plume: def.faction !== 'nacre' });
      this.stats = alienStats(def);
      // A ship already the size of a station, or built great, is not made bigger for being the mark.
      if (flagship && !def.keel && !def.great) scale = 1.2;
    }
    this.model.group.scale.setScalar(scale);
    this.radius = Math.max(def.minRadius, this.model.geo.radius * 0.9 * scale);
    const tough = toughness(tier, flagship, def.heavy);
    this.hullMax = def.hull * tough;
    this.shieldMax = def.shield * tough;
    this.hull = this.hullMax;
    this.shield = this.shieldMax;
    this.reward = Math.round((def.bounty * (1 + Math.max(0, tier) * 0.25)) / 5) * 5;
    this.spawnTimer = def.abilities.spawn ? def.abilities.spawn.every * 0.4 : 0;
    this.blinkTimer = def.abilities.blink ? rng.range(1, def.abilities.blink.cooldown) : 0;
    this.armed = carriesMissiles(def.abilities.missiles, tier, flagship);
    // Not the instant it arrives: the pilot gets a few seconds of ordinary fighting first.
    this.missileTimer = rng.range(4, 9);
    if (def.weapon.charge > 0) {
      const material = new SpriteMaterial({ map: assets.glow, color: def.weapon.color, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
      this.tell = new Sprite(material);
      this.tell.position.copy(this.model.geo.muzzles[0] ?? FORWARD);
      this.tell.visible = false;
      this.model.visual.add(this.tell);
    }
  }

  get position(): Vector3 {
    return this.state.position;
  }

  get velocity(): Vector3 {
    return this.state.velocity;
  }

  /** Shows how far along the charge-up is: 0 hides the glow, 1 is the instant before firing. */
  setTell(progress: number): void {
    if (!this.tell) return;
    this.tell.visible = progress > 0;
    if (progress > 0) this.tell.scale.setScalar(2 + progress * progress * 16);
  }

  dispose(): void {
    this.tell?.material.dispose();
    this.model.dispose();
  }
}

/** A decoy the pilot has let go. */
interface Flare {
  sprite: Sprite;
  active: boolean;
  /** Seconds since it was lit. */
  age: number;
  position: Vector3;
  velocity: Vector3;
}

/** A missile hunting the player. */
interface Seeker {
  mesh: Mesh;
  active: boolean;
  life: number;
  position: Vector3;
  velocity: Vector3;
  /** The flare that fooled it; once fooled it never finds the ship again. */
  decoy: Flare | null;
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
const tmpD = new Vector3();
const tmpE = new Vector3();
const tmpColor = new Color();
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

const keelA = new Vector3();
const keelB = new Vector3();
const keelPoint = new Vector3();

/** The two ends of a long ship's keel, in the world. */
function keelEnds(enemy: Enemy, half: number): void {
  keelA.copy(enemy.state.position).addScaledVector(enemy.state.forward, half);
  keelB.copy(enemy.state.position).addScaledVector(enemy.state.forward, -half);
}

/**
 * Whether a shot along p0→p1 touches a ship. Most are near enough round; a
 * long one is tested along her keel, so a shot past her flank is a miss.
 */
function shotHits(p0: Vector3, p1: Vector3, enemy: Enemy, pad: number): boolean {
  if (!segmentHitsSphere(p0, p1, enemy.position, enemy.radius * 1.25 + pad)) return false;
  const keel = enemy.def.keel;
  if (!keel) return true;
  keelEnds(enemy, keel.half);
  const reach = keel.beam * 1.15 + pad;
  if (segmentDistanceSq(p0, p1, keelA, keelB) <= reach * reach) return true;
  for (const knob of keel.knobs) {
    if (segmentHitsSphere(p0, p1, knobCentre(enemy, knob, keelPoint), knob[3] + pad)) return true;
  }
  return false;
}

/** Where one of the things that stand proud of a long ship's hull is, in the world. */
function knobCentre(enemy: Enemy, knob: readonly [number, number, number, number], out: Vector3): Vector3 {
  return out.set(knob[0], knob[1], knob[2]).applyQuaternion(enemy.state.quaternion).add(enemy.state.position);
}

export class Combat {
  readonly enemies: Enemy[] = [];
  /** Currently locked target, if any. */
  target: Target | null = null;

  // Bolt pool (structure of arrays; world positions in float64).
  private readonly boltPos = new Float64Array(MAX_BOLTS * 3);
  private readonly boltVel = new Float32Array(MAX_BOLTS * 3);
  private readonly boltQuat = new Float32Array(MAX_BOLTS * 4);
  private readonly boltLife = new Float32Array(MAX_BOLTS);
  private readonly boltDamage = new Float32Array(MAX_BOLTS);
  private readonly boltMine = new Uint8Array(MAX_BOLTS);
  private readonly boltSize = new Float32Array(MAX_BOLTS);
  /** Share of a player bolt's damage that gets through armour that would turn it. */
  private readonly boltPierce = new Float32Array(MAX_BOLTS);
  private readonly boltColor = new Float32Array(MAX_BOLTS * 3);
  private boltCount = 0;
  private readonly boltMesh: InstancedMesh;

  private readonly missiles: Missile[] = [];
  private readonly seekers: Seeker[] = [];
  private readonly flares: Flare[] = [];
  /** Seconds until the next flare is ready. */
  flareCooldown = 0;
  /** Missiles drawn off by flares since the game began: for tests. */
  fooledCount = 0;
  private readonly beams: Mesh<BoxGeometry, MeshBasicMaterial>[] = [];
  private beamsUsed = 0;
  private time = 0;
  /** How the player's velocity is changing, smoothed: what predictive gunnery leads by. */
  private readonly playerAccel = new Vector3();
  private readonly playerLastVelocity = new Vector3();
  private tracking = false;
  private readonly rng = new Rng(9001);
  private fireCooldown = 0;
  /** Half-angle, in radians, within which the player's shots are pulled onto the target. 0 turns aim help off. */
  aimCone = 0.13;
  /** The guns fitted to the pilot's ship. */
  weapon: ShipWeapon = WEAPONS.pulse;

  /** True while the pilot's cutting beam is lit. */
  get beamOn(): boolean {
    return this.beamLit;
  }

  /**
   * How far anyone can see: the pilot's sensors and the enemy's eyes alike. Unlimited in
   * open space; the game closes it in when the pilot is inside a nebula.
   */
  sight = Infinity;
  /** Hunters that lost the pilot in the murk and gave up, since last asked. */
  private shaken = 0;
  /** A ship under the pilot's protection. Raiders sent after it leave the pilot alone until the pilot hits them. */
  ward: PlayerCombatant | null = null;
  /** How much harder the player's lasers bite rock (Mining Cutters); set by the game. */
  rockBite = 1;
  private muzzleIndex = 0;
  /** The pilot's cutting beam, drawn from two gun mounts to the point it reaches. */
  private readonly playerBeams: Mesh[] = [];
  private beamTick = 0;
  private beamLit = false;
  /** Set each time the beam is fired; a frame that passes without it puts the beam out. */
  private beamHeld = false;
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

    // Enemy missiles: the same shape in a darker coat, with a red tail.
    const seekerMaterial = new MeshBasicMaterial({ color: 0x8a2a22 });
    const seekerGlow = new SpriteMaterial({ map: assets.glow, color: 0xff3a2a, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
    for (let i = 0; i < MAX_SEEKERS; i++) {
      const mesh = new Mesh(missileGeometry, seekerMaterial);
      const glow = new Sprite(seekerGlow);
      glow.position.set(0, 0, 2.6);
      glow.scale.setScalar(9);
      mesh.add(glow);
      mesh.visible = false;
      scene.add(mesh);
      this.seekers.push({ mesh, active: false, life: 0, position: new Vector3(), velocity: new Vector3(), decoy: null });
    }
    const flareMaterial = new SpriteMaterial({ map: assets.glow, color: 0xffe2a8, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
    for (let i = 0; i < MAX_FLARES; i++) {
      const sprite = new Sprite(flareMaterial);
      sprite.visible = false;
      scene.add(sprite);
      this.flares.push({ sprite, active: false, age: 0, position: new Vector3(), velocity: new Vector3() });
    }

    // Drain beams: unit boxes stretched from the emitter to the ship.
    const beamGeometry = new BoxGeometry(1, 1, 1);
    const beamMaterial = new MeshBasicMaterial({ color: ENEMIES.prism.weapon.color, blending: AdditiveBlending, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false });
    for (let i = 0; i < MAX_BEAMS; i++) {
      const beam = new Mesh(beamGeometry, beamMaterial);
      beam.visible = false;
      beam.frustumCulled = false;
      scene.add(beam);
      this.beams.push(beam);
    }
    // The pilot's own cutting beam, the same way.
    const ownBeam = new MeshBasicMaterial({ color: WEAPONS.beam.color, blending: AdditiveBlending, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false });
    for (let i = 0; i < 2; i++) {
      const beam = new Mesh(beamGeometry, ownBeam);
      beam.visible = false;
      beam.frustumCulled = false;
      scene.add(beam);
      this.playerBeams.push(beam);
    }
  }

  // -------------------------------------------------------------------------
  // Spawning
  // -------------------------------------------------------------------------

  /**
   * Spawns a wing of one faction around `center`, facing the player.
   * @param options.count pirates only: how many raiders, instead of the usual wing
   * @param options.mark name of a bounty flagship to lead the wing
   */
  spawnWing(
    faction: FactionId,
    center: Vector3,
    tier: number,
    playerPosition: Vector3,
    options: { count?: number; mark?: string; bountyId?: string } = {},
  ): Enemy[] {
    const rng = this.rng;
    const mark = options.mark ?? '';
    const kinds: EnemyKind[] = faction === 'pirate' && options.count ? Array.from({ length: options.count }, () => 'raider' as const) : wingFor(faction, tier, rng, mark !== '');
    const wing: Enemy[] = [];
    for (let i = 0; i < kinds.length && this.enemies.length < MAX_ENEMIES; i++) {
      const flagship = mark !== '' && i === 0;
      const enemy = this.addEnemy(kinds[i]!, tier, flagship, flagship ? mark : '');
      enemy.bounty = flagship ? (options.bountyId ?? '') : '';
      // Capital ships hang back; the rest scatter round them.
      const spread = enemy.def.heavy ? rng.range(0, 250) : rng.range(300, 900);
      enemy.state.position.set(rng.gauss(), rng.gauss() * 0.4, rng.gauss()).normalize().multiplyScalar(spread).add(center);
      this.faceAndGo(enemy, playerPosition);
      enemy.cooldown = rng.range(0.5, 2);
      wing.push(enemy);
    }
    return wing;
  }

  /**
   * The pirates' carrier, with a few raiders flying beside her. She arrives
   * broadside on and under way, not nose-on like a fighter.
   * @returns the carrier herself
   */
  spawnCarrier(center: Vector3, tier: number, playerPosition: Vector3, name: string, bountyId: string, escorts: number): Enemy {
    const carrier = this.addEnemy('carrier', tier, true, name);
    carrier.bounty = bountyId;
    carrier.state.position.copy(center);
    // Across the pilot's path, so the first thing seen of her is her whole length.
    const toPlayer = tmpA.subVectors(playerPosition, center).normalize();
    const across = tmpB.set(-toPlayer.z, 0, toPlayer.x);
    if (across.lengthSq() < 1e-6) across.set(1, 0, 0);
    this.faceAndGo(carrier, tmpC.copy(center).addScaledVector(across.normalize(), 1000));
    carrier.lastSeen.copy(playerPosition);
    carrier.cooldown = this.rng.range(2, 3);
    for (let i = 0; i < escorts && this.enemies.length < MAX_ENEMIES; i++) {
      const escort = this.addEnemy('raider', tier, false, '');
      escort.mother = carrier;
      carrier.children++;
      escort.state.position.set(this.rng.gauss(), this.rng.gauss() * 0.4, this.rng.gauss()).normalize().multiplyScalar(this.rng.range(260, 520)).add(center);
      this.faceAndGo(escort, playerPosition);
      escort.cooldown = this.rng.range(0.5, 2);
    }
    return carrier;
  }

  /**
   * One of the alien factions' great ships, with her escort about her. She
   * comes on nose-first like any of her kind; it is her size that says what she is.
   * @returns the boss herself
   */
  spawnBoss(kind: EnemyKind, center: Vector3, tier: number, playerPosition: Vector3, name: string, bountyId: string, escorts: readonly EnemyKind[]): Enemy {
    const boss = this.addEnemy(kind, tier, true, name);
    boss.bounty = bountyId;
    boss.state.position.copy(center);
    this.faceAndGo(boss, playerPosition);
    boss.cooldown = this.rng.range(2, 3);
    // Her escort are ships in their own right, not her young: what she launches later is on top of them.
    for (const escortKind of escorts) {
      if (this.enemies.length >= MAX_ENEMIES) break;
      const escort = this.addEnemy(escortKind, tier, false, '');
      escort.state.position.set(this.rng.gauss(), this.rng.gauss() * 0.4, this.rng.gauss()).normalize().multiplyScalar(boss.radius + this.rng.range(160, 380)).add(center);
      this.faceAndGo(escort, playerPosition);
      escort.cooldown = this.rng.range(0.5, 2);
    }
    return boss;
  }

  /**
   * Keeps the pilot out of something solid on a big ship: put back outside
   * it, thrown off as hard as it was met, and hurt if that was hard.
   * @param middle the nearest point of the solid thing's middle
   * @param reach how far it reaches from there
   */
  private fendOff(player: PlayerCombatant, enemy: Enemy, middle: Vector3, reach: number): void {
    const at = player.state.position;
    const normal = tmpA.subVectors(at, middle);
    const gap = normal.length();
    if (gap >= reach + player.radius) return;
    if (gap > 1e-3) normal.multiplyScalar(1 / gap);
    else normal.set(0, 1, 0).applyQuaternion(enemy.state.quaternion);
    const closing = -tmpB.subVectors(player.state.velocity, enemy.state.velocity).dot(normal);
    at.copy(middle).addScaledVector(normal, reach + player.radius);
    if (closing > 0) player.state.velocity.addScaledVector(normal, closing * 1.3);
    player.state.dropCruise();
    if (closing > 25) {
      this.fx.spark(tmpC.copy(middle).addScaledVector(normal, reach), 0xffd0a0, 2.4);
      this.events.onPlayerHit((closing - 25) * 0.4, middle);
    }
  }

  /** A ship jumps clear and is gone: a flash, and nothing paid. */
  jumpAway(enemy: Enemy): void {
    if (!this.enemies.includes(enemy)) return;
    const size = enemy.def.keel ? enemy.def.keel.half * 1.4 : enemy.radius * 2.4;
    this.fx.puff(enemy.position, size, 0.9, 0xbfe4ff);
    this.fx.spark(enemy.position, 0xffffff, enemy.def.keel ? 9 : 3);
    this.removeEnemy(enemy);
  }

  /** Raiders sent after the ward: they arrive around `center` and go for it, not the pilot. */
  spawnHunters(center: Vector3, count: number, tier: number): Enemy[] {
    const wing = this.spawnWing('pirate', center, tier, this.ward ? this.ward.state.position : center, { count });
    for (const enemy of wing) enemy.huntsWard = true;
    return wing;
  }

  private addEnemy(kind: EnemyKind, tier: number, flagship: boolean, name: string): Enemy {
    const def = ENEMIES[kind];
    const label = kind === 'raider' ? `${this.rng.pick(PIRATE_NAMES)} ${this.rng.int(11, 99)}` : `${FACTIONS[def.faction].name} ${def.label}`;
    const enemy = new Enemy(this.assets, this.rng, kind, tier, flagship, name || label);
    this.scene.add(enemy.model.group);
    this.enemies.push(enemy);
    return enemy;
  }

  private faceAndGo(enemy: Enemy, toward: Vector3): void {
    tmpA.subVectors(toward, enemy.state.position).normalize();
    enemy.state.quaternion.setFromUnitVectors(FORWARD, tmpA);
    enemy.state.forward.copy(tmpA);
    enemy.state.velocity.copy(tmpA).multiplyScalar(enemy.stats.maxSpeed * 0.6);
    enemy.state.angular.set(0, 0, 0);
    // It arrives knowing roughly where its quarry is, even if it cannot yet see it.
    enemy.lastSeen.copy(toward);
    enemy.blind = 0;
  }

  private removeEnemy(enemy: Enemy): void {
    const index = this.enemies.indexOf(enemy);
    if (index >= 0) this.enemies.splice(index, 1);
    this.scene.remove(enemy.model.group);
    enemy.dispose();
    enemy.alive = false;
    if (enemy.mother) enemy.mother.children--;
    if (this.target === enemy) this.target = null;
  }

  /** Remove every hostile (docking, respawn, leaving the area). */
  clear(): void {
    for (const enemy of [...this.enemies]) this.removeEnemy(enemy);
    this.boltCount = 0;
    this.boltMesh.count = 0;
    for (const beam of this.beams) beam.visible = false;
    this.beamOff();
    this.tracking = false;
    this.playerAccel.set(0, 0, 0);
    for (const m of this.missiles) {
      m.active = false;
      m.mesh.visible = false;
    }
    for (const seeker of this.seekers) {
      seeker.active = false;
      seeker.mesh.visible = false;
    }
    for (const flare of this.flares) {
      flare.active = false;
      flare.sprite.visible = false;
    }
    this.flareCooldown = 0;
    this.target = null;
  }

  /** Missiles in flight that still have the player in their sights. */
  get inbound(): number {
    let count = 0;
    for (const seeker of this.seekers) if (seeker.active && !seeker.decoy) count++;
    return count;
  }

  /** Calls back with the position of every missile still hunting the player. */
  forEachInbound(visit: (position: Vector3) => void): void {
    for (const seeker of this.seekers) if (seeker.active && !seeker.decoy) visit(seeker.position);
  }

  /**
   * The closest missile still hunting the player.
   * @returns its distance and how fast that is shrinking, or null when there is none
   */
  nearestInbound(player: PlayerCombatant, out: { distance: number; closing: number }): { distance: number; closing: number } | null {
    let found = false;
    out.distance = Infinity;
    for (const seeker of this.seekers) {
      if (!seeker.active || seeker.decoy) continue;
      const to = tmpA.subVectors(player.state.position, seeker.position);
      const distance = to.length();
      if (distance >= out.distance) continue;
      out.distance = distance;
      out.closing = distance > 1 ? tmpB.subVectors(seeker.velocity, player.state.velocity).dot(to) / distance : 0;
      found = true;
    }
    return found ? out : null;
  }

  /** Sends a missile after the player. Returns false if every tube is busy. */
  launchSeeker(from: Vector3, velocity: Vector3, by: Enemy | null): boolean {
    const seeker = this.seekers.find((s) => !s.active);
    if (!seeker) return false;
    seeker.active = true;
    seeker.life = SEEKER.life;
    seeker.decoy = null;
    seeker.position.copy(from);
    seeker.velocity.copy(velocity);
    seeker.mesh.position.copy(from);
    seeker.mesh.visible = true;
    this.events.onMissileInbound(by);
    return true;
  }

  /** Lets a flare go behind the ship. Returns false while the last one is still being replaced. */
  dropFlare(player: PlayerCombatant): boolean {
    if (!player.alive || this.flareCooldown > 0) return false;
    const flare = this.flares.find((f) => !f.active) ?? this.flares[0]!;
    const state = player.state;
    flare.active = true;
    flare.age = 0;
    // Out of the tail and falling behind, so the missile is drawn away from the ship.
    flare.position.copy(state.position).addScaledVector(state.forward, -(player.radius + 4));
    flare.velocity.copy(state.velocity).multiplyScalar(0.55).addScaledVector(state.forward, -70);
    flare.sprite.position.copy(flare.position);
    flare.sprite.visible = true;
    this.flareCooldown = FLARE.cooldown;
    for (let k = 0; k < 6; k++) this.fx.spark(flare.position, 0xffe0a0, 1.6);
    return true;
  }

  get hostileCount(): number {
    return this.enemies.length;
  }

  /** Lock the next hostile, nearest first. Returns the new target. */
  cycleTarget(from: Vector3): Target | null {
    if (this.enemies.length === 0) {
      this.target = null;
      return null;
    }
    // Only what the sensors can make out can be locked.
    const reach = this.sight * this.sight;
    const sorted = this.enemies.filter((e) => e.position.distanceToSquared(from) <= reach).sort((a, b) => a.position.distanceToSquared(from) - b.position.distanceToSquared(from));
    if (sorted.length === 0) {
      this.target = null;
      return null;
    }
    const index = this.target ? sorted.indexOf(this.target as Enemy) : -1;
    this.target = sorted[(index + 1) % sorted.length]!;
    return this.target;
  }

  /** How many hunters have lost the pilot and given up since this was last called. */
  takeShaken(): number {
    const count = this.shaken;
    this.shaken = 0;
    return count;
  }

  // -------------------------------------------------------------------------
  // Weapons
  // -------------------------------------------------------------------------

  /**
   * @param weapon the enemy weapon that fired it; null for the pilot's own shots
   * @param own the pilot's weapon, for those
   */
  private addBolt(origin: Vector3, direction: Vector3, inherit: Vector3, damage: number, weapon: WeaponDef | null, own: ShipWeapon = WEAPONS.pulse): void {
    if (this.boltCount >= MAX_BOLTS) return;
    const i = this.boltCount++;
    const mine = weapon === null;
    const speed = weapon ? weapon.speed : own.speed;
    this.boltPos[i * 3] = origin.x;
    this.boltPos[i * 3 + 1] = origin.y;
    this.boltPos[i * 3 + 2] = origin.z;
    this.boltVel[i * 3] = inherit.x + direction.x * speed;
    this.boltVel[i * 3 + 1] = inherit.y + direction.y * speed;
    this.boltVel[i * 3 + 2] = inherit.z + direction.z * speed;
    tmpQ.setFromUnitVectors(FORWARD, direction);
    this.boltQuat[i * 4] = tmpQ.x;
    this.boltQuat[i * 4 + 1] = tmpQ.y;
    this.boltQuat[i * 4 + 2] = tmpQ.z;
    this.boltQuat[i * 4 + 3] = tmpQ.w;
    // Slow shells live long enough to cross the same distance.
    this.boltLife[i] = weapon ? Math.min(3, (weapon.range * 1.3) / speed) : boltLife(own);
    this.boltDamage[i] = damage;
    this.boltMine[i] = mine ? 1 : 0;
    this.boltSize[i] = weapon ? weapon.size : own.size;
    this.boltPierce[i] = weapon ? 0 : own.pierce;
    const color = weapon ? tmpColor.setHex(weapon.color) : own.id === 'pulse' ? PLAYER_BOLT : tmpColor.setHex(own.color);
    color.toArray(this.boltColor, i * 3);
    this.boltMesh.setColorAt(i, color);
    this.boltMesh.instanceColor!.needsUpdate = true;
  }

  /** Point to aim at so a bolt meets a moving target. */
  /** Where the pilot should put the nose to hit `target` with the weapon fitted: its lead point, or the target itself for a beam. */
  aimPoint(shooter: ShipState, target: Target, out: Vector3): Vector3 {
    return this.weapon.speed > 0 ? this.leadPoint(shooter, target, out, this.weapon.speed) : out.copy(target.position);
  }

  leadPoint(shooter: ShipState, target: Target, out: Vector3, speed = BOLT_SPEED): Vector3 {
    const relVel = tmpA.subVectors(target.velocity, shooter.velocity);
    let t = shooter.position.distanceTo(target.position) / speed;
    out.copy(target.position).addScaledVector(relVel, t);
    t = shooter.position.distanceTo(out) / speed;
    return out.copy(target.position).addScaledVector(relVel, t);
  }

  /**
   * Fires the player's lasers if the trigger is held and they are ready.
   * Shots bend a few degrees toward the locked target's lead point — on a
   * touchscreen that small assist is the difference between fun and futile.
   */
  firePlayer(player: PlayerCombatant, dt: number, trigger: boolean): void {
    const weapon = this.weapon;
    if (weapon.kind === 'beam') return this.fireBeam(player, dt, trigger);
    this.beamOff();
    this.fireCooldown -= dt;
    if (!trigger || this.fireCooldown > 0 || !player.alive) return;
    const cost = weapon.energy;
    if (player.energy < cost) return;
    const muzzles = player.model.geo.muzzles;
    if (muzzles.length === 0) return;
    player.energy -= cost;
    this.fireCooldown = muzzles.length >= 4 ? weapon.quadGap : weapon.gap;

    const state = player.state;
    const aim = this.aimFor(state, tmpC, 4500);
    for (let k = 0; k < weapon.bolts; k++) {
      const local = muzzles[(this.muzzleIndex + k) % muzzles.length]!;
      const origin = this.cur.copy(local).applyQuaternion(state.quaternion).add(state.position);
      const direction = this.prev.subVectors(aim, origin).normalize();
      this.addBolt(origin, direction, state.velocity, player.stats.laserDamage * weapon.damage, null, weapon);
    }
    this.muzzleIndex = (this.muzzleIndex + weapon.bolts) % muzzles.length;
    this.events.onShot(true, state.position, weapon.sound);
  }

  /**
   * The point the pilot's shot is sent towards: the locked target's aim point when the
   * nose is close enough to it for aim help to take over, otherwise dead ahead.
   */
  private aimFor(state: ShipState, out: Vector3, reach: number): Vector3 {
    const cone = this.aimCone;
    const target = cone > 0 ? (this.target ?? this.nearestInCone(state, cone * 1.5, reach)) : null;
    if (target) {
      this.aimPoint(state, target, out);
      const toAim = tmpB.subVectors(out, state.position).normalize();
      if (toAim.dot(state.forward) > Math.cos(cone)) return out;
    }
    return out.copy(state.position).addScaledVector(state.forward, 1800);
  }

  /**
   * True when a shot let go now would be on a hostile: the locked one, or
   * whichever is nearest the nose. This is what the one-thumb layout fires on.
   * @param cone how far off the nose still counts when aim help is off or narrower (radians)
   */
  onTarget(state: ShipState, cone: number, reach: number): boolean {
    const within = Math.max(this.aimCone, cone);
    const edge = Math.cos(within);
    const near = this.nearestInCone(state, within * 1.5, reach);
    for (const target of [this.target, near]) {
      if (!target) continue;
      const to = tmpB.subVectors(this.aimPoint(state, target, tmpC), state.position);
      const distance = to.length();
      if (distance <= reach && to.dot(state.forward) > edge * distance) return true;
    }
    return false;
  }

  /** The cutting beam: on for as long as the trigger is held and there is energy, hitting the first thing in its path. */
  private fireBeam(player: PlayerCombatant, dt: number, trigger: boolean): void {
    const weapon = this.weapon;
    const cost = weapon.energy * dt;
    // Starts only with a little in hand, so a drained ship gets short bursts and not a flicker.
    const able = trigger && player.alive && player.energy >= (this.beamLit ? cost : Math.max(cost, 4));
    if (!able) return this.beamOff();
    player.energy -= cost;
    this.beamLit = true;
    this.beamHeld = true;
    const state = player.state;
    const muzzle = player.model.geo.muzzles[0];
    const origin = this.cur.copy(state.position).addScaledVector(state.forward, muzzle ? Math.abs(muzzle.z) : player.radius);
    const direction = this.prev.subVectors(this.aimFor(state, tmpC, weapon.range * 1.2), origin).normalize();
    let reach = weapon.range;
    const end = tmpC.copy(origin).addScaledVector(direction, reach);

    // The nearest ship in the path.
    let struck: Enemy | null = null;
    for (const enemy of this.enemies) {
      if (!shotHits(origin, end, enemy, 0)) continue;
      // A long ship is struck where the beam meets her keel, not at her middle.
      const keel = enemy.def.keel;
      if (keel) segmentDistanceSq(origin, end, keelA, keelB, keelPoint);
      const along = Math.max(0, tmpA.subVectors(keel ? keelPoint : enemy.position, origin).dot(direction) - (keel ? keel.beam : enemy.radius));
      if (along < reach) {
        reach = along;
        struck = enemy;
      }
    }
    // A rock or a station nearer than that stops it.
    let rock: RockHit | null = null;
    for (let along = 60; along < reach; along += 90) {
      rock = this.asteroids.overlap(tmpA.copy(origin).addScaledVector(direction, along), 3);
      if (rock) {
        reach = along;
        struck = null;
        break;
      }
    }
    for (const station of this.stations) {
      if (!station.group.visible || !segmentHitsSphere(origin, end, station.position, station.radius * 0.5)) continue;
      const along = Math.max(0, tmpA.subVectors(station.position, origin).dot(direction) - station.radius * 0.5);
      if (along < reach) {
        reach = along;
        struck = null;
        rock = null;
      }
    }

    end.copy(origin).addScaledVector(direction, reach);
    const damage = player.stats.laserDamage * weapon.damage * dt;
    // Sparks and the hum come a few times a second, not every frame.
    this.beamTick -= dt;
    const tick = this.beamTick <= 0;
    if (tick) {
      this.beamTick = 0.1;
      this.events.onShot(true, state.position, weapon.sound);
    }
    if (struck) {
      if (this.damageEnemy(struck, damage, direction, end, weapon.pierce, !tick)) this.destroyEnemy(struck);
    } else if (rock) {
      if (tick) this.fx.spark(end, 0xffd0a0, 1);
      if (rock.field.damage(rock.index, damage * this.rockBite)) {
        this.fx.explosion(rock.center, rock.radius * 0.7, undefined, 0xc8a078);
        this.events.onRockDestroyed(rock);
      }
    }

    // Drawn from the gun mounts, so it can be seen from behind the ship as two lines closing on one point.
    const muzzles = player.model.geo.muzzles;
    const width = weapon.size * (1 + 0.25 * Math.sin(this.time * 61));
    for (let i = 0; i < this.playerBeams.length; i++) {
      const beam = this.playerBeams[i]!;
      const local = muzzles[i];
      if (!local && i > 0) {
        beam.visible = false;
        continue;
      }
      const from = local ? tmpA.copy(local).applyQuaternion(state.quaternion).add(state.position) : tmpA.copy(origin);
      const span = tmpD.subVectors(end, from);
      const length = Math.max(1, span.length());
      beam.position.copy(from).addScaledVector(span, 0.5);
      beam.quaternion.setFromUnitVectors(FORWARD, span.multiplyScalar(1 / length));
      beam.scale.set(width, width, length);
      beam.visible = true;
    }
  }

  private beamOff(): void {
    if (!this.beamLit) return;
    this.beamLit = false;
    for (const beam of this.playerBeams) beam.visible = false;
  }

  private nearestInCone(state: ShipState, halfAngle: number, range: number): Target | null {
    let best: Target | null = null;
    let bestDot = Math.cos(halfAngle);
    range = Math.min(range, this.sight);
    for (const enemy of this.enemies) {
      const to = tmpA.subVectors(enemy.position, state.position);
      const distance = to.length();
      if (distance > range) continue;
      const dot = to.dot(state.forward) / Math.max(distance, 1);
      if (dot > bestDot) {
        bestDot = dot;
        best = enemy;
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
    this.events.onShot(true, state.position, 0);
    return true;
  }

  // -------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------

  /**
   * @param shot unit direction the hit arrived along, for armour; null for hits with no direction
   * @param at where to show the hit
   */
  /**
   * @param pierce share of the hit that gets through armour that would otherwise turn it
   * @param quiet no spark or sound for this hit (a beam lands every frame)
   */
  private damageEnemy(enemy: Enemy, amount: number, shot: Vector3 | null, at: Vector3, pierce = 0, quiet = false): boolean {
    const turned = shot ? armourFactor(enemy.def, shot, enemy.state.forward) : 1;
    const through = Math.max(turned, pierce);
    if (quiet) {
      // Nothing to show this frame.
    } else if (turned < 1) {
      this.fx.spark(at, 0xcfe8ff, 2.4);
      this.events.onAbility('deflect', at, enemy);
    } else {
      this.fx.spark(at, enemy.shield > 0 ? 0x6ac8ff : 0xffb060, 1.4);
    }
    const damage = amount * through;
    const absorbed = Math.min(enemy.shield, damage);
    enemy.shield -= absorbed;
    enemy.hull -= damage - absorbed;
    enemy.sinceHit = 0;
    // Hurt by the pilot, a raider forgets the ward and comes for whoever shot it.
    enemy.huntsWard = false;
    const blink = enemy.def.abilities.blink;
    if (blink && this.rng.chance(blink.onHit)) enemy.wantBlink = true;
    return enemy.hull <= 0;
  }

  private destroyEnemy(enemy: Enemy): void {
    const big = enemy.boss || enemy.def.heavy;
    const shards = big ? 22 : enemy.def.kind === 'needle' ? 5 : 11;
    const keel = enemy.def.keel;
    if (keel) {
      // She goes up along her whole length, not in one ball at the middle.
      for (const at of [-0.85, -0.4, 0.45, 0.9]) {
        tmpA.copy(enemy.position).addScaledVector(enemy.state.forward, keel.half * at);
        this.fx.detonate(tmpA, keel.beam * 1.5, enemy.velocity, 8, enemy.paint);
      }
    }
    this.fx.detonate(enemy.position, (keel ? keel.beam * 2.4 : enemy.radius) * (big ? 1.3 : 0.8), enemy.velocity, shards, enemy.paint);
    this.events.onExplosion(enemy.position, big);
    this.events.onEnemyDestroyed(enemy);
    this.removeEnemy(enemy);
  }

  /** Destroys a ship as the pilot's guns would have. For tests of what follows a kill; the gunnery has its own. */
  debugDestroy(enemy: Enemy): boolean {
    if (!enemy.alive || !this.enemies.includes(enemy)) return false;
    this.destroyEnemy(enemy);
    return true;
  }

  /** Jumps a ship to the player's flank, with a flash at both ends. */
  private blink(enemy: Enemy, player: PlayerCombatant, blink: NonNullable<AbilityDef['blink']>): void {
    const state = enemy.state;
    const glow = enemy.def.glow;
    this.fx.puff(state.position, enemy.radius * 2.4, 0.5, glow);
    this.fx.spark(state.position, glow, 2.2);
    for (let tries = 0; tries < 4; tries++) {
      blinkPoint(this.rng, player.state.position, player.state.forward, blink.min, blink.max, tmpD);
      if (!this.asteroids.overlap(tmpD, enemy.radius + 20)) break;
    }
    state.position.copy(tmpD);
    // It comes out of the jump already turning in.
    this.faceAndGo(enemy, player.state.position);
    enemy.mode = 'approach';
    enemy.charge = 0;
    enemy.blinkTimer = blink.cooldown;
    enemy.cooldown = Math.max(enemy.cooldown, 0.7);
    this.fx.puff(state.position, enemy.radius * 2.4, 0.5, glow);
    this.fx.spark(state.position, glow, 2.2);
    this.events.onAbility('blink', state.position, enemy);
  }

  /**
   * A ship with turrets all round fires the next one that can see the target,
   * not one on her far side through her own hull.
   */
  private pickTurret(enemy: Enemy, at: Vector3): void {
    const muzzles = enemy.model.geo.muzzles;
    // The way to the target, in her own frame.
    const local = keelPoint.subVectors(at, enemy.state.position).applyQuaternion(tmpQ.copy(enemy.state.quaternion).invert());
    for (let k = 0; k < muzzles.length; k++) {
      const index = (enemy.muzzle + k) % muzzles.length;
      const muzzle = muzzles[index]!;
      // A turret faces outward from the keel: it sees whatever lies on its own side of her.
      if (muzzle.x * local.x + muzzle.y * local.y > 0) {
        enemy.muzzle = index;
        return;
      }
    }
  }

  private muzzlePoint(enemy: Enemy, out: Vector3, advance: boolean): Vector3 {
    const state = enemy.state;
    const muzzles = enemy.model.geo.muzzles;
    if (muzzles.length === 0 || enemy.def.kind === 'raider') return out.copy(state.position).addScaledVector(state.forward, enemy.radius);
    const muzzle = muzzles[enemy.muzzle % muzzles.length]!;
    if (advance) enemy.muzzle++;
    return out.copy(muzzle).multiplyScalar(enemy.model.group.scale.x).applyQuaternion(state.quaternion).add(state.position);
  }

  /**
   * Unit direction from the next muzzle to where the player will be when the shot gets there.
   * @param delay seconds from now until the shot is fired
   */
  private aimDirection(enemy: Enemy, player: PlayerCombatant, out: Vector3, delay = 0): Vector3 {
    const weapon = enemy.def.weapon;
    const origin = this.muzzlePoint(enemy, tmpE, false);
    if (!weapon.predictive) return out.subVectors(this.leadPoint(enemy.state, playerAsTarget(player), tmpB, weapon.speed), origin).normalize();
    // Worked in the shooter's own frame: the shot leaves `delay` from now and
    // has to meet a target that carries on turning as it is turning now.
    const offset = tmpA.subVectors(player.state.position, origin);
    const drift = tmpB.subVectors(player.state.velocity, enemy.state.velocity);
    let t = delay + offset.length() / weapon.speed;
    for (let i = 0; i < 3; i++) {
      out.copy(offset).addScaledVector(drift, t).addScaledVector(this.playerAccel, 0.5 * t * t);
      t = delay + out.length() / weapon.speed;
    }
    return out.normalize();
  }

  /**
   * One trigger pull: `shots` bolts fanned about the ship's own up axis.
   * @param along fixed direction to fire in; omit to aim at the player's lead point
   */
  private fireEnemy(enemy: Enemy, player: PlayerCombatant, along?: Vector3): void {
    const state = enemy.state;
    const weapon = enemy.def.weapon;
    const direction = tmpD;
    if (enemy.def.keel) this.pickTurret(enemy, player.state.position);
    if (along) direction.copy(along);
    else this.aimDirection(enemy, player, direction);
    const origin = this.muzzlePoint(enemy, tmpC, true);
    const up = tmpE.set(0, 1, 0).applyQuaternion(state.quaternion);
    const damage = weapon.damage * (enemy.boss ? 1.4 : 1);
    for (let k = 0; k < weapon.shots; k++) {
      const shot = tmpB.copy(direction);
      if (weapon.shots > 1) shot.applyAxisAngle(up, (k - (weapon.shots - 1) / 2) * weapon.fan);
      shot.x += this.rng.gauss() * weapon.spread;
      shot.y += this.rng.gauss() * weapon.spread;
      shot.z += this.rng.gauss() * weapon.spread;
      this.addBolt(origin, shot.normalize(), state.velocity, damage, weapon);
    }
    this.events.onShot(false, state.position, weapon.sound);
  }

  /** A mother ship lets go another clutch, up to her limit and the scene's. */
  private spawnYoung(mother: Enemy, player: PlayerCombatant, spawn: NonNullable<AbilityDef['spawn']>): void {
    const room = Math.min(spawn.batch + mother.extraYoung, spawn.max + mother.extraYoung - mother.children, MAX_ENEMIES - this.enemies.length);
    for (let i = 0; i < room; i++) {
      const young = this.addEnemy(spawn.kind, 0, false, '');
      young.mother = mother;
      mother.children++;
      const out = tmpD.set(this.rng.gauss(), -1 - Math.abs(this.rng.gauss()), this.rng.gauss()).normalize().applyQuaternion(mother.state.quaternion);
      // A long ship lets them go from the bay under her belly, not from a ball round her middle.
      young.state.position.copy(mother.state.position).addScaledVector(out, mother.def.keel ? mother.def.keel.beam * 1.4 : mother.radius * 0.9);
      this.faceAndGo(young, player.state.position);
      young.state.velocity.copy(out).multiplyScalar(120).add(mother.state.velocity);
      young.cooldown = this.rng.range(1, 2);
      this.fx.puff(young.state.position, 9, 0.6, mother.def.glow, young.state.velocity);
    }
    if (room > 0) this.events.onAbility('spawn', mother.state.position, mother);
  }

  private showBeam(from: Vector3, to: Vector3): void {
    if (this.beamsUsed >= MAX_BEAMS) return;
    const beam = this.beams[this.beamsUsed++]!;
    const span = tmpD.subVectors(to, from);
    const length = span.length();
    if (length < 1) return;
    beam.position.copy(from).addScaledVector(span, 0.5);
    beam.quaternion.setFromUnitVectors(FORWARD, span.multiplyScalar(1 / length));
    const width = 1.1 + 0.5 * Math.sin(this.time * 47) + 0.3 * Math.sin(this.time * 113);
    beam.scale.set(width, width, length);
    beam.visible = true;
  }

  private updateEnemy(enemy: Enemy, player: PlayerCombatant, dt: number): void {
    const def = enemy.def;
    const ai = def.ai;
    const weapon = def.weapon;
    const state = enemy.state;
    const input = enemy.input;
    const toPlayer = tmpA.subVectors(player.state.position, state.position);
    const distance = toPlayer.length();
    // In a nebula nobody sees far. Out of sight, it knows only where its quarry was.
    const seen = distance <= this.sight;
    if (seen) {
      enemy.lastSeen.copy(player.state.position);
      enemy.blind = 0;
    } else {
      enemy.blind += dt;
    }
    // Is the player sitting on its tail?
    const exposed = distance < 900 && toPlayer.dot(state.forward) < -0.3 * distance;
    enemy.timer -= dt;
    enemy.cooldown -= dt;
    enemy.sinceHit += dt;
    enemy.blinkTimer -= dt;
    const regen = def.abilities.regen;
    if (enemy.sinceHit > (regen ? regen.delay : 6)) enemy.shield = Math.min(enemy.shieldMax, enemy.shield + enemy.shieldMax * (regen ? regen.rate : 0.05) * dt);

    const blink = def.abilities.blink;
    if (blink && player.alive && enemy.blinkTimer <= 0 && (enemy.wantBlink || (exposed && enemy.blinkTimer < -1.5))) this.blink(enemy, player, blink);
    enemy.wantBlink = false;

    const spawn = def.abilities.spawn;
    if (spawn && player.alive && distance < 6000 && !enemy.fleeing) {
      enemy.spawnTimer -= dt;
      if (enemy.spawnTimer <= 0) {
        enemy.spawnTimer = spawn.every;
        this.spawnYoung(enemy, player, spawn);
      }
    }

    const launcher = def.abilities.missiles;
    if (launcher && enemy.armed && !enemy.huntsWard) {
      enemy.missileTimer -= dt;
      if (seen && enemy.missileTimer <= 0 && player.alive && distance > 1) {
        const offNose = Math.acos(Math.max(-1, Math.min(1, toPlayer.dot(state.forward) / distance)));
        if (canLaunch(launcher, distance, offNose)) {
          const from = tmpC.copy(state.position).addScaledVector(state.forward, enemy.radius + 4);
          const push = tmpD.copy(state.velocity).addScaledVector(state.forward, 320);
          // Every tube busy: try again shortly rather than waiting out a whole reload.
          enemy.missileTimer = this.launchSeeker(from, push, enemy) ? this.rng.range(launcher.every[0], launcher.every[1]) : 2;
        }
      }
    }

    let aimAngle = Math.PI;
    if (enemy.fleeing) {
      // Making off: straight away from the pilot, everything the engines have. The turrets go on firing.
      steerToward(state, tmpC.subVectors(state.position, player.state.position).normalize().multiplyScalar(4000).add(state.position), steer, 2.6);
      input.boost = true;
      if (seen && distance < ai.attackRange) enemy.mode = 'attack';
      aimAngle = 0;
    } else if (enemy.mode === 'break') {
      steerToward(state, enemy.breakPoint, steer);
      input.boost = true;
      if (enemy.timer <= 0) enemy.mode = 'approach';
    } else if (!seen) {
      // Lost it: make for where it was last seen, then cast about from there.
      if (state.position.distanceToSquared(enemy.lastSeen) < 450 * 450) enemy.lastSeen.add(tmpC.set(this.rng.gauss(), this.rng.gauss() * 0.5, this.rng.gauss()).multiplyScalar(900));
      steerToward(state, enemy.lastSeen, steer, 2.6);
      input.boost = false;
      enemy.mode = 'approach';
    } else {
      const aim = weapon.speed > 0 ? this.leadPoint(state, playerAsTarget(player), tmpC, weapon.speed) : tmpC.copy(player.state.position);
      aimAngle = steerToward(state, aim, steer, 2.6);
      input.boost = distance > 1500;
      if (enemy.mode === 'approach' && distance < ai.attackRange && (aimAngle < 0.3 || ai.capital)) enemy.mode = 'attack';
      // Turrets bear wherever she is pointing.
      if (ai.capital) aimAngle = 0;
      if (ai.capital) {
        // Holds her course: no breaking away for a ship this size.
      } else if (ai.standoff > 0) {
        if (distance < ai.standoff * 0.45 && enemy.charge <= 0) {
          // Crowded: turn away and open the range again. Its stern is exposed while it does.
          enemy.mode = 'break';
          enemy.timer = this.rng.range(ai.breakTime[0], ai.breakTime[1]);
          enemy.breakPoint
            .subVectors(state.position, player.state.position)
            .normalize()
            .multiplyScalar(ai.standoff * 1.4)
            .add(player.state.position)
            .add(tmpB.set(this.rng.gauss(), this.rng.gauss(), this.rng.gauss()).multiplyScalar(300));
        }
      } else if (distance < ai.breakNear || (enemy.mode === 'attack' && distance < ai.breakNear * 1.6 && aimAngle > 0.8)) {
        // Fly-through: peel off to a point beyond and to the side of the player.
        enemy.mode = 'break';
        enemy.timer = this.rng.range(ai.breakTime[0], ai.breakTime[1]);
        enemy.breakPoint
          .set(this.rng.gauss(), this.rng.gauss(), this.rng.gauss())
          .normalize()
          .multiplyScalar(1800)
          .add(state.position)
          .addScaledVector(state.forward, 2200);
      }
    }

    // Don't fly into rocks: if one lies just ahead, turn hard away from it.
    const ahead = tmpB.copy(state.position).addScaledVector(state.forward, Math.max(120, state.speed * 0.7));
    const rock = this.asteroids.overlap(ahead, enemy.radius + 30);
    if (rock) {
      const away = tmpC.subVectors(ahead, rock.center).normalize().multiplyScalar(600).add(state.position).addScaledVector(state.forward, 200);
      steerToward(state, away, steer, 4);
    }
    // Nor into planets: climb away from any surface that gets close.
    for (let i = 0; i < SPHERES.length; i++) {
      const body = SPHERES[i]!;
      const clearance = enemy.radius + 500 + state.speed;
      const altitude = state.position.distanceTo(body.center) - body.radius;
      if (altitude > clearance) continue;
      const out = tmpC.subVectors(state.position, body.center).normalize();
      if (altitude < enemy.radius) state.position.copy(body.center).addScaledVector(out, body.radius + enemy.radius);
      steerToward(state, tmpB.copy(state.position).addScaledVector(out, 2000).addScaledVector(state.forward, 800), steer, 4);
      break;
    }

    input.pitch = steer.pitch;
    input.yaw = steer.yaw;
    if (enemy.fleeing) input.throttle = 1;
    else if (ai.standoff > 0) input.throttle = enemy.mode === 'break' || distance > ai.standoff ? 1 : 0.15;
    else input.throttle = enemy.mode === 'attack' && distance < 700 ? 0.75 : 1;
    stepFlight(state, input, enemy.stats, ENV, dt);

    // Gunnery. Shots are laid on the player's lead point with some scatter,
    // so range and jinking both matter.
    const inArc = seen && enemy.mode !== 'break' && player.alive && distance < weapon.range && aimAngle < weapon.cone;
    if (weapon.type === 'drain') {
      if (inArc) {
        if (enemy.beamTime === 0 || Math.floor(enemy.beamTime * 3) !== Math.floor((enemy.beamTime + dt) * 3)) this.events.onAbility('drain', state.position, enemy);
        enemy.beamTime += dt;
        const muzzle = enemy.model.geo.muzzles[0];
        const from = muzzle ? tmpC.copy(muzzle).multiplyScalar(enemy.model.group.scale.x).applyQuaternion(state.quaternion).add(state.position) : tmpC.copy(state.position);
        this.showBeam(from, player.state.position);
        this.events.onPlayerDrain(weapon.energyDrain * dt, weapon.damage * dt, state.position);
      } else {
        enemy.beamTime = 0;
      }
    } else if (enemy.charge > 0) {
      // Committed: the glow builds, the aim is fixed a moment before the end,
      // and the lance goes where the pilot was heading when it was.
      enemy.charge -= dt;
      enemy.setTell(1 - Math.max(0, enemy.charge) / weapon.charge);
      if (!enemy.aimLocked && enemy.charge <= weapon.charge * LANCE_LOCK) {
        enemy.aimLocked = true;
        this.aimDirection(enemy, player, enemy.aim, enemy.charge);
        // The lance is fixed to the hull: it cannot shoot far off the nose.
        if (enemy.aim.dot(state.forward) < Math.cos(weapon.cone * 2)) enemy.aim.copy(state.forward);
      }
      if (enemy.charge <= 0) {
        enemy.charge = 0;
        enemy.setTell(0);
        if (player.alive) this.fireEnemy(enemy, player, enemy.aim);
        enemy.cooldown = this.rng.range(weapon.cooldown[0], weapon.cooldown[1]);
      }
    } else if (inArc && enemy.mode === 'attack' && enemy.cooldown <= 0) {
      if (weapon.charge > 0) {
        enemy.charge = weapon.charge;
        enemy.aimLocked = false;
        this.events.onAbility('charge', state.position, enemy);
      } else {
        this.fireEnemy(enemy, player);
        enemy.burst++;
        if (enemy.burst >= weapon.burst + (enemy.boss && !def.heavy ? 2 : 0)) {
          enemy.burst = 0;
          enemy.cooldown = this.rng.range(weapon.cooldown[0], weapon.cooldown[1]);
        } else {
          enemy.cooldown = weapon.gap;
        }
      }
    }

    enemy.model.group.position.copy(state.position);
    enemy.model.group.quaternion.copy(state.quaternion);
    enemy.model.visual.rotation.z = -state.angular.y * 0.5;
    // A hurt ship shows it: sparks, then venting gas, then fire and a stuttering drive.
    const health = enemy.hull / enemy.hullMax;
    enemy.model.setThrust((state.boosting ? 1.6 : 0.9) * engineFlicker(health, this.time + enemy.radius), this.time);
    if (health < SPARK_BELOW && distance < WOUND_RANGE) {
      const wound = enemy.wound.step(health, dt, 0.7);
      if (wound.vent || wound.fire || wound.sparks) {
        tmpA.copy(WOUND_AT).multiplyScalar(enemy.radius).applyQuaternion(state.quaternion).add(state.position);
        tmpB.copy(WOUND_JET).applyQuaternion(state.quaternion);
        this.fx.wound(tmpA, state.velocity, tmpB, enemy.radius / 8, wound.vent, wound.fire, wound.sparks);
      }
    }

    // Lose interest if the player has left the area.
    enemy.farTime = distance > 32_000 ? enemy.farTime + dt : 0;
  }

  update(dt: number, player: PlayerCombatant): void {
    this.time += dt;
    // The beam is only on while the trigger is being held; nothing else keeps it lit.
    if (!this.beamHeld) this.beamOff();
    this.beamHeld = false;
    if (this.tracking && dt > 0) {
      const change = tmpA.subVectors(player.state.velocity, this.playerLastVelocity).multiplyScalar(1 / dt);
      // A cruise drop-out or a collision is not a manoeuvre to predict from.
      if (change.lengthSq() > 800 * 800) change.set(0, 0, 0);
      this.playerAccel.lerp(change, 1 - Math.exp(-dt * 7));
    }
    this.playerLastVelocity.copy(player.state.velocity);
    this.tracking = true;
    for (let k = 0; k < this.beamsUsed; k++) this.beams[k]!.visible = false;
    this.beamsUsed = 0;
    // A lock does not hold on something the sensors can no longer make out.
    if (this.target && this.sight < Infinity && this.target.position.distanceTo(player.state.position) > this.sight * 1.1) this.target = null;

    // --- Enemies -----------------------------------------------------------
    const ward = this.ward;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const enemy = this.enemies[i];
      if (!enemy) continue;
      // With nothing left to hunt, a raider sent after the ward turns on the pilot for good.
      if (enemy.huntsWard && !(ward && ward.alive)) enemy.huntsWard = false;
      this.updateEnemy(enemy, enemy.huntsWard ? ward! : player, dt);
      if (enemy.farTime > 8) this.removeEnemy(enemy);
      // A hunter with nothing to go on gives up in the end. A mark with a price on its head stays put.
      else if (enemy.blind > MURK.lostAfter && !enemy.bounty && !enemy.boss) {
        this.removeEnemy(enemy);
        this.shaken++;
      }
    }

    // --- Hulls too big to fly through ---------------------------------------
    if (player.alive) {
      for (const enemy of this.enemies) {
        if (enemy.def.core) this.fendOff(player, enemy, enemy.state.position, enemy.def.core);
        const keel = enemy.def.keel;
        if (!keel) continue;
        keelEnds(enemy, keel.half);
        segmentDistanceSq(player.state.position, player.state.position, keelA, keelB, keelPoint);
        this.fendOff(player, enemy, keelPoint, keel.beam);
        for (const knob of keel.knobs) this.fendOff(player, enemy, knobCentre(enemy, knob, keelPoint), knob[3]);
      }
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
        for (const enemy of this.enemies) {
          if (shotHits(prev, cur, enemy, 0)) {
            const shot = tmpD.subVectors(cur, prev).normalize();
            if (this.damageEnemy(enemy, damage, shot, cur, this.boltPierce[i]!)) this.destroyEnemy(enemy);
            spent = true;
            break;
          }
        }
      } else if (!spent && player.alive && segmentHitsSphere(prev, cur, player.state.position, player.radius * 1.3 + this.boltSize[i]!)) {
        this.fx.spark(cur, 0xff7040, 1.2);
        this.events.onPlayerHit(damage, prev);
        spent = true;
      } else if (!spent && !mine && ward && ward.alive && segmentHitsSphere(prev, cur, ward.state.position, ward.radius * 1.2 + this.boltSize[i]!)) {
        this.fx.spark(cur, 0xff7040, 1.6);
        this.events.onWardHit(damage, cur);
        spent = true;
      }

      if (!spent) {
        const rock = this.asteroids.overlap(cur, 2);
        if (rock) {
          this.fx.spark(cur, 0xffd0a0, 1);
          if (mine && rock.field.damage(rock.index, damage * this.rockBite)) {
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
          this.boltSize[i] = this.boltSize[last]!;
          this.boltPierce[i] = this.boltPierce[last]!;
          this.boltColor.copyWithin(i * 3, last * 3, last * 3 + 3);
          this.boltMesh.setColorAt(i, tmpColor.fromArray(this.boltColor, i * 3));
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
      const size = this.boltSize[k]!;
      tmpScale.set(size, size, 0.6 + 0.4 * size);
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
        const keel = target instanceof Enemy ? target.def.keel : undefined;
        if (keel && target instanceof Enemy) {
          // A long ship is struck wherever along her length the missile meets her.
          keelEnds(target, keel.half);
          const reach = keel.beam + 14;
          if (segmentDistanceSq(missile.position, missile.position, keelA, keelB) < reach * reach) detonate = true;
        } else if (distance < target.radius + 14) detonate = true;
        // Proportional pursuit: bend velocity toward the target, then hold speed.
        to.multiplyScalar(MISSILE_SPEED / Math.max(distance, 1));
        missile.velocity.lerp(to.add(target.velocity), Math.min(1, dt * 3.2));
      }
      missile.position.addScaledVector(missile.velocity, dt);
      if (!detonate && this.asteroids.overlap(missile.position, 3)) detonate = true;
      if (detonate) {
        this.fx.explosion(missile.position, 9, undefined, 0xffc070);
        this.events.onExplosion(missile.position, false);
        for (const enemy of [...this.enemies]) {
          if (enemy.position.distanceTo(missile.position) > enemy.radius + 45) continue;
          // The warhead's blast arrives from wherever the missile was.
          const shot = tmpD.subVectors(enemy.position, missile.position).normalize();
          if (this.damageEnemy(enemy, MISSILE_DAMAGE, shot, missile.position)) this.destroyEnemy(enemy);
        }
        missile.active = false;
        missile.mesh.visible = false;
        continue;
      }
      missile.mesh.position.copy(missile.position);
      if (missile.velocity.lengthSq() > 1) missile.mesh.quaternion.setFromUnitVectors(FORWARD, tmpA.copy(missile.velocity).normalize());
      if (this.rng.chance(dt * 40)) this.fx.puff(missile.position, 3.5, 0.6, 0x8a8f98);
    }

    // --- Flares ------------------------------------------------------------
    this.flareCooldown = Math.max(0, this.flareCooldown - dt);
    for (const flare of this.flares) {
      if (!flare.active) continue;
      flare.age += dt;
      if (flare.age >= FLARE.burn) {
        flare.active = false;
        flare.sprite.visible = false;
        continue;
      }
      flare.velocity.multiplyScalar(Math.exp(-dt * 0.6));
      flare.position.addScaledVector(flare.velocity, dt);
      flare.sprite.position.copy(flare.position);
      // Bright and guttering, dying down as it burns out.
      const left = 1 - flare.age / FLARE.burn;
      flare.sprite.scale.setScalar((30 + 12 * Math.sin(this.time * 47)) * (0.35 + 0.65 * left));
      if (this.rng.chance(dt * 34)) this.fx.spark(flare.position, 0xffe0a0, 1.4);
    }

    // --- Enemy missiles ----------------------------------------------------
    for (const seeker of this.seekers) {
      if (!seeker.active) continue;
      seeker.life -= dt;
      let detonate = seeker.life <= 0;
      if (!seeker.decoy) {
        for (const flare of this.flares) {
          if (!flare.active || !fooled(seeker.position.distanceTo(flare.position), flare.age)) continue;
          seeker.decoy = flare;
          this.fooledCount++;
          this.events.onMissileFooled();
          break;
        }
      }
      const decoy = seeker.decoy;
      if (decoy) {
        // It chases the flare while the flare burns, then flies on blind until its fuel is gone.
        if (decoy.active) {
          const to = tmpA.subVectors(decoy.position, seeker.position);
          const distance = to.length();
          if (distance < 14) detonate = true;
          to.multiplyScalar(SEEKER.speed / Math.max(distance, 1));
          seeker.velocity.lerp(to, Math.min(1, dt * SEEKER.turn * 1.5));
        }
      } else if (player.alive) {
        const to = tmpA.subVectors(player.state.position, seeker.position);
        const distance = to.length();
        if (distance < player.radius + SEEKER.blast * 0.5) detonate = true;
        // It homes on what it can see. In the murk that is not far, and it flies on straight until it can.
        if (distance <= this.sight) {
          to.multiplyScalar(SEEKER.speed / Math.max(distance, 1)).addScaledVector(player.state.velocity, 0.5);
          seeker.velocity.lerp(to, Math.min(1, dt * SEEKER.turn));
        }
      }
      seeker.position.addScaledVector(seeker.velocity, dt);
      if (!detonate && this.asteroids.overlap(seeker.position, 3)) detonate = true;
      if (detonate) {
        this.fx.explosion(seeker.position, 8, undefined, 0xff7050);
        this.events.onExplosion(seeker.position, false);
        if (player.alive && seeker.position.distanceTo(player.state.position) < player.radius + SEEKER.blast) this.events.onPlayerHit(SEEKER.damage, seeker.position);
        seeker.active = false;
        seeker.mesh.visible = false;
        continue;
      }
      seeker.mesh.position.copy(seeker.position);
      if (seeker.velocity.lengthSq() > 1) seeker.mesh.quaternion.setFromUnitVectors(FORWARD, tmpA.copy(seeker.velocity).normalize());
      if (this.rng.chance(dt * 40)) this.fx.puff(seeker.position, 3.5, 0.6, 0x8a8f98);
    }
  }

  dispose(): void {
    this.clear();
    this.boltMesh.geometry.dispose();
    (this.boltMesh.material as MeshBasicMaterial).dispose();
    this.beams[0]?.geometry.dispose();
    this.beams[0]?.material.dispose();
    (this.playerBeams[0]!.material as MeshBasicMaterial).dispose();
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
