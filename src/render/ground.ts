/**
 * Ground rendering: seven hand-painted, tileable terrain textures (lit with height maps) blended on the GPU.
 * A tiny map texture holds each tile's terrain type; the shader warps tile edges with noise and blends
 * neighbouring terrains by height, so pebbles poke through moss and shorelines look organic.
 */
import { BufferImageSource, CanvasSource, Mesh, MeshGeometry, Shader, Texture, UniformGroup } from 'pixi.js';
import { TILE } from '../game/constants';
import { Rng } from '../game/rng';
import { T, type World } from '../game/world';
import { fbmTile, LitCanvas, mix, mk, rgb, scale, vary, wrapDraw, type Ctx } from './paint';

const S = 256; // texture size; covers 4x4 tiles
const PAD = 24;

/** Paint a seamless lit texture: draw() receives a context already offset by the padding. */
function tileTexture(seed: number, draw: (lc: LitCanvas, rng: Rng) => void, bake: Parameters<LitCanvas['bake']>[0]): HTMLCanvasElement {
  const lc = new LitCanvas(S + PAD * 2, S + PAD * 2);
  for (const c of [lc.a, lc.hc, lc.sc]) c.translate(PAD, PAD);
  draw(lc, new Rng(seed));
  for (const c of [lc.a, lc.hc, lc.sc]) c.setTransform(1, 0, 0, 1, 0, 0);
  const lit = lc.bake({ outline: 0, shadow: null, ...bake });
  // Crop the centre and store height in alpha (0.55..1) for height-based blending.
  const out = mk(S, S);
  const octx = out.getContext('2d')!;
  octx.drawImage(lit, PAD, PAD, S, S, 0, 0, S, S);
  const hgt = lc.hc.getImageData(PAD, PAD, S, S).data;
  const img = octx.getImageData(0, 0, S, S);
  for (let i = 0; i < S * S; i++) img.data[i * 4 + 3] = 140 + Math.round((hgt[i * 4] / 255) * 115);
  octx.putImageData(img, 0, 0);
  return out;
}

/** Base fill with periodic noise colouring (and matching height). */
function baseFill(lc: LitCanvas, seed: number, c0: number, c1: number, hAmp: number, cells = 4): void {
  const n = fbmTile(seed, S, cells, 5);
  const W = S + PAD * 2;
  const A = lc.a.getImageData(0, 0, W, W);
  const H = lc.hc.getImageData(0, 0, W, W);
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      const v = n(x - PAD + S * 4, y - PAD + S * 4);
      const c = mix(c0, c1, Math.min(1, Math.max(0, (v - 0.3) * 2.2)));
      const o = (y * W + x) * 4;
      A.data[o] = (c >> 16) & 255;
      A.data[o + 1] = (c >> 8) & 255;
      A.data[o + 2] = c & 255;
      A.data[o + 3] = 255;
      const hv = Math.round(v * hAmp * 255);
      H.data[o] = H.data[o + 1] = H.data[o + 2] = hv;
      H.data[o + 3] = 255;
    }
  lc.a.putImageData(A, 0, 0);
  lc.hc.putImageData(H, 0, 0);
}

function leaf(lc: LitCanvas, x: number, y: number, len: number, wid: number, ang: number, col: number, h: number): void {
  wrapDraw(S, x, y, len, (ox, oy) => {
    const cx = x + ox, cy = y + oy;
    const path = (c: Ctx) => {
      c.save();
      c.translate(cx, cy);
      c.rotate(ang);
      c.moveTo(-len / 2, 0);
      c.quadraticCurveTo(0, -wid, len / 2, 0);
      c.quadraticCurveTo(0, wid, -len / 2, 0);
      c.restore();
    };
    lc.both(path, rgb(col), (hc) => {
      const g = hc.createRadialGradient(cx, cy, 0, cx, cy, len / 2);
      g.addColorStop(0, `rgb(${h * 255},${h * 255},${h * 255})`);
      g.addColorStop(1, `rgb(${h * 180},${h * 180},${h * 180})`);
      return g;
    });
    // Midrib.
    lc.a.save();
    lc.a.translate(cx, cy);
    lc.a.rotate(ang);
    lc.a.strokeStyle = rgb(scale(col, 0.7));
    lc.a.lineWidth = 0.8;
    lc.a.beginPath();
    lc.a.moveTo(-len / 2, 0);
    lc.a.lineTo(len / 2, 0);
    lc.a.stroke();
    lc.a.restore();
  });
}

