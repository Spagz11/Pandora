import { BUILDINGS, type ResKey } from './defs';
import { FLAVOR } from './flavor';
import { findPath } from './path';
import type { Rng } from './rng';
import { hurtColonist } from './combat';
import { addLog, addMemory, alive, moveAgent, type SimEvents } from './sim';
import { buildingById, colonistById, day, hourOf, type Building, type Clan, type Colonist, type Decision, type GameState, type Navi, type NaviRole } from './state';
import { idx, inBounds, reveal, T, V } from './world';

/* ---------------------------------------------------------------- names */

const SYL = ['Ney', 'Tsu', 'Mo', 'Ak', 'Ey', 'Ri', 'Sey', 'Ta', 'Nu', 'Ly', 'Ra', 'Tey', 'Pa', 'Ma', 'Ko', 'Wa', 'Ni', 'Ro', 'Sa', 'Ftu', 'Txo', 'Tì', 'Le'];
const ENDS = ['tey', "'ri", 'nga', 'ya', 'kan', 'tu', 'wan', 'rel', 'tsi', 'ra', 'mo', 'lo'];

function naviName(rng: Rng): string {
  const n = rng.pick(SYL) + (rng.chance(0.5) ? rng.pick(SYL).toLowerCase() : '') + rng.pick(ENDS);
  return n.charAt(0).toUpperCase() + n.slice(1);
}

export const CLAN_NAMES = ['Tawkami', 'Anurai', 'Kekunan', 'Lalona', 'Ikranay', 'Sawtute-na'];

export const ROLE_NAMES: Record<NaviRole, string> = {
  chief: 'Clan leader', tsahik: 'Spiritual leader', warleader: 'War leader', healer: 'Healer',
  hunter: 'Hunter', gatherer: 'Gatherer', warrior: 'Warrior',
};

/* --------------------------------------------------------------- stages */

export interface Stage {
  id: 'unaware' | 'allied' | 'friendly' | 'tolerant' | 'wary' | 'warning' | 'raiding' | 'war';
  label: string;
  desc: string;
}

export function clanStage(c: Clan): Stage {
  if (!c.aware) return { id: 'unaware', label: 'Unaware', desc: 'The clan hasn’t taken notice of the outpost yet.' };
  const a = c.attitude;
  if (a >= 60) return { id: 'allied', label: 'Allied', desc: 'They trade freely, warn of danger and welcome your people.' };
  if (a >= 30) return { id: 'friendly', label: 'Friendly', desc: 'Traders visit and field teams are left in peace.' };
  if (a >= 10) return { id: 'tolerant', label: 'Tolerant', desc: 'They put up with you. Occasional trade.' };
  if (a >= -12) return { id: 'wary', label: 'Wary', desc: 'Watchers at the treeline. They are deciding what you are.' };
  if (a >= -35) return { id: 'warning', label: 'Warnings', desc: 'Arrows in the ground near field teams. Supplies go missing.' };
  if (a >= -60) return { id: 'raiding', label: 'Raids', desc: 'Warriors strike the outpost at night.' };
  return { id: 'war', label: 'War', desc: 'Open war: frequent raids and ambushes in their territory.' };
}

export function inTerritory(state: GameState, x: number, y: number): boolean {
  const c = state.clan;
  return !!c && Math.hypot(x - c.villageX, y - c.villageY) <= c.radius;
}

/* --------------------------------------------------------------- set-up */

