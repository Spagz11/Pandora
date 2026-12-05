import { MAP_H, MAP_W, START_HOUR } from './constants';
import { BUILDINGS, DEPTS, SKILLS, TRAIT_CONFLICTS, TRAIT_IDS, type ResKey, type Skill } from './defs';
import { FIRST_NAMES, LAST_NAMES } from './flavor';
import { Rng } from './rng';
import { generateWorld, idx, inBounds, rebuildCosts, refreshTile, T, V, type World } from './world';

export type Tone = 'info' | 'good' | 'warn' | 'bad';

export type TaskKind = 'wander' | 'sleep' | 'eat' | 'filter' | 'work' | 'build' | 'cut' | 'flee' | 'relax' | 'disembark';

export interface Task {
  kind: TaskKind;
  /** Building id or tile index depending on kind; -1 when unused. */
  target: number;
  stage: 'walk' | 'act';
  timer: number;
  label: string;
}

export interface Memory {
  id: string;
  text: string;
  mood: number;
  until: number;
}

export interface Colonist {
  id: number;
  name: string;
  dept: string;
  role: string;
  skin: number;
  hair: number;
  hairStyle: number;
  traits: string[];
  skills: Record<Skill, number>;
  /** Position in tile units (tile centre = n + 0.5). */
  x: number;
  y: number;
  path: number[];
  facing: 1 | -1;
  moving: boolean;
  food: number;
  rest: number;
  filter: number;
  health: number;
  mood: number;
  task: Task | null;
  workplace: string | null;
  bed: number;
  dead: boolean;
  indoor: boolean;
  memories: Memory[];
  breakdownUntil: number;
  /** -100 hardliner … +100 sympathizer. Hidden until Na'vi contact. */
  stance: number;
  needCheckAt: number;
  hidden: boolean;
  suffocating: boolean;
}

export interface Building {
  id: number;
  def: string;
  x: number;
  y: number;
  built: boolean;
  progress: number;
  /** Desired worker slots (workplaces only). */
  slots: number;
  powered: boolean;
  /** Production progress accumulator. */
  prod: number;
  /** Resources paid, refunded if cancelled. */
  paid: Partial<Record<ResKey, number>>;
}

export interface Aircraft {
  id: number;
  kind: 'shuttle';
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  phase: 'inbound' | 'landed' | 'outbound' | 'gone';
  t: number;
  heading: number;
  alt: number;
  cargo: Partial<Record<ResKey, number>>;
  passengers: number;
}

export interface LogEntry {
  time: number;
  text: string;
  tone: Tone;
  target?: Target;
}

export type Target = { kind: 'colonist'; id: number } | { kind: 'building'; id: number } | { kind: 'tile'; x: number; y: number };

export interface GameState {
  version: number;
  seed: number;
  world: World;
  /** Game minutes since the colony was founded (day 1 00:00 = 0). */
  time: number;
  speed: number;
  paused: boolean;
  colonists: Colonist[];
  buildings: Building[];
  aircraft: Aircraft[];
  nextId: number;
  res: Record<ResKey, number>;
  power: { gen: number; use: number; demand: number; stored: number; cap: number; short: boolean };
  air: number;
  jobs: { construction: number; forestry: number };
  log: LogEntry[];
  nextSupplyDay: number;
  rngState: number;
  flags: Record<string, number>;
}

export const STORAGE_CAP = { steel: 999, timber: 999, food: 400, filters: 120 };

export function rngOf(state: GameState): Rng {
  const r = new Rng(0);
  r.state = state.rngState;
  return r;
}

export function day(time: number): number {
  return Math.floor(time / 1440) + 1;
}

export function hourOf(time: number): number {
  return (time % 1440) / 60;
}

