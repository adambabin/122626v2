/**
 * The system chart's point of view, and the rules for reading a crowded sky
 * off it. The chart is the orbital plane seen from above and leaned back, so
 * what stands over a world shows above it instead of on top of it; it can be
 * slid, zoomed and turned under the fingers, and a knot of things too close
 * to tell apart is drawn as one mark that opens when it is touched.
 *
 * This is the arithmetic; the map screen draws with it.
 */

export interface ChartView {
  /** The point of the orbital plane at the middle of the chart. */
  x: number;
  z: number;
  /** World units to one point of screen. */
  scale: number;
  /** Turn about the vertical, in radians. At 0, +x runs to the right and +z down the screen. */
  yaw: number;
  /** Lean back from straight down, in radians. At 0 the chart is flat and heights do not show. */
  tilt: number;
}

export interface ChartSize {
  width: number;
  height: number;
}

export interface Spot {
  x: number;
  y: number;
  z: number;
}

/** A spot with a size: a world is a ball, and the whole ball has to fit. */
export interface Ball {
  pos: Spot;
  radius: number;
}

const SOLID: ReadonlySet<string> = new Set(['star', 'planet', 'moon']);

/**
 * What has to be in view to have a thing in view: the whole of a world, but
 * only the middle of anything else. A rock field or a cloud is wide and thin,
 * and making room for all of it would keep whatever lies inside it on top of it.
 */
export function fitting(thing: { pos: Spot; radius: number; type: string }): Ball {
  return { pos: thing.pos, radius: SOLID.has(thing.type) ? thing.radius : 0 };
}

export const CHART = {
  /** How far the chart leans back when it is shown in depth. */
  tilt: 0.92,
  /** The closest look: world units to a point. */
  near: 4,
  /** Marks nearer than this many points are drawn as one. */
  knot: 26,
  /** A touch this near a mark counts as touching it. */
  touch: 30,
  /** Room left round a knot when the chart flies in to open it, as a share of the chart. */
  margin: 0.24,
  /** A double tap comes this much closer. */
  dive: 2.6,
  /** A thing's neighbourhood, for flying to it: this many of its own radii, and never less than `reach`. */
  around: 5,
  reach: 20_000,
  /** A drag let go faster than this (points a second) carries on, if the finger had not come to rest first. */
  fling: 140,
  rest: 90,
  /** Two taps this close together, in time and place, are a double tap. */
  doubleMs: 320,
  doublePoints: 30,
} as const;

/** Where a point in space falls on the chart. `depth` grows toward the viewer, for drawing far things first. */
export function project(view: ChartView, size: ChartSize, x: number, y: number, z: number): { x: number; y: number; depth: number } {
  const dx = x - view.x;
  const dz = z - view.z;
  const cos = Math.cos(view.yaw);
  const sin = Math.sin(view.yaw);
  const rx = dx * cos - dz * sin;
  const rz = dx * sin + dz * cos;
  return {
    x: size.width / 2 + rx / view.scale,
    y: size.height / 2 + (rz * Math.cos(view.tilt) - y * Math.sin(view.tilt)) / view.scale,
    depth: rz,
  };
}

/** The point of the orbital plane under a point of the chart. */
export function ground(view: ChartView, size: ChartSize, px: number, py: number): { x: number; z: number } {
  const rx = (px - size.width / 2) * view.scale;
  const rz = ((py - size.height / 2) * view.scale) / Math.cos(view.tilt);
  const cos = Math.cos(view.yaw);
  const sin = Math.sin(view.yaw);
  return { x: view.x + rx * cos + rz * sin, z: view.z - rx * sin + rz * cos };
}

/** Moves the view so that what was under one point of the chart is under another: a finger dragging the plane. */
export function slid(view: ChartView, size: ChartSize, fromX: number, fromY: number, toX: number, toY: number): ChartView {
  const from = ground(view, size, fromX, fromY);
  const to = ground(view, size, toX, toY);
  return { ...view, x: view.x + from.x - to.x, z: view.z + from.z - to.z };
}

/** Changes a view and then shifts it so the plane point under (px, py) has not moved. */
function about(view: ChartView, next: ChartView, size: ChartSize, px: number, py: number): ChartView {
  const before = ground(view, size, px, py);
  const after = ground(next, size, px, py);
  return { ...next, x: next.x + before.x - after.x, z: next.z + before.z - after.z };
}

