import { AdditiveBlending, Group, Mesh, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, Vector3, type Texture } from 'three';
import type { Baker } from '../engine/bake';
import { EQUIRECT_GLSL, NOISE_GLSL } from '../engine/glsl';
import { starPosition, type StarDef } from './data';
import { PLANET_VERT } from './planetBake';

const SUN_BAKE = /* glsl */ `
${NOISE_GLSL}
${EQUIRECT_GLSL}
void main() {
  vec3 d = uvToDir(vUv);
  vec3 w = worley(d * 30.0 + fbm(d * 6.0, 3) * 0.4);
  float granules = smoothstep(0.0, 0.45, w.y - w.x);
  float broad = fbm(d * 3.0, 5) * 0.5 + 0.5;
  float spots = smoothstep(0.66, 0.82, fbm(d * 2.4 + 9.0, 5) * 0.5 + 0.5) * smoothstep(0.8, 0.3, abs(d.y));
  float faculae = smoothstep(0.55, 0.9, fbm(d * 7.0 + 30.0, 5) * 0.5 + 0.5);
  float v = 0.6 + 0.24 * granules + 0.16 * broad + 0.18 * faculae - 0.5 * spots;
  outColor = vec4(clamp(v, 0.0, 1.0), spots, faculae, 1.0);
}
`;

const SUN_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uTime;
uniform vec3 uCool;
uniform vec3 uHot;
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewPos;
void main() {
  // Two counter-drifting samples cross-fade so the photosphere slowly boils.
  float a = texture2D(uMap, vUv + vec2(uTime * 0.0006, 0.0)).r;
  float b = texture2D(uMap, vUv + vec2(0.37 - uTime * 0.0004, 0.0)).r;
  float v = mix(a, b, 0.5 + 0.35 * sin(uTime * 0.11));
  float mu = max(dot(normalize(vNormal), normalize(-vViewPos)), 0.0);
  float limb = 0.3 + 0.7 * pow(mu, 0.6);
  float heat = v * limb;
  vec3 col = mix(uCool, uHot, clamp(heat * 1.3, 0.0, 1.0)) * heat * 2.1;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** The boiling surface every star wears. Baked once and shared. */
export function bakeSunMap(baker: Baker): Texture {
  return baker.bake(SUN_BAKE, {}, { width: 1024, height: 512 });
}

/** A system's star: animated photosphere, corona and long-range glare. */
export class Sun {
  readonly group = new Group();
  private readonly material: ShaderMaterial;
  private readonly corona: SpriteMaterial;
  private readonly glare: SpriteMaterial;
  private readonly geometry = new SphereGeometry(1, 64, 40);

  constructor(
    map: Texture,
    glow: Texture,
    flare: Texture,
    readonly star: StarDef,
  ) {
    this.group.position.copy(starPosition(star));
    this.material = new ShaderMaterial({
      uniforms: {
        uMap: { value: map },
        uTime: { value: 0 },
        uCool: { value: new Vector3().fromArray(star.face[0]) },
        uHot: { value: new Vector3().fromArray(star.face[1]) },
      },
      vertexShader: PLANET_VERT,
      fragmentShader: SUN_FRAG,
    });
    const sphere = new Mesh(this.geometry, this.material);
    sphere.scale.setScalar(star.radius);
    this.group.add(sphere);

    this.corona = new SpriteMaterial({
      map: glow,
      color: star.corona,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const corona = new Sprite(this.corona);
    corona.scale.setScalar(star.radius * 5);
    corona.renderOrder = 3;
    this.group.add(corona);

    this.glare = new SpriteMaterial({
      map: flare,
      color: star.glare,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      opacity: 0.85,
    });
    const glare = new Sprite(this.glare);
    glare.scale.setScalar(star.radius * 15);
    glare.renderOrder = 4;
    this.group.add(glare);
  }

  update(time: number): void {
    this.material.uniforms.uTime!.value = time;
  }

  dispose(): void {
    this.material.dispose();
    this.corona.dispose();
    this.glare.dispose();
    this.geometry.dispose();
  }
}