export function populateClan(state: GameState, rng: Rng): void {
  const wd = state.world;
  const pad = state.buildings.find((b) => b.def === 'pad')!;
  const bx = pad.x + 2, by = pad.y + 2;
  // Prefer a great tree for the village.
  let spot: { x: number; y: number } | null = null;
  const giants: { x: number; y: number; d: number }[] = [];
  for (let i = 0; i < wd.veg.length; i++)
    if (wd.veg[i] === V.Giant) {
      const x = i % wd.w, y = Math.floor(i / wd.w);
      const d = Math.hypot(x - bx, y - by);
      if (d > 48 && d < 82) giants.push({ x, y, d });
    }
  if (giants.length) spot = rng.pick(giants);
  for (let k = 0; !spot && k < 400; k++) {
    const a = rng.next() * Math.PI * 2;
    const d = rng.range(55, 80);
    const x = Math.floor(bx + Math.cos(a) * d), y = Math.floor(by + Math.sin(a) * d);
    if (!inBounds(wd, x, y) || x < 10 || y < 10 || x > wd.w - 11 || y > wd.h - 11) continue;
    const t = wd.terrain[idx(wd.w, x, y)];
    if (t === T.Deep || t === T.Shallow || t === T.Rock) continue;
    spot = { x, y };
  }
  if (!spot) return;
  const name = rng.pick(CLAN_NAMES);
  state.clan = {
    name, villageX: spot.x + 0.5, villageY: spot.y + 0.5, radius: 34, attitude: 0, aware: false, contacted: false, memories: [],
    pending: {}, nextRaid: 0, nextTrade: 0, nextWatch: 0, raidActive: 0, treesCutCounted: 0,
  };
  state.pois.push({ id: state.nextId++, kind: 'village', x: spot.x, y: spot.y, name: `${name} village`, discovered: false, yield: 0 });
  const roles: NaviRole[] = ['chief', 'tsahik', 'warleader', 'healer', 'warrior', 'warrior', 'warrior', 'hunter', 'hunter', 'hunter', 'hunter', 'hunter', 'gatherer', 'gatherer', 'gatherer'];
  for (const role of roles) {
    const p = villageTile(state, rng, 5);
    state.navi.push({
      id: state.nextId++, name: naviName(rng), role, notable: ['chief', 'tsahik', 'warleader', 'healer'].includes(role), look: rng.int(0, 3),
      x: p.x + 0.5, y: p.y + 0.5, path: [], facing: 1, moving: false, hp: role === 'warrior' || role === 'warleader' ? 80 : 60,
      activity: 'home', tx: -1, ty: -1, timer: rng.range(0, 60), group: 0, fireCd: 0, dead: false, hidden: false,
    });
  }
}

function villageTile(state: GameState, rng: Rng, r: number): { x: number; y: number } {
  const c = state.clan!;
  const wd = state.world;
  for (let k = 0; k < 60; k++) {
    const x = Math.floor(c.villageX + rng.range(-r, r)), y = Math.floor(c.villageY + rng.range(-r, r));
    if (inBounds(wd, x, y) && wd.cost[idx(wd.w, x, y)] > 0) return { x, y };
  }
  return { x: Math.floor(c.villageX), y: Math.floor(c.villageY) };
}

/* ----------------------------------------------------- attitude & memory */

/** Record something the clan noticed. Small grievances are pooled into one daily memory. */
export function clanEvent(state: GameState, ev: SimEvents, key: string, text: string, delta: number, immediate = false): void {
  const c = state.clan;
  if (!c) return;
  if (!c.aware) {
    c.aware = true;
    addLog(state, ev, `The ${c.name} clan has taken notice of the outpost.`, 'warn');
  }
  if (immediate) {
    commitMemory(state, ev, text, delta);
    return;
  }
  const p = c.pending[key] ?? { text, delta: 0 };
  p.delta += delta;
  c.pending[key] = p;
}

function commitMemory(state: GameState, ev: SimEvents, text: string, delta: number): void {
  const c = state.clan!;
  const before = clanStage(c);
  c.attitude = Math.max(-100, Math.min(100, c.attitude + delta));
  c.memories.push({ time: state.time, text, delta: Math.round(delta * 10) / 10 });
  if (c.memories.length > 40) c.memories.shift();
  const after = clanStage(c);
  if (after.id !== before.id) {
    const worse = c.attitude < 0 && delta < 0;
    addLog(state, ev, `${c.name} clan: ${after.label}. ${after.desc}`, worse ? 'bad' : delta > 0 ? 'good' : 'warn', undefined, after.id === 'raiding' || after.id === 'war');
  }
}

