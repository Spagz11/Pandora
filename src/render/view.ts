import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { TILE } from '../game/constants';
import { BUILDINGS } from '../game/defs';
import { ACTIVE, MISSION_NAMES, missionById } from '../game/missions';
import { hash2 } from '../game/rng';
import { buildingById, canPlace, colonistById, sunlight, type Colonist, type GameState, type Mission, type Target, type Tone } from '../game/state';
import { idx, T, V } from '../game/world';
import * as art from './art';
import { makeGround, type Ground } from './ground';

const CH = 16;
const BSCALE = TILE / art.BPX;

interface Chunk {
  decor: Container;
  veg: Container;
  glow: Container;
  x0: number;
  y0: number;
}

interface PawnGfx {
  root: Container;
  body: Sprite;
  masked: Texture;
  bare: Texture;
  corpse: Texture;
  label: Text;
  lamp: Sprite;
  trailT: number;
  hurt: Graphics;
}

interface NaviGfx {
  root: Container;
  body: Sprite;
  label: Text;
  glow: Sprite;
}

interface BuildingGfx {
  root: Container;
  sprite: Sprite;
  bar: Graphics;
  light?: Sprite;
  built: boolean;
}

interface AircraftGfx {
  body: Container;
  shadow: Sprite;
  rotors: Sprite[];
  beacon: Sprite;
  size: number;
  texW: number;
}

interface Bolt {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hit: boolean;
  life: number;
  arrow: boolean;
}

interface Bubble {
  root: Container;
  target: Target;
  life: number;
}

interface Trail {
  s: Sprite;
  life: number;
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

const TONE_BG: Record<Tone, number> = { info: 0x1c2430, good: 0x1d3a2a, warn: 0x4a3a12, bad: 0x521c1c };
const TONE_EDGE: Record<Tone, number> = { info: 0x8fb3d9, good: 0x6fd49a, warn: 0xffc94a, bad: 0xff6b6b };
const FONT = 'system-ui, -apple-system, sans-serif';

export class View {
  app: Application;
  state!: GameState;
  assets: art.Assets;
  cam: Camera = { x: 0, y: 0, zoom: 1 };
  world = new Container();
  private groundL = new Container();
  private ground: Ground | null = null;
  private decorL = new Container();
  private bldL = new Container();
  private vegL = new Container();
  private markL = new Container();
  private pawnL = new Container();
  private fxG = new Graphics();
  private airShadowL = new Container();
  private airL = new Container();
  private dark = new Sprite(Texture.WHITE);
  private lightL = new Container();
  private fogSprite = new Sprite();
  private fogCanvas: HTMLCanvasElement | null = null;
  private fogVer = -1;
  private markerL = new Container();
  private markerG = new Graphics();
  private bubbleL = new Container();
  private overlayL = new Container();

  private chunks: Chunk[] = [];
  private vegSprites = new Map<number, Sprite[]>();
  private vegShadow = new Uint8Array(0);
  private marks = new Map<number, Sprite>();
  private pawns = new Map<number, PawnGfx>();
  private navis = new Map<number, NaviGfx>();
  private animals = new Map<number, Sprite>();
  private blds = new Map<number, BuildingGfx>();
  private air = new Map<number, AircraftGfx>();
  private bubbles = new Map<string, Bubble>();
  private poiMarks = new Map<number, Container>();
  private missionLabels = new Map<number, Text>();
  private lastKnown = new Map<number, Text>();
  private bolts: Bolt[] = [];
  private trails: Trail[] = [];
  private trailPool: Sprite[] = [];
  private selRing = new Sprite();
  private ghost = new Container();
  private ghostSprite = new Sprite();
  private ghostTiles = new Graphics();

  private soft: Texture;
  private specks: Texture[];
  private markTex: Texture;
  private poiTex: Record<string, Texture>;

  /** Draw radio coverage circles (Missions screen open). */
  showRadio = false;
  /** Draw the clan's territory (Na'vi screen open). */
  showTerritory = false;
  selected: Target | null = null;
  ghostDef: string | null = null;
  ghostAt = { x: 0, y: 0, ok: false, reason: '' };
  private time = 0;
  private frame = 0;
  night = 0;

  constructor(app: Application) {
    this.app = app;
    this.assets = art.loadAssets(Object.values(BUILDINGS).map((b) => ({ id: b.id, w: b.w, h: b.h })));
    this.soft = art.softGlowTexture();
    this.specks = art.glowSpeckTextures();
    this.markTex = art.markTexture();
    this.poiTex = art.poiTextures();
    this.lightL.blendMode = 'add';
    for (const l of [
      this.groundL, this.decorL, this.bldL, this.vegL, this.markL, this.pawnL, this.fxG, this.airShadowL, this.airL, this.dark,
      this.lightL, this.fogSprite, this.markerL, this.bubbleL, this.overlayL,
    ])
      this.world.addChild(l);
    this.selRing.texture = art.selectionTexture();
    this.selRing.anchor.set(0.5);
    this.selRing.visible = false;
    this.overlayL.addChild(this.ghostTiles, this.ghost, this.selRing);
    this.ghost.addChild(this.ghostSprite);
    this.ghost.visible = false;
    this.markerL.addChild(this.markerG);
    app.stage.addChild(this.world);
  }

  get buildingArt(): Record<string, art.BuildingArt> {
    return this.assets.buildings;
  }

