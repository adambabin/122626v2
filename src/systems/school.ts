/**
 * Flight school: a short run of lessons that takes a new pilot through the
 * game by having them do each thing once. One lesson at a time, in order;
 * each is finished by doing it, never by reading about it, and pays a
 * little. It replaces the timed text hints the first release showed.
 *
 * The rules are plain data and comparisons so they can be tested without a
 * game running: a lesson is done when the facts say so.
 */

/** What the game can tell the school about the pilot right now. */
export interface Facts {
  /** Radians the nose has swung, in total. Only the swing since the lesson began counts. */
  turned: number;
  speed: number;
  /** Top speed without boost. */
  maxSpeed: number;
  /** The station docked at, or null in flight. */
  docked: string | null;
  cruising: boolean;
  /** Running totals. Only an increase since the lesson began counts. */
  bought: number;
  contracts: number;
  refits: number;
  mined: number;
  kills: number;
  races: number;
}

export type LessonId = 'steer' | 'boost' | 'dock' | 'buy' | 'contract' | 'cruise' | 'arrive' | 'refit' | 'mine' | 'fight' | 'race';

export interface Lesson {
  id: LessonId;
  title: string;
  /**
   * What to do. Icon names in braces are drawn as the buttons themselves;
   * {side} is the hand the steering is under.
   */
  brief: string;
  /** Credits paid when it is done. */
  reward: number;
  /** Done at a station rather than in flight. */
  docked: boolean;
  /** How a flight lesson reads from inside a station, where it differs. */
  atStation?: string;
  /** How it reads with the phone held upright and flown with one thumb, where it differs. */
  upright?: string;
  done(now: Facts, start: Facts, home: string): boolean;
}

export const LESSONS: readonly Lesson[] = [
  {
    id: 'steer', title: 'Find your feet', reward: 50, docked: false,
    brief: 'Drag the {side} side of the screen to steer. Swing the nose right round.',
    upright: 'Drag in the lower half of the screen to steer. Swing the nose right round.',
    done: (now, start) => now.turned - start.turned >= 1.5,
  },
  {
    id: 'boost', title: 'Open her up', reward: 50, docked: false,
    brief: 'Slide the strip on the {side} edge up to full, then hold {boost}.',
    upright: 'Slide the strip on the edge up to full, then tap {boost}.',
    done: (now) => now.speed >= now.maxSpeed * 1.25,
  },
  {
    id: 'dock', title: 'Come alongside', reward: 150, docked: false,
    brief: 'Fly towards a station. When {dock} appears, press it: the autopilot takes you in.',
    done: (now) => now.docked !== null,
  },
  {
    id: 'buy', title: 'Fill the hold', reward: 100, docked: true,
    brief: 'On the Market tab, buy something cheap. The line under each price says where it sells for more.',
    done: (now, start) => now.bought > start.bought,
  },
  {
    id: 'contract', title: 'Take a contract', reward: 100, docked: true,
    brief: 'On the Contracts tab, accept one. It pays when you get there.',
    done: (now, start) => now.contracts > start.contracts,
  },
  {
    id: 'cruise', title: 'Cross the system', reward: 150, docked: false,
    brief: 'Open the map {map}, pick another station, then press {cruise}.',
    atStation: 'Launch, then open the map {map}, pick another station and press {cruise}.',
    done: (now) => now.cruising,
  },
  {
    id: 'arrive', title: 'Make the sale', reward: 300, docked: false,
    brief: 'Dock at a different station and sell what you carried.',
    atStation: 'Launch and fly to a different station. Sell what you carried there.',
    done: (now, _start, home) => now.docked !== null && now.docked !== home,
  },
  {
    id: 'refit', title: 'Make her yours', reward: 200, docked: false,
    brief: 'Tap {ship} and buy a part or an upgrade. Each shows what it changes before you pay.',
    atStation: 'On the Shipyard or Upgrades tab, buy a part or an upgrade. Each shows what it changes before you pay.',
    done: (now, start) => now.refits > start.refits,
  },
  {
    id: 'mine', title: 'Break rocks', reward: 250, docked: false,
    brief: 'Fly into an asteroid field and shoot a rock apart {fire}. What it held goes in your hold.',
    done: (now, start) => now.mined > start.mined,
  },
  {
    id: 'fight', title: 'Stand your ground', reward: 400, docked: false,
    brief: 'Pirates hunt in the rock fields. Destroy one {fire}. If a missile comes, flare when the button lights.',
    done: (now, start) => now.kills > start.kills,
  },
  {
    id: 'race', title: 'Against the clock', reward: 400, docked: false,
    brief: 'Find a race course on the map {map}, fly through its green gate, and finish.',
    done: (now, start) => now.races > start.races,
  },
];

