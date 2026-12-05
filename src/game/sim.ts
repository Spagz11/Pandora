import { GAME_MIN_PER_SEC, SUPPLY_INTERVAL_DAYS, WALK_SPEED } from './constants';
import { BUILDINGS, TRAITS, type ResKey, type Skill } from './defs';
import { FLAVOR } from './flavor';
import { findPath } from './path';
import {
  buildingById, day, hourOf, isIndoorTile, launchShuttle, makeColonist, refreshArea, rngOf, STORAGE_CAP, sunlight,
  type Building, type Colonist, type GameState, type LogEntry, type Target, type TaskKind, type Tone,
} from './state';
import { idx, inBounds, refreshTile, V } from './world';
import { blocksFn, type Mission } from './state';
import type { Rng } from './rng';
import { missionAnimalNews, missionColonist, updateMissions } from './missions';
import { colonistCombat, hostilesNear, shotHooks, turretCombat } from './combat';
import { clanEvent, expireDecisions, inTerritory, onNaviShot, onNewDayClan, populateClan, raidOn, updateClan, updatePatients } from './navi';
import { ANIMALS, hooks, populateWildlife, replenishWildlife, updateAnimals } from './wildlife';
import type { Animal, Decision } from './state';

export interface SimEvents {
  bubble(target: Target, text: string, tone?: Tone): void;
  logged(entry: LogEntry, pause: boolean): void;
  /** A new mission request has arrived. */
  request?(m: Mission): void;
  /** A gunshot, for tracer effects. Coordinates in tiles. */
  shot?(x1: number, y1: number, x2: number, y2: number, hit: boolean): void;
  /** A Na'vi arrow, for effects. */
  arrow?(x1: number, y1: number, x2: number, y2: number, hit: boolean): void;
  /** A trade offer or plea for help that needs an answer. */
  decision?(d: Decision): void;
}

let curState: GameState | null = null;
let curEv: SimEvents | null = null;
let hooksInstalled = false;

function installHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;
  const baseNews = (a: Animal, text: string, tone: Tone, c?: Colonist) => {
    const st = curState!, ev = curEv!;
    const key = `animalnews${a.pack || a.id}`;
    if ((st.flags[key] ?? 0) > st.time) return;
    st.flags[key] = st.time + 240;
    addLog(st, ev, text, tone, c ? { kind: 'colonist', id: c.id } : undefined);
  };
  hooks.onCharge = (a, c) => {
    const st = curState!, ev = curEv!;
    if (a.mission >= 0 || c.mission >= 0) return missionAnimalNews(st, ev, a, 'charge', c);
    ev.bubble({ kind: 'colonist', id: c.id }, a.kind === 'viperwolf' ? 'Viperwolves!' : a.kind === 'hammerhead' ? 'Hammerhead! Move!' : 'Thanator! Run!', 'bad');
    baseNews(a, `${ANIMALS[a.kind].name}${a.kind === 'viperwolf' ? ' pack' : ''} attacking ${c.name.split(' ')[0]} near the outpost!`, 'bad', c);
    c.needCheckAt = 0;
  };
  hooks.onAttack = (a, c) => {
    if (a.mission >= 0 || c.mission >= 0) return missionAnimalNews(curState!, curEv!, a, 'attack', c);
    curEv!.bubble({ kind: 'colonist', id: c.id }, 'Aaargh!', 'bad');
  };
  hooks.onKill = (a, c) => {
    if (a.mission >= 0 || c.mission >= 0) missionAnimalNews(curState!, curEv!, a, 'kill', c);
  };
  hooks.onFlee = (a) => {
    if (a.mission >= 0) missionAnimalNews(curState!, curEv!, a, 'flee', null);
  };
  hooks.onDeath = (a) => {
    const st = curState!, ev = curEv!;
    if (a.mission >= 0) missionAnimalNews(st, ev, a, 'death', null);
    else baseNews(a, `A ${ANIMALS[a.kind].name.toLowerCase()} was killed${inTerritory(st, a.x, a.y) ? ' in clan territory' : ''}.`, 'info');
    if (inTerritory(st, a.x, a.y)) clanEvent(st, ev, `hunt${a.kind}`, a.kind === 'thanator' ? 'A sacred great predator was killed by the strangers' : `The strangers killed a ${a.kind} in their forest`, a.kind === 'thanator' ? -4 : -1.5);
  };
  shotHooks.onNaviHit = (n, killed, by) => onNaviShot(curState!, n, killed, by, curEv!);
}

const PRIORITY: Record<TaskKind, number> = {
  flee: 6, filter: 5, eat: 4, sleep: 3, disembark: 3, work: 2, build: 2, cut: 2, relax: 1, wander: 0, board: 7, mission: 7, heal: 4.5, shelter: 6.5,
};

/** The workshop stops making filters once this many are in stock, to save steel. */
export const FILTER_TARGET = 50;

/** Air quality below which sealed rooms no longer count as breathable. */
const AIR_SAFE = 35;

export function addLog(state: GameState, ev: SimEvents, text: string, tone: Tone = 'info', target?: Target, pause = false): void {
  const entry: LogEntry = { time: state.time, text, tone, target };
  state.log.push(entry);
  if (state.log.length > 250) state.log.splice(0, state.log.length - 250);
  ev.logged(entry, pause);
  if (pause) state.paused = true;
}

export function alive(state: GameState): Colonist[] {
  return state.colonists.filter((c) => !c.dead && !c.hidden);
}

/** Living colonists at the outpost (not away on an expedition). */
export function atBase(state: GameState): Colonist[] {
  return state.colonists.filter((c) => !c.dead && !c.hidden && c.mission < 0);
}

/** Advance the simulation by `realDt` seconds of wall-clock time. */
export function advance(state: GameState, realDt: number, ev: SimEvents): void {
  if (state.paused) return;
  let gm = Math.min(realDt, 0.25) * GAME_MIN_PER_SEC * state.speed;
  const rng = rngOf(state);
  curState = state;
  curEv = ev;
  installHooks();
  if (!state.flags.populated) {
    state.flags.populated = 1;
    populateWildlife(state, rng);
    populateClan(state, rng);
  }
  while (gm > 1e-6) {
    const dt = Math.min(gm, 0.25);
    step(state, dt, ev, rng);
    gm -= dt;
    if (state.paused) break;
  }
  state.rngState = rng.state;
}

