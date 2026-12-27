import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Texture,
} from 'three';
import { panelTexture } from '../engine/textures';
import type { ShipConfig } from './parts';
import { buildShipGeometry, type ShipGeometry } from './shipgeo';

/** Materials and textures shared by every ship in the game. */
export class ShipAssets {
  readonly panel: Texture;
  readonly hull: MeshStandardMaterial;
  readonly glass: MeshStandardMaterial;
  readonly lights: MeshBasicMaterial;
  /** Quillid shell: no plating lines, a dull organic sheen. */
  readonly chitin: MeshStandardMaterial;
  /** Nacre crystal: hard facets, glossy, faintly lit from within. */
  readonly crystal: MeshStandardMaterial;

  /**
   * @param environment what the metal reflects (see buildEnvironment); omit for plain lit surfaces
   * @param panel hull plating texture; drawn here unless one is supplied (tests have no canvas)
   */
  constructor(
    readonly glow: Texture,
    environment: Texture | null = null,
    panel: Texture | null = null,
  ) {
    this.panel = panel ?? panelTexture();
    this.hull = new MeshStandardMaterial({ vertexColors: true, map: this.panel, metalness: 0.5, roughness: 0.46, envMap: environment });
    this.glass = new MeshStandardMaterial({ color: 0x0b1622, metalness: 0.4, roughness: 0.05, emissive: 0x050d16, envMap: environment });
    this.lights = new MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: DoubleSide });
    this.chitin = new MeshStandardMaterial({ vertexColors: true, metalness: 0.25, roughness: 0.58, envMap: environment });
    this.crystal = new MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.15,
      roughness: 0.1,
      flatShading: true,
      emissive: 0x2a2f4a,
      emissiveIntensity: 0.55,
      envMap: environment,
    });
  }

  /**
   * Turns the reflected sky so its sun lines up with the real one.
   * @param toSun unit vector from the viewer's neighbourhood to the sun
   * @param sunlight 0 in a planet's shadow, 1 in full sun
   */
  setSun(toSun: Vector3, sunlight: number): void {
    const turn = Math.atan2(-toSun.z, toSun.x);
    this.hull.envMapRotation.y = turn;
    this.glass.envMapRotation.y = turn;
    const strength = 0.2 + 0.8 * sunlight;
    this.hull.envMapIntensity = strength;
    this.glass.envMapIntensity = strength * 1.3;
    this.chitin.envMapRotation.y = turn;
    this.crystal.envMapRotation.y = turn;
    this.chitin.envMapIntensity = strength * 0.7;
    this.crystal.envMapIntensity = strength * 1.6;
  }

  dispose(): void {
    this.panel.dispose();
    this.hull.dispose();
    this.glass.dispose();
    this.lights.dispose();
    this.chitin.dispose();
    this.crystal.dispose();
  }
}

const PLUME_VERT = /* glsl */ `
attribute float aT;
attribute float aOrigin;
uniform float uLength;
varying float vT;
varying vec3 vN;
varying vec3 vV;
void main() {
  vT = aT;
  vec3 p = position;
  p.z = aOrigin + (position.z - aOrigin) * uLength;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vN = normalMatrix * normal;
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

const PLUME_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uPower;
uniform float uTime;
varying float vT;
varying vec3 vN;
varying vec3 vV;
void main() {
  // Facing-ratio weighting fakes a volumetric core from a hollow cone.
  float facing = abs(dot(normalize(vN), normalize(vV)));
  float fall = pow(1.0 - vT, 1.7);
  float flicker = 0.9 + 0.1 * sin(uTime * 61.0 + vT * 23.0);
  vec3 col = mix(vec3(1.0), uColor, smoothstep(0.0, 0.3, vT)) * fall * (0.2 + 0.8 * facing * facing) * uPower * flicker;
  gl_FragColor = vec4(col, 1.0);
}
`;

