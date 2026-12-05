import { Texture } from 'pixi.js';
import { DEPTS } from '../game/defs';
import { Rng } from '../game/rng';
import { BPAD, BPX, paintBuilding } from './artBuildings';
import * as ch from './artCharacters';
import { makeFlora, type Sprite2 } from './artFlora';
import { scale } from './paint';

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

export { BPAD, BPX };

/** A texture plus where it touches the ground and how big it is in world units per texture pixel. */
export interface SpriteTex {
  tex: Texture;
  ax: number;
  ay: number;
  scale: number;
}

function st(s: Sprite2): SpriteTex {
  return { tex: tex(s.canvas), ax: s.ax, ay: s.ay, scale: s.scale };
}

export interface BuildingArt {
  tex: Texture;
  icon: string;
}

export interface PawnLook {
  skin: number;
  hair: number;
  hairStyle: number;
  dept: string;
}

export interface Assets {
  trees: SpriteTex[];
  giant: SpriteTex;
  ferns: SpriteTex[];
  spirals: SpriteTex[];
  boulders: SpriteTex[];
  decorFloor: SpriteTex[];
  decorMoss: SpriteTex[];
  logs: SpriteTex[];
  buildings: Record<string, BuildingArt>;
  navi: Texture[];
  naviDead: Texture;
  animals: Record<string, { alive: Texture; dead: Texture; scale: number }>;
  samson: { body: Texture; shadow: Texture; rotor: Texture };
  valkyrie: { body: Texture; shadow: Texture };
}

function rotate90(c: HTMLCanvasElement): HTMLCanvasElement {
  const [o, ctx] = canvas(c.height, c.width);
  ctx.translate(c.height / 2, c.width / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(c, -c.width / 2, -c.height / 2);
  return o;
}

let cache: Assets | null = null;

/** Generate every lit sprite once (takes a second or two on a phone). */
export function loadAssets(buildingIds: { id: string; w: number; h: number }[]): Assets {
  if (cache) return cache;
  const f = makeFlora();
  const buildings: Record<string, BuildingArt> = {};
  for (const b of buildingIds) {
    const c = paintBuilding(b.id, b.w, b.h);
    // Icon: crop the footprint area for the build menu.
    const [ic, ictx] = canvas(96, 96);
    const s = Math.min(96 / (b.w * BPX), 96 / (b.h * BPX));
    ictx.drawImage(c, BPAD, BPAD, b.w * BPX, b.h * BPX, (96 - b.w * BPX * s) / 2, (96 - b.h * BPX * s) / 2, b.w * BPX * s, b.h * BPX * s);
    buildings[b.id] = { tex: tex(c), icon: ic.toDataURL() };
  }
  const navi = [ch.naviCanvas(1, true), ch.naviCanvas(2, false), ch.naviCanvas(3, true), ch.naviCanvas(4, false)];
  cache = {
    trees: f.trees.map(st),
    giant: st(f.giant),
    ferns: f.ferns.map(st),
    spirals: f.spirals.map(st),
    boulders: f.boulders.map(st),
    decorFloor: f.decorFloor.map(st),
    decorMoss: f.decorMoss.map(st),
    logs: f.logs.map(st),
    buildings,
    navi: navi.map(tex),
    naviDead: tex(rotate90(navi[0])),
    animals: {
      thanator: { alive: tex(ch.thanatorCanvas(false)), dead: tex(ch.thanatorCanvas(true)), scale: 0.36 },
      viperwolf: { alive: tex(ch.viperwolfCanvas(false)), dead: tex(ch.viperwolfCanvas(true)), scale: 0.3 },
      hammerhead: { alive: tex(ch.hammerheadCanvas(false)), dead: tex(ch.hammerheadCanvas(true)), scale: 0.42 },
    },
    samson: { body: tex(ch.samsonCanvas(false)), shadow: tex(ch.samsonCanvas(true)), rotor: tex(ch.rotorCanvas()) },
    valkyrie: { body: tex(ch.valkyrieCanvas(false)), shadow: tex(ch.valkyrieCanvas(true)) },
  };
  return cache;
}

const pawnCache = new Map<string, Texture>();

/** Colonist sprite (cached per look). Display at scale PAWN_SCALE. */
export function pawnTexture(look: PawnLook, masked: boolean, dead = false): Texture {
  const key = `${look.skin}-${look.hair}-${look.hairStyle}-${look.dept}-${masked}-${dead}`;
  const hit = pawnCache.get(key);
  if (hit) return hit;
  const u = DEPTS[look.dept]?.color ?? 0x888888;
  let c = ch.humanCanvas({ skin: look.skin, hair: look.hair, hairStyle: look.hairStyle, uniform: u, trim: scale(u, 0.6) }, masked);
  if (dead) c = rotate90(c);
  const t = tex(c);
  pawnCache.set(key, t);
  return t;
}

export const PAWN_SCALE = 0.22;
export const NAVI_SCALE = 0.25;

void Rng;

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
  village: {
    ring: '#7fd0ff',
    glyph: (ctx, s) => {
      ctx.fillStyle = '#7fd0ff';
      ctx.beginPath();
      ctx.moveTo(s / 2, s / 2 - 11);
      ctx.lineTo(s / 2 + 10, s / 2 + 8);
      ctx.lineTo(s / 2 - 10, s / 2 + 8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#0a1820';
      ctx.fillRect(s / 2 - 2.5, s / 2 + 1, 5, 7);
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