function pebble(lc: LitCanvas, x: number, y: number, r: number, col: number, top: number, base: number, shine = 0): void {
  wrapDraw(S, x, y, r, (ox, oy) => {
    const cx = x + ox, cy = y + oy;
    const ry = r * (0.7 + ((x * 13 + y * 7) % 10) / 33);
    const path = (c: Ctx) => c.ellipse(cx, cy, r, ry, (x + y) % 3, 0, Math.PI * 2);
    lc.both(path, rgb(col), lc.dome(cx, cy, r, top, base));
    if (shine) lc.specFill(path, shine);
  });
}

function blade(lc: LitCanvas, x: number, y: number, len: number, ang: number, col: number, w = 1.4): void {
  wrapDraw(S, x, y, len, (ox, oy) => {
    const ex = x + ox + Math.cos(ang) * len;
    const ey = y + oy + Math.sin(ang) * len;
    const mx = x + ox + Math.cos(ang + 0.3) * len * 0.55;
    const my = y + oy + Math.sin(ang + 0.3) * len * 0.55;
    for (const [c, s, wd] of [[lc.a, rgb(col), w], [lc.hc, 'rgb(170,170,170)', w]] as [Ctx, string, number][]) {
      c.strokeStyle = s;
      c.lineWidth = wd;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(x + ox, y + oy);
      c.quadraticCurveTo(mx, my, ex, ey);
      c.stroke();
    }
  });
}

function twig(lc: LitCanvas, rng: Rng, x: number, y: number): void {
  const len = rng.range(10, 26);
  const ang = rng.next() * Math.PI * 2;
  const bend = rng.range(-0.5, 0.5);
  wrapDraw(S, x, y, len, (ox, oy) => {
    for (const [c, s, wd] of [[lc.a, '#2c2116', 2.2], [lc.hc, 'rgb(140,140,140)', 2.2]] as [Ctx, string, number][]) {
      c.strokeStyle = s;
      c.lineWidth = wd;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(x + ox, y + oy);
      c.quadraticCurveTo(x + ox + Math.cos(ang + bend) * len * 0.5, y + oy + Math.sin(ang + bend) * len * 0.5, x + ox + Math.cos(ang) * len, y + oy + Math.sin(ang) * len);
      c.stroke();
    }
  });
}

/* ----------------------------------------------------------- terrains */

function paintFloor(): HTMLCanvasElement {
  return tileTexture(11, (lc, rng) => {
    baseFill(lc, 11, 0x2b2419, 0x3a3a22, 0.35);
    // Soil crumbs.
    for (let k = 0; k < 500; k++) pebble(lc, rng.next() * S, rng.next() * S, rng.range(0.6, 1.4), vary(0x3a2e20, rng, 0.2), 0.42, 0.3);
    const leafCols = [0x5d6a2c, 0x6c4a28, 0x355e2a, 0x4b3c6c, 0x7a4026, 0x8a7a34, 0x2f5a46];
    for (let k = 0; k < 26; k++) twig(lc, rng, rng.next() * S, rng.next() * S);
    for (let k = 0; k < 230; k++)
      leaf(lc, rng.next() * S, rng.next() * S, rng.range(8, 19), rng.range(3, 6.5), rng.next() * Math.PI * 2, vary(rng.pick(leafCols), rng, 0.15), rng.range(0.45, 0.62));
    // Sprouting seedlings.
    for (let k = 0; k < 30; k++) {
      const x = rng.next() * S, y = rng.next() * S;
      const col = vary(0x4f8a34, rng, 0.15);
      for (let b = 0; b < 5; b++) blade(lc, x, y, rng.range(4, 9), rng.next() * Math.PI * 2, col);
    }
  }, { bump: 2.2, ambient: 0.5, ao: 1.2 });
}

