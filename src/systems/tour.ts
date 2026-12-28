/**
 * The controls tour: before the first lesson of flight school, the game stops
 * and points at each thing on the screen in turn, with a line on what it is
 * for. After that, each lesson keeps an arrow on the control it is asking for.
 *
 * What is pointed at, what is said, and where the arrows and the card go are
 * all worked out here, as plain data and arithmetic, so they can be tested
 * without a screen.
 */
import type { LessonId } from './school';

/** A thing on the flight screen that can be pointed at. */
export type TourTarget = 'stick' | 'throttle' | 'fire' | 'boost' | 'brake' | 'cruise' | 'dock' | 'ship' | 'view' | 'map' | 'pause';

export interface TourMark {
  target: TourTarget;
  /** A word beside it, where a stop points at several things at once. */
  label?: string;
}

export interface TourStop {
  id: string;
  title: string;
  /** What it is for. Icon names in braces are drawn as the buttons themselves; {side} is the hand the steering is under. */
  text: string;
  /** The heading and the line with the phone held upright and flown with one thumb, where they differ. */
  uprightTitle?: string;
  upright?: string;
  marks: readonly TourMark[];
}

export const TOUR: readonly TourStop[] = [
  {
    id: 'steer', title: 'Steering',
    text: 'Put a thumb anywhere on the {side} side and drag. A stick appears under it: the ship follows your thumb.',
    upright: 'Put your thumb anywhere in the lower half and drag. A stick appears under it: the ship follows your thumb.',
    marks: [{ target: 'stick' }],
  },
  {
    id: 'speed', title: 'Speed',
    text: 'Slide this strip up to go faster, down to slow, right down to stop. The ship holds the speed you leave it at.',
    marks: [{ target: 'throttle' }],
  },
  {
    id: 'fire', title: 'Weapons',
    text: 'Hold {fire} to fire. More buttons join it only when there is something to fight.',
    upright: 'The guns open up by themselves when your nose is on a hostile. A tap on {fire} shoots for two seconds.',
    marks: [{ target: 'fire' }],
  },
  {
    id: 'boost', title: 'Boost and brake',
    text: 'Hold {boost} for a burst of speed while your power lasts. Hold {brake} to stop quickly.',
    upright: 'A tap on {boost} burns for three seconds while your power lasts. A tap on {brake} holds the brake until you tap it again.',
    marks: [{ target: 'boost', label: 'Boost' }, { target: 'brake', label: 'Brake' }],
  },
  {
    id: 'travel', title: 'Getting about',
    text: '{cruise} is the cruise drive, for crossing between worlds: tap it once you are clear of a port. {dock} shows up near a station: tap it and the autopilot takes you in.',
    marks: [{ target: 'cruise', label: 'Cruise' }, { target: 'dock', label: 'Dock' }],
  },
  {
    id: 'corner', title: 'The corner buttons',
    uprightTitle: 'The bottom row',
    text: 'Your ship and its upgrades, the view from outside or from the seat, the map for picking where to go, and pause.',
    marks: [{ target: 'ship', label: 'Ship' }, { target: 'view', label: 'View' }, { target: 'map', label: 'Map' }, { target: 'pause', label: 'Pause' }],
  },
];

/** The line for a stop, with {side} filled in. `upright` is a phone held tall and flown with one thumb. */
export function tourText(stop: TourStop, leftHanded: boolean, upright = false): string {
  return ((upright && stop.upright) || stop.text).replaceAll('{side}', leftHanded ? 'right' : 'left');
}

/** The heading for a stop. */
export function tourTitle(stop: TourStop, upright = false): string {
  return (upright && stop.uprightTitle) || stop.title;
}

/** Where the tour is, as "2 / 6". */
export function tourProgress(index: number, count: number): string {
  return `${Math.min(index + 1, count)} / ${count}`;
}

/**
 * The stops there is something to show for: a mark whose control is not on
 * this screen is dropped, and a stop left with none is passed over.
 */
export function stopsFor(present: (target: TourTarget) => boolean, stops: readonly TourStop[] = TOUR): TourStop[] {
  const kept: TourStop[] = [];
  for (const stop of stops) {
    const marks = stop.marks.filter((mark) => present(mark.target));
    if (marks.length > 0) kept.push(marks.length === stop.marks.length ? stop : { ...stop, marks });
  }
  return kept;
}

// ---------------------------------------------------------------------------
// Lessons: the control each one is asking for, right now
// ---------------------------------------------------------------------------

export interface PointerContext {
  /** The speed setting, 0 to 1. */
  throttle: number;
  /** The dock button is on screen. */
  canDock: boolean;
  /** A course is set. */
  course: boolean;
  cruise: 'off' | 'charging' | 'on' | 'locked';
  /** Hostiles are close enough to fight. */
  combat: boolean;
  /** The lesson's line is on screen: it has just begun, or the pilot has just come back to the seat. */
  brief: boolean;
  /** A thumb is on the stick. */
  steering: boolean;
}

/**
 * What to keep an arrow on for the lesson in hand, or null for none. The
 * first lessons are pointed at until they are done; later ones only while
 * their line is up or the control they need has just become usable, so an
 * arrow never sits on the screen through a long flight.
 */
