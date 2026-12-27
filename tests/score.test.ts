import { describe, expect, it } from 'vitest';
import { arpNote, beatInterval, moodFor, SCORES, type Mood } from '../src/systems/score';

const MOODS = Object.keys(SCORES) as Mood[];

describe('the score', () => {
  it('has a plan for every mood, in notes a phone can play', () => {
    expect(MOODS.sort()).toEqual(['calm', 'combat', 'cruise', 'race']);
    for (const mood of MOODS) {
      const score = SCORES[mood];
      expect(score.chords.length, mood).toBeGreaterThanOrEqual(3);
      expect(score.every, mood).toBeGreaterThan(2);
      expect(score.attack, mood).toBeGreaterThan(0);
      expect(score.attack, mood).toBeLessThan(score.every);
      expect(score.cutoff, mood).toBeGreaterThan(1000);
      for (const chord of score.chords) {
        expect(chord.length, mood).toBeGreaterThanOrEqual(4);
        for (let i = 0; i < chord.length; i++) {
          expect(chord[i], mood).toBeGreaterThanOrEqual(90);
          expect(chord[i], mood).toBeLessThanOrEqual(1600);
          if (i > 0) expect(chord[i], mood).toBeGreaterThanOrEqual(chord[i - 1]!);
        }
      }
    }
  });

  it('keeps calm space calm and gives a fight a pulse', () => {
    expect(SCORES.calm.pulse).toBe(0);
    expect(SCORES.calm.arp).toBe(0);
    expect(SCORES.cruise.pulse).toBe(0);
    expect(SCORES.cruise.arp).toBeGreaterThan(0);
    expect(SCORES.combat.pulse).toBeGreaterThan(1.5);
    expect(SCORES.race.pulse).toBeGreaterThan(SCORES.combat.pulse);
    // A fight changes chord faster than open space does.
    expect(SCORES.combat.every).toBeLessThan(SCORES.calm.every);
  });

  it('never layers more than a handful of voices', () => {
    // Chords overlap while one fades into the next; pulses and arpeggio notes are short.
    for (const mood of MOODS) {
      const score = SCORES[mood];
      const hold = score.every + Math.max(2, score.attack);
      const pads = Math.ceil(hold / score.every) * Math.max(...score.chords.map((c) => c.length));
      const short = Math.ceil(score.pulse * 0.2) * 2 + Math.ceil(score.arp * 0.32);
      expect(pads + short, mood).toBeLessThanOrEqual(20);
    }
  });
});

describe('moodFor', () => {
  const base = { flying: true, hostiles: 0, cruising: false, racing: false };

  it('ranks a fight over a race over the cruise drive', () => {
    expect(moodFor(base)).toBe('calm');
    expect(moodFor({ ...base, cruising: true })).toBe('cruise');
    expect(moodFor({ ...base, racing: true })).toBe('race');
    expect(moodFor({ ...base, racing: true, cruising: true })).toBe('race');
    expect(moodFor({ ...base, hostiles: 1 })).toBe('combat');
    expect(moodFor({ ...base, hostiles: 3, racing: true, cruising: true })).toBe('combat');
  });

  it('is calm whenever the pilot is not flying', () => {
    expect(moodFor({ flying: false, hostiles: 4, cruising: true, racing: true })).toBe('calm');
  });
});

describe('beatInterval', () => {
  it('quickens as the fight goes badly, by a quarter at most', () => {
    const easy = beatInterval(SCORES.combat, 0);
    const hard = beatInterval(SCORES.combat, 1);
    expect(easy).toBeCloseTo(1 / SCORES.combat.pulse, 6);
    expect(hard).toBeLessThan(easy);
    expect(hard).toBeCloseTo(easy / 1.25, 6);
    expect(beatInterval(SCORES.combat, 0.5)).toBeGreaterThan(hard);
    expect(beatInterval(SCORES.combat, 0.5)).toBeLessThan(easy);
  });

  it('clamps nonsense and never beats in a mood without a pulse', () => {
    expect(beatInterval(SCORES.combat, 99)).toBe(beatInterval(SCORES.combat, 1));
    expect(beatInterval(SCORES.combat, -5)).toBe(beatInterval(SCORES.combat, 0));
    expect(beatInterval(SCORES.combat, Number.NaN)).toBe(beatInterval(SCORES.combat, 0));
    expect(beatInterval(SCORES.calm, 1)).toBe(Infinity);
  });
});

describe('arpNote', () => {
  it('runs up the upper notes of the chord and back down, for ever', () => {
    const chord = [100, 200, 300, 400, 500];
    const run = Array.from({ length: 9 }, (_, step) => arpNote(chord, step));
    expect(run).toEqual([300, 400, 500, 400, 300, 400, 500, 400, 300]);
    for (let step = -20; step < 200; step++) expect(chord).toContain(arpNote(chord, step));
  });

  it('copes with short chords', () => {
    expect(arpNote([220], 5)).toBe(220);
    expect(arpNote([220, 330], 0)).toBe(220);
    expect(arpNote([220, 330], 1)).toBe(330);
    expect(arpNote([110, 220, 330], 7)).toBe(330);
  });
});
