import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  Points,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  type Texture,
} from 'three';
import type { Baker } from '../engine/bake';
import { Rng } from '../engine/rng';
import { detailTexture, ringTexture } from '../engine/textures';
import { segmentBlocked, SPHERES, type Sphere } from './bodies';
import { BODIES, bodyPosition, starAt, starOf, starPosition, Surface, type BodyDef, type StarDef } from './data';
import { ATMO_FRAG, PLANET_BAKE, PLANET_FRAG, PLANET_VERT, RING_FRAG, RING_VERT } from './planetBake';
import { horizonAngle, STORM, StormLights, surfaceUv } from './storms';

const DEG = Math.PI / 180;
const SUN_COLOR = new Color(1.85, 1.78, 1.68);

function linear(hex: number): Color {
  return new Color(hex); // Color() converts sRGB hex to linear working space.
}

/** Runtime view of one planet or moon. */
class Planet {
  readonly group = new Group();
  readonly mesh: Mesh<SphereGeometry, ShaderMaterial>;
  readonly material: ShaderMaterial;
  private readonly atmoMaterial: ShaderMaterial | null = null;
  private readonly ringMaterial: ShaderMaterial | null = null;
  private readonly ringNormalWorld = new Vector3(0, 1, 0);
  private readonly axisWorld = new Vector3(0, 1, 0);
  private readonly sunDirWorld = new Vector3();
  private cloudShift = 0;
  /** Lightning in the cloud tops, on worlds that have weather for it. */
  readonly storm: StormLights | null = null;
  private readonly below = new Vector3();
  private readonly spot = { u: 0, v: 0 };
  /** World size of one texel of the surface map at the equator. */
  private readonly texelSize: number;
  readonly sphere: Sphere | undefined;
  /** The star it circles. */
  readonly star: StarDef;
  /** Average sunlit colour, used when the body is only a dot in the sky. */
  readonly tint = new Color();

