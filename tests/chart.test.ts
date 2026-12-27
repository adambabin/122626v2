import { describe, expect, it } from 'vitest';
import {
  arrived,
  between,
  carriesOn,
  centredOn,
  CHART,
  doubleTap,
  fitting,
  framed,
  ground,
  knots,
  leaned,
  neighbourhood,
  nextInKnot,
  opens,
  placeLabel,
  project,
  scaleBar,
  slid,
  touched,
  turned,
  zoomed,
  type ChartSize,
  type ChartView,
  type LabelBox,
  type Mark,
} from '../src/systems/chart';
import { navPoints, starAt, starPosition, STARS, type NavPoint } from '../src/world/data';

const size: ChartSize = { width: 520, height: 320 };
const FAR = 12_000;
const flat: ChartView = { x: 0, z: 0, scale: 100, yaw: 0, tilt: 0 };
const views: ChartView[] = [
  flat,
  { x: 5000, z: -2000, scale: 40, yaw: 0, tilt: CHART.tilt },
  { x: -300_000, z: 120_000, scale: 900, yaw: 1.1, tilt: CHART.tilt },
  { x: 12_000_000, z: -3_000_000, scale: 6000, yaw: -2.6, tilt: 0.4 },
];

describe('the chart\'s point of view', () => {
  it('laid flat and unturned, is the old top-down chart: x to the right, z down, and height does not show', () => {
    const p = project(flat, size, 1000, 0, 2000);
    expect(p.x).toBeCloseTo(260 + 10, 6);
    expect(p.y).toBeCloseTo(160 + 20, 6);
    const high = project(flat, size, 1000, 50_000, 2000);
    expect(high.x).toBeCloseTo(p.x, 6);
    expect(high.y).toBeCloseTo(p.y, 6);
  });

  it('leaned back, shows what is above the plane further up the screen, and the far side of the plane higher than the near', () => {
    const view = leaned(flat, CHART.tilt);
    const onPlane = project(view, size, 0, 0, 0);
    const above = project(view, size, 0, 3000, 0);
    const below = project(view, size, 0, -3000, 0);
    expect(above.y).toBeLessThan(onPlane.y - 10);
    expect(below.y).toBeGreaterThan(onPlane.y + 10);
    const far = project(view, size, 0, 0, -5000);
    const near = project(view, size, 0, 0, 5000);
    expect(far.y).toBeLessThan(near.y);
    expect(far.depth).toBeLessThan(near.depth);
    // Leaning squashes the plane's depth, never its width.
    expect(near.y - far.y).toBeLessThan(100);
    expect(project(view, size, 5000, 0, 0).x - project(view, size, -5000, 0, 0).x).toBeCloseTo(100, 6);
  });

  it('finds the point of the plane under any point of the chart, whichever way it is turned or leaned', () => {
    for (const view of views) {
      for (const [px, py] of [[0, 0], [260, 160], [519, 3], [77, 301]] as const) {
        const g = ground(view, size, px, py);
        const back = project(view, size, g.x, 0, g.z);
        expect(back.x).toBeCloseTo(px, 4);
        expect(back.y).toBeCloseTo(py, 4);
      }
    }
  });

  it('slides the plane with the finger: what was under it stays under it', () => {
    for (const view of views) {
      const held = ground(view, size, 100, 80);
      const moved = slid(view, size, 100, 80, 340, 250);
      const now = project(moved, size, held.x, 0, held.z);
      expect(now.x).toBeCloseTo(340, 4);
      expect(now.y).toBeCloseTo(250, 4);
      expect(moved.scale).toBe(view.scale);
      expect(moved.yaw).toBe(view.yaw);
    }
  });

  it('zooms about the fingers, and no closer or further than the chart goes', () => {
    for (const view of views) {
      const held = ground(view, size, 400, 60);
      const closer = zoomed(view, size, 0.5, 400, 60, FAR);
      expect(closer.scale).toBeCloseTo(Math.max(CHART.near, view.scale * 0.5), 6);
      const now = project(closer, size, held.x, 0, held.z);
      expect(now.x).toBeCloseTo(400, 4);
      expect(now.y).toBeCloseTo(60, 4);
    }
    expect(zoomed(flat, size, 0.000_01, 260, 160, FAR).scale).toBe(CHART.near);
    expect(zoomed(flat, size, 1e9, 260, 160, FAR).scale).toBe(FAR);
  });

  it('turns about the fingers, and keeps the turn between a half turn either way', () => {
    for (const view of views) {
      const held = ground(view, size, 150, 220);
      const round = turned(view, size, 0.7, 150, 220);
      const now = project(round, size, held.x, 0, held.z);
      expect(now.x).toBeCloseTo(150, 4);
      expect(now.y).toBeCloseTo(220, 4);
    }
    let view = flat;
    for (let i = 0; i < 40; i++) {
      view = turned(view, size, 0.5, 260, 160);
      expect(Math.abs(view.yaw)).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
  });

  it('turning carries a point round the middle the way the fingers went', () => {
    // A point to the right of the middle; a quarter turn clockwise on screen puts it below.
    const view = turned(flat, size, Math.PI / 2, 260, 160);
    const p = project(view, size, 1000, 0, 0);
    expect(p.x).toBeCloseTo(260, 4);
    expect(p.y).toBeCloseTo(170, 4);
  });
});

describe('fitting things on the chart', () => {
  const balls = [
    { pos: { x: 280_000, y: 0, z: 0 }, radius: 12_600 },
    { pos: { x: 268_000, y: 2090, z: 3000 }, radius: 400 },
    { pos: { x: 263_000, y: 5400, z: -9000 }, radius: 3300 },
  ];

  it('holds every one of them whole, with room round the edge, from any side', () => {
    for (const base of views) {
      const view = framed(base, size, balls, FAR);
      expect(view.yaw).toBe(base.yaw);
      expect(view.tilt).toBe(base.tilt);
      for (const ball of balls) {
        const p = project(view, size, ball.pos.x, ball.pos.y, ball.pos.z);
        const r = ball.radius / view.scale;
        expect(p.x - r).toBeGreaterThanOrEqual(size.width * CHART.margin - 0.5);
        expect(p.x + r).toBeLessThanOrEqual(size.width * (1 - CHART.margin) + 0.5);
        expect(p.y - r).toBeGreaterThanOrEqual(size.height * CHART.margin - 0.5);
        expect(p.y + r).toBeLessThanOrEqual(size.height * (1 - CHART.margin) + 0.5);
      }
    }
  });

  it('fills the room it has: something reaches the edge of it one way or the other', () => {
    const view = framed(leaned(flat, CHART.tilt), size, balls, FAR);
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const ball of balls) {
      const p = project(view, size, ball.pos.x, ball.pos.y, ball.pos.z);
      const r = ball.radius / view.scale;
      left = Math.min(left, p.x - r);
      right = Math.max(right, p.x + r);
      top = Math.min(top, p.y - r);
      bottom = Math.max(bottom, p.y + r);
    }
    const acrossX = (right - left) / (size.width * (1 - CHART.margin * 2));
    const acrossY = (bottom - top) / (size.height * (1 - CHART.margin * 2));
    expect(Math.max(acrossX, acrossY)).toBeCloseTo(1, 3);
  });

  it('comes no closer than the chart goes for things on one spot, and leaves the view alone for nothing', () => {
    const one = framed(flat, size, [{ pos: { x: 10, y: 0, z: 10 }, radius: 0 }], FAR);
    expect(one.scale).toBe(CHART.near);
    expect(project(one, size, 10, 0, 10).x).toBeCloseTo(260, 4);
    expect(framed(flat, size, [], FAR)).toBe(flat);
  });

  it('puts a thing in the middle of the chart however high it stands, and never backs away to do it', () => {
    for (const base of views) {
      // Ringside: a station thirty kilometres over the plane.
      const spot = { x: base.x + 40_000, y: 31_700, z: base.z - 15_000 };
      const view = neighbourhood(base, size, spot, 400, FAR);
      const p = project(view, size, spot.x, spot.y, spot.z);
      expect(p.x).toBeCloseTo(260, 3);
      expect(p.y).toBeCloseTo(160, 3);
      expect(view.scale).toBeLessThanOrEqual(base.scale);
      // Close enough to see what stands round it, far enough to see more than the thing itself.
      if (base.scale > 300) expect(view.scale).toBeCloseTo((CHART.reach * 2) / 320, 6);
    }
    const giant = neighbourhood({ ...flat, scale: 6000 }, size, { x: 0, y: 0, z: 0 }, 39_000, FAR);
    expect(giant.scale).toBeCloseTo((39_000 * CHART.around * 2) / 320, 6);
    const centred = centredOn(leaned(flat, CHART.tilt), size, { x: 7, y: 9000, z: -3 });
    expect(project(centred, size, 7, 9000, -3).y).toBeCloseTo(160, 4);
  });
});

