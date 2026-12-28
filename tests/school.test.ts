import { describe, expect, it } from 'vitest';
import { defaultSave, sanitizeSave } from '../src/systems/save';
import { briefFor, cleanSchool, freshSchool, GRADUATION, LESSONS, School, type Facts } from '../src/systems/school';
import { STATIONS } from '../src/world/data';
import { ICON_NAMES } from '../src/ui/icons';

const base = (): Facts => ({ turned: 0, speed: 100, maxSpeed: 260, docked: null, cruising: false, bought: 0, contracts: 0, refits: 0, mined: 0, kills: 0, races: 0 });
const HOME = STATIONS[0]!.id;
const AWAY = STATIONS[1]!.id;

/** The smallest change to the facts that passes each lesson, in order. */
const STEPS: readonly ((facts: Facts) => void)[] = [
  (f) => void (f.turned = 1.6),
  (f) => void (f.speed = 400),
  (f) => void (f.docked = HOME),
  (f) => void f.bought++,
  (f) => void f.contracts++,
  (f) => {
    f.docked = null;
    f.cruising = true;
  },
  (f) => {
    f.cruising = false;
    f.docked = AWAY;
  },
  (f) => void f.refits++,
  (f) => {
    f.docked = null;
    f.mined++;
  },
  (f) => void f.kills++,
  (f) => void f.races++,
];

describe('lessons', () => {
  it('cover the game in an order a new pilot can follow', () => {
    expect(LESSONS.map((lesson) => lesson.id)).toEqual(['steer', 'boost', 'dock', 'buy', 'contract', 'cruise', 'arrive', 'refit', 'mine', 'fight', 'race']);
    expect(STEPS).toHaveLength(LESSONS.length);
    expect(new Set(LESSONS.map((lesson) => lesson.title)).size).toBe(LESSONS.length);
  });

  it('are short, pay something, and only name buttons that exist', () => {
    for (const lesson of LESSONS) {
      for (const docked of [true, false]) expect(briefFor(lesson, false, docked).length, lesson.id).toBeLessThanOrEqual(130);
      expect(lesson.brief.length, lesson.id).toBeLessThanOrEqual(110);
      expect(lesson.title.length, lesson.id).toBeLessThanOrEqual(20);
      expect(lesson.reward, lesson.id).toBeGreaterThan(0);
      for (const [, token] of `${lesson.brief} ${lesson.atStation ?? ''}`.matchAll(/\{(\w+)\}/g)) {
        if (token !== 'side') expect(ICON_NAMES, `${lesson.id} names {${token}}`).toContain(token);
      }
    }
    // The whole school pays about what one good trade run does: a start, not a fortune.
    const total = LESSONS.reduce((sum, lesson) => sum + lesson.reward, 0) + GRADUATION;
    expect(total).toBeGreaterThan(2000);
    expect(total).toBeLessThan(5000);
  });

  it('speak to the hand that is steering', () => {
    expect(briefFor(LESSONS[0]!, false, false)).toContain('left side');
    expect(briefFor(LESSONS[0]!, true, false)).toContain('right side');
    expect(briefFor(LESSONS[1]!, true, false)).toContain('{boost}');
    for (const lesson of LESSONS) for (const docked of [true, false]) expect(briefFor(lesson, true, docked)).not.toContain('{side}');
  });

  it('reads for one thumb when the phone is upright', () => {
    expect(briefFor(LESSONS[0]!, false, false, true)).toContain('lower half');
    expect(briefFor(LESSONS[1]!, false, false, true)).toContain('tap {boost}');
    expect(briefFor(LESSONS[1]!, false, false, true)).not.toContain('hold');
    expect(briefFor(LESSONS[1]!, false, true, true)).toMatch(/^Launch first\. Slide the strip on the edge/);
    for (const lesson of LESSONS) {
      for (const docked of [true, false]) {
        const brief = briefFor(lesson, true, docked, true);
        expect(brief.length, lesson.id).toBeLessThanOrEqual(130);
        expect(brief).not.toContain('{side}');
        if (!lesson.upright) expect(brief).toBe(briefFor(lesson, true, docked));
      }
    }
  });

  it('say how to get to where the lesson is done', () => {
    const by = (id: string) => LESSONS.find((lesson) => lesson.id === id)!;
    // A station lesson, read in flight.
    expect(briefFor(by('buy'), false, false)).toMatch(/^Dock at a station \{dock\}\. On the Market tab/);
    expect(briefFor(by('buy'), false, true)).toMatch(/^On the Market tab/);
    // A flight lesson, read at a station.
    expect(briefFor(by('cruise'), false, true)).toMatch(/^Launch, then open the map/);
    expect(briefFor(by('cruise'), false, false)).toMatch(/^Open the map/);
    expect(briefFor(by('mine'), false, true)).toMatch(/^Launch first\. Fly into an asteroid field/);
    // The ship can be refitted in either place, by different doors.
    expect(briefFor(by('refit'), false, true)).toContain('Shipyard or Upgrades tab');
    expect(briefFor(by('refit'), false, false)).toContain('{ship}');
  });
});

