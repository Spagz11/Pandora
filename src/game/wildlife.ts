import { findPath } from './path';
import type { Rng } from './rng';
import { hurtColonist } from './combat';
import { moveAgent, neighbourTiles, type SimEvents } from './sim';
import { colonistById, sunlight, type Animal, type AnimalKind, type Colonist, type GameState } from './state';
import { BUILDINGS } from './defs';
import { idx, inBounds, T } from './world';

export interface AnimalStats {
  name: string;
  hp: number;
  roam: number;
  charge: number;
  dmg: [number, number];
  cooldown: number;
  sight: number;
  fleeHp: number;
  /** Hunts people (predator) or only defends itself (grazer). */
  predator: boolean;
  desc: string;
}

export const ANIMALS: Record<AnimalKind, AnimalStats> = {
  thanator: {
    name: 'Thanator', hp: 140, roam: 0.55, charge: 2.2, dmg: [16, 28], cooldown: 1.3, sight: 9, fleeHp: 55, predator: true,
    desc: 'Apex predator. Solitary, stalks its prey, then charges.',
  },
  viperwolf: {
    name: 'Viperwolf', hp: 45, roam: 0.7, charge: 2.0, dmg: [5, 9], cooldown: 1.2, sight: 7, fleeHp: 22, predator: true,
    desc: 'Pack hunter. Rests by day, hunts at night. Avoids lit areas; the pack scatters when one is badly hurt.',
  },
  hammerhead: {
    name: 'Hammerhead', hp: 170, roam: 0.32, charge: 2.1, dmg: [18, 26], cooldown: 2.4, sight: 4.5, fleeHp: 60, predator: false,
    desc: 'Armoured grazer. Charges anyone who gets too close to the herd.',
  },
};

function baseCentre(state: GameState): { x: number; y: number } {
  const pad = state.buildings.find((b) => b.def === 'pad');
  return pad ? { x: pad.x + 2, y: pad.y + 2 } : { x: state.world.w / 2, y: state.world.h / 2 };
}

function walkableSpot(state: GameState, rng: Rng, cx: number, cy: number, minR: number, maxR: number, pred?: (t: number) => boolean): { x: number; y: number } | null {
  const wd = state.world;
  for (let k = 0; k < 120; k++) {
    const a = rng.next() * Math.PI * 2;
    const d = rng.range(minR, maxR);
    const x = Math.floor(cx + Math.cos(a) * d);
    const y = Math.floor(cy + Math.sin(a) * d);
    if (!inBounds(wd, x, y) || x < 2 || y < 2 || x > wd.w - 3 || y > wd.h - 3) continue;
    const i = idx(wd.w, x, y);
    if (wd.cost[i] <= 0) continue;
    if (pred && !pred(wd.terrain[i])) continue;
    return { x, y };
  }
  return null;
}

export function makeAnimal(state: GameState, kind: AnimalKind, x: number, y: number, pack: number, mission = -1): Animal {
  return {
    id: state.nextId++, kind, x: x + 0.5, y: y + 0.5, hp: ANIMALS[kind].hp, state: 'roam', target: -1, path: [], facing: 1,
    heading: 0, moving: false, timer: 0, repath: 0, mission, fleeX: x, fleeY: y, homeX: x + 0.5, homeY: y + 0.5, pack,
  };
}

const TARGET: Record<AnimalKind, number> = { hammerhead: 12, viperwolf: 8, thanator: 2 };

function spawnGroup(state: GameState, rng: Rng, kind: AnimalKind, minR: number, maxR: number): void {
  const b = baseCentre(state);
  const open = (t: number) => t === T.Moss || t === T.Floor || t === T.Mud;
  const spot = walkableSpot(state, rng, b.x, b.y, minR, maxR, open);
  if (!spot) return;
  const size = kind === 'hammerhead' ? rng.int(3, 5) : kind === 'viperwolf' ? rng.int(3, 5) : 1;
  const pack = kind === 'thanator' ? 0 : state.nextId++;
  for (let k = 0; k < size; k++) {
    const s = walkableSpot(state, rng, spot.x, spot.y, 0, 3) ?? spot;
    const a = makeAnimal(state, kind, s.x, s.y, pack);
    a.homeX = spot.x + 0.5;
    a.homeY = spot.y + 0.5;
    state.animals.push(a);
  }
}

