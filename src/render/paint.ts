/**
 * Lit painting: every asset is drawn twice with the ordinary Canvas 2D API, once as colour (albedo)
 * and once as a greyscale height map. `bake()` then lights it like a little 3D model: surface normals
 * from the height map, a sun from the top-left, ambient occlusion in crevices, specular shine on metal
 * and water, a crisp ink outline (RimWorld style) and a soft drop shadow on the ground.
 */
import { Rng } from '../game/rng';

export type Ctx = CanvasRenderingContext2D;

export interface BakeOptions {
  /** Height map influence on the normals (bumpiness). */
  bump?: number;
  /** Ambient light level 0..1. */
  ambient?: number;
  /** Ambient occlusion strength. */
  ao?: number;
  /** Specular strength (0 = matte). Uses the spec canvas as a mask when provided. */
  spec?: number;
  shininess?: number;
  /** Outline darkness 0..1 and width in pixels. */
  outline?: number;
  outlineWidth?: number;
  /** Drop shadow offset (pixels), blur radius and opacity. */
  shadow?: { dx: number; dy: number; blur: number; alpha: number } | null;
  /** Subsurface-ish wrap lighting for foliage (0..1). */
  wrap?: number;
}

export class LitCanvas {
  readonly w: number;
  readonly h: number;
  readonly albedo: HTMLCanvasElement;
  readonly height: HTMLCanvasElement;
  readonly spec: HTMLCanvasElement;
  readonly a: Ctx;
  readonly hc: Ctx;
  readonly sc: Ctx;
  usedSpec = false;

  constructor(w: number, h: number) {
    this.w = Math.ceil(w);
    this.h = Math.ceil(h);
    this.albedo = mk(this.w, this.h);
    this.height = mk(this.w, this.h);
    this.spec = mk(this.w, this.h);
    this.a = this.albedo.getContext('2d', { willReadFrequently: true })!;
    this.hc = this.height.getContext('2d', { willReadFrequently: true })!;
    this.sc = this.spec.getContext('2d', { willReadFrequently: true })!;
    this.hc.fillStyle = '#000';
    this.hc.fillRect(0, 0, this.w, this.h);
  }

  /** Run a path-drawing callback on both colour and height canvases. */
  both(path: (c: Ctx) => void, fill: string | CanvasGradient, height: number | CanvasGradient | ((c: Ctx) => string | CanvasGradient)): void {
    this.a.beginPath();
    path(this.a);
    this.a.fillStyle = fill;
    this.a.fill();
    this.hc.beginPath();
    path(this.hc);
    this.hc.fillStyle = typeof height === 'number' ? grey(height) : typeof height === 'function' ? height(this.hc) : height;
    this.hc.fill();
  }

  /** A dome-shaped height for a circle/ellipse: bright centre to darker rim. */
  dome(cx: number, cy: number, r: number, top: number, base: number): CanvasGradient {
    const g = this.hc.createRadialGradient(cx - r * 0.15, cy - r * 0.15, 0, cx, cy, r);
    g.addColorStop(0, grey(top));
    g.addColorStop(0.6, grey(base + (top - base) * 0.75));
    g.addColorStop(1, grey(base));
    return g;
  }

  specFill(path: (c: Ctx) => void, amount: number): void {
    this.usedSpec = true;
    this.sc.beginPath();
    path(this.sc);
    this.sc.fillStyle = grey(amount);
    this.sc.fill();
  }

