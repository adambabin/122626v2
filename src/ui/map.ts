import type { Vector3 } from 'three';
import { arrived, between, carriesOn, centredOn, CHART, doubleTap, fitting, framed, knots, leaned, neighbourhood, nextInKnot, opens, placeLabel, project, scaleBar, slid, touched, turned, zoomed, type ChartSize, type ChartView, type Knot, type LabelBox, type Mark } from '../systems/chart';
import { BODIES, bodyById, bodyPosition, CLOUDS, extraNavPoints, FIELDS, gateById, gateIn, navPointById, navPoints, routeDistance, starAt, starById, starOf, starPosition, STARS, type NavPoint, type StarDef } from '../world/data';
import { add, button, clear, clock, distance, el, hex, iconButton, onPress } from './dom';

/**
 * System map: a chart of one star system, plus a list of known destinations.
 * Selecting one and pressing "Set course" gives the nav computer (and the
 * cruise drive's auto-steer) a target.
 *
 * The chart is the orbital plane leaned back, so a station over a world's
 * pole shows above the world and not on top of it. One finger slides it, two
 * zoom and turn it, and it carries on a little when let go. Things too close
 * together to tell apart are drawn as one mark with a count; touching it
 * flies in until they come apart. A double tap comes closer anywhere.
 *
 * The chart opens on the system the ship is in. Once the pilot has found
 * anything on the far side of the jump gate, a button in the header turns to
 * that system's chart and back; a course set there is flown by way of the gate.
 *
 * Getting out is deliberately hard to miss: a wide "Back to flight" button
 * sits under the right thumb at the bottom of the side panel, there is a close
 * button in the header, and the map key and Escape close it too.
 */

export interface MapState {
  player: Vector3;
  heading: Vector3;
  discovered: ReadonlySet<string>;
  /** Ids to show even if undiscovered (mission targets). */
  revealed: ReadonlySet<string>;
  navTarget: string | null;
  raceBest: Readonly<Record<string, number>>;
  /** By station id: what in the hold sells best there, as lines ready to show. */
  sales: Readonly<Record<string, readonly string[]>>;
  /** Ground somebody holds, or that has been won back: drawn as rings on the chart. */
  sectors: readonly MapSector[];
}

export interface MapSector {
  name: string;
  centre: Vector3;
  radius: number;
  /** Held by an enemy, free, or free and being raided. */
  standing: 'held' | 'free' | 'raid';
  /** A few words under the name: who holds it, or how long a raid has left. Empty for ground with no story yet. */
  note: string;
}

export interface MapHost {
  setCourse(id: string | null): void;
  closeMap(): void;
  sound(kind: 'click'): void;
}

const TYPE_LABEL: Record<NavPoint['type'], string> = {
  star: 'Star',
  planet: 'Planet',
  moon: 'Moon',
  station: 'Station',
  field: 'Asteroid field',
  poi: 'Point of interest',
  race: 'Race course',
  gate: 'Jump gate',
};

const EXTENT = 1_600_000;

/** What leads when marks are drawn as one: the bigger and the more useful first. */
const RANK: Record<NavPoint['type'], number> = { star: 80, planet: 70, gate: 65, station: 60, moon: 50, field: 40, poi: 35, race: 30 };

/** Two fingers have to twist this far (radians) before the chart starts to turn, so a pinch does not turn it by accident. */
const TWIST = 0.16;

