/** Lit, detailed flora: trees, palms, ferns, spiral plants, boulders and ground scatter. */
import { Rng } from '../game/rng';
import { LitCanvas, mix, mk, rgb, scale, vary, type Ctx } from './paint';

const TAU = Math.PI * 2;

export interface Sprite2 {
  canvas: HTMLCanvasElement;
  /** Anchor in 0..1 (where the plant meets the ground). */
  ax: number;
  ay: number;
  /** Display scale (world units per texture pixel). */
  scale: number;
}

/* ---------------------------------------------------------- primitives */

function leafPath(c: Ctx, x: number, y: number, len: number, wid: number, ang: number, tipCurl = 0): void {
  c.save();
  c.translate(x, y);
  c.rotate(ang);
  c.moveTo(0, 0);
  c.bezierCurveTo(len * 0.3, -wid, len * 0.75, -wid * 0.9 + tipCurl, len, tipCurl);
  c.bezierCurveTo(len * 0.75, wid * 0.9 + tipCurl, len * 0.3, wid, 0, 0);
  c.restore();
}

/** A single lit leaf: colour, raised dome height, darker midrib. */
function drawLeaf(lc: LitCanvas, x: number, y: number, len: number, wid: number, ang: number, col: number, hBase: number, hTop: number, curl = 0): void {
  const path = (c: Ctx) => leafPath(c, x, y, len, wid, ang, curl);
  const mx = x + Math.cos(ang) * len * 0.45;
  const my = y + Math.sin(ang) * len * 0.45;
  const g = lc.a.createLinearGradient(x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len);
  g.addColorStop(0, rgb(scale(col, 0.78)));
  g.addColorStop(0.6, rgb(col));
  g.addColorStop(1, rgb(scale(col, 1.12)));
  lc.both(path, g, lc.dome(mx, my, len * 0.55, hTop, hBase));
  // Midrib and a few veins.
  const a = lc.a;
  a.save();
  a.translate(x, y);
  a.rotate(ang);
  a.strokeStyle = rgb(scale(col, 0.62));
  a.lineWidth = Math.max(0.6, wid * 0.14);
  a.beginPath();
  a.moveTo(0, 0);
  a.quadraticCurveTo(len * 0.5, curl * 0.4, len * 0.95, curl);
  a.stroke();
  a.lineWidth = Math.max(0.4, wid * 0.07);
  for (let k = 1; k <= 3; k++) {
    const t = k / 4;
    a.beginPath();
    a.moveTo(len * t, curl * t * 0.4);
    a.lineTo(len * (t + 0.12), -wid * 0.55 + curl * t);
    a.moveTo(len * t, curl * t * 0.4);
    a.lineTo(len * (t + 0.12), wid * 0.55 + curl * t);
    a.stroke();
  }
  a.restore();
}

function strokeBoth(lc: LitCanvas, draw: (c: Ctx) => void, col: string, hcol: string, width: number): void {
  for (const [c, s] of [[lc.a, col], [lc.hc, hcol]] as [Ctx, string][]) {
    c.save();
    c.strokeStyle = s;
    c.lineWidth = width;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    draw(c);
    c.stroke();
    c.restore();
  }
}

