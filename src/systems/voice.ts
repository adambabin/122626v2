/**
 * The ship's computer: a few spoken words at the moments that matter, using
 * the speech synthesis built into the browser (no audio files to download).
 * It says little, never talks over itself, and can be switched off.
 *
 * The rules for what gets said are separate from the speaking, so they can
 * be tested without a voice.
 */

export type VoiceLine =
  | 'shields-down'
  | 'hull-critical'
  | 'hostiles'
  | 'clear'
  | 'cruise-on'
  | 'cruise-off'
  | 'docking'
  | 'discovery'
  | 'contract'
  | 'distress'
  | 'wanted'
  | 'hold-full'
  | 'murk'
  | 'missile'
  | 'jump';

/** What is said, and how much it matters: a higher number may cut in on a lower one. */
export const LINES: Readonly<Record<VoiceLine, { text: string; priority: number }>> = {
  'hull-critical': { text: 'Warning. Hull critical.', priority: 3 },
  'shields-down': { text: 'Shields down.', priority: 3 },
  missile: { text: 'Missile inbound.', priority: 3 },
  hostiles: { text: 'Hostiles inbound.', priority: 2 },
  wanted: { text: 'Wanted target ahead.', priority: 2 },
  distress: { text: 'Distress call received.', priority: 2 },
  clear: { text: 'Area clear.', priority: 1 },
  docking: { text: 'Docking. Autopilot has the ship.', priority: 1 },
  'cruise-on': { text: 'Cruise engaged.', priority: 1 },
  'cruise-off': { text: 'Cruise disengaged.', priority: 1 },
  discovery: { text: 'New location charted.', priority: 1 },
  contract: { text: 'Contract complete.', priority: 1 },
  'hold-full': { text: 'Cargo hold full.', priority: 1 },
  murk: { text: 'Sensors degraded.', priority: 1 },
  jump: { text: 'Jump complete.', priority: 2 },
};

/** Seconds before the same line may be said again. */
export const REPEAT_GAP = 12;
/** Seconds of quiet kept after any line, unless something more urgent comes up. */
export const QUIET_GAP = 2.5;

export type Verdict = 'say' | 'interrupt' | 'drop';

export class VoiceSchedule {
  private readonly saidAt = new Map<VoiceLine, number>();
  private lastAt = -Infinity;
  private lastPriority = 0;

  /**
   * Decides whether a line is spoken.
   * @param now seconds, from any steady clock
   * @param speaking the voice is in the middle of a line
   */
  offer(line: VoiceLine, now: number, speaking: boolean): Verdict {
    const { priority } = LINES[line];
    if (now - (this.saidAt.get(line) ?? -Infinity) < REPEAT_GAP) return 'drop';
    const busy = speaking || now - this.lastAt < QUIET_GAP;
    if (busy && priority <= this.lastPriority) return 'drop';
    this.saidAt.set(line, now);
    this.lastAt = now;
    this.lastPriority = priority;
    return busy && speaking ? 'interrupt' : 'say';
  }

  reset(): void {
    this.saidAt.clear();
    this.lastAt = -Infinity;
    this.lastPriority = 0;
  }
}

export interface VoiceLike {
  lang: string;
  localService?: boolean;
  default?: boolean;
}

/** The voice to use: English, on the device rather than fetched, British first for the part. */
export function pickVoice<T extends VoiceLike>(voices: readonly T[]): T | null {
  const english = voices.filter((voice) => voice.lang.toLowerCase().replace('_', '-').startsWith('en'));
  if (!english.length) return null;
  const score = (voice: T) => (voice.localService === false ? 0 : 4) + (voice.lang.toLowerCase().replace('_', '-') === 'en-gb' ? 2 : 0) + (voice.default ? 1 : 0);
  return [...english].sort((a, b) => score(b) - score(a))[0]!;
}

export class Voice {
  /** The pilot's setting. */
  enabled = true;
  /** Silenced along with the rest of the sound. */
  muted = false;
  volume = 0.8;
  /** Every line offered, spoken or not: for tests. */
  readonly log: VoiceLine[] = [];
  private readonly schedule = new VoiceSchedule();
  private unlocked = false;

  private get synth(): SpeechSynthesis | null {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined' ? window.speechSynthesis : null;
  }

  get available(): boolean {
    return this.synth !== null;
  }

  /** iOS lets speech start only from a tap: say nothing, once, when one happens. */
  unlock(): void {
    const synth = this.synth;
    if (!synth || this.unlocked) return;
    this.unlocked = true;
    try {
      const silent = new SpeechSynthesisUtterance(' ');
      silent.volume = 0;
      synth.speak(silent);
    } catch {
      // No voice on this device: the game is no worse for it.
    }
  }

  say(line: VoiceLine): void {
    const synth = this.synth;
    if (!this.enabled || this.muted || !synth || !this.unlocked) return;
    const verdict = this.schedule.offer(line, performance.now() / 1000, synth.speaking);
    if (verdict === 'drop') return;
    this.log.push(line);
    if (this.log.length > 40) this.log.shift();
    try {
      if (verdict === 'interrupt') synth.cancel();
      const words = new SpeechSynthesisUtterance(LINES[line].text);
      const voice = pickVoice(synth.getVoices());
      if (voice) words.voice = voice;
      words.lang = voice?.lang ?? 'en-GB';
      words.rate = 1.05;
      words.pitch = 0.9;
      words.volume = Math.max(0, Math.min(1, this.volume));
      synth.speak(words);
    } catch {
      // Speech failing must never interrupt the flying.
    }
  }

  /** Cuts off whatever is being said (pausing, muting, leaving the game). */
  hush(): void {
    try {
      this.synth?.cancel();
    } catch {
      // Nothing to do.
    }
  }
}