function shade(color: number, k: number): string {
  const channel = (shift: number) => Math.max(0, Math.min(255, Math.round(((color >> shift) & 255) * k)));
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`;
}

export class MapScreen {
  private readonly overlay = el('div', 'overlay');
  private readonly canvas = el('canvas', 'map-canvas');
  private readonly info = el('div', 'map-info');
  private readonly list = el('div', 'map-list');
  private state: MapState | null = null;
  private selected: NavPoint | null = null;
  private points: NavPoint[] = [];
  /** The system whose chart is on show. */
  private view: StarDef = STARS[0]!;
  private readonly title = el('h2', '', '');
  private readonly other: HTMLButtonElement;
  private readonly depthButton: HTMLButtonElement;
  /** Where the chart is looking from, and where it is flying to, if it is. */
  private at: ChartView = { x: 0, z: 0, scale: 2000, yaw: 0, tilt: CHART.tilt };
  private goal: ChartView | null = null;
  /** Shown leaned back, with heights; or flat from straight above. */
  private depth = true;
  /** What a let-go drag is still carrying the chart along at, in points a second. */
  private drift = { x: 0, y: 0 };
  private cssWidth = 1;
  private cssHeight = 1;
  private readonly pointers = new Map<number, { x: number; y: number; time: number }>();
  private dragMoved = 0;
  private pinch = { span: 0, angle: 0, x: 0, y: 0, twist: 0, turning: false };
  private lastTap = { time: 0, x: 0, y: 0 };
  /** The marks as last drawn, for telling what a touch lands on. */
  private drawn: Knot<NavPoint>[] = [];
  private frame = 0;
  private frameTime = 0;

  constructor(
    parent: HTMLElement,
    private readonly host: MapHost,
  ) {
    const panel = el('div', 'panel');
    const head = el('div', 'panel-head');
    head.appendChild(this.title);
    this.other = iconButton('tool', 'gate', 'Other system', () => this.turnTo(this.far()), { instant: true });
    const close = () => {
      this.host.sound('click');
      this.host.closeMap();
    };
    add(head, this.other, iconButton('close', 'close', 'Close map', close, { instant: true }));
    // The chart's own tools ride on it, down the edge under the left thumb.
    const tools = el('div', 'map-tools');
    this.depthButton = iconButton('tool on', 'depth', 'Flat chart', () => this.lean());
    add(
      tools,
      iconButton('tool', 'plus', 'Zoom in', () => this.zoom(1 / 1.8)),
      iconButton('tool', 'minus', 'Zoom out', () => this.zoom(1.8)),
      iconButton('tool', 'fit', 'Whole system', () => this.wholeSystem()),
      this.depthButton,
      iconButton('tool', 'target', 'Centre on my ship', () => this.focusPlayer()),
    );
    const wrap = el('div', 'map-wrap');
    const chart = el('div', 'map-chart');
    const side = el('div', 'map-side');
    const foot = el('div', 'map-foot');
    foot.appendChild(iconButton('pill primary wide', 'play', 'Back to flight', close, { instant: true, text: true }));
    add(side, this.info, this.list, foot);
    add(chart, this.canvas, tools);
    add(wrap, chart, side);
    add(panel, head, wrap);
    this.overlay.appendChild(panel);
    this.overlay.hidden = true;
    parent.appendChild(this.overlay);
    this.bind();
  }

  get open(): boolean {
    return !this.overlay.hidden;
  }

  show(state: MapState): void {
    this.state = state;
    this.overlay.hidden = false;
    const target = state.navTarget ? navPointById(state.navTarget) : undefined;
    this.selected = target ?? null;
    this.turnTo(starAt(state.player), true);
  }

  /** The system on the far side of the gate from the one on show. */
  private far(): StarDef {
    return starById(gateById(gateIn(this.view).twin).star);
  }

  /** Whether the pilot has anything to look at in a system: they are in it, or have found or been sent to something there. */
  private known(star: StarDef): boolean {
    const state = this.state;
    if (!state) return false;
    if (starAt(state.player) === star) return true;
    return navPoints().some((p) => starAt(p.pos) === star && (state.discovered.has(p.id) || state.revealed.has(p.id)));
  }

  /** Puts a system's chart on show. */
  private turnTo(star: StarDef, quiet = false): void {
    const state = this.state;
    if (!state) return;
    if (!quiet) this.host.sound('click');
    this.view = star;
    this.title.textContent = `${star.name} System`;
    const far = this.far();
    this.other.hidden = !this.known(far);
    this.other.setAttribute('aria-label', `Chart of the ${far.name} system`);
    // A hold of the pilot's own is on the chart with the stations.
    this.points = [...navPoints(), ...extraNavPoints()].filter((p) => starAt(p.pos) === star && (p.type !== 'poi' || state.discovered.has(p.id) || state.revealed.has(p.id)));
    this.fit();
    this.buildList();
    this.renderInfo();
    this.requestDraw();
  }

  /** How far the ship has to fly to reach a point: by way of the gates when it is in the other system. */
  private range(point: NavPoint): number {
    const state = this.state!;
    return Math.max(0, routeDistance(state.player, point.pos) - point.radius);
  }

  hide(): void {
    this.overlay.hidden = true;
    this.state = null;
    this.pointers.clear();
  }

  // -------------------------------------------------------------------------
  // View
  // -------------------------------------------------------------------------

  private measure(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.cssWidth = Math.max(1, rect.width);
    this.cssHeight = Math.max(1, rect.height);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(this.cssWidth * dpr);
    const h = Math.round(this.cssHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private size(): ChartSize {
    return { width: this.cssWidth, height: this.cssHeight };
  }

  /** The furthest out the chart goes: a little more than the whole system. */
  private widest(): number {
    return (EXTENT * 2.4) / Math.min(this.cssWidth, this.cssHeight);
  }

  /** The view that shows the whole of the system on show, north up. */
  private whole(): ChartView {
    const star = starPosition(this.view);
    const tilt = this.depth ? CHART.tilt : 0;
    // Leaned back, the far side of the system takes less of the screen's height.
    const scale = Math.max((EXTENT * 2) / this.cssWidth, (EXTENT * 2 * Math.cos(tilt)) / this.cssHeight) * 1.06;
    return { x: star.x, z: star.z, scale: Math.min(this.widest(), scale), yaw: 0, tilt };
  }

  private fit(): void {
    this.measure();
    this.at = this.whole();
    this.goal = null;
    this.drift.x = this.drift.y = 0;
  }

  /** Sends the chart somewhere; it flies there over the next few frames. */
  private fly(to: ChartView): void {
    this.goal = to;
    this.drift.x = this.drift.y = 0;
    this.requestDraw();
  }

  private wholeSystem(): void {
    this.host.sound('click');
    this.fly(this.whole());
  }

  /** Leans the chart back to show heights, or lays it flat. */
  private lean(): void {
    this.host.sound('click');
    this.depth = !this.depth;
    this.depthButton.classList.toggle('on', this.depth);
    this.depthButton.setAttribute('aria-label', this.depth ? 'Flat chart' : 'Chart in depth');
    this.fly(leaned(this.goal ?? this.at, this.depth ? CHART.tilt : 0));
  }

  private focusPlayer(): void {
    if (!this.state) return;
    // The ship may be on the other chart.
    const home = starAt(this.state.player);
    if (home !== this.view) this.turnTo(home, true);
    this.host.sound('click');
    this.fly(centredOn({ ...this.at, scale: Math.min(this.at.scale, 160) }, this.size(), this.state.player));
  }

  private zoom(factor: number): void {
    this.fly(zoomed(this.goal ?? this.at, this.size(), factor, this.cssWidth / 2, this.cssHeight / 2, this.widest()));
  }

  private bind(): void {
    const canvas = this.canvas;
    const local = (event: PointerEvent | WheelEvent) => {
      const rect = canvas.getBoundingClientRect();
      // The event's own time, not the time it was handled: a busy frame must not turn a flick into a rest.
      return { x: event.clientX - rect.left, y: event.clientY - rect.top, time: event.timeStamp };
    };
    const twoFingers = () => {
      const [a, b] = [...this.pointers.values()];
      return { span: Math.hypot(a!.x - b!.x, a!.y - b!.y), angle: Math.atan2(b!.y - a!.y, b!.x - a!.x), x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
    };
    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture?.(event.pointerId);
      this.pointers.set(event.pointerId, local(event));
      // A finger on the chart takes hold of it: whatever it was doing stops.
      this.goal = null;
      this.drift.x = this.drift.y = 0;
      if (this.pointers.size === 1) this.dragMoved = 0;
      if (this.pointers.size === 2) {
        this.pinch = { ...twoFingers(), twist: 0, turning: false };
        this.dragMoved = 99;
      }
    });
    canvas.addEventListener('pointermove', (event) => {
      const previous = this.pointers.get(event.pointerId);
      if (!previous) return;
      const now = local(event);
      this.pointers.set(event.pointerId, now);
      const size = this.size();
      if (this.pointers.size === 1) {
        this.at = slid(this.at, size, previous.x, previous.y, now.x, now.y);
        this.dragMoved += Math.abs(now.x - previous.x) + Math.abs(now.y - previous.y);
        // Keep a running idea of how fast the finger is going, for letting go.
        const dt = Math.max(1, now.time - previous.time) / 1000;
        const keep = Math.exp(-dt * 18);
        this.drift.x = this.drift.x * keep + ((now.x - previous.x) / dt) * (1 - keep);
        this.drift.y = this.drift.y * keep + ((now.y - previous.y) / dt) * (1 - keep);
        this.requestDraw();
      } else if (this.pointers.size === 2) {
        const held = twoFingers();
        const pinch = this.pinch;
        // The plane goes with the fingers, grows as they part, and turns as they twist.
        this.at = slid(this.at, size, pinch.x, pinch.y, held.x, held.y);
        if (pinch.span > 0 && held.span > 0) this.at = zoomed(this.at, size, pinch.span / held.span, held.x, held.y, this.widest());
        const twist = Math.atan2(Math.sin(held.angle - pinch.angle), Math.cos(held.angle - pinch.angle));
        pinch.twist += twist;
        if (!pinch.turning && Math.abs(pinch.twist) > TWIST) pinch.turning = true;
        else if (pinch.turning) this.at = turned(this.at, size, twist, held.x, held.y);
        this.pinch = { ...held, twist: pinch.twist, turning: pinch.turning };
        this.dragMoved = 99;
        this.requestDraw();
      }
    });
    const up = (event: PointerEvent) => {
      const at = this.pointers.get(event.pointerId);
      this.pointers.delete(event.pointerId);
      if (!at) return;
      if (this.pointers.size > 0) {
        // One finger of two has lifted: the other carries on sliding from where it is.
        this.drift.x = this.drift.y = 0;
        return;
      }
      if (event.type !== 'pointerup') {
        this.drift.x = this.drift.y = 0;
        return;
      }
      if (this.dragMoved < 8) {
        this.drift.x = this.drift.y = 0;
        this.tap(at.x, at.y, event.timeStamp);
      } else if (this.dragMoved >= 99 || !carriesOn(Math.hypot(this.drift.x, this.drift.y), event.timeStamp - at.time)) {
        // Two fingers, a finger that had come to rest, or a slow slide: the chart stays where it was put.
        this.drift.x = this.drift.y = 0;
      } else {
        this.requestDraw();
      }
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      const at = local(event);
      this.goal = null;
      this.at = zoomed(this.at, this.size(), event.deltaY > 0 ? 1.2 : 1 / 1.2, at.x, at.y, this.widest());
      this.requestDraw();
    }, { passive: false });
    window.addEventListener('resize', () => {
      if (this.open) this.requestDraw();
    });
  }

  /** A tap picks what is under it; a second tap on the same spot comes closer. */
  private tap(px: number, py: number, now: number): void {
    const again = this.lastTap.time > 0 && doubleTap(now - this.lastTap.time, Math.hypot(px - this.lastTap.x, py - this.lastTap.y));
    this.lastTap = { time: again ? 0 : now, x: px, y: py };
    if (again) {
      this.fly(zoomed(this.goal ?? this.at, this.size(), 1 / CHART.dive, px, py, this.widest()));
      return;
    }
    this.pick(px, py);
  }

  private pick(px: number, py: number): void {
    const knot = touched(this.drawn, px, py);
    if (!knot) return;
    if (knot.rest.length === 0) {
      this.select(knot.lead.item, false);
      return;
    }
    // Several things drawn as one: fly in until they come apart. If they will not, step through them.
    const opened = framed(this.at, this.size(), [knot.lead, ...knot.rest].map((mark) => fitting(mark.item)), this.widest());
    if (opens(this.at, opened)) {
      const held = [knot.lead, ...knot.rest].find((mark) => mark.item === this.selected);
      this.select(held ? held.item : knot.lead.item, false);
      this.fly(opened);
    } else {
      this.select(nextInKnot(knot, this.selected), false);
    }
  }

  /** @param visit fly the chart to the thing and what stands round it */
  private select(point: NavPoint, visit: boolean): void {
    this.host.sound('click');
    this.selected = point;
    if (visit) this.fly(neighbourhood(this.goal ?? this.at, this.size(), point.pos, point.radius, this.widest()));
    this.renderInfo();
    for (const child of Array.from(this.list.children)) child.classList.toggle('on', (child as HTMLElement).dataset.id === point.id);
    this.requestDraw();
  }

  // -------------------------------------------------------------------------
  // Side panel
  // -------------------------------------------------------------------------

  private renderInfo(): void {
    const state = this.state;
    clear(this.info);
    if (!state) return;
    const point = this.selected;
    if (!point) {
      add(this.info, el('h4', '', 'No course set'), el('p', 'muted', 'Tap a world to look closer, or pick a destination below. Pinch to zoom, twist to turn.'));
      // With cargo aboard, say where it is worth most.
      for (const lines of Object.values(state.sales)) for (const line of lines) this.info.appendChild(el('p', 'tip', line));
      return;
    }
    const visited = state.discovered.has(point.id);
    this.info.appendChild(el('h4', '', point.name));
    const away = starAt(point.pos) !== starAt(state.player);
    this.info.appendChild(el('p', 'muted', `${TYPE_LABEL[point.type]} · ${distance(this.range(point))}${away ? ' by the gate' : ''}${visited ? '' : ' · unvisited'}`));
    this.info.appendChild(el('p', '', visited || point.type === 'station' ? point.blurb : 'No survey data yet. Fly there to chart it.'));
    for (const line of state.sales[point.id] ?? []) this.info.appendChild(el('p', 'tip', line));
    // Whose ground it stands on, where the League's war has reached it.
    const ground = state.sectors.find((sector) => sector.note && sector.centre.distanceToSquared(point.pos) <= sector.radius * sector.radius);
    if (ground) this.info.appendChild(el('p', ground.standing === 'free' ? 'tip' : 'warn', `${ground.name}: ${ground.note.charAt(0).toLowerCase()}${ground.note.slice(1)}`));
    if (point.type === 'race') {
      const best = state.raceBest[point.id];
      this.info.appendChild(el('p', 'muted', best ? `Your best: ${clock(best)}` : 'No time set. Fly through the green gate to start.'));
    }
    const row = el('div', 'menu-row');
    const isTarget = state.navTarget === point.id;
    row.appendChild(
      button(`pill ${isTarget ? '' : 'primary'}`, isTarget ? 'Clear course' : 'Set course', () => {
        this.host.sound('click');
        this.host.setCourse(isTarget ? null : point.id);
        if (!isTarget) this.host.closeMap();
        else {
          state.navTarget = null;
          this.renderInfo();
          this.requestDraw();
        }
      }),
    );
    this.info.appendChild(row);
    // What else is hereabouts: a tap away, however tightly it is packed on the chart.
    const near = this.nearby(point);
    if (near.length) {
      const strip = el('div', 'map-near');
      strip.appendChild(el('small', '', 'Close by'));
      for (const other of near) strip.appendChild(button('near', other.name, () => this.select(other, true)));
      this.info.appendChild(strip);
    }
  }

  /** The few known places nearest a point, near enough to share its neighbourhood. */
  private nearby(point: NavPoint): NavPoint[] {
    const reach = Math.max(point.radius * 8, 60_000);
    return this.points
      .filter((other) => other !== point && other.type !== 'star')
      .map((other) => ({ other, d: other.pos.distanceTo(point.pos) }))
      .filter((entry) => entry.d < reach)
      .sort((a, b) => a.d - b.d)
      .slice(0, 4)
      .map((entry) => entry.other);
  }

  private buildList(): void {
    const state = this.state;
    clear(this.list);
    if (!state) return;
    const sorted = [...this.points].filter((p) => p.type !== 'star').sort((a, b) => this.range(a) - this.range(b));
    for (const point of sorted) {
      const item = el('button', 'map-item');
      item.type = 'button';
      item.dataset.id = point.id;
      if (this.selected === point) item.classList.add('on');
      add(item, el('span', '', point.name), el('small', '', distance(this.range(point))));
      onPress(item, () => this.select(point, true));
      this.list.appendChild(item);
    }
  }

  // -------------------------------------------------------------------------
  // Chart
  // -------------------------------------------------------------------------

  private requestDraw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame((time) => {
      this.frame = 0;
      const dt = this.frameTime ? Math.min(0.05, (time - this.frameTime) / 1000) : 1 / 60;
      this.frameTime = time;
      const moving = this.step(dt);
      this.draw();
      if (moving) this.requestDraw();
      else this.frameTime = 0;
    });
  }

  /** Carries the chart on toward where it is flying, or along with a drag just let go. Returns whether it is still moving. */
  private step(dt: number): boolean {
    if (this.goal) {
      this.at = between(this.at, this.goal, 1 - Math.exp(-dt * 9));
      if (arrived(this.at, this.goal)) {
        this.at = this.goal;
        this.goal = null;
      }
      return this.goal !== null;
    }
    if (this.pointers.size === 0 && (this.drift.x !== 0 || this.drift.y !== 0)) {
      const cx = this.cssWidth / 2;
      const cy = this.cssHeight / 2;
      this.at = slid(this.at, this.size(), cx, cy, cx + this.drift.x * dt, cy + this.drift.y * dt);
      const keep = Math.exp(-dt * 4.5);
      this.drift.x *= keep;
      this.drift.y *= keep;
      if (Math.hypot(this.drift.x, this.drift.y) < 14) this.drift.x = this.drift.y = 0;
      return this.drift.x !== 0 || this.drift.y !== 0;
    }
    return false;
  }

  /** For tests and the debug overlay: where the chart is looking and what it has drawn as one. */
  debugChart(): { view: ChartView; flying: boolean; depth: boolean; selected: string | null; knots: { lead: string; rest: string[]; x: number; y: number }[] } {
    return {
      view: { ...this.at },
      flying: this.goal !== null || this.drift.x !== 0 || this.drift.y !== 0,
      depth: this.depth,
      selected: this.selected?.id ?? null,
      knots: this.drawn.map((knot) => ({ lead: knot.lead.item.id, rest: knot.rest.map((mark) => mark.item.id), x: Math.round(knot.lead.x), y: Math.round(knot.lead.y) })),
    };
  }

  private draw(): void {
    const state = this.state;
    const ctx = this.canvas.getContext('2d');
    if (!state || !ctx) return;
    this.measure();
    const size = this.size();
    const view = this.at;
    const lean = Math.cos(view.tilt);
    const at = (x: number, y: number, z: number) => project(view, size, x, y, z);
    const dpr = this.canvas.width / this.cssWidth;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
    ctx.font = '600 11px -apple-system, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    const sun = starPosition(this.view);
    const sunAt = at(sun.x, sun.y, sun.z);

    // Orbits: circles on the plane, so ovals once it leans back.
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(111,214,255,0.13)';
    for (const body of BODIES) {
      if (starOf(body) !== this.view) continue;
      const parent = body.parent ? bodyPosition(body.parent) : sun;
      const own = bodyPosition(body.id);
      const c = at(parent.x, own.y, parent.z);
      const r = body.orbit / view.scale;
      if (r < 6 || r > 6000) continue;
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, r, r * lean, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Asteroid fields as hazy patches.
    for (const field of FIELDS) {
      if (!this.points.some((p) => p.id === field.id)) continue;
      const c = at(field.center[0], field.center[1], field.center[2]);
      const r = Math.max(5, field.radius / view.scale);
      ctx.fillStyle = field.ice ? 'rgba(170,210,240,0.16)' : 'rgba(190,160,130,0.16)';
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, r, Math.max(3, r * Math.max(lean, 0.5)), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Whose ground it is: a broken red ring round what an enemy holds, a green one round what has been won back.
    for (const sector of state.sectors) {
      if (starAt(sector.centre) !== this.view) continue;
      const c = at(sector.centre.x, sector.centre.y, sector.centre.z);
      // From far off a sector is a speck: it is still drawn, as a small ring that says whose it is.
      const r = Math.max(sector.note ? 7 : 4, sector.radius / view.scale);
      if (r > 4000) continue;
      const colour = sector.standing === 'free' ? '90,255,160' : sector.standing === 'raid' ? '255,190,90' : '255,90,74';
      ctx.lineWidth = sector.note ? 1.5 : 1;
      ctx.strokeStyle = `rgba(${colour},${sector.note ? 0.7 : 0.32})`;
      ctx.fillStyle = `rgba(${colour},${sector.note ? 0.07 : 0.03})`;
      ctx.setLineDash(sector.standing === 'free' ? [] : [6, 5]);
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, r, Math.max(2, r * Math.max(lean, 0.5)), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      // Named only once the ring is big enough to carry the words.
      if (sector.note && r > 34) {
        ctx.fillStyle = `rgba(${colour},0.9)`;
        ctx.textAlign = 'center';
        ctx.fillText(sector.note, c.x, c.y + Math.max(2, r * Math.max(lean, 0.5)) + 9);
        ctx.textAlign = 'left';
      }
    }
    ctx.lineWidth = 1;

    // Course line: the leg of the course that lies on this chart. A course to the other system
    // runs from the ship to the gate here, and from the gate there to where it ends.
    const here = starAt(state.player) === this.view;
    const player = at(state.player.x, state.player.y, state.player.z);
    const target = state.navTarget ? (navPointById(state.navTarget) ?? null) : null;
    if (target) {
      const gate = gateIn(this.view).pos;
      const ends = starAt(target.pos) === this.view;
      const from = here ? player : ends ? at(gate[0], gate[1], gate[2]) : null;
      const to = ends ? at(target.pos.x, target.pos.y, target.pos.z) : here ? at(gate[0], gate[1], gate[2]) : null;
      if (from && to) {
        ctx.strokeStyle = 'rgba(90,255,160,0.55)';
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Everything on the chart, gathered so that what is too close to tell apart is drawn as one.
    const marks: (Mark<NavPoint> & { depth: number })[] = [];
    for (const point of this.points) {
      const s = at(point.pos.x, point.pos.y, point.pos.z);
      if (s.x < -60 || s.y < -60 || s.x > this.cssWidth + 60 || s.y > this.cssHeight + 60) continue;
      const rank = RANK[point.type] + (point === this.selected ? 100 : 0) + (point.id === state.navTarget ? 90 : 0);
      marks.push({ item: point, x: s.x, y: s.y, rank, depth: s.depth });
    }
    this.drawn = knots(marks);
    const depthOf = new Map(marks.map((mark) => [mark.item, mark.depth]));
    const ordered = [...this.drawn].sort((a, b) => depthOf.get(a.lead.item)! - depthOf.get(b.lead.item)!);

    const labels: LabelBox[] = [];
    const named: { knot: Knot<NavPoint>; reach: number; own: LabelBox[] }[] = [];
    for (const knot of ordered) {
      for (const mark of knot.rest) {
        ctx.globalAlpha = 0.55;
        this.stem(ctx, mark.item, mark, lean);
        this.glyph(ctx, mark.item, mark, sunAt, lean, true);
      }
      ctx.globalAlpha = 1;
      const lead = knot.lead;
      this.stem(ctx, lead.item, lead, lean);
      const reach = this.glyph(ctx, lead.item, lead, sunAt, lean, false);
      const own: LabelBox[] = [];
      if (lead.item === this.selected) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(lead.x, lead.y, Math.max(11, reach + 4), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (knot.rest.length) {
        // How many more are here.
        const bx = lead.x + Math.max(8, reach * 0.7);
        const by = lead.y - Math.max(8, reach * 0.7);
        ctx.fillStyle = '#6fd6ff';
        ctx.beginPath();
        ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#04121c';
        ctx.textAlign = 'center';
        ctx.font = '700 10px -apple-system, system-ui, sans-serif';
        ctx.fillText(`+${knot.rest.length}`, bx, by + 0.5);
        ctx.font = '600 11px -apple-system, system-ui, sans-serif';
        ctx.textAlign = 'left';
        own.push({ left: bx - 8, top: by - 8, width: 16, height: 16 });
      }
      // Names keep off a mark, but a world filling half the chart is not a mark any more: names may lie across it.
      const keep = Math.min(reach, 30);
      own.push({ left: lead.x - keep, top: lead.y - keep, width: keep * 2, height: keep * 2 });
      labels.push(...own);
      named.push({ knot, reach, own });
    }

    // Names, the most important first, each where there is room for it.
    named.sort((a, b) => b.knot.lead.rank - a.knot.lead.rank);
    for (const { knot, reach, own } of named) {
      const point = knot.lead.item;
      const width = ctx.measureText(point.name).width;
      // A world big enough to write on carries its own name; anything smaller has it alongside.
      const inside = reach > 30 && reach * 1.6 > width && knot.lead.x > 0 && knot.lead.x < size.width && knot.lead.y > 0 && knot.lead.y < size.height;
      const box = inside ? { left: knot.lead.x - width / 2, top: knot.lead.y - 6.5, width, height: 13 } : placeLabel(labels, knot.lead.x, knot.lead.y, width, 13, Math.min(26, reach) + (knot.rest.length ? 14 : 5), size, own);
      if (!box) continue;
      const visited = state.discovered.has(point.id);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(4,10,18,0.85)';
      ctx.strokeText(point.name, box.left, box.top + box.height / 2);
      ctx.fillStyle = visited ? 'rgba(232,244,255,0.95)' : 'rgba(143,166,189,0.9)';
      ctx.fillText(point.name, box.left, box.top + box.height / 2);
    }

    // The player's ship, when it is in the system on show.
    if (here) {
      const cos = Math.cos(view.yaw);
      const sin = Math.sin(view.yaw);
      const hx = state.heading.x * cos - state.heading.z * sin;
      const hz = (state.heading.x * sin + state.heading.z * cos) * lean;
      ctx.save();
      ctx.translate(player.x, player.y);
      ctx.rotate(Math.atan2(hz, hx));
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(-6, 5.5);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, -5.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // How far a length of the chart is, and which way is up once it has been turned.
    const bar = scaleBar(view.scale, 96);
    const bx = this.cssWidth - 14 - bar.points;
    const by = this.cssHeight - 14;
    ctx.strokeStyle = 'rgba(232,244,255,0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx, by - 4);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + bar.points, by);
    ctx.lineTo(bx + bar.points, by - 4);
    ctx.stroke();
    ctx.fillStyle = 'rgba(232,244,255,0.7)';
    ctx.textAlign = 'right';
    ctx.fillText(distance(bar.units), bx + bar.points, by - 11);
    ctx.textAlign = 'left';
    if (Math.abs(view.yaw) > 0.03) {
      const nx = this.cssWidth - 26;
      const ny = 26;
      ctx.save();
      ctx.translate(nx, ny);
      ctx.strokeStyle = 'rgba(232,244,255,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(0, 0, 14, Math.max(4, 14 * lean), 0, 0, Math.PI * 2);
      ctx.stroke();
      // North is toward -z on the plane.
      const tipX = Math.sin(view.yaw) * 14;
      const tipY = -Math.cos(view.yaw) * 14 * lean;
      ctx.strokeStyle = '#ff8a6a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
      ctx.fillStyle = '#ff8a6a';
      ctx.textAlign = 'center';
      ctx.fillText('N', tipX * 1.6, tipY * 1.6);
      ctx.restore();
      ctx.textAlign = 'left';
    }
  }

  /** A line from a thing down (or up) to the plane, when it stands well clear of it: this is what shows height. */
  private stem(ctx: CanvasRenderingContext2D, point: NavPoint, s: { x: number; y: number }, lean: number): void {
    if (point.type === 'star') return;
    const foot = project(this.at, this.size(), point.pos.x, 0, point.pos.z);
    if (Math.abs(foot.y - s.y) < 7) return;
    ctx.strokeStyle = 'rgba(111,214,255,0.32)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(foot.x, foot.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(foot.x, foot.y, 3.5, Math.max(1.2, 3.5 * lean), 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** Draws one thing's mark. Returns how far it reaches from its middle, in points, so names can keep clear of it. */
  private glyph(ctx: CanvasRenderingContext2D, point: NavPoint, s: { x: number; y: number }, sunAt: { x: number; y: number }, lean: number, small: boolean): number {
    const scale = this.at.scale;
    switch (point.type) {
      case 'star': {
        const r = Math.max(5, point.radius / scale);
        const star = starById(point.id);
        ctx.fillStyle = hex(star.glare);
        ctx.shadowColor = hex(star.corona);
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        return r;
      }
      case 'planet':
      case 'moon': {
        const body = bodyById(point.id);
        const least = point.type === 'planet' ? (small ? 3 : 4) : small ? 2 : 2.6;
        const r = Math.max(least, point.radius / scale);
        const tint = body.palette[1]!;
        if (r >= 5) {
          // A lit ball: bright toward its star, dark on the far side.
          const dx = sunAt.x - s.x;
          const dy = sunAt.y - s.y;
          const far = Math.hypot(dx, dy) || 1;
          const light = ctx.createRadialGradient(s.x + (dx / far) * r * 0.45, s.y + (dy / far) * r * 0.45, r * 0.1, s.x, s.y, r);
          light.addColorStop(0, shade(tint, 1.35));
          light.addColorStop(0.55, shade(tint, 1));
          light.addColorStop(1, shade(tint, 0.28));
          ctx.fillStyle = light;
        } else {
          ctx.fillStyle = hex(tint);
        }
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();
        let reach = r;
        if (body.rings) {
          const wide = Math.max(r + 3, body.rings.outer / scale);
          ctx.strokeStyle = 'rgba(230,214,176,0.7)';
          ctx.lineWidth = Math.max(1, Math.min(6, (body.rings.outer - body.rings.inner) / scale / 3));
          ctx.beginPath();
          ctx.ellipse(s.x, s.y, wide, Math.max(1.5, wide * Math.min(lean, 0.92)), 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.lineWidth = 1;
          reach = wide;
        }
        return reach;
      }
      case 'station': {
        const h = small ? 2.2 : 3;
        ctx.fillStyle = '#9ad0ff';
        ctx.fillRect(s.x - h, s.y - h, h * 2, h * 2);
        return 6;
      }
      case 'field':
        return Math.min(18, Math.max(5, point.radius / scale));
      case 'poi': {
        // A nebula is drawn as the cloud it is, to scale.
        const cloud = CLOUDS.find((c) => c.id === point.id);
        if (cloud) {
          // Never smaller than a thumbnail, so it reads as a cloud on the whole-system chart too.
          const r = Math.max(16, cloud.radius / scale);
          const gas = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, r);
          const tint = hex(cloud.tints[0]!);
          gas.addColorStop(0, `${tint}dd`);
          gas.addColorStop(0.55, `${tint}77`);
          gas.addColorStop(1, `${tint}00`);
          ctx.fillStyle = gas;
          ctx.beginPath();
          ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        const h = small ? 2.6 : 3.5;
        ctx.strokeStyle = '#c08aff';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(s.x - h, s.y - h, h * 2, h * 2);
        ctx.lineWidth = 1;
        return 7;
      }
      case 'gate': {
        // A ring, lit with the colour of the star it leads to.
        const far = starById(gateById(gateById(point.id).twin).star);
        ctx.strokeStyle = hex(far.color);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(s.x, s.y, small ? 4.5 : 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = hex(far.glare);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 1;
        return 8;
      }
      case 'race':
        ctx.strokeStyle = '#5affa0';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, small ? 3 : 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
        return 6;
    }
  }
}
