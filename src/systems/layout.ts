/**
 * Where the pilot has put the touch controls. Each control has a home set by
 * the stylesheet (and mirrored by the left-handed layout); a placement shifts
 * it from there and makes it bigger or smaller. Shifts are kept as fractions
 * of the screen so they mean the same thing after the phone is turned or the
 * game is opened on another one.
 *
 * These are the rules; the arranging screen and the controls apply them.
 */

export const CONTROL_IDS = ['fire', 'boost', 'brake', 'missile', 'flare', 'target', 'cruise', 'dock', 'rollLeft', 'rollRight', 'throttle'] as const;
export type ControlId = (typeof CONTROL_IDS)[number];

export const CONTROL_NAMES: Record<ControlId, string> = {
  fire: 'Fire',
  boost: 'Boost',
  brake: 'Brake',
  missile: 'Missile',
  flare: 'Flare',
  target: 'Next target',
  cruise: 'Cruise',
  dock: 'Dock',
  rollLeft: 'Roll left',
  rollRight: 'Roll right',
  throttle: 'Speed strip',
};

/** Controls that change sides with the left-handed layout. The rest sit on the centre line. */
export const SIDED: ReadonlySet<ControlId> = new Set<ControlId>(['fire', 'boost', 'brake', 'missile', 'flare', 'target', 'throttle']);

export const SIZE = {
  min: 0.7,
  max: 1.6,
  step: 0.1,
  /** Nothing may be shrunk below this many points across: a thumb has to be able to find it. */
  touch: 40,
} as const;

/** Two controls covering this much of the smaller one are called out as overlapping. */
export const CROWDED = 0.35;

export interface Placement {
  /** Shift right and down from home, as fractions of the screen's width and height. */
  x: number;
  y: number;
  /** Size as a multiple of the control's own. */
  scale: number;
}