  /** Light the drawing and return the finished canvas. */
  bake(o: BakeOptions = {}): HTMLCanvasElement {
    const { w, h } = this;
    const bump = o.bump ?? 3;
    const ambient = o.ambient ?? 0.45;
    const aoK = o.ao ?? 0.9;
    const specK = o.spec ?? 0;
    const shin = o.shininess ?? 18;
    const outline = o.outline ?? 0.55;
    const ow = o.outlineWidth ?? 1.6;
    const wrap = o.wrap ?? 0;
    const A = this.a.getImageData(0, 0, w, h).data;
    const H0 = this.hc.getImageData(0, 0, w, h).data;
    const S = this.usedSpec ? this.sc.getImageData(0, 0, w, h).data : null;
    const n = w * h;
    const hgt = new Float32Array(n);
    const alpha = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      hgt[i] = H0[i * 4] / 255;
      alpha[i] = A[i * 4 + 3] / 255;
    }
    const hs = blur(hgt, w, h, 1);
    const hb = blur(hgt, w, h, Math.max(3, Math.round(Math.min(w, h) / 22)));
    // Outline mask: max alpha distance test.
    const solid = new Uint8Array(n);
    for (let i = 0; i < n; i++) solid[i] = alpha[i] > 0.5 ? 1 : 0;
    const out = mk(w, h);
    const octx = out.getContext('2d')!;
    const img = octx.createImageData(w, h);
    const D = img.data;
    // Light direction (towards the light), normalised.
    const lx = -0.5;
    const ly = -0.62;
    const lz = 0.6;
    const ll = Math.hypot(lx, ly, lz);
    const Lx = lx / ll, Ly = ly / ll, Lz = lz / ll;
    // Half vector with the viewer straight above.
    const hx = Lx, hy = Ly, hz = Lz + 1;
    const hl = Math.hypot(hx, hy, hz);
    const Hx = hx / hl, Hy = hy / hl, Hz = hz / hl;
    const owi = Math.ceil(ow);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const a = alpha[i];
        if (a <= 0.002) continue;
        const xl = x > 0 ? i - 1 : i, xr = x < w - 1 ? i + 1 : i;
        const yu = y > 0 ? i - w : i, yd = y < h - 1 ? i + w : i;
        let nx = (hs[xl] - hs[xr]) * bump * 10;
        let ny = (hs[yu] - hs[yd]) * bump * 10;
        let nz = 1;
        const nl = Math.hypot(nx, ny, nz);
        nx /= nl;
        ny /= nl;
        nz /= nl;
        const ndl = nx * Lx + ny * Ly + nz * Lz;
        const diff = wrap > 0 ? Math.max(0, (ndl + wrap) / (1 + wrap)) : Math.max(0, ndl);
        const occ = Math.max(0.45, Math.min(1, 1 - (hb[i] - hgt[i]) * aoK * 2.2));
        let light = (ambient + diff * (1 - ambient) * 1.15) * occ;
        let sp = 0;
        if (specK > 0) {
          const m = S ? S[i * 4] / 255 : 1;
          if (m > 0) sp = Math.pow(Math.max(0, nx * Hx + ny * Hy + nz * Hz), shin) * specK * m * 255;
        }
        // Ink outline where the shape meets empty space.
        let edge = false;
        if (outline > 0 && solid[i]) {
          for (let dy = -owi; dy <= owi && !edge; dy++)
            for (let dx = -owi; dx <= owi; dx++) {
              if (dx * dx + dy * dy > ow * ow) continue;
              const xx = x + dx, yy = y + dy;
              if (xx < 0 || yy < 0 || xx >= w || yy >= h || !solid[yy * w + xx]) {
                edge = true;
                break;
              }
            }
        }
        if (edge) light *= 1 - outline;
        const o4 = i * 4;
        D[o4] = Math.min(255, A[o4] * light + sp);
        D[o4 + 1] = Math.min(255, A[o4 + 1] * light + sp);
        D[o4 + 2] = Math.min(255, A[o4 + 2] * light + sp);
        D[o4 + 3] = A[o4 + 3];
      }
    }
    // Drop shadow beneath, from the blurred silhouette.
    if (o.shadow !== null) {
      const sh = o.shadow ?? { dx: Math.round(w * 0.04), dy: Math.round(h * 0.06), blur: Math.max(2, Math.round(w / 40)), alpha: 0.38 };
      const sa = blur(alpha, w, h, sh.blur);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const sx = x - sh.dx, sy = y - sh.dy;
          if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
          const s = sa[sy * w + sx] * sh.alpha;
          if (s <= 0.004) continue;
          const o4 = (y * w + x) * 4;
          const fa = D[o4 + 3] / 255;
          // Composite the object over the shadow (premultiplied-style).
          const outA = fa + s * (1 - fa);
          if (outA <= 0) continue;
          D[o4] = (D[o4] * fa) / outA;
          D[o4 + 1] = (D[o4 + 1] * fa) / outA;
          D[o4 + 2] = (D[o4 + 2] * fa) / outA;
          D[o4 + 3] = outA * 255;
        }
    }
    octx.putImageData(img, 0, 0);
    return out;
  }
}