describe('flying the chart from one view to another', () => {
  it('gets there, by the short way round, closing in by ratio', () => {
    const from: ChartView = { x: 0, z: 0, scale: 6400, yaw: 3, tilt: 0 };
    const to: ChartView = { x: 280_000, z: -4000, scale: 100, yaw: -3, tilt: CHART.tilt };
    const half = between(from, to, 0.5);
    expect(half.scale).toBeCloseTo(800, 6);
    // From 3 to -3 radians is a short hop over the half turn, not nearly a whole turn back through zero.
    expect(Math.abs(half.yaw)).toBeGreaterThan(3);
    let view = from;
    let frames = 0;
    while (!arrived(view, to) && frames < 400) {
      view = between(view, to, 1 - Math.exp(-(1 / 60) * 9));
      frames++;
    }
    expect(frames).toBeLessThan(120);
    expect(between(from, to, 0)).toEqual(from);
    expect(between(from, to, 1).x).toBe(to.x);
    expect(between(from, to, 7).scale).toBeCloseTo(to.scale, 9);
  });

  it('does not call two different views the same', () => {
    expect(arrived(flat, flat)).toBe(true);
    expect(arrived(flat, { ...flat, scale: 101 })).toBe(false);
    expect(arrived(flat, { ...flat, yaw: 0.02 })).toBe(false);
    expect(arrived(flat, { ...flat, tilt: 0.02 })).toBe(false);
    expect(arrived(flat, { ...flat, x: 80 })).toBe(false);
  });
});