function step(state: GameState, dt: number, ev: SimEvents, rng: Rng): void {
  const before = state.time;
  state.time += dt;
  if (day(before) !== day(state.time)) onNewDay(state, ev, rng);

  updateAircraft(state, dt, ev, rng);
  updateMissions(state, dt, ev, rng);
  updateAnimals(state, dt, ev, rng);
  updateClan(state, dt, ev, rng);
  updatePatients(state, dt, ev, rng);
  turretCombat(state, dt, ev, rng);
  if ((state.flags.nextDecisionCheck ?? 0) <= state.time) {
    state.flags.nextDecisionCheck = state.time + 5;
    expireDecisions(state, ev);
  }
  updatePower(state, dt);
  updateAir(state, dt, ev);

  if ((state.flags.nextAssign ?? 0) <= state.time) {
    state.flags.nextAssign = state.time + 10;
    assignJobs(state);
    assignBeds(state);
  }

  for (const c of state.colonists) updateColonist(state, c, dt, ev, rng);
}

/* ------------------------------------------------------------------ days */

function onNewDay(state: GameState, ev: SimEvents, rng: Rng): void {
  const d = day(state.time);
  addLog(state, ev, `Day ${d} begins.`, 'info');
  onNewDayClan(state, ev, rng);
  replenishWildlife(state, rng);
  state.flags.autosaveDue = 1;
  if (d === state.nextSupplyDay - 1) addLog(state, ev, `${FLAVOR.shuttle} due tomorrow with supplies.`, 'info');
  if (d >= state.nextSupplyDay) {
    const freeBeds = countBeds(state) - alive(state).length;
    const passengers = Math.max(0, Math.min(2, freeBeds));
    launchShuttle(state, { steel: 120, food: 60, filters: 30, timber: 0, medicine: 10 }, passengers);
    state.nextSupplyDay += SUPPLY_INTERVAL_DAYS;
    addLog(state, ev, `${FLAVOR.shuttle} inbound with supplies${passengers ? ` and ${passengers} new colonist${passengers > 1 ? 's' : ''}` : ''}.`, 'good');
  }
  if (d === 11 && !state.flags.milestone10) {
    state.flags.milestone10 = 1;
    addLog(state, ev, `Ten days on ${FLAVOR.planet}. The outpost is holding.`, 'good');
  }
}

export function countBeds(state: GameState): number {
  return state.buildings.reduce((n, b) => n + (b.built ? BUILDINGS[b.def].beds ?? 0 : 0), 0);
}

/* -------------------------------------------------------------- aircraft */

function updateAircraft(state: GameState, dt: number, ev: SimEvents, rng: Rng): void {
  for (const a of state.aircraft) {
    if (a.kind !== 'shuttle') continue;
    if (a.phase === 'inbound' || a.phase === 'outbound') {
      const speed = 22; // tiles per game minute
      const dx = a.toX - a.x;
      const dy = a.toY - a.y;
      const dist = Math.hypot(dx, dy);
      a.heading = Math.atan2(dy, dx);
      if (a.phase === 'inbound') a.alt = Math.min(1, dist / 14);
      else a.alt = Math.min(1, Math.hypot(a.x - a.fromX, a.y - a.fromY) / 14);
      const stepLen = Math.max(0.6, Math.min(speed, dist * 1.6)) * dt;
      if (dist <= stepLen || dist < 0.05) {
        a.x = a.toX;
        a.y = a.toY;
        if (a.phase === 'inbound') {
          a.phase = 'landed';
          a.t = 0;
          a.alt = 0;
          onShuttleLanded(state, a.cargo, a.passengers, ev, rng);
        } else {
          a.phase = 'gone';
        }
      } else {
        a.x += (dx / dist) * stepLen;
        a.y += (dy / dist) * stepLen;
      }
    } else if (a.phase === 'landed') {
      a.t += dt;
      if (a.t > 25) {
        a.phase = 'outbound';
        a.fromX = a.x;
        a.fromY = a.y;
        a.toX = a.x + 80;
        a.toY = a.y - 50;
      }
    }
  }
  state.aircraft = state.aircraft.filter((a) => a.phase !== 'gone');
}

function onShuttleLanded(state: GameState, cargo: Partial<Record<ResKey, number>>, passengers: number, ev: SimEvents, rng: Rng): void {
  const pad = state.buildings.find((b) => b.def === 'pad')!;
  if (state.flags.introPending) {
    state.flags.introPending = 0;
    let k = 0;
    for (const c of state.colonists) {
      if (!c.hidden) continue;
      c.hidden = false;
      c.x = pad.x + 1 + (k % 2) * 2 + 0.5;
      c.y = pad.y + 1 + Math.floor(k / 3) + 0.5;
      k++;
      c.task = null;
      c.needCheckAt = state.time + 5 + k;
    }
    addLog(state, ev, `The ${FLAVOR.dropship} touches down. Six colonists step out into ${FLAVOR.planet}'s air.`, 'good', {
      kind: 'building', id: pad.id,
    });
    ev.bubble({ kind: 'building', id: pad.id }, 'Touchdown. Masks on, everyone.', 'info');
  }
  const parts: string[] = [];
  for (const [k, v] of Object.entries(cargo) as [ResKey, number][]) {
    if (!v) continue;
    state.res[k] = Math.min(STORAGE_CAP[k], state.res[k] + v);
    parts.push(`${v} ${k}`);
  }
  if (parts.length) addLog(state, ev, `Supplies unloaded: ${parts.join(', ')}.`, 'good', { kind: 'building', id: pad.id });
  if (state.res.samples >= 1) {
    const n = Math.floor(state.res.samples);
    const pay = n * 3;
    state.res.samples -= n;
    state.res.steel = Math.min(STORAGE_CAP.steel, state.res.steel + pay);
    addLog(state, ev, `${FLAVOR.company[0].toUpperCase()}${FLAVOR.company.slice(1)} paid ${pay} steel for ${n} research sample${n > 1 ? 's' : ''}.`, 'good', { kind: 'building', id: pad.id });
  }
  const depts: [string, number][] = [['ops', 0], ['ops', 1], ['sci', 0], ['sci', 1], ['sec', 0], ['med', 0]];
  for (let i = 0; i < passengers; i++) {
    const [d, r] = rng.pick(depts);
    const c = makeColonist(state, rng, d, r, pad.x + 1.5 + i, pad.y + 2.5);
    state.colonists.push(c);
    addLog(state, ev, `${c.name} (${c.role}) has joined the colony.`, 'good', { kind: 'colonist', id: c.id });
  }
}