  /** Rebuilds every display object for a (new or loaded) game state. */
  setState(state: GameState): void {
    this.state = state;
    const wd = state.world;
    for (const l of [this.groundL, this.decorL, this.bldL, this.vegL, this.markL, this.pawnL, this.airShadowL, this.airL, this.lightL, this.bubbleL])
      l.removeChildren().forEach((c) => c.destroy({ children: true }));
    for (const c of this.markerL.removeChildren()) if (c !== this.markerG) c.destroy({ children: true });
    this.markerL.addChild(this.markerG);
    for (const m of [this.vegSprites, this.marks, this.pawns, this.navis, this.animals, this.blds, this.air, this.bubbles, this.poiMarks, this.missionLabels, this.lastKnown] as Map<unknown, unknown>[]) m.clear();
    this.chunks = [];
    this.bolts = [];
    this.trails = [];
    this.trailPool = [];

    this.ground?.mesh.destroy();
    this.ground = makeGround(wd);
    this.groundL.addChild(this.ground.mesh);

    this.fogCanvas = art.fogCanvas(wd.w, wd.h);
    this.fogVer = -1;
    const fogTex = Texture.from(this.fogCanvas);
    fogTex.source.scaleMode = 'linear';
    this.fogSprite.texture = fogTex;
    this.fogSprite.scale.set(TILE);

    this.dark.width = wd.w * TILE;
    this.dark.height = wd.h * TILE;
    this.dark.tint = 0x050a1e;
    this.dark.alpha = 0;

    const cw = Math.ceil(wd.w / CH);
    const ch = Math.ceil(wd.h / CH);
    for (let cy = 0; cy < ch; cy++)
      for (let cx = 0; cx < cw; cx++) {
        const c: Chunk = { decor: new Container(), veg: new Container(), glow: new Container(), x0: cx * CH, y0: cy * CH };
        this.decorL.addChild(c.decor);
        this.vegL.addChild(c.veg);
        this.lightL.addChild(c.glow);
        this.chunks.push(c);
      }
    this.vegShadow = new Uint8Array(wd.veg);
    for (let y = 0; y < wd.h; y++) for (let x = 0; x < wd.w; x++) this.addDecor(x, y);
    for (let y = 0; y < wd.h; y++) for (let x = 0; x < wd.w; x++) this.addVeg(x, y);

    this.cam.x = (wd.w / 2) * TILE;
    this.cam.y = (wd.h / 2) * TILE;
    this.cam.zoom = 1;
    this.selected = null;
  }

  private chunkAt(x: number, y: number): Chunk {
    const cw = Math.ceil(this.state.world.w / CH);
    return this.chunks[Math.floor(y / CH) * cw + Math.floor(x / CH)];
  }

  private place(st: art.SpriteTex, x: number, y: number, mul = 1, flip = false): Sprite {
    const s = new Sprite(st.tex);
    s.anchor.set(st.ax, st.ay);
    s.position.set(x, y);
    s.scale.set(st.scale * mul * (flip ? -1 : 1), st.scale * mul);
    return s;
  }

  private glowAt(chunk: Chunk, x: number, y: number, scale: number, tint: number, alpha: number, tex = this.soft): Sprite {
    const s = new Sprite(tex);
    s.anchor.set(0.5);
    s.position.set(x, y);
    s.scale.set(scale);
    s.tint = tint;
    s.alpha = alpha;
    s.blendMode = 'add';
    chunk.glow.addChild(s);
    return s;
  }

  /** Ground cover: grass, flowers, mushrooms, pebbles, fallen logs. Purely decorative. */
  private addDecor(x: number, y: number): void {
    const wd = this.state.world;
    const i = idx(wd.w, x, y);
    const t = wd.terrain[i];
    if (t !== T.Floor && t !== T.Moss && t !== T.Mud) return;
    const v = wd.veg[i];
    if (v === V.Tree || v === V.Giant || v === V.Boulder) return;
    const a = this.assets;
    const chunk = this.chunkAt(x, y);
    const h1 = hash2(x, y, 101);
    const count = h1 < (t === T.Moss ? 0.45 : 0.55) ? 1 + (h1 < 0.15 ? 1 : 0) : 0;
    for (let k = 0; k < count; k++) {
      const h = hash2(x * 3 + k, y * 5 - k, 202);
      const px = (x + 0.15 + hash2(x, y + k, 303) * 0.7) * TILE;
      const py = (y + 0.15 + hash2(x + k, y, 404) * 0.7) * TILE;
      const pool = t === T.Moss ? a.decorMoss : a.decorFloor;
      const st = pool[Math.floor(h * pool.length)];
      chunk.decor.addChild(this.place(st, px, py, 0.8 + hash2(x, y, 505) * 0.4, h > 0.5));
      // Glowing mushrooms and flowers after dark.
      if (st === a.decorMoss[1] || st === a.decorFloor[6]) this.glowAt(chunk, px, py, 0.22, st === a.decorMoss[1] ? 0x3cf0e0 : 0xc070ff, 0.75);
    }
    if (t === T.Floor && v === V.None && hash2(x, y, 606) < 0.006) {
      const lg = a.logs[Math.floor(hash2(x, y, 707) * a.logs.length)];
      chunk.decor.addChild(this.place(lg, (x + 0.5) * TILE, (y + 0.5) * TILE));
    }
    if (t === T.Moss && hash2(x, y, 31) < 0.08) this.glowAt(chunk, (x + 0.5) * TILE, (y + 0.5) * TILE, 0.16 + hash2(x, y, 32) * 0.12, 0x3cf0c8, 0.55);
  }

  private addVeg(x: number, y: number): void {
    const wd = this.state.world;
    const i = idx(wd.w, x, y);
    const v = wd.veg[i];
    if (!v) return;
    const vv = wd.vvar[i];
    const a = this.assets;
    const chunk = this.chunkAt(x, y);
    const list: Sprite[] = [];
    const px = (x + 0.5) * TILE + ((vv % 7) - 3) * 1.3;
    const py = (y + 0.5) * TILE + (((vv >> 3) % 7) - 3) * 1.3;
    const flip = (vv & 64) !== 0;
    const glowTints = [0x34e0d0, 0x6a8bff, 0xd05cff, 0x47ffa0];
    const add = (s: Sprite) => {
      chunk.veg.addChild(s);
      list.push(s);
    };
    const glow = (s: Sprite) => list.push(s);
    switch (v) {
      case V.Tree: {
        const st = a.trees[vv % a.trees.length];
        const mul = 1.15 + (vv % 5) * 0.07;
        add(this.place(st, px, py + TILE * 0.35, mul, flip));
        if (vv % 3 === 0) glow(this.glowAt(chunk, px, py - TILE * 0.55, 0.5 * mul, glowTints[(vv >> 2) % 4], 0.8, this.specks[vv % 4]));
        break;
      }
      case V.Giant:
        add(this.place(a.giant, px, py, 1));
        glow(this.glowAt(chunk, px, py, 1.7, 0x34e0d0, 1, this.specks[vv % 4]));
        glow(this.glowAt(chunk, px, py, 2.6, 0x2a6cff, 0.35));
        break;
      case V.Bush:
        add(this.place(a.ferns[vv % a.ferns.length], px, py, 0.85 + (vv % 4) * 0.08, flip));
        break;
      case V.Glow: {
        add(this.place(a.spirals[vv % a.spirals.length], px, py, 0.95, flip));
        const tint = [0xff7a3a, 0xff5ce8, 0x3affe8, 0xffb03a][vv % 4];
        glow(this.glowAt(chunk, px, py, 0.6, tint, 0.9));
        break;
      }
      case V.Boulder:
        add(this.place(a.boulders[vv % a.boulders.length], px, py, 0.9 + (vv % 3) * 0.08, flip));
        break;
    }
    if (list.length) this.vegSprites.set(i, list);
  }

