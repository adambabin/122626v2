import { Vector3, type PerspectiveCamera } from 'three';
import { add, credits, distance, el, setText, speed } from './dom';
import { icon, type IconName, iconText } from './icons';

/**
 * In-flight heads-up display. Plain DOM over the canvas: text stays crisp at
 * any render resolution and costs nothing on the GPU. Every setter is a no-op
 * when the value hasn't changed, and moving elements only touch `transform`.
 *
 * In the default "minimal" mode a readout is on screen only while it has
 * something to say: gauges while they are changing or not full, the scope
 * while there are hostiles, the course line while a course is set. From the
 * pilot's seat the gauges live on the dashboard instead. "Full" mode keeps
 * everything up, for players who prefer it.
 */

export type HudMode = 'minimal' | 'full';

/** How long a gauge stays up after it last moved, in milliseconds. */
const LINGER_MS = 3500;

export type MarkerKind = 'nav' | 'mission' | 'hostile' | 'locked' | 'missile' | 'ghost' | 'gate' | 'station' | 'unknown';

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
  private readonly status = el('div', 'hud-status');
  private readonly speedBox = el('div', 'hud-speed');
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
  /** Someone speaking on the radio: who, and what they say. One at a time; the rest wait their turn. */
  private readonly radioEl = el('div', 'radio');
  private readonly radioWho = el('b');
  private readonly radioText = el('span');
  private readonly radioQueue: { who: string; text: string }[] = [];
  private radioTimer = 0;
  private radioBusy = false;
  private readonly hintEl = el('div', 'hint');
  private readonly reticle = el('div', 'reticle');
  private readonly lead = el('div', 'lead');
  private readonly flash = el('div', 'flash');
  private readonly markers: MarkerEl[] = [];
  private markerCount = 0;
  private missionsKey = '';
  private hintText = '';
  private flashTimer = 0;
  private mode: HudMode = 'minimal';
  private cockpit = false;
  private threat = false;
  private gaugesMoved = -1e9;
  private creditsShown = -1;
  private creditsMoved = -1e9;
  private shownKey = '';
  width = 1;
  height = 1;
  private centre = 0.5;
  private floor = 1;
  /** A tall screen: the dashboard's side screens do not fit on it, so their readouts stay on the page. */
  private narrow = false;

  constructor(parent: HTMLElement) {
    const status = this.status;
    const gauges: readonly [IconName, string, string][] = [
      ['shield', 'shield', 'Shield'],
      ['hull', 'hull', 'Hull'],
      ['power', 'energy', 'Power'],
    ];
    for (const [glyph, cls, name] of gauges) {
      const row = el('div', `bar ${cls}`);
      const track = el('b');
      const fill = el('i');
      track.appendChild(fill);
      row.setAttribute('aria-label', name);
      row.appendChild(icon(glyph));
      row.appendChild(track);
      status.appendChild(row);
      this.bars.push({ fill, row, value: -1 });
    }
    this.radar.width = 132;
    this.radar.height = 132;
    this.radarCtx = this.radar.getContext('2d');

    const nav = el('div', 'hud-nav');
    add(this.radioEl, this.radioWho, this.radioText);
    this.radioEl.hidden = true;
    add(nav, this.navName, this.navSub, this.raceEl, this.warningEl, this.toasts, this.radioEl);

    const speedBox = this.speedBox;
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

    const left = el('div', 'hud-left');
    add(left, status, this.radar, this.creditsEl);
    add(this.root, this.flash, this.reticle, this.lead, left, nav, speedBox, side, this.hintEl);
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
    this.navName.parentElement!.classList.add('no-course');
    parent.appendChild(this.root);
    this.tick();
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
  }

  // -------------------------------------------------------------------------
  // What is on screen
  // -------------------------------------------------------------------------

  setMode(mode: HudMode): void {
    this.mode = mode;
    this.missionsKey = '';
    this.tick();
  }

  /** In the pilot's seat the dashboard carries the gauges, scope and speed. */
  setCockpit(cockpit: boolean): void {
    this.cockpit = cockpit;
  }

  /** Hostiles on the scope. */
  setThreat(threat: boolean): void {
    this.threat = threat;
  }

  /** True while the on-screen scope is showing (it is only drawn then). */
  get radarShown(): boolean {
    return !this.radar.classList.contains('off');
  }

  /** Applies the show / hide rules. Cheap; called a few times a second. */
  tick(): void {
    const full = this.mode === 'full';
    const onDash = this.cockpit && !full;
    const now = performance.now();
    let settled = true;
    for (const bar of this.bars) if (bar.value < 0.985) settled = false;
    // The dashboard's side screens carry the gauges and the scope, where there is room for them.
    const sides = onDash && !this.narrow;
    const gauges = !sides && (full || !settled || now - this.gaugesMoved < LINGER_MS);
    const scope = !sides && (full || this.threat);
    const money = full || now - this.creditsMoved < LINGER_MS;
    const key = `${gauges ? 1 : 0}${scope ? 1 : 0}${money ? 1 : 0}${onDash ? 1 : 0}`;
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.status.classList.toggle('off', !gauges);
    this.radar.classList.toggle('off', !scope);
    this.creditsEl.classList.toggle('off', !money);
    this.speedBox.classList.toggle('off', onDash);
    // The dashboard also carries the course and the locked target.
    this.root.classList.toggle('dash', onDash);
  }

  /**
   * @param centre where the middle of the view falls, from the top (it is above the middle of a tall screen)
   * @param floor how far down the screen markers for things out of view may sit (a tall screen keeps its lower part for the thumb)
   */
  resize(width: number, height: number, centre = height / 2, floor = height): void {
    this.width = width;
    this.height = height;
    this.centre = centre;
    this.floor = floor;
    this.narrow = floor < height;
    this.tick();
  }

  setBars(shield: number, hull: number, energy: number): void {
    const values = [shield, hull, energy];
    for (let i = 0; i < 3; i++) {
      const bar = this.bars[i]!;
      const v = Math.max(0, Math.min(1, values[i]!));
      if (Math.abs(v - bar.value) < 0.004) continue;
      if (bar.value >= 0) this.gaugesMoved = performance.now();
      bar.value = v;
      bar.fill.style.transform = `scaleX(${v.toFixed(3)})`;
      if (i === 1) bar.row.classList.toggle('low', v < 0.3);
    }
  }

  setCredits(amount: number): void {
    if (amount === this.creditsShown) return;
    if (this.creditsShown >= 0) this.creditsMoved = performance.now();
    this.creditsShown = amount;
    setText(this.creditsEl, credits(amount));
  }

  /** @param sub flight state worth calling out (cruise, boost, assist off); empty when there is nothing to say */
  setSpeed(value: number, sub: string): void {
    setText(this.speedEl, speed(value));
    setText(this.speedSub, sub);
  }

  /** @param name the course or race in progress, or null when there is none */
  setNav(name: string | null, sub = ''): void {
    this.navName.parentElement!.classList.toggle('no-course', name === null);
    setText(this.navName, name ?? '');
    setText(this.navSub, name === null ? '' : sub);
  }

  /**
   * @param split the gap to the pilot's best run at the last gate ("−0.42"), or '' for none
   * @param ahead whether that gap is in the pilot's favour
   */
  setRace(text: string | null, split = '', ahead = true): void {
    this.raceEl.hidden = text === null;
    if (text === null) return;
    setText(this.raceEl, split ? `${text}  ${split}` : text);
    const state = split ? (ahead ? 'ahead' : 'behind') : '';
    if (this.raceEl.dataset.split !== state) this.raceEl.dataset.split = state;
  }

  setWarning(text: string | null): void {
    this.warningEl.hidden = text === null;
    if (text !== null) setText(this.warningEl, text);
  }

  /** @param text may name icons in braces, e.g. "Hold {boost} for a burst." */
  setHint(text: string | null): void {
    this.hintEl.hidden = text === null;
    if (text === null || text === this.hintText) return;
    this.hintText = text;
    this.hintEl.replaceChildren(...iconText(text));
  }

  setTarget(name: string | null, shield = 0, hull = 0): void {
    this.targetBox.hidden = name === null;
    if (name === null) return;
    setText(this.targetName, name);
    this.targetBars[0]!.style.transform = `scaleX(${Math.max(0, shield).toFixed(2)})`;
    this.targetBars[1]!.style.transform = `scaleX(${Math.max(0, hull).toFixed(2)})`;
  }

  /** @param lines active contracts; in minimal mode only the `urgent` ones are listed */
  setMissions(lines: readonly { title: string; detail: string; urgent: boolean }[]): void {
    const shown = this.mode === 'full' ? lines : lines.filter((l) => l.urgent);
    const key = shown.map((l) => `${l.title}|${l.detail}`).join('\n');
    if (key === this.missionsKey) return;
    this.missionsKey = key;
    this.missionsEl.replaceChildren(
      ...shown.map((line) => {
        const row = el('div');
        add(row, el('b', '', line.title), ` ${line.detail}`);
        return row;
      }),
    );
  }

  /** @param hold milliseconds on screen; longer for text that has to be read, not glanced at */
  toast(text: string, kind: 'info' | 'good' | 'bad' = 'info', hold = 3200): void {
    const node = el('div', `toast ${kind === 'info' ? '' : kind}`, text);
    this.toasts.appendChild(node);
    while (this.toasts.childElementCount > (this.mode === 'full' ? 3 : 2)) this.toasts.firstElementChild?.remove();
    window.setTimeout(() => node.classList.add('out'), hold);
    window.setTimeout(() => node.remove(), hold + 500);
  }

  /**
   * A line spoken on the radio. Each stays up long enough to read, and one
   * that comes while another is up waits for it.
   * @returns true when it is shown at once, so that it can be given a sound
   */
  radio(who: string, text: string): boolean {
    const queue = this.radioQueue;
    // Talk must keep up with the flying: with two already waiting, the older of them is stale by the time it would be heard.
    if (queue.length >= 2) queue.shift();
    queue.push({ who, text });
    if (this.radioBusy) return false;
    this.nextRadio();
    return true;
  }

  private nextRadio(): void {
    const line = this.radioQueue.shift();
    window.clearTimeout(this.radioTimer);
    this.radioBusy = line !== undefined;
    this.radioEl.hidden = !line;
    if (!line) return;
    this.radioWho.textContent = line.who;
    this.radioText.textContent = line.text;
    // Start the card's entrance again for each speaker.
    this.radioEl.classList.remove('in');
    void this.radioEl.offsetWidth;
    this.radioEl.classList.add('in');
    // Long enough to read; shorter when someone else is waiting to speak, so the talk keeps up with the flying.
    const hold = Math.min(6500, 1800 + line.text.length * 36);
    this.radioTimer = window.setTimeout(() => this.nextRadio(), this.radioQueue.length ? hold * 0.7 : hold);
  }

  /** What is on the radio just now, for tests: 'who: text', or '' when it is quiet. */
  get radioLine(): string {
    return this.radioBusy ? `${this.radioWho.textContent}: ${this.radioText.textContent}` : '';
  }

  /** Cuts the radio off: the pilot has docked, or is no longer there to hear it. */
  hushRadio(): void {
    this.radioQueue.length = 0;
    this.nextRadio();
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
      // Direction from the middle of the view; flipped when the point is behind us.
      let dx = x - this.width / 2;
      let dy = y - this.centre;
      if (!front) {
        dx = -dx;
        dy = -dy;
      }
      if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
      const room = dy > 0 ? this.floor - margin - this.centre : this.centre - margin;
      const scale = Math.min((this.width / 2 - margin) / Math.max(Math.abs(dx), 1e-6), Math.max(room, 1) / Math.max(Math.abs(dy), 1e-6));
      x = this.width / 2 + dx * scale;
      y = this.centre + dy * scale;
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
  /** @param noise static on the scope, 0 to 1: a nebula's interference */
  drawRadar(blips: readonly RadarBlip[], count: number, noise = 0): void {
    const ctx = this.radarCtx;
    if (!ctx || !this.radarShown) return;
    const size = this.radar.width;
    ctx.clearRect(0, 0, size, size);
    paintScope(ctx, size / 2, size / 2, size / 2 - 2, blips, count, 1, noise);
  }
}

