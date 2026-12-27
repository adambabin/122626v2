import {
  clampPlacement,
  CONTROL_IDS,
  CONTROL_NAMES,
  controlAt,
  crowded,
  HOME,
  homeBox,
  isHome,
  placedBox,
  placementOf,
  resized,
  withPlacement,
  type Box,
  type ControlId,
  type ControlLayout,
  type Placement,
  type Screen,
} from '../systems/layout';
import { add, button, el, iconButton } from './dom';

/**
 * The screen for arranging the touch controls. Every control is shown where
 * it sits; drag one to move it, tap one and use the bar to make it bigger or
 * smaller. A layer over the controls takes every touch, so nothing fires
 * while they are being moved about.
 */

export interface ArrangeHost {
  /** The layout as it stands. */
  layout(): ControlLayout;
  /** A change to it: apply it to the controls now. */
  changed(layout: ControlLayout): void;
  /** The element of a control, or null if it is not on offer just now (roll buttons switched off). */
  element(id: ControlId): HTMLElement | null;
  /** Finished: keep the arrangement. */
  done(): void;
  sound(kind: 'click' | 'deny'): void;
}

export class ArrangeScreen {
  private readonly overlay = el('div', 'overlay clear arrange');
  private readonly layer = el('div', 'arrange-layer');
  private readonly bar = el('div', 'arrange-bar');
  private readonly name = el('span', 'arrange-name');
  private readonly size = el('span', 'arrange-size');
  private readonly note = el('div', 'arrange-note');
  private readonly probe = el('div', 'arrange-probe');
  private readonly smaller: HTMLButtonElement;
  private readonly bigger: HTMLButtonElement;
  private readonly home: HTMLButtonElement;
  private picked: ControlId | null = null;
  /** Each control's own place, before any moving. Measured when the screen opens and when it changes shape. */
  private homes: Partial<Record<ControlId, Box>> = {};
  private screen: Screen = { width: 1, height: 1, left: 0, right: 0, top: 0, bottom: 0 };
  private drag: { id: ControlId; pointer: number; startX: number; startY: number; from: Placement; moved: boolean } | null = null;
  private readonly onResize = (): void => this.measure();

  constructor(
    parent: HTMLElement,
    private readonly host: ArrangeHost,
  ) {
    const click = (action: () => void) => () => {
      this.host.sound('click');
      action();
    };
    this.smaller = iconButton('photo-button', 'minus', 'Make it smaller', () => this.resize(-1));
    this.bigger = iconButton('photo-button', 'plus', 'Make it bigger', () => this.resize(1));
    this.home = button('pill small', 'Put back', click(() => this.putBack()));
    add(
      this.bar,
      this.name,
      this.smaller,
      this.size,
      this.bigger,
      this.home,
      button('pill small', 'Reset all', click(() => this.resetAll())),
      button('pill small primary', 'Done', click(() => this.host.done())),
    );
    add(this.overlay, this.probe, this.layer, this.note, this.bar);
    this.overlay.hidden = true;
    parent.appendChild(this.overlay);
    this.bind();
  }

  get open(): boolean {
    return !this.overlay.hidden;
  }

  show(): void {
    this.overlay.hidden = false;
    this.picked = null;
    this.drag = null;
    window.addEventListener('resize', this.onResize);
    this.measure();
  }

  hide(): void {
    if (!this.open) return;
    this.overlay.hidden = true;
    window.removeEventListener('resize', this.onResize);
    this.mark(null);
    this.drag = null;
  }

  /** Where each control is on screen right now. */
  boxes(): Partial<Record<ControlId, Box>> {
    const layout = this.host.layout();
    const boxes: Partial<Record<ControlId, Box>> = {};
    for (const id of CONTROL_IDS) {
      const home = this.homes[id];
      if (home) boxes[id] = placedBox(home, placementOf(layout, id), this.screen);
    }
    return boxes;
  }