/** Zooms about a point of the chart, so what is under the fingers stays under them. A factor below 1 comes closer. */
export function zoomed(view: ChartView, size: ChartSize, factor: number, px: number, py: number, far: number): ChartView {
  const scale = Math.min(far, Math.max(CHART.near, view.scale * factor));
  return about(view, { ...view, scale }, size, px, py);
}

/** Turns the chart about a point of it. */
export function turned(view: ChartView, size: ChartSize, angle: number, px: number, py: number): ChartView {
  return about(view, { ...view, yaw: wrap(view.yaw + angle) }, size, px, py);
}

/** Leans the chart back or stands it up, about its middle. */
export function leaned(view: ChartView, tilt: number): ChartView {
  return { ...view, tilt };
}

function wrap(angle: number): number {
  let a = angle % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * The view, with the same turn and lean, that holds every one of some points
 * with room to spare. Used to open a knot and to show a whole system.
 */
export function framed(view: ChartView, size: ChartSize, balls: readonly Ball[], far: number, margin: number = CHART.margin): ChartView {
  if (balls.length === 0) return view;
  const cos = Math.cos(view.yaw);
  const sin = Math.sin(view.yaw);
  const lean = Math.cos(view.tilt);
  const lift = Math.sin(view.tilt);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const { pos, radius } of balls) {
    // A ball looks the same size from any side, so it takes its radius of room every way.
    const u = pos.x * cos - pos.z * sin;
    const v = (pos.x * sin + pos.z * cos) * lean - pos.y * lift;
    minX = Math.min(minX, u - radius);
    maxX = Math.max(maxX, u + radius);
    minY = Math.min(minY, v - radius);
    maxY = Math.max(maxY, v + radius);
  }
  const roomX = Math.max(1, size.width * (1 - margin * 2));
  const roomY = Math.max(1, size.height * (1 - margin * 2));
  const scale = Math.min(far, Math.max(CHART.near, (maxX - minX) / roomX, (maxY - minY) / roomY));
  // The middle of the box, put back on the plane.
  const u = (minX + maxX) / 2;
  const v = (minY + maxY) / 2 / lean;
  return { ...view, scale, x: u * cos + v * sin, z: -u * sin + v * cos };
}

/** The view that shows a thing and what stands round it. */
export function neighbourhood(view: ChartView, size: ChartSize, spot: Spot, radius: number, far: number): ChartView {
  const reach = Math.max(CHART.reach, radius * CHART.around);
  const scale = Math.min(far, Math.max(CHART.near, (reach * 2) / Math.max(1, Math.min(size.width, size.height))));
  // Never further out than the pilot already is: flying to a thing should not lose their place.
  return centredOn({ ...view, scale: Math.min(view.scale, scale) }, size, spot);
}

/** The view moved so a point in space, at whatever height, sits in the middle of the chart. */
export function centredOn(view: ChartView, size: ChartSize, spot: Spot): ChartView {
  const flat = { ...view, x: spot.x, z: spot.z };
  const seen = project(flat, size, spot.x, spot.y, spot.z);
  // Something high above the plane shows up the screen from the ground under it: bring the thing itself to the middle.
  return slid(flat, size, seen.x, seen.y, size.width / 2, size.height / 2);
}

/** Whether a drag that has just been let go carries the chart on. */
export function carriesOn(speed: number, restedMs: number): boolean {
  return restedMs <= CHART.rest && speed >= CHART.fling;
}

/** Whether a tap so soon after another, so near it, makes the pair a double tap. */
export function doubleTap(sinceMs: number, apart: number): boolean {
  return sinceMs >= 0 && sinceMs < CHART.doubleMs && apart < CHART.doublePoints;
}

/** Part of the way from one view to another: sizes by ratio, the turn by the short way round. */
export function between(a: ChartView, b: ChartView, t: number): ChartView {
  const k = Math.min(1, Math.max(0, t));
  return {
    x: a.x + (b.x - a.x) * k,
    z: a.z + (b.z - a.z) * k,
    scale: a.scale * Math.pow(b.scale / a.scale, k),
    yaw: wrap(a.yaw + wrap(b.yaw - a.yaw) * k),
    tilt: a.tilt + (b.tilt - a.tilt) * k,
  };
}

/** Whether two views are as good as the same, so a flight between them can end. */
export function arrived(a: ChartView, b: ChartView): boolean {
  const slack = Math.min(a.scale, b.scale) * 0.5;
  return (
    Math.abs(a.x - b.x) < slack &&
    Math.abs(a.z - b.z) < slack &&
    Math.abs(Math.log(a.scale / b.scale)) < 0.004 &&
    Math.abs(wrap(a.yaw - b.yaw)) < 0.004 &&
    Math.abs(a.tilt - b.tilt) < 0.004
  );
}