export function onNewDayClan(state: GameState, ev: SimEvents, rng: Rng): void {
  const c = state.clan;
  if (!c) return;
  // The clan slowly recovers its numbers.
  const living = state.navi.filter((n) => !n.dead);
  if (living.length < 15 && rng.chance(0.35)) {
    const p = villageTile(state, rng, 5);
    const role: NaviRole = rng.chance(0.5) ? 'hunter' : 'warrior';
    state.navi.push({
      id: state.nextId++, name: naviName(rng), role, notable: false, look: rng.int(0, 3), x: p.x + 0.5, y: p.y + 0.5, path: [],
      facing: 1, moving: false, hp: 70, activity: 'home', tx: -1, ty: -1, timer: 0, group: 0, fireCd: 0, dead: false, hidden: false,
    });
  }
  // The fallen are taken away by their people.
  state.navi = state.navi.filter((n) => !n.dead || state.time - (state.flags[`navidead${n.id}`] ?? state.time) < 1440);
  // Felled trees anger the clan once they know about you.
  const cut = state.flags.treesCut ?? 0;
  if (cut > c.treesCutCounted) {
    const n = cut - c.treesCutCounted;
    c.treesCutCounted = cut;
    if (c.aware && n >= 3) clanEvent(state, ev, 'trees', `Saw ${n} trees felled for the outpost`, -0.12 * n);
  }
  if (!c.aware && (day(state.time) >= 4 || cut > 30)) clanEvent(state, ev, 'notice', 'Noticed the strangers in their forest', 0);
  for (const p of Object.values(c.pending)) if (Math.abs(p.delta) >= 0.05) commitMemory(state, ev, p.text, p.delta);
  c.pending = {};
  // Grudges fade; friendship needs upkeep.
  if (c.attitude < 0) c.attitude = Math.min(0, c.attitude + (state.storyteller === 'reckoning' ? 0.4 : 0.8));
  else if (c.attitude > 30) c.attitude -= 0.3;
}

/* ------------------------------------------------------------ behaviour */

function walkTo(state: GameState, n: Navi, x: number, y: number, r = 1): boolean {
  const wd = state.world;
  const goals = new Set<number>();
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const xx = Math.round(x) + dx, yy = Math.round(y) + dy;
      if (inBounds(wd, xx, yy) && wd.cost[idx(wd.w, xx, yy)] > 0) goals.add(idx(wd.w, xx, yy));
    }
  if (!goals.size) return false;
  const p = findPath(wd, idx(wd.w, Math.floor(n.x), Math.floor(n.y)), goals, 14000);
  if (!p) return false;
  n.path = p;
  return true;
}

function spotInTerritory(state: GameState, rng: Rng, minR: number, maxR: number): { x: number; y: number } | null {
  const c = state.clan!;
  const wd = state.world;
  for (let k = 0; k < 40; k++) {
    const a = rng.next() * Math.PI * 2;
    const d = rng.range(minR, maxR);
    const x = Math.floor(c.villageX + Math.cos(a) * d), y = Math.floor(c.villageY + Math.sin(a) * d);
    if (inBounds(wd, x, y) && wd.cost[idx(wd.w, x, y)] > 0) return { x, y };
  }
  return null;
}

function baseCentre(state: GameState): { x: number; y: number } {
  const pad = state.buildings.find((b) => b.def === 'pad');
  return pad ? { x: pad.x + 2, y: pad.y + 2 } : { x: state.world.w / 2, y: state.world.h / 2 };
}