/** Initial wildlife: herds, packs and a couple of thanators, all well away from the outpost. */
export function populateWildlife(state: GameState, rng: Rng): void {
  for (let k = 0; k < 3; k++) spawnGroup(state, rng, 'hammerhead', 28, 80);
  for (let k = 0; k < 2; k++) spawnGroup(state, rng, 'viperwolf', 32, 85);
  for (let k = 0; k < 2; k++) spawnGroup(state, rng, 'thanator', 50, 95);
}

/** Once a day, numbers recover toward their natural level from the edges of the map. */
export function replenishWildlife(state: GameState, rng: Rng): void {
  const mult = state.storyteller === 'frontier' ? 0.7 : state.storyteller === 'reckoning' ? 1.4 : 1;
  for (const kind of ['hammerhead', 'viperwolf', 'thanator'] as AnimalKind[]) {
    const n = state.animals.filter((a) => a.kind === kind && a.state !== 'dead' && a.mission < 0).length;
    if (n < TARGET[kind] * mult && rng.chance(0.5)) spawnGroup(state, rng, kind, 60, 95);
  }
}

/** Is this point lit at night (floodlights, lit pads and modules)? Viperwolves avoid light. */
export function litByFloodlight(state: GameState, x: number, y: number): boolean {
  for (const b of state.buildings) {
    const d = BUILDINGS[b.def];
    if (!d.light || !b.built || (d.power < 0 && !b.powered)) continue;
    const r = b.def === 'floodlight' ? 7.5 : d.light + 1.5;
    if (Math.hypot(x - (b.x + d.w / 2), y - (b.y + d.h / 2)) <= r) return true;
  }
  return false;
}

/** Visible, living colonists an animal could notice. */
function prey(state: GameState): Colonist[] {
  return state.colonists.filter((c) => !c.dead && !c.hidden && !c.indoor);
}

