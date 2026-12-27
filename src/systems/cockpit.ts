import {
  AdditiveBlending,
  BufferAttribute,
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  Vector3,
  type BufferGeometry,
  type Texture,
} from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { box } from '../ship/shipgeo';
import { speed as formatSpeed } from '../ui/dom';
import { paintScope, type RadarBlip } from '../ui/hud';
import { iconPaths, type IconName } from '../ui/icons';

/**
 * The pilot's seat: canopy pillars, a wrap-around instrument panel with three
 * live displays, a side-stick and a throttle that follow the controls, and
 * sunlight catching the canopy glass.
 *
 * Everything is modelled around an eye at the origin looking down -Z, and is
 * drawn in its own pass with its own camera (see Renderer). The panel is
 * built as facets of an arc around that eye, so each display faces the pilot
 * squarely and reads cleanly on a phone.
 *
 * Cost: seven draw calls and one small texture upload ten times a second,
 * only while this view is in use.
 */

/** What the instruments show. One object is reused; the game fills it in. */
export interface DashData {
  speed: number;
  /** Speed as a fraction of the ship's normal top speed (above 1 in cruise). */
  speedFraction: number;
  throttle: number;
  status: string;
  navName: string | null;
  navSub: string;
  shield: number;
  hull: number;
  energy: number;
  missiles: number;
  targetName: string | null;
  targetShield: number;
  targetHull: number;
  warning: string | null;
  blips: readonly RadarBlip[];
  blipCount: number;
  /** Static on the scope, 0 to 1. */
  noise: number;
}

// --- Panel geometry ---------------------------------------------------------

/** How far the panel face sits from the eye. */
const REACH = 1.14;
/** The panel centre sits this far below the horizon (radians). */
const PITCH = 0.4145;
/** Angle between neighbouring panel facets (25 degrees). */
const FACET = 0.4363;
const FACET_WIDTH = 2 * REACH * Math.tan(FACET / 2);

// --- Display atlas: three screens side by side in one canvas ----------------

const ATLAS_W = 1024;
const ATLAS_H = 240;
const SCREENS = {
  left: { x: 0, w: 310, width: 0.36 },
  centre: { x: 324, w: 376, width: 0.44 },
  right: { x: 714, w: 310, width: 0.36 },
} as const;

const INK = '#e8f4ff';
const DIM = '#8fa6bd';
const ACCENT = '#6fd6ff';
const GOOD = '#5affa0';
const WARN = '#ffb347';
const DANGER = '#ff5a4a';
const FONT = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", system-ui, sans-serif';

const UP = new Vector3(0, 1, 0);

/** Prepares a part for merging: creased normals and one flat colour. */
function part(geometry: BufferGeometry, color: number): BufferGeometry {
  const g = toCreasedNormals(geometry.index ? geometry.toNonIndexed() : geometry, 0.6);
  const count = g.getAttribute('position').count;
  const c = new Color(color);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new BufferAttribute(colors, 3));
  g.deleteAttribute('uv');
  return g;
}

/** A bar of rectangular section running from a to b. */
function strut(a: Vector3, b: Vector3, width: number, thickness: number): BufferGeometry {
  const g = box(width, thickness, a.distanceTo(b));
  g.applyMatrix4(new Matrix4().lookAt(a, b, UP));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}

/** Swings a part built straight ahead of the eye onto a panel facet. */
function onFacet(geometry: BufferGeometry, facet: number): BufferGeometry {
  return geometry.rotateX(-PITCH).rotateY(-facet * FACET);
}

const DARK = 0x1c2026;
const PANEL = 0x15181d;
const TRIM = 0x4b5460;
const GRIP = 0x2c323b;
const DANGER_HEX = 0xff5a4a;

function buildFrame(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let k = -2; k <= 2; k++) {
    // Panel face, and the glare shield overhanging its top edge.
    parts.push(part(onFacet(box(FACET_WIDTH + 0.012, 0.56, 0.05, 0, -0.115, -REACH - 0.025), k), PANEL));
    parts.push(part(onFacet(box(FACET_WIDTH + 0.03, 0.032, 0.13, 0, 0.181, -REACH + 0.03), k), DARK));
    parts.push(part(onFacet(box(FACET_WIDTH + 0.03, 0.007, 0.012, 0, 0.2, -REACH + 0.09), k), TRIM));
  }
  // Bezels behind the three displays.
  for (const [key, facet] of [['left', -1], ['centre', 0], ['right', 1]] as const) {
    const screen = SCREENS[key];
    const height = (screen.width * ATLAS_H) / screen.w;
    parts.push(part(onFacet(box(screen.width + 0.03, height + 0.03, 0.012, 0, 0, -REACH + 0.012), facet), TRIM));
  }
  // Canopy pillars and the sills running back along each side.
  for (const side of [-1, 1]) {
    const foot = new Vector3(side * 1.18, -0.34, -1.1);
    parts.push(part(strut(foot, new Vector3(side * 0.6, 0.78, -0.78), 0.085, 0.05), DARK));
    parts.push(part(strut(new Vector3(side * 1.215, -0.34, -1.1), new Vector3(side * 0.635, 0.78, -0.78), 0.012, 0.056), TRIM));
    parts.push(part(strut(foot, new Vector3(side * 1.3, -0.3, 0.3), 0.1, 0.06), DARK));
  }
  return mergeGeometries(parts)!;
}

