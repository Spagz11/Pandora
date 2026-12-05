import { makeNoise, type Noise } from './noise';
import { hash2, Rng } from './rng';

/** Terrain types. */
export const T = {
  Floor: 0,
  Moss: 1,
  Mud: 2,
  Shallow: 3,
  Deep: 4,
  Rock: 5,
  Gravel: 6,
} as const;

/** Vegetation / object types on a tile. */
export const V = {
  None: 0,
  Bush: 1,
  Tree: 2,
  Glow: 3,
  Giant: 4,
  Boulder: 5,
} as const;

export const TERRAIN_NAMES = ['Jungle floor', 'Moss', 'Mud', 'Shallow water', 'Deep water', 'Rock', 'Gravel'];
export const VEG_NAMES = ['', 'Fern', 'Tree', 'Glow plant', 'Great tree', 'Boulder'];

export interface World {
  w: number;
  h: number;
  seed: number;
  terrain: Uint8Array;
  veg: Uint8Array;
  /** Visual variant per tile. */
  vvar: Uint8Array;
  /** Building id occupying tile, or -1. */
  bld: Int32Array;
  /** 1 = tree marked for cutting. */
  marks: Uint8Array;
  /** 1 = explored (fog of war lifted). */
  explored: Uint8Array;
  /** Movement cost; 0 = blocked. Derived, rebuilt on load. */
  cost: Float32Array;
}

export interface Fields {
  e: number; // elevation
  m: number; // moisture
  r: number; // river ridge distance (0 = river centre)
  d: number; // distance to map centre in tiles
}

export function sampleFields(noise: Noise, w: number, h: number, x: number, y: number): Fields {
  const e = noise.fbm(x / 38, y / 38, 4);
  const m = noise.fbm(x / 22 + 100, y / 22 - 50, 4);
  const r = Math.abs(noise.fbm(x / 70 + 300, y / 70 + 300, 3) - 0.5);
  const d = Math.hypot(x - w / 2, y - h / 2);
  return { e, m, r, d };
}

export const CLEARING_R = 11;

/** Terrain classification shared by tile generation and ground painting. */
export function classify(f: Fields): number {
  const nearBase = f.d < CLEARING_R + 4;
  if (f.d < CLEARING_R) return T.Gravel;
  if (!nearBase) {
    if (f.r < 0.009) return T.Deep;
    if (f.r < 0.019) return T.Shallow;
    if (f.e > 0.7) return T.Rock;
    if (f.r < 0.03 && f.m > 0.5) return T.Mud;
  }
  if (f.m > 0.54) return T.Moss;
  return T.Floor;
}

export function idx(w: number, x: number, y: number): number {
  return y * w + x;
}

export function generateWorld(seed: number, w: number, h: number): World {
  const noise = makeNoise(seed);
  const rng = new Rng(seed ^ 0x5bd1e995);
  const n = w * h;
  const world: World = {
    w,
    h,
    seed,
    terrain: new Uint8Array(n),
    veg: new Uint8Array(n),
    vvar: new Uint8Array(n),
    bld: new Int32Array(n).fill(-1),
    marks: new Uint8Array(n),
    explored: new Uint8Array(n),
    cost: new Float32Array(n),
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = idx(w, x, y);
      const f = sampleFields(noise, w, h, x + 0.5, y + 0.5);
      const t = classify(f);
      world.terrain[i] = t;
      world.vvar[i] = Math.floor(hash2(x, y, seed) * 256);

      if (t === T.Deep || t === T.Shallow || t === T.Gravel) continue;
      if (t === T.Rock) {
        if (rng.chance(0.18)) world.veg[i] = V.Boulder;
        continue;
      }
      // Thin vegetation near the clearing so the base has breathing room.
      const edge = Math.min(1, Math.max(0, (f.d - CLEARING_R) / 10));
      const density = (0.25 + Math.max(0, f.m - 0.35) * 1.4) * edge;
      const roll = rng.next();
      if (roll < density * 0.55) world.veg[i] = V.Tree;
      else if (roll < density * 0.55 + 0.035 * edge) world.veg[i] = V.Glow;
      else if (roll < density * 0.55 + 0.035 * edge + 0.22 * edge) world.veg[i] = V.Bush;
    }
  }

  // Great trees: rare, spaced out, in moist jungle away from the base.
  const giants = Math.floor((w * h) / 2600);
  for (let k = 0; k < giants * 4 && k < 4000; k++) {
    const x = rng.int(4, w - 5);
    const y = rng.int(4, h - 5);
    const i = idx(w, x, y);
    const f = sampleFields(noise, w, h, x + 0.5, y + 0.5);
    if (f.d < CLEARING_R + 14) continue;
    const t = world.terrain[i];
    if (t !== T.Floor && t !== T.Moss) continue;
    let ok = true;
    for (let dy = -6; dy <= 6 && ok; dy++)
      for (let dx = -6; dx <= 6; dx++)
        if (world.veg[idx(w, x + dx, y + dy)] === V.Giant) {
          ok = false;
          break;
        }
    if (!ok) continue;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) world.veg[idx(w, x + dx, y + dy)] = V.None;
    world.veg[i] = V.Giant;
  }

  rebuildCosts(world);
  return world;
}

export function terrainCost(t: number): number {
  switch (t) {
    case T.Deep:
    case T.Rock:
      return 0;
    case T.Shallow:
      return 3;
    case T.Mud:
      return 2;
    case T.Gravel:
      return 0.85;
    default:
      return 1;
  }
}

/** Recompute movement cost of one tile. `blockedByBuilding` is supplied by the caller. */
export function refreshTile(world: World, i: number, buildingBlocks: (id: number) => boolean): void {
  let c = terrainCost(world.terrain[i]);
  const v = world.veg[i];
  if (v === V.Tree || v === V.Giant || v === V.Boulder) c = 0;
  else if (v === V.Bush && c > 0) c *= 1.4;
  const b = world.bld[i];
  if (b >= 0 && c > 0) {
    if (buildingBlocks(b)) c = 0;
    else c = 0.8;
  }
  world.cost[i] = c;
}

export function rebuildCosts(world: World, buildingBlocks: (id: number) => boolean = () => false): void {
  for (let i = 0; i < world.w * world.h; i++) refreshTile(world, i, buildingBlocks);
}

/** Lift the fog in a circle. Returns true if anything new was revealed. */
export function reveal(world: World, cx: number, cy: number, r: number): boolean {
  let changed = false;
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(world.w - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(world.h - 1, Math.ceil(cy + r));
  const r2 = r * r;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy > r2) continue;
      const i = y * world.w + x;
      if (!world.explored[i]) {
        world.explored[i] = 1;
        changed = true;
      }
    }
  return changed;
}

export function inBounds(world: World, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < world.w && y < world.h;
}
