import { describe, expect, it } from 'vitest';
import { ICON_NAMES } from '../src/ui/icons';
import { cleanSchool, freshSchool, LESSONS, School, type Facts } from '../src/systems/school';
import {
  around,
  arrowAt,
  arrowTail,
  grown,
  openSide,
  placeCard,
  pointerFor,
  stopsFor,
  TOUR,
  tourProgress,
  tourText,
  tourTitle,
  type Box,
  type PointerContext,
  type TourTarget,
} from '../src/systems/tour';

const screen = { width: 844, height: 390 };
const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });
const overlaps = (a: Box, b: Box): boolean => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

describe('the controls tour', () => {
  it('goes round every control a new pilot needs, once each, starting with steering and speed', () => {
    const pointed = TOUR.flatMap((stop) => stop.marks.map((mark) => mark.target));
    expect(new Set(pointed).size).toBe(pointed.length);
    for (const needed of ['stick', 'throttle', 'fire', 'boost', 'brake', 'cruise', 'dock', 'ship', 'view', 'map', 'pause'] as TourTarget[]) expect(pointed).toContain(needed);
    expect(TOUR[0]!.marks[0]!.target).toBe('stick');
    expect(TOUR[1]!.marks[0]!.target).toBe('throttle');
    expect(new Set(TOUR.map((stop) => stop.id)).size).toBe(TOUR.length);
  });

  it('is short: a handful of stops, each a title and a line or two', () => {
    expect(TOUR.length).toBeGreaterThanOrEqual(4);
    expect(TOUR.length).toBeLessThanOrEqual(7);
    for (const stop of TOUR) {
      expect(stop.title.length).toBeGreaterThan(3);
      expect(stop.title.length).toBeLessThanOrEqual(24);
      expect(tourText(stop, false).length).toBeLessThanOrEqual(190);
    }
  });

  it('names a thing wherever it points at several at once, and draws only buttons that exist', () => {
    for (const stop of TOUR) {
      if (stop.marks.length > 1) for (const mark of stop.marks) expect(mark.label, `${stop.id}/${mark.target}`).toBeTruthy();
      for (const name of stop.text.match(/\{(\w+)\}/g) ?? []) {
        const word = name.slice(1, -1);
        if (word !== 'side') expect(ICON_NAMES, `${stop.id} draws {${word}}`).toContain(word);
      }
    }
  });

  it('says which side the steering is on for the hand the pilot plays with', () => {
    const steer = TOUR[0]!;
    expect(tourText(steer, false)).toContain('left side');
    expect(tourText(steer, true)).toContain('right side');
    for (const stop of TOUR) expect(tourText(stop, true)).not.toContain('{side}');
  });

  it('reads for one thumb when the phone is upright', () => {
    const by = (id: string) => TOUR.find((stop) => stop.id === id)!;
    expect(tourText(by('steer'), false, true)).toContain('lower half');
    expect(tourText(by('steer'), true, true)).toContain('lower half');
    expect(tourText(by('fire'), false, true)).toContain('by themselves');
    expect(tourText(by('boost'), false, true)).toContain('tap');
    expect(tourText(by('boost'), false, true)).not.toMatch(/\bHold\b/);
    expect(tourTitle(by('corner'), true)).toBe('The bottom row');
    expect(tourTitle(by('corner'), false)).toBe('The corner buttons');
    for (const stop of TOUR) {
      const text = tourText(stop, false, true);
      expect(text.length, stop.id).toBeLessThanOrEqual(190);
      expect(text).not.toContain('{side}');
      expect(tourTitle(stop, true).length).toBeGreaterThan(0);
      // A stop with nothing different to say upright says what it always says.
      if (!stop.upright) expect(text).toBe(tourText(stop, false));
    }
  });

  it('counts its stops from one', () => {
    expect(tourProgress(0, 6)).toBe('1 / 6');
    expect(tourProgress(5, 6)).toBe('6 / 6');
    expect(tourProgress(9, 6)).toBe('6 / 6');
  });

  it('passes over what this screen does not have, and keeps the rest in order', () => {
    const all = stopsFor(() => true);
    expect(all).toEqual(TOUR);
    const noDock = stopsFor((target) => target !== 'dock');
    expect(noDock).toHaveLength(TOUR.length);
    expect(noDock.find((stop) => stop.id === 'travel')!.marks.map((m) => m.target)).toEqual(['cruise']);
    const noCorner = stopsFor((target) => !['ship', 'view', 'map', 'pause'].includes(target));
    expect(noCorner.map((stop) => stop.id)).toEqual(TOUR.filter((stop) => stop.id !== 'corner').map((stop) => stop.id));
    expect(stopsFor(() => false)).toEqual([]);
    // The tour itself is never changed by a screen that lacks something.
    expect(TOUR.find((stop) => stop.id === 'travel')!.marks).toHaveLength(2);
  });
});