export function pointerFor(lesson: LessonId, c: PointerContext): TourTarget | null {
  switch (lesson) {
    case 'steer':
      // Once a thumb is on it the stick is under the thumb: nothing left to point at.
      return c.steering ? null : 'stick';
    case 'boost':
      return c.throttle < 0.97 ? 'throttle' : 'boost';
    case 'dock':
    case 'arrive':
      return c.canDock ? 'dock' : null;
    case 'cruise':
      if (!c.course) return c.brief ? 'map' : null;
      return c.cruise === 'off' ? 'cruise' : null;
    case 'refit':
      return c.brief ? 'ship' : null;
    case 'race':
      return c.brief && !c.course ? 'map' : null;
    case 'fight':
      return c.brief && c.combat ? 'fire' : null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Where things go
// ---------------------------------------------------------------------------

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export type Side = 'left' | 'right' | 'above' | 'below';

/** The box that holds all of these. */
export function around(boxes: readonly Box[]): Box {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.left);
    top = Math.min(top, box.top);
    right = Math.max(right, box.left + box.width);
    bottom = Math.max(bottom, box.top + box.height);
  }
  return boxes.length ? { left, top, width: right - left, height: bottom - top } : { left: 0, top: 0, width: 0, height: 0 };
}

export function grown(box: Box, by: number): Box {
  return { left: box.left - by, top: box.top - by, width: box.width + by * 2, height: box.height + by * 2 };
}

function overlap(a: Box, b: Box): number {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * The side of a thing an arrow comes at it from: the side facing the most
 * open screen, since that is where the arrow, and any word with it, have room.
 * Things in a row are all given the same side by passing the row as `among`.
 */
export function openSide(box: Box, screen: Size, among: Box = box): Side {
  const room: [Side, number][] = [
    ['above', among.top / screen.height],
    ['below', (screen.height - among.top - among.height) / screen.height],
    ['left', among.left / screen.width],
    ['right', (screen.width - among.left - among.width) / screen.width],
  ];
  // A row is pointed at from above or below, a column from the side, so the arrows do not land on its neighbours.
  const row = among.width > among.height * 1.5 && among !== box;
  const column = among.height > among.width * 1.5 && among !== box;
  let best: Side = 'above';
  let most = -Infinity;
  for (const [side, share] of room) {
    if (row && (side === 'left' || side === 'right')) continue;
    if (column && (side === 'above' || side === 'below')) continue;
    if (share > most) {
      most = share;
      best = side;
    }
  }
  return best;
}

export interface Arrow {
  /** The tip, just off the edge of what it points at. */
  x: number;
  y: number;
  /** Which way it points, in degrees clockwise from pointing right. */
  angle: number;
}

/** An arrow coming at a box from one side, its tip `gap` off the edge. */
export function arrowAt(box: Box, from: Side, gap: number): Arrow {
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  switch (from) {
    case 'left':
      return { x: box.left - gap, y: cy, angle: 0 };
    case 'right':
      return { x: box.left + box.width + gap, y: cy, angle: 180 };
    case 'above':
      return { x: cx, y: box.top - gap, angle: 90 };
    default:
      return { x: cx, y: box.top + box.height + gap, angle: 270 };
  }
}

/** Where the far end of an arrow is, `length` back from its tip: where a word for it goes. */
export function arrowTail(arrow: Arrow, length: number): { x: number; y: number } {
  const radians = (arrow.angle * Math.PI) / 180;
  return { x: arrow.x - Math.cos(radians) * length, y: arrow.y - Math.sin(radians) * length };
}

/**
 * Where the card with the words goes: wholly on screen, clear of everything
 * it is talking about if there is anywhere that is, and otherwise wherever
 * it covers least. Of the clear places, the one nearest the thing wins, so
 * the eye does not have to cross the screen between the words and the arrow.
 */
export function placeCard(keepClear: readonly Box[], card: Size, screen: Size, margin: number): Box {
  const spot = around(keepClear);
  const maxLeft = Math.max(margin, screen.width - margin - card.width);
  const maxTop = Math.max(margin, screen.height - margin - card.height);
  const clampX = (x: number): number => Math.min(maxLeft, Math.max(margin, x));
  const clampY = (y: number): number => Math.min(maxTop, Math.max(margin, y));
  const midX = clampX(spot.left + spot.width / 2 - card.width / 2);
  const midY = clampY(spot.top + spot.height / 2 - card.height / 2);
  const centreX = clampX((screen.width - card.width) / 2);
  const centreY = clampY((screen.height - card.height) / 2);
  const tries: [number, number][] = [
    [clampX(spot.left + spot.width + margin), midY],
    [clampX(spot.left - margin - card.width), midY],
    [midX, clampY(spot.top - margin - card.height)],
    [midX, clampY(spot.top + spot.height + margin)],
    [centreX, centreY],
    [centreX, margin],
    [centreX, maxTop],
    [margin, centreY],
    [maxLeft, centreY],
  ];
  let best: Box = { left: centreX, top: centreY, ...card };
  let least = Infinity;
  for (const [left, top] of tries) {
    const box: Box = { left, top, ...card };
    let cost = 0;
    for (const clear of keepClear) cost += overlap(box, clear);
    // Among equals, the nearer to what it describes.
    const away = Math.hypot(left + card.width / 2 - (spot.left + spot.width / 2), top + card.height / 2 - (spot.top + spot.height / 2));
    const score = cost * 1000 + away;
    if (score < least) {
      least = score;
      best = box;
    }
  }
  return best;
}
