import {
  ClampToEdgeWrapping,
  GLSL3,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  OrthographicCamera,
  PlaneGeometry,
  RawShaderMaterial,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  UnsignedByteType,
  WebGLRenderTarget,
  type IUniform,
  type Texture,
  type WebGLRenderer,
} from 'three';

const VERT = /* glsl */ `
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export interface BakeOptions {
  width: number;
  height: number;
  /** Wrap horizontally (equirect maps). Default true. */
  repeatX?: boolean;
  anisotropy?: number;
}

/**
 * Runs an expensive procedural fragment shader exactly once and keeps the
 * result as an ordinary mip-mapped texture. This is the core of VG18's
 * performance model: all heavy noise is paid for at load time, so the
 * per-frame shaders are a handful of texture reads.
 */
export class Baker {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: Mesh<PlaneGeometry, RawShaderMaterial>;
  private readonly targets: WebGLRenderTarget[] = [];

  constructor(private readonly renderer: WebGLRenderer) {
    const material = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: VERT, fragmentShader: 'void main(){}' });
    this.quad = new Mesh(new PlaneGeometry(2, 2), material);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /**
   * @param fragmentBody GLSL ES 3.0 fragment source. Receives `in vec2 vUv`
   *   and must write `out vec4 outColor`.
   */
  bake(fragmentBody: string, uniforms: Record<string, IUniform>, options: BakeOptions): Texture {
    const target = new WebGLRenderTarget(options.width, options.height, {
      depthBuffer: false,
      stencilBuffer: false,
      format: RGBAFormat,
      type: UnsignedByteType,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      wrapS: options.repeatX === false ? ClampToEdgeWrapping : RepeatWrapping,
      wrapT: ClampToEdgeWrapping,
      colorSpace: NoColorSpace,
      anisotropy: options.anisotropy ?? 1,
    });
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: VERT,
      fragmentShader: `precision highp float;\nprecision highp int;\nin vec2 vUv;\nout vec4 outColor;\n${fragmentBody}`,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });
    const previousMaterial = this.quad.material;
    this.quad.material = material;

    const previousTarget = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(previousTarget);

    this.quad.material = previousMaterial;
    material.dispose();
    this.targets.push(target);
    return target.texture;
  }

  dispose(): void {
    for (const t of this.targets) t.dispose();
    this.targets.length = 0;
    this.quad.geometry.dispose();
    this.quad.material.dispose();
  }
}