/** A treeline spot at the edge of the clearing, facing the base. */
function treelineSpot(state: GameState, rng: Rng): { x: number; y: number } | null {
  const b = baseCentre(state);
  const c = state.clan!;
  const a0 = Math.atan2(c.villageY - b.y, c.villageX - b.x);
  const wd = state.world;
  for (let k = 0; k < 40; k++) {
    const a = a0 + rng.range(-0.7, 0.7);
    const d = rng.range(15, 20);
    const x = Math.floor(b.x + Math.cos(a) * d), y = Math.floor(b.y + Math.sin(a) * d);
    if (inBounds(wd, x, y) && wd.cost[idx(wd.w, x, y)] > 0) return { x, y };
  }
  return null;
}

const nightMult = (s: GameState) => (s.storyteller === 'frontier' ? 1.6 : s.storyteller === 'reckoning' ? 0.6 : 1);

export function updateClan(state: GameState, dt: number, ev: SimEvents, rng: Rng): void {
  const c = state.clan;
  if (!c) return;
  const h = hourOf(state.time);
  const stage = clanStage(c);
  const living = state.navi.filter((n) => !n.dead);

  // Overflights of the village annoy them (once a day at most).
  for (const a of state.aircraft)
    if (a.phase === 'flying' && inTerritory(state, a.x, a.y) && (state.flags.overflight ?? -1) !== day(state.time)) {
      state.flags.overflight = day(state.time);
      clanEvent(state, ev, 'flights', 'Aircraft roared over their hunting grounds', -1);
    }

  // Schedule watchers, raids and trade.
  if (c.aware && !c.raidActive) {
    if ((stage.id === 'wary' || stage.id === 'tolerant' || stage.id === 'warning') && h >= 17.5 && h < 19 && state.time >= c.nextWatch) {
      c.nextWatch = state.time + rng.range(1.5, 3) * 1440;
      const spot = treelineSpot(state, rng);
      const watchers = living.filter((n) => n.activity === 'home' && (n.role === 'hunter' || n.role === 'warrior')).slice(0, 2);
      if (spot && watchers.length) {
        for (const n of watchers) {
          n.activity = 'watch';
          n.tx = spot.x + rng.range(-2, 2);
          n.ty = spot.y + rng.range(-2, 2);
          n.timer = 0;
          walkTo(state, n, n.tx, n.ty, 1);
        }
        if (!state.flags.firstWatch) {
          state.flags.firstWatch = 1;
          addLog(state, ev, 'Tall figures are watching the outpost from the treeline.', 'warn', { kind: 'tile', x: spot.x, y: spot.y });
        }
      }
    }
    if ((stage.id === 'raiding' || stage.id === 'war') && (h >= 22 || h < 1.5) && state.time >= c.nextRaid) {
      startRaid(state, ev, rng, stage.id === 'war');
      c.nextRaid = state.time + (stage.id === 'war' ? rng.range(1.2, 2.2) : rng.range(3, 4.5)) * 1440 * nightMult(state);
    }
    if (c.contacted && c.attitude >= 25 && h >= 9 && h < 14 && state.time >= c.nextTrade && !state.decisions.some((d) => d.kind === 'trade')) {
      c.nextTrade = state.time + rng.range(2.5, 4) * 1440;
      startTrade(state, ev, rng);
    }
    // Wounded hunter seeking help, now and then.
    if (c.attitude > -50 && h >= 8 && h < 16 && (state.flags.nextAid ?? 0) <= state.time && !state.decisions.some((d) => d.kind === 'aid')) {
      state.flags.nextAid = state.time + rng.range(4, 7) * 1440;
      if (rng.chance(0.6) && day(state.time) >= 3) startAid(state, ev, rng);
    }
  }
  if (c.raidActive) updateRaid(state, dt, ev, rng);

  for (const n of living) updateNavi(state, n, dt, ev, rng, h);
}