describe('School', () => {
  it('passes each lesson when it is done, one at a time, and pays for it', () => {
    const facts = base();
    const school = new School(freshSchool(), facts);
    let earned = 0;
    STEPS.forEach((step, i) => {
      expect(school.lesson, `lesson ${i}`).toBe(LESSONS[i]);
      expect(school.progress).toBe(`${i + 1}/${LESSONS.length}`);
      // Nothing happens until the pilot does the thing.
      expect(school.check(facts)).toBeNull();
      step(facts);
      const passed = school.check(facts)!;
      expect(passed.lesson, `lesson ${i}`).toBe(LESSONS[i]);
      expect(passed.graduated).toBe(i === LESSONS.length - 1);
      expect(passed.reward).toBe(LESSONS[i]!.reward + (passed.graduated ? GRADUATION : 0));
      earned += passed.reward;
      if (LESSONS[i]!.id === 'steer') facts.turned = 0;
    });
    expect(school.finished).toBe(true);
    expect(school.lesson).toBeNull();
    expect(school.check(facts)).toBeNull();
    expect(earned).toBe(LESSONS.reduce((sum, lesson) => sum + lesson.reward, 0) + GRADUATION);
  });

  it('never passes two lessons at once, even for a pilot who has done it all', () => {
    const veteran: Facts = { ...base(), speed: 600, docked: HOME, bought: 40, contracts: 12, refits: 9, mined: 30, kills: 50, races: 7 };
    const school = new School(freshSchool(), veteran);
    // Old totals do not count: each lesson wants the thing done once more.
    expect(school.check(veteran)).toBeNull();
    veteran.turned = 2;
    expect(school.check(veteran)!.lesson.id).toBe('steer');
    expect(school.check(veteran)!.lesson.id).toBe('boost');
    expect(school.check(veteran)!.lesson.id).toBe('dock');
    expect(school.check(veteran)).toBeNull();
    expect(school.lesson!.id).toBe('buy');
  });

  it('wants a different station for the sale, and remembers which was home', () => {
    const facts = base();
    const record = freshSchool();
    const school = new School(record, facts);
    STEPS.slice(0, 6).forEach((step) => {
      step(facts);
      school.check(facts);
      facts.turned = 0;
    });
    expect(record.home).toBe(HOME);
    expect(school.lesson!.id).toBe('arrive');
    // Back where they started: not a sale run.
    facts.cruising = false;
    facts.docked = HOME;
    expect(school.check(facts)).toBeNull();
    facts.docked = AWAY;
    expect(school.check(facts)!.lesson.id).toBe('arrive');
  });

  it('picks up where it left off after a reload', () => {
    const facts = base();
    const record = freshSchool();
    const before = new School(record, facts);
    STEPS.slice(0, 4).forEach((step) => {
      step(facts);
      before.check(facts);
      facts.turned = 0;
    });
    const saved = cleanSchool(JSON.parse(JSON.stringify(record)), new Set(STATIONS.map((s) => s.id)));
    expect(saved).toEqual({ step: 4, home: HOME, toured: false });
    // The running totals start again from nothing in a new session.
    const again = base();
    again.docked = HOME;
    const after = new School(saved, again);
    expect(after.lesson!.id).toBe('contract');
    expect(after.check(again)).toBeNull();
    again.contracts = 1;
    expect(after.check(again)!.lesson.id).toBe('contract');
  });

  it('can be skipped, and started again', () => {
    const facts = base();
    const school = new School(freshSchool(), facts);
    school.skip();
    expect(school.finished).toBe(true);
    facts.turned = 5;
    expect(school.check(facts)).toBeNull();
    school.restart(facts);
    expect(school.lesson!.id).toBe('steer');
    // Turning done before the restart does not count.
    expect(school.check(facts)).toBeNull();
    facts.turned = 7;
    expect(school.check(facts)!.lesson.id).toBe('steer');
  });
});

describe('the school in the save', () => {
  const ids = new Set(STATIONS.map((s) => s.id));

  it('starts every pilot at the first lesson', () => {
    expect(defaultSave().school).toEqual({ step: 0, home: '', toured: false });
    const old = JSON.parse(JSON.stringify(defaultSave()));
    delete old.school;
    expect(sanitizeSave(old).school).toEqual({ step: 0, home: '', toured: false });
  });

  it('keeps a sensible record and repairs a broken one', () => {
    expect(cleanSchool({ step: 5, home: HOME }, ids)).toEqual({ step: 5, home: HOME, toured: true });
    expect(cleanSchool({ step: 99, home: 'nowhere' }, ids)).toEqual({ step: LESSONS.length, home: '', toured: true });
    expect(cleanSchool({ step: -2 }, ids)).toEqual({ step: 0, home: '', toured: false });
    expect(cleanSchool({ step: 'two' }, ids)).toEqual({ step: 0, home: '', toured: false });
    expect(cleanSchool('graduate', ids)).toEqual({ step: 0, home: '', toured: false });
    expect(cleanSchool({ step: 3.7, home: AWAY }, ids)).toEqual({ step: 3, home: AWAY, toured: true });
    const save = defaultSave();
    save.school = { step: 7, home: AWAY, toured: true };
    expect(sanitizeSave(JSON.parse(JSON.stringify(save))).school).toEqual({ step: 7, home: AWAY, toured: true });
  });
});