  constructor(
    readonly def: BodyDef,
    map: Texture,
    emis: Texture | null,
    clouds: Texture | null,
    private readonly lowGeo: SphereGeometry,
    private readonly highGeo: SphereGeometry,
    noise: Texture,
    /** The dearer touches: cloud shadows, a second cloud deck, towns picked out at night. */
    extras: boolean,
  ) {
    const position = bodyPosition(def.id);
    this.star = starOf(def);
    this.sphere = SPHERES.find((sphere) => sphere.id === def.id);
    this.group.position.copy(position);
    this.group.rotation.z = def.tilt * DEG;
    this.sunDirWorld.subVectors(starPosition(this.star), position).normalize();
    // Each world is lit by its own star, in that star's colour.
    const sunColor = SUN_COLOR.clone().multiply(new Color().fromArray(this.star.tint));
    this.axisWorld.applyAxisAngle(new Vector3(0, 0, 1), def.tilt * DEG);

    const defines: Record<string, string> = {};
    const rocky = def.bump > 0;
    const width = (map.image as { width: number }).width;
    this.texelSize = (2 * Math.PI * def.radius) / width;
    const uniforms: ShaderMaterial['uniforms'] = {
      uMap: { value: map },
      uSunDir: { value: new Vector3(0, 0, 1) },
      uSunColor: { value: sunColor },
      uAtmoColor: { value: linear(def.atmosphere?.color ?? 0) },
      uAtmo: { value: def.atmosphere?.strength ?? 0 },
      uBump: { value: def.bump * 0.55 },
      uTexel: { value: new Vector2(1 / (map.image as { width: number }).width, 1 / (map.image as { height: number }).height) },
      uAxis: { value: new Vector3(0, 1, 0) },
      uNoise: { value: noise },
      // The noise tile is sized against the map's own texels (its coarsest
      // cells span two or three), broader and gentler on cloud-top worlds.
      uNoiseScale: { value: new Vector2(width / (rocky ? 22 : 48), width / (rocky ? 44 : 96)) },
      uDetail: { value: 0 },
      uDetailWarp: { value: rocky ? 0.9 : 0.6 },
      uDetailGrain: { value: rocky ? 0.34 : 0.1 },
    };
    if (def.bump > 0) defines.USE_BUMP = '';
    if (extras) defines.PLANET_EXTRAS = '';
    const sky: Record<string, string> = {};
    if (def.aurora) {
      defines.USE_AURORA = '';
      sky.USE_AURORA = '';
      const centre = Math.sin(def.aurora.latitude * DEG);
      // How fast the curtain falls away either side of the oval: half its width, as a difference in the sine of latitude.
      const half = Math.sin(Math.min(89, def.aurora.latitude + def.aurora.width / 2) * DEG) - centre;
      uniforms.uAuroraColor = { value: linear(def.aurora.color) };
      uniforms.uAuroraFringe = { value: linear(def.aurora.fringe) };
      uniforms.uAurora = { value: new Vector3(centre, half, def.aurora.strength) };
      uniforms.uTime = { value: def.seed };
    }
    if (def.storms) {
      defines.USE_STORM = '';
      this.storm = new StormLights(def.storms.rate, new Rng(def.seed * 31 + 7));
      uniforms.uFlash = { value: this.storm.flashes };
      uniforms.uFlashColor = { value: linear(def.storms.color).multiplyScalar(1.6) };
    }
    if (clouds && def.clouds) {
      defines.USE_CLOUDS = '';
      uniforms.uClouds = { value: clouds };
      uniforms.uCloudShift = { value: 0 };
      uniforms.uCloudColor = { value: linear(def.clouds.color) };
    }
    if (emis && def.emissive) {
      defines.USE_EMIS = '';
      uniforms.uEmis = { value: emis };
      uniforms.uEmisColor = { value: linear(def.emissive.color) };
      uniforms.uEmisNight = { value: def.emissive.nightOnly ? 1 : 0 };
      uniforms.uEmisStrength = { value: def.emissive.strength };
    }
    if (def.specular > 0) {
      defines.USE_SPEC = '';
      uniforms.uSpec = { value: def.specular };
    }

    let ringTex: Texture | null = null;
    if (def.rings) {
      ringTex = ringTexture(def.rings.seed, def.rings.color, def.rings.opacity);
      defines.RING_SHADOW = '';
      uniforms.uRingTex = { value: ringTex };
      uniforms.uRingNormal = { value: new Vector3(0, 1, 0) };
      uniforms.uCenter = { value: new Vector3() };
      uniforms.uRingRange = { value: new Vector2(def.rings.inner, def.rings.outer) };
    }

    this.material = new ShaderMaterial({ uniforms, defines, vertexShader: PLANET_VERT, fragmentShader: PLANET_FRAG });
    this.mesh = new Mesh(lowGeo, this.material);
    this.mesh.scale.setScalar(def.radius);
    this.group.add(this.mesh);

    if (def.atmosphere) {
      const shell = 1 + def.atmosphere.height;
      this.atmoMaterial = new ShaderMaterial({
        uniforms: {
          uSunDir: uniforms.uSunDir!,
          uColor: { value: linear(def.atmosphere.color) },
          uStrength: { value: def.atmosphere.strength * 1.5 },
          uCosLimb: { value: Math.sqrt(1 - 1 / (shell * shell)) },
          ...(def.aurora
            ? { uAuroraColor: uniforms.uAuroraColor!, uAuroraFringe: uniforms.uAuroraFringe!, uAurora: uniforms.uAurora!, uAxis: uniforms.uAxis!, uNoise: uniforms.uNoise!, uTime: uniforms.uTime! }
            : {}),
        },
        defines: sky,
        vertexShader: PLANET_VERT,
        fragmentShader: ATMO_FRAG,
        side: BackSide,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      });
      const halo = new Mesh(highGeo, this.atmoMaterial);
      halo.scale.setScalar(def.radius * shell);
      halo.renderOrder = 1;
      this.group.add(halo);
    }

    if (def.rings && ringTex) {
      this.ringMaterial = new ShaderMaterial({
        uniforms: {
          uTex: { value: ringTex },
          uRange: { value: new Vector2(def.rings.inner, def.rings.outer) },
          uSunDir: uniforms.uSunDir!,
          uSunColor: { value: sunColor },
          uCenter: uniforms.uCenter!,
          uNormal: uniforms.uRingNormal!,
          uPlanetR: { value: def.radius },
        },
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
      });
      const ring = new Mesh(new RingGeometry(def.rings.inner, def.rings.outer, 160, 1), this.ringMaterial);
      ring.rotation.x = -Math.PI / 2;
      ring.renderOrder = 2;
      this.group.add(ring);
      this.ringNormalWorld.set(0, 1, 0).applyAxisAngle(new Vector3(0, 0, 1), def.tilt * DEG);
    }

    // Representative colour for the far-away "dot" rendering.
    const c0 = linear(def.palette[0]);
    const c1 = linear(def.palette[1]);
    this.tint.copy(c0).lerp(c1, 0.5);
    if (def.surface === Surface.Terra) this.tint.lerp(new Color(1, 1, 1), 0.35);
  }

