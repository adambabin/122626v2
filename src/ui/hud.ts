import { Vector3, type PerspectiveCamera } from 'three';
import { add, credits, distance, el, setText, speed } from './dom';

/**
 * In-flight heads-up display. Plain DOM over the canvas: text stays crisp at
 * any render resolution and costs nothing on the GPU. Every setter is a no-op
 * when the value hasn't changed, and moving elements only touch `transform`.
 */

export type MarkerKind = 'nav' | 'mission' | 'hostile' | 'locked' | 'gate' | 'station' | 'unknown';

interface MarkerEl {
  root: HTMLDivElement;
  label: HTMLElement;
  sub: HTMLElement;
  kind: string;
  shown: boolean;
}

export interface RadarBlip {
  /** Position relative to the ship, in the ship's frame (x right, y up, z back). */
  x: number;
  y: number;
  z: number;
  kind: 0 | 1 | 2 | 3; // hostile, traffic, station, nav
}

const MAX_MARKERS = 18;
const RADAR_RANGE = 7000;
const projected = new Vector3();

export class Hud {
  readonly root = el('div', 'hud');
  private readonly bars: { fill: HTMLElement; row: HTMLElement; value: number }[] = [];
  private readonly creditsEl = el('div', 'credits');
  private readonly radar = el('canvas', 'radar');
  private readonly radarCtx: CanvasRenderingContext2D | null;
  private readonly navName = el('div', 'nav-name');
  private readonly navSub = el('div', 'nav-sub');
  private readonly raceEl = el('div', 'race');
  private readonly warningEl = el('div', 'warning');
  private readonly toasts = el('div', 'toasts');
  private readonly speedEl = el('div', 'speed');
  private readonly speedSub = el('div', 'speed-sub');
  private readonly targetBox = el('div', 'target');
  private readonly targetName = el('div', 'target-name');
  private readonly targetBars: HTMLElement[] = [];
  private readonly missionsEl = el('div', 'missions');
  private readonly hintEl = el('div', 'hint');
  private readonly reticle = el('div', 'reticle');
  private readonly lead = el('div', 'lead');
  private readonly flash = el('div', 'flash');
  private readonly markers: MarkerEl[] = [];
  private markerCount = 0;
  private missionsKey = '';
  private flashTimer = 0;
  width = 1;
  height = 1;

