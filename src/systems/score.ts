/**
 * The score: what the music does in each situation. Calm space is a slow
 * drifting pad; the cruise drive adds a shimmer; a fight brings a pulse and
 * darker chords that press harder as the hull fails; a race drives. Only
 * the plan lives here. The sound itself is made by the audio system, so
 * this can be tested without a speaker.
 */

export type Mood = 'calm' | 'cruise' | 'combat' | 'race';

export interface Score {
  /** Chords in Hz, lowest note first. Played in order, round and round. */
  chords: readonly (readonly number[])[];
  /** Seconds between chord changes. */
  every: number;
  /** Seconds for a chord to swell in. */
  attack: number;
  /** Low-pass cutoff in Hz: higher is brighter. */
  cutoff: number;
  /** Bass pulses a second. 0 for none. */
  pulse: number;
  /** Arpeggio notes a second, picked from the upper notes of the chord. 0 for none. */
  arp: number;
}

// D minor throughout, so one mood can fade into another without a clash.
const DRIFT = [
  [146.83, 293.66, 440, 698.46, 1046.5, 1318.5],
  [116.54, 349.23, 466.16, 587.33, 880, 1174.66],
  [174.61, 349.23, 523.25, 880, 1318.5, 1567.98],
  [98, 293.66, 392, 466.16, 698.46, 1046.5],
] as const;

export const SCORES: Readonly<Record<Mood, Score>> = {
  calm: { chords: DRIFT, every: 11, attack: 4, cutoff: 2400, pulse: 0, arp: 0 },
  cruise: { chords: DRIFT, every: 8, attack: 3, cutoff: 3000, pulse: 0, arp: 3 },
  combat: {
    // Dm, Bb, Gm, then A with its C sharp pulling back to D: the oldest trick for tension.
    chords: [
      [146.83, 220, 293.66, 349.23, 440],
      [116.54, 233.08, 293.66, 349.23, 466.16],
      [98, 196, 293.66, 392, 466.16],
      [110, 220, 277.18, 329.63, 440],
    ],
    every: 5.5,
    attack: 0.8,
    cutoff: 3200,
    pulse: 2.4,
    arp: 0,
  },
  race: {
    // F, C, Dm, Bb: the same key seen from its bright side.
    chords: [
      [174.61, 261.63, 349.23, 440, 523.25],
      [130.81, 261.63, 329.63, 392, 523.25],
      [146.83, 293.66, 349.23, 440, 587.33],
      [116.54, 233.08, 349.23, 466.16, 587.33],
    ],
    every: 4.4,
    attack: 0.5,
    cutoff: 3600,
    pulse: 2.8,
    arp: 5.6,
  },
};

export interface Situation {
  /** Hostile ships in the fight. */
  hostiles: number;
  cruising: boolean;
  racing: boolean;
  /** False on the title screen, docked, or dead. */
  flying: boolean;
}

/** A fight outranks a race, a race outranks the cruise drive, and anything else is calm. */
export function moodFor(now: Situation): Mood {
  if (!now.flying) return 'calm';
  if (now.hostiles > 0) return 'combat';
  if (now.racing) return 'race';
  return now.cruising ? 'cruise' : 'calm';
}

/** Seconds between bass pulses. `intensity` 0–1 (how badly the fight is going) quickens it by up to a quarter. */
export function beatInterval(score: Score, intensity: number): number {
  if (score.pulse <= 0) return Infinity;
  const push = Number.isFinite(intensity) ? Math.min(1, Math.max(0, intensity)) : 0;
  return 1 / (score.pulse * (1 + push * 0.25));
}

/** The note an arpeggio step plays: up and back down through the chord's upper notes. */
export function arpNote(chord: readonly number[], step: number): number {
  const upper = chord.length > 2 ? chord.slice(2) : chord;
  const span = upper.length * 2 - 2;
  if (span <= 0) return upper[0]!;
  const k = ((Math.floor(step) % span) + span) % span;
  return upper[k < upper.length ? k : span - k]!;
}