  update(dt: number, camera: PerspectiveCamera, viewHeight: number): void {
    const def = this.def;
    this.mesh.rotation.y += def.spin * dt;
    const u = this.material.uniforms;
    (u.uSunDir!.value as Vector3).copy(this.sunDirWorld).transformDirection(camera.matrixWorldInverse);
    (u.uAxis!.value as Vector3).copy(this.axisWorld).transformDirection(camera.matrixWorldInverse);
    if (def.clouds) {
      this.cloudShift = (this.cloudShift + def.clouds.speed * dt) % 1;
      u.uCloudShift!.value = this.cloudShift;
    }
    if (def.aurora) u.uTime!.value = ((u.uTime!.value as number) + dt) % 4000;
    if (def.rings) {
      (u.uCenter!.value as Vector3).copy(this.group.position).applyMatrix4(camera.matrixWorldInverse);
      (u.uRingNormal!.value as Vector3).copy(this.ringNormalWorld).transformDirection(camera.matrixWorldInverse);
    }
    // Swap in the dense sphere only when the limb would otherwise look faceted.
    const distance = camera.position.distanceTo(this.group.position);
    const pixels = (def.radius / Math.max(distance, 1)) * viewHeight;
    const wanted = pixels > 90 ? this.highGeo : this.lowGeo;
    if (this.mesh.geometry !== wanted) this.mesh.geometry = wanted;
    // Fine detail fades in once a texel of the baked map would cover more
    // than a pixel or so at the nearest point of the surface.
    const altitude = Math.max(distance - def.radius, def.radius * 0.02);
    const texelPixels = (this.texelSize / altitude) * viewHeight;
    u.uDetail!.value = Math.min(1, Math.max(0, (texelPixels - 0.8) / 2.2));
    if (this.storm) {
      const near = distance - def.radius < def.radius * STORM.reach;
      if (near || this.storm.lit) {
        // Strikes land on the part of the globe below the camera, wherever the planet has turned to.
        surfaceUv((this.mesh as Object3D).worldToLocal(this.below.copy(camera.position)).normalize(), this.spot);
        this.storm.update(dt, this.spot.u, this.spot.v, horizonAngle(def.radius, distance), near);
      }
    }
  }

  dispose(): void {
    this.material.dispose();
    this.atmoMaterial?.dispose();
    this.ringMaterial?.dispose();
  }
}

function seedVector(seed: number): Vector3 {
  return new Vector3((seed * 12.9898) % 97, (seed * 78.233) % 89, (seed * 37.719) % 83);
}

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/**
 * All planets and moons. Bakes their textures at load, then keeps per-frame
 * work to a few uniform updates per body.
 */
export class Planets {
  readonly planets: Planet[] = [];
  private readonly lowGeo = new SphereGeometry(1, 48, 28);
  private readonly highGeo = new SphereGeometry(1, 144, 80);
  private readonly noise = detailTexture();
  private dots: Points<BufferGeometry, ShaderMaterial> | null = null;
  private dotFade = new Float32Array(0);
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();

  /** @param extras the dearer touches (cloud shadows, a second cloud deck, towns at night); off on the lowest quality */
  constructor(
    private readonly scene: Scene,
    private readonly extras = true,
  ) {}

  /** The stars whose worlds have been made. The rest are made the first time a ship goes there. */
  readonly built = new Set<string>();