export function clockString(time: number): string {
  const m = Math.floor(time % 1440);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** 1 = full daylight, 0 = night. */
export function sunlight(time: number): number {
  const h = hourOf(time);
  if (h >= 7 && h < 18) return 1;
  if (h >= 5 && h < 7) return (h - 5) / 2;
  if (h >= 18 && h < 20.5) return 1 - (h - 18) / 2.5;
  return 0;
}

export function buildingById(state: GameState, id: number): Building | undefined {
  return state.buildings.find((b) => b.id === id);
}

export function colonistById(state: GameState, id: number): Colonist | undefined {
  return state.colonists.find((c) => c.id === id);
}

export function blocksFn(state: GameState): (id: number) => boolean {
  return (id: number) => {
    const b = buildingById(state, id);
    return !!b && b.built && !!BUILDINGS[b.def].blocks;
  };
}

export function refreshArea(state: GameState, x: number, y: number, w: number, h: number): void {
  const fn = blocksFn(state);
  for (let yy = y; yy < y + h; yy++)
    for (let xx = x; xx < x + w; xx++)
      if (inBounds(state.world, xx, yy)) refreshTile(state.world, idx(state.world.w, xx, yy), fn);
}

export type PlaceCheck = { ok: boolean; reason?: string; trees: number };

export function canPlace(state: GameState, defId: string, x: number, y: number, ignoreCost = false): PlaceCheck {
  const def = BUILDINGS[defId];
  const wd = state.world;
  let trees = 0;
  for (let yy = y; yy < y + def.h; yy++)
    for (let xx = x; xx < x + def.w; xx++) {
      if (!inBounds(wd, xx, yy)) return { ok: false, reason: 'Off the map', trees };
      const i = idx(wd.w, xx, yy);
      const t = wd.terrain[i];
      if (t === T.Deep || t === T.Shallow) return { ok: false, reason: 'Water', trees };
      if (t === T.Rock) return { ok: false, reason: 'Solid rock', trees };
      if (wd.bld[i] >= 0) return { ok: false, reason: 'Occupied', trees };
      const v = wd.veg[i];
      if (v === V.Giant) return { ok: false, reason: 'Great tree in the way', trees };
      if (v === V.Boulder) return { ok: false, reason: 'Boulder in the way', trees };
      if (v === V.Tree) trees++;
    }
  if (!ignoreCost) {
    for (const [k, v] of Object.entries(def.cost) as [ResKey, number][])
      if (state.res[k] < v) return { ok: false, reason: `Not enough ${k}`, trees };
  }
  return { ok: true, trees };
}

export function placeBuilding(state: GameState, defId: string, x: number, y: number, instant: boolean): Building {
  const def = BUILDINGS[defId];
  const wd = state.world;
  const b: Building = {
    id: state.nextId++,
    def: defId,
    x,
    y,
    built: instant,
    progress: instant ? def.work : 0,
    slots: def.slots ? (instant ? def.slots : 0) : 0,
    powered: false,
    prod: 0,
    paid: {},
  };
  if (!instant) {
    for (const [k, v] of Object.entries(def.cost) as [ResKey, number][]) {
      state.res[k] -= v;
      b.paid[k] = v;
    }
  }
  for (let yy = y; yy < y + def.h; yy++)
    for (let xx = x; xx < x + def.w; xx++) {
      const i = idx(wd.w, xx, yy);
      wd.bld[i] = b.id;
      const v = wd.veg[i];
      if (v === V.Bush || v === V.Glow) wd.veg[i] = V.None;
      if (v === V.Tree) {
        if (instant) wd.veg[i] = V.None;
        else wd.marks[i] = 1;
      }
    }
  state.buildings.push(b);
  refreshArea(state, x, y, def.w, def.h);
  return b;
}

export function removeBuilding(state: GameState, b: Building, refundFraction: number): void {
  const def = BUILDINGS[b.def];
  const wd = state.world;
  for (const [k, v] of Object.entries(b.paid) as [ResKey, number][]) state.res[k] += Math.floor(v * refundFraction);
  for (let yy = b.y; yy < b.y + def.h; yy++)
    for (let xx = b.x; xx < b.x + def.w; xx++) wd.bld[idx(wd.w, xx, yy)] = -1;
  state.buildings = state.buildings.filter((o) => o !== b);
  for (const c of state.colonists) {
    if (c.bed === b.id) c.bed = -1;
    if (c.workplace === `b:${b.id}`) c.workplace = null;
    if (c.task && c.task.target === b.id && c.task.kind !== 'cut') c.task = null;
  }
  refreshArea(state, b.x, b.y, def.w, def.h);
}

export function buildingAtTile(state: GameState, x: number, y: number): Building | undefined {
  if (!inBounds(state.world, x, y)) return undefined;
  const id = state.world.bld[idx(state.world.w, x, y)];
  return id >= 0 ? buildingById(state, id) : undefined;
}

export function isIndoorTile(state: GameState, x: number, y: number): boolean {
  const b = buildingAtTile(state, Math.floor(x), Math.floor(y));
  return !!b && b.built && !!BUILDINGS[b.def].sealed;
}

function pickTraits(rng: Rng): string[] {
  const out: string[] = [];
  const count = rng.int(2, 3);
  let guard = 0;
  while (out.length < count && guard++ < 50) {
    const t = rng.pick(TRAIT_IDS);
    if (out.includes(t)) continue;
    if (TRAIT_CONFLICTS.some(([a, b]) => (a === t && out.includes(b)) || (b === t && out.includes(a)))) continue;
    out.push(t);
  }
  return out;
}

const SKIN_TONES = [0xf1c9a5, 0xe0ac84, 0xc68863, 0x9c6644, 0x70462c, 0x4e3020];
const HAIR_COLORS = [0x1e1a17, 0x3b2a1e, 0x6b4a2b, 0xa8763e, 0xd8b56a, 0x8a8a8a, 0x7a2f1d];

export function makeColonist(state: GameState, rng: Rng, deptId: string, roleIdx: number, x: number, y: number): Colonist {
  const dept = DEPTS[deptId];
  const role = dept.roles[roleIdx % dept.roles.length];
  const skills = {} as Record<Skill, number>;
  for (const s of SKILLS) skills[s] = Math.max(0, Math.min(20, (role.skills[s] ?? rng.int(1, 4)) + rng.int(-1, 2)));
  const used = new Set(state.colonists.map((c) => c.name));
  let name = '';
  for (let k = 0; k < 20; k++) {
    name = `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`;
    if (!used.has(name)) break;
  }
  return {
    id: state.nextId++,
    name,
    dept: deptId,
    role: role.name,
    skin: rng.pick(SKIN_TONES),
    hair: rng.pick(HAIR_COLORS),
    hairStyle: rng.int(0, 3),
    traits: pickTraits(rng),
    skills,
    x,
    y,
    path: [],
    facing: 1,
    moving: false,
    food: rng.range(70, 90),
    rest: rng.range(75, 95),
    filter: 100,
    health: 100,
    mood: 60,
    task: null,
    workplace: null,
    bed: -1,
    dead: false,
    indoor: false,
    memories: [],
    breakdownUntil: 0,
    stance: rng.int(-40, 40),
    needCheckAt: 0,
    hidden: false,
    suffocating: false,
  };
}

export function newGame(seed: number): GameState {
  const world = generateWorld(seed, MAP_W, MAP_H);
  const state: GameState = {
    version: 1,
    seed,
    world,
    time: START_HOUR * 60,
    speed: 1,
    paused: false,
    colonists: [],
    buildings: [],
    aircraft: [],
    nextId: 1,
    res: { steel: 200, timber: 30, food: 90, filters: 30 },
    power: { gen: 0, use: 0, demand: 0, stored: 0, cap: 0, short: false },
    air: 100,
    jobs: { construction: 2, forestry: 1 },
    log: [],
    nextSupplyDay: 16,
    rngState: (seed * 2654435761) >>> 0,
    flags: {},
  };
  const cx = Math.floor(MAP_W / 2);
  const cy = Math.floor(MAP_H / 2);
  placeBuilding(state, 'pad', cx - 2, cy - 2, true);
  placeBuilding(state, 'habitat', cx - 7, cy - 6, true);
  placeBuilding(state, 'scrubber', cx + 3, cy - 6, true);
  placeBuilding(state, 'generator', cx + 6, cy - 6, true);
  rebuildCosts(world, blocksFn(state));

  // The colonists arrive by shuttle; they spawn when it lands.
  const rng = rngOf(state);
  const roster: [string, number][] = [
    ['ops', 0], ['ops', 1], ['sci', 0], ['sci', 1], ['sec', 0], ['med', 0],
  ];
  for (const [d, r] of roster) {
    const c = makeColonist(state, rng, d, r, cx + 0.5, cy + 0.5);
    c.hidden = true;
    state.colonists.push(c);
  }
  state.rngState = rng.state;
  launchShuttle(state, {}, 0);
  state.flags.introPending = 1;
  return state;
}

export function launchShuttle(state: GameState, cargo: Partial<Record<ResKey, number>>, passengers: number): Aircraft {
  const pad = state.buildings.find((b) => b.def === 'pad')!;
  const toX = pad.x + 2;
  const toY = pad.y + 2;
  const fromX = toX - 70;
  const fromY = toY + 45;
  const a: Aircraft = {
    id: state.nextId++,
    kind: 'shuttle',
    x: fromX,
    y: fromY,
    fromX,
    fromY,
    toX,
    toY,
    phase: 'inbound',
    t: 0,
    heading: Math.atan2(toY - fromY, toX - fromX),
    alt: 1,
    cargo,
    passengers,
  };
  state.aircraft.push(a);
  return a;
}
