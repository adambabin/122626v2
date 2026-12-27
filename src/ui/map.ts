import type { Vector3 } from 'three';
import { BODIES, bodyById, bodyPosition, CLOUDS, FIELDS, gateById, gateIn, navPoints, routeDistance, starAt, starById, starOf, starPosition, STARS, type NavPoint, type StarDef } from '../world/data';
import { add, button, clear, clock, distance, el, hex, iconButton, onPress } from './dom';

/**
 * System map: a top-down chart of one star system with pan and pinch-zoom,
 * plus a list of known destinations. Selecting one and pressing "Set course"
 * gives the nav computer (and the cruise drive's auto-steer) a target.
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
  // View: world units per CSS pixel and the world point at the canvas centre.
  private scale = 2000;
  private centerX = 0;
  private centerZ = 0;
  private cssWidth = 1;
  private cssHeight = 1;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private dragMoved = 0;
  private pinchStart = 0;
  private frame = 0;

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
    add(
      head,
      this.other,
      iconButton('tool', 'minus', 'Zoom out', () => this.zoom(1.6)),
      iconButton('tool', 'plus', 'Zoom in', () => this.zoom(1 / 1.6)),
      iconButton('tool', 'target', 'Centre on my ship', () => this.focusPlayer()),
      iconButton('close', 'close', 'Close map', close, { instant: true }),
    );
    const wrap = el('div', 'map-wrap');
    const side = el('div', 'map-side');
    const foot = el('div', 'map-foot');
    foot.appendChild(iconButton('pill primary wide', 'play', 'Back to flight', close, { instant: true, text: true }));
    add(side, this.info, this.list, foot);
    add(wrap, this.canvas, side);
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
    const target = state.navTarget ? navPoints().find((p) => p.id === state.navTarget) : undefined;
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
    this.points = navPoints().filter((p) => starAt(p.pos) === star && (p.type !== 'poi' || state.discovered.has(p.id) || state.revealed.has(p.id)));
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

  private fit(): void {
    this.measure();
    this.scale = (EXTENT * 2) / Math.min(this.cssWidth, this.cssHeight);
    const star = starPosition(this.view);
    this.centerX = star.x;
    this.centerZ = star.z;
  }

  private focusPlayer(): void {
    if (!this.state) return;
    // The ship may be on the other chart.
    const home = starAt(this.state.player);
    if (home !== this.view) this.turnTo(home, true);
    this.host.sound('click');
    this.centerX = this.state.player.x;
    this.centerZ = this.state.player.z;
    this.scale = Math.min(this.scale, 160);
    this.requestDraw();
  }

  private zoom(factor: number, aroundX = this.cssWidth / 2, aroundY = this.cssHeight / 2): void {
    const before = this.toWorld(aroundX, aroundY);
    this.scale = Math.min((EXTENT * 2.4) / Math.min(this.cssWidth, this.cssHeight), Math.max(4, this.scale * factor));
    const after = this.toWorld(aroundX, aroundY);
    this.centerX += before.x - after.x;
    this.centerZ += before.z - after.z;
    this.requestDraw();
  }

  private toWorld(px: number, py: number): { x: number; z: number } {
    return { x: this.centerX + (px - this.cssWidth / 2) * this.scale, z: this.centerZ + (py - this.cssHeight / 2) * this.scale };
  }

  private toScreen(x: number, z: number): { x: number; y: number } {
    return { x: (x - this.centerX) / this.scale + this.cssWidth / 2, y: (z - this.centerZ) / this.scale + this.cssHeight / 2 };
  }

  private bind(): void {
    const canvas = this.canvas;
    const local = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture?.(event.pointerId);
      this.pointers.set(event.pointerId, local(event));
      this.dragMoved = 0;
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinchStart = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      }
    });
    canvas.addEventListener('pointermove', (event) => {
      const previous = this.pointers.get(event.pointerId);
      if (!previous) return;
      const now = local(event);
      this.pointers.set(event.pointerId, now);
      if (this.pointers.size === 1) {
        this.centerX -= (now.x - previous.x) * this.scale;
        this.centerZ -= (now.y - previous.y) * this.scale;
        this.dragMoved += Math.abs(now.x - previous.x) + Math.abs(now.y - previous.y);
        this.requestDraw();
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const span = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (this.pinchStart > 0 && span > 0) {
          this.zoom(this.pinchStart / span, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
          this.pinchStart = span;
        }
        this.dragMoved = 99;
      }
    });
    const up = (event: PointerEvent) => {
      const at = this.pointers.get(event.pointerId);
      this.pointers.delete(event.pointerId);
      if (at && this.dragMoved < 8 && event.type === 'pointerup') this.pick(at.x, at.y);
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      const at = local(event as unknown as PointerEvent);
      this.zoom(event.deltaY > 0 ? 1.2 : 1 / 1.2, at.x, at.y);
    }, { passive: false });
    window.addEventListener('resize', () => {
      if (this.open) this.requestDraw();
    });
  }

  private pick(px: number, py: number): void {
    let best: NavPoint | null = null;
    let bestDistance = 30;
    for (const point of this.points) {
      const s = this.toScreen(point.pos.x, point.pos.z);
      // Small things win ties so a station isn't hidden behind its planet.
      const bias = point.type === 'station' || point.type === 'poi' || point.type === 'race' ? -6 : 0;
      const d = Math.hypot(s.x - px, s.y - py) + bias;
      if (d < bestDistance) {
        bestDistance = d;
        best = point;
      }
    }
    if (best) this.select(best, false);
  }

  private select(point: NavPoint, center: boolean): void {
    this.host.sound('click');
    this.selected = point;
    if (center) {
      this.centerX = point.pos.x;
      this.centerZ = point.pos.z;
    }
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
      add(this.info, el('h4', '', 'No course set'), el('p', 'muted', 'Tap the chart or pick a destination below.'));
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
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    const state = this.state;
    const ctx = this.canvas.getContext('2d');
    if (!state || !ctx) return;
    this.measure();
    const dpr = this.canvas.width / this.cssWidth;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
    ctx.font = '600 11px -apple-system, system-ui, sans-serif';
    ctx.textBaseline = 'middle';

    // Orbits.
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(111,214,255,0.13)';
    for (const body of BODIES) {
      if (starOf(body) !== this.view) continue;
      const parent = body.parent ? bodyPosition(body.parent) : starPosition(this.view);
      const c = this.toScreen(parent.x, parent.z);
      const r = body.orbit / this.scale;
      if (r < 6) continue;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Asteroid fields as hazy patches.
    for (const field of FIELDS) {
      if (!this.points.some((p) => p.id === field.id)) continue;
      const c = this.toScreen(field.center[0], field.center[2]);
      const r = Math.max(5, field.radius / this.scale);
      ctx.fillStyle = field.ice ? 'rgba(170,210,240,0.16)' : 'rgba(190,160,130,0.16)';
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Course line: the leg of the course that lies on this chart. A course to the other system
    // runs from the ship to the gate here, and from the gate there to where it ends.
    const here = starAt(state.player) === this.view;
    const player = this.toScreen(state.player.x, state.player.z);
    const target = state.navTarget ? navPoints().find((p) => p.id === state.navTarget) : null;
    if (target) {
      const gate = gateIn(this.view).pos;
      const ends = starAt(target.pos) === this.view;
      const from = here ? player : ends ? this.toScreen(gate[0], gate[2]) : null;
      const to = ends ? this.toScreen(target.pos.x, target.pos.z) : here ? this.toScreen(gate[0], gate[2]) : null;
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

    for (const point of this.points) {
      const s = this.toScreen(point.pos.x, point.pos.z);
      if (s.x < -40 || s.y < -40 || s.x > this.cssWidth + 40 || s.y > this.cssHeight + 40) continue;
      const visited = state.discovered.has(point.id);
      let label = true;
      switch (point.type) {
        case 'star': {
          const r = Math.max(5, point.radius / this.scale);
          const star = starById(point.id);
          ctx.fillStyle = hex(star.glare);
          ctx.shadowColor = hex(star.corona);
          ctx.shadowBlur = 14;
          ctx.beginPath();
          ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          break;
        }
        case 'planet':
        case 'moon': {
          const body = bodyById(point.id);
          const r = Math.max(point.type === 'planet' ? 3.5 : 2.2, point.radius / this.scale);
          ctx.fillStyle = hex(body.palette[1]);
          ctx.beginPath();
          ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
          ctx.fill();
          if (body.rings) {
            ctx.strokeStyle = 'rgba(230,214,176,0.7)';
            ctx.beginPath();
            ctx.ellipse(s.x, s.y, Math.max(r + 3, body.rings.outer / this.scale), Math.max(1.5, (body.rings.outer / this.scale) * 0.35), -0.4, 0, Math.PI * 2);
            ctx.stroke();
          }
          label = point.type === 'planet' || this.scale < 700;
          break;
        }
        case 'station':
          ctx.fillStyle = '#9ad0ff';
          ctx.fillRect(s.x - 3, s.y - 3, 6, 6);
          label = this.scale < 900;
          break;
        case 'field':
          label = this.scale < 1500;
          break;
        case 'poi': {
          // A nebula is drawn as the cloud it is, to scale.
          const cloud = CLOUDS.find((c) => c.id === point.id);
          if (cloud) {
            // Never smaller than a thumbnail, so it reads as a cloud on the whole-system chart too.
            const r = Math.max(16, cloud.radius / this.scale);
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
          ctx.strokeStyle = '#c08aff';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(s.x - 3.5, s.y - 3.5, 7, 7);
          label = this.scale < 1500;
          break;
        }
        case 'gate': {
          // A ring, lit with the colour of the star it leads to.
          const far = starById(gateById(gateById(point.id).twin).star);
          ctx.strokeStyle = hex(far.color);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = hex(far.glare);
          ctx.beginPath();
          ctx.arc(s.x, s.y, 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.lineWidth = 1;
          break;
        }
        case 'race':
          ctx.strokeStyle = '#5affa0';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(s.x, s.y, 4, 0, Math.PI * 2);
          ctx.stroke();
          label = this.scale < 500;
          break;
      }
      if (point === this.selected) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 11, 0, Math.PI * 2);
        ctx.stroke();
        label = true;
      }
      if (label) {
        ctx.fillStyle = visited ? 'rgba(232,244,255,0.9)' : 'rgba(143,166,189,0.8)';
        ctx.fillText(point.name, s.x + 9, s.y + (point.type === 'station' ? 9 : 0));
      }
    }

    // The player's ship, when it is in the system on show.
    if (!here) return;
    const angle = Math.atan2(state.heading.z, state.heading.x);
    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.rotate(angle);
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
}
