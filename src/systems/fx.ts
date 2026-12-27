import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  InstancedMesh,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Points,
  Quaternion,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  TetrahedronGeometry,
  Vector3,
  type PerspectiveCamera,
  type Scene,
  type Texture,
} from 'three';
import { Rng } from '../engine/rng';
import { shockTexture } from '../engine/textures';

const MAX_PARTICLES = 960;
const MAX_SHARDS = 72;
const MAX_FLARES = 12;
const DUST_HALF = 140;

/** A camera-facing flash or shock ring: bigger than a point sprite is allowed to be. */
interface Flare {
  sprite: Sprite;
  life: number;
  span: number;
  from: number;
  to: number;
  peak: number;
  ring: boolean;
  velocity: Vector3;
}

const FORWARD = new Vector3(0, 0, 1);

/**
 * Pooled visual effects: explosion and spark particles, the flashes, shock
 * rings and tumbling wreckage of a ship coming apart, and the space-dust
 * streaks that give a sense of speed. Nothing is allocated per frame, and an
 * effect that is not playing costs no draw call.
 */
export class Effects {
  // --- Particles -----------------------------------------------------------
  private readonly pos = new Float32Array(MAX_PARTICLES * 3);
  private readonly color = new Float32Array(MAX_PARTICLES * 4);
  private readonly size = new Float32Array(MAX_PARTICLES);
  private readonly vel = new Float32Array(MAX_PARTICLES * 3);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly maxLife = new Float32Array(MAX_PARTICLES);
  private readonly baseSize = new Float32Array(MAX_PARTICLES);
  private readonly growth = new Float32Array(MAX_PARTICLES);
  private readonly baseColor = new Float32Array(MAX_PARTICLES * 3);
  private alive = 0;
  private readonly points: Points<BufferGeometry, ShaderMaterial>;
  private readonly rng = new Rng(4242);
  /** Particle positions are stored relative to this origin to stay precise far from the sun. */
  private readonly origin = new Vector3();

  // --- Flashes and shock rings ---------------------------------------------
  private readonly flares: Flare[] = [];
  private readonly glow: Texture;
  private readonly shock: Texture;
  /** A shock ring lying on a surface, for crashes. */
  private readonly ground: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private groundLife = 0;
  private groundSpan = 1;
  private groundFrom = 0;
  private groundTo = 0;

  // --- Wreckage ------------------------------------------------------------
  private readonly shards: InstancedMesh<BufferGeometry, MeshStandardMaterial>;
  private readonly shardPos = new Float32Array(MAX_SHARDS * 3);
  private readonly shardVel = new Float32Array(MAX_SHARDS * 3);
  private readonly shardAxis = new Float32Array(MAX_SHARDS * 3);
  private readonly shardSize = new Float32Array(MAX_SHARDS * 3);
  private readonly shardSpin = new Float32Array(MAX_SHARDS);
  private readonly shardAngle = new Float32Array(MAX_SHARDS);
  private readonly shardLife = new Float32Array(MAX_SHARDS);
  /** Seconds of glowing trail a piece still has to leave behind it. */
  private readonly shardTrail = new Float32Array(MAX_SHARDS);
  private shardCount = 0;
  private readonly shardOrigin = new Vector3();
  private readonly matrix = new Matrix4();
  private readonly quat = new Quaternion();
  private readonly tmp2 = new Vector3();
  private readonly tmp3 = new Vector3();

  // --- Dust ----------------------------------------------------------------
  private readonly dust: LineSegments<BufferGeometry, ShaderMaterial>;
  private readonly tmp = new Vector3();
  private readonly tmpColor = new Color();

