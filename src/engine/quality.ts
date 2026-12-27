import { clamp } from './rng';

export type QualityLevel = 'auto' | 'low' | 'medium' | 'high';

export interface QualityProfile {
  /** Upper bound for the canvas backing-store scale. */
  maxPixelRatio: number;
  minPixelRatio: number;
  starCount: number;
  /** Multiplier applied to every asteroid field's instance count. */
  asteroidDensity: number;
  dustCount: number;
  /** Texture edge length for major planets (equirect width). */
  planetTexture: number;
  /** Cloud shadows, a second cloud deck and towns picked out at night: a few more texture reads per pixel of planet. */
  planetExtras: boolean;
  /** A soft halo round anything bright (engine/glow.ts): a copy of the screen and one more full-screen draw each frame. */
  glow: boolean;
}

export function qualityProfile(level: QualityLevel, devicePixelRatio: number): QualityProfile {
  // Rendering above 2x is invisible on a phone held at arm's length but costs
  // more than double the fill rate of 2x, so the cap never exceeds it.
  const dpr = Math.max(1, devicePixelRatio);
  switch (level) {
    case 'low':
      return { maxPixelRatio: Math.min(dpr, 1.25), minPixelRatio: 0.85, starCount: 2500, asteroidDensity: 0.5, dustCount: 140, planetTexture: 1024, planetExtras: false, glow: false };
    case 'medium':
      return { maxPixelRatio: Math.min(dpr, 1.6), minPixelRatio: 0.9, starCount: 4200, asteroidDensity: 0.75, dustCount: 220, planetTexture: 1024, planetExtras: true, glow: false };
    case 'high':
      return { maxPixelRatio: Math.min(dpr, 2), minPixelRatio: 1, starCount: 6500, asteroidDensity: 1, dustCount: 320, planetTexture: 2048, planetExtras: true, glow: true };
    case 'auto':
    default:
      // No glow on Auto: its cost has not been measured on a phone, and Auto is what everyone starts with.
      return { maxPixelRatio: Math.min(dpr, 2), minPixelRatio: 0.85, starCount: 5000, asteroidDensity: 0.85, dustCount: 260, planetTexture: 1024, planetExtras: true, glow: false };
  }
}

/**
 * Dynamic resolution scaling. Watches real frame times and nudges the render
 * scale so the game holds its frame-rate target on any iPhone, including when
 * the device heats up and throttles mid-session.
 */
export class DynamicResolution {
  ratio: number;
  private ema = 16.7;
  private variance = 0;
  private sinceEval = 0;
  private goodTime = 0;
  /** A scale that recently proved too expensive; don't climb back to it for a while. */
  private ceiling = Infinity;
  private ceilingAge = 0;
  private budgetMs = 1000 / 60;
  /** Scale at the start of the current unbroken run of downscales. */
  private dropFrom = 0;
  private dropping = false;

  constructor(
    private min: number,
    private max: number,
    initial = max,
  ) {
    this.ratio = clamp(initial, min, max);
  }

  setBounds(min: number, max: number): void {
    this.min = min;
    this.max = max;
    this.ratio = clamp(this.ratio, min, max);
    this.ceiling = Infinity;
  }

  get frameMs(): number {
    return this.ema;
  }

  /** Jumps to full resolution. Returns true when that changed anything. Later frames adapt down again as usual. */
  toMax(): boolean {
    if (this.ratio >= this.max) return false;
    this.ratio = this.max;
    return true;
  }

  /**
   * @param frameMs wall-clock duration of the last frame
   * @returns true when `ratio` changed and the renderer must be resized
   */
  update(frameMs: number): boolean {
    // Ignore hitches from tab switches, GC pauses or shader compiles.
    if (frameMs > 120) return false;
    const delta = frameMs - this.ema;
    this.ema += delta * 0.08;
    this.variance += (delta * delta - this.variance) * 0.08;
    this.sinceEval += frameMs;
    this.ceilingAge += frameMs;
    if (this.sinceEval < 500) return false;
    const window = this.sinceEval;
    this.sinceEval = 0;

    // Low Power Mode pins Safari to 30 Hz. Lowering resolution cannot beat a
    // refresh cap, so re-target the budget instead of degrading the image.
    const locked30 = Math.abs(this.ema - 33.3) < 1.6 && this.variance < 6;
    if (locked30 && this.ratio <= this.min + 0.001 && this.budgetMs < 30) {
      // Even the lowest resolution sits at 30 Hz, so it is a cap, not load.
      // Give back the resolution that was shed while finding that out.
      this.budgetMs = 1000 / 30;
      this.ceiling = Infinity;
      this.goodTime = 0;
      if (this.dropping && this.dropFrom > this.ratio) {
        this.ratio = clamp(this.dropFrom, this.min, this.max);
        this.dropping = false;
        return true;
      }
    } else if (this.ema < 24) {
      this.budgetMs = 1000 / 60;
    }

    if (this.ceilingAge > 30000) {
      this.ceiling = Infinity;
      this.ceilingAge = 0;
    }

    const before = this.ratio;
    if (this.ema > this.budgetMs * 1.2) {
      this.goodTime = 0;
      if (this.ratio > this.min) {
        if (!this.dropping) {
          this.dropping = true;
          this.dropFrom = this.ratio;
        }
        this.ceiling = this.ratio;
        this.ceilingAge = 0;
        const step = this.ema > this.budgetMs * 1.6 ? 0.2 : 0.1;
        this.ratio = Math.max(this.min, this.ratio - step);
      }
    } else if (this.ema < this.budgetMs * 1.06) {
      this.dropping = false;
      this.goodTime += window;
      const limit = Math.min(this.max, this.ceiling - 0.1);
      if (this.goodTime > 4000 && this.ratio < limit - 0.001) {
        this.ratio = Math.min(limit, this.ratio + 0.1);
        this.goodTime = 0;
      }
    } else {
      this.goodTime = 0;
    }
    this.ratio = Math.round(this.ratio * 100) / 100;
    return this.ratio !== before;
  }
}