/* ---------------------------------------------------------- power & air */

const POWER_PRIORITY: Record<string, number> = { scrubber: 0, habitat: 1, hydroponics: 2, workshop: 3, floodlight: 4 };

function updatePower(state: GameState, dt: number): void {
  const sun = sunlight(state.time);
  let gen = 0;
  let cap = 0;
  const consumers: Building[] = [];
  for (const b of state.buildings) {
    const def = BUILDINGS[b.def];
    if (!b.built) {
      b.powered = false;
      continue;
    }
    if (def.power > 0) gen += def.solar ? def.power * sun : def.power;
    if (def.battery) cap += def.battery;
    if (def.power < 0) consumers.push(b);
    else b.powered = true;
  }
  consumers.sort((a, b) => (POWER_PRIORITY[a.def] ?? 9) - (POWER_PRIORITY[b.def] ?? 9));
  const need = (b: Building) => (b.def === 'floodlight' && sun > 0.5 ? 0 : -BUILDINGS[b.def].power);
  const demand = consumers.reduce((s, b) => s + need(b), 0);
  const p = state.power;
  p.cap = cap;
  p.stored = Math.min(p.stored, cap);
  p.gen = gen;
  p.demand = demand;
  const hours = dt / 60;
  if (gen >= demand) {
    for (const b of consumers) b.powered = true;
    p.stored = Math.min(cap, p.stored + (gen - demand) * hours);
    p.use = demand;
    p.short = false;
  } else if (p.stored >= (demand - gen) * hours) {
    for (const b of consumers) b.powered = true;
    p.stored -= (demand - gen) * hours;
    p.use = demand;
    p.short = false;
  } else {
    // Batteries empty: shed the lowest-priority loads.
    let budget = gen + p.stored / hours;
    p.stored = 0;
    let used = 0;
    for (const b of consumers) {
      const n = need(b);
      if (used + n <= budget + 1e-6) {
        b.powered = true;
        used += n;
      } else b.powered = false;
    }
    p.use = used;
    p.short = true;
  }
}

function updateAir(state: GameState, dt: number, ev: SimEvents): void {
  const pop = atBase(state).length;
  let cap = 0;
  for (const b of state.buildings) if (b.built && b.powered && BUILDINGS[b.def].air) cap += BUILDINGS[b.def].air!;
  const prev = state.air;
  if (cap >= pop) state.air = Math.min(100, state.air + (20 * dt) / 60);
  else state.air = Math.max(0, state.air - ((pop - cap) / Math.max(1, pop)) * ((25 * dt) / 60));
  if (prev >= AIR_SAFE && state.air < AIR_SAFE)
    addLog(state, ev, 'Base atmosphere is no longer breathable. Exopacks needed indoors.', 'bad', undefined, true);
  if (prev < AIR_SAFE && state.air >= AIR_SAFE) addLog(state, ev, 'Base atmosphere restored.', 'good');
}

/* ---------------------------------------------------------- assignment */

function workSkill(key: string, state: GameState): Skill {
  if (key === 'construction') return 'construction';
  if (key === 'forestry') return 'forestry';
  const b = buildingById(state, Number(key.slice(2)));
  return b?.def === 'hydroponics' ? 'botany' : b?.def === 'medbay' ? 'medicine' : 'crafting';
}

function patientsAt(state: GameState, b: Building): number {
  return state.colonists.filter((c) => !c.dead && c.task?.kind === 'heal' && c.task.target === b.id).length +
    state.navi.filter((n) => n.activity === 'patient').length;
}

function medicAt(state: GameState, b: Building): Colonist | undefined {
  return state.colonists.find((c) => !c.dead && c.task?.kind === 'work' && c.task.target === b.id && c.task.stage === 'act');
}

function nearestSealed(state: GameState, c: Colonist): Building[] {
  return nearestBuilding(state, c, (b) => !!BUILDINGS[b.def].sealed).slice(0, 3);
}

export function workplaceGroups(state: GameState): { key: string; n: number }[] {
  const groups: { key: string; n: number }[] = [];
  for (const b of state.buildings)
    if (b.built && BUILDINGS[b.def].slots) groups.push({ key: `b:${b.id}`, n: b.slots });
  groups.push({ key: 'construction', n: state.jobs.construction });
  groups.push({ key: 'forestry', n: state.jobs.forestry });
  return groups;
}

export function assignJobs(state: GameState): void {
  const people = atBase(state);
  const free = new Set(people);
  const groups = workplaceGroups(state);
  const valid = new Set(groups.map((g) => g.key));
  for (const c of people) if (c.workplace && !valid.has(c.workplace)) c.workplace = null;
  const kept = new Map<string, number>();
  for (const g of groups) {
    const skill = workSkill(g.key, state);
    const current = people.filter((c) => c.workplace === g.key).sort((a, b) => b.skills[skill] - a.skills[skill]);
    current.forEach((c, i) => {
      if (i < g.n) free.delete(c);
      else c.workplace = null;
    });
    kept.set(g.key, Math.min(g.n, current.length));
  }
  for (const g of groups) {
    const skill = workSkill(g.key, state);
    let have = kept.get(g.key)!;
    while (have < g.n && free.size > 0) {
      let best: Colonist | null = null;
      for (const c of free) if (!best || c.skills[skill] > best.skills[skill]) best = c;
      best!.workplace = g.key;
      free.delete(best!);
      have++;
    }
  }
}