/** Backlit switches on the outer panel facets, and status lamps beside the displays. */
function buildLamps(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  // Mostly dim white legends, with the odd amber, green or red one lit.
  const colors = [0x56606c, 0x56606c, 0x8a6a2c, 0x56606c, 0x2f8a5a, 0x56606c, 0x56606c, 0x8a3028, 0x3b7f9c, 0x56606c];
  let n = 0;
  for (const facet of [-2, 2]) {
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 6; col++) {
        const lamp = box(0.024, 0.013, 0.008, (col - 2.5) * 0.062, 0.1 - row * 0.062, -REACH + 0.006);
        parts.push(part(onFacet(lamp, facet), colors[(n++ * 7 + row * 3) % colors.length]!));
      }
    }
  }
  return mergeGeometries(parts)!;
}

/** The glow strip under the glare shield: the panel's own lighting, in the engine colour. */
function buildAccent(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let k = -1; k <= 1; k++) parts.push(part(onFacet(box(FACET_WIDTH - 0.05, 0.006, 0.008, 0, 0.158, -REACH + 0.004), k), 0xffffff));
  return mergeGeometries(parts)!;
}

function buildScreens(): BufferGeometry {
  const quads: BufferGeometry[] = [];
  for (const [key, facet] of [['left', -1], ['centre', 0], ['right', 1]] as const) {
    const screen = SCREENS[key];
    const quad = new PlaneGeometry(screen.width, (screen.width * ATLAS_H) / screen.w);
    const uv = quad.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setX(i, (screen.x + uv.getX(i) * screen.w) / ATLAS_W);
    quads.push(onFacet(quad.translate(0, 0, -REACH + 0.02), facet));
  }
  return mergeGeometries(quads)!;
}

function buildStick(): BufferGeometry {
  return mergeGeometries([
    part(box(0.026, 0.26, 0.026, 0, 0.13, 0), TRIM),
    part(box(0.052, 0.15, 0.058, 0, 0.3, 0.004), GRIP),
    part(box(0.056, 0.012, 0.062, 0, 0.3, 0.004), TRIM),
    part(box(0.03, 0.02, 0.03, 0, 0.385, -0.012), DANGER_HEX),
  ])!;
}

function buildThrottle(): BufferGeometry {
  return mergeGeometries([
    part(box(0.022, 0.2, 0.03, 0, 0.1, 0), TRIM),
    part(box(0.11, 0.05, 0.06, 0, 0.215, 0), GRIP),
    part(box(0.114, 0.01, 0.064, 0, 0.215, 0), TRIM),
  ])!;
}

export class Cockpit {
  readonly group = new Group();
  private readonly sun = new DirectionalLight(0xfff4e0, 2.2);
  private readonly accent: MeshBasicMaterial;
  private readonly stick: Mesh;
  private readonly throttle: Mesh;
  private readonly glare: Sprite;
  private readonly sheen: Mesh[] = [];
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly texture: CanvasTexture;
  private readonly glyphs = new Map<IconName, { path: Path2D; solid: boolean }[]>();
  private blink = false;

