import { BUILDINGS } from './defs';
import type { Rng } from './rng';
import { addMemory, alive, die, type SimEvents } from './sim';
import type { Animal, Colonist, GameState, Navi, Roe } from './state';

/** Wound a colonist. Returns true if they died. */
export function hurtColonist(state: GameState, c: Colonist, dmg: number, cause: string, ev: SimEvents, byNavi = false): boolean {
  if (c.dead) return false;
  c.health -= dmg;
  c.injury = Math.min(100, c.injury + dmg * 0.85);
  if (byNavi) {
    c.stance = Math.max(-100, c.stance - 12);
    for (const o of alive(state)) if (o !== c) o.stance = Math.max(-100, o.stance - 3);
  }
  if (c.health <= 0) {
    die(state, c, cause, ev);
    if (byNavi) for (const o of alive(state)) o.stance = Math.max(-100, o.stance - 8);
    return true;
  }
  addMemory(c, 'wounded', 'Badly wounded', -8, state.time + 2 * 1440);
  return false;
}

export type Hostile = { kind: 'animal'; a: Animal } | { kind: 'navi'; n: Navi };

function hostilePos(h: Hostile): { x: number; y: number } {
  return h.kind === 'animal' ? h.a : h.n;
}

/** Everything currently dangerous within range of a point. */
export function hostilesNear(state: GameState, x: number, y: number, r: number, missionId = -1): { h: Hostile; d: number }[] {
  const out: { h: Hostile; d: number }[] = [];
  for (const a of state.animals) {
    if (a.state === 'dead' || a.state === 'flee' || a.state === 'roam' || a.state === 'rest') continue;
    if (missionId >= 0 && a.mission >= 0 && a.mission !== missionId) continue;
    const d = Math.hypot(a.x - x, a.y - y);
    if (d <= r) out.push({ h: { kind: 'animal', a }, d });
  }
  for (const n of state.navi) {
    if (n.dead || n.hidden || n.activity !== 'raid') continue;
    const d = Math.hypot(n.x - x, n.y - y);
    if (d <= r) out.push({ h: { kind: 'navi', n }, d });
  }
  out.sort((p, q) => p.d - q.d);
  return out;
}

/** Is this hostile coming for this colonist right now? */
function threatening(h: Hostile, c: Colonist): boolean {
  if (h.kind === 'animal') return (h.a.state === 'charge' || h.a.state === 'attack') && h.a.target === c.id;
  return h.n.tx === c.id;
}

export interface ShotHooks {
  onNaviHit?(n: Navi, killed: boolean, by: Colonist | null): void;
  onAnimalKilled?(a: Animal, by: Colonist | null): void;
}
export const shotHooks: ShotHooks = {};

function applyHit(state: GameState, h: Hostile, dmg: number, by: Colonist | null): void {
  if (h.kind === 'animal') {
    h.a.hp -= dmg;
    if (h.a.hp <= 0) shotHooks.onAnimalKilled?.(h.a, by);
  } else {
    h.n.hp -= dmg;
    shotHooks.onNaviHit?.(h.n, h.n.hp <= 0, by);
  }
  void state;
}

/**
 * A colonist fights back. Field teams follow their rules of engagement; at the outpost Security
 * engages anything hostile nearby and everyone else only defends themselves.
 * Returns true if the colonist spent this tick fighting.
 */
export function colonistCombat(state: GameState, c: Colonist, dt: number, ev: SimEvents, rng: Rng, roe: Roe | null, missionId = -1): boolean {
  c.fireCd = Math.max(0, c.fireCd - dt);
  const list = hostilesNear(state, c.x, c.y, 12, missionId);
  if (!list.length) return false;
  const { h, d } = list[0];
  const danger = list.some((x) => threatening(x.h, c) && x.d < 5);
  let shoot: boolean;
  if (roe) shoot = roe === 'free' || (roe === 'defend' && (danger || d < 6 || list.some((x) => x.h.kind === 'animal' && x.h.a.state !== 'stalk'))) || (roe === 'avoid' && danger && d < 3);
  else shoot = c.dept === 'sec' || danger;
  if (!shoot) return false;
  const p = hostilePos(h);
  c.moving = false;
  c.facing = p.x >= c.x ? 1 : -1;
  if (c.fireCd <= 0) {
    c.fireCd = 0.7 + rng.next() * 0.5;
    const moving = h.kind === 'animal' ? h.a.state === 'charge' : h.n.moving;
    const chance = Math.min(0.9, 0.22 + c.skills.shooting * 0.035 - (moving ? 0.08 : 0) - d * 0.01);
    const hit = rng.chance(chance);
    if (hit) applyHit(state, h, 9 + c.skills.shooting * 1.1, c);
    ev.shot?.(c.x, c.y, p.x, p.y, hit);
    if (rng.chance(0.05)) ev.bubble({ kind: 'colonist', id: c.id }, rng.pick(['Contact! Open fire!', 'Keep it off them!', 'Hit it! Hit it!', 'Covering fire!']), 'bad');
  }
  return true;
}

/** Powered sentry turrets fire at hostiles in range. */
export function turretCombat(state: GameState, dt: number, ev: SimEvents, rng: Rng): void {
  for (const b of state.buildings) {
    if (b.def !== 'turret' || !b.built || !b.powered) continue;
    b.prod -= dt;
    if (b.prod > 0) continue;
    const cx = b.x + 0.5, cy = b.y + 0.5;
    const list = hostilesNear(state, cx, cy, BUILDINGS.turret.range ?? 9);
    if (!list.length) continue;
    b.prod = 0.45;
    const { h, d } = list[0];
    const p = hostilePos(h);
    const hit = rng.chance(Math.max(0.35, 0.75 - d * 0.03));
    if (hit) applyHit(state, h, 14, null);
    ev.shot?.(cx, cy, p.x, p.y, hit);
  }
}
