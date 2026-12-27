import {
  CanvasTexture,
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  type Texture,
} from 'three';
import { Rng } from './rng';

function canvas2d(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [canvas, ctx];
}

function finish(canvas: HTMLCanvasElement, repeat = false): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = tex.wrapT = repeat ? RepeatWrapping : ClampToEdgeWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  return tex;
}

/** Soft radial falloff used for engine glows, coronas, explosions. */
export function glowTexture(size = 128, power = 2): Texture {
  const [canvas, ctx] = canvas2d(size, size);
  const image = ctx.createImageData(size, size);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.min(1, Math.hypot(x + 0.5 - half, y + 0.5 - half) / half);
      const v = Math.pow(1 - d, power);
      const i = (y * size + x) * 4;
      const c = Math.round(255 * v);
      image.data[i] = c;
      image.data[i + 1] = c;
      image.data[i + 2] = c;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return finish(canvas);
}

/**
 * Soft, tileable cloud: a few octaves of smooth noise, grey on grey. Used to
 * give the inside of a nebula some structure. Also returns its average
 * brightness (0 to 1), so fog can be matched to it.
 */
export function cloudTexture(width = 256, height = 128, seed = 53): { texture: Texture; mean: number } {
  const [canvas, ctx] = canvas2d(width, height);
  const image = ctx.createImageData(width, height);
  const rng = new Rng(seed);
  // Each octave is a small grid of random values, wrapped at the edges so the texture repeats.
  const octaves = [4, 8, 16, 32].map((cells) => ({ cells, grid: Float32Array.from({ length: cells * cells }, () => rng.next()) }));
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const sample = (grid: Float32Array, cells: number, u: number, v: number): number => {
    const x = u * cells;
    const y = v * cells;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = smooth(x - x0);
    const fy = smooth(y - y0);
    const at = (ix: number, iy: number) => grid[(((iy % cells) + cells) % cells) * cells + (((ix % cells) + cells) % cells)]!;
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
    return top + (bottom - top) * fy;
  };
  let total = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = 0;
      let weight = 0;
      let amplitude = 1;
      for (const octave of octaves) {
        value += sample(octave.grid, octave.cells, x / width, y / height) * amplitude;
        weight += amplitude;
        amplitude *= 0.5;
      }
      // From a little under half brightness to full.
      const v = 0.42 + 0.58 * smooth(Math.min(1, Math.max(0, (value / weight - 0.25) / 0.5)));
      total += v;
      const i = (y * width + x) * 4;
      const c = Math.round(255 * v);
      image.data[i] = c;
      image.data[i + 1] = c;
      image.data[i + 2] = c;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = finish(canvas, true);
  // Grey levels are a multiplier here, not a picture: keep them linear.
  texture.colorSpace = NoColorSpace;
  return { texture, mean: total / (width * height) };
}

/** Star glare with diffraction spikes, for the sun and bright distant suns. */
export function flareTexture(size = 256): Texture {
  const [canvas, ctx] = canvas2d(size, size);
  const image = ctx.createImageData(size, size);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const d = Math.hypot(dx, dy);
      const core = Math.pow(Math.max(0, 1 - d), 6) * 1.4;
      const halo = Math.pow(Math.max(0, 1 - d), 2.2) * 0.22;
      const edge = Math.max(0, 1 - d);
      const spikeH = Math.exp(-Math.abs(dy) * 90) * Math.pow(Math.max(0, 1 - Math.abs(dx)), 2.5) * 0.7;
      const spikeV = Math.exp(-Math.abs(dx) * 90) * Math.pow(Math.max(0, 1 - Math.abs(dy)), 2.5) * 0.7;
      const v = Math.min(1, core + halo + (spikeH + spikeV) * Math.min(1, edge * 4));
      const i = (y * size + x) * 4;
      const c = Math.round(255 * v);
      image.data[i] = c;
      image.data[i + 1] = c;
      image.data[i + 2] = c;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return finish(canvas);
}

/**
 * Tiling hull-plating texture: panel seams, slight tone variation and
 * rivets. Multiplied over vertex colours so every ship part gets believable
 * surface detail from a single shared 512px texture.
 */
export function panelTexture(size = 512, seed = 7): Texture {
  const [canvas, ctx] = canvas2d(size, size);
  const rng = new Rng(seed);
  ctx.fillStyle = '#e9e9e9';
  ctx.fillRect(0, 0, size, size);
  const cell = size / 8;
  // Tone-varied plates on a jittered grid so seams line up when tiling.
  for (let gy = 0; gy < 8; gy++) {
    for (let gx = 0; gx < 8; gx++) {
      if (rng.chance(0.25)) continue;
      const w = rng.chance(0.3) ? 2 : 1;
      const h = rng.chance(0.25) ? 2 : 1;
      const tone = Math.round(rng.range(205, 250));
      ctx.fillStyle = `rgb(${tone},${tone},${tone})`;
      ctx.fillRect(gx * cell, gy * cell, w * cell, h * cell);
      ctx.strokeStyle = 'rgba(40,40,45,0.55)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(gx * cell + 0.75, gy * cell + 0.75, w * cell - 1.5, h * cell - 1.5);
      if (rng.chance(0.35)) {
        ctx.fillStyle = 'rgba(30,30,34,0.5)';
        const inset = cell * 0.2;
        ctx.fillRect(gx * cell + inset, gy * cell + inset, cell * rng.range(0.2, 0.5), cell * 0.12);
      }
    }
  }
  // Rivets.
  ctx.fillStyle = 'rgba(30,30,34,0.45)';
  for (let gy = 0; gy <= 8; gy++) {
    for (let gx = 0; gx < 32; gx++) {
      ctx.fillRect((gx / 32) * size + 3, ((gy * cell) % size) + 4, 1.5, 1.5);
    }
  }
  // Fine grime.
  const image = ctx.getImageData(0, 0, size, size);
  for (let i = 0; i < image.data.length; i += 4) {
    const n = (rng.next() - 0.5) * 14;
    image.data[i] = Math.max(0, Math.min(255, (image.data[i] ?? 0) + n));
    image.data[i + 1] = Math.max(0, Math.min(255, (image.data[i + 1] ?? 0) + n));
    image.data[i + 2] = Math.max(0, Math.min(255, (image.data[i + 2] ?? 0) + n));
  }
  ctx.putImageData(image, 0, 0);
  const tex = finish(canvas, true);
  tex.anisotropy = 4;
  return tex;
}

