/**
 * Procedural audio. Every sound is synthesised with the Web Audio API, so the
 * game ships no audio files: nothing to download, nothing to license, and it
 * works offline.
 *
 * iPhone specifics handled here:
 *  - Audio may only start from a tap. `unlock()` is called from every kind of
 *    gesture event Safari accepts for that (a finger lifting, not landing).
 *  - By default Safari treats web audio like a ringtone and silences it when
 *    the ring/silent switch is off. Asking for the "playback" audio session
 *    makes it behave like a game or a music app instead.
 *  - Calls, Siri, locking the phone and switching apps interrupt the audio
 *    context. It is resumed on the next tap, and rebuilt from scratch if iOS
 *    leaves it claiming to run while its clock stands still.
 *  - Phone speakers reproduce almost nothing below about 250 Hz, so the engine
 *    and the music carry their energy above that.
 */

import { arpNote, beatInterval, SCORES, type Mood } from './score';

type Ctx = AudioContext;

interface WebkitWindow {
  webkitAudioContext?: typeof AudioContext;
}

interface AudioSessionHost {
  audioSession?: { type: string };
}

function isIos(): boolean {
  return /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** One second of silence as a WAV data URI, for the fallback below. */
function silentWav(): string {
  const rate = 8000;
  const bytes = new Uint8Array(44 + rate);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i);
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + rate, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, rate, true);
  bytes.fill(128, 44);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export class Audio {
  private ctx: Ctx | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private worldBus!: GainNode;
  private worldFilter!: BiquadFilterNode;
  private musicBus!: GainNode;
  private analyser!: AnalyserNode;
  private noise!: AudioBuffer;
  private sfxVolume = 0.8;
  private musicVolume = 0.5;
  private muted = false;
  private interior = false;
  private sessionSet = false;
  private keepAlive: HTMLAudioElement | null = null;
  /** Called whenever sound starts or stops being audible, so the UI can say so. */
  onChange: (() => void) | null = null;

  // Stall detection
  private probeWall = 0;
  private probeTime = -1;

  // Engine voice
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private engineOscA!: OscillatorNode;
  private engineOscB!: OscillatorNode;
  private rumbleGain!: GainNode;
  private rumbleFilter!: BiquadFilterNode;
  private whine!: OscillatorNode;
  private whineGain!: GainNode;
  private cabinGain!: GainNode;

  // Music
  private musicTimer = 0;
  private chordIndex = 0;
  private mood: Mood = 'calm';
  private chord: readonly number[] = SCORES.calm.chords[0]!;
  private beatTimer = 0;
  private beat = 0;
  private arpTimer = 0;
  private arpStep = 0;
  private lastCue = 0;
  private lastShot = 0;

  /** True when sound is actually coming out. */
  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /** Call from a user gesture. Safe (and cheap) to call on every tap. */
  unlock(): void {
    this.requestPlaybackSession();
    const now = performance.now();
    if (this.ctx && this.ctx.state === 'running') {
      // iOS can leave a context "running" but frozen after an interruption.
      if (this.probeWall > 0 && now - this.probeWall > 400 && this.ctx.currentTime === this.probeTime) {
        void this.ctx.close().catch(() => undefined);
        this.ctx = null;
      } else {
        this.probeWall = now;
        this.probeTime = this.ctx.currentTime;
        return;
      }
    }
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as WebkitWindow).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
      } catch {
        return;
      }
      this.build(this.ctx);
      this.ctx.onstatechange = () => this.onChange?.();
      this.probeWall = 0;
      this.probeTime = -1;
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
    if (this.keepAlive?.paused) void this.keepAlive.play().catch(() => undefined);
  }

  /** Makes Safari play through the ring/silent switch, as native games do. */
  private requestPlaybackSession(): void {
    if (this.sessionSet) return;
    this.sessionSet = true;
    const session = (navigator as unknown as AudioSessionHost).audioSession;
    if (session) {
      try {
        session.type = 'playback';
      } catch {
        /* older Safari: ignore */
      }
      return;
    }
    // Before iOS 16.4 the only way to get the same effect is to have a media
    // element playing; a silent loop does it.
    if (!isIos()) return;
    try {
      const element = document.createElement('audio');
      element.src = silentWav();
      element.loop = true;
      element.setAttribute('playsinline', '');
      this.keepAlive = element;
    } catch {
      this.keepAlive = null;
    }
  }

  suspend(): void {
    this.keepAlive?.pause();
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => undefined);
  }

  /** Best effort outside a gesture; `unlock()` on the next tap finishes the job. */
  resume(): void {
    if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') void this.ctx.resume().catch(() => undefined);
  }

  setVolumes(sfx: number, music: number): void {
    this.sfxVolume = sfx;
    this.musicVolume = music;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sfxBus.gain.setTargetAtTime(sfx, t, 0.05);
    this.musicBus.gain.setTargetAtTime(music * 0.9, t, 0.3);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.03);
    this.onChange?.();
  }

  /** Inside the cockpit the outside world is heard through the hull. */
  setInterior(interior: boolean): void {
    if (interior === this.interior) return;
    this.interior = interior;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.worldFilter.frequency.setTargetAtTime(interior ? 1500 : 18000, t, 0.12);
    this.cabinGain.gain.setTargetAtTime(interior ? 0.035 : 0, t, 0.3);
  }

  private build(ctx: Ctx): void {
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    // A gentle limiter keeps stacked explosions from clipping the phone speaker.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.master.connect(limiter).connect(ctx.destination);
    limiter.connect(this.analyser);

    // sfxBus carries everything but music. Interface sounds go straight in;
    // sounds from the world pass through a filter that muffles them in the cockpit.
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.sfxVolume;
    this.sfxBus.connect(this.master);
    this.worldFilter = ctx.createBiquadFilter();
    this.worldFilter.type = 'lowpass';
    this.worldFilter.frequency.value = this.interior ? 1500 : 18000;
    this.worldFilter.Q.value = 0.5;
    this.worldFilter.connect(this.sfxBus);
    this.worldBus = ctx.createGain();
    this.worldBus.connect(this.worldFilter);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.musicVolume * 0.9;
    this.musicBus.connect(this.master);

    // Two seconds of white noise, reused by every noisy sound.
    const length = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }

    // Engine: two detuned saws through a low-pass, band-passed noise for the
    // exhaust, and a turbine whine. The saws give body on headphones; the
    // noise and the whine are what a phone speaker actually reproduces.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 700;
    this.engineFilter.Q.value = 1.1;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOscA = ctx.createOscillator();
    this.engineOscA.type = 'sawtooth';
    this.engineOscA.frequency.value = 132;
    this.engineOscB = ctx.createOscillator();
    this.engineOscB.type = 'sawtooth';
    this.engineOscB.frequency.value = 265;
    this.whine = ctx.createOscillator();
    this.whine.type = 'triangle';
    this.whine.frequency.value = 620;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain).connect(this.worldBus);
    this.whine.start();
    this.engineOscA.connect(this.engineFilter);
    this.engineOscB.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.worldBus);
    this.engineOscA.start();
    this.engineOscB.start();

    const rumble = ctx.createBufferSource();
    rumble.buffer = this.noise;
    rumble.loop = true;
    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'bandpass';
    this.rumbleFilter.frequency.value = 800;
    this.rumbleFilter.Q.value = 0.7;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    rumble.connect(this.rumbleFilter).connect(this.rumbleGain).connect(this.worldBus);
    rumble.start();

    // Cabin air: a soft hiss heard only from the pilot's seat.
    const cabin = ctx.createBufferSource();
    cabin.buffer = this.noise;
    cabin.loop = true;
    const cabinFilter = ctx.createBiquadFilter();
    cabinFilter.type = 'bandpass';
    cabinFilter.frequency.value = 900;
    cabinFilter.Q.value = 0.4;
    this.cabinGain = ctx.createGain();
    this.cabinGain.gain.value = this.interior ? 0.035 : 0;
    cabin.connect(cabinFilter).connect(this.cabinGain).connect(this.sfxBus);
    cabin.start(0, 0.7);
  }

  // -------------------------------------------------------------------------
  // Continuous voices
  // -------------------------------------------------------------------------

  /**
   * @param thrust 0..1 normal thrust
   * @param boost  0..1 boost intensity
   * @param cruise 0..1 cruise drive spool
   */
  engine(thrust: number, boost: number, cruise: number, active: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const power = active ? thrust * 0.6 + boost * 0.5 + cruise * 0.7 : 0;
    const pitch = 132 + thrust * 70 + boost * 55 + cruise * 150;
    this.engineOscA.frequency.setTargetAtTime(pitch, t, 0.12);
    this.engineOscB.frequency.setTargetAtTime(pitch * 2 + 0.9, t, 0.12);
    this.engineFilter.frequency.setTargetAtTime(900 + power * 2600, t, 0.1);
    this.engineGain.gain.setTargetAtTime(active ? 0.018 + power * 0.04 : 0, t, 0.1);
    this.rumbleFilter.frequency.setTargetAtTime(800 + thrust * 500 + boost * 700 + cruise * 1700, t, 0.15);
    this.rumbleGain.gain.setTargetAtTime(active ? 0.045 + thrust * 0.08 + boost * 0.15 + cruise * 0.19 : 0, t, 0.12);
    this.whine.frequency.setTargetAtTime(620 + thrust * 520 + boost * 380 + cruise * 1500, t, 0.25);
    this.whineGain.gain.setTargetAtTime(active ? 0.008 + thrust * 0.016 + boost * 0.014 + cruise * 0.022 : 0, t, 0.2);
  }

  /**
   * The score. A pad of slow chords always plays; what else joins it, and how
   * dark the chords are, follows `mood` (see systems/score.ts). `intensity`
   * 0–1 quickens the pulse of a fight that is going badly.
   */
  music(dt: number, mood: Mood = 'calm', intensity = 0): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.musicVolume <= 0.001) return;
    if (mood !== this.mood) {
      // Bring the next chord forward so the change is heard now, not ten seconds on.
      this.mood = mood;
      this.musicTimer = Math.min(this.musicTimer, 0.4);
      this.beatTimer = Math.min(this.beatTimer, 0.4);
    }
    const score = SCORES[this.mood];
    const t = ctx.currentTime;

    this.musicTimer -= dt;
    if (this.musicTimer <= 0) {
      this.musicTimer = score.every;
      const chord = score.chords[this.chordIndex++ % score.chords.length]!;
      this.chord = chord;
      const hold = score.every + Math.max(2, score.attack);
      for (let i = 0; i < chord.length; i++) {
        const osc = ctx.createOscillator();
        // The lowest note is a soft bass for headphones; the rest sit where a phone speaker can carry them.
        osc.type = i === 0 ? 'sine' : 'triangle';
        osc.frequency.value = chord[i]!;
        osc.detune.value = (i % 2 ? 1 : -1) * 6;
        const gain = ctx.createGain();
        const level = i === 0 ? 0.035 : 0.07 / (1 + i * 0.1);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(level, t + score.attack);
        gain.gain.setValueAtTime(level, t + hold - Math.max(1.5, score.attack));
        gain.gain.linearRampToValueAtTime(0, t + hold);
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = score.cutoff;
        osc.connect(filter).connect(gain).connect(this.musicBus);
        osc.start(t);
        osc.stop(t + hold + 0.1);
      }
    }

    // The pulse of a fight or a race: a short bass note on every beat, the first of four leaning in.
    if (score.pulse > 0) {
      this.beatTimer -= dt;
      if (this.beatTimer <= 0) {
        this.beatTimer += beatInterval(score, intensity);
        if (this.beatTimer < 0) this.beatTimer = 0;
        const accent = this.beat++ % 4 === 0;
        const root = this.chord[0]!;
        this.note('triangle', root, 0.2, accent ? 0.11 : 0.07);
        this.note('sine', root * 2, 0.14, accent ? 0.05 : 0.03);
      }
    }
    // A shimmer running up and down the chord: the cruise drive, and the rush of a race.
    if (score.arp > 0) {
      this.arpTimer -= dt;
      if (this.arpTimer <= 0) {
        this.arpTimer += 1 / score.arp;
        if (this.arpTimer < 0) this.arpTimer = 0;
        this.note('sine', arpNote(this.chord, this.arpStep++) * 2, 0.32, 0.022);
      }
    }
  }

  /** A short note on the music bus. */
  private note(type: OscillatorType, frequency: number, duration: number, volume: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = frequency;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain).connect(this.musicBus);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  /** What the score is doing, for tests. */
  get musicMood(): Mood {
    return this.mood;
  }

  // -------------------------------------------------------------------------
  // One-shots
  // -------------------------------------------------------------------------

  private tone(type: OscillatorType, from: number, to: number, duration: number, volume: number, delay = 0, world = false): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain).connect(world ? this.worldBus : this.sfxBus);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  private burst(duration: number, volume: number, from: number, to: number, type: BiquadFilterType = 'lowpass', delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    source.connect(filter).connect(gain).connect(this.worldBus);
    source.start(t, Math.random() * 1.5);
    source.stop(t + duration + 0.02);
  }

  /**
   * @param kind for hostile fire: 0 pulse, 1 heavy shell, 2 crystal chime, 3 swarm tick
   */
  laser(own: boolean, distance = 0, kind = 0): void {
    const ctx = this.ctx;
    if (!ctx) return;
    // Rate-limit: a wing of pirates firing at once shouldn't stack 20 voices.
    if (ctx.currentTime - this.lastShot < (own ? 0.05 : 0.09)) return;
    this.lastShot = ctx.currentTime;
    const volume = own ? 0.13 : 0.1 / (1 + distance / 900);
    if (own && kind === 1) {
      // The pilot's own heavy cannon: a thump with a crack on top.
      this.tone('sawtooth', 260, 60, 0.3, volume * 1.5, 0, true);
      this.burst(0.16, volume * 1.2, 1400, 300, 'lowpass');
    } else if (own && kind === 3) this.tone('sawtooth', 620, 560, 0.09, volume * 0.55, 0, true);
    else if (own) this.tone('square', 1500, 240, 0.13, volume, 0, true);
    else if (kind === 1) {
      this.tone('sawtooth', 300, 70, 0.34, volume * 1.5, 0, true);
      this.burst(0.2, volume, 900, 200, 'lowpass');
    } else if (kind === 2) this.tone('triangle', 2100, 900, 0.2, volume, 0, true);
    else if (kind === 3) this.tone('square', 1900, 1200, 0.05, volume * 0.6, 0, true);
    else this.tone('sawtooth', 820, 160, 0.16, volume, 0, true);
  }

  /** Docking clamps letting go: a heavy clunk and a hiss. */
  clamps(): void {
    this.tone('square', 90, 45, 0.16, 0.22, 0.05);
    this.tone('sine', 140, 60, 0.3, 0.2, 0.05);
    this.burst(0.5, 0.12, 6000, 1800, 'highpass', 0.12);
  }

  /** Lightning in a nebula: a crack, then a long low roll. */
  thunder(): void {
    this.burst(0.18, 0.3, 5200, 900, 'highpass');
    this.burst(2.2, 0.42, 420, 50, 'lowpass', 0.08);
    this.tone('sine', 70, 38, 1.8, 0.3, 0.1, true);
  }

  /** What an enemy's ability sounds like from `distance` away. */
  ability(cue: 'blink' | 'charge' | 'deflect' | 'spawn' | 'drain', distance = 0): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (cue === 'deflect' || cue === 'drain') {
      if (ctx.currentTime - this.lastCue < 0.12) return;
      this.lastCue = ctx.currentTime;
    }
    const volume = 0.16 / (1 + distance / 1400);
    switch (cue) {
      case 'blink':
        this.tone('sine', 2600, 500, 0.22, volume, 0, true);
        this.tone('sine', 700, 3200, 0.18, volume * 0.7, 0.05, true);
        break;
      case 'charge':
        this.tone('sawtooth', 180, 1400, 0.85, volume * 1.1, 0, true);
        break;
      case 'deflect':
        this.tone('triangle', 3100, 2300, 0.07, volume, 0, true);
        this.tone('square', 4700, 3900, 0.04, volume * 0.5, 0.01, true);
        break;
      case 'spawn':
        this.burst(0.35, volume * 1.4, 500, 1800, 'bandpass');
        this.tone('sine', 140, 320, 0.3, volume, 0, true);
        break;
      case 'drain':
        this.tone('sawtooth', 96, 88, 0.4, volume * 1.2, 0, true);
        this.tone('sine', 1250, 1180, 0.4, volume * 0.5, 0, true);
        break;
    }
  }

  missile(): void {
    this.burst(0.7, 0.3, 500, 3200, 'bandpass');
    this.tone('sawtooth', 240, 120, 0.5, 0.12, 0, true);
  }

  explosion(big: boolean, distance = 0): void {
    const volume = (big ? 0.75 : 0.5) / (1 + distance / 1500);
    this.burst(big ? 1.5 : 0.9, volume, 2400, 90);
    this.tone('sine', big ? 180 : 240, 60, big ? 0.9 : 0.5, volume * 0.8, 0, true);
  }

  /**
   * The player's ship going up: a crack as the hull fails, pops as it breaks
   * up, then the detonation and a long tail of crackle. Timed to match the
   * sequence the game plays (see Game.die).
   * @param fuse seconds from the first crack to the detonation
   */
  shipLost(fuse: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    this.burst(0.3, 0.7, 6000, 700);
    this.tone('square', 520, 110, 0.28, 0.3, 0, true);
    for (let i = 1; i <= 3; i++) {
      const at = (fuse * i) / 4;
      this.burst(0.22, 0.45, 3600, 500, 'lowpass', at);
      this.tone('sine', 420 - i * 40, 150, 0.2, 0.25, at, true);
    }
    // The detonation: a wide-band blast, a body that a phone speaker can carry, and a low end for headphones.
    this.burst(2.6, 1, 5200, 140, 'lowpass', fuse);
    this.burst(1.1, 0.6, 1400, 320, 'bandpass', fuse);
    this.tone('triangle', 620, 150, 0.9, 0.5, fuse, true);
    this.tone('sine', 190, 42, 1.6, 0.7, fuse, true);
    // Wreckage ticking and spitting as it cools.
    for (let i = 0; i < 12; i++) {
      this.burst(0.05 + Math.random() * 0.08, 0.1 + Math.random() * 0.16, 5000 + Math.random() * 3000, 1800, 'bandpass', fuse + 0.5 + Math.random() * 2.2);
    }
    // Everything else falls away for a moment, as if deafened by it.
    const t = ctx.currentTime + fuse;
    this.musicBus.gain.cancelScheduledValues(t);
    this.musicBus.gain.setTargetAtTime(this.musicVolume * 0.25, t, 0.08);
    this.musicBus.gain.setTargetAtTime(this.musicVolume * 0.9, t + 2.6, 0.9);
  }

  hit(shield: boolean): void {
    if (shield) {
      this.tone('sine', 900, 300, 0.18, 0.18);
      this.burst(0.12, 0.12, 4000, 1500, 'bandpass');
    } else {
      this.burst(0.25, 0.4, 1800, 160);
      this.tone('square', 260, 90, 0.2, 0.2);
    }
  }

  bump(strength: number): void {
    this.burst(0.3, Math.min(0.6, 0.15 + strength * 0.4), 900, 120);
    this.tone('sine', 220, 70, 0.3, Math.min(0.5, 0.15 + strength * 0.3));
  }

  click(): void {
    this.tone('sine', 880, 660, 0.06, 0.1);
  }

  deny(): void {
    this.tone('square', 300, 220, 0.16, 0.09);
  }

  /** A camera shutter: two dry ticks. */
  shutter(): void {
    this.burst(0.03, 0.3, 5200, 2400, 'bandpass');
    this.burst(0.05, 0.24, 3600, 1200, 'bandpass', 0.07);
  }

  buy(): void {
    this.tone('sine', 660, 660, 0.07, 0.12);
    this.tone('sine', 990, 990, 0.12, 0.12, 0.07);
  }

  /** Rising arpeggio for discoveries and completed contracts. Also the sound test. */
  chime(): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone('sine', f, f, 0.5, 0.11, i * 0.09));
  }

  /** Someone on the radio: the squelch opening, and two short tones. */
  radio(): void {
    this.burst(0.07, 0.12, 2600, 1800, 'bandpass');
    this.tone('sine', 1320, 1320, 0.05, 0.07, 0.06);
    this.tone('sine', 990, 990, 0.07, 0.07, 0.13);
  }

  /** A flare leaving the tail: a hiss and a pop. */
  flare(): void {
    this.burst(0.5, 0.26, 1800, 7000, 'bandpass');
    this.tone('triangle', 900, 300, 0.18, 0.1);
  }

  /** The missile warning: higher when a flare let go now would work. */
  lockBeep(ready: boolean): void {
    this.tone('square', ready ? 1480 : 990, ready ? 1480 : 990, 0.045, 0.085);
  }

  warning(): void {
    this.tone('square', 620, 620, 0.09, 0.1);
    this.tone('square', 620, 620, 0.09, 0.1, 0.16);
  }

  gate(final: boolean): void {
    this.tone('triangle', final ? 880 : 660, final ? 1760 : 990, final ? 0.5 : 0.15, 0.16);
  }

  cruise(engage: boolean): void {
    if (engage) {
      this.burst(1.2, 0.3, 300, 5000, 'bandpass');
      this.tone('sine', 160, 720, 1.1, 0.14, 0, true);
    } else {
      this.burst(0.8, 0.25, 4000, 250, 'bandpass');
      this.tone('sine', 600, 120, 0.7, 0.12, 0, true);
    }
  }

  /** Through a gate: the drive winds up past hearing, the world goes, and a low boom comes back. */
  jump(): void {
    this.burst(0.7, 0.34, 400, 9000, 'bandpass');
    this.tone('sawtooth', 90, 1900, 0.6, 0.1, 0, true);
    this.tone('sine', 220, 2600, 0.6, 0.12, 0, true);
    this.burst(2.4, 0.4, 900, 40, 'lowpass', 0.6);
    this.tone('sine', 110, 34, 2, 0.3, 0.62, true);
  }

  dock(): void {
    this.tone('sine', 392, 392, 0.3, 0.12);
    this.tone('sine', 523.25, 523.25, 0.5, 0.12, 0.2);
    this.burst(0.5, 0.15, 500, 150, 'lowpass', 0.1);
  }

  // -------------------------------------------------------------------------
  // Test hook
  // -------------------------------------------------------------------------

  /** What is leaving the mixer right now: overall level and where its energy sits. */
  debugLevel(): { state: string; rms: number; above250: number } {
    const ctx = this.ctx;
    if (!ctx) return { state: 'none', rms: 0, above250: 0 };
    const wave = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(wave);
    let sum = 0;
    for (const v of wave) sum += v * v;
    const bins = new Float32Array(this.analyser.frequencyBinCount);
    this.analyser.getFloatFrequencyData(bins);
    const hzPerBin = ctx.sampleRate / this.analyser.fftSize;
    let low = 0;
    let high = 0;
    for (let i = 1; i < bins.length; i++) {
      const power = Math.pow(10, bins[i]! / 10);
      if (i * hzPerBin < 250) low += power;
      else high += power;
    }
    return { state: ctx.state, rms: Math.sqrt(sum / wave.length), above250: high / Math.max(1e-12, low + high) };
  }
}