export interface Mark<T> {
  item: T;
  /** Where it falls on the chart. */
  x: number;
  y: number;
  /** What leads a knot: the higher wins. */
  rank: number;
}

export interface Knot<T> {
  lead: Mark<T>;
  /** The rest of the knot, nearest the lead first. Empty for a mark standing alone. */
  rest: Mark<T>[];
}

/**
 * Gathers marks too close to tell apart into knots. The most important mark
 * leads; anything within reach of a lead joins it, and the nearest lead wins.
 */
export function knots<T>(marks: readonly Mark<T>[], reach: number = CHART.knot): Knot<T>[] {
  const ordered = marks.map((mark, index) => ({ mark, index })).sort((a, b) => b.mark.rank - a.mark.rank || a.index - b.index);
  const out: Knot<T>[] = [];
  for (const { mark } of ordered) {
    let home: Knot<T> | null = null;
    let nearest = reach;
    for (const knot of out) {
      const d = Math.hypot(knot.lead.x - mark.x, knot.lead.y - mark.y);
      if (d < nearest) {
        nearest = d;
        home = knot;
      }
    }
    if (home) home.rest.push(mark);
    else out.push({ lead: mark, rest: [] });
  }
  for (const knot of out) knot.rest.sort((a, b) => Math.hypot(a.x - knot.lead.x, a.y - knot.lead.y) - Math.hypot(b.x - knot.lead.x, b.y - knot.lead.y));
  return out;
}

/** The knot a touch lands on: the one holding the mark nearest the touch, if any is near enough. */
export function touched<T>(all: readonly Knot<T>[], px: number, py: number, reach: number = CHART.touch): Knot<T> | null {
  let best: Knot<T> | null = null;
  let nearest = reach;
  for (const knot of all) {
    for (const mark of [knot.lead, ...knot.rest]) {
      const d = Math.hypot(mark.x - px, mark.y - py);
      if (d < nearest) {
        nearest = d;
        best = knot;
      }
    }
  }
  return best;
}

/** Whether flying in would pull a knot apart: false once the chart is as close as it goes, or its marks sit on one spot. */
export function opens(view: ChartView, opened: ChartView): boolean {
  return opened.scale < view.scale * 0.8;
}

/** Who comes after `current` when a knot that will not open is touched again. */
export function nextInKnot<T>(knot: Knot<T>, current: T | null): T {
  const all = [knot.lead, ...knot.rest];
  const at = all.findIndex((mark) => mark.item === current);
  return all[(at + 1) % all.length]!.item;
}

export interface LabelBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function clash(a: LabelBox, b: LabelBox): boolean {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
}

/**
 * Finds room for a name beside a mark: to the right if it is free, else left,
 * below, above, or off one of its corners. Returns null when every place is taken, and otherwise books
 * the place so later names keep clear of it. `own` are the mark's own booked
 * boxes (itself, its count), which its name may sit against.
 */
export function placeLabel(taken: LabelBox[], x: number, y: number, width: number, height: number, gap: number, size: ChartSize, own: readonly LabelBox[] = []): LabelBox | null {
  const slant = gap * 0.75;
  const tries: LabelBox[] = [
    { left: x + gap, top: y - height / 2, width, height },
    { left: x - gap - width, top: y - height / 2, width, height },
    { left: x - width / 2, top: y + gap, width, height },
    { left: x - width / 2, top: y - gap - height, width, height },
    { left: x + slant, top: y + slant, width, height },
    { left: x + slant, top: y - slant - height, width, height },
    { left: x - slant - width, top: y + slant, width, height },
    { left: x - slant - width, top: y - slant - height, width, height },
  ];
  for (const box of tries) {
    if (box.left < 2 || box.top < 2 || box.left + box.width > size.width - 2 || box.top + box.height > size.height - 2) continue;
    if (taken.some((other) => !own.includes(other) && clash(box, other))) continue;
    taken.push(box);
    return box;
  }
  return null;
}

/** A round length for the scale bar: the largest of 1, 2 or 5 times a power of ten that fits in `room` points. */
export function scaleBar(scale: number, room: number): { units: number; points: number } {
  const most = scale * room;
  const power = Math.pow(10, Math.floor(Math.log10(Math.max(most, 1e-9))));
  const units = most >= power * 5 ? power * 5 : most >= power * 2 ? power * 2 : power;
  return { units, points: units / scale };
}