function updateNavi(state: GameState, n: Navi, dt: number, ev: SimEvents, rng: Rng, h: number): void {
  const c = state.clan!;
  n.timer += dt;
  n.fireCd = Math.max(0, n.fireCd - dt);
  if (n.hidden) return;
  if (n.activity === 'raid') return; // handled by the raid
  if (n.path.length) {
    moveAgent(state, n, dt, n.activity === 'flee' ? 1.9 : 1.35);
    return;
  }
  n.moving = false;
  switch (n.activity) {
    case 'home':
      if (n.timer > 30) {
        n.timer = 0;
        // Daytime work, otherwise milling about the village.
        if (h >= 6.5 && h < 17 && (n.role === 'hunter' || n.role === 'warrior') && rng.chance(0.35)) {
          const s = spotInTerritory(state, rng, 10, c.radius - 2);
          if (s && walkTo(state, n, s.x, s.y, 2)) {
            n.activity = 'hunt';
            n.timer = 0;
          }
        } else if (h >= 6.5 && h < 17 && n.role === 'gatherer' && rng.chance(0.5)) {
          const s = spotInTerritory(state, rng, 3, 11);
          if (s && walkTo(state, n, s.x, s.y, 1)) {
            n.activity = 'gather';
            n.timer = 0;
          }
        } else {
          const p = villageTile(state, rng, 5);
          walkTo(state, n, p.x, p.y, 0);
        }
      }
      break;
    case 'hunt':
    case 'gather':
      if (n.timer > (n.activity === 'hunt' ? 90 : 60) || h >= 17.5) goHome(state, n, rng);
      break;
    case 'watch':
      if (n.timer > 70 || h >= 20.5) goHome(state, n, rng);
      break;
    case 'trade':
      if (!state.decisions.some((d) => d.kind === 'trade' && d.navi.includes(n.id))) goHome(state, n, rng);
      break;
    case 'visit':
      // Heading to the med bay to be treated.
      if (!state.decisions.some((d) => d.kind === 'aid' && d.navi.includes(n.id))) {
        const mb = state.buildings.find((b) => b.def === 'medbay' && b.built);
        if ((state.flags[`patient${n.id}`] ?? 0) > 0 && mb) {
          if (Math.hypot(n.x - (mb.x + 1.5), n.y - (mb.y + 1.5)) < 3) {
            n.activity = 'patient';
            n.hidden = true;
            n.timer = 0;
          } else walkTo(state, n, mb.x + 1.5, mb.y + 1.5, 1);
        } else goHome(state, n, rng);
      }
      break;
    case 'patient':
      break;
    case 'flee':
      goHome(state, n, rng);
      break;
  }
  void ev;
}

function goHome(state: GameState, n: Navi, rng: Rng): void {
  n.activity = 'home';
  n.timer = 0;
  n.tx = -1;
  const p = villageTile(state, rng, 5);
  if (!walkTo(state, n, p.x, p.y, 1)) {
    // Can't path: slip away through the canopy.
    n.x = p.x + 0.5;
    n.y = p.y + 0.5;
  }
}

/** Patients recover in the med bay and go home grateful. */
export function updatePatients(state: GameState, dt: number, ev: SimEvents, rng: Rng): void {
  for (const n of state.navi) {
    if (n.activity !== 'patient') continue;
    n.timer += dt;
    if (n.timer > 12 * 60) {
      const mb = state.buildings.find((b) => b.def === 'medbay' && b.built);
      n.hidden = false;
      n.hp = 60;
      if (mb) {
        n.x = mb.x + 1.5;
        n.y = mb.y + 3.5;
      }
      state.flags[`patient${n.id}`] = 0;
      goHome(state, n, rng);
      const c = state.clan!;
      c.contacted = true;
      clanEvent(state, ev, 'aid', `You healed ${n.name}, one of their hunters`, 18, true);
      addLog(state, ev, `${n.name} has recovered and returns to the ${c.name} clan with thanks.`, 'good');
      for (const col of alive(state)) col.stance = Math.min(100, col.stance + 3);
    }
  }
}