function paintMoss(): HTMLCanvasElement {
  return tileTexture(22, (lc, rng) => {
    baseFill(lc, 22, 0x163c2e, 0x1f4a33, 0.2);
    const cols = [0x2a6a4a, 0x2f7350, 0x3a7a3c, 0x256452, 0x346a2e];
    // Cushions of moss: many soft domes.
    for (let k = 0; k < 520; k++) {
      const x = rng.next() * S, y = rng.next() * S, r = rng.range(3, 9);
      const col = rgb(vary(rng.pick(cols), rng, 0.12));
      const top = rng.range(0.6, 0.85);
      wrapDraw(S, x, y, r, (ox, oy) => {
        const cx = x + ox, cy = y + oy;
        lc.both((c) => c.arc(cx, cy, r, 0, Math.PI * 2), col, lc.dome(cx, cy, r, top, 0.3));
      });
    }
    // Fuzzy tips.
    for (let k = 0; k < 900; k++) pebble(lc, rng.next() * S, rng.next() * S, rng.range(0.6, 1.4), vary(0x5aa060, rng, 0.2), 0.9, 0.6);
    // Tiny star-shaped sprigs.
    for (let k = 0; k < 40; k++) {
      const x = rng.next() * S, y = rng.next() * S, col = vary(0x64b070, rng, 0.15);
      for (let b = 0; b < 6; b++) blade(lc, x, y, 4, (b / 6) * Math.PI * 2, col, 1.2);
    }
  }, { bump: 3.2, ambient: 0.48, ao: 1.4, wrap: 0.3 });
}

function paintMud(): HTMLCanvasElement {
  return tileTexture(33, (lc, rng) => {
    baseFill(lc, 33, 0x3b2c1f, 0x4e3b28, 0.45, 3);
    // Puddles: low, dark, shiny.
    for (let k = 0; k < 7; k++) {
      const x = rng.next() * S, y = rng.next() * S, r = rng.range(10, 26);
      wrapDraw(S, x, y, r * 1.5, (ox, oy) => {
        const cx = x + ox, cy = y + oy;
        const path = (c: Ctx) => {
          for (let b = 0; b < 4; b++) c.ellipse(cx + Math.cos(b * 1.7) * r * 0.4, cy + Math.sin(b * 2.3) * r * 0.3, r * 0.7, r * 0.45, b, 0, Math.PI * 2);
        };
        lc.both(path, '#2a241e', 0.05);
        lc.specFill(path, 1);
      });
    }
    // Ruts and footprints.
    for (let k = 0; k < 12; k++) {
      const x = rng.next() * S, y = rng.next() * S, rot = rng.next() * Math.PI;
      wrapDraw(S, x, y, 8, (ox, oy) => lc.both((c) => c.ellipse(x + ox, y + oy, 3, 6, rot, 0, Math.PI * 2), '#33271b', 0.12));
    }
    for (let k = 0; k < 60; k++) pebble(lc, rng.next() * S, rng.next() * S, rng.range(1, 3), vary(0x5a5046, rng, 0.2), 0.7, 0.45, 0.4);
    for (let k = 0; k < 30; k++) leaf(lc, rng.next() * S, rng.next() * S, rng.range(6, 11), 3, rng.next() * 6.28, vary(0x4a3a24, rng, 0.2), 0.5);
  }, { bump: 2.4, ambient: 0.5, ao: 1.0, spec: 0.9, shininess: 30 });
}

function paintGravel(): HTMLCanvasElement {
  return tileTexture(44, (lc, rng) => {
    baseFill(lc, 44, 0x6e6858, 0x8a8470, 0.25, 3);
    const cols = [0x9a9686, 0x84806f, 0xa8a090, 0x76705e, 0x8d8472, 0xb0aa9a];
    for (let k = 0; k < 600; k++) pebble(lc, rng.next() * S, rng.next() * S, rng.range(1, 3.2), vary(rng.pick(cols), rng, 0.1), rng.range(0.55, 0.8), 0.32);
    for (let k = 0; k < 26; k++) pebble(lc, rng.next() * S, rng.next() * S, rng.range(4, 8), vary(rng.pick(cols), rng, 0.1), 0.95, 0.35, 0.2);
    // Tyre tracks / scuffs.
    for (let k = 0; k < 3; k++) {
      const y = rng.next() * S;
      lc.a.fillStyle = 'rgba(40,36,30,0.18)';
      lc.a.fillRect(-PAD, y, S + PAD * 2, 7);
      lc.a.fillRect(-PAD, y + 16, S + PAD * 2, 7);
    }
  }, { bump: 2.6, ambient: 0.5, ao: 1.2, spec: 0.15 });
}