export function mk(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

export function grey(v: number): string {
  const g = Math.max(0, Math.min(255, Math.round(v * 255)));
  return `rgb(${g},${g},${g})`;
}

/** Separable box blur (two passes ≈ gaussian). */
export function blur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r <= 0) return src.slice();
  let a = src.slice();
  let b = new Float32Array(src.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        b[row + x] = acc / (2 * r + 1);
        acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc / (2 * r + 1);
        acc += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
    }
  }
  void b;
  return a;
}

/* ------------------------------------------------------------ colour */

export function rgb(n: number): string {
  return `#${n.toString(16).padStart(6, '0')}`;
}

export function mix(a: number, b: number, t: number): number {
  const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t);
  const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t);
  const bl = (a & 255) + (((b & 255) - (a & 255)) * t);
  return ((r & 255) << 16) | ((g & 255) << 8) | (bl & 255);
}

export function scale(c: number, f: number): number {
  const r = Math.min(255, ((c >> 16) & 255) * f);
  const g = Math.min(255, ((c >> 8) & 255) * f);
  const b = Math.min(255, (c & 255) * f);
  return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
}

/** Random variation of a colour's brightness and hue. */
export function vary(c: number, rng: Rng, amt = 0.12): number {
  const f = 1 + (rng.next() - 0.5) * 2 * amt;
  const shift = (rng.next() - 0.5) * amt * 60;
  const r = Math.max(0, Math.min(255, ((c >> 16) & 255) * f + shift * 0.4));
  const g = Math.max(0, Math.min(255, ((c >> 8) & 255) * f));
  const b = Math.max(0, Math.min(255, (c & 255) * f - shift * 0.4));
  return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
}

/* ------------------------------------------------------- tileable noise */

/** Periodic value noise for seamless textures. Returns 0..1. */
export function periodicNoise(seed: number, period: number) {
  const rng = new Rng(seed);
  const vals = new Float32Array(period * period);
  for (let i = 0; i < vals.length; i++) vals[i] = rng.next();
  const at = (x: number, y: number) => vals[(((y % period) + period) % period) * period + (((x % period) + period) % period)];
  const fade = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const u = fade(x - xi), v = fade(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  };
}

/** Fractal periodic noise over a texture of `size` pixels, with base cells. */
export function fbmTile(seed: number, size: number, cells: number, octaves = 4) {
  const layers = Array.from({ length: octaves }, (_, k) => periodicNoise(seed + k * 101, cells << k));
  return (px: number, py: number) => {
    let s = 0, amp = 0.5, norm = 0;
    for (let k = 0; k < octaves; k++) {
      const c = cells << k;
      s += amp * layers[k]((px / size) * c, (py / size) * c);
      norm += amp;
      amp *= 0.5;
    }
    return s / norm;
  };
}

/** Draw something at every wrap offset so a tileable texture stays seamless. */
export function wrapDraw(size: number, x: number, y: number, r: number, draw: (ox: number, oy: number) => void): void {
  for (const ox of [-size, 0, size])
    for (const oy of [-size, 0, size]) {
      if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
      draw(ox, oy);
    }
}