  constructor(glow: Texture) {
    const frameMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.35 });
    const frame = new Mesh(buildFrame(), frameMaterial);
    const lamps = new Mesh(buildLamps(), new MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    this.accent = new MeshBasicMaterial({ color: 0x58c8ff, toneMapped: false });
    const accent = new Mesh(buildAccent(), this.accent);

    this.canvas = document.createElement('canvas');
    this.canvas.width = ATLAS_W;
    this.canvas.height = ATLAS_H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.minFilter = LinearFilter;
    this.texture.generateMipmaps = false;
    const screens = new Mesh(buildScreens(), new MeshBasicMaterial({ map: this.texture, toneMapped: false }));

    this.stick = new Mesh(buildStick(), frameMaterial);
    this.stick.position.set(0.72, -0.78, -0.82);
    this.throttle = new Mesh(buildThrottle(), frameMaterial);
    this.throttle.position.set(-0.72, -0.66, -0.82);

    // Sunlight on the canopy: a soft bloom where the sun sits, and two faint
    // streaks of reflection that make the glass itself visible.
    this.glare = new Sprite(new SpriteMaterial({ map: glow, color: 0xfff1d6, blending: AdditiveBlending, depthTest: false, depthWrite: false, transparent: true, opacity: 0, toneMapped: false }));
    this.glare.scale.setScalar(9);
    this.glare.renderOrder = 2;
    for (const side of [-1, 1]) {
      const streak = new Mesh(new PlaneGeometry(1.5, 0.26), new MeshBasicMaterial({ map: glow, color: 0xcfe4ff, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, toneMapped: false }));
      streak.position.set(side * 0.72, 0.36, -1.3);
      streak.rotation.z = side * -0.95;
      this.sheen.push(streak);
    }

    this.group.add(frame, lamps, accent, screens, this.stick, this.throttle, ...this.sheen);
    this.draw(null);
  }

  /** Everything the cockpit pass needs in its scene. */
  addTo(scene: { add(...objects: object[]): unknown }): void {
    scene.add(this.group, this.sun, this.glare, new HemisphereLight(0x8fa6c8, 0x14161a, 0.9));
  }

  setGlow(color: number): void {
    this.accent.color.setHex(color).multiplyScalar(0.6);
  }

  /** The colour of the star outside, against Helion's. */
  setSunTint(r: number, g: number, b: number): void {
    this.sun.color.setHex(0xfff4e0);
    this.sun.color.r *= r;
    this.sun.color.g *= g;
    this.sun.color.b *= b;
  }

  /**
   * @param sunDir direction to the sun in cockpit space (unit vector)
   * @param sunlight 0 in a planet's shadow, 1 in full sun
   */
  update(sunDir: Vector3, sunlight: number, pitch: number, yaw: number, throttle: number): void {
    this.sun.position.copy(sunDir);
    this.sun.intensity = 2.2 * sunlight;
    // Looking toward the sun floods the glass; with it behind, the glass is clear.
    const ahead = Math.max(0, -sunDir.z);
    const glare = this.glare.material;
    glare.opacity = 0.55 * sunlight * ahead * ahead * ahead;
    this.glare.visible = glare.opacity > 0.01;
    this.glare.position.copy(sunDir).multiplyScalar(8);
    for (let i = 0; i < this.sheen.length; i++) {
      const streak = this.sheen[i]!;
      const facing = Math.max(0, sunDir.x * (i === 0 ? -1 : 1) * 0.6 + sunDir.y * 0.5 + 0.45);
      (streak.material as MeshBasicMaterial).opacity = 0.11 * sunlight * Math.min(1, facing);
    }
    this.stick.rotation.set(pitch * 0.22, 0, -yaw * 0.22);
    this.throttle.rotation.x = 0.35 - throttle * 0.7;
  }

  // -------------------------------------------------------------------------
  // Displays
  // -------------------------------------------------------------------------

  private glyph(ctx: CanvasRenderingContext2D, name: IconName, x: number, y: number, size: number, color: string): void {
    let paths = this.glyphs.get(name);
    if (!paths) {
      paths = iconPaths(name).map((p) => ({ path: new Path2D(p.d), solid: p.solid }));
      this.glyphs.set(name, paths);
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 24, size / 24);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    for (const p of paths) {
      if (p.solid) ctx.fill(p.path);
      else ctx.stroke(p.path);
    }
    ctx.restore();
  }

  /** Repaints the three displays. Pass null for a dark, powered-down panel. */
  draw(data: DashData | null): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.blink = !this.blink;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, ATLAS_W, ATLAS_H);
    for (const screen of Object.values(SCREENS)) {
      ctx.fillStyle = '#04090f';
      ctx.fillRect(screen.x, 0, screen.w, ATLAS_H);
      ctx.strokeStyle = 'rgba(111,214,255,0.22)';
      ctx.lineWidth = 2;
      ctx.strokeRect(screen.x + 1, 1, screen.w - 2, ATLAS_H - 2);
    }
    if (data) {
      this.drawScope(ctx, data);
      this.drawFlight(ctx, data);
      this.drawSystems(ctx, data);
    }
    this.texture.needsUpdate = true;
  }

  private drawScope(ctx: CanvasRenderingContext2D, data: DashData): void {
    const { x, w } = SCREENS.left;
    paintScope(ctx, x + w / 2, ATLAS_H / 2 - 4, 100, data.blips, data.blipCount, 1.7, data.noise);
  }

  private drawFlight(ctx: CanvasRenderingContext2D, data: DashData): void {
    const { x, w } = SCREENS.centre;
    const cx = x + w / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';

    // Top line: the course.
    if (data.navName) {
      ctx.fillStyle = GOOD;
      ctx.font = `600 25px ${FONT}`;
      ctx.fillText(fit(ctx, data.navName.toUpperCase(), w - 150), cx - 60, 36);
      ctx.fillStyle = INK;
      ctx.textAlign = 'right';
      ctx.fillText(data.navSub.split(' · ')[0] ?? '', x + w - 16, 36);
      ctx.textAlign = 'center';
    } else {
      ctx.fillStyle = DIM;
      ctx.font = `600 22px ${FONT}`;
      ctx.fillText('NO COURSE', cx, 36);
    }

    // Speed.
    const [value, unit] = formatSpeed(data.speed).split(' ');
    ctx.fillStyle = INK;
    ctx.font = `700 84px ${FONT}`;
    ctx.fillText(value ?? '', cx - 22, 138);
    const numberWidth = ctx.measureText(value ?? '').width;
    ctx.textAlign = 'left';
    ctx.fillStyle = DIM;
    ctx.font = `600 26px ${FONT}`;
    ctx.fillText(unit ?? '', cx - 22 + numberWidth / 2 + 8, 138);
    ctx.textAlign = 'center';

    // Speed tape, with a notch where the throttle is set.
    const left = x + 26;
    const span = w - 52;
    ctx.fillStyle = 'rgba(255,255,255,0.13)';
    ctx.fillRect(left, 160, span, 12);
    ctx.fillStyle = data.speedFraction > 1.02 ? ACCENT : INK;
    ctx.fillRect(left, 160, span * Math.max(0, Math.min(1, data.speedFraction)), 12);
    ctx.fillStyle = WARN;
    ctx.fillRect(left + span * Math.max(0, Math.min(1, data.throttle)) - 2, 153, 4, 26);

    // Bottom line: a warning if there is one, otherwise the flight state.
    if (data.warning) {
      if (this.blink) {
        ctx.fillStyle = DANGER;
        ctx.font = `700 26px ${FONT}`;
        ctx.fillText(data.warning, cx, 212);
      }
    } else if (data.status) {
      ctx.fillStyle = data.status === 'NEWTONIAN' ? WARN : ACCENT;
      ctx.font = `700 24px ${FONT}`;
      ctx.fillText(data.status, cx, 212);
    }
  }

  private drawSystems(ctx: CanvasRenderingContext2D, data: DashData): void {
    const { x, w } = SCREENS.right;
    const rows: readonly [IconName, number, string][] = [
      ['shield', data.shield, ACCENT],
      ['hull', data.hull, data.hull < 0.3 ? DANGER : '#f0f4f8'],
      ['power', data.energy, '#c08aff'],
    ];
    let y = 22;
    for (const [name, value, color] of rows) {
      this.glyph(ctx, name, x + 18, y, 30, color);
      ctx.fillStyle = 'rgba(255,255,255,0.13)';
      ctx.fillRect(x + 62, y + 9, w - 84, 12);
      ctx.fillStyle = color;
      ctx.fillRect(x + 62, y + 9, (w - 84) * Math.max(0, Math.min(1, value)), 12);
      y += 42;
    }
    ctx.textBaseline = 'alphabetic';
    if (data.targetName) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffb0a8';
      ctx.font = `600 22px ${FONT}`;
      ctx.fillText(fit(ctx, data.targetName.toUpperCase(), w - 40), x + 20, 172);
      ctx.fillStyle = 'rgba(255,255,255,0.13)';
      ctx.fillRect(x + 20, 184, w - 40, 9);
      ctx.fillRect(x + 20, 199, w - 40, 9);
      ctx.fillStyle = ACCENT;
      ctx.fillRect(x + 20, 184, (w - 40) * Math.max(0, Math.min(1, data.targetShield)), 9);
      ctx.fillStyle = DANGER;
      ctx.fillRect(x + 20, 199, (w - 40) * Math.max(0, Math.min(1, data.targetHull)), 9);
    } else {
      this.glyph(ctx, 'missile', x + 18, 160, 34, data.missiles > 0 ? INK : DIM);
      ctx.textAlign = 'left';
      ctx.fillStyle = data.missiles > 0 ? INK : DIM;
      ctx.font = `700 34px ${FONT}`;
      ctx.fillText(String(data.missiles), x + 62, 190);
    }
  }
}

/** Shortens text with an ellipsis until it fits the given width. */
function fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut}…`;
}