/** Paid on top of the last lesson for finishing the school. */
export const GRADUATION = 1000;

/** What a save keeps of the school. */
export interface SchoolRecord {
  /** Index of the lesson in hand; LESSONS.length once finished or skipped. */
  step: number;
  /** The first station docked at, so "a different station" means something. */
  home: string;
  /** The controls tour has been seen, or skipped. */
  toured: boolean;
}

export function freshSchool(): SchoolRecord {
  return { step: 0, home: '', toured: false };
}

export function cleanSchool(raw: unknown, stationIds: ReadonlySet<string>): SchoolRecord {
  if (!raw || typeof raw !== 'object') return freshSchool();
  const r = raw as Record<string, unknown>;
  const step = typeof r.step === 'number' && Number.isFinite(r.step) ? Math.max(0, Math.min(LESSONS.length, Math.floor(r.step))) : 0;
  const home = typeof r.home === 'string' && stationIds.has(r.home) ? r.home : '';
  // A pilot from before there was a tour, already past the first lesson, is not stopped for one now.
  const toured = typeof r.toured === 'boolean' ? r.toured : step > 0;
  return { step, home, toured };
}

export interface Passed {
  lesson: Lesson;
  /** Credits earned: the lesson's own, plus the graduation purse on the last. */
  reward: number;
  graduated: boolean;
}

export class School {
  private start: Facts;

  /**
   * @param record the save's copy, changed in place as lessons are passed
   * @param now the facts as they stand, from which the lesson in hand is measured
   */
  constructor(
    readonly record: SchoolRecord,
    now: Facts,
  ) {
    this.start = { ...now };
  }

  /** The lesson in hand, or null once the school is finished. */
  get lesson(): Lesson | null {
    return LESSONS[this.record.step] ?? null;
  }

  get finished(): boolean {
    return this.record.step >= LESSONS.length;
  }

  /** "3/11" */
  get progress(): string {
    return `${Math.min(this.record.step + 1, LESSONS.length)}/${LESSONS.length}`;
  }

  /**
   * Looks at the facts and passes the lesson in hand if they satisfy it.
   * At most one lesson is passed per call, so each gets its moment.
   */
  check(now: Facts): Passed | null {
    if (now.docked !== null && this.record.home === '') this.record.home = now.docked;
    const lesson = this.lesson;
    if (!lesson || !lesson.done(now, this.start, this.record.home)) return null;
    this.record.step++;
    this.rebase(now);
    const graduated = this.finished;
    return { lesson, reward: lesson.reward + (graduated ? GRADUATION : 0), graduated };
  }

  /** Measures the lesson in hand from here (after a reload, or a lesson passed). */
  rebase(now: Facts): void {
    this.start = { ...now };
  }

  /** For pilots who know all this: ends the school without paying. */
  skip(): void {
    this.record.step = LESSONS.length;
  }

  /** Starts it again from the first lesson, controls tour and all. */
  restart(now: Facts): void {
    this.record.step = 0;
    this.record.toured = false;
    this.rebase(now);
  }

  /** The controls tour comes once, before the first lesson. */
  get tourDue(): boolean {
    return !this.record.toured && this.record.step === 0;
  }
}

/** What the screens show of the school. */
export interface SchoolView {
  /** "3/11" */
  progress: string;
  title: string;
  brief: string;
  /** The lesson just passed and what it paid, to be shown once; '' otherwise. */
  passed: string;
}

/** The line shown to the pilot, with {side} filled in. `upright` is a phone held tall and flown with one thumb. */
export function briefFor(lesson: Lesson, leftHanded: boolean, docked: boolean, upright = false): string {
  const side = leftHanded ? 'right' : 'left';
  const words = (upright && lesson.upright) || lesson.brief;
  // Read in the wrong place, a lesson starts with how to get to the right one.
  if (docked && !lesson.docked) return (lesson.atStation ?? `Launch first. ${words}`).replaceAll('{side}', side);
  const brief = words.replaceAll('{side}', side);
  return lesson.docked && !docked ? `Dock at a station {dock}. ${brief}` : brief;
}
