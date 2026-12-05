import { Rng } from './rng';

export interface Noise {
  value(x: number, y: number): number;
  fbm(x: number, y: number, octaves?: number): number;
}

/** Seeded 2D value noise with fractal sum. Output roughly in [0,1]. */
export function makeNoise(seed: number): Noise {
  const rng = new Rng(seed);
  const perm = new Uint16Array(512);
  const vals = new Float32Array(256);
  const p: number[] = [];
  for (let i = 0; i < 256; i++) {
    p.push(i);
    vals[i] = rng.next();
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];

  const fade = (t: number) => t * t * (3 - 2 * t);
  const h = (x: number, y: number) => vals[perm[(perm[x & 255] + (y & 255)) & 511]];

  function value(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const u = fade(x - xi);
    const v = fade(y - yi);
    const a = h(xi, yi);
    const b = h(xi + 1, yi);
    const c = h(xi, yi + 1);
    const d = h(xi + 1, yi + 1);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  }

  function fbm(x: number, y: number, octaves = 4): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * value(x * freq + i * 17.3, y * freq - i * 9.1);
      norm += amp;
      amp *= 0.5;
      freq *= 2.03;
    }
    return sum / norm;
  }

  return { value, fbm };
}
