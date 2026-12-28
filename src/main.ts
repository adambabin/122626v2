import './styles.css';
import { isTall } from './engine/framing';
import { Game } from './game';

/**
 * Entry point: loading screen, device checks, and the page-level behaviour a
 * full-screen iPhone game needs (no scrolling, no zooming, no callouts).
 */

const canvas = document.getElementById('view') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLDivElement;

function element(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

// --- Loading screen ---------------------------------------------------------
const loading = element('div', 'screen loading');
const bar = element('div', 'progress');
const barFill = document.createElement('i');
bar.appendChild(barFill);
const note = element('p', 'loading-note', 'Starting up');
loading.append(element('h1', 'logo', 'VG18'), element('p', 'tagline', 'Fly the Helion system'), bar, note);
ui.appendChild(loading);

// --- Screen shape: on its side the game is flown with two thumbs, upright with one ---
const shape = (): void => {
  document.documentElement.classList.toggle('tall', isTall(window.innerWidth, window.innerHeight));
};
shape();
window.addEventListener('resize', shape);

// --- Page behaviour ---------------------------------------------------------
const scrollable = '.panel-body, .map-list, .tabs, input[type="range"]';
document.addEventListener(
  'touchmove',
  (event) => {
    // Lists and sliders may scroll; everything else must not drag the page.
    if (!(event.target instanceof Element) || !event.target.closest(scrollable)) event.preventDefault();
  },
  { passive: false },
);
for (const type of ['gesturestart', 'gesturechange', 'contextmenu', 'dblclick']) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}

function fail(message: string): void {
  note.textContent = message;
  bar.hidden = true;
}

function supportsWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

async function boot(): Promise<void> {
  if (!supportsWebGL2()) {
    fail('VG18 needs WebGL 2. Please update iOS (15 or later) or try another browser.');
    return;
  }
  const game = new Game(canvas, ui);
  if (new URLSearchParams(window.location.search).has('debug')) {
    (window as unknown as { vg18: Game }).vg18 = game;
  }
  await game.load((fraction, text) => {
    barFill.style.transform = `scaleX(${fraction.toFixed(3)})`;
    note.textContent = text;
  });
  loading.remove();
  (window as unknown as { vg18Ready: boolean }).vg18Ready = true;
}

boot().catch((error: unknown) => {
  console.error(error);
  fail('Something went wrong while loading. Please reload the page.');
});

// Offline support once installed to the Home Screen. Skipped in development
// so the service worker never serves stale modules while editing.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}
