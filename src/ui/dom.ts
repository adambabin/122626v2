import { icon, type IconName } from './icons';

/** Tiny DOM helpers shared by every UI module. No framework: the UI is small and static. */

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function add<T extends HTMLElement>(parent: HTMLElement, ...children: (Node | string)[]): T {
  for (const child of children) parent.append(child);
  return parent as T;
}

// ---------------------------------------------------------------------------
// Presses
// ---------------------------------------------------------------------------
//
// Menu buttons do not rely on the browser's `click`. On a phone held in two
// hands a thumb rarely lands perfectly still, and Safari drops the click when
// it moves a few pixels or when the tap falls in the strip it keeps for its own
// toolbar. Buttons here act on the pointer events themselves, with a generous
// allowance for movement; `click` remains only as the route for keyboards and
// assistive technology.

/** How far a thumb may wander between touching and lifting and still count as a tap. */
const TAP_SLOP = 18;
/** After a press acts, the browser's own follow-up click is ignored for this long. */
const QUIET_MS = 450;
let quietUntil = 0;

if (typeof window !== 'undefined') {
  window.addEventListener(
    'click',
    (event) => {
      // detail 0 = keyboard or assistive activation, which never has a pointer press to pair with.
      if (event.detail !== 0 && performance.now() < quietUntil) {
        event.stopPropagation();
        event.preventDefault();
      }
    },
    true,
  );
}

/**
 * Ignores the browser's follow-up click for a moment. A flight button acts as
 * the finger lands, and may open a screen under that finger: the click that
 * follows when it lifts belongs to the flight button, not to whatever the new
 * screen happens to have put there.
 */
export function hushClicks(): void {
  quietUntil = performance.now() + QUIET_MS;
}

/** True when a key press belongs to a text box being typed in, not to the game. */
export function typing(event: Event): boolean {
  const target = event.target;
  return target instanceof HTMLInputElement && target.type === 'text';
}

/**
 * Calls `handler` when the element is pressed.
 * @param instant act the moment the finger lands (close and resume buttons) instead of when it lifts.
 */
export function onPress(node: HTMLElement, handler: () => void, instant = false): void {
  let pointer = -1;
  let downX = 0;
  let downY = 0;
  let fired = -1e9;
  const fire = () => {
    if ((node as HTMLButtonElement).disabled) return;
    fired = performance.now();
    quietUntil = fired + QUIET_MS;
    handler();
  };
  const release = () => {
    pointer = -1;
    node.classList.remove('down');
  };
  node.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (instant) return fire();
    pointer = event.pointerId;
    downX = event.clientX;
    downY = event.clientY;
    node.classList.add('down');
  });
  node.addEventListener('pointerup', (event) => {
    if (event.pointerId !== pointer) return;
    release();
    if (Math.hypot(event.clientX - downX, event.clientY - downY) <= TAP_SLOP) fire();
  });
  // Fired when the browser turns the touch into a scroll: not a tap.
  node.addEventListener('pointercancel', release);
  node.addEventListener('click', () => {
    if (performance.now() - fired > QUIET_MS) fire();
  });
}

export function button(className: string, label: string, onClick: () => void, instant = false): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
  onPress(node, onClick, instant);
  return node;
}

/** A button showing an icon, with an optional visible label and always an accessible name. */
export function iconButton(className: string, name: IconName, label: string, onClick: () => void, options: { instant?: boolean; text?: boolean } = {}): HTMLButtonElement {
  const node = el('button', className);
  node.type = 'button';
  node.appendChild(icon(name));
  if (options.text) node.appendChild(el('span', '', label));
  node.setAttribute('aria-label', label);
  onPress(node, onClick, options.instant ?? false);
  return node;
}

/** Runs `handler` when the dimmed area around a panel is pressed (not the panel itself). */
export function onBackdrop(overlay: HTMLElement, handler: () => void): void {
  overlay.addEventListener('pointerdown', (event) => {
    if (event.target !== overlay) return;
    quietUntil = performance.now() + QUIET_MS;
    handler();
  });
}

export function clear(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** Sets text only when it changed, so per-frame HUD updates don't thrash layout. */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/** Shows or hides without touching the DOM when nothing changed. */
export function setShown(node: HTMLElement | SVGElement, shown: boolean): void {
  const hidden = !shown;
  if ((node as HTMLElement).hidden !== hidden) (node as HTMLElement).hidden = hidden;
}

export function credits(amount: number): string {
  return `${Math.round(amount).toLocaleString('en-US')} cr`;
}

/** Distances: game units are metres. */
export function distance(units: number): string {
  if (units < 1000) return `${Math.round(units)} m`;
  if (units < 100_000) return `${(units / 1000).toFixed(1)} km`;
  return `${Math.round(units / 1000).toLocaleString('en-US')} km`;
}

export function speed(units: number): string {
  if (units < 2000) return `${Math.round(units)} m/s`;
  return `${(units / 1000).toFixed(1)} km/s`;
}

export function clock(seconds: number): string {
  const s = Math.max(0, seconds);
  const minutes = Math.floor(s / 60);
  const rest = s - minutes * 60;
  return `${minutes}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`;
}

export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60 < 10 ? '0' : ''}${s % 60}s`;
}

export function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
