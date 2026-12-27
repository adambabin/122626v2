import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
  type PerspectiveCamera,
  type Texture,
} from 'three';
import type { Baker } from '../engine/bake';
import { EQUIRECT_GLSL, NOISE_GLSL } from '../engine/glsl';
import { Rng } from '../engine/rng';

const SKY_RADIUS = 4_000_000;

const SKY_BAKE = /* glsl */ `
${NOISE_GLSL}
${EQUIRECT_GLSL}
void main() {
  vec3 d = uvToDir(vUv);
  vec3 pole = normalize(vec3(0.28, 0.86, 0.42));
  float lat = dot(d, pole);
  float band = exp(-lat * lat * 16.0);
  float cloud = fbm(d * 3.1 + 5.0, 6) * 0.5 + 0.5;
  float fine = fbm(d * 11.0 + 2.0, 5) * 0.5 + 0.5;
  float lanes = smoothstep(0.42, 0.72, fbm(d * 5.3 + vec3(20.0, 3.0, 8.0), 6) * 0.5 + 0.5);
  float glow = band * (0.25 + 1.1 * cloud * fine);
  glow *= 1.0 - 0.8 * lanes * band;
  float warmth = smoothstep(-0.25, 0.5, fbm(d * 1.9 + 40.0, 4));
  vec3 col = mix(vec3(0.5, 0.66, 1.0), vec3(1.0, 0.84, 0.66), warmth) * glow * 0.085;
  // Core bulge of the galaxy.
  float bulge = exp(-pow(distance(d, normalize(vec3(-0.75, -0.2, 0.62))) * 2.4, 2.0));
  col += vec3(1.0, 0.82, 0.6) * bulge * (0.06 + 0.1 * cloud) * (1.0 - 0.7 * lanes);
  // Faint emission nebulae.
  float neb = smoothstep(0.58, 0.92, fbm(d * 2.3 + 80.0, 6) * 0.5 + 0.5);
  col += vec3(0.55, 0.1, 0.22) * neb * 0.07 * (0.35 + band);
  float neb2 = smoothstep(0.6, 0.95, fbm(d * 1.6 + 130.0, 6) * 0.5 + 0.5);
  col += vec3(0.06, 0.2, 0.42) * neb2 * 0.08;
  outColor = vec4(sqrt(max(col, 0.0)), 1.0);
}
`;

/** Black-body-ish star tints from cool red to hot blue. */
const STAR_TINTS = [0xffb478, 0xffd2a1, 0xfff0dc, 0xffffff, 0xdfe8ff, 0xb4ccff, 0x9bb8ff];

/**
 * Everything "infinitely far away": the galaxy backdrop, thousands of crisp
 * stars and a few bright distant suns. The whole group is re-centred on the
 * camera every frame so it never shows parallax.
 */
export class Sky {
  readonly group = new Group();
  private readonly starMaterial: ShaderMaterial;
  private readonly disposables: { dispose(): void }[] = [];