/**
 * 1D radial profile for planetary rings: RGB tint and alpha density, with
 * broad gaps and thousands of fine ringlets.
 */
export function ringTexture(seed: number, color: number, opacity: number): Texture {
  const width = 1024;
  const rng = new Rng(seed);
  const data = new Uint8Array(width * 4);
  const r0 = (color >> 16) & 255;
  const g0 = (color >> 8) & 255;
  const b0 = color & 255;
  // Sum of sines at random frequencies gives layered band structure.
  const waves = Array.from({ length: 9 }, (_, i) => ({ f: (i + 1) * rng.range(1.5, 4), p: rng.range(0, 6.28), a: 1 / (i + 1.5) }));
  const gaps = Array.from({ length: 3 }, () => ({ at: rng.range(0.2, 0.85), w: rng.range(0.012, 0.035) }));
  for (let x = 0; x < width; x++) {
    const t = x / (width - 1);
    let density = 0.55;
    for (const w of waves) density += Math.sin(t * w.f * 6.283 + w.p) * w.a * 0.32;
    density += (rng.next() - 0.5) * 0.06;
    for (const g of gaps) density *= Math.min(1, Math.abs(t - g.at) / g.w);
    // Fade both edges; the inner edge is the fainter, dustier one.
    density *= Math.min(1, t / 0.08) * Math.min(1, (1 - t) / 0.04);
    density = Math.max(0, Math.min(1, density)) * opacity;
    const tone = 0.72 + 0.28 * Math.sin(t * 23 + seed) * Math.cos(t * 7.3);
    const i = x * 4;
    data[i] = r0 * tone;
    data[i + 1] = g0 * tone;
    data[i + 2] = b0 * tone;
    data[i + 3] = 255 * density;
  }
  const tex = new DataTexture(data, width, 1, RGBAFormat, UnsignedByteType);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * A soft bright ring on black, for shockwaves. Drawn additively, so only the
 * red channel carries anything: thin and sharp on the outside, feathered
 * toward the centre, the way an expanding shell of gas looks edge-on.
 */
export function shockTexture(size = 128): Texture {
  const data = new Uint8Array(size * size * 4);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x + 0.5 - half, y + 0.5 - half) / half;
      const outer = Math.max(0, 1 - Math.abs(r - 0.86) / 0.06);
      const inner = r < 0.86 ? Math.max(0, (r - 0.45) / 0.41) ** 3 * 0.35 : 0;
      const v = Math.min(255, Math.round((outer * outer + inner) * 255));
      const i = (y * size + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Tileable noise for close-up planet detail. R and G are two independent
 * smooth fields (used to nudge texture lookups), B is broad mottling and A is
 * fine grain. Built once on the CPU; a few hundred kilobytes.
 */
export function detailTexture(size = 256, seed = 91): Texture {
  const data = new Uint8Array(size * size * 4);
  const rng = new Rng(seed);
  const field = new Float32Array(size * size);
  const layer = (channel: number, octaves: readonly (readonly [number, number])[]): void => {
    field.fill(0);
    let total = 0;
    for (const [period, weight] of octaves) {
      const lattice = new Float32Array(period * period);
      for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next();
      const cell = size / period;
      for (let y = 0; y < size; y++) {
        const fy = y / cell;
        const y0 = Math.floor(fy);
        const ty = fy - y0;
        const sy = ty * ty * (3 - 2 * ty);
        const r0 = (y0 % period) * period;
        const r1 = ((y0 + 1) % period) * period;
        for (let x = 0; x < size; x++) {
          const fx = x / cell;
          const x0 = Math.floor(fx);
          const tx = fx - x0;
          const sx = tx * tx * (3 - 2 * tx);
          const c0 = x0 % period;
          const c1 = (x0 + 1) % period;
          const top = lattice[r0 + c0]! + (lattice[r0 + c1]! - lattice[r0 + c0]!) * sx;
          const bottom = lattice[r1 + c0]! + (lattice[r1 + c1]! - lattice[r1 + c0]!) * sx;
          field[y * size + x]! += (top + (bottom - top) * sy) * weight;
        }
      }
      total += weight;
    }
    for (let i = 0; i < field.length; i++) data[i * 4 + channel] = Math.round((field[i]! / total) * 255);
  };
  layer(0, [[8, 1], [16, 0.5], [32, 0.25]]);
  layer(1, [[8, 1], [16, 0.5], [32, 0.25]]);
  layer(2, [[16, 1], [32, 0.6], [64, 0.36]]);
  layer(3, [[32, 1], [64, 0.7], [128, 0.5]]);
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
