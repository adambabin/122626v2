import {
  AdditiveBlending,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  Quaternion,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
  type Scene,
} from 'three';
import { Builder, box, DARK, plain, STEEL } from '../ship/shipgeo';
import type { ShipAssets } from '../ship/shipmesh';
import { JUMP } from '../systems/jump';
import { gateById, GATES, starById, type GateDef, type StarDef } from './data';

/**
 * The jump gates: a ring of dark metal a third of a kilometre across with a
 * skin of light stretched over the opening, the colour of the star on the far
 * side. One stands at the edge of each system. Flying through is all it takes.
 */

const FRAME = new Color(0x4a4f58);
const PLATE = new Color(0x8f949c);
const RED = new Color(1, 0.15, 0.1);

const HORIZON_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Two sets of slow spiral arms turning against each other, ripples running
// out to a bright rim, and a pale heart. Added to what is behind it, so the
// stars show through the dark of it.
const HORIZON_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float a = atan(p.y, p.x);
  float arms = (sin(a * 3.0 + r * 9.0 - uTime * 1.1) * 0.5 + 0.5) * (sin(a * 5.0 - r * 13.0 + uTime * 0.7) * 0.5 + 0.5);
  float ripples = sin(r * 34.0 - uTime * 2.6) * 0.5 + 0.5;
  float rim = smoothstep(0.72, 1.0, r);
  float heart = smoothstep(0.85, 0.0, r);
  float v = 0.07 + 0.3 * arms + 0.07 * ripples * (1.0 - heart) + 0.7 * rim * rim + 0.22 * heart * heart;
  v *= smoothstep(1.0, 0.965, r);
  vec3 col = mix(uColor, vec3(1.0), heart * 0.55 + rim * 0.25) * v;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function torus(radius: number, tube: number, radial = 10, tubular = 72): BufferGeometry {
  return plain(new TorusGeometry(radius, tube, radial, tubular));
}

/** Turns a part made on the +X side of the ring round to an angle about the ring's axis. */
function around(geometry: BufferGeometry, angle: number): BufferGeometry {
  return geometry.rotateZ(angle);
}

function buildFrame(def: GateDef, light: Color): ReturnType<Builder['build']> {
  const b = new Builder(FRAME, PLATE, light);
  const mid = def.radius + JUMP.frame;
  b.add(torus(mid, JUMP.tube, 12, 84), FRAME, 'hull', 0.8);
  // Eight housings clamped over the ring, where the field is made.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.add(around(box(120, 96, 170, mid + 6, 0, 0), a), i % 2 ? PLATE : DARK, 'hull', 0.8);
    b.add(around(box(40, 60, 230, mid + 46, 0, 0), a), STEEL, 'hull', 0.8);
    // A lit slot down the inside face of each housing, in the colour of the far star.
    b.add(around(box(6, 44, 120, mid - 57, 0, 0), a), light, 'lights');
  }
  // Four long prongs along the axis: they make the ring read as a thing with a front and a back.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 8;
    const prong = plain(new CylinderGeometry(9, 14, 520, 8, 1)).rotateX(Math.PI / 2).translate(mid + 40, 0, 0);
    b.add(around(prong, a), STEEL, 'hull', 0.8);
    for (const z of [-262, 262]) {
      b.navLight(new Vector3(Math.cos(a) * (mid + 40), Math.sin(a) * (mid + 40), z), RED, 7);
    }
  }
  // The lip of the opening, lit all the way round.
  b.add(torus(def.radius + 12, 3.5, 6, 96), light, 'lights');
  return b.build(0.012);
}

export class Gate {
  readonly group = new Group();
  readonly position = new Vector3();
  readonly axis = new Vector3();
  /** The star on the far side. */
  readonly leadsTo: StarDef;
  private readonly horizon: ShaderMaterial;
  private readonly beacon: Sprite;
  private readonly disposables: { dispose(): void }[] = [];

  constructor(
    readonly def: GateDef,
    assets: ShipAssets,
  ) {
    this.position.fromArray(def.pos);
    this.axis.fromArray(def.axis).normalize();
    this.leadsTo = starById(gateById(def.twin).star);
    const light = new Color(this.leadsTo.color);
    const geo = buildFrame(def, light);
    this.group.add(new Mesh(geo.hull, assets.hull), new Mesh(geo.lights, assets.lights));
    this.disposables.push(geo.hull, geo.lights);

    this.horizon = new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uColor: { value: light.clone().multiplyScalar(1.5) } },
      vertexShader: HORIZON_VERT,
      fragmentShader: HORIZON_FRAG,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    const film = new Mesh(new CircleGeometry(def.radius + 10, 72), this.horizon);
    this.group.add(film);
    this.disposables.push(film.geometry, this.horizon);

    // A glow that keeps the gate a point of light from far off.
    const material = new SpriteMaterial({ map: assets.glow, color: light, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
    this.beacon = new Sprite(material);
    this.group.add(this.beacon);
    this.disposables.push(material);

    this.group.position.copy(this.position);
    this.group.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), this.axis));
    this.group.visible = false;
  }

  update(dt: number, time: number, cameraPosition: Vector3): void {
    const distance = cameraPosition.distanceTo(this.position);
    const visible = distance < 88_000;
    this.group.visible = visible;
    if (!visible) return;
    // The frame turns slowly about the opening.
    this.group.rotateZ(dt * 0.04);
    this.horizon.uniforms.uTime!.value = time % 3600;
    // A slow pulse, and bigger with distance so it stays a visible point.
    const pulse = 0.8 + 0.2 * Math.sin(time * 1.7);
    this.beacon.scale.setScalar((this.def.radius * 1.6 + distance * 0.03) * pulse);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}

export class Gates {
  readonly list: Gate[];

  constructor(scene: Scene, assets: ShipAssets) {
    this.list = GATES.map((def) => new Gate(def, assets));
    for (const gate of this.list) scene.add(gate.group);
  }

  byId(id: string): Gate | undefined {
    return this.list.find((g) => g.def.id === id);
  }

  /** The gate that stands in a star's system. */
  in(star: StarDef): Gate {
    return this.list.find((g) => g.def.star === star.id)!;
  }

  update(dt: number, time: number, cameraPosition: Vector3): void {
    for (const gate of this.list) gate.update(dt, time, cameraPosition);
  }

  dispose(): void {
    for (const gate of this.list) gate.dispose();
  }
}