function buildPlume(geo: ShipGeometry): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const ts: number[] = [];
  const origins: number[] = [];
  const segments = 10;
  const stops = [
    { t: 0, r: 0.92 },
    { t: 0.3, r: 0.62 },
    { t: 1, r: 0.06 },
  ];
  for (const nozzle of geo.nozzles) {
    const length = nozzle.radius * 7;
    for (let s = 0; s < stops.length - 1; s++) {
      const a = stops[s]!;
      const b = stops[s + 1]!;
      for (let i = 0; i < segments; i++) {
        const a0 = (i / segments) * Math.PI * 2;
        const a1 = ((i + 1) / segments) * Math.PI * 2;
        const quad = [
          [a0, a],
          [a1, a],
          [a1, b],
          [a0, a],
          [a1, b],
          [a0, b],
        ] as const;
        for (const [angle, stop] of quad) {
          const c = Math.cos(angle);
          const sn = Math.sin(angle);
          positions.push(nozzle.pos.x + c * nozzle.radius * stop.r, nozzle.pos.y + sn * nozzle.radius * stop.r, nozzle.pos.z + stop.t * length);
          normals.push(c, sn, 0.15);
          ts.push(stop.t);
          origins.push(nozzle.pos.z);
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute('aT', new BufferAttribute(new Float32Array(ts), 1));
  geometry.setAttribute('aOrigin', new BufferAttribute(new Float32Array(origins), 1));
  return geometry;
}

export interface ShipModelOptions {
  /** One shared engine glow instead of one per nozzle (for NPCs). */
  singleGlow?: boolean;
  /** Hull material, if not the standard plated metal. */
  hull?: MeshStandardMaterial;
  /** False for ships that drive without an exhaust (they keep the glow). */
  plume?: boolean;
  /** The geometry belongs to a shared cache: leave it alone on dispose. */
  shared?: boolean;
}

/** A hull that was modelled elsewhere, with the colour its drive glows. */
export interface PrebuiltShip {
  geo: ShipGeometry;
  glow: number;
}

/** A renderable ship assembled from a ShipConfig. */
export class ShipModel {
  /** Place this in the world (position + orientation). */
  readonly group = new Group();
  /** Child transform for cosmetic banking so physics stays untouched. */
  readonly visual = new Group();
  geo!: ShipGeometry;
  private hull!: Mesh;
  private glass: Mesh | null = null;
  private lights!: Mesh;
  private plume!: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly plumeMaterial: ShaderMaterial;
  private readonly glowMaterial: SpriteMaterial;
  private glows: Sprite[] = [];
  private readonly glowColor = new Color();

  constructor(
    private readonly assets: ShipAssets,
    source: ShipConfig | PrebuiltShip,
    private readonly options: ShipModelOptions = {},
  ) {
    this.group.add(this.visual);
    this.plumeMaterial = new ShaderMaterial({
      uniforms: { uColor: { value: new Color() }, uPower: { value: 0 }, uLength: { value: 1 }, uTime: { value: 0 } },
      vertexShader: PLUME_VERT,
      fragmentShader: PLUME_FRAG,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    this.glowMaterial = new SpriteMaterial({
      map: assets.glow,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    if ('geo' in source) this.assemble(source.geo, source.glow);
    else this.setConfig(source);
  }

  /** Rebuilds all geometry for a new configuration (shipyard edits). */
  setConfig(config: ShipConfig): void {
    this.assemble(buildShipGeometry(config), config.glow);
  }

  private assemble(geo: ShipGeometry, glow: number): void {
    this.clear();
    this.geo = geo;
    this.hull = new Mesh(geo.hull, this.options.hull ?? this.assets.hull);
    this.visual.add(this.hull);
    if (geo.glass) {
      this.glass = new Mesh(geo.glass, this.assets.glass);
      this.visual.add(this.glass);
    }
    this.lights = new Mesh(geo.lights, this.assets.lights);
    this.visual.add(this.lights);

    this.glowColor.setHex(glow);
    (this.plumeMaterial.uniforms.uColor!.value as Color).copy(this.glowColor);
    this.glowMaterial.color.copy(this.glowColor);
    this.plume = new Mesh(buildPlume(geo), this.plumeMaterial);
    this.plume.frustumCulled = false;
    this.plume.visible = this.options.plume !== false;
    this.visual.add(this.plume);

    if (this.options.singleGlow) {
      const center = new Vector3();
      let radius = 0;
      for (const n of geo.nozzles) {
        center.add(n.pos);
        radius += n.radius;
      }
      center.multiplyScalar(1 / Math.max(1, geo.nozzles.length));
      this.addGlow(center, radius);
    } else {
      for (const n of geo.nozzles) this.addGlow(n.pos, n.radius);
    }
  }

  private addGlow(position: Vector3, radius: number): void {
    const sprite = new Sprite(this.glowMaterial);
    sprite.position.copy(position);
    sprite.userData.radius = radius;
    this.visual.add(sprite);
    this.glows.push(sprite);
  }

  /**
   * @param power 0 (idle) … 1 (full thrust) … ~1.8 (boost / cruise)
   */
  setThrust(power: number, time: number): void {
    const u = this.plumeMaterial.uniforms;
    u.uPower!.value = 0.25 + power * 0.9;
    u.uLength!.value = 0.25 + power * 0.85;
    u.uTime!.value = time;
    const scale = 2.4 + power * 2.6;
    for (const sprite of this.glows) sprite.scale.setScalar((sprite.userData.radius as number) * scale);
    this.glowMaterial.opacity = 0.35 + Math.min(1, power) * 0.5;
  }

  /** Hide the exterior while the camera sits in the cockpit. */
  setExteriorVisible(visible: boolean): void {
    this.visual.visible = visible;
  }

  private clear(): void {
    if (!this.geo) return;
    this.visual.clear();
    if (!this.options.shared) {
      this.geo.hull.dispose();
      this.geo.glass?.dispose();
      this.geo.lights.dispose();
    }
    this.plume.geometry.dispose();
    this.glows = [];
    this.glass = null;
  }

  dispose(): void {
    this.clear();
    this.plumeMaterial.dispose();
    this.glowMaterial.dispose();
  }
}
