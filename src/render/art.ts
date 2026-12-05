import { Texture } from 'pixi.js';
import { BUILDINGS, DEPTS } from '../game/defs';
import { makeNoise } from '../game/noise';
import { hash2, Rng } from '../game/rng';
import { CLEARING_R, classify, T, type World } from '../game/world';

/** Texture pixels per tile. Sprites are drawn at scale TILE / PX. */
export const PX = 64;

type Ctx = CanvasRenderingContext2D;

function canvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  return [c, c.getContext('2d')!];
}

function tex(c: HTMLCanvasElement): Texture {
  const t = Texture.from(c);
  t.source.scaleMode = 'linear';
  return t;
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

function shade(col: number, f: number): string {
  const r = Math.max(0, Math.min(255, ((col >> 16) & 255) * f));
  const g = Math.max(0, Math.min(255, ((col >> 8) & 255) * f));
  const b = Math.max(0, Math.min(255, (col & 255) * f));
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

/** Irregular lobed blob path, the core shape of RimWorld-style foliage. */
function blobPath(ctx: Ctx, cx: number, cy: number, r: number, lobes: number, rng: Rng, wobble = 0.22): void {
  const pts: [number, number][] = [];
  const steps = lobes * 6;
  const phase = rng.next() * Math.PI * 2;
  const amps = Array.from({ length: lobes }, () => 1 - rng.next() * wobble);
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2 + phase;
    const lobe = Math.floor((i / steps) * lobes);
    const k = (i % 6) / 6;
    const rr = r * amps[lobe] * (0.86 + 0.14 * Math.sin(k * Math.PI));
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  ctx.beginPath();
  ctx.moveTo((pts[0][0] + pts[pts.length - 1][0]) / 2, (pts[0][1] + pts[pts.length - 1][1]) / 2);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const n = pts[(i + 1) % pts.length];
    ctx.quadraticCurveTo(p[0], p[1], (p[0] + n[0]) / 2, (p[1] + n[1]) / 2);
  }
  ctx.closePath();
}

/* ---------------------------------------------------------------- ground */

const TERRAIN_COL: Record<number, [number, number]> = {
  [T.Floor]: [0x2c4426, 0x3c5a2f],
  [T.Moss]: [0x235847, 0x2f7158],
  [T.Mud]: [0x45392a, 0x55473a],
  [T.Shallow]: [0x2c6f7c, 0x3a8592],
  [T.Deep]: [0x1a455f, 0x225670],
  [T.Rock]: [0x575c62, 0x6f747a],
  [T.Gravel]: [0x777365, 0x8b8677],
};

function lerpCol(a: number, b: number, t: number): [number, number, number] {
  return [
    ((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * t,
    ((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * t,
    (a & 255) + ((b & 255) - (a & 255)) * t,
  ];
}

/** Paints the whole map at 4 px per tile, sampling the same noise fields as world generation
 *  so terrain edges are organic rather than tile-shaped. */
export function paintGround(world: World): HTMLCanvasElement {
  const S = 4;
  const { w, h } = world;
  const noise = makeNoise(world.seed);
  const W1 = w + 1;
  const fe = new Float32Array(W1 * (h + 1));
  const fm = new Float32Array(W1 * (h + 1));
  const fr = new Float32Array(W1 * (h + 1));
  for (let y = 0; y <= h; y++)
    for (let x = 0; x <= w; x++) {
      const i = y * W1 + x;
      fe[i] = noise.fbm(x / 38, y / 38, 4);
      fm[i] = noise.fbm(x / 22 + 100, y / 22 - 50, 4);
      fr[i] = Math.abs(noise.fbm(x / 70 + 300, y / 70 + 300, 3) - 0.5);
    }
  const [c, ctx] = canvas(w * S, h * S);
  const img = ctx.createImageData(w * S, h * S);
  const d = img.data;
  const f = { e: 0, m: 0, r: 0, d: 0 };
  const moss0 = TERRAIN_COL[T.Moss][0];
  const moss1 = TERRAIN_COL[T.Moss][1];
  /** Colour of one sample point (tile coordinates). */
  const sample = (tx: number, ty: number, jitter: number, out: number[]) => {
    const x0 = Math.min(w - 1, Math.floor(tx));
    const y0 = Math.min(h - 1, Math.floor(ty));
    const u = tx - x0;
    const v = ty - y0;
    const i00 = y0 * W1 + x0, i10 = i00 + 1, i01 = i00 + W1, i11 = i01 + 1;
    const bl = (a: Float32Array) => (a[i00] * (1 - u) + a[i10] * u) * (1 - v) + (a[i01] * (1 - u) + a[i11] * u) * v;
    f.e = bl(fe);
    f.m = bl(fm);
    f.r = bl(fr);
    // Organic clearing edge from smooth noise.
    f.d = Math.hypot(tx - w / 2, ty - h / 2) + (noise.value(tx * 0.45 + 500, ty * 0.45) - 0.5) * 3;
    const t = classify(f);
    const [ca, cb] = TERRAIN_COL[t];
    let k = jitter * 0.55 + f.e * 0.45;
    if (t === T.Shallow) k = 1 - Math.min(1, (f.r - 0.009) / 0.01) * 0.6;
    let [r, g, b] = lerpCol(ca, cb, Math.max(0, Math.min(1, k)));
    if (t === T.Floor && f.m > 0.47) {
      const mix = ((f.m - 0.47) / 0.07) * 0.6;
      const [mr, mg, mb] = lerpCol(moss0, moss1, jitter);
      r += (mr - r) * mix;
      g += (mg - g) * mix;
      b += (mb - b) * mix;
    }
    if ((t === T.Floor || t === T.Moss || t === T.Mud) && f.r < 0.026 && f.d > CLEARING_R + 4) {
      const sh = 1 - (0.026 - f.r) * 18;
      r *= sh;
      g *= sh;
      b *= sh;
    }
    if (t !== T.Gravel && f.d < CLEARING_R + 2.5) {
      const mix = (1 - (f.d - CLEARING_R) / 2.5) * 0.5;
      r += (0x5a - r) * mix;
      g += (0x55 - g) * mix;
      b += (0x45 - b) * mix;
    }
    if (t === T.Rock) {
      // Cracks and ledges.
      const cr = noise.value(tx * 1.7 + 77, ty * 1.7 - 33);
      if (Math.abs(cr - 0.5) < 0.03) {
        r *= 0.72;
        g *= 0.72;
        b *= 0.72;
      }
    }
    out[0] += r;
    out[1] += g;
    out[2] += b;
  };
  // 2x2 supersampling gives anti-aliased terrain edges.
  const acc = [0, 0, 0];
  const offs = [0.125, 0.375];
  for (let py = 0; py < h * S; py++) {
    for (let px = 0; px < w * S; px++) {
      acc[0] = acc[1] = acc[2] = 0;
      const jitter = hash2(px, py, world.seed);
      for (const oy of offs) for (const ox of offs) sample((px + ox * 2) / S, (py + oy * 2) / S, jitter, acc);
      const o = (py * w * S + px) * 4;
      d[o] = acc[0] / 4;
      d[o + 1] = acc[1] / 4;
      d[o + 2] = acc[2] / 4;
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Tileable leaf-litter detail drawn over the ground at full resolution. */
export function detailTexture(): Texture {
  const N = 256;
  const [c, ctx] = canvas(N, N);
  const rng = new Rng(99);
  for (let i = 0; i < 900; i++) {
    const x = rng.next() * N;
    const y = rng.next() * N;
    const dark = rng.chance(0.6);
    ctx.fillStyle = dark ? `rgba(0,0,0,${0.08 + rng.next() * 0.12})` : `rgba(255,255,230,${0.04 + rng.next() * 0.06})`;
    for (const ox of [-N, 0, N])
      for (const oy of [-N, 0, N]) {
        ctx.beginPath();
        ctx.ellipse(x + ox, y + oy, 1 + rng.next() * 3, 0.6 + rng.next() * 1.4, rng.next() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
  }
  const t = tex(c);
  t.source.addressMode = 'repeat';
  return t;
}

/* ------------------------------------------------------------ vegetation */

interface TreePalette {
  base: number;
  dark: number;
  light: number;
}

const TREE_PALETTES: TreePalette[] = [
  { base: 0x1f6a5c, dark: 0x0e3633, light: 0x3c9f86 },
  { base: 0x4a3d82, dark: 0x231d48, light: 0x7d6cc4 },
  { base: 0x2f6a2d, dark: 0x163816, light: 0x58a046 },
  { base: 0x255f7a, dark: 0x102f42, light: 0x4a95b5 },
  { base: 0x3e6e2a, dark: 0x1c3a14, light: 0x7fb04c },
];

function drawCanopy(ctx: Ctx, cx: number, cy: number, r: number, pal: TreePalette, rng: Rng): void {
  // Ground shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(cx + r * 0.18, cy + r * 0.25, r * 0.95, r * 0.8, 0, 0, Math.PI * 2);
  ctx.fill();
  // Main canopy with outline.
  blobPath(ctx, cx, cy, r, 6 + rng.int(0, 3), rng);
  ctx.fillStyle = hex(pal.base);
  ctx.fill();
  ctx.lineWidth = Math.max(2, r * 0.07);
  ctx.strokeStyle = hex(pal.dark);
  ctx.stroke();
  // Inner shading clusters.
  for (let i = 0; i < 6; i++) {
    const a = rng.next() * Math.PI * 2;
    const d = rng.next() * r * 0.5;
    blobPath(ctx, cx + Math.cos(a) * d + r * 0.08, cy + Math.sin(a) * d + r * 0.1, r * (0.25 + rng.next() * 0.2), 5, rng);
    ctx.fillStyle = shade(pal.base, 0.82);
    ctx.fill();
  }
  // Highlights toward the top-left light.
  for (let i = 0; i < 5; i++) {
    const a = -2.3 + rng.range(-0.7, 0.7);
    const d = rng.next() * r * 0.55;
    blobPath(ctx, cx + Math.cos(a) * d, cy + Math.sin(a) * d, r * (0.14 + rng.next() * 0.16), 5, rng);
    ctx.fillStyle = hex(pal.light);
    ctx.globalAlpha = 0.75;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

export function treeTextures(): Texture[] {
  const out: Texture[] = [];
  for (let v = 0; v < 10; v++) {
    const rng = new Rng(1000 + v);
    const pal = TREE_PALETTES[v % TREE_PALETTES.length];
    const S = 112;
    const [c, ctx] = canvas(S, S);
    if (v % 5 === 3) {
      // Frond palm: star of long leaves.
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(S / 2 + 6, S / 2 + 8, 40, 32, 0, 0, Math.PI * 2);
      ctx.fill();
      const n = 9;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rng.next() * 0.3;
        const len = 40 + rng.next() * 10;
        ctx.save();
        ctx.translate(S / 2, S / 2);
        ctx.rotate(a);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(len * 0.5, -10, len, 0);
        ctx.quadraticCurveTo(len * 0.5, 10, 0, 0);
        ctx.fillStyle = hex(i % 2 ? pal.base : pal.light);
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = hex(pal.dark);
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = hex(pal.dark);
      ctx.beginPath();
      ctx.arc(S / 2, S / 2, 6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      drawCanopy(ctx, S / 2, S / 2, 40 + rng.next() * 8, pal, rng);
    }
    out.push(tex(c));
  }
  return out;
}

export function giantTreeTexture(): Texture {
  const S = 320;
  const [c, ctx] = canvas(S, S);
  const rng = new Rng(4242);
  // Buttress roots radiating outward.
  ctx.strokeStyle = '#2b2a24';
  ctx.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + rng.next() * 0.3;
    ctx.lineWidth = 10 + rng.next() * 6;
    ctx.beginPath();
    ctx.moveTo(S / 2, S / 2);
    ctx.quadraticCurveTo(S / 2 + Math.cos(a + 0.3) * 90, S / 2 + Math.sin(a + 0.3) * 90, S / 2 + Math.cos(a) * 150, S / 2 + Math.sin(a) * 150);
    ctx.stroke();
  }
  drawCanopy(ctx, S / 2, S / 2, 128, { base: 0x1d5a57, dark: 0x0b2b2c, light: 0x3c9e8f }, rng);
  // Hanging-vine rings.
  ctx.strokeStyle = 'rgba(120,200,170,0.35)';
  ctx.lineWidth = 3;
  for (const r of [50, 85]) {
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  return tex(c);
}

export function bushTextures(): Texture[] {
  const out: Texture[] = [];
  const pals = [0x3b7a3a, 0x2f7660, 0x5a4a8f, 0x6d8a32];
  for (let v = 0; v < 6; v++) {
    const rng = new Rng(2000 + v);
    const S = 56;
    const [c, ctx] = canvas(S, S);
    const col = pals[v % pals.length];
    const n = 6 + rng.int(0, 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rng.next() * 0.4;
      const len = 16 + rng.next() * 8;
      ctx.save();
      ctx.translate(S / 2, S / 2);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(len * 0.5, -6, len, 0);
      ctx.quadraticCurveTo(len * 0.5, 6, 0, 0);
      ctx.fillStyle = shade(col, 0.85 + rng.next() * 0.4);
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = shade(col, 0.45);
      ctx.stroke();
      ctx.restore();
    }
    out.push(tex(c));
  }
  return out;
}

/** Curled spiral plants that glow at night. */
export function glowPlantTextures(): Texture[] {
  const out: Texture[] = [];
  const cols = [0xd0603a, 0xb05ab8, 0x3ab0b8];
  for (let v = 0; v < 3; v++) {
    const S = 48;
    const [c, ctx] = canvas(S, S);
    ctx.lineCap = 'round';
    ctx.strokeStyle = shade(cols[v], 0.5);
    ctx.lineWidth = 6;
    const spiral = () => {
      ctx.beginPath();
      for (let t = 0; t < 14; t += 0.2) {
        const r = 2 + t * 1.2;
        const x = S / 2 + Math.cos(t) * r;
        const y = S / 2 + Math.sin(t) * r;
        if (t === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    spiral();
    ctx.strokeStyle = hex(cols[v]);
    ctx.lineWidth = 3.5;
    spiral();
    out.push(tex(c));
  }
  return out;
}

export function boulderTextures(): Texture[] {
  const out: Texture[] = [];
  for (let v = 0; v < 4; v++) {
    const rng = new Rng(3000 + v);
    const S = 72;
    const [c, ctx] = canvas(S, S);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(S / 2 + 4, S / 2 + 6, 26, 20, 0, 0, Math.PI * 2);
    ctx.fill();
    blobPath(ctx, S / 2, S / 2, 24 + rng.next() * 6, 5, rng, 0.35);
    ctx.fillStyle = '#6a6f76';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#2f3236';
    ctx.stroke();
    blobPath(ctx, S / 2 - 6, S / 2 - 7, 11, 4, rng, 0.3);
    ctx.fillStyle = '#8a9097';
    ctx.fill();
    out.push(tex(c));
  }
  return out;
}

/* ------------------------------------------------------------------ light */

export function softGlowTexture(): Texture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.15)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return tex(c);
}

/** Speckled bioluminescent spots for canopies and moss. */
export function glowSpeckTextures(): Texture[] {
  const out: Texture[] = [];
  for (let v = 0; v < 4; v++) {
    const rng = new Rng(5000 + v);
    const S = 112;
    const [c, ctx] = canvas(S, S);
    const n = 10 + rng.int(0, 10);
    for (let i = 0; i < n; i++) {
      const a = rng.next() * Math.PI * 2;
      const d = Math.sqrt(rng.next()) * 38;
      const x = S / 2 + Math.cos(a) * d;
      const y = S / 2 + Math.sin(a) * d;
      const r = 1.5 + rng.next() * 2.5;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    out.push(tex(c));
  }
  return out;
}

/* ------------------------------------------------------------- buildings */

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hazard(ctx: Ctx, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = '#e0b330';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#1b1b1b';
  ctx.lineWidth = 4;
  for (let i = -h; i < w + h; i += 10) {
    ctx.beginPath();
    ctx.moveTo(x + i, y + h);
    ctx.lineTo(x + i + h, y);
    ctx.stroke();
  }
  ctx.restore();
}

/** Walled module with a visible interior floor (RimWorld-style rooms). */
function moduleShell(ctx: Ctx, W: number, H: number, floor: string): void {
  const m = 3;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  roundRect(ctx, m + 5, m + 7, W - m * 2, H - m * 2, 10);
  ctx.fill();
  ctx.fillStyle = '#3c4249';
  roundRect(ctx, m, m, W - m * 2, H - m * 2, 10);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#1c1f23';
  ctx.stroke();
  ctx.fillStyle = floor;
  roundRect(ctx, m + 9, m + 9, W - m * 2 - 18, H - m * 2 - 18, 5);
  ctx.fill();
  // Floor panel seams.
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = 1;
  for (let x = m + 9 + 32; x < W - m - 9; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, m + 9);
    ctx.lineTo(x, H - m - 9);
    ctx.stroke();
  }
  for (let y = m + 9 + 32; y < H - m - 9; y += 32) {
    ctx.beginPath();
    ctx.moveTo(m + 9, y);
    ctx.lineTo(W - m - 9, y);
    ctx.stroke();
  }
  // Wall highlight.
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  roundRect(ctx, m + 3, m + 3, W - m * 2 - 6, H - m * 2 - 6, 8);
  ctx.stroke();
  // Airlock door on the south wall.
  hazard(ctx, W / 2 - 16, H - m - 9, 32, 9);
}

function machineBox(ctx: Ctx, W: number, H: number, body: string): void {
  const m = 5;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  roundRect(ctx, m + 5, m + 7, W - m * 2, H - m * 2, 8);
  ctx.fill();
  ctx.fillStyle = body;
  roundRect(ctx, m, m, W - m * 2, H - m * 2, 8);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#1c1f23';
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.lineWidth = 2;
  roundRect(ctx, m + 4, m + 4, W - m * 2 - 8, H - m * 2 - 8, 6);
  ctx.stroke();
}

function crate(ctx: Ctx, x: number, y: number, s: number, col: string): void {
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(x + 3, y + 4, s, s);
  ctx.fillStyle = col;
  ctx.fillRect(x, y, s, s);
  ctx.strokeStyle = '#1e1e1e';
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, s, s);
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + s, y + s);
  ctx.moveTo(x + s, y);
  ctx.lineTo(x, y + s);
  ctx.stroke();
}

function drawBuilding(id: string): HTMLCanvasElement {
  const def = BUILDINGS[id];
  const W = def.w * PX;
  const H = def.h * PX;
  const [c, ctx] = canvas(W, H);
  const rng = new Rng(id.length * 77);
  switch (id) {
    case 'pad': {
      ctx.fillStyle = '#5b5e60';
      roundRect(ctx, 4, 4, W - 8, H - 8, 6);
      ctx.fill();
      ctx.strokeStyle = '#2a2c2e';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.15)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(i * PX, 4);
        ctx.lineTo(i * PX, H - 4);
        ctx.moveTo(4, i * PX);
        ctx.lineTo(W - 4, i * PX);
        ctx.stroke();
      }
      ctx.strokeStyle = '#e0b330';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, W * 0.32, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#e0b330';
      ctx.font = `bold ${PX * 0.9}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('H', W / 2, H / 2 + 4);
      for (const [x, y] of [[14, 14], [W - 14, 14], [14, H - 14], [W - 14, H - 14]]) {
        ctx.fillStyle = '#ffdd66';
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      crate(ctx, W - 54, 18, 22, '#6b6f3a');
      crate(ctx, W - 54, 44, 22, '#5d6a72');
      crate(ctx, W - 80, 22, 20, '#6b6f3a');
      break;
    }
    case 'habitat': {
      moduleShell(ctx, W, H, '#a7abad');
      // Bunks along the north and west walls.
      const bed = (x: number, y: number, vert: boolean) => {
        const bw = vert ? 26 : 44;
        const bh = vert ? 44 : 26;
        ctx.fillStyle = '#2b2f33';
        roundRect(ctx, x, y, bw, bh, 4);
        ctx.fill();
        ctx.fillStyle = '#3f6fa3';
        roundRect(ctx, x + 2, y + 2, bw - 4, bh - 4, 3);
        ctx.fill();
        ctx.fillStyle = '#e8e8e2';
        if (vert) ctx.fillRect(x + 4, y + 4, bw - 8, 10);
        else ctx.fillRect(x + 4, y + 4, 10, bh - 8);
      };
      bed(18, 18, true);
      bed(48, 18, true);
      bed(W - 74, 18, true);
      bed(W - 44, 18, true);
      // Table with chairs.
      ctx.fillStyle = '#6c5a45';
      roundRect(ctx, W / 2 - 22, H / 2 + 4, 44, 30, 4);
      ctx.fill();
      ctx.strokeStyle = '#2f261c';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#4a4f55';
      for (const [x, y] of [[W / 2 - 34, H / 2 + 12], [W / 2 + 24, H / 2 + 12]]) ctx.fillRect(x, y, 10, 14);
      // Lockers.
      ctx.fillStyle = '#56606a';
      ctx.fillRect(18, H - 64, 14, 40);
      ctx.fillRect(W - 32, H - 64, 14, 40);
      break;
    }
    case 'hydroponics': {
      moduleShell(ctx, W, H, '#8e9a96');
      for (let r = 0; r < 3; r++) {
        const y = 22 + r * 50;
        ctx.fillStyle = '#3a3f44';
        roundRect(ctx, 20, y, W - 40, 26, 4);
        ctx.fill();
        for (let k = 0; k < 9; k++) {
          const x = 30 + k * ((W - 60) / 8);
          blobPath(ctx, x, y + 13, 9, 5, rng, 0.3);
          ctx.fillStyle = k % 3 === 0 ? '#5fae4f' : k % 3 === 1 ? '#49a07a' : '#7cc05a';
          ctx.fill();
          ctx.strokeStyle = '#1f4a22';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(200,120,255,0.18)';
        ctx.fillRect(20, y - 3, W - 40, 32);
      }
      break;
    }
    case 'workshop': {
      moduleShell(ctx, W, H, '#9a9890');
      ctx.fillStyle = '#5a4b3a';
      roundRect(ctx, 20, 20, W - 40, 26, 3);
      ctx.fill();
      ctx.strokeStyle = '#2a2219';
      ctx.lineWidth = 2;
      ctx.stroke();
      for (let k = 0; k < 6; k++) {
        ctx.fillStyle = ['#c9c9c9', '#d06a2e', '#4d8ac0'][k % 3];
        ctx.fillRect(30 + k * 26, 26, 12, 8);
      }
      crate(ctx, 22, H - 52, 22, '#6b6f3a');
      crate(ctx, W - 48, H - 52, 22, '#5d6a72');
      ctx.fillStyle = '#3c4146';
      ctx.beginPath();
      ctx.arc(W / 2, H - 42, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#d06a2e';
      ctx.lineWidth = 3;
      ctx.stroke();
      break;
    }
    case 'scrubber': {
      machineBox(ctx, W, H, '#5c6f77');
      for (const [x, y] of [[W * 0.32, H * 0.34], [W * 0.68, H * 0.34], [W * 0.5, H * 0.7]]) {
        ctx.fillStyle = '#23292d';
        ctx.beginPath();
        ctx.arc(x, y, 17, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#90a4ab';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = '#7b8c92';
        ctx.lineWidth = 3;
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * Math.PI * 2 + 0.4;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + Math.cos(a) * 14, y + Math.sin(a) * 14);
          ctx.stroke();
        }
      }
      ctx.fillStyle = '#7fe0ff';
      ctx.fillRect(12, H - 18, 8, 5);
      break;
    }
    case 'generator': {
      machineBox(ctx, W, H, '#6a6a5c');
      hazard(ctx, 12, 12, W - 24, 10);
      ctx.fillStyle = '#3b3b33';
      roundRect(ctx, 18, 30, W - 56, H - 48, 4);
      ctx.fill();
      for (let k = 0; k < 5; k++) {
        ctx.fillStyle = '#55554a';
        ctx.fillRect(22, 36 + k * 14, W - 64, 6);
      }
      ctx.fillStyle = '#2a2a26';
      ctx.beginPath();
      ctx.arc(W - 26, 44, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#888';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#ff9a3a';
      ctx.fillRect(W - 30, H - 26, 8, 6);
      break;
    }
    case 'solar': {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(10, 12, W - 12, H - 12);
      ctx.fillStyle = '#c0c4c8';
      ctx.fillRect(4, 4, W - 12, H - 12);
      ctx.fillStyle = '#1d3150';
      ctx.fillRect(8, 8, W - 20, H - 20);
      ctx.strokeStyle = '#6d8fbf';
      ctx.lineWidth = 1.5;
      for (let x = 8; x <= W - 12; x += (W - 20) / 6) {
        ctx.beginPath();
        ctx.moveTo(x, 8);
        ctx.lineTo(x, H - 12);
        ctx.stroke();
      }
      for (let y = 8; y <= H - 12; y += (H - 20) / 6) {
        ctx.beginPath();
        ctx.moveTo(8, y);
        ctx.lineTo(W - 12, y);
        ctx.stroke();
      }
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, 'rgba(255,255,255,0.25)');
      g.addColorStop(0.5, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(8, 8, W - 20, H - 20);
      break;
    }
    case 'battery': {
      machineBox(ctx, W, H, '#4f5a52');
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = '#2b322d';
        ctx.fillRect(14, 14 + k * 12, W - 28, 8);
        ctx.fillStyle = '#5fe07a';
        ctx.fillRect(W - 22, 16 + k * 12, 5, 4);
      }
      break;
    }
    case 'storage': {
      ctx.fillStyle = '#6d5a40';
      ctx.fillRect(6, 6, W - 12, H - 12);
      ctx.strokeStyle = '#2f2518';
      ctx.lineWidth = 3;
      ctx.strokeRect(6, 6, W - 12, H - 12);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 2;
      for (let y = 14; y < H - 8; y += 10) {
        ctx.beginPath();
        ctx.moveTo(8, y);
        ctx.lineTo(W - 8, y);
        ctx.stroke();
      }
      crate(ctx, 14, 14, 30, '#6b6f3a');
      crate(ctx, 50, 18, 28, '#5d6a72');
      crate(ctx, 20, 52, 28, '#7a4f35');
      crate(ctx, 72, 66, 32, '#6b6f3a');
      crate(ctx, 56, 52, 18, '#d0a040');
      break;
    }
    case 'helipad': {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.arc(W / 2 + 4, H / 2 + 6, W * 0.47, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4f5457';
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, W * 0.47, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#25282a';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = '#e8e8e2';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, W * 0.36, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([10, 8]);
      ctx.strokeStyle = '#e0b330';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, W * 0.43, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        ctx.fillStyle = k % 2 ? '#7fe0ff' : '#ffdd66';
        ctx.beginPath();
        ctx.arc(W / 2 + Math.cos(a) * W * 0.43, H / 2 + Math.sin(a) * H * 0.43, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      // Radio mast at the edge.
      ctx.fillStyle = '#2b2f33';
      ctx.fillRect(W - 30, 8, 18, 18);
      ctx.strokeStyle = '#9aa3ad';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(W - 21, 8);
      ctx.lineTo(W - 21, -4);
      ctx.stroke();
      ctx.fillStyle = '#ff4040';
      ctx.beginPath();
      ctx.arc(W - 21, 14, 3, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'relay': {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(W / 2 + 5, H / 2 + 7, 22, 16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#8a939c';
      ctx.lineWidth = 3;
      ctx.strokeRect(W / 2 - 16, H / 2 - 16, 32, 32);
      ctx.beginPath();
      ctx.moveTo(W / 2 - 16, H / 2 - 16);
      ctx.lineTo(W / 2 + 16, H / 2 + 16);
      ctx.moveTo(W / 2 + 16, H / 2 - 16);
      ctx.lineTo(W / 2 - 16, H / 2 + 16);
      ctx.stroke();
      ctx.fillStyle = '#3a3f45';
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff4040';
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(127,224,255,0.7)';
      ctx.lineWidth = 2;
      for (const r of [22, 28]) {
        ctx.beginPath();
        ctx.arc(W / 2, H / 2, r, -0.6, 0.6);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(W / 2, H / 2, r, Math.PI - 0.6, Math.PI + 0.6);
        ctx.stroke();
      }
      break;
    }
    case 'floodlight': {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(W / 2 + 4, H / 2 + 6, 16, 12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#3a3f45';
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#151719';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#f3efc8';
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, 8, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'fence': {
      ctx.strokeStyle = '#4a3b28';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, H / 2);
      ctx.lineTo(W, H / 2);
      ctx.moveTo(W / 2, 0);
      ctx.lineTo(W / 2, H);
      ctx.stroke();
      ctx.strokeStyle = '#9aa0a6';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, H / 2 - 5);
      ctx.lineTo(W, H / 2 - 5);
      ctx.moveTo(W / 2 - 5, 0);
      ctx.lineTo(W / 2 - 5, H);
      ctx.stroke();
      ctx.fillStyle = '#6b5638';
      ctx.fillRect(W / 2 - 8, H / 2 - 8, 16, 16);
      ctx.strokeStyle = '#2e2416';
      ctx.lineWidth = 2;
      ctx.strokeRect(W / 2 - 8, H / 2 - 8, 16, 16);
      break;
    }
  }
  return c;
}

export interface BuildingArt {
  tex: Texture;
  icon: string;
}

export function buildingArt(): Record<string, BuildingArt> {
  const out: Record<string, BuildingArt> = {};
  for (const id of Object.keys(BUILDINGS)) {
    const c = drawBuilding(id);
    out[id] = { tex: tex(c), icon: c.toDataURL() };
  }
  return out;
}

/* ---------------------------------------------------------------- pawns */

export interface PawnLook {
  skin: number;
  hair: number;
  hairStyle: number;
  dept: string;
}

/** RimWorld-style pawn: body and head, with or without an exopack mask. */
export function pawnTexture(look: PawnLook, masked: boolean, dead = false): Texture {
  const W = 52;
  const H = 64;
  const [c, ctx] = canvas(W, H);
  const uniform = DEPTS[look.dept]?.color ?? 0x888888;
  const cx = W / 2;
  if (dead) {
    ctx.translate(cx, H / 2);
    ctx.rotate(Math.PI / 2);
    ctx.translate(-cx, -H / 2);
  }
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(cx, H - 8, 15, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  // Body.
  ctx.beginPath();
  ctx.moveTo(cx - 14, H - 10);
  ctx.quadraticCurveTo(cx - 17, 30, cx - 9, 26);
  ctx.lineTo(cx + 9, 26);
  ctx.quadraticCurveTo(cx + 17, 30, cx + 14, H - 10);
  ctx.closePath();
  ctx.fillStyle = hex(uniform);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#141414';
  ctx.stroke();
  // Exopack harness and canister.
  if (masked) {
    ctx.fillStyle = '#3d4248';
    ctx.fillRect(cx - 12, 36, 24, 5);
    ctx.fillStyle = '#5d646b';
    ctx.beginPath();
    ctx.ellipse(cx + 12, 44, 4, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#141414';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(cx - 1, 30, 2, 22);
  }
  // Head.
  const hy = 18;
  ctx.beginPath();
  ctx.arc(cx, hy, 12.5, 0, Math.PI * 2);
  ctx.fillStyle = hex(look.skin);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#141414';
  ctx.stroke();
  // Hair.
  ctx.fillStyle = hex(look.hair);
  ctx.beginPath();
  switch (look.hairStyle) {
    case 0:
      ctx.arc(cx, hy - 1, 12.5, Math.PI * 1.05, Math.PI * 1.95);
      ctx.closePath();
      break;
    case 1:
      ctx.arc(cx, hy - 1, 13, Math.PI * 0.85, Math.PI * 2.15);
      ctx.quadraticCurveTo(cx, hy - 4, cx - 12, hy + 3);
      break;
    case 2:
      ctx.ellipse(cx, hy - 7, 11, 6, 0, 0, Math.PI * 2);
      break;
    default:
      ctx.arc(cx, hy - 1, 13, Math.PI * 0.75, Math.PI * 2.25);
      ctx.lineTo(cx + 12, hy + 10);
      ctx.lineTo(cx - 12, hy + 10);
      ctx.closePath();
  }
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.stroke();
  if (masked) {
    // Clear visor over the lower face with a dark rim.
    ctx.beginPath();
    ctx.ellipse(cx, hy + 4, 10, 7, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(150,225,245,0.6)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#22272c';
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.ellipse(cx - 4, hy + 1, 3, 1.6, -0.4, 0, Math.PI * 2);
    ctx.fill();
    // Hose to the canister.
    ctx.strokeStyle = '#2a2f34';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx + 8, hy + 8);
    ctx.quadraticCurveTo(cx + 16, hy + 14, cx + 12, 38);
    ctx.stroke();
  }
  return tex(c);
}

export function selectionTexture(): Texture {
  const S = 80;
  const [c, ctx] = canvas(S, S);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 3;
  const L = 14;
  for (const [x, y, dx, dy] of [[4, 4, 1, 1], [S - 4, 4, -1, 1], [4, S - 4, 1, -1], [S - 4, S - 4, -1, -1]]) {
    ctx.beginPath();
    ctx.moveTo(x + dx * L, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + dy * L);
    ctx.stroke();
  }
  return tex(c);
}

export function markTexture(): Texture {
  const S = 40;
  const [c, ctx] = canvas(S, S);
  ctx.fillStyle = 'rgba(20,20,20,0.6)';
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffcf4a';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  // Simple axe glyph.
  ctx.beginPath();
  ctx.moveTo(S / 2 - 6, S / 2 + 8);
  ctx.lineTo(S / 2 + 5, S / 2 - 6);
  ctx.stroke();
  ctx.fillStyle = '#ffcf4a';
  ctx.beginPath();
  ctx.moveTo(S / 2 + 2, S / 2 - 9);
  ctx.lineTo(S / 2 + 10, S / 2 - 5);
  ctx.lineTo(S / 2 + 6, S / 2 + 1);
  ctx.closePath();
  ctx.fill();
  return tex(c);
}

/* ------------------------------------------------------------- aircraft */

export function shuttleTextures(): { body: Texture; rotor: Texture; shadow: Texture } {
  const W = 240;
  const H = 200;
  const draw = (shadow: boolean) => {
    const [c, ctx] = canvas(W, H);
    const fill = (col: string) => (shadow ? 'rgba(0,0,0,0.35)' : col);
    // Facing +x. Fuselage.
    ctx.beginPath();
    ctx.moveTo(W * 0.92, H / 2);
    ctx.quadraticCurveTo(W * 0.85, H * 0.36, W * 0.62, H * 0.38);
    ctx.lineTo(W * 0.2, H * 0.44);
    ctx.lineTo(W * 0.06, H * 0.47);
    ctx.lineTo(W * 0.06, H * 0.53);
    ctx.lineTo(W * 0.2, H * 0.56);
    ctx.lineTo(W * 0.62, H * 0.62);
    ctx.quadraticCurveTo(W * 0.85, H * 0.64, W * 0.92, H / 2);
    ctx.fillStyle = fill('#6f7560');
    ctx.fill();
    if (!shadow) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#1d1f19';
      ctx.stroke();
    }
    // Tail fins.
    ctx.beginPath();
    ctx.moveTo(W * 0.1, H * 0.5);
    ctx.lineTo(W * 0.02, H * 0.36);
    ctx.lineTo(W * 0.12, H * 0.38);
    ctx.lineTo(W * 0.16, H * 0.5);
    ctx.lineTo(W * 0.12, H * 0.62);
    ctx.lineTo(W * 0.02, H * 0.64);
    ctx.closePath();
    ctx.fillStyle = fill('#5d634f');
    ctx.fill();
    if (!shadow) ctx.stroke();
    // Stub wings to the rotor nacelles.
    ctx.fillStyle = fill('#5d634f');
    ctx.fillRect(W * 0.46, H * 0.14, W * 0.08, H * 0.72);
    if (!shadow) {
      ctx.strokeRect(W * 0.46, H * 0.14, W * 0.08, H * 0.72);
      // Cockpit glass.
      ctx.beginPath();
      ctx.ellipse(W * 0.8, H / 2, W * 0.07, H * 0.07, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#9fd4e6';
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e0b330';
      ctx.fillRect(W * 0.3, H * 0.47, W * 0.1, H * 0.06);
    }
    // Nacelle rings.
    for (const y of [H * 0.14, H * 0.86]) {
      ctx.beginPath();
      ctx.arc(W * 0.5, y, H * 0.13, 0, Math.PI * 2);
      ctx.fillStyle = fill('#4b5043');
      ctx.fill();
      if (!shadow) ctx.stroke();
    }
    return c;
  };
  const [rc, rctx] = canvas(64, 64);
  const g = rctx.createRadialGradient(32, 32, 4, 32, 32, 31);
  g.addColorStop(0, 'rgba(30,30,30,0.6)');
  g.addColorStop(1, 'rgba(30,30,30,0.08)');
  rctx.fillStyle = g;
  rctx.beginPath();
  rctx.arc(32, 32, 31, 0, Math.PI * 2);
  rctx.fill();
  rctx.strokeStyle = 'rgba(20,20,20,0.7)';
  rctx.lineWidth = 3;
  rctx.beginPath();
  rctx.moveTo(4, 32);
  rctx.lineTo(60, 32);
  rctx.stroke();
  return { body: tex(draw(false)), rotor: tex(rc), shadow: tex(draw(true)) };
}

export function ghostTileTexture(): Texture {
  const [c, ctx] = canvas(PX, PX);
  ctx.fillStyle = 'rgba(255,255,255,1)';
  ctx.fillRect(0, 0, PX, PX);
  return tex(c);
}

/* ------------------------------------------------------- Phase 2 art */

/** Delta-wing supply shuttle, facing +x. */
export function valkyrieTextures(): { body: Texture; shadow: Texture } {
  const W = 320;
  const H = 240;
  const draw = (shadow: boolean) => {
    const [c, ctx] = canvas(W, H);
    const fill = (col: string) => (shadow ? 'rgba(0,0,0,0.35)' : col);
    ctx.beginPath();
    ctx.moveTo(W * 0.95, H / 2);
    ctx.lineTo(W * 0.55, H * 0.36);
    ctx.lineTo(W * 0.18, H * 0.06);
    ctx.lineTo(W * 0.08, H * 0.08);
    ctx.lineTo(W * 0.14, H * 0.4);
    ctx.lineTo(W * 0.05, H * 0.44);
    ctx.lineTo(W * 0.05, H * 0.56);
    ctx.lineTo(W * 0.14, H * 0.6);
    ctx.lineTo(W * 0.08, H * 0.92);
    ctx.lineTo(W * 0.18, H * 0.94);
    ctx.lineTo(W * 0.55, H * 0.64);
    ctx.closePath();
    ctx.fillStyle = fill('#c9ccd0');
    ctx.fill();
    if (!shadow) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#2a2d31';
      ctx.stroke();
      ctx.fillStyle = '#8d9399';
      ctx.beginPath();
      ctx.moveTo(W * 0.9, H / 2);
      ctx.lineTo(W * 0.45, H * 0.42);
      ctx.lineTo(W * 0.12, H * 0.46);
      ctx.lineTo(W * 0.12, H * 0.54);
      ctx.lineTo(W * 0.45, H * 0.58);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#2b3a4a';
      ctx.beginPath();
      ctx.ellipse(W * 0.82, H / 2, W * 0.05, H * 0.04, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d06a2e';
      ctx.fillRect(W * 0.3, H * 0.2, W * 0.08, H * 0.03);
      ctx.fillRect(W * 0.3, H * 0.77, W * 0.08, H * 0.03);
      for (const y of [H * 0.47, H * 0.53]) {
        ctx.fillStyle = '#ffb060';
        ctx.beginPath();
        ctx.arc(W * 0.06, y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return c;
  };
  return { body: tex(draw(false)), shadow: tex(draw(true)) };
}

/** Thanator: black six-legged apex predator with a fanned head crest, facing +x. */
export function thanatorTexture(dead = false): Texture {
  const W = 120;
  const H = 80;
  const [c, ctx] = canvas(W, H);
  const cy = H / 2;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(W / 2 + 4, cy + 6, 46, 20, 0, 0, Math.PI * 2);
  ctx.fill();
  // Legs.
  ctx.strokeStyle = '#121418';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  for (const lx of [36, 58, 80]) {
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(lx, cy + s * 8);
      ctx.quadraticCurveTo(lx + 6, cy + s * 22, lx - 4, cy + s * 30);
      ctx.stroke();
    }
  }
  // Tail.
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(24, cy);
  ctx.quadraticCurveTo(8, cy - 10, 2, cy + 6);
  ctx.stroke();
  // Body.
  ctx.beginPath();
  ctx.ellipse(W / 2, cy, 40, 15, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#1b1e24';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#050608';
  ctx.stroke();
  // Red-orange stripes.
  ctx.strokeStyle = dead ? '#5a2a1a' : '#d0452a';
  ctx.lineWidth = 3;
  for (const x of [40, 52, 64, 76]) {
    ctx.beginPath();
    ctx.moveTo(x, cy - 12);
    ctx.quadraticCurveTo(x + 4, cy, x, cy + 12);
    ctx.stroke();
  }
  // Head and crest fan.
  ctx.fillStyle = '#23262c';
  ctx.beginPath();
  ctx.ellipse(W - 22, cy, 14, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#050608';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = dead ? '#4a2a22' : '#b8462e';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(W - 30, cy + s * 4);
    ctx.lineTo(W - 46, cy + s * 26);
    ctx.lineTo(W - 34, cy + s * 22);
    ctx.lineTo(W - 24, cy + s * 9);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = dead ? '#333' : '#7fe0ff';
  ctx.beginPath();
  ctx.arc(W - 14, cy - 4, 2, 0, Math.PI * 2);
  ctx.arc(W - 14, cy + 4, 2, 0, Math.PI * 2);
  ctx.fill();
  return tex(c);
}

const POI_STYLE: Record<string, { ring: string; glyph: (ctx: Ctx, s: number) => void }> = {
  grove: {
    ring: '#47ffa0',
    glyph: (ctx, s) => {
      ctx.strokeStyle = '#47ffa0';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let t = 0; t < 10; t += 0.2) {
        const r = 1 + t * 1.3;
        const x = s / 2 + Math.cos(t) * r;
        const y = s / 2 + Math.sin(t) * r;
        if (t === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    },
  },
  crash: {
    ring: '#ffb060',
    glyph: (ctx, s) => {
      ctx.strokeStyle = '#ffb060';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(s / 2 - 9, s / 2 + 8);
      ctx.lineTo(s / 2 + 2, s / 2 - 2);
      ctx.lineTo(s / 2 - 2, s / 2 + 2);
      ctx.lineTo(s / 2 + 9, s / 2 - 9);
      ctx.stroke();
    },
  },
  spring: {
    ring: '#7fe0ff',
    glyph: (ctx, s) => {
      ctx.fillStyle = '#7fe0ff';
      ctx.beginPath();
      ctx.moveTo(s / 2, s / 2 - 10);
      ctx.quadraticCurveTo(s / 2 + 9, s / 2 + 2, s / 2, s / 2 + 9);
      ctx.quadraticCurveTo(s / 2 - 9, s / 2 + 2, s / 2, s / 2 - 10);
      ctx.fill();
    },
  },
  cave: {
    ring: '#c0a0ff',
    glyph: (ctx, s) => {
      ctx.fillStyle = '#c0a0ff';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2 + 6, 10, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#1a1424';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2 + 6, 5, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
    },
  },
};

export function poiTextures(): Record<string, Texture> {
  const out: Record<string, Texture> = {};
  for (const [k, st] of Object.entries(POI_STYLE)) {
    const S = 48;
    const [c, ctx] = canvas(S, S);
    ctx.fillStyle = 'rgba(8,14,18,0.85)';
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = st.ring;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    st.glyph(ctx, S);
    out[k] = tex(c);
  }
  return out;
}

/** Fog-of-war mask: one pixel per tile, upscaled with smoothing for soft edges. */
export function fogCanvas(w: number, h: number): HTMLCanvasElement {
  return canvas(w, h)[0];
}

export function paintFog(c: HTMLCanvasElement, explored: Uint8Array, w: number, h: number): void {
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    d[o] = 6;
    d[o + 1] = 12;
    d[o + 2] = 16;
    d[o + 3] = explored[i] ? 0 : 228;
  }
  ctx.putImageData(img, 0, 0);
}