  private removeVeg(i: number): void {
    const list = this.vegSprites.get(i);
    if (!list) return;
    for (const s of list) s.destroy();
    this.vegSprites.delete(i);
  }

  /** Shows a speech/status bubble over a colonist, building, Na'vi or tile. */
  bubble(target: Target, text: string, tone: Tone = 'info'): void {
    const key = target.kind === 'tile' ? `t${target.x},${target.y}` : `${target.kind[0]}${target.id}`;
    const old = this.bubbles.get(key);
    if (old) old.root.destroy({ children: true });
    const root = new Container();
    const label = new Text({ text, style: { fontFamily: FONT, fontSize: 13, fill: 0xf2f4f6, fontWeight: '600', wordWrap: true, wordWrapWidth: 200 }, resolution: 3 });
    const pad = 6;
    const bg = new Graphics()
      .roundRect(-label.width / 2 - pad, -label.height - pad * 2 - 6, label.width + pad * 2, label.height + pad * 2, 7)
      .fill({ color: TONE_BG[tone], alpha: 0.92 })
      .stroke({ color: TONE_EDGE[tone], width: 1.5 })
      .moveTo(-5, -6)
      .lineTo(0, 0)
      .lineTo(5, -6)
      .fill({ color: TONE_BG[tone], alpha: 0.92 });
    label.anchor.set(0.5, 1);
    label.position.set(0, -pad - 6);
    root.addChild(bg, label);
    this.bubbleL.addChild(root);
    this.bubbles.set(key, { root, target, life: 4.5 });
  }

  /** Gunfire tracer between two tile positions. */
  shot(x1: number, y1: number, x2: number, y2: number, hit: boolean): void {
    const j = hit ? 0 : 30;
    this.bolts.push({ x1: x1 * TILE, y1: y1 * TILE - 10, x2: x2 * TILE + (Math.random() - 0.5) * j, y2: y2 * TILE + (Math.random() - 0.5) * j, hit, life: 0.14, arrow: false });
  }

  /** A Na'vi arrow in flight. */
  arrow(x1: number, y1: number, x2: number, y2: number, hit: boolean): void {
    const j = hit ? 0 : 40;
    this.bolts.push({ x1: x1 * TILE, y1: y1 * TILE - 20, x2: x2 * TILE + (Math.random() - 0.5) * j, y2: y2 * TILE + (Math.random() - 0.5) * j, hit, life: 0.45, arrow: true });
  }

  private targetPos(t: Target): { x: number; y: number; h: number } | null {
    const st = this.state;
    switch (t.kind) {
      case 'colonist': {
        const c = colonistById(st, t.id);
        if (!c || c.hidden) return null;
        return { x: c.x * TILE, y: c.y * TILE, h: 22 };
      }
      case 'building': {
        const b = buildingById(st, t.id);
        if (!b) return null;
        const def = BUILDINGS[b.def];
        return { x: (b.x + def.w / 2) * TILE, y: b.y * TILE, h: 0 };
      }
      case 'navi': {
        const n = st.navi.find((x) => x.id === t.id);
        return n && !n.hidden ? { x: n.x * TILE, y: n.y * TILE, h: 40 } : null;
      }
      case 'animal': {
        const a = st.animals.find((x) => x.id === t.id);
        return a ? { x: a.x * TILE, y: a.y * TILE, h: 16 } : null;
      }
      default:
        return { x: (t.x + 0.5) * TILE, y: t.y * TILE, h: 0 };
    }
  }

  private explored(x: number, y: number): boolean {
    const wd = this.state.world;
    const xi = Math.floor(x), yi = Math.floor(y);
    return xi >= 0 && yi >= 0 && xi < wd.w && yi < wd.h && wd.explored[idx(wd.w, xi, yi)] === 1;
  }

  pick(wx: number, wy: number): Target | null {
    const st = this.state;
    const tx = wx / TILE;
    const ty = wy / TILE;
    const reach = 0.9 / Math.min(1, Math.max(0.4, this.cam.zoom));
    let best: Target | null = null;
    let bd = reach;
    for (const c of st.colonists) {
      if (c.hidden || !this.pawns.get(c.id)?.root.visible) continue;
      const d = Math.hypot(c.x - tx, c.y - ty + 0.3);
      if (d < bd) {
        bd = d;
        best = { kind: 'colonist', id: c.id };
      }
    }
    for (const n of st.navi) {
      if (n.hidden || !this.navis.get(n.id)?.root.visible) continue;
      const d = Math.hypot(n.x - tx, n.y - ty + 0.6);
      if (d < bd) {
        bd = d;
        best = { kind: 'navi', id: n.id };
      }
    }
    for (const a of st.animals) {
      if (!this.animals.get(a.id)?.visible) continue;
      const d = Math.hypot(a.x - tx, a.y - ty) - 0.3;
      if (d < bd) {
        bd = d;
        best = { kind: 'animal', id: a.id };
      }
    }
    if (best) return best;
    const x = Math.floor(tx);
    const y = Math.floor(ty);
    const wd = st.world;
    if (x < 0 || y < 0 || x >= wd.w || y >= wd.h) return null;
    const b = wd.bld[idx(wd.w, x, y)];
    if (b >= 0) return { kind: 'building', id: b };
    return { kind: 'tile', x, y };
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const s = this.app.screen;
    return { x: (sx - s.width / 2) / this.cam.zoom + this.cam.x, y: (sy - s.height / 2) / this.cam.zoom + this.cam.y };
  }

