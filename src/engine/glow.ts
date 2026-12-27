import {
  AdditiveBlending,
  BufferGeometry,
  ExternalTexture,
  Float32BufferAttribute,
  LinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';

/**
 * Glow: the light of anything bright enough spills a little way over what is
 * next to it, as it does in a camera or an eye. The sun, engines, weapons
 * fire and running lights get a soft halo; nothing else changes.
 *
 * It is worked out from the finished picture, so no part of the scene has to
 * know about it: the frame is copied, what is bright in it is kept, that is
 * blurred at three sizes (each a small fraction of the screen, which is what
 * keeps it cheap) and the blurs are laid back over the picture.
 *
 * It costs one copy of the screen and one more full-screen draw each frame,
 * so it is only on at the highest quality setting.
 */

export const GLOW = {
  /**
   * How bright a point has to be before any of its light spills: the
   * strongest of its three colours, as shown on screen, 0 to 1.
   */
  threshold: 0.82,
  /** The first blur is worked out at this fraction of the screen each way; each later one at half the last. */
  first: 4,
  /** How much of each blur is laid back, tightest first. */
  mix: [0.2, 0.16, 0.13],
  /** Samples each side of the middle in one blur, and how wide the bell is, in texels. */
  radius: 4,
  sigma: 2,
} as const;

/** The sizes of the small pictures the blurs are worked out in, for a screen of this many pixels, biggest first. */
export function glowSizes(width: number, height: number): [number, number][] {
  const sizes: [number, number][] = [];
  let w = width / GLOW.first;
  let h = height / GLOW.first;
  for (let i = 0; i < GLOW.mix.length; i++) {
    sizes.push([Math.max(1, Math.round(w)), Math.max(1, Math.round(h))]);
    w /= 2;
    h /= 2;
  }
  return sizes;
}

/**
 * How much of a point's light spills, 0 to 1, for its brightness (0 to 1).
 * Nothing below the threshold, all of it at full brightness, and a curve
 * between that favours the very brightest: a lamp glows, a white hull or a
 * sunlit cloud barely does. The shader does the same sum.
 */
export function spill(brightness: number): number {
  const over = Math.min(1, Math.max(0, (brightness - GLOW.threshold) / (1 - GLOW.threshold)));
  return over * over;
}

/**
 * One axis of a bell-shaped blur: the middle sample, then pairs of
 * neighbours merged into single reads placed between them, where the
 * graphics chip's own filtering weighs the two correctly. Half the reads for
 * the same blur.
 * @returns how far out each read is, in texels, and its share of the total
 */
export function blurTaps(radius: number, sigma: number): { offsets: number[]; weights: number[] } {
  const bell: number[] = [];
  let total = 0;
  for (let i = 0; i <= radius; i++) {
    bell[i] = Math.exp(-(i * i) / (2 * sigma * sigma));
    total += i === 0 ? bell[i]! : 2 * bell[i]!;
  }
  for (let i = 0; i <= radius; i++) bell[i] = bell[i]! / total;
  const offsets = [0];
  const weights = [bell[0]!];
  for (let i = 1; i <= radius; i += 2) {
    const a = bell[i]!;
    const b = i + 1 <= radius ? bell[i + 1]! : 0;
    weights.push(a + b);
    offsets.push((i * a + (i + 1) * b) / (a + b));
  }
  return { offsets, weights };
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Keeps what is bright, and shrinks the picture to a quarter each way as it goes. */
const BRIGHT = /* glsl */ `
uniform sampler2D src;
uniform vec2 texel;
varying vec2 vUv;
vec3 kept(vec2 uv) {
  vec3 c = texture2D(src, uv).rgb;
  float b = max(c.r, max(c.g, c.b));
  float over = clamp((b - ${GLOW.threshold.toFixed(4)}) / ${(1 - GLOW.threshold).toFixed(4)}, 0.0, 1.0);
  return c * (over * over);
}
void main() {
  // Four reads, each already the average of four pixels: sixteen pixels in all. A single
  // bright pixel (a star) is diluted below the threshold; anything with some size is not.
  vec3 c = kept(vUv + texel * vec2(-1.0, -1.0)) + kept(vUv + texel * vec2(1.0, -1.0)) + kept(vUv + texel * vec2(-1.0, 1.0)) + kept(vUv + texel * vec2(1.0, 1.0));
  gl_FragColor = vec4(c * 0.25, 1.0);
}`;

function blurShader(): string {
  const { offsets, weights } = blurTaps(GLOW.radius, GLOW.sigma);
  const lines = [`vec3 c = texture2D(src, vUv).rgb * ${weights[0]!.toFixed(6)};`];
  for (let i = 1; i < offsets.length; i++) {
    lines.push(`c += (texture2D(src, vUv + along * ${offsets[i]!.toFixed(6)}).rgb + texture2D(src, vUv - along * ${offsets[i]!.toFixed(6)}).rgb) * ${weights[i]!.toFixed(6)};`);
  }
  return /* glsl */ `
uniform sampler2D src;
uniform vec2 along;
varying vec2 vUv;
void main() {
  ${lines.join('\n  ')}
  gl_FragColor = vec4(c, 1.0);
}`;
}

const LAY = /* glsl */ `
uniform sampler2D near;
uniform sampler2D mid;
uniform sampler2D wide;
uniform vec3 mixes;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(near, vUv).rgb * mixes.x + texture2D(mid, vUv).rgb * mixes.y + texture2D(wide, vUv).rgb * mixes.z;
  gl_FragColor = vec4(c, 1.0);
}`;

export class Glow {
  private on = false;
  /** The copy of the screen. Its storage is made here by hand: see allocate(). */
  private frame: ExternalTexture | null = null;
  private frameStore: WebGLTexture | null = null;
  private context: WebGL2RenderingContext | null = null;
  /** Two pictures at each size: a blur goes across into one and down into the other. */
  private levels: { a: WebGLRenderTarget; b: WebGLRenderTarget }[] = [];
  private width = 0;
  private height = 0;
  private readonly size = new Vector2();
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mesh: Mesh;
  private readonly bright = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: BRIGHT,
    uniforms: { src: { value: null as Texture | null }, texel: { value: new Vector2() } },
    blending: NoBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly blur = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: blurShader(),
    uniforms: { src: { value: null as Texture | null }, along: { value: new Vector2() } },
    blending: NoBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly lay = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: LAY,
    uniforms: {
      near: { value: null as Texture | null },
      mid: { value: null as Texture | null },
      wide: { value: null as Texture | null },
      mixes: { value: [...GLOW.mix] },
    },
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  constructor() {
    // One triangle that covers the screen: no seam down the middle, as two would have.
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mesh = new Mesh(triangle, this.bright);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  get enabled(): boolean {
    return this.on;
  }

  /** Switching it off gives its memory back at once. */
  set enabled(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    if (!on) this.release();
  }

  /** Lays the glow over the picture just drawn. Call last, with the screen as the place being drawn to. */
  apply(gl: WebGLRenderer): void {
    if (!this.on) return;
    const size = gl.getDrawingBufferSize(this.size);
    if (size.x !== this.width || size.y !== this.height) this.allocate(gl, size.x, size.y);
    const frame = this.frame;
    const [near, mid, wide] = this.levels;
    if (!frame || !near || !mid || !wide) return;

    gl.copyFramebufferToTexture(frame);
    this.bright.uniforms.src!.value = frame;
    (this.bright.uniforms.texel!.value as Vector2).set(1 / this.width, 1 / this.height);
    this.draw(gl, this.bright, near.a);
    // Each size is blurred across, then down. The next size starts from the last one's result.
    let from = near.a;
    for (const level of this.levels) {
      this.smear(gl, from.texture, level.b, 1 / level.b.width, 0);
      this.smear(gl, level.b.texture, level.a, 0, 1 / level.a.height);
      from = level.a;
    }
    this.lay.uniforms.near!.value = near.a.texture;
    this.lay.uniforms.mid!.value = mid.a.texture;
    this.lay.uniforms.wide!.value = wide.a.texture;
    this.draw(gl, this.lay, null);
  }

  private smear(gl: WebGLRenderer, src: Texture, into: WebGLRenderTarget, x: number, y: number): void {
    this.blur.uniforms.src!.value = src;
    (this.blur.uniforms.along!.value as Vector2).set(x, y);
    this.draw(gl, this.blur, into);
  }

  private draw(gl: WebGLRenderer, material: ShaderMaterial, into: WebGLRenderTarget | null): void {
    this.mesh.material = material;
    gl.setRenderTarget(into);
    gl.render(this.scene, this.camera);
    if (into) gl.setRenderTarget(null);
  }

  private allocate(gl: WebGLRenderer, width: number, height: number): void {
    this.release();
    this.width = width;
    this.height = height;
    // The screen has no alpha, and a copy may not ask for a channel its source
    // lacks, so the copy has to be plain red-green-blue. three.js cannot make
    // storage of that kind for a screen copy, so it is made here and lent to it.
    const ctx = gl.getContext() as WebGL2RenderingContext;
    const store = ctx.createTexture();
    gl.state.activeTexture(ctx.TEXTURE0);
    gl.state.bindTexture(ctx.TEXTURE_2D, store);
    ctx.texStorage2D(ctx.TEXTURE_2D, 1, ctx.RGB8, width, height);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.LINEAR);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.LINEAR);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE);
    gl.state.unbindTexture();
    const frame = new ExternalTexture(store);
    // The copy asks the texture how big it is.
    (frame as unknown as { image: { width: number; height: number } }).image = { width, height };
    this.frame = frame;
    this.frameStore = store;
    this.context = ctx;
    for (const [w, h] of glowSizes(width, height)) {
      const make = () => new WebGLRenderTarget(w, h, { depthBuffer: false, stencilBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false });
      this.levels.push({ a: make(), b: make() });
    }
  }

  private release(): void {
    this.frame?.dispose();
    this.frame = null;
    if (this.frameStore) this.context?.deleteTexture(this.frameStore);
    this.frameStore = null;
    for (const level of this.levels) {
      level.a.dispose();
      level.b.dispose();
    }
    this.levels = [];
    this.width = 0;
    this.height = 0;
  }

  dispose(): void {
    this.release();
    this.bright.dispose();
    this.blur.dispose();
    this.lay.dispose();
    this.mesh.geometry.dispose();
  }
}