function assignBeds(state: GameState): void {
  const people = alive(state);
  const beds: number[] = [];
  for (const b of state.buildings) if (b.built && BUILDINGS[b.def].beds) for (let i = 0; i < BUILDINGS[b.def].beds!; i++) beds.push(b.id);
  const count = new Map<number, number>();
  for (const c of people) {
    if (c.bed >= 0 && beds.includes(c.bed)) {
      const n = count.get(c.bed) ?? 0;
      const capN = beds.filter((x) => x === c.bed).length;
      if (n < capN) count.set(c.bed, n + 1);
      else c.bed = -1;
    } else c.bed = -1;
  }
  for (const c of people) {
    if (c.bed >= 0) continue;
    for (const id of new Set(beds)) {
      const capN = beds.filter((x) => x === id).length;
      const n = count.get(id) ?? 0;
      if (n < capN) {
        c.bed = id;
        count.set(id, n + 1);
        break;
      }
    }
  }
}

/* ------------------------------------------------------------ colonists */

export function traitMul(c: Colonist, key: 'work' | 'walk' | 'filter' | 'botany'): number {
  let m = 1;
  for (const t of c.traits) m *= TRAITS[t][key] ?? 1;
  return m;
}

function hasTrait(c: Colonist, id: string): boolean {
  return c.traits.includes(id);
}

export function workSpeed(c: Colonist, skill: Skill): number {
  const moodMul = c.mood < 25 ? 0.75 : c.mood > 75 ? 1.1 : 1;
  return (0.5 + c.skills[skill] * 0.06) * traitMul(c, 'work') * moodMul * (c.health < 50 ? 0.6 : 1);
}

function tileIndex(state: GameState, c: Colonist): number {
  return idx(state.world.w, Math.floor(c.x), Math.floor(c.y));
}

function footprintTiles(state: GameState, b: Building): number[] {
  const def = BUILDINGS[b.def];
  const out: number[] = [];
  for (let y = b.y; y < b.y + def.h; y++) for (let x = b.x; x < b.x + def.w; x++) out.push(idx(state.world.w, x, y));
  return out;
}

/** Walkable tiles inside the footprint, or the ring around it if it's solid. */
export function approachTiles(state: GameState, b: Building, inside: boolean): Set<number> {
  const def = BUILDINGS[b.def];
  const wd = state.world;
  const out = new Set<number>();
  if (inside) for (const i of footprintTiles(state, b)) if (wd.cost[i] > 0) out.add(i);
  if (out.size === 0) {
    for (let y = b.y - 1; y <= b.y + def.h; y++)
      for (let x = b.x - 1; x <= b.x + def.w; x++) {
        if (!inBounds(wd, x, y)) continue;
        if (x >= b.x && x < b.x + def.w && y >= b.y && y < b.y + def.h) continue;
        const i = idx(wd.w, x, y);
        if (wd.cost[i] > 0) out.add(i);
      }
  }
  return out;
}

export function neighbourTiles(state: GameState, i: number): Set<number> {
  const wd = state.world;
  const x = i % wd.w;
  const y = (i - x) / wd.w;
  const out = new Set<number>();
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      if (!inBounds(wd, x + dx, y + dy)) continue;
      const j = idx(wd.w, x + dx, y + dy);
      if (wd.cost[j] > 0) out.add(j);
    }
  return out;
}

export function startTask(state: GameState, c: Colonist, kind: TaskKind, target: number, goals: Set<number>, label: string): boolean {
  const path = findPath(state.world, tileIndex(state, c), goals);
  if (!path) return false;
  // Pick a random final tile inside small goal sets so people don't stack.
  c.path = path;
  c.task = { kind, target, stage: path.length ? 'walk' : 'act', timer: 0, label };
  c.moving = path.length > 0;
  return true;
}

function nearestBuilding(state: GameState, c: Colonist, pred: (b: Building) => boolean): Building[] {
  return state.buildings
    .filter((b) => b.built && pred(b))
    .sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y));
}

function sleepWindow(c: Colonist, h: number): boolean {
  const shift = hasTrait(c, 'nightowl') ? 3 : 0;
  const hh = (h - shift + 24) % 24;
  return hh >= 22 || hh < 6;
}

function workWindow(c: Colonist, h: number): boolean {
  const shift = hasTrait(c, 'nightowl') ? 3 : 0;
  const hh = (h - shift + 24) % 24;
  return hh >= 7 && hh < 19;
}

function breathable(state: GameState, c: Colonist): boolean {
  return c.indoor && state.air >= AIR_SAFE;
}

function urgentTask(state: GameState, c: Colonist, rng: Rng): boolean {
  const cur = c.task ? PRIORITY[c.task.kind] : -1;
  const outside = !breathable(state, c);
  // Raids: civilians shelter, Security moves to defend.
  if (raidOn(state) && cur < PRIORITY.shelter) {
    if (c.dept === 'sec') {
      const raider = state.navi.find((n) => !n.dead && n.activity === 'raid');
      if (raider) {
        const wd = state.world;
        const tx = Math.floor(c.x + (raider.x - c.x) * 0.55), ty = Math.floor(c.y + (raider.y - c.y) * 0.55);
        if (inBounds(wd, tx, ty) && startTask(state, c, 'shelter', -1, neighbourTiles(state, idx(wd.w, tx, ty)), 'Defending the outpost')) return true;
      }
    } else if (!c.indoor) {
      for (const b of nearestSealed(state, c)) if (startTask(state, c, 'shelter', b.id, approachTiles(state, b, true), 'Sheltering from the raid')) return true;
    }
  }
  // Predators charging: non-combatants run for cover.
  if (c.dept !== 'sec' && !c.indoor && cur < PRIORITY.shelter && hostilesNear(state, c.x, c.y, 9).some((h) => h.h.kind === 'animal' && h.h.a.target === c.id)) {
    for (const b of nearestSealed(state, c)) if (startTask(state, c, 'shelter', b.id, approachTiles(state, b, true), 'Running for cover')) return true;
  }
  // Serious wounds: to the med bay.
  if (c.injury > 30 && cur < PRIORITY.heal) {
    for (const b of nearestBuilding(state, c, (b) => b.def === 'medbay')) {
      if (patientsAt(state, b) >= (BUILDINGS.medbay.patientBeds ?? 2)) continue;
      if (startTask(state, c, 'heal', b.id, approachTiles(state, b, true), 'Being treated in the med bay')) return true;
    }
  }
  if (c.filter < 25 && state.res.filters >= 1 && cur < PRIORITY.filter && (outside || c.filter < 10)) {
    for (const b of nearestBuilding(state, c, (b) => !!BUILDINGS[b.def].storage).slice(0, 3))
      if (startTask(state, c, 'filter', b.id, approachTiles(state, b, true), 'Swapping exopack filter')) {
        ev_bubble(c, 'Filter’s nearly spent. Heading in.', 'warn');
        return true;
      }
  }
  if (c.filter <= 0 && outside && cur < PRIORITY.flee && state.air >= AIR_SAFE) {
    for (const b of nearestBuilding(state, c, (b) => !!BUILDINGS[b.def].sealed).slice(0, 3))
      if (startTask(state, c, 'flee', b.id, approachTiles(state, b, true), 'Running for air')) return true;
  }
  if (c.food < 25 && state.res.food >= 1 && cur < PRIORITY.eat) {
    if (goEat(state, c)) return true;
  }
  if (c.rest < 12 && cur < PRIORITY.sleep) {
    if (goSleep(state, c, rng)) return true;
  }
  return false;
}