describe('the tour and the save', () => {
  const stations = new Set(['a', 'b']);
  const facts: Facts = { turned: 0, speed: 0, maxSpeed: 1, docked: null, cruising: false, bought: 0, contracts: 0, refits: 0, mined: 0, kills: 0, races: 0 };

  it('is due for a new pilot, once', () => {
    const school = new School(freshSchool(), facts);
    expect(school.tourDue).toBe(true);
    school.record.toured = true;
    expect(school.tourDue).toBe(false);
  });

  it('does not stop a pilot who was already past the first lesson before there was a tour', () => {
    expect(cleanSchool({ step: 4, home: 'a' }, stations).toured).toBe(true);
    expect(cleanSchool({ step: LESSONS.length, home: 'a' }, stations).toured).toBe(true);
    // Still on the first lesson: they have not been shown the controls yet.
    expect(cleanSchool({ step: 0, home: '' }, stations).toured).toBe(false);
    expect(cleanSchool({ step: 0, home: '', toured: true }, stations).toured).toBe(true);
    expect(cleanSchool({ step: 3, home: 'a', toured: 'yes' }, stations).toured).toBe(true);
    expect(cleanSchool(null, stations).toured).toBe(false);
  });

  it('comes round again when flight school is started again, but not for a pilot who skipped school', () => {
    const school = new School({ step: 6, home: 'a', toured: true }, facts);
    school.restart(facts);
    expect(school.tourDue).toBe(true);
    school.record.toured = true;
    school.skip();
    expect(school.tourDue).toBe(false);
    const skipped = new School(freshSchool(), facts);
    skipped.skip();
    expect(skipped.tourDue).toBe(false);
  });
});

describe('the arrow a lesson keeps on its control', () => {
  const quiet: PointerContext = { throttle: 0.6, canDock: false, course: false, cruise: 'locked', combat: false, brief: false, steering: false };

  it('stays on the steering, then the speed strip, then boost, until each is done', () => {
    expect(pointerFor('steer', quiet)).toBe('stick');
    // With a thumb on it there is nothing left to point at.
    expect(pointerFor('steer', { ...quiet, steering: true })).toBeNull();
    expect(pointerFor('boost', quiet)).toBe('throttle');
    expect(pointerFor('boost', { ...quiet, throttle: 1 })).toBe('boost');
  });

  it('goes to the dock button the moment there is one, and to nothing before', () => {
    for (const lesson of ['dock', 'arrive'] as const) {
      expect(pointerFor(lesson, quiet)).toBeNull();
      expect(pointerFor(lesson, { ...quiet, canDock: true })).toBe('dock');
    }
  });

  it('leads through setting a course: the map first, then cruise once it will engage', () => {
    expect(pointerFor('cruise', { ...quiet, brief: true })).toBe('map');
    expect(pointerFor('cruise', quiet)).toBeNull();
    // A course is set but the port still holds the drive: no arrow on a button that will refuse.
    expect(pointerFor('cruise', { ...quiet, course: true })).toBeNull();
    expect(pointerFor('cruise', { ...quiet, course: true, cruise: 'off' })).toBe('cruise');
    expect(pointerFor('cruise', { ...quiet, course: true, cruise: 'charging' })).toBeNull();
  });

  it('only shows with the lesson\'s line for the later lessons, so it never sits through a long flight', () => {
    expect(pointerFor('refit', quiet)).toBeNull();
    expect(pointerFor('refit', { ...quiet, brief: true })).toBe('ship');
    expect(pointerFor('race', { ...quiet, brief: true })).toBe('map');
    expect(pointerFor('race', { ...quiet, brief: true, course: true })).toBeNull();
    expect(pointerFor('fight', { ...quiet, brief: true })).toBeNull();
    expect(pointerFor('fight', { ...quiet, brief: true, combat: true })).toBe('fire');
    expect(pointerFor('fight', { ...quiet, combat: true })).toBeNull();
  });

  it('has nothing to point at for lessons done at a station, or by shooting rocks', () => {
    const loud: PointerContext = { throttle: 1, canDock: true, course: true, cruise: 'off', combat: true, brief: true, steering: true };
    for (const lesson of ['buy', 'contract', 'mine'] as const) expect(pointerFor(lesson, loud)).toBeNull();
    // Every lesson has an answer, even if it is "nothing".
    for (const lesson of LESSONS) expect(() => pointerFor(lesson.id, loud)).not.toThrow();
  });
});