  constructor(parent: HTMLElement) {
    const status = el('div', 'hud-status');
    for (const [name, cls] of [['SHD', 'shield'], ['HULL', 'hull'], ['PWR', 'energy']] as const) {
      const row = el('div', `bar ${cls}`);
      const track = el('b');
      const fill = el('i');
      track.appendChild(fill);
      add(row, el('span', '', name), track);
      status.appendChild(row);
      this.bars.push({ fill, row, value: -1 });
    }
    add(status, this.creditsEl, this.radar);
    this.radar.width = 132;
    this.radar.height = 132;
    this.radarCtx = this.radar.getContext('2d');

    const nav = el('div', 'hud-nav');
    add(nav, this.navName, this.navSub, this.raceEl, this.warningEl, this.toasts);

    const speedBox = el('div', 'hud-speed');
    add(speedBox, this.speedEl, this.speedSub);

    const side = el('div', 'hud-side');
    this.targetBox.appendChild(this.targetName);
    for (const cls of ['shield', 'hull']) {
      const row = el('div', `bar ${cls}`);
      const track = el('b');
      const fill = el('i');
      track.appendChild(fill);
      row.appendChild(track);
      this.targetBox.appendChild(row);
      this.targetBars.push(fill);
    }
    add(side, this.targetBox, this.missionsEl);

    add(this.root, this.flash, this.reticle, this.lead, status, nav, speedBox, side, this.hintEl);
    for (let i = 0; i < MAX_MARKERS; i++) {
      const root = el('div', 'marker');
      const text = el('span');
      const label = el('b');
      const sub = el('small');
      add(text, label, sub);
      add(root, el('i'), text);
      root.hidden = true;
      this.root.appendChild(root);
      this.markers.push({ root, label, sub, kind: '', shown: false });
    }
    this.targetBox.hidden = true;
    this.hintEl.hidden = true;
    this.raceEl.hidden = true;
    this.warningEl.hidden = true;
    this.lead.hidden = true;
    parent.appendChild(this.root);
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  setBars(shield: number, hull: number, energy: number): void {
    const values = [shield, hull, energy];
    for (let i = 0; i < 3; i++) {
      const bar = this.bars[i]!;
      const v = Math.max(0, Math.min(1, values[i]!));
      if (Math.abs(v - bar.value) < 0.004) continue;
      bar.value = v;
      bar.fill.style.transform = `scaleX(${v.toFixed(3)})`;
      if (i === 1) bar.row.classList.toggle('low', v < 0.3);
    }
  }

  setCredits(amount: number): void {
    setText(this.creditsEl, credits(amount));
  }

  setSpeed(value: number, sub: string): void {
    setText(this.speedEl, speed(value));
    setText(this.speedSub, sub);
  }

  setNav(name: string, sub: string): void {
    setText(this.navName, name);
    setText(this.navSub, sub);
  }

  setRace(text: string | null): void {
    this.raceEl.hidden = text === null;
    if (text !== null) setText(this.raceEl, text);
  }

  setWarning(text: string | null): void {
    this.warningEl.hidden = text === null;
    if (text !== null) setText(this.warningEl, text);
  }

  setHint(text: string | null): void {
    this.hintEl.hidden = text === null;
    if (text !== null) setText(this.hintEl, text);
  }

  setTarget(name: string | null, shield = 0, hull = 0): void {
    this.targetBox.hidden = name === null;
    if (name === null) return;
    setText(this.targetName, name);
    this.targetBars[0]!.style.transform = `scaleX(${Math.max(0, shield).toFixed(2)})`;
    this.targetBars[1]!.style.transform = `scaleX(${Math.max(0, hull).toFixed(2)})`;
  }

  setMissions(lines: readonly { title: string; detail: string }[]): void {
    const key = lines.map((l) => `${l.title}|${l.detail}`).join('\n');
    if (key === this.missionsKey) return;
    this.missionsKey = key;
    this.missionsEl.replaceChildren(
      ...lines.map((line) => {
        const row = el('div');
        add(row, el('b', '', line.title), ` ${line.detail}`);
        return row;
      }),
    );
  }

  toast(text: string, kind: 'info' | 'good' | 'bad' = 'info'): void {
    const node = el('div', `toast ${kind === 'info' ? '' : kind}`, text);
    this.toasts.appendChild(node);
    while (this.toasts.childElementCount > 3) this.toasts.firstElementChild?.remove();
    window.setTimeout(() => node.classList.add('out'), 3200);
    window.setTimeout(() => node.remove(), 3700);
  }

  flashDamage(): void {
    this.flash.classList.add('on');
    window.clearTimeout(this.flashTimer);
    this.flashTimer = window.setTimeout(() => this.flash.classList.remove('on'), 60);
  }

  // -------------------------------------------------------------------------
  // World-anchored elements
  // -------------------------------------------------------------------------

  /** Projects a world point to CSS pixels. Returns false when it is behind the camera. */
  private project(camera: PerspectiveCamera, world: Vector3): boolean {
    projected.copy(world).applyMatrix4(camera.matrixWorldInverse);
    const behind = projected.z > -1;
    projected.applyMatrix4(camera.projectionMatrix);
    projected.x = (projected.x * 0.5 + 0.5) * this.width;
    projected.y = (-projected.y * 0.5 + 0.5) * this.height;
    return !behind;
  }

  setReticle(camera: PerspectiveCamera, world: Vector3): void {
    const visible = this.project(camera, world);
    this.reticle.hidden = !visible;
    if (visible) this.reticle.style.transform = `translate3d(${projected.x.toFixed(1)}px, ${projected.y.toFixed(1)}px, 0)`;
  }

  setLead(camera: PerspectiveCamera, world: Vector3 | null): void {
    const visible = world !== null && this.project(camera, world);
    this.lead.hidden = !visible;
    if (visible) this.lead.style.transform = `translate3d(${projected.x.toFixed(1)}px, ${projected.y.toFixed(1)}px, 0) rotate(45deg)`;
  }

  beginMarkers(): void {
    this.markerCount = 0;
  }

  /**
   * Places a marker over a world position. Off-screen markers slide to the
   * screen edge so the player always knows which way to turn.
   */
  marker(camera: PerspectiveCamera, world: Vector3, kind: MarkerKind, label: string, range: number, pin: boolean): void {
    if (this.markerCount >= MAX_MARKERS) return;
    const front = this.project(camera, world);
    let x = projected.x;
    let y = projected.y;
    const margin = 34;
    const inside = front && x > margin && x < this.width - margin && y > margin && y < this.height - margin;
    if (!inside) {
      if (!pin) return;
      // Direction from screen centre; flipped when the point is behind us.
      let dx = x - this.width / 2;
      let dy = y - this.height / 2;
      if (!front) {
        dx = -dx;
        dy = -dy;
      }
      if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
      const scale = Math.min((this.width / 2 - margin) / Math.max(Math.abs(dx), 1e-6), (this.height / 2 - margin) / Math.max(Math.abs(dy), 1e-6));
      x = this.width / 2 + dx * scale;
      y = this.height / 2 + dy * scale;
    }
    const marker = this.markers[this.markerCount++]!;
    const cls = `marker ${kind}${inside ? '' : ' edge'}`;
    if (marker.kind !== cls) {
      marker.kind = cls;
      marker.root.className = cls;
    }
    if (!marker.shown) {
      marker.shown = true;
      marker.root.hidden = false;
    }
    setText(marker.label, label);
    setText(marker.sub, range >= 0 ? distance(range) : '');
    marker.root.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  }

  endMarkers(): void {
    for (let i = this.markerCount; i < MAX_MARKERS; i++) {
      const marker = this.markers[i]!;
      if (!marker.shown) continue;
      marker.shown = false;
      marker.root.hidden = true;
    }
  }

  /** Top-down scope: ahead is up. Called a few times a second, not every frame. */
  drawRadar(blips: readonly RadarBlip[], count: number): void {
    const ctx = this.radarCtx;
    if (!ctx) return;
    const size = this.radar.width;
    const half = size / 2;
    ctx.clearRect(0, 0, size, size);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(111,214,255,0.4)';
    ctx.fillStyle = 'rgba(6,14,24,0.55)';
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(111,214,255,0.16)';
    ctx.beginPath();
    ctx.arc(half, half, (half - 2) / 2, 0, Math.PI * 2);
    ctx.moveTo(half, 4);
    ctx.lineTo(half, size - 4);
    ctx.moveTo(4, half);
    ctx.lineTo(size - 4, half);
    ctx.stroke();
    const colors = ['#ff5a4a', '#aab4c0', '#9ad0ff', '#5affa0'];
    for (let i = 0; i < count; i++) {
      const blip = blips[i]!;
      // Compress distance so far contacts still show at the rim.
      const flat = Math.hypot(blip.x, blip.z);
      const r = Math.min(1, Math.sqrt(flat / RADAR_RANGE)) * (half - 6);
      const px = half + (flat > 0 ? (blip.x / flat) * r : 0);
      const py = half + (flat > 0 ? (blip.z / flat) * r : 0);
      ctx.fillStyle = colors[blip.kind]!;
      const s = blip.kind === 0 ? 3.5 : 2.6;
      // Above the ship: filled. Below: hollow.
      if (blip.y >= 0) {
        ctx.fillRect(px - s, py - s, s * 2, s * 2);
      } else {
        ctx.strokeStyle = colors[blip.kind]!;
        ctx.strokeRect(px - s, py - s, s * 2, s * 2);
      }
    }
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(half, half - 6);
    ctx.lineTo(half + 4, half + 4);
    ctx.lineTo(half - 4, half + 4);
    ctx.fill();
  }
}