  /**
   * Bakes one body per frame so the loading screen stays responsive. Called
   * once for each system: the one the pilot starts in while loading, the other
   * in the moment of a first jump.
   */
  async build(
    baker: Baker,
    textureSize: number,
    pixelRatio: number,
    onProgress: (done: number, total: number) => void,
    defs: readonly BodyDef[] = BODIES,
  ): Promise<void> {
    let done = 0;
    for (const def of defs) {
      const width = def.small ? Math.max(512, textureSize / 2) : textureSize;
      const height = width / 2;
      const base = {
        uType: { value: def.surface as number },
        uSeed: { value: seedVector(def.seed) },
        uC0: { value: linear(def.palette[0]) },
        uC1: { value: linear(def.palette[1]) },
        uC2: { value: linear(def.palette[2]) },
        uC3: { value: linear(def.palette[3]) },
        uP: { value: def.params },
        uCover: { value: def.clouds?.cover ?? 0 },
      };
      const map = baker.bake(PLANET_BAKE, { ...base, uMode: { value: 0 } }, { width, height, anisotropy: 4 });
      const emis = def.emissive ? baker.bake(PLANET_BAKE, { ...base, uMode: { value: 1 } }, { width: width / 2, height: height / 2 }) : null;
      const clouds = def.clouds ? baker.bake(PLANET_BAKE, { ...base, uMode: { value: 2 } }, { width, height }) : null;
      const planet = new Planet(def, map, emis, clouds, this.lowGeo, this.highGeo, this.noise, this.extras);
      this.planets.push(planet);
      this.scene.add(planet.group);
      onProgress(++done, defs.length);
      await nextFrame();
    }
    for (const def of defs) this.built.add(starOf(def).id);
    this.buildDots(pixelRatio);
  }

  /** Distant planets are sub-pixel; draw each as a steady star-like dot instead. */
  private buildDots(pixelRatio: number): void {
    if (this.dots) {
      this.scene.remove(this.dots);
      this.dots.geometry.dispose();
      this.dots.material.dispose();
    }
    const count = this.planets.length;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    this.dotFade = new Float32Array(count);
    this.planets.forEach((planet, i) => {
      planet.group.position.toArray(positions, i * 3);
      planet.tint.toArray(colors, i * 3);
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new BufferAttribute(colors, 3));
    geometry.setAttribute('aFade', new BufferAttribute(this.dotFade, 1));
    const material = new ShaderMaterial({
      uniforms: { uPixelRatio: { value: pixelRatio } },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aFade;
        uniform float uPixelRatio;
        varying vec3 vColor;
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = 3.2 * uPixelRatio;
          vColor = aColor * aFade;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          float a = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5));
          gl_FragColor = vec4(vColor * a, 1.0);
        }`,
      blending: AdditiveBlending,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.dots = new Points(geometry, material);
    this.dots.frustumCulled = false;
    this.dots.renderOrder = 5;
    this.scene.add(this.dots);
  }

  setPixelRatio(ratio: number): void {
    if (this.dots) this.dots.material.uniforms.uPixelRatio!.value = ratio;
  }

  update(dt: number, camera: PerspectiveCamera, viewportHeight: number): void {
    // Screen pixels per world unit at distance 1 (half-height basis).
    const viewHeight = (viewportHeight * 0.5) / Math.tan((camera.fov * DEG) / 2);
    const cam = camera.position;
    const here = starAt(cam);
    for (let i = 0; i < this.planets.length; i++) {
      const planet = this.planets[i]!;
      // The other system's worlds are out of sight and out of mind.
      planet.group.visible = planet.star === here;
      if (!planet.group.visible) {
        this.dotFade[i] = 0;
        continue;
      }
      planet.update(dt, camera, viewHeight);
      const center = planet.group.position;
      const distance = cam.distanceTo(center);
      const pixels = (planet.def.radius / Math.max(distance, 1)) * viewHeight;
      let fade = pixels < 1.2 ? 1 : Math.max(0, 1 - (pixels - 1.2) / 1.5);
      if (fade > 0) {
        // Phase: fully lit when the sun is behind the viewer.
        const toViewer = this.tmp.subVectors(cam, center).normalize();
        const toSun = this.tmp2.subVectors(starPosition(planet.star), center).normalize();
        const phase = 0.5 + 0.5 * toViewer.dot(toSun);
        fade *= 0.25 + 0.75 * phase;
        // Larger bodies read brighter even when unresolved.
        fade *= Math.min(1.6, 0.5 + pixels);
        if (segmentBlocked(cam, center, planet.sphere)) fade = 0;
      }
      this.dotFade[i] = fade;
    }
    if (this.dots) (this.dots.geometry.getAttribute('aFade') as BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    for (const p of this.planets) p.dispose();
    this.lowGeo.dispose();
    this.highGeo.dispose();
    this.dots?.geometry.dispose();
    this.dots?.material.dispose();
  }
}