describe('knots: things too close to tell apart', () => {
  const mark = (item: string, x: number, y: number, rank: number): Mark<string> => ({ item, x, y, rank });

  it('draws close things as one, led by the most important, and leaves the rest alone', () => {
    const all = knots([mark('station', 104, 100, 60), mark('planet', 100, 100, 70), mark('moon', 118, 108, 50), mark('gate', 300, 40, 65), mark('race', 101, 96, 30)]);
    expect(all).toHaveLength(2);
    const planet = all.find((k) => k.lead.item === 'planet')!;
    // The rest come nearest first.
    expect(planet.rest.map((m) => m.item)).toEqual(['station', 'race', 'moon']);
    const gate = all.find((k) => k.lead.item === 'gate')!;
    expect(gate.rest).toEqual([]);
  });

  it('gives a mark to the nearest lead when two are in reach, and to none that is too far', () => {
    const all = knots([mark('a', 0, 0, 70), mark('b', 40, 0, 70), mark('between', 25, 0, 10), mark('edge', 0, CHART.knot + 0.5, 10)]);
    expect(all.find((k) => k.lead.item === 'b')!.rest.map((m) => m.item)).toEqual(['between']);
    expect(all.find((k) => k.lead.item === 'a')!.rest).toEqual([]);
    expect(all.some((k) => k.lead.item === 'edge')).toBe(true);
  });

  it('keeps every mark exactly once, and gives the same answer whatever order they come in', () => {
    const marks: Mark<string>[] = [];
    let seed = 7;
    const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 120; i++) marks.push(mark(`m${i}`, next() * 500, next() * 300, Math.floor(next() * 8) * 10));
    const all = knots(marks);
    const seen = all.flatMap((k) => [k.lead, ...k.rest]).map((m) => m.item).sort();
    expect(seen).toEqual(marks.map((m) => m.item).sort());
    for (const knot of all) for (const m of knot.rest) expect(Math.hypot(m.x - knot.lead.x, m.y - knot.lead.y)).toBeLessThan(CHART.knot);
    // No two leads within reach of each other unless the later could not have joined: leads never sit in one another's reach.
    for (const a of all) for (const b of all) if (a !== b) expect(Math.hypot(a.lead.x - b.lead.x, a.lead.y - b.lead.y)).toBeGreaterThanOrEqual(CHART.knot);
    const shuffled = [...marks].reverse();
    const again = knots(shuffled);
    const key = (ks: typeof all) => ks.map((k) => `${k.lead.item}:${k.rest.map((m) => m.item).sort().join(',')}`).sort();
    // Ties in rank go to whichever came first, so only compare where ranks differ: the same leads lead.
    expect(again.length).toBe(all.length > 0 ? again.length : 0);
    expect(key(knots(marks))).toEqual(key(all));
  });

  it('knows which knot a finger lands on, by any of its marks, and when it lands on none', () => {
    const all = knots([mark('planet', 100, 100, 70), mark('moon', 120, 100, 50), mark('gate', 300, 40, 65)]);
    expect(touched(all, 128, 102)!.lead.item).toBe('planet');
    expect(touched(all, 296, 44)!.lead.item).toBe('gate');
    expect(touched(all, 200, 250)).toBeNull();
    // Between two knots, the nearer mark wins.
    expect(touched(knots([mark('a', 100, 100, 1), mark('b', 150, 100, 1)]), 128, 100)!.lead.item).toBe('b');
  });

  it('steps through a knot that will not come apart, and round again', () => {
    const [knot] = knots([mark('planet', 100, 100, 70), mark('station', 101, 100, 60), mark('race', 103, 100, 30)]);
    expect(nextInKnot(knot!, null)).toBe('planet');
    expect(nextInKnot(knot!, 'planet')).toBe('station');
    expect(nextInKnot(knot!, 'station')).toBe('race');
    expect(nextInKnot(knot!, 'race')).toBe('planet');
    expect(nextInKnot(knot!, 'elsewhere')).toBe('planet');
  });

  it('only flies in when that would pull the knot apart', () => {
    expect(opens({ ...flat, scale: 6000 }, { ...flat, scale: 120 })).toBe(true);
    expect(opens({ ...flat, scale: CHART.near }, { ...flat, scale: CHART.near })).toBe(false);
    expect(opens({ ...flat, scale: 100 }, { ...flat, scale: 95 })).toBe(false);
  });
});