  constructor(scene: Scene, glow: Texture, dustCount: number, pixelRatio: number) {
    const geometry = new BufferGeometry();
    const posAttr = new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage);
    const colorAttr = new BufferAttribute(this.color, 4).setUsage(DynamicDrawUsage);
    const sizeAttr = new BufferAttribute(this.size, 1).setUsage(DynamicDrawUsage);
    geometry.setAttribute('position', posAttr);
    geometry.setAttribute('aColor', colorAttr);
    geometry.setAttribute('aSize', sizeAttr);
    geometry.setDrawRange(0, 0);
    this.points = new Points(
      geometry,
      new ShaderMaterial({
        uniforms: { uMap: { value: glow }, uScale: { value: 500 * pixelRatio } },
        vertexShader: /* glsl */ `
          attribute vec4 aColor;
          attribute float aSize;
          uniform float uScale;
          varying vec4 vColor;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = min(aSize * uScale / max(-mv.z, 1.0), 220.0);
            vColor = aColor;
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMap;
          varying vec4 vColor;
          void main() {
            float a = texture2D(uMap, gl_PointCoord).r;
            gl_FragColor = vec4(vColor.rgb * a * vColor.a, 1.0);
          }`,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    scene.add(this.points);

    this.glow = glow;
    this.shock = shockTexture();
    for (let i = 0; i < MAX_FLARES; i++) {
      const sprite = new Sprite(new SpriteMaterial({ map: glow, blending: AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
      sprite.visible = false;
      sprite.renderOrder = 11;
      scene.add(sprite);
      this.flares.push({ sprite, life: 0, span: 1, from: 0, to: 0, peak: 0, ring: false, velocity: new Vector3() });
    }
    this.ground = new Mesh(
      new PlaneGeometry(2, 2),
      new MeshBasicMaterial({ map: this.shock, color: 0xffc890, blending: AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, side: DoubleSide }),
    );
    this.ground.visible = false;
    this.ground.renderOrder = 9;
    scene.add(this.ground);

    // Wreckage: one instanced mesh of angular plates and spars, lit like the ships they came from.
    this.shards = new InstancedMesh(new TetrahedronGeometry(1, 0), new MeshStandardMaterial({ roughness: 0.6, metalness: 0.4 }), MAX_SHARDS);
    this.shards.instanceMatrix.setUsage(DynamicDrawUsage);
    this.shards.setColorAt(0, this.tmpColor.setHex(0xffffff));
    this.shards.instanceColor!.setUsage(DynamicDrawUsage);
    this.shards.frustumCulled = false;
    this.shards.count = 0;
    this.shards.visible = false;
    scene.add(this.shards);

    // Dust: each mote is a 2-vertex line; the second vertex trails behind by
    // the ship's velocity, so streaks lengthen naturally with speed.
    const rng = new Rng(99);
    const base = new Float32Array(dustCount * 2 * 3);
    const end = new Float32Array(dustCount * 2);
    for (let i = 0; i < dustCount; i++) {
      const x = rng.range(0, DUST_HALF * 2);
      const y = rng.range(0, DUST_HALF * 2);
      const z = rng.range(0, DUST_HALF * 2);
      base.set([x, y, z, x, y, z], i * 6);
      end[i * 2] = 0;
      end[i * 2 + 1] = 1;
    }
    const dustGeometry = new BufferGeometry();
    dustGeometry.setAttribute('position', new BufferAttribute(base, 3));
    dustGeometry.setAttribute('aEnd', new BufferAttribute(end, 1));
    this.dust = new LineSegments(
      dustGeometry,
      new ShaderMaterial({
        uniforms: { uOffset: { value: new Vector3() }, uStreak: { value: new Vector3() }, uAlpha: { value: 0.5 } },
        vertexShader: /* glsl */ `
          attribute float aEnd;
          uniform vec3 uOffset;
          uniform vec3 uStreak;
          uniform float uAlpha;
          varying float vAlpha;
          void main() {
            // Wrap motes into a cube centred on the camera.
            vec3 p = mod(position - uOffset, ${(DUST_HALF * 2).toFixed(1)}) - ${DUST_HALF.toFixed(1)};
            float d = length(p);
            vAlpha = uAlpha * smoothstep(${DUST_HALF.toFixed(1)}, ${(DUST_HALF * 0.55).toFixed(1)}, d) * smoothstep(3.0, 18.0, d) * (1.0 - aEnd * 0.85);
            p += uStreak * aEnd;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          varying float vAlpha;
          void main() { gl_FragColor = vec4(vec3(0.75, 0.85, 1.0) * vAlpha, 1.0); }`,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.dust.frustumCulled = false;
    scene.add(this.dust);
  }

  setPixelRatio(ratio: number): void {
    this.points.material.uniforms.uScale!.value = 500 * ratio;
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, growth: number, r: number, g: number, b: number): void {
    if (this.alive >= MAX_PARTICLES) return;
    const i = this.alive++;
    this.pos.set([x - this.origin.x, y - this.origin.y, z - this.origin.z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.life[i] = life;
    this.maxLife[i] = life;
    this.baseSize[i] = size;
    this.growth[i] = growth;
    this.baseColor.set([r, g, b], i * 3);
  }

  /** Fireball, sparks and a brief flash. `scale` ~ radius of the thing that blew up. */
  explosion(at: Vector3, scale: number, inherit?: Vector3, color = 0xffa040): void {
    const rng = this.rng;
    const c = this.tmpColor.setHex(color);
    const ix = inherit?.x ?? 0;
    const iy = inherit?.y ?? 0;
    const iz = inherit?.z ?? 0;
    this.spawn(at.x, at.y, at.z, ix, iy, iz, 0.35, scale * 5, scale * 6, 1, 0.95, 0.85);
    const fire = Math.round(14 + scale * 0.6);
    for (let i = 0; i < fire; i++) {
      const v = this.tmp.set(rng.gauss(), rng.gauss(), rng.gauss()).multiplyScalar(scale * rng.range(0.6, 2.2));
      this.spawn(at.x, at.y, at.z, ix + v.x, iy + v.y, iz + v.z, rng.range(0.5, 1.3), scale * rng.range(0.8, 2), scale * 1.2, c.r, c.g * rng.range(0.6, 1), c.b);
    }
    const sparks = Math.round(18 + scale * 0.5);
    for (let i = 0; i < sparks; i++) {
      const v = this.tmp.set(rng.gauss(), rng.gauss(), rng.gauss()).normalize().multiplyScalar(scale * rng.range(4, 11));
      this.spawn(at.x, at.y, at.z, ix + v.x, iy + v.y, iz + v.z, rng.range(0.4, 1.1), scale * 0.22, 0, 1, 0.85, 0.6);
    }
  }

  private flare(at: Vector3, color: number, from: number, to: number, span: number, peak: number, ring: boolean, inherit?: Vector3): void {
    // Reuse a finished one, or failing that the one closest to finished.
    let pick = this.flares[0]!;
    for (const f of this.flares) {
      if (f.life <= 0) {
        pick = f;
        break;
      }
      if (f.life < pick.life) pick = f;
    }
    pick.life = span;
    pick.span = span;
    pick.from = from;
    pick.to = to;
    pick.peak = peak;
    pick.ring = ring;
    if (inherit) pick.velocity.copy(inherit);
    else pick.velocity.set(0, 0, 0);
    const material = pick.sprite.material;
    material.map = ring ? this.shock : this.glow;
    material.color.setHex(color);
    material.opacity = peak;
    pick.sprite.position.copy(at);
    pick.sprite.scale.setScalar(from);
    pick.sprite.visible = true;
  }

  /** A random direction; with a surface normal given, never one that points into the surface. */
  private scatter(out: Vector3, normal?: Vector3): Vector3 {
    const rng = this.rng;
    out.set(rng.gauss(), rng.gauss(), rng.gauss());
    if (out.lengthSq() < 1e-6) out.set(0, 1, 0);
    out.normalize();
    if (normal) {
      const into = out.dot(normal);
      if (into < 0) out.addScaledVector(normal, -2 * into);
      // Lift everything a little: wreckage skims away from a surface, it does not roll along it.
      out.addScaledVector(normal, 0.35).normalize();
    }
    return out;
  }

  private shard(at: Vector3, velocity: Vector3, size: number, life: number, trail: number, color: number): void {
    if (this.shardCount >= MAX_SHARDS) return;
    const rng = this.rng;
    const i = this.shardCount++;
    this.shardPos.set([at.x - this.shardOrigin.x, at.y - this.shardOrigin.y, at.z - this.shardOrigin.z], i * 3);
    this.shardVel.set([velocity.x, velocity.y, velocity.z], i * 3);
    const axis = this.tmp3.set(rng.gauss(), rng.gauss(), rng.gauss());
    if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0);
    axis.normalize();
    this.shardAxis.set([axis.x, axis.y, axis.z], i * 3);
    // Plates, spars and lumps: the same tetrahedron squashed three ways.
    const kind = rng.next();
    if (kind < 0.45) this.shardSize.set([size * 1.3, size * 0.16, size * 0.9], i * 3);
    else if (kind < 0.75) this.shardSize.set([size * 0.22, size * 0.22, size * 1.7], i * 3);
    else this.shardSize.set([size * 0.7, size * 0.55, size * 0.8], i * 3);
    this.shardSpin[i] = rng.range(2, 9);
    this.shardAngle[i] = rng.range(0, 6.28);
    this.shardLife[i] = life;
    this.shardTrail[i] = trail;
    this.shards.setColorAt(i, this.tmpColor.setHex(color));
    this.shards.instanceColor!.needsUpdate = true;
  }

  /**
   * A ship coming apart for good: a flash, a fireball, a shock ring, a shower
   * of sparks, and wreckage thrown clear and left tumbling.
   * @param radius size of what blew up
   * @param inherit the velocity the wreck carries on with
   * @param shards how many pieces of wreckage to throw
   * @param tint the hull colour, which some of the wreckage keeps
   * @param normal if it happened against a surface, the way out of it: nothing is thrown into the ground, and a second ring spreads across it
   */
  detonate(at: Vector3, radius: number, inherit: Vector3 | undefined, shards: number, tint = 0x8a929c, normal?: Vector3): void {
    const rng = this.rng;
    const ix = inherit?.x ?? 0;
    const iy = inherit?.y ?? 0;
    const iz = inherit?.z ?? 0;
    this.flare(at, 0xfff6e6, radius * 2, radius * 26, 0.55, 1, false, inherit);
    this.flare(at, 0xffb050, radius * 4, radius * 12, 1.4, 0.9, false, inherit);
    this.flare(at, 0xff6a20, radius * 7, radius * 17, 2.8, 0.7, false, inherit);
    this.flare(at, 0xffd9b0, radius * 1.5, radius * 24, 1.1, 0.8, true, inherit);
    if (normal) {
      this.ground.position.copy(at).addScaledVector(normal, radius * 0.4);
      this.ground.quaternion.setFromUnitVectors(FORWARD, normal);
      this.groundFrom = radius * 2;
      this.groundTo = radius * 60;
      this.groundSpan = 1.4;
      this.groundLife = 1.4;
      this.ground.visible = true;
    }
    // The fireball: a slow, dense core that lingers, inside a faster, thinner shell.
    for (let i = 0; i < 52; i++) {
      const core = i < 22;
      const v = this.scatter(this.tmp, normal).multiplyScalar(radius * (core ? rng.range(0.15, 0.9) : rng.range(0.8, 2.8)));
      const heat = rng.next();
      this.spawn(at.x, at.y, at.z, ix + v.x, iy + v.y, iz + v.z, core ? rng.range(1.6, 3.2) : rng.range(0.8, 2), radius * rng.range(1, 2.4), radius * (core ? 2.2 : 1.6), 1, 0.32 + heat * 0.5, 0.06 + heat * 0.25);
    }
    for (let i = 0; i < 48; i++) {
      const v = this.scatter(this.tmp, normal).multiplyScalar(radius * rng.range(5, 17));
      this.spawn(at.x, at.y, at.z, ix + v.x, iy + v.y, iz + v.z, rng.range(0.5, 1.6), radius * 0.17, 0, 1, 0.86, 0.6);
    }
    for (let i = 0; i < shards; i++) {
      const v = this.scatter(this.tmp, normal).multiplyScalar(radius * rng.range(1.2, 7));
      v.x += ix;
      v.y += iy;
      v.z += iz;
      const from = this.tmp2.copy(at).addScaledVector(this.scatter(this.tmp3), radius * rng.range(0, 0.5));
      const paint = rng.next();
      this.shard(from, v, radius * rng.range(0.09, 0.3), rng.range(3, 5.5), i < shards * 0.45 ? rng.range(0.8, 1.7) : 0, paint < 0.4 ? tint : paint < 0.75 ? 0x2c2e33 : 0x9aa0a8);
    }
  }

  /** A smaller blast on the hull of something that is about to go: flash, fire, sparks, a few flying bits. */
  pop(at: Vector3, scale: number, inherit?: Vector3): void {
    const rng = this.rng;
    const ix = inherit?.x ?? 0;
    const iy = inherit?.y ?? 0;
    const iz = inherit?.z ?? 0;
    this.flare(at, 0xffe2b8, scale, scale * 8, 0.3, 0.9, false, inherit);
    for (let i = 0; i < 9; i++) {
      const v = this.scatter(this.tmp).multiplyScalar(scale * rng.range(0.5, 2.2));
      this.spawn(at.x, at.y, at.z, ix + v.x, iy + v.y, iz + v.z, rng.range(0.4, 0.9), scale * rng.range(0.5, 1.2), scale, 1, rng.range(0.45, 0.8), 0.2);
    }
    for (let i = 0; i < 14; i++) {
      const v = this.scatter(this.tmp).multiplyScalar(scale * rng.range(5, 14));
      this.spawn(at.x, at.y, at.z, ix + v.x, iy + v.y, iz + v.z, rng.range(0.3, 0.8), scale * 0.16, 0, 1, 0.85, 0.6);
    }
    for (let i = 0; i < 2; i++) {
      const v = this.scatter(this.tmp).multiplyScalar(scale * rng.range(2, 6));
      v.x += ix;
      v.y += iy;
      v.z += iz;
      this.shard(at, v, scale * rng.range(0.08, 0.16), rng.range(1.5, 3), 0, 0x2c2e33);
    }
  }

  /** A hard knock that the ship survived: sparks fanning off the surface and a chip or two of hull. */
  impact(at: Vector3, normal: Vector3, scale: number, inherit?: Vector3): void {
    const rng = this.rng;
    const ix = inherit?.x ?? 0;
    const iy = inherit?.y ?? 0;
    const iz = inherit?.z ?? 0;
    this.flare(at, 0xffd9a0, scale * 0.6, scale * 5, 0.22, 0.8, false, inherit);
    for (let i = 0; i < 22; i++) {
      const v = this.scatter(this.tmp, normal).multiplyScalar(scale * rng.range(4, 13));
      this.spawn(at.x, at.y, at.z, ix + v.x, iy + v.y, iz + v.z, rng.range(0.25, 0.8), scale * 0.15, 0, 1, 0.82, 0.55);
    }
    for (let i = 0; i < 3; i++) {
      const v = this.scatter(this.tmp, normal).multiplyScalar(scale * rng.range(1.5, 5));
      v.x += ix;
      v.y += iy;
      v.z += iz;
      this.shard(at, v, scale * rng.range(0.06, 0.13), rng.range(1.5, 3), 0, 0x6a7078);
    }
  }

  /** Small burst where a shot lands. */
  spark(at: Vector3, color: number, scale = 1): void {
    const rng = this.rng;
    const c = this.tmpColor.setHex(color);
    this.spawn(at.x, at.y, at.z, 0, 0, 0, 0.14, 7 * scale, 12, c.r, c.g, c.b);
    for (let i = 0; i < 5; i++) {
      const v = this.tmp.set(rng.gauss(), rng.gauss(), rng.gauss()).multiplyScalar(40 * scale);
      this.spawn(at.x, at.y, at.z, v.x, v.y, v.z, rng.range(0.15, 0.4), 1.6 * scale, 0, c.r, c.g, c.b);
    }
  }

  /**
   * What a wounded hull gives off: gas jetting out of the breach and trailing
   * behind, flame licking along the hull, and sparks. Counts come from a
   * DamageEmitter; `scale` ~ ship radius / 8; `jet` is the way out of the hull.
   */
  wound(at: Vector3, velocity: Vector3, jet: Vector3, scale: number, vent: number, fire: number, sparks: number): void {
    const rng = this.rng;
    const tmp = this.tmp;
    for (let i = 0; i < vent; i++) {
      const push = rng.range(10, 22) * scale;
      tmp.set(rng.gauss(), rng.gauss(), rng.gauss()).multiplyScalar(3 * scale).addScaledVector(jet, push);
      // The gas keeps most of the ship's speed, not all of it, so a moving ship leaves a trail.
      this.spawn(at.x, at.y, at.z, velocity.x * 0.86 + tmp.x, velocity.y * 0.86 + tmp.y, velocity.z * 0.86 + tmp.z, rng.range(0.9, 1.7), 2.4 * scale, 9 * scale, 0.4, 0.43, 0.5);
    }
    for (let i = 0; i < fire; i++) {
      tmp.set(rng.gauss(), rng.gauss(), rng.gauss()).multiplyScalar(4 * scale).addScaledVector(jet, rng.range(2, 9) * scale);
      this.spawn(at.x, at.y, at.z, velocity.x * 0.95 + tmp.x, velocity.y * 0.95 + tmp.y, velocity.z * 0.95 + tmp.z, rng.range(0.3, 0.65), 3.6 * scale, 4 * scale, 1, rng.range(0.3, 0.6), 0.08);
    }
    for (let i = 0; i < sparks; i++) {
      this.spawn(at.x, at.y, at.z, velocity.x, velocity.y, velocity.z, 0.14, 7 * scale, 8 * scale, 1, 0.9, 0.7);
      for (let k = 0; k < 5; k++) {
        tmp.set(rng.gauss(), rng.gauss(), rng.gauss()).multiplyScalar(22 * scale).addScaledVector(jet, 26 * scale);
        this.spawn(at.x, at.y, at.z, velocity.x + tmp.x, velocity.y + tmp.y, velocity.z + tmp.z, rng.range(0.25, 0.7), 1.5 * scale, 0, 1, 0.82, 0.5);
      }
    }
  }

  /** A single soft puff (missile smoke, warp flashes). */
  puff(at: Vector3, size: number, life: number, color: number, velocity?: Vector3): void {
    const c = this.tmpColor.setHex(color);
    this.spawn(at.x, at.y, at.z, velocity?.x ?? 0, velocity?.y ?? 0, velocity?.z ?? 0, life, size, size * 0.6, c.r, c.g, c.b);
  }

  update(dt: number, camera: PerspectiveCamera, shipVelocity: Vector3, cruise: number): void {
    // --- Particles: integrate, compact dead ones by swap-remove ------------
    let i = 0;
    while (i < this.alive) {
      const life = this.life[i]! - dt;
      if (life <= 0) {
        const last = --this.alive;
        if (i !== last) {
          this.pos.copyWithin(i * 3, last * 3, last * 3 + 3);
          this.vel.copyWithin(i * 3, last * 3, last * 3 + 3);
          this.baseColor.copyWithin(i * 3, last * 3, last * 3 + 3);
          this.life[i] = this.life[last]!;
          this.maxLife[i] = this.maxLife[last]!;
          this.baseSize[i] = this.baseSize[last]!;
          this.growth[i] = this.growth[last]!;
        }
        continue;
      }
      this.life[i] = life;
      const t = life / this.maxLife[i]!;
      this.pos[i * 3] = this.pos[i * 3]! + this.vel[i * 3]! * dt;
      this.pos[i * 3 + 1] = this.pos[i * 3 + 1]! + this.vel[i * 3 + 1]! * dt;
      this.pos[i * 3 + 2] = this.pos[i * 3 + 2]! + this.vel[i * 3 + 2]! * dt;
      this.size[i] = this.baseSize[i]! + this.growth[i]! * (1 - t);
      this.color[i * 4] = this.baseColor[i * 3]!;
      this.color[i * 4 + 1] = this.baseColor[i * 3 + 1]!;
      this.color[i * 4 + 2] = this.baseColor[i * 3 + 2]!;
      this.color[i * 4 + 3] = t * t;
      i++;
    }
    // Re-base on the camera when idle so float32 positions stay accurate.
    if (this.alive === 0) this.origin.copy(camera.position);
    this.points.position.copy(this.origin);
    const geometry = this.points.geometry;
    geometry.setDrawRange(0, this.alive);
    if (this.alive > 0) {
      (geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
      (geometry.getAttribute('aColor') as BufferAttribute).needsUpdate = true;
      (geometry.getAttribute('aSize') as BufferAttribute).needsUpdate = true;
    }

    // --- Flashes and rings: fast out, then a slow fade -----------------------
    for (const f of this.flares) {
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) {
        f.sprite.visible = false;
        continue;
      }
      const t = 1 - f.life / f.span;
      const out = 1 - (1 - t) * (1 - t) * (1 - t);
      f.sprite.scale.setScalar(f.from + (f.to - f.from) * out);
      f.sprite.material.opacity = f.peak * (f.ring ? 1 - t : (1 - t) * (1 - t));
      f.sprite.position.addScaledVector(f.velocity, dt);
    }
    if (this.groundLife > 0) {
      this.groundLife -= dt;
      if (this.groundLife <= 0) {
        this.ground.visible = false;
      } else {
        const t = 1 - this.groundLife / this.groundSpan;
        const out = 1 - (1 - t) * (1 - t);
        this.ground.scale.setScalar(this.groundFrom + (this.groundTo - this.groundFrom) * out);
        this.ground.material.opacity = 0.7 * (1 - t);
      }
    }

    // --- Wreckage -------------------------------------------------------------
    let s = 0;
    const origin = this.shardOrigin;
    while (s < this.shardCount) {
      const life = this.shardLife[s]! - dt;
      if (life <= 0) {
        const last = --this.shardCount;
        if (s !== last) {
          this.shardPos.copyWithin(s * 3, last * 3, last * 3 + 3);
          this.shardVel.copyWithin(s * 3, last * 3, last * 3 + 3);
          this.shardAxis.copyWithin(s * 3, last * 3, last * 3 + 3);
          this.shardSize.copyWithin(s * 3, last * 3, last * 3 + 3);
          this.shardSpin[s] = this.shardSpin[last]!;
          this.shardAngle[s] = this.shardAngle[last]!;
          this.shardLife[s] = this.shardLife[last]!;
          this.shardTrail[s] = this.shardTrail[last]!;
          const colors = this.shards.instanceColor!;
          (colors.array as Float32Array).copyWithin(s * 3, last * 3, last * 3 + 3);
          colors.needsUpdate = true;
        }
        continue;
      }
      this.shardLife[s] = life;
      const x = (this.shardPos[s * 3] = this.shardPos[s * 3]! + this.shardVel[s * 3]! * dt);
      const y = (this.shardPos[s * 3 + 1] = this.shardPos[s * 3 + 1]! + this.shardVel[s * 3 + 1]! * dt);
      const z = (this.shardPos[s * 3 + 2] = this.shardPos[s * 3 + 2]! + this.shardVel[s * 3 + 2]! * dt);
      const angle = (this.shardAngle[s] = this.shardAngle[s]! + this.shardSpin[s]! * dt);
      // The hot pieces leave a short glowing trail.
      if (this.shardTrail[s]! > 0) {
        this.shardTrail[s] = this.shardTrail[s]! - dt;
        if (this.rng.chance(dt * 34)) {
          const size = this.shardSize[s * 3]! * 1.5;
          this.spawn(origin.x + x, origin.y + y, origin.z + z, this.shardVel[s * 3]! * 0.25, this.shardVel[s * 3 + 1]! * 0.25, this.shardVel[s * 3 + 2]! * 0.25, 0.55, size, size * 0.8, 1, 0.5, 0.16);
        }
      }
      // Pieces shrink away at the end instead of popping out.
      const fade = Math.min(1, life / 0.7);
      this.quat.setFromAxisAngle(this.tmp.set(this.shardAxis[s * 3]!, this.shardAxis[s * 3 + 1]!, this.shardAxis[s * 3 + 2]!), angle);
      this.matrix.compose(this.tmp2.set(x, y, z), this.quat, this.tmp3.set(this.shardSize[s * 3]! * fade, this.shardSize[s * 3 + 1]! * fade, this.shardSize[s * 3 + 2]! * fade));
      this.shards.setMatrixAt(s, this.matrix);
      s++;
    }
    if (this.shardCount === 0) origin.copy(camera.position);
    this.shards.position.copy(origin);
    this.shards.count = this.shardCount;
    this.shards.visible = this.shardCount > 0;
    if (this.shardCount > 0) this.shards.instanceMatrix.needsUpdate = true;

    // --- Dust ---------------------------------------------------------------
    const cam = camera.position;
    const u = this.dust.material.uniforms;
    const span = DUST_HALF * 2;
    (u.uOffset!.value as Vector3).set(((cam.x % span) + span) % span, ((cam.y % span) + span) % span, ((cam.z % span) + span) % span);
    this.dust.position.copy(cam);
    const speed = shipVelocity.length();
    // Streak = distance travelled in ~1/25 s, capped so cruise doesn't smear the screen.
    const streak = Math.min(speed * 0.04, 70 + cruise * 60);
    const streakVec = u.uStreak!.value as Vector3;
    if (speed > 1) streakVec.copy(shipVelocity).multiplyScalar(-streak / speed);
    else streakVec.set(0, 0, 0);
    u.uAlpha!.value = Math.min(0.75, 0.12 + speed / 900) + cruise * 0.25;
  }

  /** How much is in flight right now (for tests and the debug overlay). */
  get counts(): { particles: number; shards: number; flares: number } {
    let flares = 0;
    for (const f of this.flares) if (f.life > 0) flares++;
    return { particles: this.alive, shards: this.shardCount, flares };
  }

  dispose(): void {
    for (const f of this.flares) f.sprite.material.dispose();
    this.shock.dispose();
    this.ground.geometry.dispose();
    this.ground.material.dispose();
    this.shards.geometry.dispose();
    this.shards.material.dispose();
    this.points.geometry.dispose();
    this.points.material.dispose();
    this.dust.geometry.dispose();
    this.dust.material.dispose();
  }
}