/* ------------------------------------------------------------- decisions */

export function decisionById(state: GameState, id: number): Decision | undefined {
  return state.decisions.find((d) => d.id === id);
}

function startTrade(state: GameState, ev: SimEvents, rng: Rng): void {
  const c = state.clan!;
  const b = baseCentre(state);
  const traders = state.navi.filter((n) => !n.dead && n.activity === 'home' && (n.role === 'gatherer' || n.role === 'hunter')).slice(0, 3);
  if (!traders.length) return;
  for (const n of traders) {
    n.activity = 'trade';
    walkTo(state, n, b.x + rng.range(-7, -5), b.y + rng.range(4, 7), 2);
  }
  const friendly = c.attitude >= 60;
  const d: Decision = {
    id: state.nextId++, kind: 'trade', title: `${c.name} traders`,
    text: `Traders from the ${c.name} clan offer fresh fruit and forest medicine for steel tools.`,
    expires: state.time + 8 * 60,
    give: { steel: friendly ? 12 : 16 },
    get: { food: friendly ? 40 : 30, medicine: friendly ? 8 : 5 },
    navi: traders.map((n) => n.id),
  };
  state.decisions.push(d);
  addLog(state, ev, `${c.name} traders are on their way with goods to trade.`, 'good');
  ev.decision?.(d);
}

function startAid(state: GameState, ev: SimEvents, rng: Rng): void {
  const c = state.clan!;
  const hunter = state.navi.find((n) => !n.dead && n.activity === 'home' && n.role === 'hunter');
  if (!hunter) return;
  const spot = treelineSpot(state, rng);
  if (!spot) return;
  hunter.x = spot.x + 0.5;
  hunter.y = spot.y + 0.5;
  hunter.path = [];
  hunter.activity = 'visit';
  hunter.hp = 20;
  const d: Decision = {
    id: state.nextId++, kind: 'aid', title: 'A wounded hunter',
    text: `${hunter.name} of the ${c.name} clan staggers out of the treeline, badly mauled, and collapses near the outpost. Treating them needs a med bay and 3 medicine.`,
    expires: state.time + 4 * 60,
    give: { medicine: 3 }, get: {}, navi: [hunter.id],
  };
  state.decisions.push(d);
  addLog(state, ev, `A wounded Na'vi hunter has collapsed near the outpost.`, 'warn', { kind: 'tile', x: spot.x, y: spot.y });
  ev.decision?.(d);
}

export function canAccept(state: GameState, d: Decision): string | null {
  for (const [k, v] of Object.entries(d.give) as [ResKey, number][]) if (state.res[k] < v) return `Not enough ${k}.`;
  if (d.kind === 'aid' && !state.buildings.some((b) => b.def === 'medbay' && b.built)) return 'You need a built med bay.';
  return null;
}

export function resolveDecision(state: GameState, d: Decision, accept: boolean, ev: SimEvents): string | null {
  if (accept) {
    const err = canAccept(state, d);
    if (err) return err;
  }
  state.decisions = state.decisions.filter((x) => x !== d);
  const c = state.clan;
  if (!c) return null;
  if (d.kind === 'trade') {
    if (accept) {
      for (const [k, v] of Object.entries(d.give) as [ResKey, number][]) state.res[k] -= v;
      for (const [k, v] of Object.entries(d.get) as [ResKey, number][]) state.res[k] += v;
      clanEvent(state, ev, 'trade', 'Traded fairly with the outpost', 3, true);
      addLog(state, ev, `Trade done: ${Object.entries(d.get).map(([k, v]) => `${v} ${k}`).join(', ')} for ${Object.entries(d.give).map(([k, v]) => `${v} ${k}`).join(', ')}.`, 'good');
      for (const col of alive(state)) col.stance = Math.min(100, col.stance + 1);
    } else {
      clanEvent(state, ev, 'trade-no', 'Their traders were turned away', -2, true);
    }
  } else if (d.kind === 'aid') {
    const n = state.navi.find((x) => x.id === d.navi[0]);
    if (accept && n) {
      state.res.medicine -= 3;
      state.flags[`patient${n.id}`] = 1;
      addLog(state, ev, `Your medic brings ${n.name} into the med bay.`, 'good');
    } else {
      if (n) n.hp = 40;
      clanEvent(state, ev, 'aid-no', 'You left a wounded hunter to die', -5, true);
    }
  }
  return null;
}

