import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  LineSegments,
  Points,
  ShaderMaterial,
  Vector3,
  type PerspectiveCamera,
  type Scene,
  type Texture,
} from 'three';
import { Rng } from '../engine/rng';

const MAX_PARTICLES = 640;
const DUST_HALF = 140;

/**
 * Pooled visual effects: explosion/spark particles and the space-dust
 * streaks that give a sense of speed. Everything lives in two draw calls and
 * allocates nothing per frame.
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

  dispose(): void {
    this.points.geometry.dispose();
    this.points.material.dispose();
    this.dust.geometry.dispose();
    this.dust.material.dispose();
  }
}
