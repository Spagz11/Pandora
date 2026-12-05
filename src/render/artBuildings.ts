/** Lit, detailed building art drawn at BPX pixels per tile. */
import { Rng } from '../game/rng';
import { LitCanvas, mix, rgb, scale, vary, type Ctx } from './paint';

export const BPX = 96;
const TAU = Math.PI * 2;

/* ----------------------------------------------------------- helpers */

function hs(v: number): string {
  const g = Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${g},${g},${g})`;
}

function rr(c: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  c.roundRect(x, y, w, h, r);
}

/** Raised box with a bevelled top: height rises from `h0` at the edge to `h1` inside. */
function box(lc: LitCanvas, x: number, y: number, w: number, h: number, col: number | string, h0: number, h1: number, r = 4, bevel = 4): void {
  const fill = typeof col === 'number' ? rgb(col) : col;
  lc.both((c) => rr(c, x, y, w, h, r), fill, h0);
  lc.hc.beginPath();
  rr(lc.hc, x + bevel, y + bevel, w - bevel * 2, h - bevel * 2, Math.max(0, r - 1));
  lc.hc.fillStyle = hs(h1);
  lc.hc.fill();
}

function rivet(lc: LitCanvas, x: number, y: number, r: number, h: number): void {
  lc.both((c) => c.arc(x, y, r, 0, TAU), '#9aa1a8', lc.dome(x, y, r, h + 0.08, h));
  lc.specFill((c) => c.arc(x, y, r, 0, TAU), 0.6);
}

/** Metal deck plating with seams, rivets, tread lines and grime. */
function deck(lc: LitCanvas, rng: Rng, x: number, y: number, w: number, h: number, col: number, h0: number, plate = 48): void {
  lc.both((c) => c.rect(x, y, w, h), rgb(col), h0);
  for (let py = y; py < y + h - 1; py += plate)
    for (let px = x; px < x + w - 1; px += plate) {
      const pw = Math.min(plate, x + w - px), ph = Math.min(plate, y + h - py);
      const pc = vary(col, rng, 0.05);
      lc.a.fillStyle = rgb(pc);
      lc.a.fillRect(px + 1, py + 1, pw - 2, ph - 2);
      // Seams.
      lc.hc.fillStyle = hs(h0 - 0.06);
      lc.hc.fillRect(px, py, pw, 1.5);
      lc.hc.fillRect(px, py, 1.5, ph);
      lc.a.fillStyle = 'rgba(0,0,0,0.35)';
      lc.a.fillRect(px, py, pw, 1.2);
      lc.a.fillRect(px, py, 1.2, ph);
      // Tread pattern.
      lc.a.strokeStyle = 'rgba(255,255,255,0.05)';
      lc.a.lineWidth = 1;
      for (let k = 6; k < pw + ph; k += 9) {
        lc.a.beginPath();
        lc.a.moveTo(px + Math.min(k, pw), py + Math.max(0, k - pw));
        lc.a.lineTo(px + Math.max(0, k - ph), py + Math.min(k, ph));
        lc.a.stroke();
      }
      for (const [rx, ry] of [[4, 4], [pw - 4, 4], [4, ph - 4], [pw - 4, ph - 4]]) rivet(lc, px + rx, py + ry, 1.6, h0);
    }
  grime(lc, rng, x, y, w, h, 14);
}

function grime(lc: LitCanvas, rng: Rng, x: number, y: number, w: number, h: number, n: number): void {
  for (let k = 0; k < n; k++) {
    const gx = x + rng.next() * w, gy = y + rng.next() * h, r = rng.range(4, 14);
    const g = lc.a.createRadialGradient(gx, gy, 0, gx, gy, r);
    g.addColorStop(0, `rgba(30,24,18,${rng.range(0.08, 0.2)})`);
    g.addColorStop(1, 'rgba(30,24,18,0)');
    lc.a.fillStyle = g;
    lc.a.fillRect(gx - r, gy - r, r * 2, r * 2);
  }
}

function hazard(lc: LitCanvas, x: number, y: number, w: number, h: number, hgt: number): void {
  lc.both((c) => c.rect(x, y, w, h), '#e0b330', hgt);
  lc.a.save();
  lc.a.beginPath();
  lc.a.rect(x, y, w, h);
  lc.a.clip();
  lc.a.strokeStyle = '#1d1d1d';
  lc.a.lineWidth = 4;
  for (let i = -h; i < w + h; i += 11) {
    lc.a.beginPath();
    lc.a.moveTo(x + i, y + h);
    lc.a.lineTo(x + i + h, y);
    lc.a.stroke();
  }
  lc.a.restore();
}

function pipe(lc: LitCanvas, pts: [number, number][], w: number, col: number, h: number): void {
  for (const [c, s, wd] of [
    [lc.a, rgb(scale(col, 0.7)), w],
    [lc.hc, hs(h - 0.06), w],
    [lc.a, rgb(col), w * 0.55],
    [lc.hc, hs(h + 0.05), w * 0.45],
  ] as [Ctx, string, number][]) {
    c.save();
    c.strokeStyle = s;
    c.lineWidth = wd;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) c.lineTo(p[0], p[1]);
    c.stroke();
    c.restore();
  }
  lc.specFill((c) => {
    c.save();
    c.lineWidth = w * 0.3;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) c.lineTo(p[0], p[1]);
    c.restore();
  }, 0);
}

function fan(lc: LitCanvas, x: number, y: number, r: number, h: number): void {
  lc.both((c) => c.arc(x, y, r, 0, TAU), '#2a2f33', h - 0.15);
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU;
    lc.both((c) => {
      c.save();
      c.translate(x, y);
      c.rotate(a);
      c.moveTo(r * 0.18, -2);
      c.quadraticCurveTo(r * 0.6, -r * 0.35, r * 0.88, -r * 0.1);
      c.lineTo(r * 0.88, r * 0.12);
      c.quadraticCurveTo(r * 0.55, r * 0.05, r * 0.18, 3);
      c.restore();
    }, '#76828a', h - 0.05);
  }
  lc.both((c) => c.arc(x, y, r * 0.2, 0, TAU), '#4a5258', lc.dome(x, y, r * 0.2, h + 0.05, h - 0.05));
  // Grille.
  lc.a.strokeStyle = 'rgba(200,210,215,0.55)';
  lc.a.lineWidth = 1.2;
  for (let k = 1; k <= 3; k++) {
    lc.a.beginPath();
    lc.a.arc(x, y, (r * k) / 3.2, 0, TAU);
    lc.a.stroke();
  }
  lc.a.strokeStyle = '#1a1d20';
  lc.a.lineWidth = 2;
  lc.a.beginPath();
  lc.a.arc(x, y, r, 0, TAU);
  lc.a.stroke();
}

function light(lc: LitCanvas, x: number, y: number, r: number, col: string): void {
  lc.both((c) => c.arc(x, y, r, 0, TAU), col, 0.8);
  lc.specFill((c) => c.arc(x, y, r, 0, TAU), 0.9);
}

/** Module shell: thick bevelled wall, deck floor inside, windows, and an airlock door on the south wall. */
function shell(lc: LitCanvas, rng: Rng, W: number, H: number, floor: number, wallCol = 0x59626b): { ix: number; iy: number; iw: number; ih: number } {
  const m = 6;
  const t = 13;
  box(lc, m, m, W - m * 2, H - m * 2, wallCol, 0.72, 0.9, 10, 5);
  deck(lc, rng, m + t, m + t, W - (m + t) * 2, H - (m + t) * 2, floor, 0.3, 48);
  // Wall panel lines and windows.
  lc.a.strokeStyle = 'rgba(0,0,0,0.3)';
  lc.a.lineWidth = 1.2;
  for (let x = m + 30; x < W - m - 20; x += 32) {
    lc.a.beginPath();
    lc.a.moveTo(x, m);
    lc.a.lineTo(x, m + t);
    lc.a.moveTo(x, H - m - t);
    lc.a.lineTo(x, H - m);
    lc.a.stroke();
  }
  for (let x = m + 22; x < W - m - 40; x += 64) {
    lc.both((c) => rr(c, x, m + 3, 22, 6, 2), '#7fc8e0', 0.85);
    lc.specFill((c) => rr(c, x, m + 3, 22, 6, 2), 1);
  }
  // Exterior pipes along the north wall.
  pipe(lc, [[m + 12, m - 1], [W - m - 12, m - 1]], 4, 0x8a929a, 0.92);
  // Airlock door (south).
  const dw = 34;
  box(lc, W / 2 - dw / 2 - 4, H - m - t - 2, dw + 8, t + 6, 0x40464c, 0.75, 0.8, 2, 2);
  hazard(lc, W / 2 - dw / 2, H - m - t + 1, dw, 6, 0.82);
  lc.both((c) => c.rect(W / 2 - dw / 2, H - m - 6, dw, 4), '#2d3236', 0.7);
  light(lc, W / 2 - dw / 2 - 6, H - m - 5, 2.2, '#6fff9a');
  // Corner posts.
  for (const [x, y] of [[m + 4, m + 4], [W - m - 4, m + 4], [m + 4, H - m - 4], [W - m - 4, H - m - 4]]) rivet(lc, x, y, 3.5, 0.92);
  grime(lc, rng, m, m, W - m * 2, H - m * 2, 10);
  return { ix: m + t, iy: m + t, iw: W - (m + t) * 2, ih: H - (m + t) * 2 };
}

function bed(lc: LitCanvas, rng: Rng, x: number, y: number, w: number, h: number, blanket: number): void {
  box(lc, x, y, w, h, 0x3a3f44, 0.42, 0.46, 3, 2);
  box(lc, x + 3, y + 3, w - 6, h - 6, blanket, 0.5, 0.56, 3, 2);
  // Blanket folds.
  lc.a.strokeStyle = rgb(scale(blanket, 0.75));
  lc.a.lineWidth = 1.2;
  for (let k = 0; k < 3; k++) {
    const yy = y + h * 0.45 + k * 7 + rng.range(-1, 1);
    lc.a.beginPath();
    lc.a.moveTo(x + 5, yy);
    lc.a.quadraticCurveTo(x + w / 2, yy + 3, x + w - 5, yy - 1);
    lc.a.stroke();
  }
  // Pillow.
  box(lc, x + 5, y + 5, w - 10, h * 0.22, 0xe8e6dc, 0.56, 0.62, 4, 3);
}

function crate(lc: LitCanvas, rng: Rng, x: number, y: number, s: number, col: number, h: number): void {
  box(lc, x, y, s, s, col, h - 0.05, h, 2, 3);
  lc.a.strokeStyle = rgb(scale(col, 0.6));
  lc.a.lineWidth = 1.5;
  lc.a.strokeRect(x + 3, y + 3, s - 6, s - 6);
  lc.a.beginPath();
  lc.a.moveTo(x + 3, y + 3);
  lc.a.lineTo(x + s - 3, y + s - 3);
  lc.a.stroke();
  lc.a.fillStyle = rgb(scale(col, 1.3));
  lc.a.fillRect(x + s * 0.3, y + s * 0.42, s * 0.4, s * 0.16);
  void rng;
}

function console2(lc: LitCanvas, x: number, y: number, w: number, h: number, screen: string): void {
  box(lc, x, y, w, h, 0x3d444a, 0.5, 0.56, 3, 2);
  lc.both((c) => rr(c, x + 3, y + 3, w - 6, h * 0.55, 2), screen, 0.57);
  lc.specFill((c) => rr(c, x + 3, y + 3, w - 6, h * 0.55, 2), 0.8);
  for (let k = 0; k < 4; k++) light(lc, x + 5 + k * ((w - 10) / 3), y + h - 5, 1.4, ['#ff6a4a', '#6fff9a', '#ffd25a', '#6ad0ff'][k]);
}

function plant(lc: LitCanvas, rng: Rng, x: number, y: number, r: number, col: number, h: number): void {
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU + rng.range(-0.3, 0.3);
    const len = r * rng.range(0.8, 1.1);
    const c0 = vary(col, rng, 0.12);
    lc.both((c) => {
      c.save();
      c.translate(x, y);
      c.rotate(a);
      c.moveTo(0, 0);
      c.bezierCurveTo(len * 0.3, -len * 0.35, len * 0.8, -len * 0.25, len, 0);
      c.bezierCurveTo(len * 0.8, len * 0.25, len * 0.3, len * 0.35, 0, 0);
      c.restore();
    }, rgb(c0), lc.dome(x, y, r, h + 0.12, h));
  }
}

/* -------------------------------------------------------- buildings */

type Painter = (lc: LitCanvas, rng: Rng, W: number, H: number) => void;

const PAINTERS: Record<string, Painter> = {
  pad(lc, rng, W, H) {
    box(lc, 4, 4, W - 8, H - 8, 0x5a5e62, 0.3, 0.36, 8, 6);
    deck(lc, rng, 12, 12, W - 24, H - 24, 0x63676b, 0.34, 96);
    // Landing circle and H.
    lc.a.strokeStyle = '#e8b93a';
    lc.a.lineWidth = 9;
    lc.a.beginPath();
    lc.a.arc(W / 2, H / 2, W * 0.31, 0, TAU);
    lc.a.stroke();
    lc.a.strokeStyle = 'rgba(255,255,255,0.7)';
    lc.a.lineWidth = 3;
    lc.a.setLineDash([16, 10]);
    lc.a.beginPath();
    lc.a.arc(W / 2, H / 2, W * 0.38, 0, TAU);
    lc.a.stroke();
    lc.a.setLineDash([]);
    lc.a.fillStyle = '#e8b93a';
    const hx = W / 2, hy = H / 2, s = W * 0.13;
    lc.a.fillRect(hx - s, hy - s * 1.2, s * 0.45, s * 2.4);
    lc.a.fillRect(hx + s * 0.55, hy - s * 1.2, s * 0.45, s * 2.4);
    lc.a.fillRect(hx - s, hy - s * 0.22, s * 2, s * 0.44);
    // Scorch marks.
    const g = lc.a.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.3);
    g.addColorStop(0, 'rgba(20,16,12,0.35)');
    g.addColorStop(1, 'rgba(20,16,12,0)');
    lc.a.fillStyle = g;
    lc.a.fillRect(0, 0, W, H);
    for (const [x, y] of [[20, 20], [W - 20, 20], [20, H - 20], [W - 20, H - 20], [W / 2, 14], [W / 2, H - 14], [14, H / 2], [W - 14, H / 2]]) light(lc, x, y, 4, '#ffd65a');
    // Supply crates stacked in a corner.
    const cols = [0x6b6f3a, 0x5d6a72, 0x7a5a3a];
    for (let k = 0; k < 6; k++) crate(lc, rng, W - 78 + (k % 3) * 22, 22 + Math.floor(k / 3) * 22, 20, cols[k % 3], 0.6);
    crate(lc, rng, W - 70, 28, 18, 0x6b6f3a, 0.75);
  },
  habitat(lc, rng, W, H) {
    const i = shell(lc, rng, W, H, 0x8f9498);
    // Bunks along the north wall.
    const blankets = [0x3f6fa3, 0x8a4a3a, 0x4a7a4a, 0x6a5a8a];
    for (let k = 0; k < 4; k++) bed(lc, rng, i.ix + 6 + k * ((i.iw - 12) / 4), i.iy + 6, (i.iw - 12) / 4 - 6, 64, blankets[k]);
    // Footlockers.
    for (let k = 0; k < 4; k++) box(lc, i.ix + 12 + k * ((i.iw - 12) / 4), i.iy + 74, 26, 12, 0x5a6470, 0.42, 0.46, 2, 2);
    // Table with chairs and a mug.
    box(lc, W / 2 - 34, i.iy + i.ih - 72, 68, 40, 0x7a6248, 0.46, 0.5, 4, 3);
    lc.a.strokeStyle = 'rgba(0,0,0,0.2)';
    for (let k = 0; k < 6; k++) {
      lc.a.beginPath();
      lc.a.moveTo(W / 2 - 32, i.iy + i.ih - 70 + k * 7);
      lc.a.lineTo(W / 2 + 32, i.iy + i.ih - 70 + k * 7);
      lc.a.stroke();
    }
    for (const dx of [-48, 40]) box(lc, W / 2 + dx, i.iy + i.ih - 64, 14, 22, 0x4a5056, 0.42, 0.45, 3, 2);
    lc.both((c) => c.arc(W / 2 + 10, i.iy + i.ih - 56, 4, 0, TAU), '#e0e0e0', lc.dome(W / 2 + 10, i.iy + i.ih - 56, 4, 0.58, 0.52));
    // Lockers on the side walls.
    for (const x of [i.ix + 2, i.ix + i.iw - 18]) {
      box(lc, x, i.iy + 100, 16, 54, 0x55606a, 0.55, 0.6, 2, 2);
      lc.a.fillStyle = 'rgba(0,0,0,0.35)';
      lc.a.fillRect(x + 7, i.iy + 104, 1.5, 46);
    }
    console2(lc, i.ix + i.iw - 56, i.iy + i.ih - 30, 40, 22, '#3a8aa0');
  },
  hydroponics(lc, rng, W, H) {
    const i = shell(lc, rng, W, H, 0x7c8a86, 0x56656a);
    for (let r = 0; r < 3; r++) {
      const y = i.iy + 10 + r * ((i.ih - 20) / 3);
      const th = (i.ih - 20) / 3 - 14;
      box(lc, i.ix + 8, y, i.iw - 16, th, 0x3a4248, 0.42, 0.46, 3, 2);
      lc.both((c) => c.rect(i.ix + 12, y + 4, i.iw - 24, th - 8), '#3a2c20', 0.44);
      for (let k = 0; k < 7; k++) plant(lc, rng, i.ix + 22 + k * ((i.iw - 44) / 6), y + th / 2, th * 0.48, [0x4f9a3c, 0x3a8a5a, 0x6aa040][k % 3], 0.5);
      // Grow-lamp strip.
      lc.a.fillStyle = 'rgba(210,140,255,0.25)';
      lc.a.fillRect(i.ix + 8, y - 3, i.iw - 16, 3);
    }
    pipe(lc, [[i.ix + 3, i.iy + 6], [i.ix + 3, i.iy + i.ih - 6]], 4, 0x6a9ab0, 0.6);
  },
  workshop(lc, rng, W, H) {
    const i = shell(lc, rng, W, H, 0x8e8c84);
    box(lc, i.ix + 6, i.iy + 6, i.iw - 12, 34, 0x6a5440, 0.48, 0.52, 3, 3);
    for (let k = 0; k < 9; k++) {
      const x = i.ix + 16 + k * ((i.iw - 32) / 8);
      const col = [0xc9c9c9, 0xd06a2e, 0x4d8ac0][k % 3];
      box(lc, x - 5, i.iy + 14, 10, 14 + (k % 2) * 6, col, 0.55, 0.6, 2, 1);
    }
    // Lathe and press.
    box(lc, i.ix + 10, i.iy + 52, 60, 34, 0x4f5a62, 0.5, 0.6, 4, 3);
    lc.both((c) => c.arc(i.ix + 30, i.iy + 69, 10, 0, TAU), '#7a868e', lc.dome(i.ix + 30, i.iy + 69, 10, 0.7, 0.6));
    box(lc, i.ix + i.iw - 70, i.iy + 52, 58, 34, 0x5a5048, 0.5, 0.58, 4, 3);
    lc.both((c) => c.arc(W / 2, i.iy + 72, 12, 0, TAU), '#3c4146', 0.5);
    lc.a.strokeStyle = '#d06a2e';
    lc.a.lineWidth = 3;
    lc.a.beginPath();
    lc.a.arc(W / 2, i.iy + 72, 12, 0, TAU);
    lc.a.stroke();
    crate(lc, rng, i.ix + 4, i.iy + i.ih - 28, 24, 0x6b6f3a, 0.5);
    crate(lc, rng, i.ix + i.iw - 28, i.iy + i.ih - 28, 24, 0x5d6a72, 0.5);
    // Filter canisters ready.
    for (let k = 0; k < 5; k++) lc.both((c) => c.arc(i.ix + 50 + k * 12, i.iy + i.ih - 14, 5, 0, TAU), '#b0bcc4', lc.dome(i.ix + 50 + k * 12, i.iy + i.ih - 14, 5, 0.62, 0.5));
  },
  medbay(lc, rng, W, H) {
    const i = shell(lc, rng, W, H, 0xb8c0c4, 0x6a7680);
    for (let k = 0; k < 2; k++) {
      const x = i.ix + 14 + k * (i.iw / 2);
      bed(lc, rng, x, i.iy + 10, i.iw / 2 - 28, 74, 0xd8dee2);
      console2(lc, x + i.iw / 2 - 26, i.iy + 14, 14, 30, '#3ad0a0');
    }
    // Red cross on the floor and a surgery light.
    lc.a.fillStyle = 'rgba(200,40,40,0.85)';
    lc.a.fillRect(W / 2 - 22, i.iy + i.ih - 54, 44, 14);
    lc.a.fillRect(W / 2 - 7, i.iy + i.ih - 69, 14, 44);
    box(lc, i.ix + 6, i.iy + i.ih - 30, 70, 22, 0xe0e4e6, 0.48, 0.52, 3, 2);
    for (let k = 0; k < 5; k++) lc.both((c) => c.arc(i.ix + 14 + k * 12, i.iy + i.ih - 19, 4, 0, TAU), ['#e05050', '#50a0e0', '#e0c050'][k % 3], 0.56);
  },
  scrubber(lc, rng, W, H) {
    box(lc, 8, 8, W - 16, H - 16, 0x5c6f77, 0.62, 0.78, 8, 6);
    grime(lc, rng, 8, 8, W - 16, H - 16, 6);
    fan(lc, W * 0.32, H * 0.34, 25, 0.78);
    fan(lc, W * 0.68, H * 0.34, 25, 0.78);
    fan(lc, W * 0.5, H * 0.72, 25, 0.78);
    pipe(lc, [[12, H - 20], [W * 0.25, H - 20], [W * 0.25, H - 4]], 6, 0x8a9aa2, 0.85);
    light(lc, W - 20, H - 18, 3, '#7fe0ff');
    hazard(lc, 14, 12, 30, 6, 0.8);
  },
  generator(lc, rng, W, H) {
    box(lc, 8, 8, W - 16, H - 16, 0x6a6a5c, 0.6, 0.72, 8, 6);
    hazard(lc, 14, 14, W - 28, 9, 0.75);
    box(lc, 18, 30, W - 70, H - 50, 0x3e3e36, 0.7, 0.78, 4, 3);
    for (let k = 0; k < 7; k++) box(lc, 22, 36 + k * 12, W - 78, 6, 0x5a5a4e, 0.8, 0.82, 2, 1);
    // Exhaust stack.
    lc.both((c) => c.arc(W - 34, 46, 16, 0, TAU), '#4a4a44', lc.dome(W - 34, 46, 16, 0.98, 0.8));
    lc.both((c) => c.arc(W - 34, 46, 9, 0, TAU), '#141414', 0.7);
    pipe(lc, [[W - 34, 64], [W - 34, H - 24], [W - 60, H - 24]], 6, 0x8a7a5a, 0.85);
    light(lc, W - 26, H - 18, 3, '#ff9a3a');
    grime(lc, rng, 8, 8, W - 16, H - 16, 10);
  },
  solar(lc, rng, W, H) {
    box(lc, 6, 6, W - 12, H - 12, 0xb8bcc0, 0.5, 0.55, 3, 3);
    lc.both((c) => c.rect(12, 12, W - 24, H - 24), '#16284a', 0.58);
    const cells = 6;
    for (let y = 0; y < cells; y++)
      for (let x = 0; x < cells; x++) {
        const cw = (W - 24) / cells;
        lc.a.fillStyle = rgb(vary(0x1d3460, rng, 0.08));
        lc.a.fillRect(13 + x * cw, 13 + y * cw, cw - 2, cw - 2);
        lc.a.strokeStyle = 'rgba(140,170,220,0.35)';
        lc.a.lineWidth = 0.8;
        lc.a.beginPath();
        lc.a.moveTo(13 + x * cw + cw / 2, 13 + y * cw);
        lc.a.lineTo(13 + x * cw + cw / 2, 13 + y * cw + cw - 2);
        lc.a.stroke();
      }
    lc.specFill((c) => c.rect(12, 12, W - 24, H - 24), 1);
    lc.hc.fillStyle = 'rgba(0,0,0,0)';
  },
  battery(lc, rng, W, H) {
    box(lc, 8, 8, W - 16, H - 16, 0x4f5a52, 0.62, 0.72, 5, 4);
    for (let k = 0; k < 4; k++) {
      box(lc, 16, 16 + k * 16, W - 32, 11, 0x2b322d, 0.74, 0.76, 2, 1);
      light(lc, W - 22, 21 + k * 16, 2.4, '#5fe07a');
    }
    hazard(lc, 14, H - 18, W - 28, 6, 0.75);
    void rng;
  },
  storage(lc, rng, W, H) {
    box(lc, 6, 6, W - 12, H - 12, 0x6d5a40, 0.28, 0.32, 3, 3);
    lc.a.strokeStyle = 'rgba(0,0,0,0.25)';
    lc.a.lineWidth = 2;
    for (let y = 14; y < H - 8; y += 12) {
      lc.a.beginPath();
      lc.a.moveTo(8, y);
      lc.a.lineTo(W - 8, y);
      lc.a.stroke();
    }
    const cols = [0x6b6f3a, 0x5d6a72, 0x7a4f35, 0xd0a040];
    crate(lc, rng, 16, 16, 44, cols[0], 0.62);
    crate(lc, rng, 70, 20, 40, cols[1], 0.58);
    crate(lc, rng, 22, 70, 40, cols[2], 0.6);
    crate(lc, rng, 104, 92, 50, cols[0], 0.66);
    crate(lc, rng, 74, 70, 26, cols[3], 0.72);
    // Fuel drums.
    for (const [x, y] of [[136, 30], [150, 54], [128, 58]]) {
      lc.both((c) => c.arc(x, y, 11, 0, TAU), '#a04030', lc.dome(x, y, 11, 0.7, 0.55));
      lc.a.strokeStyle = 'rgba(0,0,0,0.4)';
      lc.a.beginPath();
      lc.a.arc(x, y, 7, 0, TAU);
      lc.a.stroke();
    }
  },
  floodlight(lc, rng, W, H) {
    lc.both((c) => c.arc(W / 2, H / 2, 24, 0, TAU), '#3a3f45', lc.dome(W / 2, H / 2, 24, 0.7, 0.45));
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + 0.5;
      pipe(lc, [[W / 2, H / 2], [W / 2 + Math.cos(a) * 36, H / 2 + Math.sin(a) * 36]], 4, 0x5a6068, 0.4);
    }
    lc.both((c) => c.arc(W / 2, H / 2, 14, 0, TAU), '#f6f1cc', lc.dome(W / 2, H / 2, 14, 0.95, 0.8));
    lc.specFill((c) => c.arc(W / 2, H / 2, 14, 0, TAU), 1);
    void rng;
  },
  fence(lc, rng, W, H) {
    for (const [x1, y1, x2, y2] of [[0, H / 2, W, H / 2], [W / 2, 0, W / 2, H]]) {
      pipe(lc, [[x1, y1 - 4], [x2, y2 - 4]], 4, 0x6b5638, 0.45);
      lc.a.strokeStyle = '#a8aeb4';
      lc.a.lineWidth = 1.4;
      lc.a.beginPath();
      lc.a.moveTo(x1 + (y1 === y2 ? 0 : -6), y1 + (y1 === y2 ? -10 : 0));
      lc.a.lineTo(x2 + (y1 === y2 ? 0 : -6), y2 + (y1 === y2 ? -10 : 0));
      lc.a.stroke();
    }
    box(lc, W / 2 - 11, H / 2 - 11, 22, 22, 0x6b5638, 0.7, 0.8, 3, 3);
    void rng;
  },
  helipad(lc, rng, W, H) {
    const cx = W / 2, cy = H / 2, R = W * 0.47;
    lc.both((c) => c.arc(cx, cy, R, 0, TAU), '#4f5457', 0.3);
    lc.hc.beginPath();
    lc.hc.arc(cx, cy, R - 6, 0, TAU);
    lc.hc.fillStyle = hs(0.34);
    lc.hc.fill();
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * TAU;
      lc.a.strokeStyle = 'rgba(0,0,0,0.25)';
      lc.a.beginPath();
      lc.a.moveTo(cx, cy);
      lc.a.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      lc.a.stroke();
    }
    grime(lc, rng, cx - R, cy - R, R * 2, R * 2, 10);
    lc.a.strokeStyle = '#ecebe4';
    lc.a.lineWidth = 7;
    lc.a.beginPath();
    lc.a.arc(cx, cy, R * 0.74, 0, TAU);
    lc.a.stroke();
    lc.a.setLineDash([14, 10]);
    lc.a.strokeStyle = '#e8b93a';
    lc.a.lineWidth = 4;
    lc.a.beginPath();
    lc.a.arc(cx, cy, R * 0.88, 0, TAU);
    lc.a.stroke();
    lc.a.setLineDash([]);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      light(lc, cx + Math.cos(a) * R * 0.95, cy + Math.sin(a) * R * 0.95, 3.5, k % 2 ? '#7fe0ff' : '#ffdd66');
    }
    // Radio mast on the rim.
    box(lc, W - 46, 8, 26, 26, 0x2b2f33, 0.7, 0.8, 3, 2);
    pipe(lc, [[W - 33, 21], [W - 33, 2]], 3, 0x9aa3ad, 0.95);
    light(lc, W - 33, 14, 3.5, '#ff4040');
  },
  relay(lc, rng, W, H) {
    lc.both((c) => c.arc(W / 2, H / 2, 30, 0, TAU), '#3a3f45', 0.2);
    for (const [a, b] of [[0, 2], [1, 3], [0, 1], [1, 2], [2, 3], [3, 0]]) {
      const p = (k: number) => [W / 2 + Math.cos((k / 4) * TAU + 0.78) * 26, H / 2 + Math.sin((k / 4) * TAU + 0.78) * 26] as [number, number];
      pipe(lc, [p(a), p(b)], 3, 0x8a939c, 0.55);
    }
    lc.both((c) => c.arc(W / 2, H / 2, 10, 0, TAU), '#4a5258', lc.dome(W / 2, H / 2, 10, 0.95, 0.75));
    light(lc, W / 2, H / 2, 4, '#ff4040');
    // Dish.
    lc.both((c) => c.ellipse(W / 2 + 18, H / 2 - 18, 12, 8, -0.8, 0, TAU), '#d0d6da', lc.dome(W / 2 + 18, H / 2 - 18, 12, 0.98, 0.8));
    void rng;
  },
  turret(lc, rng, W, H) {
    lc.both((c) => c.arc(W / 2, H / 2, 34, 0, TAU), '#4a5048', lc.dome(W / 2, H / 2, 34, 0.55, 0.4));
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU;
      rivet(lc, W / 2 + Math.cos(a) * 28, H / 2 + Math.sin(a) * 28, 2.4, 0.5);
    }
    box(lc, W / 2 - 18, H / 2 - 16, 36, 32, 0x5a6250, 0.7, 0.8, 6, 4);
    hazard(lc, W / 2 - 14, H / 2 + 8, 28, 5, 0.82);
    // Twin barrels pointing north.
    for (const dx of [-7, 7]) box(lc, W / 2 + dx - 3, H / 2 - 40, 6, 28, 0x2a2e30, 0.82, 0.88, 2, 1);
    lc.both((c) => rr(c, W / 2 - 8, H / 2 - 8, 16, 8, 2), '#9fd4e6', 0.85);
    lc.specFill((c) => rr(c, W / 2 - 8, H / 2 - 8, 16, 8, 2), 1);
    void rng;
  },
};

/** Margin around the footprint so drop shadows aren't clipped. */
export const BPAD = 20;

export function paintBuilding(id: string, w: number, h: number): HTMLCanvasElement {
  const W = w * BPX;
  const H = h * BPX;
  const lc = new LitCanvas(W + BPAD * 2, H + BPAD * 2);
  for (const c of [lc.a, lc.hc, lc.sc]) c.translate(BPAD, BPAD);
  const rng = new Rng(id.split('').reduce((s, ch) => s * 31 + ch.charCodeAt(0), 7));
  (PAINTERS[id] ?? PAINTERS.storage)(lc, rng, W, H);
  const metal = !['storage', 'fence', 'pad', 'helipad'].includes(id);
  return lc.bake({
    bump: 2.4, ambient: 0.48, ao: 1.1, spec: metal ? 0.35 : 0.2, shininess: 26, outline: 0.55, outlineWidth: 1.8,
    shadow: id === 'pad' || id === 'helipad' ? { dx: 4, dy: 6, blur: 3, alpha: 0.3 } : { dx: 9, dy: 12, blur: 5, alpha: 0.42 },
  });
}

void mix;