function hstr(v: number): string {
  const g = Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${g},${g},${g})`;
}

/** Tapered bark trunk with root flares, seen from slightly above. */
function trunk(lc: LitCanvas, rng: Rng, bx: number, by: number, topY: number, w: number, bark: number): void {
  // Root flares first.
  const roots = 5 + rng.int(0, 2);
  for (let k = 0; k < roots; k++) {
    const ang = Math.PI * (0.1 + (k / (roots - 1)) * 0.8) + rng.range(-0.15, 0.15);
    const len = w * rng.range(1.1, 1.8);
    const ex = bx + Math.cos(ang) * len * (k % 2 ? 1 : 0.9) * (ang > Math.PI / 2 ? -1 : 1) * 0 + Math.cos(Math.PI - ang) * len;
    const ey = by + Math.sin(ang) * len * 0.45;
    const path = (c: Ctx) => {
      c.moveTo(bx - w * 0.35, by - w * 0.2);
      c.quadraticCurveTo((bx + ex) / 2, by + w * 0.1, ex, ey);
      c.quadraticCurveTo((bx + ex) / 2 + w * 0.15, by - w * 0.05, bx + w * 0.35, by - w * 0.3);
    };
    lc.both(path, rgb(vary(scale(bark, 0.9), rng, 0.08)), 0.32);
  }
  // Trunk body: horizontal gradient gives a cylinder in the height map.
  const path = (c: Ctx) => {
    c.moveTo(bx - w * 0.5, by);
    c.quadraticCurveTo(bx - w * 0.38, (by + topY) / 2, bx - w * 0.3, topY);
    c.lineTo(bx + w * 0.3, topY);
    c.quadraticCurveTo(bx + w * 0.38, (by + topY) / 2, bx + w * 0.5, by);
    c.closePath();
  };
  const hg = lc.hc.createLinearGradient(bx - w * 0.5, 0, bx + w * 0.5, 0);
  hg.addColorStop(0, hstr(0.25));
  hg.addColorStop(0.4, hstr(0.55));
  hg.addColorStop(1, hstr(0.25));
  lc.both(path, rgb(bark), hg);
  // Bark streaks.
  lc.a.save();
  lc.a.beginPath();
  path(lc.a);
  lc.a.clip();
  for (let k = 0; k < 14; k++) {
    const x = bx + rng.range(-w * 0.45, w * 0.45);
    lc.a.strokeStyle = rng.chance(0.5) ? rgb(scale(bark, 0.65)) : rgb(scale(bark, 1.25));
    lc.a.lineWidth = rng.range(0.8, 1.8);
    lc.a.beginPath();
    lc.a.moveTo(x, by);
    lc.a.quadraticCurveTo(x + rng.range(-3, 3), (by + topY) / 2, x * 0.95 + bx * 0.05, topY);
    lc.a.stroke();
  }
  // Moss on the trunk.
  for (let k = 0; k < 6; k++) {
    lc.a.fillStyle = 'rgba(70,130,80,0.55)';
    lc.a.beginPath();
    lc.a.arc(bx + rng.range(-w * 0.4, w * 0.4), rng.range(topY, by), rng.range(1.5, 4), 0, TAU);
    lc.a.fill();
  }
  lc.a.restore();
}

/* --------------------------------------------------------------- trees */

export interface Palette {
  leaf: number[];
  bark: number;
}

export const TREE_PALETTES: Palette[] = [
  { leaf: [0x1f6e5e, 0x2a8670, 0x167058, 0x3a9a7a], bark: 0x5a4632 }, // teal jungle
  { leaf: [0x4b3e8c, 0x5d4ea6, 0x3d3278, 0x7a62c0], bark: 0x4a3a44 }, // violet Pandoran
  { leaf: [0x2e6a26, 0x3b822e, 0x24581e, 0x5a9a3a], bark: 0x5c4630 }, // deep green
  { leaf: [0x5a7a2a, 0x7a8a30, 0x4a6a24, 0x9a9a3a], bark: 0x5a4a34 }, // olive
  { leaf: [0x255a7a, 0x2f6e92, 0x1f4a66, 0x4a8ab0], bark: 0x4a4038 }, // blue-leaf
];

/** Broadleaf canopy tree: trunk and roots below, a dome of hundreds of lit leaves above. */
export function broadleafTree(seed: number, pal: Palette): Sprite2 {
  const rng = new Rng(seed);
  const W = 240;
  const H = 260;
  const lc = new LitCanvas(W, H);
  const cx = W / 2;
  const baseY = H - 34;
  const R = rng.range(74, 88);
  const cy = baseY - R - rng.range(18, 34);
  trunk(lc, rng, cx, baseY, cy + R * 0.3, rng.range(22, 30), pal.bark);
  // Canopy clusters: back ones first, so the sunlit top-left ones sit on top.
  const clusters: { x: number; y: number; r: number; lvl: number }[] = [];
  const n = 8 + rng.int(0, 3);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + rng.range(-0.3, 0.3);
    const d = R * rng.range(0.45, 0.62);
    clusters.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d * 0.92, r: R * rng.range(0.42, 0.56), lvl: 0 });
  }
  clusters.push({ x: cx - R * 0.05, y: cy - R * 0.05, r: R * 0.55, lvl: 1 });
  clusters.push({ x: cx - R * 0.22, y: cy - R * 0.25, r: R * 0.36, lvl: 2 });
  clusters.sort((p, q) => p.lvl - q.lvl || q.x + q.y - (p.x + p.y));
  for (const cl of clusters) {
    const base = 0.35 + cl.lvl * 0.12;
    lc.both((c) => c.arc(cl.x, cl.y, cl.r, 0, TAU), rgb(scale(pal.leaf[2], 0.8)), lc.dome(cl.x, cl.y, cl.r, base + 0.25, base));
    const leaves = Math.round(cl.r * 2.2);
    for (let k = 0; k < leaves; k++) {
      const a = rng.next() * TAU;
      const d = Math.sqrt(rng.next()) * cl.r * 0.95;
      const x = cl.x + Math.cos(a) * d;
      const y = cl.y + Math.sin(a) * d;
      const out = Math.atan2(y - cy, x - cx) + rng.range(-0.7, 0.7);
      const len = rng.range(11, 19);
      const col = vary(rng.pick(pal.leaf), rng, 0.12);
      const rim = d / cl.r;
      drawLeaf(lc, x - Math.cos(out) * len * 0.4, y - Math.sin(out) * len * 0.4, len, rng.range(4, 6.5), out, col, base + 0.15 * (1 - rim), base + 0.3 * (1 - rim * 0.6), rng.range(-2, 2));
    }
  }
  const canvas = lc.bake({ bump: 2.2, ambient: 0.44, ao: 1.3, wrap: 0.3, outline: 0.62, outlineWidth: 1.8, shadow: { dx: 14, dy: 16, blur: 7, alpha: 0.42 } });
  return { canvas, ax: 0.5, ay: baseY / H, scale: 0.24 };
}

/** Feather/fan palm: a crown of long fronds with paired leaflets, drooping at the tips. */
export function palmTree(seed: number, pal: Palette): Sprite2 {
  const rng = new Rng(seed);
  const W = 260;
  const lc = new LitCanvas(W, W);
  const cx = W / 2;
  const cy = W / 2 - 6;
  const fronds = 9 + rng.int(0, 3);
  const order = Array.from({ length: fronds }, (_, k) => k).sort((a, b) => Math.sin((b / fronds) * TAU + 2.3) - Math.sin((a / fronds) * TAU + 2.3));
  for (const k of order) {
    const ang = (k / fronds) * TAU + rng.range(-0.15, 0.15);
    const len = rng.range(88, 112);
    const bend = rng.range(-0.25, 0.25);
    const col = vary(rng.pick(pal.leaf), rng, 0.1);
    const pts: [number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      const a = ang + bend * t * t;
      pts.push([cx + Math.cos(a) * len * t, cy + Math.sin(a) * len * t]);
    }
    // Leaflets along the rachis.
    for (let i = 1; i < pts.length; i++) {
      const t = i / 12;
      const [x, y] = pts[i];
      const dir = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]);
      const ll = 26 * Math.sin(Math.PI * Math.min(1, t * 1.1)) + 6;
      const h = 0.75 - t * 0.45;
      for (const side of [-1, 1]) drawLeaf(lc, x, y, ll, 4, dir + side * 1.05, vary(col, rng, 0.08), h - 0.1, h, side * 2);
    }
    strokeBoth(lc, (c) => {
      c.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts) c.lineTo(p[0], p[1]);
    }, rgb(scale(col, 0.7)), hstr(0.7), 2.4);
  }
  // Crown.
  lc.both((c) => c.arc(cx, cy, 11, 0, TAU), rgb(pal.bark), lc.dome(cx, cy, 11, 0.95, 0.7));
  for (let k = 0; k < 6; k++) {
    const a = rng.next() * TAU;
    lc.both((c) => c.arc(cx + Math.cos(a) * 6, cy + Math.sin(a) * 6, 3, 0, TAU), '#d8c070', 0.98);
  }
  const canvas = lc.bake({ bump: 2, ambient: 0.46, ao: 1.1, wrap: 0.35, outline: 0.55, outlineWidth: 1.6, shadow: { dx: 16, dy: 20, blur: 6, alpha: 0.4 } });
  return { canvas, ax: 0.5, ay: 0.55, scale: 0.22 };
}

/** The great trees: a vast canopy split into lobes, exposing thick mossy branches and hanging vines. */
export function giantTree(seed: number): Sprite2 {
  const rng = new Rng(seed);
  const W = 520;
  const lc = new LitCanvas(W, W);
  const cx = W / 2;
  const cy = W / 2;
  const bark = 0x4a3c30;
  // Buttress roots far outside the canopy.
  for (let k = 0; k < 11; k++) {
    const a = (k / 11) * TAU + rng.range(-0.15, 0.15);
    const r0 = 60, r1 = rng.range(220, 250);
    strokeBoth(lc, (c) => {
      c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      c.quadraticCurveTo(cx + Math.cos(a + 0.25) * r1 * 0.6, cy + Math.sin(a + 0.25) * r1 * 0.6, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    }, rgb(vary(bark, rng, 0.1)), hstr(0.3), rng.range(12, 20));
  }
  // Limbs.
  const limbs: [number, number][] = [];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU + rng.range(-0.2, 0.2);
    const r1 = rng.range(128, 168);
    limbs.push([cx + Math.cos(a) * r1, cy + Math.sin(a) * r1]);
    strokeBoth(lc, (c) => {
      c.moveTo(cx, cy);
      c.quadraticCurveTo(cx + Math.cos(a - 0.3) * r1 * 0.5, cy + Math.sin(a - 0.3) * r1 * 0.5, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    }, rgb(scale(bark, 1.1)), hstr(0.5), rng.range(16, 24));
  }
  // Canopy lobes around the limb ends and centre.
  const pal = TREE_PALETTES[0];
  const lobes = [...limbs.map(([x, y]) => ({ x, y, r: rng.range(82, 100) })), { x: cx - 10, y: cy - 10, r: 120 }];
  for (const lb of lobes) {
    const base = lb.r > 110 ? 0.62 : 0.5;
    lc.both((c) => c.arc(lb.x, lb.y, lb.r, 0, TAU), rgb(scale(pal.leaf[2], 0.75)), lc.dome(lb.x, lb.y, lb.r, base + 0.25, base));
    const leaves = Math.round(lb.r * 2.6);
    for (let k = 0; k < leaves; k++) {
      const a = rng.next() * TAU;
      const d = Math.sqrt(rng.next()) * lb.r * 0.95;
      const x = lb.x + Math.cos(a) * d;
      const y = lb.y + Math.sin(a) * d;
      const out = Math.atan2(y - lb.y, x - lb.x) + rng.range(-0.8, 0.8);
      const rim = d / lb.r;
      drawLeaf(lc, x, y, rng.range(14, 24), rng.range(5, 8), out, vary(rng.pick(pal.leaf), rng, 0.12), base + 0.12 * (1 - rim), base + 0.28 * (1 - rim * 0.5));
    }
  }
  // Hanging vines and seed pods.
  for (let k = 0; k < 26; k++) {
    const a = rng.next() * TAU;
    const d = rng.range(60, 190);
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
    strokeBoth(lc, (c) => {
      c.moveTo(x, y);
      c.quadraticCurveTo(x + rng.range(-8, 8), y + 10, x + rng.range(-4, 4), y + rng.range(18, 30));
    }, '#3f7a52', hstr(0.92), 2);
  }
  const canvas = lc.bake({ bump: 2.4, ambient: 0.42, ao: 1.4, wrap: 0.3, outline: 0.6, outlineWidth: 2.2, shadow: { dx: 30, dy: 34, blur: 12, alpha: 0.45 } });
  return { canvas, ax: 0.5, ay: 0.5, scale: 0.36 };
}

/** Tree fern / low fern clump: pinnate fronds radiating from the base. */
export function fern(seed: number, col: number, size = 1): Sprite2 {
  const rng = new Rng(seed);
  const W = 150;
  const lc = new LitCanvas(W, W);
  const cx = W / 2, cy = W / 2;
  const fronds = 6 + rng.int(0, 3);
  for (let k = 0; k < fronds; k++) {
    const ang = (k / fronds) * TAU + rng.range(-0.25, 0.25);
    const len = rng.range(46, 62) * size;
    const curl = rng.range(-0.5, 0.5);
    const c0 = vary(col, rng, 0.12);
    let px = cx, py = cy;
    for (let i = 1; i <= 10; i++) {
      const t = i / 10;
      const a = ang + curl * t;
      const x = cx + Math.cos(a) * len * t;
      const y = cy + Math.sin(a) * len * t;
      const leafLen = 13 * Math.sin(Math.PI * Math.min(1, t * 1.05)) + 3;
      const h = 0.75 - t * 0.4;
      for (const side of [-1, 1]) drawLeaf(lc, x, y, leafLen, 3.2, a + side * 1.2, vary(c0, rng, 0.06), h - 0.08, h);
      strokeBoth(lc, (c) => {
        c.moveTo(px, py);
        c.lineTo(x, y);
      }, rgb(scale(c0, 0.6)), hstr(h + 0.05), 1.6);
      px = x;
      py = y;
    }
  }
  const canvas = lc.bake({ bump: 1.8, ambient: 0.48, ao: 1, wrap: 0.4, outline: 0.5, outlineWidth: 1.3, shadow: { dx: 6, dy: 8, blur: 3, alpha: 0.36 } });
  return { canvas, ax: 0.5, ay: 0.5, scale: 0.21 };
}

/** Coiled spiral plants (they curl up when touched and glow after dark). */
export function spiralPlant(seed: number, col: number): Sprite2 {
  const rng = new Rng(seed);
  const W = 150;
  const lc = new LitCanvas(W, W);
  const coils = 2 + rng.int(0, 1);
  for (let k = 0; k < coils; k++) {
    const ox = W / 2 + rng.range(-22, 22);
    const oy = W / 2 + rng.range(-18, 18);
    const turns = rng.range(2.2, 2.9);
    const r0 = rng.range(26, 34);
    const rot = rng.next() * TAU;
    const pts: [number, number, number][] = [];
    for (let t = 0; t <= turns * TAU; t += 0.12) {
      const r = r0 * (1 - t / (turns * TAU * 1.08));
      pts.push([ox + Math.cos(t + rot) * r, oy + Math.sin(t + rot) * r, t / (turns * TAU)]);
    }
    // Ribbon: wide dark edge, lighter core, ribs.
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0, t0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const w = 11 * (1 - t0 * 0.6);
      const c0 = mix(col, 0xffe08a, t0 * 0.6);
      strokeBoth(lc, (c) => {
        c.moveTo(x0, y0);
        c.lineTo(x1, y1);
      }, rgb(scale(c0, 0.7)), hstr(0.35 + t0 * 0.5), w);
      strokeBoth(lc, (c) => {
        c.moveTo(x0, y0);
        c.lineTo(x1, y1);
      }, rgb(c0), hstr(0.55 + t0 * 0.45), w * 0.5);
      if (i % 3 === 0) {
        const nx = -(y1 - y0), ny = x1 - x0;
        const l = Math.hypot(nx, ny) || 1;
        lc.a.strokeStyle = rgb(scale(c0, 0.55));
        lc.a.lineWidth = 1;
        lc.a.beginPath();
        lc.a.moveTo(x1 - (nx / l) * w * 0.5, y1 - (ny / l) * w * 0.5);
        lc.a.lineTo(x1 + (nx / l) * w * 0.5, y1 + (ny / l) * w * 0.5);
        lc.a.stroke();
      }
    }
  }
  const canvas = lc.bake({ bump: 2.2, ambient: 0.48, ao: 1.1, outline: 0.5, outlineWidth: 1.4, shadow: { dx: 6, dy: 8, blur: 3, alpha: 0.35 } });
  return { canvas, ax: 0.5, ay: 0.5, scale: 0.2 };
}

/** Boulder: noise-displaced lit rock with mineral streaks and a cap of moss. */
export function boulder(seed: number, mossy: boolean): Sprite2 {
  const rng = new Rng(seed);
  const W = 170;
  const lc = new LitCanvas(W, W);
  const cx = W / 2, cy = W / 2 + 4;
  const rx = rng.range(52, 66), ry = rng.range(40, 54);
  const A = lc.a.getImageData(0, 0, W, W);
  const Hh = lc.hc.getImageData(0, 0, W, W);
  const lumps = Array.from({ length: 7 }, () => [rng.range(-0.8, 0.8), rng.range(-0.8, 0.8), rng.range(0.25, 0.5), rng.range(0.1, 0.3)]);
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      const nx = (x - cx) / rx, ny = (y - cy) / ry;
      let d = 1 - (nx * nx + ny * ny);
      for (const [lx, ly, lr, lh] of lumps) {
        const q = 1 - ((nx - lx) ** 2 + (ny - ly) ** 2) / (lr * lr);
        if (q > 0) d += q * lh;
      }
      const jag = Math.sin(x * 0.31 + y * 0.17) * Math.sin(y * 0.23 - x * 0.11) * 0.05;
      d += jag;
      if (d <= 0) continue;
      const hgt = Math.min(1, Math.sqrt(d) * 0.85);
      const o = (y * W + x) * 4;
      let col = mix(0x5c6066, 0x84888c, Math.min(1, hgt + jag * 3));
      if (Math.abs(Math.sin(x * 0.12 + y * 0.05 + seed)) < 0.06) col = 0x9a948a;
      if (mossy && hgt > 0.5) {
        const edge = -0.05 + 0.25 * Math.sin(nx * 4 + seed) + 0.12 * Math.sin(nx * 11 + ny * 7);
        if (ny < edge) {
          const speck = hash01(x, y, seed);
          col = mix(mix(0x2f6a40, 0x5a9a48, speck), col, Math.max(0, Math.min(1, (ny - edge + 0.12) / 0.12)));
        }
      }
      A.data[o] = (col >> 16) & 255;
      A.data[o + 1] = (col >> 8) & 255;
      A.data[o + 2] = col & 255;
      A.data[o + 3] = 255;
      Hh.data[o] = Hh.data[o + 1] = Hh.data[o + 2] = Math.round(hgt * 255);
    }
  lc.a.putImageData(A, 0, 0);
  lc.hc.putImageData(Hh, 0, 0);
  const canvas = lc.bake({ bump: 3, ambient: 0.4, ao: 1.4, outline: 0.6, outlineWidth: 1.6, shadow: { dx: 10, dy: 12, blur: 5, alpha: 0.45 }, spec: 0.12, shininess: 12 });
  return { canvas, ax: 0.5, ay: 0.55, scale: 0.21 };
}

/* ------------------------------------------------------ ground scatter */

export function grassTuft(seed: number, col: number): Sprite2 {
  const rng = new Rng(seed);
  const W = 70;
  const lc = new LitCanvas(W, W);
  for (let k = 0; k < 18; k++) {
    const a = -Math.PI / 2 + rng.range(-1.3, 1.3);
    const len = rng.range(14, 28);
    const bx = W / 2 + rng.range(-6, 6), by = W / 2 + 10 + rng.range(-3, 3);
    const c0 = vary(col, rng, 0.15);
    strokeBoth(lc, (c) => {
      c.moveTo(bx, by);
      c.quadraticCurveTo(bx + Math.cos(a) * len * 0.5 + rng.range(-4, 4), by + Math.sin(a) * len * 0.5, bx + Math.cos(a) * len, by + Math.sin(a) * len);
    }, rgb(c0), hstr(rng.range(0.5, 0.9)), rng.range(1.6, 2.6));
  }
  const canvas = lc.bake({ bump: 1.2, ambient: 0.55, outline: 0.45, outlineWidth: 1, shadow: { dx: 3, dy: 4, blur: 2, alpha: 0.3 }, wrap: 0.4 });
  return { canvas, ax: 0.5, ay: 0.65, scale: 0.22 };
}

export function flowers(seed: number, petal: number): Sprite2 {
  const rng = new Rng(seed);
  const W = 80;
  const lc = new LitCanvas(W, W);
  for (let k = 0; k < 6; k++) drawLeaf(lc, W / 2, W / 2, rng.range(12, 18), 5, rng.next() * TAU, vary(0x3a7a3a, rng, 0.1), 0.3, 0.5);
  for (let k = 0; k < 5; k++) {
    const x = W / 2 + rng.range(-16, 16), y = W / 2 + rng.range(-16, 16);
    for (let p = 0; p < 5; p++) drawLeaf(lc, x, y, 6, 3.2, (p / 5) * TAU, vary(petal, rng, 0.1), 0.6, 0.75);
    lc.both((c) => c.arc(x, y, 2, 0, TAU), '#ffe27a', 0.9);
  }
  const canvas = lc.bake({ bump: 1.4, ambient: 0.55, outline: 0.4, outlineWidth: 1, shadow: { dx: 3, dy: 4, blur: 2, alpha: 0.3 }, wrap: 0.3 });
  return { canvas, ax: 0.5, ay: 0.5, scale: 0.2 };
}

export function mushrooms(seed: number, cap: number): Sprite2 {
  const rng = new Rng(seed);
  const W = 80;
  const lc = new LitCanvas(W, W);
  const n = 3 + rng.int(0, 3);
  const pts = Array.from({ length: n }, () => [W / 2 + rng.range(-16, 16), W / 2 + rng.range(-14, 14), rng.range(5, 10)]).sort((a, b) => a[1] - b[1]);
  for (const [x, y, r] of pts) {
    lc.both((c) => c.arc(x, y, r, 0, TAU), rgb(vary(cap, rng, 0.1)), lc.dome(x, y, r, 0.9, 0.5));
    for (let k = 0; k < 4; k++) {
      const a = rng.next() * TAU;
      lc.both((c) => c.arc(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, r * 0.15, 0, TAU), '#f2efe0', 0.95);
    }
  }
  const canvas = lc.bake({ bump: 2, ambient: 0.5, outline: 0.55, outlineWidth: 1.2, shadow: { dx: 3, dy: 4, blur: 2, alpha: 0.35 }, spec: 0.3, shininess: 20 });
  return { canvas, ax: 0.5, ay: 0.5, scale: 0.19 };
}

export function fallenLog(seed: number): Sprite2 {
  const rng = new Rng(seed);
  const W = 220, H = 90;
  const lc = new LitCanvas(W, H);
  const bark = 0x5a4632;
  const ang = rng.range(-0.25, 0.25);
  const cx = W / 2, cy = H / 2;
  const L = 88, R = 16;
  const path = (c: Ctx) => {
    c.save();
    c.translate(cx, cy);
    c.rotate(ang);
    c.roundRect(-L, -R, L * 2, R * 2, R);
    c.restore();
  };
  const hg = lc.hc.createLinearGradient(cx + Math.sin(ang) * R, cy - Math.cos(ang) * R, cx - Math.sin(ang) * R, cy + Math.cos(ang) * R);
  hg.addColorStop(0, hstr(0.3));
  hg.addColorStop(0.45, hstr(0.75));
  hg.addColorStop(1, hstr(0.3));
  lc.both(path, rgb(bark), hg);
  lc.a.save();
  lc.a.beginPath();
  path(lc.a);
  lc.a.clip();
  lc.a.translate(cx, cy);
  lc.a.rotate(ang);
  for (let k = 0; k < 16; k++) {
    lc.a.strokeStyle = rng.chance(0.5) ? rgb(scale(bark, 0.65)) : rgb(scale(bark, 1.3));
    lc.a.lineWidth = rng.range(1, 2);
    const y = rng.range(-R, R);
    lc.a.beginPath();
    lc.a.moveTo(-L, y);
    lc.a.quadraticCurveTo(0, y + rng.range(-3, 3), L, y);
    lc.a.stroke();
  }
  for (let k = 0; k < 14; k++) {
    lc.a.fillStyle = 'rgba(70,140,80,0.7)';
    lc.a.beginPath();
    lc.a.arc(rng.range(-L, L), rng.range(-R, -R * 0.2), rng.range(2, 6), 0, TAU);
    lc.a.fill();
  }
  lc.a.restore();
  // Cut end rings.
  const ex = cx + Math.cos(ang) * (L - 6), ey = cy + Math.sin(ang) * (L - 6);
  lc.both((c) => c.ellipse(ex, ey, 6, R - 2, ang, 0, TAU), '#b08a5a', 0.7);
  for (let k = 0; k < 3; k++) {
    lc.a.strokeStyle = '#8a6a44';
    lc.a.lineWidth = 1;
    lc.a.beginPath();
    lc.a.ellipse(ex, ey, 4 - k, R - 4 - k * 4, ang, 0, TAU);
    lc.a.stroke();
  }
  const canvas = lc.bake({ bump: 2, ambient: 0.45, outline: 0.55, outlineWidth: 1.4, shadow: { dx: 6, dy: 8, blur: 3, alpha: 0.4 } });
  return { canvas, ax: 0.5, ay: 0.5, scale: 0.24 };
}

export function pebbles(seed: number): Sprite2 {
  const rng = new Rng(seed);
  const W = 80;
  const lc = new LitCanvas(W, W);
  for (let k = 0; k < 6; k++) {
    const x = W / 2 + rng.range(-20, 20), y = W / 2 + rng.range(-16, 16), r = rng.range(4, 9);
    lc.both((c) => c.ellipse(x, y, r, r * 0.75, rng.next(), 0, TAU), rgb(vary(0x7a7a78, rng, 0.15)), lc.dome(x, y, r, 0.9, 0.4));
  }
  const canvas = lc.bake({ bump: 2.2, ambient: 0.45, outline: 0.55, outlineWidth: 1.1, shadow: { dx: 3, dy: 4, blur: 2, alpha: 0.35 } });
  return { canvas, ax: 0.5, ay: 0.5, scale: 0.18 };
}

/* ------------------------------------------------------------- bundles */

export interface Flora {
  trees: Sprite2[];
  giant: Sprite2;
  ferns: Sprite2[];
  spirals: Sprite2[];
  boulders: Sprite2[];
  decorFloor: Sprite2[];
  decorMoss: Sprite2[];
  logs: Sprite2[];
}

export function makeFlora(): Flora {
  const trees: Sprite2[] = [];
  for (let v = 0; v < 12; v++) {
    const pal = TREE_PALETTES[v % TREE_PALETTES.length];
    trees.push(v % 4 === 3 ? palmTree(800 + v, pal) : broadleafTree(700 + v, pal));
  }
  const fernCols = [0x3f8a3c, 0x2f7a62, 0x5a4a92, 0x6d8a32, 0x3a7a8a, 0x4a9a4a];
  return {
    trees,
    giant: giantTree(4242),
    ferns: fernCols.map((c, k) => fern(900 + k, c, 0.9 + (k % 3) * 0.1)),
    spirals: [0xd0603a, 0xb05ab8, 0x3ab0b8, 0xe0803a].map((c, k) => spiralPlant(1000 + k, c)),
    boulders: [0, 1, 2, 3, 4].map((k) => boulder(1100 + k, k % 2 === 0)),
    decorFloor: [
      grassTuft(1200, 0x4f8a34), grassTuft(1201, 0x6a8a3a), grassTuft(1202, 0x3a7a5a),
      flowers(1210, 0xe05aa0), flowers(1211, 0x6a8aff), flowers(1212, 0xf0a040),
      mushrooms(1220, 0x8a5ac0), mushrooms(1221, 0xc0603a), pebbles(1230), pebbles(1231),
    ],
    decorMoss: [grassTuft(1240, 0x3a9a6a), mushrooms(1241, 0x3ab0b8), flowers(1242, 0xb06aff), grassTuft(1243, 0x2f8a5a)],
    logs: [fallenLog(1300), fallenLog(1301)],
  };
}

/** Canvas copies for the dev preview page. */
export function floraDebug(f: Flora): Record<string, HTMLCanvasElement[]> {
  const show = (s: Sprite2[]) => s.map((x) => x.canvas);
  return {
    trees: show(f.trees),
    giant: [f.giant.canvas],
    ferns: show([...f.ferns, ...f.spirals]),
    rocks: show(f.boulders),
    decor: show([...f.decorFloor, ...f.decorMoss, ...f.logs]),
  };
}

function hash01(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

void mk;
