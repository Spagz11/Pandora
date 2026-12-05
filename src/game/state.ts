import { MAP_H, MAP_W, START_HOUR } from './constants';
import { BUILDINGS, DEPTS, SKILLS, TRAIT_CONFLICTS, TRAIT_IDS, type ResKey, type Skill } from './defs';
import { FIRST_NAMES, LAST_NAMES } from './flavor';
import { Rng } from './rng';
import { generateWorld, idx, inBounds, rebuildCosts, refreshTile, reveal, T, V, type World } from './world';

export type Tone = 'info' | 'good' | 'warn' | 'bad';

export type TaskKind = 'wander' | 'sleep' | 'eat' | 'filter' | 'work' | 'build' | 'cut' | 'flee' | 'relax' | 'disembark' | 'board' | 'mission' | 'heal' | 'shelter';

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
  /** Mission id while assigned to an expedition, else -1. */
  mission: number;
  /** Game minutes until this colonist can fire again. */
  fireCd: number;
  /** Untreated wound severity 0..100; caps health until it heals. */
  injury: number;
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
  kind: 'shuttle' | 'samson';
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  phase: 'inbound' | 'landed' | 'outbound' | 'gone' | 'parked' | 'flying';
  t: number;
  heading: number;
  alt: number;
  cargo: Partial<Record<ResKey, number>>;
  passengers: number;
  /** Samson only: where it's headed and for which mission. */
  dest?: 'site' | 'home';
  mission?: number;
}

export type MissionType = 'samples' | 'scout' | 'salvage' | 'contact';
export type MissionStatus =
  | 'proposed' | 'boarding' | 'outbound' | 'onsite' | 'extract' | 'returning' | 'done' | 'aborted' | 'failed' | 'denied' | 'expired';
export type Roe = 'avoid' | 'defend' | 'free';

export interface MissionEvent {
  time: number;
  text: string;
  tone: Tone;
  heard: boolean;
}

export interface Mission {
  id: number;
  type: MissionType;
  status: MissionStatus;
  dept: string;
  proposer: number;
  reason: string;
  siteX: number;
  siteY: number;
  siteName: string;
  poi: number;
  lzX: number;
  lzY: number;
  team: number[];
  leader: number;
  useAircraft: boolean;
  roe: Roe;
  threat: number;
  danger: number;
  progress: number;
  goal: number;
  found: number;
  created: number;
  expires: number;
  started: number;
  ended: number;
  waypoints: number[];
  spareFilters: number;
  rations: number;
  contact: boolean;
  lastKnownX: number;
  lastKnownY: number;
  events: MissionEvent[];
  outcome: string;
  nextEventAt: number;
  nextReportAt: number;
  predators: number;
  injuries: number;
  deaths: number;
  boardDeadline: number;
  /** Time of the last objective progress, to detect stalls. */
  progressAt: number;
  /** When the team first went out of radio range (for a short grace period). */
  silentSince: number;
}

export interface Poi {
  id: number;
  kind: 'grove' | 'crash' | 'spring' | 'cave' | 'village';
  x: number;
  y: number;
  name: string;
  discovered: boolean;
  /** Remaining yield; 0 = exhausted. */
  yield: number;
}

export type AnimalKind = 'thanator' | 'viperwolf' | 'hammerhead';

export interface Animal {
  id: number;
  kind: AnimalKind;
  x: number;
  y: number;
  hp: number;
  state: 'roam' | 'rest' | 'stalk' | 'charge' | 'attack' | 'flee' | 'dead';
  target: number;
  path: number[];
  facing: 1 | -1;
  heading: number;
  moving: boolean;
  timer: number;
  repath: number;
  mission: number;
  fleeX: number;
  fleeY: number;
  /** Home range centre for wild animals. */
  homeX: number;
  homeY: number;
  /** Pack or herd id (0 = solitary). */
  pack: number;
  /** Target is a colonist (default) or a Na'vi. */
  preyNavi?: boolean;
}