  clampCamera(): void {
    const wd = this.state.world;
    this.cam.zoom = Math.max(0.18, Math.min(2.6, this.cam.zoom));
    this.cam.x = Math.max(0, Math.min(wd.w * TILE, this.cam.x));
    this.cam.y = Math.max(0, Math.min(wd.h * TILE, this.cam.y));
  }

  /** Ghost placement uses the tile under the screen centre (touch-friendly crosshair placement). */
  updateGhost(): void {
    if (!this.ghostDef) {
      this.ghost.visible = false;
      this.ghostTiles.clear();
      return;
    }
    const def = BUILDINGS[this.ghostDef];
    const gx = Math.floor(this.cam.x / TILE - def.w / 2 + 0.5);
    const gy = Math.floor(this.cam.y / TILE - def.h / 2 + 0.5);
    const chk = canPlace(this.state, this.ghostDef, gx, gy);
    this.ghostAt = { x: gx, y: gy, ok: chk.ok, reason: chk.reason ?? (chk.trees ? `${chk.trees} tree${chk.trees > 1 ? 's' : ''} will be cleared first` : '') };
    this.ghostSprite.texture = this.assets.buildings[this.ghostDef].tex;
    this.ghostSprite.scale.set(BSCALE);
    this.ghostSprite.position.set(-art.BPAD * BSCALE, -art.BPAD * BSCALE);
    this.ghost.position.set(gx * TILE, gy * TILE);
    this.ghost.alpha = 0.72;
    this.ghostSprite.tint = chk.ok ? 0xc8ffd8 : 0xff9a9a;
    this.ghost.visible = true;
    this.ghostTiles.clear();
    this.ghostTiles
      .rect(gx * TILE, gy * TILE, def.w * TILE, def.h * TILE)
      .fill({ color: chk.ok ? 0x4dff88 : 0xff4d4d, alpha: 0.16 })
      .stroke({ color: chk.ok ? 0x7dffaa : 0xff7d7d, width: 2 / this.cam.zoom, alpha: 0.9 });
    const cx = this.cam.x;
    const cy = this.cam.y;
    const r = 10 / this.cam.zoom;
    this.ghostTiles.moveTo(cx - r, cy).lineTo(cx + r, cy).moveTo(cx, cy - r).lineTo(cx, cy + r).stroke({ color: 0xffffff, width: 1.5 / this.cam.zoom });
  }

  update(dt: number): void {
    const st = this.state;
    this.time += dt;
    this.frame++;
    const s = this.app.screen;
    this.clampCamera();
    this.world.scale.set(this.cam.zoom);
    this.world.position.set(s.width / 2 - this.cam.x * this.cam.zoom, s.height / 2 - this.cam.y * this.cam.zoom);
    this.ground?.setTime(this.time);

    // Lighting.
    const sun = sunlight(st.time);
    this.night = 1 - sun;
    const h = (st.time % 1440) / 60;
    const dusk = h > 16 && h < 21 ? Math.max(0, 1 - Math.abs(h - 18.8) / 1.8) : h > 4 && h < 8 ? Math.max(0, 1 - Math.abs(h - 6) / 1.5) : 0;
    this.dark.alpha = Math.min(0.8, this.night * 0.76 + dusk * 0.2);
    this.dark.tint = dusk > 0.3 && this.night < 0.6 ? 0x2a1640 : 0x050a1e;
    this.lightL.alpha = Math.min(1, this.night * 1.15);
    this.lightL.visible = this.night > 0.02;

    // Vegetation changes and culling.
    const wd = st.world;
    if (this.frame % 6 === 0) {
      for (let i = 0; i < wd.veg.length; i++)
        if (wd.veg[i] !== this.vegShadow[i]) {
          this.vegShadow[i] = wd.veg[i];
          this.removeVeg(i);
          this.addVeg(i % wd.w, Math.floor(i / wd.w));
        }
      this.syncMarks();
    }
    const view = this.visibleTiles(3);
    const showDecor = this.cam.zoom > 0.42;
    const pulse = 0.85 + Math.sin(this.time * 1.3) * 0.15;
    for (const c of this.chunks) {
      const vis = c.x0 + CH >= view.x0 && c.x0 <= view.x1 && c.y0 + CH >= view.y0 && c.y0 <= view.y1;
      c.veg.visible = vis;
      c.glow.visible = vis;
      c.decor.visible = vis && showDecor;
      if (vis) c.glow.alpha = pulse;
    }

    if ((st.flags.fogVer ?? 0) !== this.fogVer && this.fogCanvas) {
      this.fogVer = st.flags.fogVer ?? 0;
      art.paintFog(this.fogCanvas, wd.explored, wd.w, wd.h);
      this.fogSprite.texture.source.update();
    }
    this.syncBuildings();
    this.syncPawns(dt);
    this.syncNavi();
    this.syncAnimals();
    this.syncAircraft(dt);
    this.syncFx(dt);
    this.syncMarkers();
    this.updateTrails(dt);
    this.updateBubbles(dt);
    this.updateSelection();
    this.updateGhost();
  }

  visibleTiles(margin: number): { x0: number; y0: number; x1: number; y1: number } {
    const s = this.app.screen;
    const hw = s.width / 2 / this.cam.zoom;
    const hh = s.height / 2 / this.cam.zoom;
    return {
      x0: Math.floor((this.cam.x - hw) / TILE) - margin,
      y0: Math.floor((this.cam.y - hh) / TILE) - margin,
      x1: Math.ceil((this.cam.x + hw) / TILE) + margin,
      y1: Math.ceil((this.cam.y + hh) / TILE) + margin,
    };
  }