export function expireDecisions(state: GameState, ev: SimEvents): void {
  for (const d of [...state.decisions]) if (state.time > d.expires) resolveDecision(state, d, false, ev);
}

/* ----------------------------------------------------------------- raids */

function startRaid(state: GameState, ev: SimEvents, rng: Rng, war: boolean): void {
  const c = state.clan!;
  const fighters = state.navi.filter((n) => !n.dead && !n.hidden && (n.role === 'warrior' || n.role === 'warleader' || n.role === 'hunter'));
  const size = Math.min(fighters.length, war ? rng.int(6, 8) : rng.int(3, 5));
  if (size < 2) return;
  const b = baseCentre(state);
  const party = fighters.slice(0, size);
  // They approach from their side of the forest.
  const a0 = Math.atan2(c.villageY - b.y, c.villageX - b.x);
  for (const n of party) {
    const a = a0 + rng.range(-0.5, 0.5);
    const d = rng.range(24, 30);
    n.x = b.x + Math.cos(a) * d;
    n.y = b.y + Math.sin(a) * d;
    const wd = state.world;
    if (!inBounds(wd, Math.floor(n.x), Math.floor(n.y)) || wd.cost[idx(wd.w, Math.floor(n.x), Math.floor(n.y))] <= 0) {
      n.x = b.x + Math.cos(a0) * 24;
      n.y = b.y + Math.sin(a0) * 24;
    }
    n.activity = 'raid';
    n.path = [];
    n.timer = 0;
    n.tx = -1;
    n.hp = Math.max(n.hp, 50);
  }
  c.raidActive = state.time;
  state.flags.raidDowned = 0;
  addLog(state, ev, `Raid! ${size} ${FLAVOR.natives} warriors are moving on the outpost.`, 'bad', undefined, true);
  if (reveal(state.world, party[0].x, party[0].y, 3)) state.flags.fogVer = (state.flags.fogVer ?? 0) + 1;
}

const SABOTAGE = ['solar', 'floodlight', 'fence', 'relay', 'turret', 'generator', 'scrubber', 'battery', 'storage'];