export type ControlLayout = Partial<Record<ControlId, Placement>>;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The screen, with the strips at each edge that the phone keeps for itself. */
export interface Screen {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const HOME: Placement = { x: 0, y: 0, scale: 1 };

const EPSILON = 0.0005;

export function isHome(p: Placement): boolean {
  return Math.abs(p.x) < EPSILON && Math.abs(p.y) < EPSILON && Math.abs(p.scale - 1) < EPSILON;
}

export function placementOf(layout: ControlLayout, id: ControlId): Placement {
  return layout[id] ?? HOME;
}

function finite(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Makes a layout out of whatever was saved: unknown controls dropped, numbers kept in range. */
export function cleanLayout(raw: unknown): ControlLayout {
  const layout: ControlLayout = {};
  if (!raw || typeof raw !== 'object') return layout;
  const source = raw as Record<string, unknown>;
  for (const id of CONTROL_IDS) {
    const entry = source[id];
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const placement: Placement = { x: finite(e.x, 0, -1, 1), y: finite(e.y, 0, -1, 1), scale: finite(e.scale, 1, SIZE.min, SIZE.max) };
    if (!isHome(placement)) layout[id] = placement;
  }
  return layout;
}

/** The layout with one control put somewhere. A control sent home takes no room in the save. */
export function withPlacement(layout: ControlLayout, id: ControlId, placement: Placement): ControlLayout {
  const next: ControlLayout = { ...layout };
  if (isHome(placement)) delete next[id];
  else next[id] = { ...placement };
  return next;
}

/** Where a control ends up on screen: grown or shrunk about its own centre, then shifted. */
export function placedBox(home: Box, p: Placement, screen: Screen): Box {
  const width = home.width * p.scale;
  const height = home.height * p.scale;
  return {
    left: home.left + home.width / 2 - width / 2 + p.x * screen.width,
    top: home.top + home.height / 2 - height / 2 + p.y * screen.height,
    width,
    height,
  };
}

/** The reverse: a control's home, given where it is now and the placement that put it there. */
export function homeBox(now: Box, p: Placement, screen: Screen): Box {
  const width = now.width / p.scale;
  const height = now.height / p.scale;
  return {
    left: now.left + now.width / 2 - width / 2 - p.x * screen.width,
    top: now.top + now.height / 2 - height / 2 - p.y * screen.height,
    width,
    height,
  };
}

/** The smallest a control of this size may be made. */
export function smallest(home: Box): number {
  const across = Math.min(home.width, home.height);
  return Math.min(1, Math.max(SIZE.min, SIZE.touch / Math.max(across, 1)));
}

/**
 * The nearest placement that keeps the whole control on the screen, clear of
 * the phone's own edges, and no smaller than a thumb can find or bigger than
 * the screen can hold.
 */
export function clampPlacement(home: Box, p: Placement, screen: Screen, margin = 4): Placement {
  const roomX = screen.width - screen.left - screen.right - margin * 2;
  const roomY = screen.height - screen.top - screen.bottom - margin * 2;
  const fits = Math.min(roomX / home.width, roomY / home.height);
  const least = Math.min(smallest(home), fits);
  const scale = Math.max(least, Math.min(p.scale, SIZE.max, fits));
  const width = home.width * scale;
  const height = home.height * scale;
  const centreX = home.left + home.width / 2;
  const centreY = home.top + home.height / 2;
  const minX = screen.left + margin + width / 2;
  const maxX = screen.width - screen.right - margin - width / 2;
  const minY = screen.top + margin + height / 2;
  const maxY = screen.height - screen.bottom - margin - height / 2;
  const x = Math.min(maxX, Math.max(minX, centreX + p.x * screen.width));
  const y = Math.min(maxY, Math.max(minY, centreY + p.y * screen.height));
  return { x: (x - centreX) / screen.width, y: (y - centreY) / screen.height, scale };
}

/** One step bigger or smaller. */
export function resized(p: Placement, steps: number): Placement {
  const scale = Math.round((p.scale + steps * SIZE.step) * 100) / 100;
  return { ...p, scale: Math.min(SIZE.max, Math.max(SIZE.min, scale)) };
}

/**
 * The same arrangement for the other hand: what was moved toward the middle
 * still is, on the other side. Controls on the centre line stay as they are.
 */
export function flipLayout(layout: ControlLayout): ControlLayout {
  const flipped: ControlLayout = {};
  for (const id of CONTROL_IDS) {
    const p = layout[id];
    if (!p) continue;
    flipped[id] = SIDED.has(id) ? { ...p, x: -p.x } : { ...p };
  }
  return flipped;
}

/** How much of the smaller of two boxes the other covers, 0 to 1. */
export function overlap(a: Box, b: Box): number {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.max(1, Math.min(a.width * a.height, b.width * b.height));
}

/** Pairs of controls sitting on top of each other. */
export function crowded(boxes: Partial<Record<ControlId, Box>>): [ControlId, ControlId][] {
  const pairs: [ControlId, ControlId][] = [];
  for (let i = 0; i < CONTROL_IDS.length; i++) {
    const a = boxes[CONTROL_IDS[i]!];
    if (!a) continue;
    for (let j = i + 1; j < CONTROL_IDS.length; j++) {
      const b = boxes[CONTROL_IDS[j]!];
      if (b && overlap(a, b) > CROWDED) pairs.push([CONTROL_IDS[i]!, CONTROL_IDS[j]!]);
    }
  }
  return pairs;
}

/** The control under a touch: the smallest one there, so a small button on a big one can still be picked. */
export function controlAt(boxes: Partial<Record<ControlId, Box>>, x: number, y: number): ControlId | null {
  let best: ControlId | null = null;
  let area = Infinity;
  for (const id of CONTROL_IDS) {
    const box = boxes[id];
    if (!box) continue;
    if (x < box.left || x > box.left + box.width || y < box.top || y > box.top + box.height) continue;
    const size = box.width * box.height;
    if (size < area) {
      area = size;
      best = id;
    }
  }
  return best;
}
