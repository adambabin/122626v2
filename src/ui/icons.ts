/**
 * Line icons, drawn on a 24-unit grid. Kept as path data in code so the game
 * ships no icon font or image files and every icon takes the text colour.
 *
 * Sub-paths are separated by `|`; a leading `!` fills that sub-path instead of
 * stroking it.
 */

const CIRCLE_9 = 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z';
const SPEAKER = 'M4 9.5v5h3.5l4.5 4v-13l-4.5 4z';

const PATHS = {
  pause: 'M8.5 5v14|M15.5 5v14',
  play: '!M8 5.2v13.6a.6.6 0 0 0 .9.5l10.6-6.8a.6.6 0 0 0 0-1L8.9 4.7a.6.6 0 0 0-.9.5z',
  close: 'M6 6l12 12|M18 6L6 18',
  back: 'M14.5 5.5L8 12l6.5 6.5',
  plus: 'M12 5v14|M5 12h14',
  minus: 'M5 12h14',
  map: `${CIRCLE_9}|!M15.8 8.2l-2.3 5.3-5.3 2.3 2.3-5.3z`,
  ship: 'M12 3l2.2 7 6.3 6.5v2l-6.5-1.8-.7 2.3h-2.6l-.7-2.3-6.5 1.8v-2L9.8 10z',
  view: 'M2.5 12s3.5-6.2 9.5-6.2 9.5 6.2 9.5 6.2-3.5 6.2-9.5 6.2S2.5 12 2.5 12z|M12 9.2a2.8 2.8 0 1 0 0 5.6a2.8 2.8 0 1 0 0-5.6z',
  target: 'M12 6.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11z|M12 2.5v4|M12 17.5v4|M2.5 12h4|M17.5 12h4',
  missile: 'M12 2.8c2.1 2 3 4.5 3 7.4V16H9v-5.8c0-2.9.9-5.4 3-7.4z|M9 12.5l-2.6 3v3.2L9 17|M15 12.5l2.6 3v3.2L15 17|M12 18.5v2.7',
  boost: 'M6 12.5l6-6 6 6|M6 18.5l6-6 6 6',
  brake: 'M6 5.5l6 6 6-6|M6 11.5l6 6 6-6',
  fire: '!M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z|M12 2.5V6|M12 18v3.5|M2.5 12H6|M18 12h3.5',
  cruise: 'M13 6l6 6-6 6|M3.5 8.5h6|M5.5 12H13|M3.5 15.5h6',
  dock: 'M12 3v9.5|M8 9l4 4 4-4|M4.5 14.5V19h15v-4.5',
  flare: 'M12 8.2a3.8 3.8 0 1 0 0 7.6a3.8 3.8 0 1 0 0-7.6z|M12 2.5v3|M12 18.5v3|M2.5 12h3|M18.5 12h3|M5.3 5.3l2.1 2.1|M16.6 16.6l2.1 2.1|M5.3 18.7l2.1-2.1|M16.6 7.4l2.1-2.1',
  settings:
    'M4 7h10|M18 7h2|M4 12h3|M11 12h9|M4 17h12|M16 5a2 2 0 1 0 0 4a2 2 0 1 0 0-4z|M9 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4z|M18 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4z',
  help: `${CIRCLE_9}|M9.6 9.6a2.5 2.5 0 1 1 3.6 2.2c-.8.5-1.2 1-1.2 2|!M12 16.2a.9.9 0 1 0 0 1.8a.9.9 0 1 0 0-1.8z`,
  sound: `${SPEAKER}|M15.5 9.2a4 4 0 0 1 0 5.6|M18 6.8a7.4 7.4 0 0 1 0 10.4`,
  mute: `${SPEAKER}|M16 9.5l5 5|M21 9.5l-5 5`,
  exit: 'M10 4.5H5v15h5|M14 8l4 4-4 4|M18 12H9.5',
  camera: 'M3.5 8h3.6l1.6-2.5h6.6L16.9 8h3.6v11h-17z|M12 10.3a3.2 3.2 0 1 0 0 6.4a3.2 3.2 0 1 0 0-6.4z',
  share: 'M12 3.5v11|M8 7.5l4-4 4 4|M7.5 11H5.5v9.5h13V11h-2',
  rollLeft: 'M19 12a7 7 0 0 0-12.5-4.3|M6 3.5V8h4.5',
  rollRight: 'M5 12a7 7 0 0 1 12.5-4.3|M18 3.5V8h-4.5',
  assist: `${CIRCLE_9}|M3.5 12H9l3-3 3 3h5.5`,
  shield: 'M12 3l7 2.8v5.4c0 4.4-2.9 8-7 9.8-4.1-1.8-7-5.4-7-9.8V5.8z',
  hull: 'M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z',
  power: 'M13 2.5L5.5 13.5H11l-1 8 7.5-11H12z',
  fit: 'M4 9V4h5|M15 4h5v5|M20 15v5h-5|M9 20H4v-5',
  depth: 'M2.5 16.5l6-5h13l-6 5z|M12 13V4|M9.3 6.7L12 4l2.7 2.7',
  gate: 'M12 4.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 1 0 0-15z|M12 8.8a3.2 3.2 0 1 0 0 6.4a3.2 3.2 0 1 0 0-6.4z|M12 2v2.5|M12 19.5V22|M2 12h2.5|M19.5 12H22',
} as const;

export type IconName = keyof typeof PATHS;

/** Text that names icons in braces ("Hold {boost} for a burst"), as nodes with the icons drawn in. */
export function iconText(text: string): (Node | string)[] {
  return text.split(/\{(\w+)\}/).map((part, i) => (i % 2 ? icon(part as IconName) : part));
}

/** Every icon there is, for checking text that names one in braces. */
export const ICON_NAMES: readonly string[] = Object.keys(PATHS);

const NS = 'http://www.w3.org/2000/svg';

export function icon(name: IconName, className = ''): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className ? `icon ${className}` : 'icon');
  svg.setAttribute('aria-hidden', 'true');
  for (const part of PATHS[name].split('|')) {
    const path = document.createElementNS(NS, 'path');
    const filled = part.startsWith('!');
    path.setAttribute('d', filled ? part.slice(1) : part);
    if (filled) path.setAttribute('class', 'solid');
    svg.appendChild(path);
  }
  return svg;
}

/** The same artwork as canvas paths, for instruments drawn outside the DOM. */
export function iconPaths(name: IconName): { d: string; solid: boolean }[] {
  return PATHS[name].split('|').map((part) => (part.startsWith('!') ? { d: part.slice(1), solid: true } : { d: part, solid: false }));
}

/** Swaps the icon shown inside an element that holds exactly one. */
export function setIcon(holder: Element, name: IconName): void {
  const current = holder.querySelector('svg.icon');
  if (current?.getAttribute('data-icon') === name) return;
  const next = icon(name);
  next.setAttribute('data-icon', name);
  if (current) current.replaceWith(next);
  else holder.prepend(next);
}