function updateRaid(state: GameState, dt: number, ev: SimEvents, rng: Rng): void {
  const c = state.clan!;
  const raiders = state.navi.filter((n) => !n.dead && n.activity === 'raid');
  const h = hourOf(state.time);
  const over = raiders.length === 0 || (h >= 5 && h < 20) || state.time - c.raidActive > 5 * 60 || (state.flags.raidDowned ?? 0) >= Math.max(2, Math.ceil(raiders.length / 2));
  if (over) {
    for (const n of raiders) {
      n.activity = 'flee';
      n.path = [];
    }
    c.raidActive = 0;
    addLog(state, ev, 'The raiders melt back into the forest.', 'info');
    return;
  }
  const b = baseCentre(state);
  const targets = alive(state).filter((col) => !col.indoor && col.mission < 0);
  for (const n of raiders) {
    n.timer += dt;
    if (n.hp < 25) {
      n.activity = 'flee';
      n.path = [];
      state.flags.raidDowned = (state.flags.raidDowned ?? 0) + 1;
      continue;
    }
    // Shoot the nearest person outside.
    let best: Colonist | undefined;
    let bd = 10;
    for (const col of targets) {
      const d = Math.hypot(col.x - n.x, col.y - n.y);
      if (d < bd) {
        bd = d;
        best = col;
      }
    }
    if (best) {
      n.tx = best.id;
      n.moving = false;
      n.facing = best.x >= n.x ? 1 : -1;
      if (n.fireCd <= 0) {
        n.fireCd = 1.1 + rng.next() * 0.6;
        const hit = rng.chance(0.42 - bd * 0.015);
        ev.arrow?.(n.x, n.y, best.x, best.y, hit);
        if (hit) {
          const killed = hurtColonist(state, best, rng.range(10, 18), 'killed by a Na\'vi arrow', ev, true);
          ev.bubble({ kind: 'colonist', id: best.id }, killed ? '…' : rng.pick(['Arrow! I’m hit!', 'Argh!', 'Get inside!']), 'bad');
        }
      }
      continue;
    }
    n.tx = -1;
    // Otherwise go wreck something.
    let tb = n.group ? buildingById(state, n.group) : undefined;
    if (!tb || !tb.built) {
      const cands = state.buildings.filter((x) => x.built && SABOTAGE.includes(x.def));
      tb = cands.sort((p, q) => Math.hypot(p.x - n.x, p.y - n.y) - Math.hypot(q.x - n.x, q.y - n.y))[rng.int(0, 1)] ?? cands[0];
      n.group = tb?.id ?? 0;
      n.path = [];
    }
    if (!tb) {
      if (!n.path.length) walkTo(state, n, b.x, b.y, 3);
      moveAgent(state, n, dt, 1.4);
      continue;
    }
    const d = BUILDINGS[tb.def];
    const dist = Math.hypot(tb.x + d.w / 2 - n.x, tb.y + d.h / 2 - n.y);
    if (dist < Math.max(d.w, d.h) / 2 + 1.6) {
      n.moving = false;
      if (n.timer > 8) {
        n.timer = 0;
        sabotage(state, tb, ev);
        n.group = 0;
      }
    } else {
      if (!n.path.length || n.timer > 6) {
        n.timer = 0;
        walkTo(state, n, tb.x + d.w / 2, tb.y + d.h / 2, Math.ceil(Math.max(d.w, d.h) / 2) + 1);
      }
      moveAgent(state, n, dt, 1.4);
    }
  }
}

function sabotage(state: GameState, b: Building, ev: SimEvents): void {
  if (!b.built) return;
  const d = BUILDINGS[b.def];
  b.built = false;
  b.progress = d.work * 0.45;
  b.paid = {};
  addLog(state, ev, `Raiders wrecked the ${d.name.toLowerCase()}! It needs repairs.`, 'bad', { kind: 'building', id: b.id });
  ev.bubble({ kind: 'building', id: b.id }, 'Sabotaged!', 'bad');
}

/** A raider or other Na'vi was shot. */
export function onNaviShot(state: GameState, n: Navi, killed: boolean, by: Colonist | null, ev: SimEvents): void {
  if (killed && !n.dead) {
    n.dead = true;
    n.moving = false;
    n.path = [];
    n.activity = 'home';
    state.flags[`navidead${n.id}`] = state.time;
    state.flags.raidDowned = (state.flags.raidDowned ?? 0) + 1;
    addLog(state, ev, `${n.name}, a ${ROLE_NAMES[n.role].toLowerCase()} of the ${state.clan?.name} clan, has been killed.`, 'bad');
    clanEvent(state, ev, `kill${n.id}`, `${n.name} was killed by the strangers`, n.notable ? -25 : -12, true);
    if (by) addMemory(by, `killednavi-${n.id}`, `Killed a ${FLAVOR.natives}`, by.stance > 20 ? -12 : -3, state.time + 3 * 1440);
    for (const col of alive(state)) col.stance = Math.min(100, col.stance + (col.stance > 0 ? 3 : -2));
  }
  void colonistById;
}

/** Colonists outside should shelter while raiders are in the base. */
export function raidOn(state: GameState): boolean {
  return !!state.clan?.raidActive;
}
