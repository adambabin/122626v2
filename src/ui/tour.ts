import { isTall } from '../engine/framing';
import {
  arrowAt,
  arrowTail,
  around,
  grown,
  openSide,
  placeCard,
  stopsFor,
  tourProgress,
  tourText,
  tourTitle,
  type Box,
  type Side,
  type TourStop,
  type TourTarget,
} from '../systems/tour';
import { add, button, el } from './dom';
import { iconText } from './icons';

export interface TourHost {
  /** The control a stop points at, or null when this screen does not have it. */
  element(target: TourTarget): HTMLElement | null;
  leftHanded(): boolean;
  sound(): void;
  /** The pilot has seen the tour through, or skipped it. */
  finished(): void;
}

const SVG = 'http://www.w3.org/2000/svg';
const ARROW = 46;
const GAP = 10;
/** A tap this soon after a stop comes up is the tail of the last one, not an answer to this. */
const SETTLE_MS = 350;

/**
 * The controls tour, and the arrow that lessons keep on the control they ask
 * for. The tour covers the screen and holds the game still; the arrow sits in
 * the flight display and never takes a touch.
 */
export class Tour {
  readonly root = el('div', 'tour');
  private readonly shade = document.createElementNS(SVG, 'svg');
  private readonly holes = document.createElementNS(SVG, 'mask');
  private readonly marks = el('div', 'tour-marks');
  private readonly card = el('div', 'tour-card');
  private readonly step = el('div', 'tour-step');
  private readonly title = el('div', 'tour-title');
  private readonly text = el('div', 'tour-text');
  private readonly backButton: HTMLButtonElement;
  private readonly nextButton: HTMLButtonElement;
  private readonly pointer = el('div', 'tour-pointer');
  private stops: TourStop[] = [];
  private index = 0;
  private shownAt = 0;
  private pointed: TourTarget | null = null;
  private pointedKey = '';
  private sinceMeasure = 0;

