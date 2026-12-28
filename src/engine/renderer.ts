import { ACESFilmicToneMapping, PerspectiveCamera, Scene, SRGBColorSpace, WebGLRenderer } from 'three';
import { fovForScreen, liftForScreen } from './framing';
import { Glow } from './glow';
import { DynamicResolution, type QualityProfile } from './quality';

/** The view from the pilot's seat does not change with speed. */
const COCKPIT_FOV = 62;
/** How much of a sideways view shift becomes lift on a tall screen. */
const TALL_SHIFT = 0.6;

/**
 * Three-pass renderer.
 *
 *  1. far pass   – sky, sun, planets, rings (kilometre-scale depth range)
 *  2. near pass  – ships, stations, asteroids, effects (metre-scale depth range)
 *  3. cockpit    – first-person interior, drawn last with its own tiny range
 *
 * A single depth buffer cannot resolve a 2 m fin and a planet 900 km away at
 * once. Splitting the frame by scale gives artefact-free depth everywhere and
 * avoids logarithmic depth, which would disable early-Z on mobile GPUs.
 */
export class Renderer {
  readonly gl: WebGLRenderer;
  readonly farScene = new Scene();
  readonly nearScene = new Scene();
  readonly cockpitScene = new Scene();
  /** The camera the game drives. The other two mirror it every frame. */
  readonly camera = new PerspectiveCamera(62, 1, 2, 90_000);
  readonly farCamera = new PerspectiveCamera(62, 1, 60, 8_000_000);
  readonly cockpitCamera = new PerspectiveCamera(COCKPIT_FOV, 1, 0.05, 40);
  readonly drs: DynamicResolution;
  /** The halo round bright things, laid over the finished frame at the highest quality. */
  readonly glow = new Glow();
  cockpitVisible = false;
  private viewShift = 0;
  /** The field of view the scene asks for. A tall screen is drawn with more: see framing. */
  private sceneFov = 62;
  width = 1;
  height = 1;
  /** Width over height. */
  aspect = 1;
  /** How far above the middle of the screen the middle of the view sits, as a share of its height. */
  lift = 0;
  /** Called whenever the backing-store scale changes. */
  onPixelRatioChange: ((ratio: number) => void) | null = null;
  onContextLost: (() => void) | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    profile: QualityProfile,
  ) {
    this.gl = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.gl.autoClear = false;
    this.gl.info.autoReset = false;
    this.gl.toneMapping = ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1;
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.setClearColor(0x000000, 1);
    this.drs = new DynamicResolution(profile.minPixelRatio, profile.maxPixelRatio);
    this.gl.setPixelRatio(this.drs.ratio);
    this.glow.enabled = profile.glow;

    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.onContextLost?.();
    });
    this.resize(true);
  }

  get pixelRatio(): number {
    return this.drs.ratio;
  }

  applyProfile(profile: QualityProfile): void {
    this.glow.enabled = profile.glow;
    this.drs.setBounds(profile.minPixelRatio, profile.maxPixelRatio);
    this.drs.ratio = profile.maxPixelRatio;
    this.gl.setPixelRatio(this.drs.ratio);
    this.resize(true);
    this.onPixelRatioChange?.(this.drs.ratio);
  }

  /** Cheap enough to call every frame; only touches the GL surface on change. */
  resize(force = false): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    if (!force && w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.gl.setSize(w, h, false);
    this.aspect = w / h;
    for (const cam of [this.camera, this.farCamera, this.cockpitCamera]) cam.aspect = this.aspect;
    this.applyFov();
    this.applyViewShift();
  }

  /**
   * Moves the subject clear of a UI panel (docked screens), by a fraction of
   * the screen: sideways on a wide screen, where the panel stands beside it,
   * and upward on a tall one, where the panel comes up from the bottom.
   */
  setViewShift(fraction: number): void {
    if (fraction === this.viewShift) return;
    this.viewShift = fraction;
    this.applyViewShift();
  }

  private applyViewShift(): void {
    const tall = this.aspect < 1;
    // On a tall screen the middle of the view always sits above the middle of the screen, clear of the thumb.
    const rest = liftForScreen(this.aspect);
    const extra = tall ? Math.abs(this.viewShift) * TALL_SHIFT : 0;
    const aside = tall ? 0 : this.viewShift;
    this.lift = rest + extra;
    for (const cam of [this.camera, this.farCamera, this.cockpitCamera]) {
      // The pilot's seat stays put when the world slides aside.
      const x = cam === this.cockpitCamera ? 0 : aside;
      if (x === 0 && this.lift === 0) cam.clearViewOffset();
      else cam.setViewOffset(this.width, this.height * (1 + 2 * rest), -x * this.width, (2 * rest + extra) * this.height, this.width, this.height);
    }
  }

  setFov(fov: number): void {
    if (Math.abs(fov - this.sceneFov) < 0.01) return;
    this.sceneFov = fov;
    this.applyFov();
  }

  private applyFov(): void {
    const fov = fovForScreen(this.sceneFov, this.aspect);
    for (const cam of [this.camera, this.farCamera]) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    this.cockpitCamera.fov = fovForScreen(COCKPIT_FOV, this.aspect);
    this.cockpitCamera.updateProjectionMatrix();
  }

  /** Draws at the sharpest this device is allowed, whatever the frame rate has been (photo mode: nothing is moving). */
  sharpest(): void {
    if (!this.drs.toMax()) return;
    this.gl.setPixelRatio(this.drs.ratio);
    this.gl.setSize(this.width, this.height, false);
    this.onPixelRatioChange?.(this.drs.ratio);
  }

  /** Feed the frame time to dynamic resolution and apply any change. */
  adapt(frameMs: number): void {
    if (this.drs.update(frameMs)) {
      this.gl.setPixelRatio(this.drs.ratio);
      this.gl.setSize(this.width, this.height, false);
      this.onPixelRatioChange?.(this.drs.ratio);
    }
  }

  /**
   * The picture just drawn, boiled down to a grid of average colours (each
   * channel 0 to 255), row by row from the top left. Only good in the same
   * turn as the draw, while the picture is still in the buffer.
   */
  sample(cols: number, rows: number): number[][] {
    const gl = this.gl.getContext();
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const cells: number[][] = [];
    for (let row = 0; row < rows; row++) {
      // The buffer's first row is the bottom of the screen.
      const y0 = Math.floor(((rows - 1 - row) * height) / rows);
      const y1 = Math.floor(((rows - row) * height) / rows);
      for (let col = 0; col < cols; col++) {
        const x0 = Math.floor((col * width) / cols);
        const x1 = Math.floor(((col + 1) * width) / cols);
        let r = 0;
        let g = 0;
        let b = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const i = (y * width + x) * 4;
            r += pixels[i]!;
            g += pixels[i + 1]!;
            b += pixels[i + 2]!;
          }
        }
        const count = Math.max(1, (x1 - x0) * (y1 - y0));
        cells.push([r / count, g / count, b / count]);
      }
    }
    return cells;
  }

  render(): void {
    const { gl, camera, farCamera } = this;
    camera.updateMatrixWorld();
    farCamera.position.copy(camera.position);
    farCamera.quaternion.copy(camera.quaternion);
    farCamera.updateMatrixWorld();

    gl.info.reset();
    gl.clear(true, true, false);
    gl.render(this.farScene, farCamera);
    gl.clearDepth();
    gl.render(this.nearScene, camera);
    if (this.cockpitVisible) {
      gl.clearDepth();
      gl.render(this.cockpitScene, this.cockpitCamera);
    }
    this.glow.apply(gl);
  }
}