  private syncMarks(): void {
    const wd = this.state.world;
    const seen = new Set<number>();
    for (let i = 0; i < wd.marks.length; i++) {
      if (!wd.marks[i]) continue;
      seen.add(i);
      if (!this.marks.has(i)) {
        const s = new Sprite(this.markTex);
        s.anchor.set(0.5);
        s.scale.set(0.5);
        s.position.set(((i % wd.w) + 0.5) * TILE, (Math.floor(i / wd.w) + 0.2) * TILE);
        this.markL.addChild(s);
        this.marks.set(i, s);
      }
    }
    for (const [i, s] of this.marks)
      if (!seen.has(i)) {
        s.destroy();
        this.marks.delete(i);
      }
  }

  private syncBuildings(): void {
    const st = this.state;
    const seen = new Set<number>();
    for (const b of st.buildings) {
      seen.add(b.id);
      const def = BUILDINGS[b.def];
      let g = this.blds.get(b.id);
      if (!g) {
        const root = new Container();
        const sprite = new Sprite(this.assets.buildings[b.def].tex);
        sprite.scale.set(BSCALE);
        sprite.position.set(-art.BPAD * BSCALE, -art.BPAD * BSCALE);
        const bar = new Graphics();
        root.addChild(sprite, bar);
        root.position.set(b.x * TILE, b.y * TILE);
        this.bldL.addChild(root);
        g = { root, sprite, bar, built: !b.built };
        if (def.light) {
          const l = new Sprite(this.soft);
          l.anchor.set(0.5);
          l.position.set((b.x + def.w / 2) * TILE, (b.y + def.h / 2) * TILE);
          l.scale.set((def.light * 2 * TILE) / 128);
          l.tint = b.def === 'floodlight' ? 0xfff2c8 : b.def === 'hydroponics' ? 0xd28cff : b.def === 'medbay' ? 0xc8f0ff : 0xffd9a0;
          l.alpha = b.def === 'floodlight' ? 0.95 : 0.55;
          l.blendMode = 'add';
          this.lightL.addChild(l);
          g.light = l;
        }
        this.blds.set(b.id, g);
      }
      if (g.built !== b.built) {
        g.built = b.built;
        g.sprite.alpha = b.built ? 1 : 0.5;
        g.sprite.tint = b.built ? 0xffffff : 0x9fd0ff;
      }
      g.bar.clear();
      if (!b.built) {
        const w = def.w * TILE;
        const p = b.progress / def.work;
        g.bar.rect(0, 0, w, def.h * TILE).stroke({ color: 0x8fc8ff, width: 1.5, alpha: 0.8 });
        g.bar.rect(4, def.h * TILE - 8, w - 8, 4).fill({ color: 0x000000, alpha: 0.6 });
        g.bar.rect(4, def.h * TILE - 8, (w - 8) * p, 4).fill({ color: 0x7dd3ff });
      } else if (def.power < 0 && !b.powered) {
        if (Math.sin(this.time * 6) > 0) g.bar.circle(def.w * TILE - 8, 8, 5).fill({ color: 0xff4040 });
      }
      if (g.light) g.light.visible = b.built && (b.powered || def.power >= 0);
    }
    for (const [id, g] of this.blds)
      if (!seen.has(id)) {
        g.root.destroy({ children: true });
        g.light?.destroy();
        this.blds.delete(id);
      }
  }

  private zoomBoost(): number {
    return Math.max(1, 0.5 / this.cam.zoom);
  }

  private syncPawns(dt: number): void {
    const st = this.state;
    const boost = this.zoomBoost();
    const labels: { root: Container; label: Text; sel: boolean }[] = [];
    for (const c of st.colonists) {
      let g = this.pawns.get(c.id);
      if (!g) {
        const look = { skin: c.skin, hair: c.hair, hairStyle: c.hairStyle, dept: c.dept };
        const masked = art.pawnTexture(look, true);
        const bare = art.pawnTexture(look, false);
        const corpse = art.pawnTexture(look, false, true);
        const root = new Container();
        const body = new Sprite(masked);
        body.anchor.set(0.5, 0.9);
        body.scale.set(art.PAWN_SCALE);
        const label = new Text({ text: c.name.split(' ')[0], style: { fontFamily: FONT, fontSize: 11, fill: 0xffffff, fontWeight: '600', stroke: { color: 0x000000, width: 3 } }, resolution: 3 });
        label.anchor.set(0.5, 0);
        label.position.set(0, 3);
        const hurt = new Graphics();
        root.addChild(body, hurt, label);
        this.pawnL.addChild(root);
        const lamp = new Sprite(this.soft);
        lamp.anchor.set(0.5);
        lamp.scale.set(0.9);
        lamp.tint = 0xcfe8ff;
        lamp.alpha = 0.5;
        lamp.blendMode = 'add';
        this.lightL.addChild(lamp);
        g = { root, body, masked, bare, corpse, label, lamp, trailT: 0, hurt };
        this.pawns.set(c.id, g);
      }
      const m = c.mission >= 0 ? missionById(st, c.mission) : undefined;
      const silent = !!m && !m.contact && ACTIVE.includes(m.status);
      g.root.visible = !c.hidden && !silent;
      g.lamp.visible = g.root.visible && !c.dead && !c.indoor;
      if (!g.root.visible) continue;
      const tex = c.dead ? g.corpse : c.indoor && st.air >= 35 ? g.bare : g.masked;
      if (g.body.texture !== tex) g.body.texture = tex;
      const bob = c.moving && !c.dead ? Math.abs(Math.sin(this.time * 11 + c.id)) * 2 : 0;
      g.root.position.set(c.x * TILE, c.y * TILE + 8);
      g.body.y = -bob;
      g.body.scale.x = art.PAWN_SCALE * c.facing;
      g.root.scale.set(boost);
      // A red cross over badly hurt colonists.
      g.hurt.clear();
      if (!c.dead && c.injury > 30) g.hurt.rect(-2, -40, 4, 10).rect(-5, -37, 10, 4).fill({ color: 0xff4040 });
      const sel = this.selected?.kind === 'colonist' && this.selected.id === c.id;
      g.label.visible = this.cam.zoom > 0.8 || sel;
      if (g.label.visible) labels.push({ root: g.root, label: g.label, sel });
      g.lamp.position.set(c.x * TILE, c.y * TILE);
      if (c.moving && !c.indoor && this.night > 0.4) {
        g.trailT -= dt;
        if (g.trailT <= 0) {
          g.trailT = 0.22;
          const t = st.world.terrain[idx(st.world.w, Math.floor(c.x), Math.floor(c.y))];
          if (t === T.Moss || t === T.Floor || t === T.Mud) this.spawnTrail(c.x * TILE, c.y * TILE + 8);
        }
      }
    }
    this.declutter(labels);
  }