// Bubble hook set per-step so helper functions don't need the event object threaded through.
let ev_bubble: (c: Colonist, text: string, tone?: Tone) => void = () => {};

function goEat(state: GameState, c: Colonist): boolean {
  for (const b of nearestBuilding(state, c, (b) => b.def === 'habitat' || !!BUILDINGS[b.def].storage).slice(0, 3))
    if (startTask(state, c, 'eat', b.id, approachTiles(state, b, true), 'Eating')) return true;
  return false;
}

function goSleep(state: GameState, c: Colonist, rng: Rng): boolean {
  const own = c.bed >= 0 ? buildingById(state, c.bed) : undefined;
  const options = own ? [own] : nearestBuilding(state, c, (b) => !!BUILDINGS[b.def].sealed).slice(0, 3);
  for (const b of options) {
    const goals = approachTiles(state, b, true);
    const arr = [...goals];
    const pick = new Set([arr[Math.floor(rng.next() * arr.length)]]);
    if (startTask(state, c, 'sleep', b.id, pick, own ? 'Sleeping' : 'Sleeping on the floor')) return true;
  }
  c.task = { kind: 'sleep', target: -1, stage: 'act', timer: 0, label: 'Sleeping rough' };
  return true;
}

function constructionTask(state: GameState, c: Colonist): boolean {
  const wd = state.world;
  const sites = state.buildings
    .filter((b) => !b.built)
    .sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y));
  for (const b of sites.slice(0, 4)) {
    const tiles = footprintTiles(state, b);
    if (tiles.some((i) => wd.veg[i] === V.Tree)) continue;
    if (startTask(state, c, 'build', b.id, approachTiles(state, b, !BUILDINGS[b.def].blocks), `Building ${BUILDINGS[b.def].name.toLowerCase()}`))
      return true;
  }
  return false;
}

function cutTask(state: GameState, c: Colonist): boolean {
  const wd = state.world;
  const reserved = new Set(state.colonists.filter((o) => o !== c && o.task?.kind === 'cut').map((o) => o.task!.target));
  const marked: number[] = [];
  for (let i = 0; i < wd.marks.length; i++) if (wd.marks[i] && !reserved.has(i)) marked.push(i);
  if (!marked.length) return false;
  // Trees blocking construction sites first, then nearest.
  const blocking = new Set<number>();
  for (const b of state.buildings) if (!b.built) for (const i of footprintTiles(state, b)) blocking.add(i);
  marked.sort((a, b) => {
    const pa = blocking.has(a) ? 0 : 1;
    const pb = blocking.has(b) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const da = Math.hypot((a % wd.w) - c.x, Math.floor(a / wd.w) - c.y);
    const db = Math.hypot((b % wd.w) - c.x, Math.floor(b / wd.w) - c.y);
    return da - db;
  });
  for (const i of marked.slice(0, 4))
    if (startTask(state, c, 'cut', i, neighbourTiles(state, i), 'Clearing jungle')) return true;
  return false;
}

function relaxTask(state: GameState, c: Colonist, rng: Rng): boolean {
  // After dark, people stay inside rather than wandering the clearing.
  const dark = sunlight(state.time) < 0.35;
  if (dark || rng.chance(0.5)) {
    const homes = nearestBuilding(state, c, (b) => b.def === 'habitat');
    for (const b of homes.slice(0, 2)) {
      const arr = [...approachTiles(state, b, true)];
      if (arr.length && startTask(state, c, 'relax', b.id, new Set([arr[Math.floor(rng.next() * arr.length)]]), 'Relaxing'))
        return true;
    }
  }
  if (dark) {
    for (const b of nearestBuilding(state, c, (b) => !!BUILDINGS[b.def].sealed).slice(0, 2)) {
      const arr = [...approachTiles(state, b, true)];
      if (arr.length && startTask(state, c, 'relax', b.id, new Set([arr[Math.floor(rng.next() * arr.length)]]), 'Relaxing'))
        return true;
    }
    return false;
  }
  return wanderTask(state, c, rng);
}

function wanderTask(state: GameState, c: Colonist, rng: Rng): boolean {
  const wd = state.world;
  const pad = state.buildings.find((b) => b.def === 'pad');
  const cx = pad ? pad.x + 2 : c.x;
  const cy = pad ? pad.y + 2 : c.y;
  for (let k = 0; k < 6; k++) {
    const x = Math.floor(cx + rng.range(-9, 9));
    const y = Math.floor(cy + rng.range(-9, 9));
    if (!inBounds(wd, x, y)) continue;
    const i = idx(wd.w, x, y);
    if (wd.cost[i] <= 0) continue;
    if (startTask(state, c, 'wander', -1, new Set([i]), 'Wandering')) return true;
  }
  return false;
}