function paintRock(): HTMLCanvasElement {
  const lc = new LitCanvas(S + PAD * 2, S + PAD * 2);
  const W = S + PAD * 2;
  const rng = new Rng(55);
  // Voronoi plates with cracks between them.
  const pts: [number, number][] = [];
  for (let k = 0; k < 16; k++) pts.push([rng.next() * S, rng.next() * S]);
  const n = fbmTile(55, S, 4, 5);
  const A = lc.a.getImageData(0, 0, W, W);
  const H = lc.hc.getImageData(0, 0, W, W);
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      const px = (((x - PAD) % S) + S) % S;
      const py = (((y - PAD) % S) + S) % S;
      let d1 = 1e9, d2 = 1e9, id = 0;
      for (let k = 0; k < pts.length; k++)
        for (const ox of [-S, 0, S])
          for (const oy of [-S, 0, S]) {
            const d = Math.hypot(px - pts[k][0] - ox, py - pts[k][1] - oy);
            if (d < d1) {
              d2 = d1;
              d1 = d;
              id = k;
            } else if (d < d2) d2 = d;
          }
      const v = n(px, py);
      const crack = d2 - d1 < 2.2;
      const plate = 0.62 + ((id * 37) % 10) / 45;
      const grain = ((px * 7 + py * 13) % 5) / 60;
      const base = mix(0x4d5156, 0x72767a, v);
      const c = crack ? 0x25272a : scale(mix(base, 0x6a6458, ((id * 53) % 7) / 14), plate + 0.22 + grain);
      const o = (y * W + x) * 4;
      A.data[o] = (c >> 16) & 255;
      A.data[o + 1] = (c >> 8) & 255;
      A.data[o + 2] = c & 255;
      A.data[o + 3] = 255;
      const hv = crack ? 0.05 : Math.min(1, 0.45 + Math.min(1, (d2 - d1) / 10) * 0.25 + v * 0.3);
      H.data[o] = H.data[o + 1] = H.data[o + 2] = Math.round(hv * 255);
      H.data[o + 3] = 255;
    }
  lc.a.putImageData(A, 0, 0);
  lc.hc.putImageData(H, 0, 0);
  lc.a.translate(PAD, PAD);
  lc.hc.translate(PAD, PAD);
  // Lichen.
  for (let k = 0; k < 70; k++) {
    const x = rng.next() * S, y = rng.next() * S, r = rng.range(1.5, 5);
    const lich = rng.chance(0.5) ? 'rgba(150,170,90,0.75)' : 'rgba(190,180,120,0.7)';
    wrapDraw(S, x, y, r, (ox, oy) => {
      lc.a.fillStyle = lich;
      lc.a.beginPath();
      lc.a.arc(x + ox, y + oy, r, 0, Math.PI * 2);
      lc.a.fill();
    });
  }
  lc.a.setTransform(1, 0, 0, 1, 0, 0);
  lc.hc.setTransform(1, 0, 0, 1, 0, 0);
  const lit = lc.bake({ outline: 0, shadow: null, bump: 3, ambient: 0.48, ao: 1.3 });
  const out = mk(S, S);
  const octx = out.getContext('2d')!;
  octx.drawImage(lit, PAD, PAD, S, S, 0, 0, S, S);
  const hgt = lc.hc.getImageData(PAD, PAD, S, S).data;
  const img = octx.getImageData(0, 0, S, S);
  for (let i = 0; i < S * S; i++) img.data[i * 4 + 3] = 140 + Math.round((hgt[i * 4] / 255) * 115);
  octx.putImageData(img, 0, 0);
  return out;
}

function paintWater(deep: boolean): HTMLCanvasElement {
  return tileTexture(deep ? 77 : 66, (lc, rng) => {
    baseFill(lc, deep ? 77 : 66, deep ? 0x123c55 : 0x2a6f6f, deep ? 0x1b5470 : 0x3a8a82, 0.15, 3);
    if (!deep) {
      // Sandy bottom and pebbles seen through the water.
      for (let k = 0; k < 160; k++) pebble(lc, rng.next() * S, rng.next() * S, rng.range(1.5, 4.5), vary(0x5a8a7a, rng, 0.2), 0.3, 0.2);
      for (let k = 0; k < 12; k++) leaf(lc, rng.next() * S, rng.next() * S, 9, 3.5, rng.next() * 6.28, 0x3f6a3a, 0.25);
    }
    // Ripples: soft wave crests.
    const n = fbmTile(deep ? 88 : 99, S, 6, 3);
    const W = S + PAD * 2;
    const H = lc.hc.getImageData(0, 0, W, W);
    for (let y = 0; y < W; y++)
      for (let x = 0; x < W; x++) {
        const v = n(x - PAD + S * 4, y - PAD + S * 4);
        const wave = Math.pow(Math.sin(v * 18) * 0.5 + 0.5, 3);
        const o = (y * W + x) * 4;
        H.data[o] = H.data[o + 1] = H.data[o + 2] = Math.round(Math.min(255, H.data[o] * 0.6 + wave * 38));
      }
    lc.hc.putImageData(H, 0, 0);
    lc.specFill((c) => c.rect(-PAD, -PAD, S + PAD * 2, S + PAD * 2), 1);
  }, { bump: 1.0, ambient: 0.66, ao: 0.15, spec: 0.45, shininess: 60 });
}