  /** Hide name labels that would sit on top of another one. */
  private declutter(labels: { root: Container; label: Text; sel: boolean }[]): void {
    labels.sort((a, b) => (b.sel ? 1 : 0) - (a.sel ? 1 : 0) || a.root.y - b.root.y);
    const placed: { x: number; y: number; w: number }[] = [];
    const k = this.cam.zoom;
    for (const g of labels) {
      const x = g.root.x;
      const y = g.root.y;
      const w = (g.label.width * g.root.scale.x) / 2 + 4 / k;
      const hit = placed.some((p) => Math.abs(p.x - x) < p.w + w && Math.abs(p.y - y) < 16 * g.root.scale.y);
      if (hit) g.label.visible = false;
      else placed.push({ x, y, w });
    }
  }

  private syncNavi(): void {
    const st = this.state;
    const boost = this.zoomBoost();
    const seen = new Set<number>();
    for (const n of st.navi) {
      seen.add(n.id);
      let g = this.navis.get(n.id);
      if (!g) {
        const root = new Container();
        const body = new Sprite(this.assets.navi[n.look % this.assets.navi.length]);
        body.anchor.set(0.5, 0.92);
        body.scale.set(art.NAVI_SCALE);
        const label = new Text({ text: n.name, style: { fontFamily: FONT, fontSize: 11, fill: 0xbfe8ff, fontWeight: '600', stroke: { color: 0x000000, width: 3 } }, resolution: 3 });
        label.anchor.set(0.5, 0);
        label.position.set(0, 3);
        root.addChild(body, label);
        this.pawnL.addChild(root);
        const glow = new Sprite(this.soft);
        glow.anchor.set(0.5);
        glow.scale.set(0.55);
        glow.tint = 0x7fe8ff;
        glow.alpha = 0.55;
        glow.blendMode = 'add';
        this.lightL.addChild(glow);
        g = { root, body, label, glow };
        this.navis.set(n.id, g);
      }
      const vis = !n.hidden && this.explored(n.x, n.y);
      g.root.visible = vis;
      g.glow.visible = vis && !n.dead;
      if (!vis) continue;
      g.body.texture = n.dead ? this.assets.naviDead : this.assets.navi[n.look % this.assets.navi.length];
      const bob = n.moving && !n.dead ? Math.abs(Math.sin(this.time * 9 + n.id)) * 2.4 : 0;
      g.root.position.set(n.x * TILE, n.y * TILE + 8);
      g.body.y = -bob;
      g.body.scale.x = art.NAVI_SCALE * n.facing;
      g.root.scale.set(boost);
      const known = !!st.clan?.contacted;
      g.label.visible = known && ((this.cam.zoom > 0.9 && n.notable) || (this.selected?.kind === 'navi' && this.selected.id === n.id));
      g.glow.position.set(n.x * TILE, n.y * TILE - 20);
    }
    for (const [id, g] of this.navis)
      if (!seen.has(id)) {
        g.root.destroy({ children: true });
        g.glow.destroy();
        this.navis.delete(id);
      }
  }

  private syncAnimals(): void {
    const st = this.state;
    const seen = new Set<number>();
    const boost = Math.max(1, 0.45 / this.cam.zoom);
    for (const a of st.animals) {
      seen.add(a.id);
      const tex = this.assets.animals[a.kind];
      let sp = this.animals.get(a.id);
      if (!sp) {
        sp = new Sprite(tex.alive);
        sp.anchor.set(0.5);
        this.pawnL.addChild(sp);
        this.animals.set(a.id, sp);
      }
      const m = a.mission >= 0 ? missionById(st, a.mission) : undefined;
      sp.visible = this.explored(a.x, a.y) && (!m || m.contact || !ACTIVE.includes(m.status));
      if (!sp.visible) continue;
      const dead = a.state === 'dead';
      sp.texture = dead ? tex.dead : tex.alive;
      sp.position.set(a.x * TILE, a.y * TILE);
      sp.rotation = a.heading;
      const bob = a.moving && !dead ? Math.sin(this.time * 14 + a.id) * 0.03 : 0;
      sp.scale.set(tex.scale * boost * (1 + bob));
      sp.alpha = dead ? 0.85 : 1;
    }
    for (const [id, sp] of this.animals)
      if (!seen.has(id)) {
        sp.destroy();
        this.animals.delete(id);
      }
  }

  private spawnTrail(x: number, y: number): void {
    const s = this.trailPool.pop() ?? new Sprite(this.soft);
    s.anchor.set(0.5);
    s.blendMode = 'add';
    s.tint = 0x3cf0c8;
    s.scale.set(0.16);
    s.position.set(x + (Math.random() - 0.5) * 6, y);
    s.alpha = 1;
    s.visible = true;
    this.lightL.addChild(s);
    this.trails.push({ s, life: 6 });
  }

  private updateTrails(dt: number): void {
    for (const t of this.trails) {
      t.life -= dt;
      t.s.alpha = Math.max(0, t.life / 6);
    }
    for (const t of this.trails.filter((t) => t.life <= 0)) {
      t.s.visible = false;
      this.lightL.removeChild(t.s);
      this.trailPool.push(t.s);
    }
    this.trails = this.trails.filter((t) => t.life > 0);
  }