/**
 * Paints the scope: a top-down view with ahead at the top. Shared by the
 * on-screen HUD and the dashboard display in the cockpit.
 */
export function paintScope(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, blips: readonly RadarBlip[], count: number, scale: number, noise = 0): void {
  ctx.lineWidth = 1.5 * scale;
  ctx.strokeStyle = 'rgba(111,214,255,0.4)';
  ctx.fillStyle = 'rgba(6,14,24,0.55)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(111,214,255,0.16)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius / 2, 0, Math.PI * 2);
  ctx.moveTo(cx, cy - radius + 2);
  ctx.lineTo(cx, cy + radius - 2);
  ctx.moveTo(cx - radius + 2, cy);
  ctx.lineTo(cx + radius - 2, cy);
  ctx.stroke();
  const colors = ['#ff5a4a', '#aab4c0', '#9ad0ff', '#5affa0'];
  for (let i = 0; i < count; i++) {
    const blip = blips[i]!;
    // Compress distance so far contacts still show at the rim.
    const flat = Math.hypot(blip.x, blip.z);
    const r = Math.min(1, Math.sqrt(flat / RADAR_RANGE)) * (radius - 4 * scale);
    const px = cx + (flat > 0 ? (blip.x / flat) * r : 0);
    const py = cy + (flat > 0 ? (blip.z / flat) * r : 0);
    ctx.fillStyle = colors[blip.kind]!;
    const s = (blip.kind === 0 ? 3.5 : 2.6) * scale;
    // Above the ship: filled. Below: hollow.
    if (blip.y >= 0) {
      ctx.fillRect(px - s, py - s, s * 2, s * 2);
    } else {
      ctx.strokeStyle = colors[blip.kind]!;
      ctx.strokeRect(px - s, py - s, s * 2, s * 2);
    }
  }
  // Static: specks scattered over the scope, more of them the worse the interference.
  if (noise > 0) {
    const specks = Math.round(70 * Math.min(1, noise));
    ctx.fillStyle = `rgba(190,225,255,${0.25 + 0.4 * Math.min(1, noise)})`;
    for (let i = 0; i < specks; i++) {
      const angle = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * (radius - 2 * scale);
      const s = (Math.random() < 0.15 ? 2.4 : 1.2) * scale;
      ctx.fillRect(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, s, s);
    }
  }
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(cx, cy - 6 * scale);
  ctx.lineTo(cx + 4 * scale, cy + 4 * scale);
  ctx.lineTo(cx - 4 * scale, cy + 4 * scale);
  ctx.fill();
}