  constructor(baker: Baker, flare: Texture, starCount: number, pixelRatio: number) {
    const backdrop = baker.bake(SKY_BAKE, {}, { width: 2048, height: 1024 });
    const skyMaterial = new ShaderMaterial({
      uniforms: { uMap: { value: backdrop } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(uMap, vUv).rgb;
          gl_FragColor = vec4(c * c, 1.0);
          #include <colorspace_fragment>
        }`,
      side: BackSide,
      depthTest: false,
      depthWrite: false,
    });
    const dome = new Mesh(new SphereGeometry(SKY_RADIUS, 48, 24), skyMaterial);
    dome.renderOrder = -30;
    dome.frustumCulled = false;
    this.group.add(dome);
    this.disposables.push(dome.geometry, skyMaterial);

    // --- Stars -----------------------------------------------------------
    const rng = new Rng(18);
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const sizes = new Float32Array(starCount);
    const pole = new Vector3(0.28, 0.86, 0.42).normalize();
    const dir = new Vector3();
    const tint = new Color();
    for (let i = 0; i < starCount; i++) {
      // Rejection-sample so ~half the stars crowd the galactic plane.
      for (let tries = 0; tries < 8; tries++) {
        const z = rng.range(-1, 1);
        const a = rng.range(0, Math.PI * 2);
        const r = Math.sqrt(1 - z * z);
        dir.set(r * Math.cos(a), z, r * Math.sin(a));
        const lat = dir.dot(pole);
        if (rng.next() < 0.3 + 0.7 * Math.exp(-lat * lat * 9)) break;
      }
      positions[i * 3] = dir.x * SKY_RADIUS * 0.98;
      positions[i * 3 + 1] = dir.y * SKY_RADIUS * 0.98;
      positions[i * 3 + 2] = dir.z * SKY_RADIUS * 0.98;
      // Magnitude distribution: many faint stars, very few bright ones.
      const m = Math.pow(rng.next(), 5.5);
      sizes[i] = 1.1 + m * 2.6;
      const brightness = 0.28 + 0.72 * Math.pow(rng.next(), 2.2) + m * 0.6;
      tint.setHex(rng.pick(STAR_TINTS));
      colors[i * 3] = tint.r * brightness;
      colors[i * 3 + 1] = tint.g * brightness;
      colors[i * 3 + 2] = tint.b * brightness;
    }
    const starGeometry = new BufferGeometry();
    starGeometry.setAttribute('position', new BufferAttribute(positions, 3));
    starGeometry.setAttribute('aColor', new BufferAttribute(colors, 3));
    starGeometry.setAttribute('aSize', new BufferAttribute(sizes, 1));
    this.starMaterial = new ShaderMaterial({
      uniforms: { uPixelRatio: { value: pixelRatio } },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        uniform float uPixelRatio;
        varying vec3 vColor;
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          float size = aSize * uPixelRatio;
          // Never let a star shrink below ~1.4px: dim it instead, so stars
          // stay steady rather than shimmering as the camera turns.
          float clamped = max(size, 1.4);
          vColor = aColor * (size * size) / (clamped * clamped);
          gl_PointSize = clamped;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.08, d);
          gl_FragColor = vec4(vColor * a, 1.0);
        }`,
      blending: AdditiveBlending,
      transparent: false,
      depthTest: false,
      depthWrite: false,
    });
    const stars = new Points(starGeometry, this.starMaterial);
    stars.renderOrder = -20;
    stars.frustumCulled = false;
    this.group.add(stars);
    this.disposables.push(starGeometry, this.starMaterial);

    // --- Bright distant suns --------------------------------------------
    const suns: [Vector3, number, number][] = [
      [new Vector3(0.62, 0.3, -0.72), 0x9fc2ff, 1],
      [new Vector3(-0.8, 0.45, 0.4), 0xffc08a, 0.75],
      [new Vector3(0.1, -0.7, 0.7), 0xfff3e0, 0.6],
      [new Vector3(-0.35, -0.25, -0.9), 0xff9a7a, 0.5],
      [new Vector3(0.9, -0.3, 0.3), 0xcfe0ff, 0.55],
    ];
    for (const [direction, color, scale] of suns) {
      const material = new SpriteMaterial({
        map: flare,
        color,
        blending: AdditiveBlending,
        transparent: false,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
      const sprite = new Sprite(material);
      sprite.position.copy(direction).normalize().multiplyScalar(SKY_RADIUS * 0.96);
      sprite.scale.setScalar(SKY_RADIUS * 0.085 * scale);
      sprite.renderOrder = -10;
      this.group.add(sprite);
      this.disposables.push(material);
    }
  }

  setPixelRatio(ratio: number): void {
    this.starMaterial.uniforms.uPixelRatio!.value = ratio;
  }

  /**
   * Turns the whole sky for another system: the same stars seen from somewhere
   * else, so the bright ones and the band of the galaxy are not where they were.
   */
  setSystem(index: number): void {
    this.group.rotation.set(index * 1.1, index * 2.3, index * 0.7);
  }

  update(camera: PerspectiveCamera): void {
    this.group.position.copy(camera.position);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