function nearestPrey(_state: GameState, a: Animal, list: Colonist[], r: number): Colonist | undefined {
  let best: Colonist | undefined;
  let bd = r;
  for (const c of list) {
    const d = Math.hypot(c.x - a.x, c.y - a.y);
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best;
}

export function startFlee(a: Animal, fromX: number, fromY: number, rng: Rng, dist = 26): void {
  a.state = 'flee';
  const ang = Math.atan2(a.y - fromY, a.x - fromX) + rng.range(-0.5, 0.5);
  a.fleeX = a.x + Math.cos(ang) * dist;
  a.fleeY = a.y + Math.sin(ang) * dist;
  a.path = [];
  a.repath = 0;
}

/** Hooks other systems use when animals do notable things. */
export interface WildlifeHooks {
  onAttack?(a: Animal, c: Colonist): void;
  onKill?(a: Animal, c: Colonist): void;
  onDeath?(a: Animal): void;
  onFlee?(a: Animal): void;
  onCharge?(a: Animal, c: Colonist): void;
}

export const hooks: WildlifeHooks = {};

export function updateAnimals(state: GameState, dt: number, ev: SimEvents, rng: Rng): void {
  const wd = state.world;
  const night = 1 - sunlight(state.time);
  const people = prey(state);
  const base = baseCentre(state);
  for (const a of state.animals) {
    if (a.state === 'dead') {
      a.timer += dt;
      if (a.timer > 2880) a.hp = -999;
      continue;
    }
    const st = ANIMALS[a.kind];
    if (a.hp <= 0) {
      a.state = 'dead';
      a.moving = false;
      a.path = [];
      a.timer = 0;
      a.hp = 0;
      hooks.onDeath?.(a);
      continue;
    }
    if (a.hp < st.fleeHp && a.state !== 'flee') {
      const near = nearestPrey(state, a, people, 30);
      startFlee(a, near?.x ?? a.x, near?.y ?? a.y, rng);
      hooks.onFlee?.(a);
      // A wolf pack scatters when one of them is badly hurt.
      if (a.kind === 'viperwolf' && a.pack)
        for (const o of state.animals)
          if (o.pack === a.pack && o !== a && o.state !== 'dead' && o.state !== 'flee') startFlee(o, near?.x ?? o.x, near?.y ?? o.y, rng);
    }
    a.repath -= dt;
    a.timer += dt;

    if (a.state === 'flee') {
      if (a.repath <= 0 || !a.path.length) {
        a.repath = 3;
        const fx = Math.max(1, Math.min(wd.w - 2, Math.round(a.fleeX))), fy = Math.max(1, Math.min(wd.h - 2, Math.round(a.fleeY)));
        a.path = findPath(wd, idx(wd.w, Math.floor(a.x), Math.floor(a.y)), new Set([idx(wd.w, fx, fy)]), 2000) ?? [];
        // Nowhere to run: hunker down where it is.
        if (!a.path.length) {
          a.fleeX = a.x;
          a.fleeY = a.y;
        }
      }
      const r = moveAgent(state, a, dt, st.charge * 0.85);
      if (r !== 'moving' || Math.hypot(a.x - a.fleeX, a.y - a.fleeY) < 2) {
        if (a.mission >= 0) {
          a.state = 'dead';
          a.hp = -999; // gone from the area
        } else {
          a.state = 'roam';
          a.homeX = a.x;
          a.homeY = a.y;
          // Having escaped, it licks its wounds: enough to stop panicking.
          a.hp = Math.min(st.hp, Math.max(a.hp + 20, st.fleeHp + 15));
        }
      }
      continue;
    }

    // Choose targets.
    let target = a.target >= 0 ? colonistById(state, a.target) : undefined;
    if (target && (target.dead || target.hidden || target.indoor)) {
      target = undefined;
      a.target = -1;
      if (a.state !== 'roam') a.state = 'roam';
    }
    if (a.state === 'roam' || a.state === 'rest') {
      if (a.timer >= 1) {
        a.timer = 0;
        let notice: Colonist | undefined;
        if (a.mission >= 0) notice = nearestPrey(state, a, people.filter((c) => c.mission === a.mission), 60);
        else if (st.predator) {
          const hunting = a.kind === 'thanator' || night > 0.5;
          if (hunting) {
            notice = nearestPrey(state, a, people, st.sight);
            if (notice && a.kind === 'viperwolf' && litByFloodlight(state, notice.x, notice.y)) notice = undefined;
          }
        } else if ((state.flags[`calm${a.pack || a.id}`] ?? 0) < state.time) notice = nearestPrey(state, a, people, st.sight);
        if (notice) {
          a.target = notice.id;
          target = notice;
          if (st.predator) {
            a.state = a.kind === 'thanator' ? 'stalk' : 'charge';
            // The whole pack joins in.
            if (a.pack) for (const o of state.animals) if (o.pack === a.pack && o.state !== 'dead' && o.state !== 'flee') {
              o.target = notice.id;
              o.state = 'charge';
            }
          } else a.state = 'charge';
          if (a.state === 'charge') hooks.onCharge?.(a, notice);
        }
      }
    }

    if ((a.state === 'stalk' || a.state === 'charge' || a.state === 'attack') && target) {
      const dist = Math.hypot(target.x - a.x, target.y - a.y);
      if (a.state === 'stalk' && dist < 7) {
        a.state = 'charge';
        a.repath = 0;
        hooks.onCharge?.(a, target);
      }
      if (a.state === 'attack') {
        a.moving = false;
        a.heading = Math.atan2(target.y - a.y, target.x - a.x);
        a.facing = target.x >= a.x ? 1 : -1;
        if (dist > 1.8) {
          a.state = 'charge';
          a.repath = 0;
          continue;
        }
        if (a.timer >= st.cooldown) {
          a.timer = 0;
          const dmg = rng.range(st.dmg[0], st.dmg[1]);
          hooks.onAttack?.(a, target);
          const killed = hurtColonist(state, target, dmg, `killed by a ${st.name.toLowerCase()}`, ev);
          if (killed) {
            hooks.onKill?.(a, target);
            startFlee(a, target.x, target.y, rng);
          } else if (!st.predator) {
            // Grazers make their point, back off and calm down for a while.
            startFlee(a, target.x, target.y, rng, 10);
            state.flags[`calm${a.pack || a.id}`] = state.time + 90;
          }
        }
        continue;
      }
      // Give up the chase if the target escapes far enough, or (wolves) into the light.
      const giveUp = a.mission < 0 && (dist > st.sight * 3 || (!st.predator && dist > 9) || (a.kind === 'viperwolf' && litByFloodlight(state, target.x, target.y)));
      if (giveUp) {
        a.state = 'roam';
        a.target = -1;
        continue;
      }
      if (a.repath <= 0 || !a.path.length) {
        a.repath = a.state === 'charge' ? 0.8 : 3;
        const p = findPath(wd, idx(wd.w, Math.floor(a.x), Math.floor(a.y)), neighbourTiles(state, idx(wd.w, Math.floor(target.x), Math.floor(target.y))), 2500);
        a.path = p ?? [];
        if (!p) {
          // Can't reach them (river, fence, rock): lose interest after a couple of tries.
          a.pack = a.pack;
          a.timer = 0;
          const fails = (state.flags[`nopath${a.id}`] ?? 0) + 1;
          state.flags[`nopath${a.id}`] = fails;
          if (fails >= 2) {
            state.flags[`nopath${a.id}`] = 0;
            a.state = 'roam';
            a.target = -1;
            a.repath = 15;
            continue;
          }
        } else state.flags[`nopath${a.id}`] = 0;
      }
      moveAgent(state, a, dt, a.state === 'charge' ? st.charge : st.roam * 1.2);
      if (a.state === 'charge' && dist < 1.4) {
        a.state = 'attack';
        a.timer = st.cooldown * 0.5;
        a.path = [];
      }
      continue;
    }

    // Idle behaviour: rest or wander around home, viperwolves prowl closer to the base at night.
    if (a.kind === 'viperwolf' && night < 0.4 && a.mission < 0) {
      a.state = 'rest';
      a.moving = false;
      continue;
    }
    a.state = 'roam';
    if (!a.path.length && a.repath <= 0) {
      a.repath = 4 + rng.next() * 8;
      let cx = a.homeX, cy = a.homeY, r = a.kind === 'thanator' ? 18 : 9;
      const today = Math.floor(state.time / 1440);
      if (a.kind === 'viperwolf' && night > 0.6 && (state.flags[`prowlCheck${a.pack}`] ?? -1) !== today) {
        // Each night a pack decides whether to come sniffing around the outpost.
        state.flags[`prowlCheck${a.pack}`] = today;
        const chance = state.time < 3 * 1440 ? 0 : state.storyteller === 'frontier' ? 0.15 : state.storyteller === 'reckoning' ? 0.5 : 0.3;
        if (rng.chance(chance)) state.flags[`prowl${a.pack}`] = today;
      }
      if (a.kind === 'viperwolf' && night > 0.6 && (state.flags[`prowl${a.pack}`] ?? -1) === today) {
        // Prowl toward the outpost.
        cx = a.homeX + (base.x - a.homeX) * 0.55;
        cy = a.homeY + (base.y - a.homeY) * 0.55;
        r = 12;
      }
      if (a.pack) {
        const lead = state.animals.find((o) => o.pack === a.pack && o.state !== 'dead');
        if (lead && lead !== a) {
          cx = lead.x;
          cy = lead.y;
          r = 3;
        }
      }
      const spot = walkableSpot(state, rng, cx, cy, 0, r);
      if (spot) a.path = findPath(wd, idx(wd.w, Math.floor(a.x), Math.floor(a.y)), new Set([idx(wd.w, spot.x, spot.y)]), 1500) ?? [];
    }
    if (a.path.length) moveAgent(state, a, dt, st.roam);
    else a.moving = false;
  }
  // Remove animals that left the area and corpses that have rotted away.
  state.animals = state.animals.filter((a) => !(a.state === 'dead' && a.hp < -900));
}

/** Spawn a mission-hunting thanator near a field team. */
export function spawnHunter(state: GameState, missionId: number, ref: Colonist, rng: Rng): boolean {
  const wd = state.world;
  for (let k = 0; k < 40; k++) {
    const a = rng.next() * Math.PI * 2;
    const d = rng.range(13, 18);
    const x = Math.floor(ref.x + Math.cos(a) * d);
    const y = Math.floor(ref.y + Math.sin(a) * d);
    if (!inBounds(wd, x, y) || wd.cost[idx(wd.w, x, y)] <= 0) continue;
    const an = makeAnimal(state, 'thanator', x, y, 0, missionId);
    an.state = 'stalk';
    an.target = ref.id;
    state.animals.push(an);
    return true;
  }
  return false;
}
