/** Lit character, creature and aircraft art. */
import { Rng } from '../game/rng';
import { LitCanvas, rgb, scale, type Ctx } from './paint';

const TAU = Math.PI * 2;

function hs(v: number): string {
  const g = Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${g},${g},${g})`;
}

function capsule(lc: LitCanvas, x1: number, y1: number, x2: number, y2: number, r: number, col: number, h: number): void {
  for (const [c, s, w] of [[lc.a, rgb(col), r * 2], [lc.hc, hs(h - 0.08), r * 2], [lc.hc, hs(h), r]] as [Ctx, string, number][]) {
    c.save();
    c.strokeStyle = s;
    c.lineWidth = w;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
    c.restore();
  }
}

function ellipse(lc: LitCanvas, x: number, y: number, rx: number, ry: number, col: number | string, top: number, base: number, rot = 0): void {
  lc.both((c) => c.ellipse(x, y, rx, ry, rot, 0, TAU), typeof col === 'number' ? rgb(col) : col, lc.dome(x, y, Math.max(rx, ry), top, base));
}

/* -------------------------------------------------------------- humans */

export interface PawnLook {
  skin: number;
  hair: number;
  hairStyle: number;
  uniform: number;
  trim: number;
}

/** RimWorld-style colonist seen from the front, with optional exopack mask. */
export function humanCanvas(look: PawnLook, masked: boolean): HTMLCanvasElement {
  const W = 120, H = 150;
  const lc = new LitCanvas(W, H);
  const cx = W / 2;
  const u = look.uniform;
  // Boots.
  ellipse(lc, cx - 14, H - 18, 11, 7, 0x2a2622, 0.4, 0.25);
  ellipse(lc, cx + 14, H - 18, 11, 7, 0x2a2622, 0.4, 0.25);
  // Arms behind the torso edges.
  capsule(lc, cx - 32, 70, cx - 36, 112, 8, scale(u, 0.85), 0.55);
  capsule(lc, cx + 32, 70, cx + 36, 112, 8, scale(u, 0.85), 0.55);
  ellipse(lc, cx - 36, 116, 7, 7, look.skin, 0.6, 0.45);
  ellipse(lc, cx + 36, 116, 7, 7, look.skin, 0.6, 0.45);
  // Torso.
  const torso = (c: Ctx) => {
    c.moveTo(cx - 26, H - 22);
    c.bezierCurveTo(cx - 34, 100, cx - 34, 70, cx - 20, 60);
    c.lineTo(cx + 20, 60);
    c.bezierCurveTo(cx + 34, 70, cx + 34, 100, cx + 26, H - 22);
    c.quadraticCurveTo(cx, H - 14, cx - 26, H - 22);
  };
  lc.both(torso, rgb(u), lc.dome(cx, 95, 38, 0.72, 0.4));
  // Jacket details: zip, trim, belt, chest rig, patch.
  lc.a.save();
  lc.a.beginPath();
  torso(lc.a);
  lc.a.clip();
  lc.a.fillStyle = rgb(look.trim);
  lc.a.fillRect(cx - 34, 60, 68, 8);
  lc.a.fillStyle = 'rgba(0,0,0,0.3)';
  lc.a.fillRect(cx - 1, 66, 2, 50);
  lc.a.fillStyle = '#3a3128';
  lc.a.fillRect(cx - 34, 112, 68, 7);
  lc.a.fillStyle = '#c9a24a';
  lc.a.fillRect(cx - 4, 112, 8, 7);
  lc.a.strokeStyle = 'rgba(30,30,30,0.7)';
  lc.a.lineWidth = 4;
  lc.a.beginPath();
  lc.a.moveTo(cx - 22, 64);
  lc.a.lineTo(cx + 16, 110);
  lc.a.moveTo(cx + 22, 64);
  lc.a.lineTo(cx - 16, 110);
  lc.a.stroke();
  lc.a.fillStyle = rgb(scale(look.trim, 1.2));
  lc.a.fillRect(cx + 10, 76, 12, 8);
  // Fabric folds.
  lc.a.strokeStyle = 'rgba(0,0,0,0.18)';
  lc.a.lineWidth = 1.5;
  for (const dx of [-18, 18]) {
    lc.a.beginPath();
    lc.a.moveTo(cx + dx, 90);
    lc.a.quadraticCurveTo(cx + dx * 0.8, 105, cx + dx * 1.1, 125);
    lc.a.stroke();
  }
  lc.a.restore();
  if (masked) {
    // Exopack unit on the chest with a hose to the mask.
    lc.both((c) => c.roundRect(cx - 12, 76, 24, 18, 4), '#4a5158', 0.8);
    lc.both((c) => c.arc(cx - 6, 85, 3, 0, TAU), '#7fe0ff', 0.85);
    lc.both((c) => c.arc(cx + 6, 85, 3, 0, TAU), '#6fff9a', 0.85);
  }
  // Neck and head.
  ellipse(lc, cx, 58, 9, 6, scale(look.skin, 0.85), 0.6, 0.5);
  ellipse(lc, cx, 36, 27, 28, look.skin, 0.98, 0.6);
  // Ears.
  ellipse(lc, cx - 26, 38, 5, 7, scale(look.skin, 0.9), 0.7, 0.55);
  ellipse(lc, cx + 26, 38, 5, 7, scale(look.skin, 0.9), 0.7, 0.55);
  // Eyes and brows.
  for (const dx of [-10, 10]) {
    lc.a.fillStyle = '#1c1a1a';
    lc.a.beginPath();
    lc.a.ellipse(cx + dx, 36, 2.6, 3.4, 0, 0, TAU);
    lc.a.fill();
    lc.a.strokeStyle = rgb(scale(look.hair, 0.8));
    lc.a.lineWidth = 2;
    lc.a.beginPath();
    lc.a.moveTo(cx + dx - 5, 29);
    lc.a.lineTo(cx + dx + 5, 28);
    lc.a.stroke();
  }
  // Hair.
  const hair = look.hair;
  const hairPath = (c: Ctx) => {
    switch (look.hairStyle) {
      case 0: // short crop
        c.arc(cx, 32, 28, Math.PI * 1.02, Math.PI * 1.98);
        c.quadraticCurveTo(cx, 18, cx - 28, 30);
        break;
      case 1: // side part, longer
        c.arc(cx, 33, 29, Math.PI * 0.9, Math.PI * 2.08);
        c.quadraticCurveTo(cx + 6, 16, cx - 22, 34);
        c.lineTo(cx - 29, 46);
        break;
      case 2: // bun
        c.arc(cx, 32, 28, Math.PI * 1.02, Math.PI * 1.98);
        c.quadraticCurveTo(cx, 18, cx - 28, 30);
        c.moveTo(cx + 12, 6);
        c.arc(cx, 6, 12, 0, TAU);
        break;
      default: // long
        c.arc(cx, 34, 30, Math.PI * 0.8, Math.PI * 2.2);
        c.lineTo(cx + 30, 66);
        c.quadraticCurveTo(cx + 22, 50, cx + 18, 30);
        c.quadraticCurveTo(cx, 20, cx - 18, 30);
        c.quadraticCurveTo(cx - 22, 50, cx - 30, 66);
        c.closePath();
    }
  };
  lc.both(hairPath, rgb(hair), lc.dome(cx, 24, 30, 1, 0.7));
  lc.a.save();
  lc.a.beginPath();
  hairPath(lc.a);
  lc.a.clip();
  lc.a.strokeStyle = rgb(scale(hair, 1.35));
  lc.a.lineWidth = 1.2;
  for (let k = 0; k < 14; k++) {
    const x = cx - 26 + k * 4;
    lc.a.beginPath();
    lc.a.moveTo(x, 6);
    lc.a.quadraticCurveTo(x + 4, 20, x - 2, 40);
    lc.a.stroke();
  }
  lc.a.restore();
  if (masked) {
    // Clear visor over nose and mouth, filter canisters, head strap.
    lc.a.strokeStyle = '#25292d';
    lc.a.lineWidth = 2.5;
    lc.a.beginPath();
    lc.a.moveTo(cx - 27, 40);
    lc.a.lineTo(cx + 27, 40);
    lc.a.stroke();
    const visor = (c: Ctx) => c.ellipse(cx, 50, 19, 12, 0, 0, TAU);
    lc.both(visor, 'rgba(140,220,240,0.85)', 1);
    lc.specFill(visor, 1);
    lc.a.strokeStyle = '#1f2327';
    lc.a.lineWidth = 3;
    lc.a.beginPath();
    visor(lc.a);
    lc.a.stroke();
    for (const dx of [-21, 21]) {
      ellipse(lc, cx + dx, 54, 6, 8, 0x5d656c, 1, 0.8);
      lc.a.fillStyle = '#2a2f33';
      lc.a.fillRect(cx + dx - 4, 52, 8, 2);
    }
    lc.a.strokeStyle = '#2a2f34';
    lc.a.lineWidth = 3;
    lc.a.beginPath();
    lc.a.moveTo(cx + 22, 61);
    lc.a.quadraticCurveTo(cx + 30, 72, cx + 10, 80);
    lc.a.stroke();
  } else {
    lc.a.strokeStyle = 'rgba(80,40,30,0.6)';
    lc.a.lineWidth = 2;
    lc.a.beginPath();
    lc.a.moveTo(cx - 6, 50);
    lc.a.quadraticCurveTo(cx, 53, cx + 6, 50);
    lc.a.stroke();
  }
  return lc.bake({ bump: 1.8, ambient: 0.55, ao: 0.8, spec: 0.5, shininess: 30, outline: 0.7, outlineWidth: 2.4, shadow: { dx: 4, dy: 6, blur: 3, alpha: 0.35 } });
}

/* --------------------------------------------------------------- Na'vi */

export function naviCanvas(seed: number, warrior: boolean): HTMLCanvasElement {
  const rng = new Rng(seed);
  const W = 120, H = 196;
  const lc = new LitCanvas(W, H);
  const cx = W / 2;
  const skin = [0x3d7ab8, 0x4a86c4, 0x356fa8, 0x4a7fb0][seed % 4];
  // Legs.
  capsule(lc, cx - 10, 130, cx - 13, H - 16, 7, skin, 0.55);
  capsule(lc, cx + 10, 130, cx + 13, H - 16, 7, skin, 0.55);
  // Tail.
  capsule(lc, cx + 8, 132, cx + 30, H - 12, 3.5, scale(skin, 0.85), 0.4);
  // Long arms.
  capsule(lc, cx - 22, 68, cx - 28, 132, 6, skin, 0.6);
  capsule(lc, cx + 22, 68, cx + 28, 132, 6, skin, 0.6);
  // Slender torso.
  const torso = (c: Ctx) => {
    c.moveTo(cx - 18, 138);
    c.bezierCurveTo(cx - 24, 110, cx - 26, 76, cx - 15, 62);
    c.lineTo(cx + 15, 62);
    c.bezierCurveTo(cx + 26, 76, cx + 24, 110, cx + 18, 138);
    c.closePath();
  };
  lc.both(torso, rgb(skin), lc.dome(cx, 100, 30, 0.75, 0.45));
  // Bioluminescent stripes and markings.
  lc.a.save();
  lc.a.beginPath();
  torso(lc.a);
  lc.a.clip();
  lc.a.strokeStyle = rgb(scale(skin, 0.6));
  lc.a.lineWidth = 2.5;
  for (let k = 0; k < 6; k++) {
    const y = 72 + k * 11;
    lc.a.beginPath();
    lc.a.moveTo(cx - 24, y + rng.range(-2, 2));
    lc.a.quadraticCurveTo(cx - 10, y + 5, cx - 4, y + rng.range(-2, 2));
    lc.a.moveTo(cx + 24, y + rng.range(-2, 2));
    lc.a.quadraticCurveTo(cx + 10, y + 5, cx + 4, y + rng.range(-2, 2));
    lc.a.stroke();
  }
  for (let k = 0; k < 10; k++) {
    lc.a.fillStyle = 'rgba(190,240,255,0.8)';
    lc.a.beginPath();
    lc.a.arc(cx + rng.range(-16, 16), 70 + rng.range(0, 60), 1.3, 0, TAU);
    lc.a.fill();
  }
  lc.a.restore();
  // Loincloth and beaded necklace.
  lc.both((c) => {
    c.moveTo(cx - 18, 126);
    c.lineTo(cx + 18, 126);
    c.lineTo(cx + 8, 150);
    c.lineTo(cx - 8, 150);
    c.closePath();
  }, '#8a5a34', 0.62);
  for (let k = 0; k < 9; k++) {
    const a = Math.PI * (0.15 + (k / 8) * 0.7);
    lc.both((c) => c.arc(cx + Math.cos(a) * 15, 62 + Math.sin(a) * 9, 2.4, 0, TAU), ['#e0d080', '#c04a3a', '#3ab0b8'][k % 3], 0.85);
  }
  // Head: narrow, big eyes, pointed ears.
  ellipse(lc, cx, 58, 7, 6, scale(skin, 0.9), 0.6, 0.5);
  for (const s of [-1, 1])
    lc.both((c) => {
      c.moveTo(cx + s * 16, 30);
      c.lineTo(cx + s * 30, 16);
      c.lineTo(cx + s * 18, 40);
      c.closePath();
    }, rgb(scale(skin, 0.9)), 0.75);
  ellipse(lc, cx, 36, 18, 23, skin, 0.98, 0.6);
  for (const dx of [-8, 8]) {
    lc.a.fillStyle = '#f0d040';
    lc.a.beginPath();
    lc.a.ellipse(cx + dx, 35, 4.6, 3.6, 0, 0, TAU);
    lc.a.fill();
    lc.a.fillStyle = '#141414';
    lc.a.beginPath();
    lc.a.arc(cx + dx, 35, 1.6, 0, TAU);
    lc.a.fill();
  }
  lc.a.fillStyle = 'rgba(200,245,255,0.8)';
  for (let k = 0; k < 6; k++) {
    lc.a.beginPath();
    lc.a.arc(cx + rng.range(-12, 12), 22 + rng.range(0, 8), 1.1, 0, TAU);
    lc.a.fill();
  }
  // Hair: black with a long braid (queue) down the back.
  lc.both((c) => {
    c.arc(cx, 30, 19, Math.PI * 1.05, Math.PI * 1.95);
    c.quadraticCurveTo(cx, 16, cx - 19, 28);
  }, '#141418', lc.dome(cx, 22, 20, 1, 0.75));
  capsule(lc, cx - 4, 20, cx - 34, 96, 4, 0x1a1a20, 0.7);
  for (let k = 0; k < 8; k++) {
    const t = k / 8;
    lc.a.fillStyle = k % 2 ? '#c04a3a' : '#e0d080';
    lc.a.beginPath();
    lc.a.arc(cx - 4 - 30 * t, 20 + 76 * t, 2, 0, TAU);
    lc.a.fill();
  }
  if (warrior) {
    // Bow across the back and a quiver.
    lc.a.strokeStyle = '#6a4424';
    lc.a.lineWidth = 3.5;
    lc.a.beginPath();
    lc.a.arc(cx + 40, 92, 52, Math.PI * 0.72, Math.PI * 1.28);
    lc.a.stroke();
    lc.a.strokeStyle = '#d8d0b0';
    lc.a.lineWidth = 1;
    lc.a.beginPath();
    lc.a.moveTo(cx + 40 + Math.cos(Math.PI * 0.72) * 52, 92 + Math.sin(Math.PI * 0.72) * 52);
    lc.a.lineTo(cx + 40 + Math.cos(Math.PI * 1.28) * 52, 92 + Math.sin(Math.PI * 1.28) * 52);
    lc.a.stroke();
  }
  return lc.bake({ bump: 1.8, ambient: 0.55, ao: 0.8, outline: 0.65, outlineWidth: 2.2, shadow: { dx: 5, dy: 7, blur: 3, alpha: 0.35 } });
}

/* ------------------------------------------------------------- animals */

function legs6(lc: LitCanvas, _cx: number, cy: number, xs: number[], spread: number, len: number, r: number, col: number): void {
  for (const lx of xs)
    for (const s of [-1, 1]) {
      const kx = lx + 6, ky = cy + s * spread;
      capsule(lc, lx, cy + s * spread * 0.35, kx, ky, r, col, 0.4);
      capsule(lc, kx, ky, lx - 6, cy + s * (spread + len), r * 0.8, scale(col, 0.85), 0.32);
    }
}

/** Thanator, facing +x: black armoured hexapod with a red sensory crest. */
export function thanatorCanvas(dead: boolean): HTMLCanvasElement {
  const W = 260, H = 170;
  const lc = new LitCanvas(W, H);
  const cx = W / 2 - 6, cy = H / 2;
  const body = dead ? 0x1e2024 : 0x1b1e24;
  legs6(lc, cx, cy, [cx - 40, cx - 2, cx + 34], 20, 26, 7, 0x14161a);
  // Tail.
  for (let k = 0; k < 9; k++) {
    const t = k / 9;
    ellipse(lc, cx - 70 - t * 50, cy + Math.sin(t * 3) * 10, 11 - t * 7, 10 - t * 6, body, 0.55 - t * 0.2, 0.3);
  }
  // Body with armoured back plates.
  ellipse(lc, cx, cy, 72, 30, body, 0.78, 0.38);
  for (let k = 0; k < 6; k++) {
    const x = cx - 50 + k * 19;
    ellipse(lc, x, cy, 11, 22 - Math.abs(k - 2.5) * 2, 0x2a2e35, 0.92, 0.7);
    lc.a.strokeStyle = dead ? '#5a2a1a' : '#d0452a';
    lc.a.lineWidth = 3;
    lc.a.beginPath();
    lc.a.moveTo(x + 9, cy - 22);
    lc.a.quadraticCurveTo(x + 14, cy, x + 9, cy + 22);
    lc.a.stroke();
  }
  // Head and crest fan.
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const a = s * (0.6 + k * 0.22);
      lc.both((c) => {
        c.save();
        c.translate(cx + 74, cy);
        c.rotate(a);
        c.moveTo(-6, 0);
        c.lineTo(-44, -5);
        c.lineTo(-48, 0);
        c.lineTo(-44, 5);
        c.closePath();
        c.restore();
      }, dead ? '#4a2a22' : k % 2 ? '#c0482e' : '#e06a3a', 0.85);
    }
  }
  ellipse(lc, cx + 82, cy, 24, 17, 0x23262c, 0.95, 0.6);
  // Jaws and eyes.
  lc.both((c) => c.moveTo(cx + 100, cy - 8), '#000', 0);
  lc.a.fillStyle = dead ? '#333' : '#7fe0ff';
  for (const s of [-1, 1]) {
    lc.a.beginPath();
    lc.a.ellipse(cx + 92, cy + s * 8, 3.2, 2.4, 0, 0, TAU);
    lc.a.fill();
  }
  lc.a.fillStyle = '#e8e4d8';
  for (let k = 0; k < 5; k++) {
    lc.a.beginPath();
    lc.a.moveTo(cx + 100 + k * 1.5, cy - 7 + k * 3.5);
    lc.a.lineTo(cx + 108, cy - 5 + k * 3.5);
    lc.a.lineTo(cx + 100 + k * 1.5, cy - 4 + k * 3.5);
    lc.a.fill();
  }
  return lc.bake({ bump: 2.6, ambient: 0.48, ao: 1, spec: 0.55, shininess: 24, outline: 0.7, outlineWidth: 2.4, shadow: { dx: 8, dy: 12, blur: 5, alpha: 0.42 } });
}

/** Viperwolf: lean six-legged pack hunter, facing +x. */
export function viperwolfCanvas(dead: boolean): HTMLCanvasElement {
  const W = 190, H = 110;
  const lc = new LitCanvas(W, H);
  const cx = W / 2 - 8, cy = H / 2;
  const fur = dead ? 0x2e2a34 : 0x3a3446;
  legs6(lc, cx, cy, [cx - 30, cx - 4, cx + 22], 12, 20, 4.5, 0x24212c);
  capsule(lc, cx - 46, cy, cx - 82, cy + 10, 4, fur, 0.4);
  ellipse(lc, cx, cy, 46, 15, fur, 0.75, 0.4);
  // Iridescent sheen stripes.
  lc.a.strokeStyle = dead ? 'rgba(80,80,100,0.5)' : 'rgba(120,150,220,0.55)';
  lc.a.lineWidth = 2;
  for (let k = 0; k < 6; k++) {
    lc.a.beginPath();
    lc.a.moveTo(cx - 34 + k * 12, cy - 13);
    lc.a.lineTo(cx - 30 + k * 12, cy + 13);
    lc.a.stroke();
  }
  // Long snout.
  lc.both((c) => {
    c.moveTo(cx + 40, cy - 10);
    c.quadraticCurveTo(cx + 70, cy - 8, cx + 84, cy);
    c.quadraticCurveTo(cx + 70, cy + 8, cx + 40, cy + 10);
    c.closePath();
  }, rgb(scale(fur, 1.1)), 0.8);
  lc.a.fillStyle = dead ? '#444' : '#a0f0ff';
  for (const s of [-1, 1]) {
    lc.a.beginPath();
    lc.a.ellipse(cx + 52, cy + s * 6, 2.4, 1.6, 0, 0, TAU);
    lc.a.fill();
  }
  lc.a.fillStyle = '#e8e4d8';
  for (let k = 0; k < 4; k++) lc.a.fillRect(cx + 62 + k * 5, cy - 1, 2, 3);
  return lc.bake({ bump: 2.2, ambient: 0.5, ao: 0.9, spec: 0.45, shininess: 20, outline: 0.7, outlineWidth: 2, shadow: { dx: 6, dy: 8, blur: 4, alpha: 0.4 } });
}

/** Hammerhead: massive armoured herbivore with a wide hammer-shaped skull, facing +x. */
export function hammerheadCanvas(dead: boolean): HTMLCanvasElement {
  const W = 260, H = 190;
  const lc = new LitCanvas(W, H);
  const cx = W / 2 - 14, cy = H / 2;
  const hide = dead ? 0x4a4a50 : 0x5a6270;
  legs6(lc, cx, cy, [cx - 44, cx - 6, cx + 30], 30, 22, 10, 0x3a3e46);
  ellipse(lc, cx - 70, cy, 14, 10, hide, 0.5, 0.3);
  ellipse(lc, cx, cy, 70, 44, hide, 0.82, 0.4);
  // Back plates with orange markings.
  for (let k = 0; k < 4; k++) {
    const x = cx - 42 + k * 24;
    ellipse(lc, x, cy, 13, 30 - Math.abs(k - 1.5) * 5, 0x6e7684, 0.95, 0.7);
    lc.a.fillStyle = dead ? 'rgba(120,80,40,0.5)' : 'rgba(230,120,50,0.8)';
    lc.a.beginPath();
    lc.a.ellipse(x + 2, cy, 4, 12, 0, 0, TAU);
    lc.a.fill();
  }
  // Hammer skull.
  lc.both((c) => {
    c.moveTo(cx + 62, cy - 14);
    c.lineTo(cx + 80, cy - 48);
    c.quadraticCurveTo(cx + 98, cy - 54, cx + 104, cy - 40);
    c.lineTo(cx + 98, cy);
    c.lineTo(cx + 104, cy + 40);
    c.quadraticCurveTo(cx + 98, cy + 54, cx + 80, cy + 48);
    c.lineTo(cx + 62, cy + 14);
    c.closePath();
  }, dead ? '#5a5050' : '#7a7068', 0.9);
  lc.a.fillStyle = dead ? '#333' : '#ffd04a';
  for (const s of [-1, 1]) {
    lc.a.beginPath();
    lc.a.arc(cx + 92, cy + s * 38, 3, 0, TAU);
    lc.a.fill();
  }
  return lc.bake({ bump: 2.6, ambient: 0.48, ao: 1.1, spec: 0.2, outline: 0.7, outlineWidth: 2.4, shadow: { dx: 10, dy: 14, blur: 6, alpha: 0.42 } });
}

/* ------------------------------------------------------------ aircraft */

/** Samson tiltrotor (without rotors), facing +x. */
export function samsonCanvas(shadow: boolean): HTMLCanvasElement {
  const W = 480, H = 400;
  const lc = new LitCanvas(W, H);
  const body = 0x6a7058;
  const hull = (c: Ctx) => {
    c.moveTo(W * 0.92, H / 2);
    c.bezierCurveTo(W * 0.9, H * 0.36, W * 0.72, H * 0.37, W * 0.6, H * 0.38);
    c.lineTo(W * 0.22, H * 0.44);
    c.lineTo(W * 0.06, H * 0.47);
    c.lineTo(W * 0.06, H * 0.53);
    c.lineTo(W * 0.22, H * 0.56);
    c.lineTo(W * 0.6, H * 0.62);
    c.bezierCurveTo(W * 0.72, H * 0.63, W * 0.9, H * 0.64, W * 0.92, H / 2);
  };
  // Wing to the nacelles.
  lc.both((c) => c.roundRect(W * 0.44, H * 0.12, W * 0.12, H * 0.76, 8), rgb(scale(body, 0.92)), 0.55);
  for (const y of [H * 0.14, H * 0.86]) {
    lc.both((c) => c.arc(W * 0.5, y, H * 0.13, 0, TAU), '#4b5043', lc.dome(W * 0.5, y, H * 0.13, 0.75, 0.55));
    lc.both((c) => c.arc(W * 0.5, y, H * 0.09, 0, TAU), '#2a2d28', 0.5);
  }
  // Tail fins.
  lc.both((c) => {
    c.moveTo(W * 0.12, H * 0.5);
    c.lineTo(W * 0.02, H * 0.3);
    c.lineTo(W * 0.12, H * 0.33);
    c.lineTo(W * 0.18, H * 0.5);
    c.lineTo(W * 0.12, H * 0.67);
    c.lineTo(W * 0.02, H * 0.7);
    c.closePath();
  }, rgb(scale(body, 0.88)), 0.6);
  lc.both(hull, rgb(body), lc.dome(W * 0.55, H / 2, W * 0.4, 0.9, 0.55));
  if (!shadow) {
    // Panel lines, door, insignia, hazard and gun pods.
    lc.a.strokeStyle = 'rgba(0,0,0,0.3)';
    lc.a.lineWidth = 1.5;
    for (const x of [0.3, 0.4, 0.62, 0.7]) {
      lc.a.beginPath();
      lc.a.moveTo(W * x, H * 0.4);
      lc.a.lineTo(W * x, H * 0.6);
      lc.a.stroke();
    }
    lc.a.strokeRect(W * 0.33, H * 0.42, W * 0.12, H * 0.16);
    lc.a.fillStyle = '#e0b330';
    lc.a.fillRect(W * 0.24, H * 0.47, W * 0.05, H * 0.06);
    lc.a.fillStyle = 'rgba(230,230,220,0.85)';
    lc.a.font = 'bold 16px sans-serif';
    lc.a.fillText('B-07', W * 0.64, H * 0.53);
    for (const y of [H * 0.36, H * 0.64]) lc.both((c) => c.roundRect(W * 0.66, y - 7, W * 0.14, 14, 6), '#3a3d38', 0.7);
    const glass = (c: Ctx) => c.ellipse(W * 0.82, H / 2, W * 0.07, H * 0.075, 0, 0, TAU);
    lc.both(glass, '#8fc8dc', 0.95);
    lc.specFill(glass, 1);
  }
  const canvas = lc.bake({ bump: 2, ambient: 0.5, ao: 0.8, spec: 0.8, shininess: 40, outline: shadow ? 0 : 0.6, outlineWidth: 2.4, shadow: null });
  if (shadow) {
    const ctx = canvas.getContext('2d')!;
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(0, 0, W, H);
  }
  return canvas;
}

/** Spinning rotor disc. */
export function rotorCanvas(): HTMLCanvasElement {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(S / 2, S / 2, 6, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(25,25,25,0.55)');
  g.addColorStop(0.8, 'rgba(25,25,25,0.18)');
  g.addColorStop(1, 'rgba(25,25,25,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S / 2, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(15,15,15,0.75)';
  ctx.lineCap = 'round';
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(S / 2, S / 2);
    ctx.lineTo(S / 2 + Math.cos(a) * S * 0.47, S / 2 + Math.sin(a) * S * 0.47);
    ctx.stroke();
  }
  ctx.fillStyle = '#3a3d38';
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, 8, 0, TAU);
  ctx.fill();
  return c;
}

/** Valkyrie supply shuttle, facing +x. */
export function valkyrieCanvas(shadow: boolean): HTMLCanvasElement {
  const W = 640, H = 480;
  const lc = new LitCanvas(W, H);
  const hull = (c: Ctx) => {
    c.moveTo(W * 0.95, H / 2);
    c.lineTo(W * 0.55, H * 0.36);
    c.lineTo(W * 0.18, H * 0.06);
    c.lineTo(W * 0.08, H * 0.08);
    c.lineTo(W * 0.14, H * 0.4);
    c.lineTo(W * 0.05, H * 0.44);
    c.lineTo(W * 0.05, H * 0.56);
    c.lineTo(W * 0.14, H * 0.6);
    c.lineTo(W * 0.08, H * 0.92);
    c.lineTo(W * 0.18, H * 0.94);
    c.lineTo(W * 0.55, H * 0.64);
    c.closePath();
  };
  lc.both(hull, '#c4c8cc', lc.dome(W * 0.5, H / 2, W * 0.45, 0.8, 0.45));
  if (!shadow) {
    lc.both((c) => {
      c.moveTo(W * 0.9, H / 2);
      c.lineTo(W * 0.45, H * 0.42);
      c.lineTo(W * 0.12, H * 0.46);
      c.lineTo(W * 0.12, H * 0.54);
      c.lineTo(W * 0.45, H * 0.58);
      c.closePath();
    }, '#8d9399', 0.92);
    lc.a.strokeStyle = 'rgba(0,0,0,0.25)';
    lc.a.lineWidth = 1.5;
    for (let k = 1; k < 8; k++) {
      lc.a.beginPath();
      lc.a.moveTo(W * (0.15 + k * 0.08), H * 0.3);
      lc.a.lineTo(W * (0.15 + k * 0.08), H * 0.7);
      lc.a.stroke();
    }
    const glass = (c: Ctx) => c.ellipse(W * 0.84, H / 2, W * 0.05, H * 0.04, 0, 0, TAU);
    lc.both(glass, '#2b3a4a', 1);
    lc.specFill(glass, 1);
    lc.a.fillStyle = '#d06a2e';
    lc.a.fillRect(W * 0.3, H * 0.2, W * 0.08, H * 0.03);
    lc.a.fillRect(W * 0.3, H * 0.77, W * 0.08, H * 0.03);
    for (const y of [H * 0.46, H * 0.54]) lc.both((c) => c.arc(W * 0.06, y, 9, 0, TAU), '#ffb060', 0.7);
  }
  const canvas = lc.bake({ bump: 1.6, ambient: 0.55, ao: 0.6, spec: 0.7, shininess: 40, outline: shadow ? 0 : 0.55, outlineWidth: 2.4, shadow: null });
  if (shadow) {
    const ctx = canvas.getContext('2d')!;
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(0, 0, W, H);
  }
  return canvas;
}