export type NaviRole = 'chief' | 'tsahik' | 'warleader' | 'healer' | 'hunter' | 'gatherer' | 'warrior';

export interface Navi {
  id: number;
  name: string;
  role: NaviRole;
  notable: boolean;
  look: number;
  x: number;
  y: number;
  path: number[];
  facing: 1 | -1;
  moving: boolean;
  hp: number;
  /** What they're doing right now. */
  activity: 'home' | 'hunt' | 'gather' | 'watch' | 'raid' | 'trade' | 'visit' | 'flee' | 'patient';
  tx: number;
  ty: number;
  timer: number;
  group: number;
  fireCd: number;
  dead: boolean;
  hidden: boolean;
}

export interface ClanMemory {
  time: number;
  text: string;
  delta: number;
}

export interface Clan {
  name: string;
  villageX: number;
  villageY: number;
  radius: number;
  attitude: number;
  aware: boolean;
  contacted: boolean;
  memories: ClanMemory[];
  /** Grievances accumulated today (shown as one memory line per day). */
  pending: Record<string, { text: string; delta: number }>;
  nextRaid: number;
  nextTrade: number;
  nextWatch: number;
  raidActive: number;
  treesCutCounted: number;
}

export interface Decision {
  id: number;
  kind: 'trade' | 'aid';
  title: string;
  text: string;
  expires: number;
  give: Partial<Record<ResKey, number>>;
  get: Partial<Record<ResKey, number>>;
  navi: number[];
}

export type Storyteller = 'frontier' | 'planet' | 'reckoning';

export interface LogEntry {
  time: number;
  text: string;
  tone: Tone;
  target?: Target;
}

export type Target =
  | { kind: 'colonist'; id: number }
  | { kind: 'building'; id: number }
  | { kind: 'navi'; id: number }
  | { kind: 'animal'; id: number }
  | { kind: 'tile'; x: number; y: number };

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
  missions: Mission[];
  pois: Poi[];
  animals: Animal[];
  navi: Navi[];
  clan: Clan | null;
  decisions: Decision[];
  storyteller: Storyteller;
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

export const STORAGE_CAP = { steel: 999, timber: 999, food: 400, filters: 120, samples: 500, medicine: 100 };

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
    mission: -1,
    fireCd: 0,
    injury: 0,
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
    missions: [],
    pois: [],
    animals: [],
    navi: [],
    clan: null,
    decisions: [],
    storyteller: 'planet',
    nextId: 1,
    res: { steel: 200, timber: 30, food: 90, filters: 30, samples: 0, medicine: 10 },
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
  placeBuilding(state, 'helipad', cx + 4, cy + 1, true);
  rebuildCosts(world, blocksFn(state));
  reveal(world, cx, cy, 24);
  generatePois(state);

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
  // The colony's own Samson flies the first team in and stays.
  const heli = state.buildings.find((b) => b.def === 'helipad')!;
  const toX = heli.x + 1.5;
  const toY = heli.y + 1.5;
  state.aircraft.push({
    id: state.nextId++, kind: 'samson', x: toX - 60, y: toY + 40, fromX: toX - 60, fromY: toY + 40, toX, toY,
    phase: 'inbound', t: 0, heading: 0, alt: 1, cargo: {}, passengers: 0,
  });
  state.flags.introPending = 1;
  return state;
}

const POI_NAMES: Record<Poi['kind'], string[]> = {
  grove: ['Glowgrove', 'Spiral Grove', 'Whispering Grove', 'Lumen Thicket'],
  crash: ['Prospector Wreck', 'Lost Survey Drone', 'Downed Cargo Pod', 'Crashed Scorpion'],
  spring: ['Blue Springs', 'Mist Pools', 'Fernwater'],
  cave: ['Hollow Rock', 'Echo Caves', 'Root Caverns'],
  village: [],
};

function compass(dx: number, dy: number): string {
  const a = (Math.atan2(dy, dx) * 180) / Math.PI;
  const dirs = ['East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest', 'North', 'Northeast'];
  return dirs[(Math.round(a / 45) + 8) % 8];
}