describe('where the arrows go', () => {
  it('comes at a thing from the side with the most open screen', () => {
    // Bottom centre (cruise): from above. Top right corner (pause): from below or the left. Left edge (the speed strip): from the right.
    expect(openSide(box(400, 330, 44, 44), screen)).toBe('above');
    expect(openSide(box(20, 100, 30, 220), screen)).toBe('right');
    expect(openSide(box(790, 150, 44, 44), screen)).toBe('left');
    expect(['below', 'left']).toContain(openSide(box(790, 8, 40, 40), screen));
  });

  it('comes at a row from above or below and a column from the side, so no arrow lands on a neighbour', () => {
    const row = around([box(600, 8, 40, 40), box(650, 8, 40, 40), box(700, 8, 40, 40)]);
    for (const left of [600, 650, 700]) expect(openSide(box(left, 8, 40, 40), screen, row)).toBe('below');
    const column = around([box(780, 200, 50, 50), box(780, 260, 50, 50), box(780, 320, 50, 50)]);
    for (const top of [200, 260, 320]) expect(openSide(box(780, top, 50, 50), screen, column)).toBe('left');
  });

  it('puts the tip just off the edge, pointing in, with the tail further out the same way', () => {
    const target = box(100, 100, 40, 20);
    const cases = [
      ['left', 90, 110, 0],
      ['right', 150, 110, 180],
      ['above', 120, 90, 90],
      ['below', 120, 130, 270],
    ] as const;
    for (const [side, x, y, angle] of cases) {
      const arrow = arrowAt(target, side, 10);
      expect([arrow.x, arrow.y, arrow.angle]).toEqual([x, y, angle]);
      const tail = arrowTail(arrow, 50);
      const centre = { x: 120, y: 110 };
      // The tail is further from the thing than the tip, on the same line.
      expect(Math.hypot(tail.x - centre.x, tail.y - centre.y)).toBeGreaterThan(Math.hypot(arrow.x - centre.x, arrow.y - centre.y) + 49);
      expect(Math.hypot(tail.x - arrow.x, tail.y - arrow.y)).toBeCloseTo(50, 9);
    }
  });

  it('measures a group, and grows a box evenly', () => {
    expect(around([box(10, 20, 30, 40), box(100, 5, 10, 10)])).toEqual({ left: 10, top: 5, width: 100, height: 55 });
    expect(around([])).toEqual({ left: 0, top: 0, width: 0, height: 0 });
    expect(grown(box(10, 10, 20, 20), 5)).toEqual({ left: 5, top: 5, width: 30, height: 30 });
  });
});

describe('where the card goes', () => {
  const card = { width: 320, height: 150 };

  it('is always wholly on the screen, with a margin', () => {
    const spots = [box(0, 0, 60, 60), box(800, 340, 44, 50), box(380, 170, 80, 50), box(0, 100, 420, 290), box(20, 100, 30, 220)];
    for (const spot of spots) {
      for (const size of [screen, { width: 390, height: 844 }, { width: 667, height: 375 }]) {
        const at = placeCard([spot], card, size, 12);
        expect(at.left).toBeGreaterThanOrEqual(12);
        expect(at.top).toBeGreaterThanOrEqual(12);
        expect(at.left + at.width).toBeLessThanOrEqual(size.width - 12 + 1e-9);
        expect(at.top + at.height).toBeLessThanOrEqual(size.height - 12 + 1e-9);
      }
    }
  });

  it('keeps clear of what it is talking about whenever the screen has room', () => {
    const cases: Box[][] = [
      [box(178, 193, 104, 104)],
      [box(20, 100, 30, 220)],
      [box(740, 280, 80, 80)],
      [box(700, 200, 50, 50), box(760, 200, 50, 50)],
      [box(400, 330, 44, 44), box(320, 330, 70, 44)],
      [box(620, 8, 40, 40), box(670, 8, 40, 40), box(720, 8, 40, 40), box(770, 8, 40, 40)],
    ];
    for (const boxes of cases) {
      const at = placeCard(boxes, card, screen, 12);
      for (const b of boxes) expect(overlaps(at, b), JSON.stringify({ at, b })).toBe(false);
    }
  });

  it('goes beside the thing rather than across the screen from it', () => {
    // Something low on the right: the card sits to its left or above it, not in the far corner.
    const spot = box(740, 280, 80, 80);
    const at = placeCard([spot], card, screen, 12);
    const gapX = spot.left - (at.left + at.width);
    const gapY = spot.top - (at.top + at.height);
    expect(Math.max(gapX, gapY)).toBeLessThanOrEqual(13);
  });

  it('covers as little as it can when there is nowhere clear', () => {
    const everywhere = box(0, 0, 844, 390);
    const at = placeCard([everywhere], card, screen, 12);
    expect(at.width).toBe(320);
    // A narrow thing down the middle of a small screen: either side will do, and it picks one rather than sitting on it.
    const pillar = box(180, 0, 30, 844);
    const tall = { width: 390, height: 844 };
    const beside = placeCard([pillar], { width: 160, height: 150 }, tall, 12);
    expect(overlaps(beside, pillar)).toBe(false);
  });
});