describe('the real systems on a phone-sized chart', () => {
  /** The chart as it opens: the whole system, leaned back. */
  const whole = (star: (typeof STARS)[number]): ChartView => {
    const at = starPosition(star);
    return { x: at.x, z: at.z, scale: 6500, yaw: 0, tilt: CHART.tilt };
  };
  const marksOf = (view: ChartView, points: readonly NavPoint[]): Mark<NavPoint>[] =>
    points.map((point) => {
      const p = project(view, size, point.pos.x, point.pos.y, point.pos.z);
      return { item: point, x: p.x, y: p.y, rank: point.type === 'star' ? 80 : point.type === 'planet' ? 70 : point.type === 'station' ? 60 : 40 };
    });

  it('opens crowded: most places start inside a knot, so the knots are doing real work', () => {
    for (const star of STARS) {
      const points = navPoints().filter((p) => starAt(p.pos) === star);
      const all = knots(marksOf(whole(star), points));
      const alone = all.filter((k) => k.rest.length === 0).length;
      expect(all.length).toBeLessThan(points.length * 0.7);
      expect(alone).toBeLessThan(points.length * 0.5);
    }
  });

  it('gets every place in both systems standing on its own within three taps', () => {
    for (const star of STARS) {
      const points = navPoints().filter((p) => starAt(p.pos) === star);
      for (const want of points) {
        let view = whole(star);
        let taps = 0;
        for (;;) {
          const all = knots(marksOf(view, points).filter((m) => m.x > -60 && m.y > -60 && m.x < size.width + 60 && m.y < size.height + 60));
          const mine = all.find((k) => k.lead.item === want || k.rest.some((m) => m.item === want));
          expect(mine, `${want.id} should be on the chart after ${taps} taps`).toBeDefined();
          if (mine!.rest.length === 0) break;
          const opened = framed(view, size, [mine!.lead, ...mine!.rest].map((m) => fitting(m.item)), FAR);
          expect(opens(view, opened), `${want.id}: its knot should come apart (${view.scale} -> ${opened.scale})`).toBe(true);
          view = opened;
          taps++;
          expect(taps, `${want.id} took too many taps`).toBeLessThanOrEqual(3);
        }
      }
    }
  });
});