  private syncAircraft(dt: number): void {
    const st = this.state;
    const seen = new Set<number>();
    for (const a of st.aircraft) {
      seen.add(a.id);
      let g = this.air.get(a.id);
      const isSamson = a.kind === 'samson';
      if (!g) {
        const tex = isSamson ? this.assets.samson : this.assets.valkyrie;
        const body = new Container();
        const hull = new Sprite(tex.body);
        hull.anchor.set(0.5);
        body.addChild(hull);
        const rotors: Sprite[] = [];
        if (isSamson)
          for (const oy of [-0.36, 0.36]) {
            const r = new Sprite(this.assets.samson.rotor);
            r.anchor.set(0.5);
            r.position.set(0, oy * 400);
            r.scale.set(1.15);
            body.addChild(r);
            rotors.push(r);
          }
        const shadow = new Sprite(tex.shadow);
        shadow.anchor.set(0.5);
        const beacon = new Sprite(this.soft);
        beacon.anchor.set(0.5);
        beacon.tint = 0xff3030;
        beacon.blendMode = 'add';
        beacon.scale.set(0.5);
        this.airL.addChild(body);
        this.airShadowL.addChild(shadow);
        this.lightL.addChild(beacon);
        g = { body, shadow, rotors, beacon, size: isSamson ? 3.6 : 6.5, texW: isSamson ? 480 : 640 };
        this.air.set(a.id, g);
      }
      const scale = ((g.size * TILE) / g.texW) * (1 + a.alt * 0.35);
      const lift = a.alt * 3 * TILE;
      g.body.position.set(a.x * TILE, a.y * TILE - lift);
      g.body.rotation = a.heading;
      g.body.scale.set(scale);
      g.shadow.position.set(a.x * TILE + lift * 0.6, a.y * TILE + lift * 0.2);
      g.shadow.rotation = a.heading;
      g.shadow.scale.set((g.size * TILE) / g.texW);
      g.shadow.alpha = 0.7 - a.alt * 0.35;
      const spin = a.phase === 'parked' ? 0 : a.phase === 'landed' && a.t > 15 ? 6 : 40;
      for (const r of g.rotors) r.rotation += dt * spin;
      g.beacon.position.copyFrom(g.body.position);
      g.beacon.alpha = Math.sin(this.time * 5) > 0.3 ? 1 : 0.1;
    }
    for (const [id, g] of this.air)
      if (!seen.has(id)) {
        g.body.destroy({ children: true });
        g.shadow.destroy();
        g.beacon.destroy();
        this.air.delete(id);
      }
  }

  private syncFx(dt: number): void {
    const g = this.fxG;
    g.clear();
    for (const b of this.bolts) {
      b.life -= dt;
      if (b.life <= 0) continue;
      if (b.arrow) {
        // Arrow flies along the path over its lifetime.
        const t = 1 - b.life / 0.45;
        const x = b.x1 + (b.x2 - b.x1) * t;
        const y = b.y1 + (b.y2 - b.y1) * t - Math.sin(t * Math.PI) * 16;
        const ang = Math.atan2(b.y2 - b.y1, b.x2 - b.x1);
        const ex = x - Math.cos(ang) * 12, ey = y - Math.sin(ang) * 12;
        g.moveTo(ex, ey).lineTo(x, y).stroke({ color: 0x6a4424, width: 1.6 });
        g.moveTo(ex, ey).lineTo(ex - Math.cos(ang - 0.5) * 4, ey - Math.sin(ang - 0.5) * 4).moveTo(ex, ey).lineTo(ex - Math.cos(ang + 0.5) * 4, ey - Math.sin(ang + 0.5) * 4).stroke({ color: 0xd04a3a, width: 1.4 });
      } else {
        const al = Math.min(1, b.life * 9);
        g.moveTo(b.x1, b.y1).lineTo(b.x2, b.y2).stroke({ color: b.hit ? 0xffe08a : 0xffffff, width: 2, alpha: al });
        g.circle(b.x1, b.y1, 4).fill({ color: 0xffd060, alpha: al });
      }
    }
    this.bolts = this.bolts.filter((b) => b.life > 0);
  }

  private missionLabel(m: Mission): string {
    const status: Record<string, string> = {
      proposed: 'Requested', boarding: 'Boarding', outbound: 'En route', onsite: 'On site', extract: 'Extracting', returning: 'Returning',
    };
    const threat = m.status === 'onsite' || m.status === 'extract' ? ` · threat ${Math.round(m.threat)}%` : '';
    return `${MISSION_NAMES[m.type]} · ${status[m.status] ?? ''}${m.contact ? threat : ' · no contact'}`;
  }