function workTask(state: GameState, c: Colonist, rng: Rng): boolean {
  const wp = c.workplace;
  if (wp && wp.startsWith('b:')) {
    const b = buildingById(state, Number(wp.slice(2)));
    if (b && b.built) {
      if (!b.powered) {
        if (rng.chance(0.3)) ev_bubble(c, `No power at the ${BUILDINGS[b.def].name.toLowerCase()}.`, 'warn');
      } else if (b.def === 'workshop' && state.res.steel < 1) {
        if (rng.chance(0.3)) ev_bubble(c, 'Workshop’s out of steel.', 'warn');
      } else if (b.def === 'workshop' && state.res.filters >= FILTER_TARGET) {
        // Stockpile full: help out elsewhere.
      } else if (b.def === 'medbay' && patientsAt(state, b) === 0) {
        // No patients: help out elsewhere.
      } else {
        const arr = [...approachTiles(state, b, true)];
        const pick = new Set([arr[Math.floor(rng.next() * arr.length)]]);
        const label = b.def === 'hydroponics' ? 'Tending hydroponics' : b.def === 'medbay' ? 'Treating patients' : 'Making exopack filters';
        if (startTask(state, c, 'work', b.id, pick, label)) return true;
      }
    }
  }
  if (wp === 'forestry') {
    if (cutTask(state, c)) return true;
    if (constructionTask(state, c)) return true;
  } else {
    if (constructionTask(state, c)) return true;
    if (cutTask(state, c)) return true;
  }
  return false;
}

function decide(state: GameState, c: Colonist, rng: Rng): void {
  const h = hourOf(state.time);
  if (state.time < c.breakdownUntil) {
    wanderTask(state, c, rng);
    if (c.task) c.task.label = 'Needs a moment alone';
    return;
  }
  if (urgentTask(state, c, rng)) return;
  if ((sleepWindow(c, h) && c.rest < 92) || c.rest < 20) {
    if (goSleep(state, c, rng)) return;
  }
  if (c.food < 45 && state.res.food >= 1 && (h > 11.5 && h < 13.5 || h > 18 && h < 20 || c.food < 35)) {
    if (goEat(state, c)) return;
  }
  if (c.filter < 45 && state.res.filters >= 1 && workWindow(c, h)) {
    for (const b of nearestBuilding(state, c, (b) => !!BUILDINGS[b.def].storage).slice(0, 2))
      if (startTask(state, c, 'filter', b.id, approachTiles(state, b, true), 'Swapping exopack filter')) return;
  }
  if (workWindow(c, h)) {
    if (workTask(state, c, rng)) return;
  }
  relaxTask(state, c, rng);
}

export type MoveResult = 'moving' | 'arrived' | 'blocked';

export interface Agent {
  x: number;
  y: number;
  path: number[];
  facing: 1 | -1;
  moving: boolean;
  heading?: number;
}

function moveAlong(state: GameState, c: Colonist, dt: number): MoveResult {
  return moveAgent(state, c, dt, 1);
}

/** Walk any agent (colonist or animal) along its tile path. */
export function moveAgent(state: GameState, c: Agent, dt: number, mul: number): MoveResult {
  const wd = state.world;
  const col = c as Partial<Colonist>;
  const personal = col.traits ? traitMul(col as Colonist, 'walk') * (col.health! < 40 ? 0.6 : 1) * (col.suffocating ? 1.2 : 1) : 1;
  let budget = dt * WALK_SPEED * personal * mul;
  while (budget > 1e-6 && c.path.length) {
    const next = c.path[0];
    const cost = wd.cost[next];
    if (cost <= 0) return 'blocked';
    const tx = (next % wd.w) + 0.5;
    const ty = Math.floor(next / wd.w) + 0.5;
    const dx = tx - c.x;
    const dy = ty - c.y;
    const dist = Math.hypot(dx, dy);
    if (Math.abs(dx) > 0.01) c.facing = dx > 0 ? 1 : -1;
    if (dist > 0.01 && c.heading !== undefined) c.heading = Math.atan2(dy, dx);
    const reach = budget / cost;
    if (dist <= reach) {
      c.x = tx;
      c.y = ty;
      budget -= dist * cost;
      c.path.shift();
    } else {
      c.x += (dx / dist) * reach;
      c.y += (dy / dist) * reach;
      budget = 0;
    }
  }
  c.moving = c.path.length > 0;
  return c.path.length ? 'moving' : 'arrived';
}

export function addMemory(c: Colonist, id: string, text: string, mood: number, until: number): void {
  const m = c.memories.find((x) => x.id === id);
  if (m) {
    m.until = until;
    return;
  }
  c.memories.push({ id, text, mood, until });
}

function targetMood(state: GameState, c: Colonist): number {
  let m = 55;
  for (const t of c.traits) m += TRAITS[t].mood ?? 0;
  if (c.food < 20) m -= 12;
  else if (c.food < 40) m -= 4;
  if (c.rest < 20) m -= 10;
  else if (c.rest < 40) m -= 3;
  if (!breathable(state, c) && c.filter < 25) m -= 8;
  if (c.health < 60) m -= 10;
  if (state.power.short) m -= 3;
  if (c.bed < 0) m -= 4;
  if (hasTrait(c, 'junglelover') && !c.indoor && (c.task?.kind === 'cut' || c.task?.kind === 'build')) m += 6;
  if (hasTrait(c, 'claustrophobic') && c.indoor && c.task?.kind !== 'sleep') m -= 4;
  for (const mem of c.memories) m += mem.mood;
  return Math.max(0, Math.min(100, m));
}

export function die(state: GameState, c: Colonist, cause: string, ev: SimEvents): void {
  c.dead = true;
  c.task = null;
  c.path = [];
  c.moving = false;
  c.workplace = null;
  c.bed = -1;
  addLog(state, ev, `${c.name} has died (${cause}).`, 'bad', { kind: 'colonist', id: c.id }, true);
  for (const o of alive(state)) addMemory(o, `death-${c.id}`, `${c.name} died`, -15, state.time + 3 * 1440);
}

const CHATTER_OUT = [
  'Something’s watching us from the trees.',
  'Listen to that jungle…',
  'Mask’s fogging up again.',
  'These ferns curl up when you touch them!',
  'Smells like rain. Can’t smell anything, actually.',
];
const CHATTER_NIGHT = ['The forest is glowing…', 'It’s beautiful out here at night.', 'Every step lights up the moss.'];
const CHATTER_IN = ['Good to have the mask off.', 'Coffee’s terrible. Still drinking it.', 'Anyone heard from Earth?'];