  /** Works out the screen and each control's own place from what is on the page. */
  private measure(): void {
    const style = getComputedStyle(this.probe);
    this.screen = {
      width: this.overlay.clientWidth || window.innerWidth,
      height: this.overlay.clientHeight || window.innerHeight,
      left: parseFloat(style.paddingLeft) || 0,
      right: parseFloat(style.paddingRight) || 0,
      top: parseFloat(style.paddingTop) || 0,
      bottom: parseFloat(style.paddingBottom) || 0,
    };
    // Shifts are a share of the screen, so the controls must be put where the new shape says before they are measured.
    let layout = this.host.layout();
    this.host.changed(layout);
    const frame = this.overlay.getBoundingClientRect();
    this.homes = {};
    for (const id of CONTROL_IDS) {
      const element = this.host.element(id);
      if (!element) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const now: Box = { left: rect.left - frame.left, top: rect.top - frame.top, width: rect.width, height: rect.height };
      this.homes[id] = homeBox(now, placementOf(layout, id), this.screen);
    }
    // Anything a different screen has pushed off the edge is brought back on.
    for (const id of CONTROL_IDS) {
      const home = this.homes[id];
      const placement = layout[id];
      if (home && placement) layout = withPlacement(layout, id, clampPlacement(home, placement, this.screen));
    }
    this.host.changed(layout);
    this.refresh();
  }

  private bind(): void {
    const layer = this.layer;
    layer.addEventListener('pointerdown', (event) => {
      if (this.drag) return;
      event.preventDefault();
      const frame = this.overlay.getBoundingClientRect();
      const id = controlAt(this.boxes(), event.clientX - frame.left, event.clientY - frame.top);
      this.picked = id;
      if (id) {
        this.drag = { id, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, from: placementOf(this.host.layout(), id), moved: false };
        layer.setPointerCapture?.(event.pointerId);
      }
      this.refresh();
    });
    layer.addEventListener('pointermove', (event) => {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointer) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      // A tap that wobbles is still a tap.
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      drag.moved = true;
      this.place(drag.id, { x: drag.from.x + dx / this.screen.width, y: drag.from.y + dy / this.screen.height, scale: drag.from.scale });
    });
    const release = (event: PointerEvent): void => {
      if (this.drag && event.pointerId === this.drag.pointer) this.drag = null;
    };
    layer.addEventListener('pointerup', release);
    layer.addEventListener('pointercancel', release);
  }

  /** Puts a control somewhere, kept on the screen. */
  private place(id: ControlId, placement: Placement): void {
    const home = this.homes[id];
    if (!home) return;
    this.host.changed(withPlacement(this.host.layout(), id, clampPlacement(home, placement, this.screen)));
    this.refresh();
  }

  private resize(steps: number): void {
    const id = this.picked;
    const home = id ? this.homes[id] : undefined;
    if (!id || !home) return;
    const before = placementOf(this.host.layout(), id);
    const after = clampPlacement(home, resized(before, steps), this.screen);
    if (Math.abs(after.scale - before.scale) < 0.001) {
      this.host.sound('deny');
      return;
    }
    this.host.sound('click');
    this.place(id, after);
  }

  private putBack(): void {
    if (this.picked) this.place(this.picked, HOME);
  }

  private resetAll(): void {
    this.host.changed({});
    // A control's own place may run under the phone's edge on some screens; measuring brings it in.
    this.measure();
  }

  private mark(id: ControlId | null): void {
    for (const other of CONTROL_IDS) this.host.element(other)?.classList.toggle('picked', other === id);
  }

  /** Brings the bar and the note up to date with what is picked and where things are. */
  private refresh(): void {
    const id = this.picked;
    this.mark(id);
    const layout = this.host.layout();
    const placement = id ? placementOf(layout, id) : HOME;
    this.name.textContent = id ? CONTROL_NAMES[id] : 'Drag a control to move it';
    this.size.textContent = id ? `${Math.round(placement.scale * 100)}%` : '';
    this.smaller.hidden = this.bigger.hidden = this.size.hidden = id === null;
    this.home.hidden = id === null || isHome(placement);
    const pairs = crowded(this.boxes());
    this.note.textContent = pairs.length ? `${pairs.map(([a, b]) => `${CONTROL_NAMES[a]} and ${CONTROL_NAMES[b]}`).join(', ')} overlap.` : id ? 'Use − and + to change its size.' : 'Tap one to change its size.';
    this.note.classList.toggle('warn', pairs.length > 0);
  }
}