/* -------------------------------------------------------------- shader */

const vertex = `#version 300 es
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vUV = aUV;
}`;

const fragment = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform vec4 uColor;
uniform vec4 uWorldColorAlpha;
uniform sampler2D uIds;
uniform sampler2D uNoise;
uniform sampler2D uT0;
uniform sampler2D uT1;
uniform sampler2D uT2;
uniform sampler2D uT3;
uniform sampler2D uT4;
uniform sampler2D uT5;
uniform sampler2D uT6;
uniform vec2 uMap;
uniform float uTime;

vec4 unpm(vec4 c) { return vec4(c.rgb / max(c.a, 0.001), c.a); }

int idAt(ivec2 p) {
  p = clamp(p, ivec2(0), ivec2(uMap) - 1);
  return int(texelFetch(uIds, p, 0).r * 255.0 + 0.5);
}

void main() {
  vec2 t = vUV * uMap;                // tile coordinates
  vec4 n1 = texture(uNoise, t / 14.0);
  vec4 n2 = texture(uNoise, t / 4.3 + 0.37);
  // Warp tile edges so terrain boundaries look organic.
  vec2 tp = t + (n1.rg - 0.5) * 1.35 + (n2.ba - 0.5) * 0.55;
  vec2 b = tp - 0.5;
  vec2 f = fract(b);
  ivec2 i0 = ivec2(floor(b));
  int ids[4];
  ids[0] = idAt(i0);
  ids[1] = idAt(i0 + ivec2(1, 0));
  ids[2] = idAt(i0 + ivec2(0, 1));
  ids[3] = idAt(i0 + ivec2(1, 1));
  float w[4];
  w[0] = (1.0 - f.x) * (1.0 - f.y);
  w[1] = f.x * (1.0 - f.y);
  w[2] = (1.0 - f.x) * f.y;
  w[3] = f.x * f.y;

  // Detail textures, sampled at two scales to hide tiling.
  vec2 uv = t / 4.0;
  vec2 uv2 = mat2(0.8, -0.6, 0.6, 0.8) * t / 6.7 + 0.21;
  vec2 flow = vec2(uTime * 0.035, uTime * 0.021);
  vec4 c[7];
  c[0] = unpm(texture(uT0, uv)) * 0.6 + unpm(texture(uT0, uv2)) * 0.4;
  c[1] = unpm(texture(uT1, uv)) * 0.6 + unpm(texture(uT1, uv2)) * 0.4;
  c[2] = unpm(texture(uT2, uv)) * 0.65 + unpm(texture(uT2, uv2)) * 0.35;
  c[3] = unpm(texture(uT3, uv + flow)) * 0.55 + unpm(texture(uT3, uv2 - flow * 0.7)) * 0.45;
  c[4] = unpm(texture(uT4, uv + flow * 0.6)) * 0.55 + unpm(texture(uT4, uv2 - flow * 0.5)) * 0.45;
  c[5] = unpm(texture(uT5, uv)) * 0.7 + unpm(texture(uT5, uv2)) * 0.3;
  c[6] = unpm(texture(uT6, uv)) * 0.6 + unpm(texture(uT6, uv2)) * 0.4;

  // Height-weighted blend: taller texels win at boundaries.
  float s[4];
  float best = -1.0;
  for (int k = 0; k < 4; k++) {
    s[k] = w[k] + c[ids[k]].a * 0.55;
    best = max(best, s[k]);
  }
  vec3 col = vec3(0.0);
  float tot = 0.0;
  float water = 0.0;
  for (int k = 0; k < 4; k++) {
    float q = max(s[k] - best + 0.18, 0.0);
    col += c[ids[k]].rgb * q;
    tot += q;
    if (ids[k] == 3 || ids[k] == 4) water += w[k];
  }
  col /= max(tot, 0.0001);

  // Wet, dark shorelines on land next to water.
  bool isWater = false;
  for (int k = 0; k < 4; k++) if (s[k] == best && (ids[k] == 3 || ids[k] == 4)) isWater = true;
  if (!isWater) col *= 1.0 - smoothstep(0.05, 0.6, water) * 0.38;
  else {
    // Sparkles on the water surface.
    float sp = texture(uNoise, t / 2.1 + vec2(uTime * 0.05, -uTime * 0.03)).g;
    col += vec3(0.5, 0.65, 0.7) * smoothstep(0.78, 0.86, sp) * 0.35;
  }
  // Large-scale variation in tone.
  col *= 0.88 + n1.b * 0.24;
  finalColor = vec4(col, 1.0) * uColor * uWorldColorAlpha;
}`;

function noiseCanvas(): HTMLCanvasElement {
  const c = mk(S, S);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const ns = [fbmTile(501, S, 4, 4), fbmTile(502, S, 4, 4), fbmTile(503, S, 8, 4), fbmTile(504, S, 8, 4)];
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4;
      for (let k = 0; k < 4; k++) img.data[o + k] = k === 3 ? Math.round(ns[3](x, y) * 255) : Math.round(ns[k](x, y) * 255);
    }
  // Alpha must be opaque-ish to avoid premultiplication damage: remap 0..1 to 128..255 and undo in use.
  for (let i = 0; i < S * S; i++) img.data[i * 4 + 3] = 255;
  ctx.putImageData(img, 0, 0);
  return c;
}

let cachedTextures: Texture[] | null = null;

export function terrainTextures(): Texture[] {
  if (cachedTextures) return cachedTextures;
  // Order matches terrain ids in world.ts.
  const canvases: Record<number, HTMLCanvasElement> = {
    [T.Floor]: paintFloor(),
    [T.Moss]: paintMoss(),
    [T.Mud]: paintMud(),
    [T.Shallow]: paintWater(false),
    [T.Deep]: paintWater(true),
    [T.Rock]: paintRock(),
    [T.Gravel]: paintGravel(),
  };
  cachedTextures = [0, 1, 2, 3, 4, 5, 6].map((i) => repeatTexture(canvases[i]));
  return cachedTextures;
}

/** Thumbnails of the terrain textures (for debugging and the colony overview). */
export function terrainCanvasesForDebug(): HTMLCanvasElement[] {
  return [paintFloor(), paintMoss(), paintMud(), paintWater(false), paintWater(true), paintRock(), paintGravel()].map((c) => {
    const ctx = c.getContext('2d')!;
    const img = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
    ctx.putImageData(img, 0, 0);
    return c;
  });
}

function repeatTexture(c: HTMLCanvasElement): Texture {
  const source = new CanvasSource({ resource: c, autoGenerateMipmaps: true, addressMode: 'repeat', scaleMode: 'linear' });
  source.style.mipmapFilter = 'linear';
  return new Texture({ source });
}

export interface Ground {
  mesh: Mesh<MeshGeometry, Shader>;
  setTime(t: number): void;
}

export function makeGround(world: World): Ground {
  const { w, h } = world;
  const ids = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    ids[i * 4] = world.terrain[i];
    ids[i * 4 + 3] = 255;
  }
  const idSource = new BufferImageSource({ resource: ids, width: w, height: h, scaleMode: 'nearest' });
  const noise = repeatTexture(noiseCanvas());
  const tex = terrainTextures();
  const uniforms = new UniformGroup({
    uMap: { value: new Float32Array([w, h]), type: 'vec2<f32>' },
    uTime: { value: 0, type: 'f32' },
  });
  const shader = Shader.from({
    gl: { vertex, fragment },
    resources: {
      groundUniforms: uniforms,
      uIds: idSource,
      uNoise: noise.source,
      uT0: tex[0].source,
      uT1: tex[1].source,
      uT2: tex[2].source,
      uT3: tex[3].source,
      uT4: tex[4].source,
      uT5: tex[5].source,
      uT6: tex[6].source,
    },
  });
  const W = w * TILE;
  const H = h * TILE;
  const geometry = new MeshGeometry({
    positions: new Float32Array([0, 0, W, 0, W, H, 0, H]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  });
  const mesh = new Mesh({ geometry, shader });
  return {
    mesh,
    setTime(t: number) {
      uniforms.uniforms.uTime = t;
    },
  };
}