function updateColonist(state: GameState, c: Colonist, dt: number, ev: SimEvents, rng: Rng): void {
  if (c.dead || c.hidden) return;
  ev_bubble = (cc, text, tone) => ev.bubble({ kind: 'colonist', id: cc.id }, text, tone);
  const wd = state.world;
  c.indoor = isIndoorTile(state, c.x, c.y);
  const breath = breathable(state, c);
  const asleep = c.task?.kind === 'sleep' && c.task.stage === 'act';

  // Needs
  c.food = Math.max(0, c.food - (dt * 4) / 60);
  c.rest = Math.max(0, Math.min(100, c.rest + (asleep ? (dt * 13) / 60 : (-dt * 5) / 60)));
  if (!breath) c.filter = Math.max(0, c.filter - ((dt * 8) / 60) * traitMul(c, 'filter') * (c.indoor ? 0.5 : 1) * (asleep ? 0.6 : 1));

  const wasSuffocating = c.suffocating;
  c.suffocating = !breath && c.filter <= 0;
  if (c.suffocating) {
    c.health -= dt * 1.6;
    if (!wasSuffocating) {
      ev_bubble(c, 'Can’t breathe!', 'bad');
      addLog(state, ev, `${c.name} is suffocating!`, 'bad', { kind: 'colonist', id: c.id }, true);
      c.needCheckAt = 0;
    }
  } else if (c.food <= 0) {
    c.health -= dt * 0.04;
    if ((state.flags[`starve${c.id}`] ?? 0) < state.time) {
      state.flags[`starve${c.id}`] = state.time + 240;
      ev_bubble(c, 'So hungry…', 'bad');
    }
  } else c.health = Math.min(100 - c.injury * 0.6, Math.max(c.health, c.health + dt * 0.03));
  // Wounds heal slowly on their own and much faster in a med bay with a medic.
  if (c.injury > 0) {
    let rate = 0.6 / 60;
    if (c.task?.kind === 'heal' && c.task.stage === 'act') {
      const mb = buildingById(state, c.task.target);
      const medic = mb ? medicAt(state, mb) : undefined;
      if (medic) {
        rate = (6.5 * (0.5 + medic.skills.medicine * 0.06)) / 60;
        if (state.res.medicine > 0) state.res.medicine = Math.max(0, state.res.medicine - (rate * dt) / 12);
        else rate *= 0.5;
      } else rate = 1.5 / 60;
    }
    c.injury = Math.max(0, c.injury - rate * dt);
  }
  if (c.health <= 0) {
    die(state, c, c.suffocating ? 'suffocation' : 'starvation', ev);
    return;
  }

  // Mood drifts toward its target.
  c.memories = c.memories.filter((m) => m.until > state.time);
  const tm = targetMood(state, c);
  c.mood += (tm - c.mood) * Math.min(1, dt * 0.01);
  if (c.mission >= 0) {
    missionColonist(state, c, dt, ev, rng);
    return;
  }
  // Fight back if something dangerous is close.
  if (colonistCombat(state, c, dt, ev, rng, null)) return;
  if (c.mood < 15 && state.time > c.breakdownUntil + 720 && rng.chance(dt * 0.002)) {
    c.breakdownUntil = state.time + 180;
    c.task = null;
    ev_bubble(c, 'I need a break from all of this.', 'warn');
    addLog(state, ev, `${c.name} has had enough and is wandering off to cope.`, 'warn', { kind: 'colonist', id: c.id });
  }

  // Interrupt for urgent needs.
  if (state.time >= c.needCheckAt) {
    c.needCheckAt = state.time + 8 + rng.next() * 4;
    urgentTask(state, c, rng);
  }

  if (!c.task) {
    if ((state.flags[`idle${c.id}`] ?? 0) > state.time) return;
    decide(state, c, rng);
    if (!c.task) {
      state.flags[`idle${c.id}`] = state.time + 5;
      return;
    }
  }

  // Occasional chatter so the base feels alive.
  if (rng.chance(dt * 0.0035)) {
    const night = sunlight(state.time) < 0.3;
    const pool = c.indoor ? CHATTER_IN : night ? CHATTER_NIGHT : CHATTER_OUT;
    ev_bubble(c, rng.pick(pool), 'info');
  }

  const t = c.task!;
  if (t.stage === 'walk') {
    const r = moveAlong(state, c, dt);
    if (r === 'blocked') {
      c.task = null;
      c.path = [];
    } else if (r === 'arrived') {
      t.stage = 'act';
      t.timer = 0;
    }
    return;
  }

  t.timer += dt;
  switch (t.kind) {
    case 'eat':
      if (t.timer >= 20) {
        if (state.res.food >= 1) {
          state.res.food -= 1;
          c.food = Math.min(100, c.food + 55);
          if (buildingById(state, t.target)?.def === 'habitat') addMemory(c, 'meal', 'Had a proper meal', 3, state.time + 360);
        } else ev_bubble(c, 'Nothing left to eat!', 'bad');
        c.task = null;
      }
      break;
    case 'filter':
      if (t.timer >= 3) {
        if (state.res.filters >= 1) {
          state.res.filters -= 1;
          c.filter = 100;
        } else ev_bubble(c, 'We’re out of filters!', 'bad');
        c.task = null;
      }
      break;
    case 'sleep': {
      const h = hourOf(state.time);
      const done = c.rest >= 99 || (!sleepWindow(c, h) && c.rest >= 60);
      if (done) {
        if (t.target < 0) addMemory(c, 'rough', 'Slept rough', -6, state.time + 720);
        else if (c.bed !== t.target) addMemory(c, 'floor', 'Slept without a bed', -4, state.time + 720);
        c.task = null;
      }
      break;
    }
    case 'relax':
      c.mood = Math.min(100, c.mood + dt * 0.02);
      if (t.timer >= 60) c.task = null;
      break;
    case 'wander':
    case 'disembark':
      if (t.timer >= 8) c.task = null;
      break;
    case 'flee':
      if (t.timer >= 20 || state.res.filters >= 1) c.task = null;
      break;
    case 'shelter':
      if ((!raidOn(state) && t.timer >= 10) || t.timer >= 90 || (t.label === 'Defending the outpost' && t.timer >= 8)) c.task = null;
      break;
    case 'heal':
      if (c.injury < 5 || t.timer > 18 * 60) c.task = null;
      break;
    case 'work': {
      const b = buildingById(state, t.target);
      if (!b || !b.built || !b.powered || c.workplace !== `b:${b.id}` || !workWindow(c, hourOf(state.time))) {
        c.task = null;
        break;
      }
      if (b.def === 'hydroponics') {
        if (state.res.food < STORAGE_CAP.food) state.res.food += ((dt * 0.6) / 60) * workSpeed(c, 'botany') * traitMul(c, 'botany');
      } else if (b.def === 'medbay') {
        if (patientsAt(state, b) === 0) {
          c.task = null;
          break;
        }
      } else if (b.def === 'workshop') {
        if (state.res.steel >= 1 && state.res.filters < FILTER_TARGET) {
          b.prod += dt * workSpeed(c, 'crafting');
          if (b.prod >= 90) {
            b.prod -= 90;
            state.res.steel -= 1;
            state.res.filters += 2;
          }
        } else {
          c.task = null;
          break;
        }
      }
      if (t.timer >= 120) c.task = null;
      break;
    }
    case 'build': {
      const b = buildingById(state, t.target);
      if (!b || b.built) {
        c.task = null;
        break;
      }
      const def = BUILDINGS[b.def];
      b.progress += dt * workSpeed(c, 'construction');
      if (b.progress >= def.work) {
        b.progress = def.work;
        b.built = true;
        if (def.slots) b.slots = 1;
        refreshArea(state, b.x, b.y, def.w, def.h);
        // Anyone standing inside a newly solid building steps out.
        for (const o of state.colonists) {
          const i = tileIndex(state, o);
          if (wd.cost[i] <= 0) {
            const free = neighbourTiles(state, i);
            const first = [...free][0];
            if (first !== undefined) {
              o.x = (first % wd.w) + 0.5;
              o.y = Math.floor(first / wd.w) + 0.5;
            }
            o.task = null;
            o.path = [];
          }
        }
        ev.bubble({ kind: 'building', id: b.id }, `${def.name} complete`, 'good');
        addLog(state, ev, `${def.name} completed.`, 'good', { kind: 'building', id: b.id });
        state.flags.nextAssign = 0;
        c.task = null;
      } else if (t.timer >= 120) c.task = null;
      break;
    }
    case 'cut': {
      const i = t.target;
      if (wd.veg[i] !== V.Tree || !wd.marks[i]) {
        c.task = null;
        break;
      }
      if (t.timer >= 30 / workSpeed(c, 'forestry')) {
        wd.veg[i] = V.None;
        wd.marks[i] = 0;
        state.flags.treesCut = (state.flags.treesCut ?? 0) + 1;
        refreshTile(wd, i, blocksFn(state));
        state.res.timber = Math.min(STORAGE_CAP.timber, state.res.timber + 5);
        c.task = null;
      }
      break;
    }
  }
}