  /**
   * @param ui the layer the tour covers
   * @param display the flight display, which the lessons' arrow is part of: it comes and goes with it
   */
  constructor(
    ui: HTMLElement,
    display: HTMLElement,
    private readonly host: TourHost,
  ) {
    const root = this.root;
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Controls tour');

    this.shade.setAttribute('class', 'tour-shade');
    this.holes.setAttribute('id', 'tour-holes');
    const defs = document.createElementNS(SVG, 'defs');
    defs.appendChild(this.holes);
    const dim = document.createElementNS(SVG, 'rect');
    dim.setAttribute('width', '100%');
    dim.setAttribute('height', '100%');
    dim.setAttribute('mask', 'url(#tour-holes)');
    this.shade.append(defs, dim);

    this.backButton = button('pill small', 'Back', () => this.back());
    this.nextButton = button('pill small primary', 'Next', () => this.next());
    const buttons = el('div', 'tour-buttons');
    add(buttons, button('pill small quiet', 'Skip', () => this.finish()), this.backButton, this.nextButton);
    add(this.card, this.step, this.title, this.text, buttons);
    root.append(this.shade, this.marks, this.card);
    ui.appendChild(root);

    // A tap anywhere off the card moves on, as it would in any game's tutorial.
    root.addEventListener('pointerdown', (event) => {
      if (this.card.contains(event.target as Node)) return;
      event.preventDefault();
      if (performance.now() - this.shownAt > SETTLE_MS) this.next();
    });
    window.addEventListener('keydown', (event) => {
      if (!this.open || event.repeat) return;
      if (event.code === 'Enter' || event.code === 'Space' || event.code === 'ArrowRight') {
        event.preventDefault();
        this.next();
      } else if (event.code === 'ArrowLeft') {
        event.preventDefault();
        this.back();
      }
    });
    window.addEventListener('resize', () => {
      if (this.open) this.render();
      this.pointedKey = '';
      this.sinceMeasure = 99;
    });

    this.pointer.hidden = true;
    display.appendChild(this.pointer);
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  /** Where the tour has got to, for the tests: "2 / 6", or '' when it is not up. */
  get progress(): string {
    return this.open ? tourProgress(this.index, this.stops.length) : '';
  }

  /** Starts from the first stop. Returns false when this screen has nothing to point at. */
  show(): boolean {
    this.stops = stopsFor((target) => this.host.element(target) !== null);
    if (this.stops.length === 0) return false;
    this.index = 0;
    this.root.hidden = false;
    this.point(null, 0);
    this.render();
    return true;
  }

  hide(): void {
    this.root.hidden = true;
    this.marks.replaceChildren();
  }

  next(): void {
    if (!this.open) return;
    this.host.sound();
    if (this.index >= this.stops.length - 1) return this.finish();
    this.index++;
    this.render();
  }

  back(): void {
    if (!this.open || this.index === 0) return;
    this.host.sound();
    this.index--;
    this.render();
  }

  /** Ends the tour, seen through or not. */
  finish(): void {
    if (!this.open) return;
    this.hide();
    this.host.finished();
  }

  // -------------------------------------------------------------------------

  /** Where a target is, measured from the corner of `within`; null when it is not showing. */
  private boxOf(target: TourTarget, within: HTMLElement): Box | null {
    const element = this.host.element(target);
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    const frame = within.getBoundingClientRect();
    return { left: rect.left - frame.left, top: rect.top - frame.top, width: rect.width, height: rect.height };
  }

  private render(): void {
    const stop = this.stops[this.index];
    if (!stop) return;
    const root = this.root;
    const screen = { width: root.clientWidth, height: root.clientHeight };
    this.shownAt = performance.now();

    setTextOf(this.step, tourProgress(this.index, this.stops.length));
    const upright = isTall(screen.width, screen.height);
    setTextOf(this.title, tourTitle(stop, upright));
    this.text.replaceChildren(...iconText(tourText(stop, this.host.leftHanded(), upright)));
    this.backButton.disabled = this.index === 0;
    this.nextButton.textContent = this.index === this.stops.length - 1 ? 'Start flying' : 'Next';

    const shown: { box: Box; label: string; target: TourTarget }[] = [];
    for (const mark of stop.marks) {
      const box = this.boxOf(mark.target, root);
      if (box) shown.push({ box, label: mark.label ?? '', target: mark.target });
    }
    const group = around(shown.map((s) => s.box));

    // The dimming, with a window over each thing being shown.
    this.shade.setAttribute('viewBox', `0 0 ${screen.width} ${screen.height}`);
    const lit = document.createElementNS(SVG, 'rect');
    lit.setAttribute('width', '100%');
    lit.setAttribute('height', '100%');
    lit.setAttribute('fill', '#fff');
    this.holes.replaceChildren(lit);
    const marks: HTMLElement[] = [];
    const keepClear: Box[] = [];
    for (const { box, label, target } of shown) {
      const lifted = grown(box, 7);
      const round = target === 'throttle' ? 14 : Math.min(lifted.width, lifted.height) / 2;
      const hole = document.createElementNS(SVG, 'rect');
      hole.setAttribute('x', lifted.left.toFixed(1));
      hole.setAttribute('y', lifted.top.toFixed(1));
      hole.setAttribute('width', lifted.width.toFixed(1));
      hole.setAttribute('height', lifted.height.toFixed(1));
      hole.setAttribute('rx', round.toFixed(1));
      hole.setAttribute('fill', '#000');
      this.holes.appendChild(hole);

      if (target === 'stick') marks.push(ghostStick(box));
      const ring = el('div', 'tour-ring');
      place(ring, lifted);
      ring.style.borderRadius = `${round.toFixed(1)}px`;
      marks.push(ring);

      const side = openSide(box, screen, shown.length > 1 ? group : box);
      const arrow = arrowAt(lifted, side, GAP);
      marks.push(arrowElement(arrow.x, arrow.y, arrow.angle));
      const tail = arrowTail(arrow, ARROW + 6);
      if (label) marks.push(labelElement(label, tail.x, tail.y, side));
      keepClear.push(around([lifted, { left: tail.x - (label ? 34 : 4), top: tail.y - (label ? 22 : 4), width: label ? 68 : 8, height: label ? 44 : 8 }]));
    }
    this.marks.replaceChildren(...marks);

    // The card last: its size depends on its words.
    const size = { width: this.card.offsetWidth, height: this.card.offsetHeight };
    const at = placeCard(keepClear, size, screen, 12);
    this.card.style.transform = `translate3d(${at.left.toFixed(1)}px, ${at.top.toFixed(1)}px, 0)`;
  }

  /**
   * Keeps an arrow on a control while a lesson asks for it; null takes it
   * away. Called every frame: it only touches the page when the answer
   * changes, and looks again twice a second in case the control has moved.
   */
  point(target: TourTarget | null, dt: number): void {
    // The tour has arrows of its own.
    if (this.open) target = null;
    if (target === this.pointed) {
      this.sinceMeasure += dt;
      if (target === null || this.sinceMeasure < 0.5) return;
    }
    this.pointed = target;
    this.sinceMeasure = 0;
    const pointer = this.pointer;
    const frame = pointer.parentElement;
    const box = target && frame ? this.boxOf(target, frame) : null;
    if (!target || !frame || !box) {
      if (!pointer.hidden) pointer.hidden = true;
      this.pointedKey = '';
      return;
    }
    const key = `${target}:${Math.round(box.left)}:${Math.round(box.top)}:${Math.round(box.width)}:${Math.round(box.height)}`;
    if (key === this.pointedKey) return;
    this.pointedKey = key;
    const screen = { width: frame.clientWidth, height: frame.clientHeight };
    const lifted = grown(box, 5);
    const arrow = arrowAt(lifted, openSide(box, screen), GAP);
    const parts: HTMLElement[] = [arrowElement(arrow.x, arrow.y, arrow.angle)];
    if (target === 'stick') parts.unshift(ghostStick(box));
    pointer.replaceChildren(...parts);
    pointer.dataset.target = target;
    pointer.hidden = false;
  }

  /** What the lessons' arrow is on, for the tests: the target's name, or '' for nothing. */
  get pointing(): string {
    return this.pointer.hidden ? '' : (this.pointer.dataset.target ?? '');
  }
}

function setTextOf(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

function place(node: HTMLElement, box: Box): void {
  node.style.left = `${box.left.toFixed(1)}px`;
  node.style.top = `${box.top.toFixed(1)}px`;
  node.style.width = `${box.width.toFixed(1)}px`;
  node.style.height = `${box.height.toFixed(1)}px`;
}

/** An arrow with its tip at (x, y), pointing along `angle`, nodding towards what it points at. */
function arrowElement(x: number, y: number, angle: number): HTMLElement {
  const holder = el('div', 'tour-arrow');
  holder.style.left = `${x.toFixed(1)}px`;
  holder.style.top = `${y.toFixed(1)}px`;
  holder.style.transform = `translate(-100%, -50%) rotate(${angle}deg)`;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${ARROW} 24`);
  svg.setAttribute('width', String(ARROW));
  svg.setAttribute('height', '24');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', `M3 12H${ARROW - 6}M${ARROW - 17} 3l12 9-12 9`);
  svg.appendChild(path);
  holder.appendChild(svg);
  return holder;
}

function labelElement(text: string, x: number, y: number, side: Side): HTMLElement {
  const label = el('div', `tour-label from-${side}`, text);
  label.style.left = `${x.toFixed(1)}px`;
  label.style.top = `${y.toFixed(1)}px`;
  return label;
}

/** A thumb going round on the resting stick, to say "drag here". */
function ghostStick(box: Box): HTMLElement {
  const stick = el('div', 'tour-stick');
  place(stick, box);
  stick.appendChild(el('i'));
  return stick;
}
