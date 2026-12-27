import { describe, expect, it } from 'vitest';
import { burn, comfortText, fare, jolt, mood, MOOD_ARRIVAL, MOOD_WARNING, RIDE, type Mood } from '../src/systems/passengers';

describe('a passenger\'s comfort', () => {
  it('falls with every hit, more for a hard one, within bounds', () => {
    expect(jolt(1, 7)).toBeCloseTo(1 - RIDE.hitLeast, 6);
    expect(jolt(1, 38)).toBeCloseTo(1 - 38 / RIDE.hitScale, 6);
    expect(jolt(1, 5000)).toBeCloseTo(1 - RIDE.hitMost, 6);
    expect(jolt(1, 38)).toBeLessThan(jolt(1, 7));
    // A scrape that did nothing is not felt.
    expect(jolt(0.8, 0)).toBe(0.8);
    expect(jolt(0.8, -3)).toBe(0.8);
  });

  it('falls while the boost is held, and not otherwise', () => {
    expect(burn(1, 4)).toBeCloseTo(1 - 4 * RIDE.burn, 6);
    expect(burn(0.5, 0)).toBe(0.5);
    // A long hard burn costs about what a couple of solid hits do.
    expect(1 - burn(1, 10)).toBeGreaterThan(0.15);
    expect(1 - burn(1, 10)).toBeLessThan(0.4);
  });

  it('never leaves the range 0 to 1, whatever it is given', () => {
    let comfort = 1;
    for (let i = 0; i < 100; i++) comfort = jolt(comfort, 50);
    expect(comfort).toBe(0);
    expect(burn(0.01, 60)).toBe(0);
    expect(jolt(7, 10)).toBeLessThanOrEqual(1);
    expect(jolt(Number.NaN, 10)).toBeLessThanOrEqual(1);
    expect(burn(-4, 1)).toBe(0);
  });
});

describe('the fare', () => {
  it('pays in full with a tip for a smooth ride', () => {
    expect(fare(1000, 1)).toBe(1150);
    expect(fare(1000, RIDE.tipAt)).toBeGreaterThan(1000);
  });

  it('follows comfort down, to a floor', () => {
    const fares = [1, 0.89, 0.7, 0.5, 0.3, 0.1, 0].map((comfort) => fare(1000, comfort));
    for (let i = 1; i < fares.length; i++) expect(fares[i]!).toBeLessThan(fares[i - 1]!);
    expect(fare(1000, 0)).toBe(1000 * RIDE.least);
    // Something is always paid: they did arrive.
    expect(fare(400, 0)).toBeGreaterThan(0);
  });

  it('is a round number', () => {
    for (const comfort of [0, 0.13, 0.5, 0.77, 0.9, 1]) expect(fare(985, comfort) % 10).toBe(0);
  });

  it('makes one hit cost less than the tip, and a fight cost real money', () => {
    // A single stray shot on a careful trip still leaves a tip.
    expect(fare(1000, jolt(1, 7))).toBeGreaterThan(1000);
    // Ten hits and a long burn do not.
    let comfort = 1;
    for (let i = 0; i < 10; i++) comfort = jolt(comfort, 7);
    comfort = burn(comfort, 8);
    expect(fare(1000, comfort)).toBeLessThan(800);
  });
});

describe('mood', () => {
  it('runs from delighted to furious as comfort falls', () => {
    expect([1, 0.9, 0.8, 0.5, 0.3, 0.1, 0].map(mood)).toEqual(['delighted', 'delighted', 'content', 'uneasy', 'shaken', 'furious', 'furious']);
  });

  it('warns only when things are going badly, and has a word for every arrival', () => {
    const moods: Mood[] = ['delighted', 'content', 'uneasy', 'shaken', 'furious'];
    expect(MOOD_WARNING.delighted).toBe('');
    expect(MOOD_WARNING.content).toBe('');
    for (const m of moods.slice(2)) expect(MOOD_WARNING[m].length).toBeGreaterThan(10);
    for (const m of moods) expect(MOOD_ARRIVAL[m].length).toBeGreaterThan(5);
    expect(new Set(moods.map((m) => MOOD_ARRIVAL[m])).size).toBe(moods.length);
  });

  it('reads as a percentage', () => {
    expect(comfortText(1)).toBe('100%');
    expect(comfortText(0.826)).toBe('83%');
    expect(comfortText(-1)).toBe('0%');
  });
});