/* --------------------------------------------------------------- alerts */

export interface Alert {
  id: string;
  text: string;
  tone: Tone;
  target?: Target;
}

export function computeAlerts(state: GameState): Alert[] {
  const out: Alert[] = [];
  const people = alive(state);
  for (const c of people)
    if (c.suffocating) out.push({ id: `suf${c.id}`, text: `${c.name.split(' ')[0]} can't breathe`, tone: 'bad', target: { kind: 'colonist', id: c.id } });
  if (state.air < AIR_SAFE) out.push({ id: 'air', text: 'Base air unbreathable', tone: 'bad' });
  else if (state.air < 70) out.push({ id: 'air', text: 'Base air thinning', tone: 'warn' });
  const pop = people.length;
  for (const a of state.animals)
    if (a.state === 'charge' || a.state === 'attack') {
      const m = state.missions.find((x) => x.id === a.mission);
      if (m?.contact) {
        out.push({ id: `pred${a.id}`, text: 'Thanator attacking the team!', tone: 'bad', target: { kind: 'colonist', id: a.target } });
        break;
      }
    }
  if (raidOn(state)) out.push({ id: 'raid', text: 'RAID: Na\'vi warriors in the outpost', tone: 'bad' });
  for (const a of state.animals)
    if (a.mission < 0 && (a.state === 'charge' || a.state === 'attack')) {
      out.push({ id: `wild${a.pack || a.id}`, text: `${ANIMALS[a.kind].name}${a.kind === 'viperwolf' ? 's' : ''} attacking!`, tone: 'bad', target: a.target >= 0 ? { kind: 'colonist', id: a.target } : undefined });
      break;
    }
  for (const d of state.decisions) out.push({ id: `dec${d.id}`, text: d.title, tone: 'info' });
  const hurt = people.filter((c) => c.injury > 30).length;
  if (hurt && !state.buildings.some((b) => b.def === 'medbay' && b.built)) out.push({ id: 'hurt', text: `${hurt} badly injured, no med bay`, tone: 'warn' });
  for (const m of state.missions) {
    if (m.status === 'proposed') out.push({ id: `req${m.id}`, text: 'Mission request waiting', tone: 'info' });
    else if (['outbound', 'onsite', 'extract'].includes(m.status) && !m.contact) out.push({ id: `silent${m.id}`, text: 'Field team out of contact', tone: 'warn' });
  }
  if (state.res.food < pop * 3) out.push({ id: 'food', text: 'Food running low', tone: state.res.food < pop ? 'bad' : 'warn' });
  if (state.res.filters < pop * 1.5) out.push({ id: 'filters', text: 'Exopack filters low', tone: state.res.filters < 2 ? 'bad' : 'warn' });
  if (state.power.short) out.push({ id: 'power', text: 'Power shortage', tone: 'bad' });
  const beds = countBeds(state);
  if (beds < pop) out.push({ id: 'beds', text: `${pop - beds} without a bed`, tone: 'warn' });
  const air = state.buildings.reduce((s, b) => s + (b.built ? BUILDINGS[b.def].air ?? 0 : 0), 0);
  if (air < pop) out.push({ id: 'scrub', text: 'Need more air scrubbers', tone: 'warn' });
  const blocked = state.buildings.filter((b) => !b.built).length > 0 && state.jobs.construction === 0 && state.jobs.forestry === 0;
  if (blocked) out.push({ id: 'crew', text: 'No construction crew', tone: 'warn' });
  return out;
}