export { compass };

/** Scatter points of interest through the jungle; most start hidden under the fog. */
export function generatePois(state: GameState): void {
  const wd = state.world;
  const rng = new Rng(state.seed ^ 0x9e3779b9);
  const cx = wd.w / 2;
  const cy = wd.h / 2;
  const kinds: Poi['kind'][] = ['grove', 'grove', 'crash', 'crash', 'spring', 'cave', 'grove', 'crash', 'spring', 'cave', 'grove'];
  const used: Record<string, number> = {};
  for (const kind of kinds) {
    for (let tries = 0; tries < 200; tries++) {
      const a = rng.next() * Math.PI * 2;
      const d = rng.range(22, 82);
      const x = Math.floor(cx + Math.cos(a) * d);
      const y = Math.floor(cy + Math.sin(a) * d);
      if (!inBounds(wd, x, y) || x < 4 || y < 4 || x > wd.w - 5 || y > wd.h - 5) continue;
      const i = idx(wd.w, x, y);
      const t = wd.terrain[i];
      if (t === T.Deep || t === T.Shallow || t === T.Rock) continue;
      if (kind === 'cave' && wd.terrain.slice(i - 3, i + 3).every((v) => v !== T.Rock)) {
        // Caves prefer rocky ground nearby, but accept anywhere after many tries.
        if (tries < 120) continue;
      }
      if (state.pois.some((p) => Math.hypot(p.x - x, p.y - y) < 18)) continue;
      const names = POI_NAMES[kind];
      const n = used[kind] ?? 0;
      used[kind] = n + 1;
      const base = names[n % names.length];
      state.pois.push({
        id: state.nextId++, kind, x, y, name: base, discovered: false,
        yield: kind === 'crash' ? rng.int(60, 110) : rng.int(10, 18),
      });
      break;
    }
  }
}

/** Bring older saves up to date with fields added in later phases. */
export function migrate(state: GameState): void {
  const wd = state.world;
  state.missions ??= [];
  state.pois ??= [];
  state.animals ??= [];
  state.res.samples ??= 0;
  state.res.medicine ??= 10;
  state.power.demand ??= 0;
  state.navi ??= [];
  state.clan ??= null;
  state.decisions ??= [];
  state.storyteller ??= 'planet';
  for (const c of state.colonists) {
    c.mission ??= -1;
    c.fireCd ??= 0;
    c.injury ??= 0;
    c.skills.social ??= 3;
  }
  for (const a of state.animals) {
    a.homeX ??= a.x;
    a.homeY ??= a.y;
    a.pack ??= 0;
  }
  if (!wd.explored || wd.explored.length !== wd.w * wd.h) {
    wd.explored = new Uint8Array(wd.w * wd.h);
    reveal(wd, wd.w / 2, wd.h / 2, 24);
  }
  if (!state.buildings.some((b) => b.def === 'helipad')) {
    const cx = Math.floor(wd.w / 2);
    const cy = Math.floor(wd.h / 2);
    outer: for (let r = 0; r < 12; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const x = cx + 4 + dx;
          const y = cy + 1 + dy;
          if (canPlace(state, 'helipad', x, y, true).ok && canPlace(state, 'helipad', x, y, true).trees === 0) {
            placeBuilding(state, 'helipad', x, y, true);
            break outer;
          }
        }
  }
  if (!state.pois.length) generatePois(state);
  if (!state.aircraft.some((a) => a.kind === 'samson')) {
    const heli = state.buildings.find((b) => b.def === 'helipad');
    if (heli) {
      const x = heli.x + 1.5;
      const y = heli.y + 1.5;
      state.aircraft.push({ id: state.nextId++, kind: 'samson', x, y, fromX: x, fromY: y, toX: x, toY: y, phase: 'parked', t: 0, heading: -Math.PI / 2, alt: 0, cargo: {}, passengers: 0 });
    }
  }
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
