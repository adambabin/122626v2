/**
 * Procedural audio. Every sound is synthesised with the Web Audio API, so the
 * game ships no audio files: nothing to download, nothing to license, and it
 * works offline. The context starts suspended and is unlocked by the first
 * tap, as iOS requires.
 */

type Ctx = AudioContext;

interface WebkitWindow {
  webkitAudioContext?: typeof AudioContext;
}

export class Audio {
  private ctx: Ctx | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private noise!: AudioBuffer;
  private sfxVolume = 0.8;
  private musicVolume = 0.5;

  // Engine voice
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private engineOscA!: OscillatorNode;
  private engineOscB!: OscillatorNode;
  private rumbleGain!: GainNode;
  private rumbleFilter!: BiquadFilterNode;

  // Music
  private musicTimer = 0;
  private chordIndex = 0;
  private lastShot = 0;

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  /** Call from a user gesture. Safe to call repeatedly. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as WebkitWindow).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
      } catch {
        return;
      }
      this.build(this.ctx);
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => undefined);
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
  }

  setVolumes(sfx: number, music: number): void {
    this.sfxVolume = sfx;
    this.musicVolume = music;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sfxBus.gain.setTargetAtTime(sfx, t, 0.05);
    this.musicBus.gain.setTargetAtTime(music * 0.5, t, 0.3);
  }

  private build(ctx: Ctx): void {
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    // A gentle limiter keeps stacked explosions from clipping the phone speaker.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    this.master.connect(limiter).connect(ctx.destination);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.sfxVolume;
    this.sfxBus.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.musicVolume * 0.5;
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

    // Engine: two detuned saws through a low-pass, plus band-passed noise.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 200;
    this.engineFilter.Q.value = 1.2;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOscA = ctx.createOscillator();
    this.engineOscA.type = 'sawtooth';
    this.engineOscA.frequency.value = 48;
    this.engineOscB = ctx.createOscillator();
    this.engineOscB.type = 'sawtooth';
    this.engineOscB.frequency.value = 48.7;
    this.engineOscA.connect(this.engineFilter);
    this.engineOscB.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.sfxBus);
    this.engineOscA.start();
    this.engineOscB.start();

    const rumble = ctx.createBufferSource();
    rumble.buffer = this.noise;
    rumble.loop = true;
    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'bandpass';
    this.rumbleFilter.frequency.value = 300;
    this.rumbleFilter.Q.value = 0.6;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    rumble.connect(this.rumbleFilter).connect(this.rumbleGain).connect(this.sfxBus);
    rumble.start();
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
    const pitch = 44 + thrust * 30 + boost * 34 + cruise * 90;
    this.engineOscA.frequency.setTargetAtTime(pitch, t, 0.12);
    this.engineOscB.frequency.setTargetAtTime(pitch * 1.5 + 0.7, t, 0.12);
    this.engineFilter.frequency.setTargetAtTime(160 + power * 900, t, 0.1);
    this.engineGain.gain.setTargetAtTime(active ? 0.035 + power * 0.085 : 0, t, 0.1);
    this.rumbleFilter.frequency.setTargetAtTime(240 + boost * 500 + cruise * 1400, t, 0.15);
    this.rumbleGain.gain.setTargetAtTime(active ? boost * 0.12 + cruise * 0.16 : 0, t, 0.12);
  }

  /** Slow ambient pad: one soft chord at a time, drifting between voicings. */
  music(dt: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.musicVolume <= 0.001) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = 11;
    // D minor-ish drift: Dm9, Bbmaj7, Fmaj9, Gm11 (frequencies in Hz).
    const chords = [
      [73.42, 110, 174.61, 261.63, 329.63],
      [58.27, 116.54, 174.61, 220, 293.66],
      [87.31, 130.81, 174.61, 220, 392],
      [49, 98, 146.83, 233.08, 349.23],
    ];
    const chord = chords[this.chordIndex++ % chords.length]!;
    const t = ctx.currentTime;
    const hold = 13;
    for (let i = 0; i < chord.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.value = chord[i]!;
      osc.detune.value = (i % 2 ? 1 : -1) * 6;
      const gain = ctx.createGain();
      const level = i === 0 ? 0.16 : 0.07 / (1 + i * 0.25);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(level, t + 4);
      gain.gain.setValueAtTime(level, t + hold - 5);
      gain.gain.linearRampToValueAtTime(0, t + hold);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      osc.connect(filter).connect(gain).connect(this.musicBus);
      osc.start(t);
      osc.stop(t + hold + 0.1);
    }
  }

  // -------------------------------------------------------------------------
  // One-shots
  // -------------------------------------------------------------------------

  private tone(type: OscillatorType, from: number, to: number, duration: number, volume: number, delay = 0): void {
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
    osc.connect(gain).connect(this.sfxBus);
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
    source.connect(filter).connect(gain).connect(this.sfxBus);
    source.start(t, Math.random() * 1.5);
    source.stop(t + duration + 0.02);
  }

  laser(own: boolean, distance = 0): void {
    const ctx = this.ctx;
    if (!ctx) return;
    // Rate-limit: a wing of pirates firing at once shouldn't stack 20 voices.
    if (ctx.currentTime - this.lastShot < (own ? 0.05 : 0.09)) return;
    this.lastShot = ctx.currentTime;
    const volume = own ? 0.13 : 0.1 / (1 + distance / 900);
    if (own) this.tone('square', 1500, 240, 0.13, volume);
    else this.tone('sawtooth', 820, 160, 0.16, volume);
  }

  missile(): void {
    this.burst(0.7, 0.3, 500, 3200, 'bandpass');
    this.tone('sawtooth', 120, 60, 0.5, 0.12);
  }

  explosion(big: boolean, distance = 0): void {
    const volume = (big ? 0.75 : 0.5) / (1 + distance / 1500);
    this.burst(big ? 1.5 : 0.9, volume, 2400, 60);
    this.tone('sine', big ? 90 : 120, 30, big ? 0.9 : 0.5, volume * 0.8);
  }

  hit(shield: boolean): void {
    if (shield) {
      this.tone('sine', 900, 300, 0.18, 0.18);
      this.burst(0.12, 0.12, 4000, 1500, 'bandpass');
    } else {
      this.burst(0.25, 0.4, 1800, 120);
      this.tone('square', 150, 50, 0.2, 0.2);
    }
  }

  bump(strength: number): void {
    this.burst(0.3, Math.min(0.6, 0.15 + strength * 0.4), 700, 60);
    this.tone('sine', 80, 35, 0.3, Math.min(0.5, 0.15 + strength * 0.3));
  }

  click(): void {
    this.tone('sine', 880, 660, 0.06, 0.1);
  }

  deny(): void {
    this.tone('square', 180, 140, 0.16, 0.1);
  }

  buy(): void {
    this.tone('sine', 660, 660, 0.07, 0.12);
    this.tone('sine', 990, 990, 0.12, 0.12, 0.07);
  }

  /** Rising arpeggio for discoveries and completed contracts. */
  chime(): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone('sine', f, f, 0.5, 0.11, i * 0.09));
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
      this.burst(1.2, 0.3, 200, 5000, 'bandpass');
      this.tone('sine', 80, 520, 1.1, 0.14);
    } else {
      this.burst(0.8, 0.25, 4000, 150, 'bandpass');
      this.tone('sine', 400, 60, 0.7, 0.12);
    }
  }

  dock(): void {
    this.tone('sine', 392, 392, 0.3, 0.12);
    this.tone('sine', 523.25, 523.25, 0.5, 0.12, 0.2);
    this.burst(0.5, 0.15, 300, 80, 'lowpass', 0.1);
  }
}