  private syncMarkers(): void {
    const st = this.state;
    const k = 1 / this.cam.zoom;
    const g = this.markerG;
    g.clear();
    if (this.showRadio)
      for (const b of st.buildings) {
        const d = BUILDINGS[b.def];
        if (!d.radio || !b.built) continue;
        const on = d.power >= 0 || b.powered;
        g.circle((b.x + d.w / 2) * TILE, (b.y + d.h / 2) * TILE, d.radio * TILE)
          .fill({ color: 0x4fd8c0, alpha: on ? 0.05 : 0.02 })
          .stroke({ color: on ? 0x4fd8c0 : 0xff6b6b, width: 2 * k, alpha: 0.7 });
      }
    const clan = st.clan;
    if (this.showTerritory && clan && st.pois.find((p) => p.kind === 'village')?.discovered)
      g.circle(clan.villageX * TILE, clan.villageY * TILE, clan.radius * TILE).fill({ color: 0x7fd0ff, alpha: 0.05 }).stroke({ color: 0x7fd0ff, width: 2 * k, alpha: 0.7 });
    for (const p of st.pois) {
      if (!p.discovered) continue;
      let c = this.poiMarks.get(p.id);
      if (!c) {
        c = new Container();
        const icon = new Sprite(this.poiTex[p.kind] ?? this.poiTex.grove);
        icon.anchor.set(0.5);
        icon.scale.set(0.5);
        const label = new Text({ text: p.name, style: { fontFamily: FONT, fontSize: 11, fill: 0xe8eef0, fontWeight: '600', stroke: { color: 0x000000, width: 3 } }, resolution: 3 });
        label.anchor.set(0.5, 0);
        label.position.set(0, 14);
        c.addChild(icon, label);
        this.markerL.addChild(c);
        this.poiMarks.set(p.id, c);
      }
      c.position.set((p.x + 0.5) * TILE, (p.y + 0.5) * TILE);
      c.scale.set(Math.max(0.8, Math.min(2.6, k * 0.9)));
      c.alpha = p.yield > 0 || p.kind === 'village' ? 1 : 0.45;
    }
    const seenM = new Set<number>();
    for (const m of st.missions) {
      const live = ACTIVE.includes(m.status) || m.status === 'proposed';
      if (!live) continue;
      seenM.add(m.id);
      const sx = (m.siteX + 0.5) * TILE;
      const sy = (m.siteY + 0.5) * TILE;
      const col = m.status === 'proposed' ? 0x8fb3d9 : m.contact ? 0xffc94a : 0xff8a5a;
      const heli = st.buildings.find((b) => b.def === 'helipad');
      if (heli && m.status !== 'proposed') {
        const hx = (heli.x + 1.5) * TILE;
        const hy = (heli.y + 1.5) * TILE;
        const lx = (m.lzX + 0.5) * TILE;
        const ly = (m.lzY + 0.5) * TILE;
        const len = Math.hypot(lx - hx, ly - hy);
        const dash = 14 * k;
        for (let d = 0; d < len; d += dash * 2) {
          const a = d / len;
          const b2 = Math.min(1, (d + dash) / len);
          g.moveTo(hx + (lx - hx) * a, hy + (ly - hy) * a).lineTo(hx + (lx - hx) * b2, hy + (ly - hy) * b2);
        }
        g.stroke({ color: col, width: 2 * k, alpha: 0.7 });
        if (m.useAircraft) {
          g.circle(lx, ly, 1.6 * TILE).stroke({ color: 0xffdd66, width: 2.5 * k, alpha: 0.9 });
          g.moveTo(lx - 0.6 * TILE, ly).lineTo(lx + 0.6 * TILE, ly).moveTo(lx, ly - 0.6 * TILE).lineTo(lx, ly + 0.6 * TILE).stroke({ color: 0xffdd66, width: 2 * k });
        }
      }
      const pulse = 1 + Math.sin(this.time * 3) * 0.08;
      g.circle(sx, sy, 6 * TILE * pulse).stroke({ color: col, width: 2.5 * k, alpha: 0.8 });
      let label = this.missionLabels.get(m.id);
      if (!label) {
        label = new Text({ text: '', style: { fontFamily: FONT, fontSize: 12, fill: 0xffffff, fontWeight: '700', stroke: { color: 0x000000, width: 4 } }, resolution: 3 });
        label.anchor.set(0.5, 1);
        this.markerL.addChild(label);
        this.missionLabels.set(m.id, label);
      }
      const text = this.missionLabel(m);
      if (label.text !== text) label.text = text;
      label.position.set(sx, sy - 6 * TILE * pulse - 4 * k);
      label.scale.set(Math.max(0.8, Math.min(3, k)));
      let lk = this.lastKnown.get(m.id);
      if (!m.contact && ['onsite', 'extract', 'outbound'].includes(m.status)) {
        if (!lk) {
          lk = new Text({ text: '?', style: { fontFamily: FONT, fontSize: 22, fill: 0xff8a5a, fontWeight: '800', stroke: { color: 0x000000, width: 4 } }, resolution: 3 });
          lk.anchor.set(0.5);
          this.markerL.addChild(lk);
          this.lastKnown.set(m.id, lk);
        }
        lk.visible = true;
        lk.position.set(m.lastKnownX * TILE, m.lastKnownY * TILE);
        lk.scale.set(Math.max(0.8, Math.min(3, k)) * (1 + Math.sin(this.time * 4) * 0.1));
      } else if (lk) lk.visible = false;
    }
    for (const [id, t] of this.missionLabels)
      if (!seenM.has(id)) {
        t.destroy();
        this.missionLabels.delete(id);
        this.lastKnown.get(id)?.destroy();
        this.lastKnown.delete(id);
      }
  }

  private updateBubbles(dt: number): void {
    for (const [key, b] of this.bubbles) {
      b.life -= dt;
      const p = this.targetPos(b.target);
      if (b.life <= 0 || !p) {
        b.root.destroy({ children: true });
        this.bubbles.delete(key);
        continue;
      }
      const k = Math.max(0.55, Math.min(1.6, 1 / this.cam.zoom));
      b.root.scale.set(k);
      b.root.position.set(p.x, p.y - p.h * this.zoomBoost() - (4.5 - b.life) * 2);
      b.root.alpha = Math.min(1, b.life / 0.6);
    }
  }

  private updateSelection(): void {
    const sel = this.selected;
    if (!sel) {
      this.selRing.visible = false;
      return;
    }
    if (sel.kind === 'building') {
      const b = buildingById(this.state, sel.id);
      if (!b) {
        this.selRing.visible = false;
        return;
      }
      const def = BUILDINGS[b.def];
      this.selRing.visible = true;
      this.selRing.position.set((b.x + def.w / 2) * TILE, (b.y + def.h / 2) * TILE);
      this.selRing.scale.set((Math.max(def.w, def.h) * TILE + 12) / 80);
      return;
    }
    if (sel.kind === 'tile') {
      this.selRing.visible = true;
      this.selRing.position.set((sel.x + 0.5) * TILE, (sel.y + 0.5) * TILE);
      this.selRing.scale.set(0.45);
      return;
    }
    const p = this.targetPos(sel);
    if (!p) {
      this.selRing.visible = false;
      return;
    }
    this.selRing.visible = true;
    this.selRing.position.set(p.x, p.y - (sel.kind === 'navi' ? 18 : 4) * this.zoomBoost());
    this.selRing.scale.set((sel.kind === 'navi' ? 0.75 : sel.kind === 'animal' ? 0.9 : 0.55) * this.zoomBoost());
  }
}

export type { Colonist };