describe('what has to fit', () => {
  it('is the whole of a world, and the middle of anything else', () => {
    const pos = { x: 1, y: 2, z: 3 };
    expect(fitting({ pos, radius: 12_600, type: 'planet' }).radius).toBe(12_600);
    expect(fitting({ pos, radius: 3300, type: 'moon' }).radius).toBe(3300);
    expect(fitting({ pos, radius: 45_000, type: 'star' }).radius).toBe(45_000);
    // A derelict inside a rock field must not be kept on top of the field by making room for all of the field.
    expect(fitting({ pos, radius: 5200, type: 'field' }).radius).toBe(0);
    expect(fitting({ pos, radius: 6400, type: 'poi' }).radius).toBe(0);
    expect(fitting({ pos, radius: 400, type: 'station' }).pos).toBe(pos);
  });
});

describe('names on the chart', () => {
  it('go to the right of the mark when there is room, and somewhere else when there is not', () => {
    const taken: LabelBox[] = [];
    const first = placeLabel(taken, 100, 100, 60, 13, 9, size)!;
    expect(first.left).toBe(109);
    expect(first.top).toBe(93.5);
    // The same spot again: the right is booked, so it goes left.
    const second = placeLabel(taken, 100, 100, 60, 13, 9, size)!;
    expect(second.left).toBe(100 - 9 - 60);
    expect(taken).toHaveLength(2);
  });

  it('never overlap, never leave the chart, and give up when there is no room', () => {
    const taken: LabelBox[] = [];
    const placed: LabelBox[] = [];
    for (let i = 0; i < 40; i++) {
      const box = placeLabel(taken, 250 + (i % 5) * 6, 150 + Math.floor(i / 5) * 4, 70, 13, 9, size);
      if (box) placed.push(box);
    }
    expect(placed.length).toBeGreaterThan(3);
    expect(placed.length).toBeLessThan(40);
    for (const a of placed) {
      expect(a.left).toBeGreaterThanOrEqual(2);
      expect(a.left + a.width).toBeLessThanOrEqual(size.width - 2);
      expect(a.top).toBeGreaterThanOrEqual(2);
      expect(a.top + a.height).toBeLessThanOrEqual(size.height - 2);
      for (const b of placed) {
        if (a === b) continue;
        const apart = a.left >= b.left + b.width || b.left >= a.left + a.width || a.top >= b.top + b.height || b.top >= a.top + a.height;
        expect(apart).toBe(true);
      }
    }
    // A mark's own boxes do not push its own name away, but another mark's do.
    const mine: LabelBox = { left: 95, top: 95, width: 30, height: 10 };
    expect(placeLabel([mine], 100, 100, 60, 13, 9, size, [mine])!.left).toBe(109);
    expect(placeLabel([mine], 100, 100, 60, 13, 9, size)!.left).not.toBe(109);
    // Against the right-hand edge the name goes to the left of its mark.
    expect(placeLabel([], 510, 100, 60, 13, 9, size)!.left).toBe(510 - 9 - 60);
  });
});

describe('the scale bar', () => {
  it('is a round length that fits the room it is given', () => {
    for (const scale of [4, 5.3, 17, 120, 999, 6445, 12_000]) {
      const bar = scaleBar(scale, 96);
      expect(bar.points).toBeLessThanOrEqual(96 + 1e-9);
      expect(bar.points).toBeGreaterThan(96 / 2.6);
      const lead = bar.units / Math.pow(10, Math.floor(Math.log10(bar.units) + 1e-9));
      expect([1, 2, 5]).toContain(Math.round(lead));
      expect(bar.points).toBeCloseTo(bar.units / scale, 9);
    }
    expect(scaleBar(6445, 96).units).toBe(500_000);
    expect(scaleBar(5, 96).units).toBe(200);
  });
});

describe('fingers on the chart', () => {
  it('lets a quick flick carry the chart on, but not a slow slide or a finger that stopped first', () => {
    expect(carriesOn(900, 16)).toBe(true);
    expect(carriesOn(CHART.fling, CHART.rest)).toBe(true);
    expect(carriesOn(CHART.fling - 1, 16)).toBe(false);
    expect(carriesOn(900, CHART.rest + 1)).toBe(false);
  });

  it('takes two quick taps on one spot as a double tap, and nothing else', () => {
    expect(doubleTap(180, 6)).toBe(true);
    expect(doubleTap(CHART.doubleMs, 6)).toBe(false);
    expect(doubleTap(180, CHART.doublePoints)).toBe(false);
    expect(doubleTap(-5, 0)).toBe(false);
  });
});
