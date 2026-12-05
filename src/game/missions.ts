import { BUILDINGS, TRAITS, type Skill } from './defs';
import { FLAVOR } from './flavor';
import { findPath } from './path';
import type { Rng } from './rng';
import {
  addLog, addMemory, alive, approachTiles, moveAgent, startTask, workSpeed, type SimEvents,
} from './sim';
import { colonistCombat, hurtColonist } from './combat';
import { clanEvent, inTerritory } from './navi';
import { spawnHunter } from './wildlife';
import {
  colonistById, compass, hourOf, sunlight,
  type Aircraft, type Animal, type Colonist, type GameState, type Mission, type MissionType, type Roe, type Tone,
} from './state';
import { idx, inBounds, reveal, T, V } from './world';

/* ------------------------------------------------------------- lookups */

export const MISSION_NAMES: Record<MissionType, string> = {
  samples: 'Sample run',
  scout: 'Scouting',
  salvage: 'Salvage',
  contact: 'Contact',
};

const TEAM_NAMES: Record<MissionType, string> = {
  samples: 'Sample team',
  scout: 'Scout team',
  salvage: 'Salvage team',
  contact: 'Contact team',
};

export const ACTIVE: Mission['status'][] = ['boarding', 'outbound', 'onsite', 'extract', 'returning'];

export function missionById(state: GameState, id: number): Mission | undefined {
  return state.missions.find((m) => m.id === id);
}

export function activeMission(state: GameState): Mission | undefined {
  return state.missions.find((m) => ACTIVE.includes(m.status));
}

export function pendingRequests(state: GameState): Mission[] {
  return state.missions.filter((m) => m.status === 'proposed');
}

export function samson(state: GameState): Aircraft | undefined {
  return state.aircraft.find((a) => a.kind === 'samson');
}

export function helipad(state: GameState) {
  return state.buildings.find((b) => b.def === 'helipad');
}

export function dangerLabel(d: number): string {
  return d <= 1 ? 'Low' : d === 2 ? 'Moderate' : 'High';
}

export function rewardText(m: Mission): string {
  if (m.type === 'samples') return `About ${m.goal} research samples`;
  if (m.type === 'salvage') return `About ${m.goal * 11} steel from the wreck`;
  if (m.type === 'contact') return 'Better relations with the clan (gifts: 20 food, 10 steel)';
  return `Map ${m.goal} areas of unexplored jungle`;
}

export function missionSkill(type: MissionType): Skill {
  return type === 'samples' ? 'science' : type === 'salvage' ? 'construction' : type === 'contact' ? 'social' : 'shooting';
}

export function baseDistance(state: GameState, x: number, y: number): number {
  const h = helipad(state);
  return h ? Math.hypot(x - (h.x + 1.5), y - (h.y + 1.5)) : 0;
}

/** True if a point is inside radio range of the helipad mast or a powered relay. */
export function inRadio(state: GameState, x: number, y: number): boolean {
  for (const b of state.buildings) {
    const d = BUILDINGS[b.def];
    if (!d.radio || !b.built) continue;
    if (d.power < 0 && !b.powered) continue;
    if (Math.hypot(x - (b.x + d.w / 2), y - (b.y + d.h / 2)) <= d.radio) return true;
  }
  return false;
}

export function teamMembers(state: GameState, m: Mission): Colonist[] {
  return m.team.map((id) => colonistById(state, id)).filter((c): c is Colonist => !!c);
}

function living(state: GameState, m: Mission): Colonist[] {
  return teamMembers(state, m).filter((c) => !c.dead && c.mission === m.id);
}

/** Colonists available to send: at base, alive, healthy enough. */
export function availableForMission(state: GameState): Colonist[] {
  return alive(state).filter((c) => c.mission < 0 && c.health > 40 && !c.suffocating);
}

/* ---------------------------------------------------------- messaging */

function teamName(m: Mission): string {
  return TEAM_NAMES[m.type];
}

function say(state: GameState, ev: SimEvents, m: Mission, text: string, tone: Tone, who = -1, log = true): void {
  m.events.push({ time: state.time, text, tone, heard: m.contact });
  if (m.events.length > 60) m.events.shift();
  if (!m.contact) return;
  const speaker = who >= 0 ? who : m.leader;
  const c = colonistById(state, speaker);
  if (c && !c.hidden && !c.dead) ev.bubble({ kind: 'colonist', id: speaker }, text, tone);
  if (log) addLog(state, ev, `${teamName(m)}: ${text}`, tone, c && !c.hidden ? { kind: 'colonist', id: speaker } : undefined);
}

/* ---------------------------------------------------------- proposals */

function pickTeam(state: GameState, type: MissionType, size: number): number[] {
  const pool = availableForMission(state);
  const skill = missionSkill(type);
  const lead = [...pool].sort((a, b) => b.skills[skill] - a.skills[skill])[0];
  if (!lead) return [];
  const team = [lead];
  // Always try to bring someone from Security as escort.
  const guard = pool.filter((c) => c !== lead && c.dept === 'sec').sort((a, b) => b.skills.shooting - a.skills.shooting)[0];
  if (guard && team.length < size) team.push(guard);
  const rest = pool.filter((c) => !team.includes(c)).sort((a, b) => b.skills[skill] + b.skills.shooting * 0.5 - (a.skills[skill] + a.skills.shooting * 0.5));
  for (const c of rest) {
    if (team.length >= size) break;
    team.push(c);
  }
  return team.map((c) => c.id);
}

function randomJungleSpot(state: GameState, rng: Rng, minD: number, maxD: number, explored: boolean | null): { x: number; y: number } | null {
  const wd = state.world;
  const h = helipad(state)!;
  for (let k = 0; k < 300; k++) {
    const a = rng.next() * Math.PI * 2;
    const d = rng.range(minD, maxD);
    const x = Math.floor(h.x + 1.5 + Math.cos(a) * d);
    const y = Math.floor(h.y + 1.5 + Math.sin(a) * d);
    if (!inBounds(wd, x, y) || x < 3 || y < 3 || x > wd.w - 4 || y > wd.h - 4) continue;
    const i = idx(wd.w, x, y);
    if (wd.cost[i] <= 0 && wd.veg[i] !== V.Tree) continue;
    if (wd.terrain[i] === T.Deep || wd.terrain[i] === T.Shallow) continue;
    if (explored !== null && !!wd.explored[i] !== explored) continue;
    return { x, y };
  }
  return null;
}

function newMission(state: GameState, type: MissionType, dept: string, x: number, y: number, siteName: string, poi: number): Mission {
  return {
    id: state.nextId++, type, status: 'proposed', dept, proposer: -1, reason: '', siteX: x, siteY: y, siteName, poi,
    lzX: x, lzY: y, team: [], leader: -1, useAircraft: true, roe: 'defend', threat: 0, danger: 1, progress: 0, goal: 4,
    found: 0, created: state.time, expires: state.time + 8 * 60, started: 0, ended: 0, waypoints: [], spareFilters: 0,
    rations: 0, contact: true, lastKnownX: x, lastKnownY: y, events: [], outcome: '', nextEventAt: 0, nextReportAt: 0,
    predators: 0, injuries: 0, deaths: 0, boardDeadline: 0, progressAt: 0, silentSince: -1,
  };
}

export function proposeMission(state: GameState, ev: SimEvents, rng: Rng): Mission | null {
  const h = helipad(state);
  if (!h) return null;
  const choices: { type: MissionType; w: number }[] = [];
  const crash = state.pois.filter((p) => p.discovered && p.kind === 'crash' && p.yield >= 20);
  const sampleSites = state.pois.filter((p) => p.discovered && p.kind !== 'crash' && p.yield > 0);
  const hidden = state.pois.filter((p) => !p.discovered);
  if (crash.length) choices.push({ type: 'salvage', w: 1.5 });
  choices.push({ type: 'samples', w: 1.2 });
  const scoutsDone = state.missions.filter((m) => m.type === 'scout' && m.status === 'done').length;
  if (hidden.length) choices.push({ type: 'scout', w: scoutsDone === 0 ? 1.6 : scoutsDone < 3 ? 0.8 : 0.45 });
  const clan = state.clan;
  const village = state.pois.find((p) => p.kind === 'village');
  if (clan && clan.aware && !clan.raidActive && clan.attitude > -70 && clan.attitude < 70 && (village?.discovered || clan.contacted))
    choices.push({ type: 'contact', w: clan.contacted ? 0.5 : 1.4 });
  let roll = rng.next() * choices.reduce((s, c) => s + c.w, 0);
  let type: MissionType = 'samples';
  for (const c of choices) {
    roll -= c.w;
    if (roll <= 0) {
      type = c.type;
      break;
    }
  }

  let m: Mission;
  const cx = h.x + 1.5;
  const cy = h.y + 1.5;
  const where = (x: number, y: number) => `${Math.round(Math.hypot(x - cx, y - cy))} tiles ${compass(x - cx, y - cy).toLowerCase()}`;
  if (type === 'salvage') {
    const p = rng.pick(crash);
    m = newMission(state, 'salvage', 'ops', p.x, p.y, p.name, p.id);
    m.goal = Math.max(2, Math.min(6, Math.ceil(p.yield / 12)));
  } else if (type === 'samples') {
    const p = sampleSites.length && rng.chance(0.7) ? rng.pick(sampleSites) : null;
    if (p) {
      m = newMission(state, 'samples', 'sci', p.x, p.y, p.name, p.id);
      m.goal = p.kind === 'grove' ? 6 : 5;
    } else {
      const spot = randomJungleSpot(state, rng, 18, 46, null) ?? { x: cx + 25, y: cy };
      m = newMission(state, 'samples', 'sci', spot.x, spot.y, `Jungle, ${where(spot.x, spot.y)}`, -1);
      m.goal = 4;
    }
  } else if (type === 'contact') {
    const c = state.clan!;
    const a = Math.atan2(cy - c.villageY, cx - c.villageX);
    const x = Math.round(c.villageX + Math.cos(a) * 6);
    const y = Math.round(c.villageY + Math.sin(a) * 6);
    m = newMission(state, 'contact', 'sci', x, y, `${c.name} village`, -1);
    m.goal = 3;
  } else {
    // Head toward something undiscovered without knowing exactly where it is.
    const p = rng.pick(hidden);
    const x = Math.max(6, Math.min(state.world.w - 7, Math.round(p.x + rng.range(-6, 6))));
    const y = Math.max(6, Math.min(state.world.h - 7, Math.round(p.y + rng.range(-6, 6))));
    m = newMission(state, 'scout', 'sec', x, y, `Unmapped jungle, ${where(x, y)}`, -1);
    m.goal = 4;
  }

  const dist = Math.hypot(m.siteX - cx, m.siteY - cy);
  const poi = state.pois.find((p) => p.id === m.poi);
  m.danger = Math.max(1, Math.min(3, 1 + (dist > 45 ? 1 : 0) + (poi?.kind === 'cave' ? 1 : 0) + (rng.chance(0.25) ? 1 : 0)));
  if (state.clan && inTerritory(state, m.siteX, m.siteY) && state.clan.attitude < -12) m.danger = Math.min(3, m.danger + 1);
  m.team = pickTeam(state, type, type === 'samples' ? 3 : type === 'salvage' ? 4 : 3);
  if (m.team.length < 2) return null;
  m.leader = m.team[0];
  m.proposer = m.leader;
  m.useAircraft = dist > 14;
  m.roe = type === 'scout' ? 'defend' : 'defend';
  const lead = colonistById(state, m.leader)!;
  const last = lead.name.split(' ')[1];
  const reasons: Record<MissionType, string[]> = {
    samples: [
      `Dr. ${last} wants specimens from ${m.siteName} while the spore season lasts.`,
      `Science needs fresh flora samples to keep the Company's research grant flowing.`,
      `${lead.name.split(' ')[0]} spotted unusual bioluminescent growth from the air and wants a closer look.`,
    ],
    salvage: [
      `Operations wants the steel and parts from the ${m.siteName} before the jungle swallows it.`,
      `${lead.name.split(' ')[0]} reckons the ${m.siteName} still has usable alloy plating.`,
    ],
    contact: [
      `${lead.name.split(' ')[0]} wants to bring gifts to the ${state.clan?.name} clan and try to talk.`,
      `Science believes peaceful contact with the ${state.clan?.name} is possible. ${lead.name.split(' ')[0]} volunteers to lead.`,
    ],
    scout: [
      `Security wants eyes on the jungle to the ${compass(m.siteX - cx, m.siteY - cy).toLowerCase()} before we expand further.`,
      `Sensor returns suggest something out there. ${lead.name.split(' ')[0]} wants to map it.`,
    ],
  };
  m.reason = rng.pick(reasons[type]);
  state.missions.push(m);
  addLog(state, ev, `New mission request: ${MISSION_NAMES[type]} to ${m.siteName}.`, 'info');
  ev.request?.(m);
  return m;
}

function maybePropose(state: GameState, ev: SimEvents, rng: Rng): void {
  if ((state.flags.nextProposal ?? 0) > state.time) return;
  state.flags.nextProposal = state.time + 60;
  if (state.flags.introPending) return;
  if (pendingRequests(state).length || activeMission(state)) return;
  const s = samson(state);
  if (!s || s.phase !== 'parked') return;
  if (availableForMission(state).length < 3) return;
  const h = hourOf(state.time);
  if (h < 6 || h > 15) return;
  const lastEnd = Math.max(0, ...state.missions.map((m) => m.ended || 0));
  if (state.time - lastEnd < 4 * 60) return;
  const first = !state.flags.firstRequest;
  if (first && state.time < 10.5 * 60) return;
  if (first || rng.chance(0.2)) {
    if (proposeMission(state, ev, rng)) state.flags.firstRequest = 1;
  }
}

/* --------------------------------------------------- approval & orders */

export interface MissionOrders {
  team: number[];
  leader: number;
  useAircraft: boolean;
  roe: Roe;
}

const footCache = new Map<number, boolean>();

/** Whether the site can be reached on foot from the helipad (cached per mission). */
export function reachableOnFoot(state: GameState, m: Mission): boolean {
  const cached = footCache.get(m.id);
  if (cached !== undefined) return cached;
  const h = helipad(state);
  const wd = state.world;
  let ok = false;
  if (h && baseDistance(state, m.siteX, m.siteY) <= 60) {
    const lz = findLz(state, m.siteX, m.siteY);
    const goals = new Set<number>();
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) if (inBounds(wd, lz.x + dx, lz.y + dy)) goals.add(idx(wd.w, lz.x + dx, lz.y + dy));
    ok = !!findPath(wd, idx(wd.w, h.x + 1, h.y + 1), goals, 60000);
  }
  footCache.set(m.id, ok);
  return ok;
}

export function canApprove(state: GameState, m: Mission, o: MissionOrders): string | null {
  if (m.status !== 'proposed') return 'This request is no longer open.';
  if (activeMission(state)) return 'Another team is already in the field.';
  if (o.team.length < 2) return 'Send at least two people.';
  if (!o.team.includes(o.leader)) return 'Pick a leader from the team.';
  const avail = new Set(availableForMission(state).map((c) => c.id));
  if (o.team.some((id) => !avail.has(id))) return 'Someone on the team is unavailable.';
  if (o.useAircraft && samson(state)?.phase !== 'parked') return 'The Samson isn’t on its pad.';
  if (!o.useAircraft && !reachableOnFoot(state, m)) return 'There’s no way through on foot. Take the Samson.';
  if (m.type === 'contact' && (state.res.food < 20 || state.res.steel < 10)) return 'Gifts need 20 food and 10 steel.';
  return null;
}

function findLz(state: GameState, x: number, y: number): { x: number; y: number } {
  const wd = state.world;
  const ok = (cx: number, cy: number) => {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const xx = cx + dx;
        const yy = cy + dy;
        if (!inBounds(wd, xx, yy)) return false;
        const i = idx(wd.w, xx, yy);
        if (wd.cost[i] <= 0 || wd.terrain[i] === T.Shallow) return false;
      }
    return true;
  };
  for (let r = 0; r <= 16; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (ok(x + dx, y + dy)) return { x: x + dx, y: y + dy };
      }
  return { x, y };
}

export function approveMission(state: GameState, m: Mission, o: MissionOrders, ev: SimEvents): string | null {
  const err = canApprove(state, m, o);
  if (err) return err;
  m.team = [...o.team];
  m.leader = o.leader;
  m.useAircraft = o.useAircraft;
  m.roe = o.roe;
  const n = m.team.length;
  if (m.type === 'contact') {
    state.res.food -= 20;
    state.res.steel -= 10;
  }
  m.spareFilters = Math.min(Math.floor(state.res.filters), n * 2);
  state.res.filters -= m.spareFilters;
  m.rations = Math.min(Math.floor(state.res.food), n * 2);
  state.res.food -= m.rations;
  const lz = findLz(state, m.siteX, m.siteY);
  m.lzX = lz.x;
  m.lzY = lz.y;
  m.started = state.time;
  m.nextEventAt = state.time + 30;
  m.nextReportAt = state.time + 70;
  m.contact = true;
  if (m.type === 'scout') {
    const wd = state.world;
    const a0 = Math.atan2(m.siteY - wd.h / 2, m.siteX - wd.w / 2);
    for (let k = 0; k < m.goal; k++) {
      const a = a0 + (k - (m.goal - 1) / 2) * 0.9 + Math.PI * (k % 2) * 0.15;
      const r = 6 + k * 3;
      const x = Math.max(2, Math.min(wd.w - 3, Math.round(m.siteX + Math.cos(a) * r)));
      const y = Math.max(2, Math.min(wd.h - 3, Math.round(m.siteY + Math.sin(a) * r)));
      m.waypoints.push(idx(wd.w, x, y));
    }
  }
  for (const c of teamMembers(state, m)) {
    c.mission = m.id;
    c.task = null;
    c.path = [];
    c.workplace = null;
  }
  if (m.useAircraft) {
    m.status = 'boarding';
    m.boardDeadline = state.time + 90;
  } else m.status = 'outbound';
  const lead = colonistById(state, m.leader)!;
  addLog(state, ev, `${MISSION_NAMES[m.type]} to ${m.siteName} approved. ${lead.name} leads ${n} people${m.useAircraft ? ' by Samson' : ' on foot'}.`, 'good', { kind: 'colonist', id: lead.id });
  state.flags.nextAssign = 0;
  return null;
}

export function denyMission(state: GameState, m: Mission, ev: SimEvents, expired = false): void {
  m.status = expired ? 'expired' : 'denied';
  m.ended = state.time;
  for (const c of alive(state))
    if (c.dept === m.dept) addMemory(c, `denied-${m.id}`, expired ? 'Our request was ignored' : 'Our request was denied', -3, state.time + 1440);
  addLog(state, ev, expired ? `The request for a ${MISSION_NAMES[m.type].toLowerCase()} expired without an answer.` : `${MISSION_NAMES[m.type]} to ${m.siteName} denied.`, 'info');
}

export function recallMission(state: GameState, m: Mission, ev: SimEvents): boolean {
  if (!m.contact) return false;
  if (m.status === 'boarding') {
    // Not yet airborne: just stand down.
    for (const c of teamMembers(state, m)) {
      c.mission = -1;
      c.hidden = false;
      c.task = null;
      c.path = [];
    }
    state.res.filters += m.spareFilters;
    state.res.food += m.rations;
    m.status = 'aborted';
    m.ended = state.time;
    m.outcome = 'Called off before take-off.';
    addLog(state, ev, `${MISSION_NAMES[m.type]} called off before take-off.`, 'info');
    return true;
  }
  if (m.status !== 'onsite' && m.status !== 'outbound') return false;
  say(state, ev, m, 'Copy, base. Pulling out now.', 'warn');
  beginExtract(state, m, ev, 'recalled');
  return true;
}

/* ---------------------------------------------------------- lifecycle */

function beginExtract(state: GameState, m: Mission, ev: SimEvents, why: 'done' | 'retreat' | 'recalled' | 'late'): void {
  m.status = 'extract';
  m.outcome = why;
  for (const c of living(state, m)) {
    c.task = null;
    c.path = [];
  }
  if (m.useAircraft) {
    const s = samson(state);
    if (s) {
      dispatchSamson(state, s, m, 'site');
      say(state, ev, m, why === 'retreat' ? 'Dustoff requested. Get us out of here!' : 'Requesting pickup at the LZ.', why === 'retreat' ? 'bad' : 'info', -1, false);
    }
  }
}

function dispatchSamson(state: GameState, s: Aircraft, m: Mission, dest: 'site' | 'home'): void {
  const h = helipad(state)!;
  s.fromX = s.x;
  s.fromY = s.y;
  s.toX = dest === 'site' ? m.lzX + 0.5 : h.x + 1.5;
  s.toY = dest === 'site' ? m.lzY + 0.5 : h.y + 1.5;
  s.dest = dest;
  s.mission = m.id;
  s.phase = 'flying';
  s.t = 0;
}

function finishMission(state: GameState, m: Mission, ev: SimEvents): void {
  const h = helipad(state)!;
  const wd = state.world;
  const members = teamMembers(state, m);
  const survivors = members.filter((c) => !c.dead);
  let k = 0;
  for (const c of survivors) {
    if (c.hidden) {
      c.hidden = false;
      c.x = h.x + 0.5 + (k % 3);
      c.y = h.y + 0.5 + Math.floor(k / 3);
      k++;
    }
    c.mission = -1;
    c.task = null;
    c.path = [];
  }
  // Leftover supplies go back into stores.
  state.res.filters += m.spareFilters;
  state.res.food += m.rations;
  m.spareFilters = 0;
  m.rations = 0;
  const gained: string[] = [];
  if (m.found > 0) {
    if (m.type === 'samples') {
      state.res.samples += m.found;
      gained.push(`${m.found} sample${m.found > 1 ? 's' : ''}`);
    } else if (m.type === 'salvage') {
      state.res.steel += m.found;
      gained.push(`${m.found} steel`);
    }
  }
  if (m.type === 'scout' && m.progress > 0) gained.push(`${m.progress} area${m.progress > 1 ? 's' : ''} mapped`);
  const success = m.progress >= m.goal;
  if (m.type === 'contact' && state.clan) {
    const clan = state.clan;
    if (success) {
      const social = survivors.reduce((s2, c) => s2 + c.skills.social, 0) / Math.max(1, survivors.length);
      clan.contacted = true;
      clanEvent(state, ev, `gifts${m.id}`, 'Strangers came with gifts and spoke with respect', 8 + social * 0.8, true);
      gained.push(`the ${clan.name} accepted our gifts`);
      for (const c of survivors) c.stance = Math.min(100, c.stance + 8);
    } else if (m.progress > 0) {
      clanEvent(state, ev, `gifts${m.id}`, 'Strangers came with gifts but left in haste', 3, true);
    }
  }
  const poiTaken = state.pois.find((p) => p.id === m.poi);
  if (m.type === 'samples' && poiTaken?.kind === 'grove' && inTerritory(state, poiTaken.x, poiTaken.y) && m.found > 0)
    clanEvent(state, ev, `sacred${m.id}`, `Sacred plants were taken from ${poiTaken.name}`, -5, true);
  m.status = survivors.length === 0 ? 'failed' : success ? 'done' : 'aborted';
  m.ended = state.time;
  const losses: string[] = [];
  if (m.deaths) losses.push(`${m.deaths} lost`);
  const injured = survivors.filter((c) => c.health < 70).length;
  if (injured) losses.push(`${injured} injured`);
  m.outcome = `${success ? 'Objectives complete' : m.status === 'failed' ? 'No survivors' : 'Aborted'}${gained.length ? ` · ${gained.join(', ')}` : ''}${losses.length ? ` · ${losses.join(', ')}` : ''}`;
  for (const c of survivors) {
    if (success) addMemory(c, `mission-${m.id}`, 'Successful expedition', 6, state.time + 1440);
    else addMemory(c, `mission-${m.id}`, 'Expedition cut short', -3, state.time + 1440);
    if (m.predators > 0) {
      if (c.traits.includes('brave')) addMemory(c, 'faced', 'Stared down a thanator', 4, state.time + 2880);
      else addMemory(c, 'faced', 'Faced a thanator', -6, state.time + 2880);
    }
    const skill = missionSkill(m.type);
    if (c.skills[skill] < 20 && (c.id === m.leader || Math.random() < 0.5)) c.skills[skill]++;
  }
  if (success) for (const c of alive(state)) if (c.dept === m.dept && c.mission < 0) addMemory(c, `deptwin-${m.id}`, 'Our expedition paid off', 3, state.time + 1440);
  addLog(state, ev, `${teamName(m)} is home. ${m.outcome}.`, success ? 'good' : m.deaths ? 'bad' : 'warn', { kind: 'building', id: h.id });
  for (const a of state.animals) if (a.mission === m.id && a.state !== 'dead') a.state = 'flee';
  void wd;
  state.flags.nextAssign = 0;
}

/** Called every sim step. */
export function updateMissions(state: GameState, dt: number, ev: SimEvents, rng: Rng): void {
  maybePropose(state, ev, rng);
  for (const s of state.aircraft) if (s.kind === 'samson') updateSamson(state, s, dt, ev);

  for (const m of state.missions) {
    if (m.status === 'proposed') {
      if (state.time > m.expires) denyMission(state, m, ev, true);
      continue;
    }
    if (!ACTIVE.includes(m.status)) continue;
    const people = living(state, m);
    updateContact(state, m, people, ev);

    if (people.length === 0 && m.status !== 'returning') {
      m.status = 'failed';
      m.ended = state.time;
      m.outcome = 'No survivors';
      addLog(state, ev, `Contact lost with the ${teamName(m).toLowerCase()} for good. No survivors.`, 'bad', undefined, true);
      const s = samson(state);
      if (s && s.mission === m.id && s.phase !== 'parked') dispatchSamson(state, s, m, 'home');
      continue;
    }
    // Promote a new leader if needed.
    if (!people.some((c) => c.id === m.leader) && people.length) {
      const nl = [...people].sort((a, b) => b.skills[missionSkill(m.type)] - a.skills[missionSkill(m.type)])[0];
      m.leader = nl.id;
      say(state, ev, m, `${nl.name.split(' ')[0]} taking command.`, 'warn', nl.id);
    }

    if (m.status === 'boarding') {
      const aboard = people.filter((c) => c.hidden).length;
      if (aboard === people.length || (state.time > m.boardDeadline && aboard > 0)) {
        for (const c of people) if (!c.hidden) {
          c.mission = -1;
          m.team = m.team.filter((id) => id !== c.id);
        }
        const s = samson(state);
        if (s) {
          dispatchSamson(state, s, m, 'site');
          m.status = 'outbound';
          addLog(state, ev, `The ${FLAVOR.dropship} lifts off for ${m.siteName} with ${aboard} aboard.`, 'info');
        }
      }
    } else if (m.status === 'outbound' && !m.useAircraft) {
      const lead = colonistById(state, m.leader);
      if (lead && Math.hypot(lead.x - m.siteX, lead.y - m.siteY) < 7) arriveOnSite(state, m, ev);
    } else if (m.status === 'onsite') {
      updateThreat(state, m, people, dt, ev, rng);
    } else if (m.status === 'extract' && !m.useAircraft) {
      const h = helipad(state)!;
      if (people.every((c) => Math.hypot(c.x - (h.x + 1.5), c.y - (h.y + 1.5)) < 7)) finishMission(state, m, ev);
    }

    // Field teams map what they see.
    if (m.status === 'onsite' || m.status === 'extract' || (m.status === 'outbound' && !m.useAircraft)) {
      if ((state.flags[`rev${m.id}`] ?? 0) <= state.time) {
        state.flags[`rev${m.id}`] = state.time + 1;
        for (const c of people) if (!c.hidden && reveal(state.world, c.x, c.y, m.type === 'scout' ? 8 : 6)) state.flags.fogVer = (state.flags.fogVer ?? 0) + 1;
        discoverPois(state, m, ev);
      }
    }
  }
}

function arriveOnSite(state: GameState, m: Mission, ev: SimEvents): void {
  m.status = 'onsite';
  m.progressAt = state.time;
  m.nextEventAt = state.time + 25;
  m.nextReportAt = state.time + 60;
  const msg: Record<MissionType, string> = {
    samples: 'On site. Starting sample collection.',
    salvage: 'At the wreck. Cutting torches out.',
    scout: 'In position. Moving out to map the area.',
    contact: 'We’re at the edge of their village. Hands where they can see them.',
  };
  const clan = state.clan;
  if (clan && inTerritory(state, m.siteX, m.siteY)) {
    if (m.type !== 'contact') clanEvent(state, ev, `trespass${m.id}`, 'Strangers walked their hunting grounds', clan.attitude >= 30 ? -0.5 : -3);
    if (clan.attitude < -35 || (m.type === 'contact' && clan.attitude < -20)) {
      // Ambush.
      const people = living(state, m);
      const victim = people[Math.floor(state.time) % Math.max(1, people.length)];
      m.threat = Math.min(100, m.threat + 45);
      if (victim) hurtColonist(state, victim, 14, 'killed in an ambush', ev, true);
      say(state, ev, m, msg[m.type], 'info');
      say(state, ev, m, 'Arrows! They don’t want us here!', 'bad');
      return;
    }
  }
  say(state, ev, m, msg[m.type], 'info');
}

function discoverPois(state: GameState, m: Mission, ev: SimEvents): void {
  const wd = state.world;
  for (const p of state.pois) {
    if (p.discovered || !wd.explored[idx(wd.w, p.x, p.y)]) continue;
    p.discovered = true;
    const what: Record<string, string> = {
      grove: 'a glowing grove full of specimens',
      crash: 'wreckage worth salvaging',
      spring: 'a spring with unusual flora',
      cave: 'a cave system',
    };
    say(state, ev, m, `Found something: ${what[p.kind]}. Marking it "${p.name}".`, 'good');
    if (!m.contact) addLog(state, ev, `Survey data later revealed: ${p.name}.`, 'good');
  }
}

function updateContact(state: GameState, m: Mission, people: Colonist[], ev: SimEvents): void {
  const s = samson(state);
  const visible = people.filter((c) => !c.hidden);
  let contact: boolean;
  if (!visible.length) {
    // Everyone's aboard the Samson: it has its own radio.
    contact = true;
  } else {
    const ref = visible.find((c) => c.id === m.leader) ?? visible[0];
    contact = inRadio(state, ref.x, ref.y);
    if (!contact && s && s.phase !== 'parked' && Math.hypot(s.x - ref.x, s.y - ref.y) < 25) contact = true;
    if (contact) {
      m.lastKnownX = ref.x;
      m.lastKnownY = ref.y;
      m.silentSince = -1;
    } else {
      // Brief dropouts at the edge of range don't count.
      if (m.silentSince < 0) m.silentSince = state.time;
      if (state.time - m.silentSince < 3) contact = m.contact;
    }
  }
  if (contact !== m.contact) {
    m.contact = contact;
    if (!contact) addLog(state, ev, `Lost radio contact with the ${teamName(m).toLowerCase()}.`, 'warn');
    else {
      const missed = m.events.filter((e) => !e.heard);
      for (const e of missed) e.heard = true;
      addLog(state, ev, `Radio contact restored with the ${teamName(m).toLowerCase()}${missed.length ? ` (${missed.length} update${missed.length > 1 ? 's' : ''} while silent)` : ''}.`, 'info');
      const last = missed[missed.length - 1];
      if (last) addLog(state, ev, `${teamName(m)}: ${last.text}`, last.tone);
    }
  }
}

function leaderNerve(c: Colonist | undefined): number {
  if (!c) return 50;
  let n = 55;
  for (const t of c.traits) n += TRAITS[t].nerve ?? 0;
  if (c.dept === 'sec') n += 10;
  if (c.traits.includes('optimist')) n += 5;
  if (c.traits.includes('pessimist')) n -= 5;
  return Math.max(25, Math.min(95, n));
}

const UNEASE = [
  { text: 'Thanator tracks. Fresh. Stay sharp.', threat: 12 },
  { text: 'Something big moving in the canopy…', threat: 7 },
  { text: 'Rain’s coming in hard. Visibility’s dropping.', threat: 6 },
  { text: 'Viperwolf calls to the north. Keep moving.', threat: 9 },
  { text: 'Compasses are acting up out here.', threat: 4 },
];

function updateThreat(state: GameState, m: Mission, people: Colonist[], dt: number, ev: SimEvents, rng: Rng): void {
  const night = 1 - sunlight(state.time);
  const guards = people.filter((c) => c.dept === 'sec').length;
  const rate = (0.012 * m.danger + night * 0.02) * (guards ? 0.75 : 1) - 0.008;
  m.threat = Math.max(0, Math.min(100, m.threat + rate * dt));
  const hunting = state.animals.some((a) => a.mission === m.id && (a.state === 'charge' || a.state === 'attack'));
  if (hunting) m.threat = Math.min(100, m.threat + 0.5 * dt);
  if (hunting && m.roe === 'avoid') {
    say(state, ev, m, 'It’s coming for us! Run for the LZ!', 'bad');
    beginExtract(state, m, ev, 'retreat');
    return;
  }

  if (state.time >= m.nextEventAt) {
    m.nextEventAt = state.time + rng.range(25, 50);
    const r = rng.next();
    const predatorChance = 0.075 * m.danger * (1 + night);
    if (m.predators < 2 && !state.animals.some((a) => a.mission === m.id && a.state !== 'dead' && a.state !== 'flee') && r < predatorChance) {
      const ref = people.find((c) => c.id === m.leader) ?? people[0];
      if (ref && spawnHunter(state, m.id, ref, rng)) {
        m.predators++;
        m.threat = Math.min(100, m.threat + 22);
        say(state, ev, m, 'Thanator located!', 'bad');
      }
    } else if (state.clan && state.clan.attitude < -12 && m.type !== 'contact' && inTerritory(state, m.siteX, m.siteY) && r < predatorChance + 0.2) {
      m.threat = Math.min(100, m.threat + 16);
      say(state, ev, m, 'An arrow just thudded into the tree beside me. That’s a warning.', 'warn');
    } else if (r < predatorChance + 0.3) {
      const u = rng.pick(UNEASE);
      m.threat = Math.min(100, m.threat + u.threat);
      say(state, ev, m, u.text, 'warn');
    } else if (r < predatorChance + 0.42 && m.type !== 'scout') {
      m.found += m.type === 'samples' ? 1 : 8;
      say(state, ev, m, m.type === 'samples' ? 'Rare specimen! That one’s going in a museum.' : 'Found an intact alloy panel. Bonus.', 'good');
    }
  }

  if (state.time >= m.nextReportAt) {
    m.nextReportAt = state.time + rng.range(55, 90);
    const unit = m.type === 'samples' ? 'samples secured' : m.type === 'salvage' ? 'loads recovered' : 'areas mapped';
    const prog = `${m.progress} of ${m.goal} ${unit}`;
    if (m.threat < 35) say(state, ev, m, `Mission going well. ${prog}.`, 'good');
    else if (m.threat < 60) say(state, ev, m, `Getting tense out here. ${prog}.`, 'warn');
    else say(state, ev, m, `Not liking this. ${prog}.`, 'warn');
  }

  if (m.progress !== (state.flags[`prog${m.id}`] ?? -1)) {
    state.flags[`prog${m.id}`] = m.progress;
    m.progressAt = state.time;
  } else if (state.time - m.progressAt > 100 && m.progress < m.goal) {
    m.progressAt = state.time;
    if (m.type === 'scout') {
      m.progress++;
      say(state, ev, m, 'Can’t find a way through. Surveying that area from here.', 'info');
    } else {
      say(state, ev, m, 'This area’s picked clean. Calling it.', 'info');
      m.goal = m.progress;
    }
  }
  const lead = colonistById(state, m.leader);
  if (m.progress >= m.goal) {
    say(state, ev, m, 'Objectives complete. Requesting pickup.', 'good');
    beginExtract(state, m, ev, 'done');
  } else if (m.threat >= leaderNerve(lead)) {
    say(state, ev, m, 'Fall back! Heading to the LZ!', 'bad');
    beginExtract(state, m, ev, 'retreat');
  } else if (state.time - m.started > 10 * 60 || (night > 0.9 && state.time - m.started > 3 * 60 && m.threat > 25)) {
    say(state, ev, m, 'We’re running out of light. Heading back.', 'warn');
    beginExtract(state, m, ev, 'late');
  }
}

/* -------------------------------------------------------------- Samson */

function updateSamson(state: GameState, s: Aircraft, dt: number, ev: SimEvents): void {
  if (s.phase === 'parked' || s.phase === 'landed') {
    s.alt = Math.max(0, s.alt - dt * 0.5);
    s.t += dt;
    if (s.phase === 'landed') tryLoadAtLz(state, s, ev);
    return;
  }
  if (s.phase !== 'flying' && s.phase !== 'inbound') return;
  const speed = 20;
  const dx = s.toX - s.x;
  const dy = s.toY - s.y;
  const dist = Math.hypot(dx, dy);
  const flown = Math.hypot(s.x - s.fromX, s.y - s.fromY);
  s.alt = Math.min(1, dist / 7, flown / 3 + 0.05);
  if (dist > 0.05) s.heading = Math.atan2(dy, dx);
  const stepLen = Math.max(0.5, Math.min(speed, dist * 1.8)) * dt;
  if ((state.flags.samsonRev ?? 0) <= state.time) {
    state.flags.samsonRev = state.time + 0.5;
    if (reveal(state.world, s.x, s.y, 4)) state.flags.fogVer = (state.flags.fogVer ?? 0) + 1;
  }
  if (dist > stepLen && dist > 0.05) {
    s.x += (dx / dist) * stepLen;
    s.y += (dy / dist) * stepLen;
    return;
  }
  s.x = s.toX;
  s.y = s.toY;
  s.alt = 0;
  s.t = 0;
  // Arrived.
  if (s.phase === 'inbound') {
    s.phase = 'parked';
    introLanding(state, ev);
    return;
  }
  const m = s.mission !== undefined ? missionById(state, s.mission) : undefined;
  if (s.dest === 'home') {
    s.phase = 'parked';
    s.heading = -Math.PI / 2;
    if (m && m.status === 'returning') finishMission(state, m, ev);
    return;
  }
  s.phase = 'landed';
  if (!m) return;
  if (m.status === 'outbound') {
    // Drop the team and head home until called.
    const people = living(state, m);
    const spots = lzSpots(state, m);
    people.forEach((c, k) => {
      const t = spots[k % spots.length];
      c.hidden = false;
      c.x = (t % state.world.w) + 0.5;
      c.y = Math.floor(t / state.world.w) + 0.5;
      c.task = null;
      c.path = [];
    });
    arriveOnSite(state, m, ev);
    dispatchSamson(state, s, m, 'home');
  }
}

/** Walkable tiles around the LZ that are actually connected to it (no walled-off pockets). */
function lzSpots(state: GameState, m: Mission): number[] {
  const wd = state.world;
  const start = idx(wd.w, m.lzX, m.lzY);
  const out: number[] = [];
  const seen = new Set<number>([start]);
  const queue = [start];
  while (queue.length && out.length < 16) {
    const i = queue.shift()!;
    const x = i % wd.w, y = Math.floor(i / wd.w);
    if (wd.cost[i] > 0) out.push(i);
    else if (i !== start) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (!inBounds(wd, nx, ny) || Math.abs(nx - m.lzX) > 2 || Math.abs(ny - m.lzY) > 2) continue;
      const j = idx(wd.w, nx, ny);
      if (seen.has(j) || wd.cost[j] <= 0) continue;
      seen.add(j);
      queue.push(j);
    }
  }
  return out.length ? out : [start];
}

function tryLoadAtLz(state: GameState, s: Aircraft, ev: SimEvents): void {
  const m = s.mission !== undefined ? missionById(state, s.mission) : undefined;
  if (!m || m.status !== 'extract') return;
  const people = living(state, m);
  for (const c of people)
    if (!c.hidden && Math.hypot(c.x - s.x, c.y - s.y) < 2.6) {
      c.hidden = true;
      c.task = null;
      c.path = [];
    }
  if (people.length && people.every((c) => c.hidden)) {
    m.status = 'returning';
    dispatchSamson(state, s, m, 'home');
    addLog(state, ev, `${teamName(m)} aboard. The ${FLAVOR.dropship} is heading home.`, 'info');
  }
}

function introLanding(state: GameState, ev: SimEvents): void {
  if (!state.flags.introPending) return;
  state.flags.introPending = 0;
  const h = helipad(state)!;
  let k = 0;
  for (const c of state.colonists) {
    if (!c.hidden || c.mission >= 0) continue;
    c.hidden = false;
    c.x = h.x + 0.5 + (k % 3);
    c.y = h.y + 0.5 + Math.floor(k / 3);
    k++;
    c.task = null;
    c.needCheckAt = state.time + 5 + k;
  }
  addLog(state, ev, `The ${FLAVOR.dropship} touches down. Six colonists step out into ${FLAVOR.planet}'s air.`, 'good', { kind: 'building', id: h.id });
  ev.bubble({ kind: 'building', id: h.id }, 'Touchdown. Masks on, everyone.', 'info');
}

/* ------------------------------------------------------- team behaviour */

/** Drives a colonist assigned to a mission. Returns true when it handled this tick. */
export function missionColonist(state: GameState, c: Colonist, dt: number, ev: SimEvents, rng: Rng): boolean {
  if (c.mission < 0) return false;
  const m = missionById(state, c.mission);
  if (!m || !ACTIVE.includes(m.status)) {
    c.mission = -1;
    return false;
  }
  if (c.hidden) return true;

  // Field supplies.
  if (c.filter < 30 && m.spareFilters > 0) {
    m.spareFilters--;
    c.filter = 100;
  }
  if (c.food < 30 && m.rations > 0) {
    m.rations--;
    c.food = Math.min(100, c.food + 50);
  }

  if (colonistCombat(state, c, dt, ev, rng, m.roe, m.id)) return true;

  const wd = state.world;
  if (!c.task) {
    switch (m.status) {
      case 'boarding': {
        const h = helipad(state)!;
        startTask(state, c, 'board', h.id, approachTiles(state, h, true), 'Boarding the Samson');
        break;
      }
      case 'outbound':
        if (!m.useAircraft) goNear(state, c, m.siteX, m.siteY, 3, 'Hiking to the site', rng);
        break;
      case 'onsite':
        fieldTask(state, m, c, rng);
        break;
      case 'extract':
        if (m.useAircraft) goNear(state, c, m.lzX, m.lzY, 1, 'Heading for the LZ', rng);
        else {
          const h = helipad(state)!;
          startTask(state, c, 'mission', -1, approachTiles(state, h, true), 'Hiking home');
        }
        break;
    }
    if (!c.task) {
      // Couldn't find a route: catch breath before trying again, and give up eventually.
      c.task = { kind: 'mission', target: -1, stage: 'act', timer: 0, label: 'Looking for a way through' };
      const key = `stuck${m.id}`;
      state.flags[key] = (state.flags[key] ?? 0) + 1;
      if (state.flags[key] > 12 * Math.max(1, m.team.length) && (m.status === 'onsite' || m.status === 'outbound')) {
        state.flags[key] = 0;
        say(state, ev, m, 'We can’t get through this terrain. Turning back.', 'warn');
        beginExtract(state, m, ev, 'late');
      } else if (state.flags[key] > 8 * Math.max(1, m.team.length) && m.status === 'extract' && m.useAircraft) {
        // Can't reach the LZ: the pilot finds somewhere closer, and after two tries winches them aboard.
        state.flags[key] = 0;
        const tries = (state.flags[`relz${m.id}`] = (state.flags[`relz${m.id}`] ?? 0) + 1);
        const sa0 = samson(state);
        if (tries >= 3 && sa0 && sa0.phase === 'landed') {
          c.hidden = true;
          c.task = null;
          c.path = [];
          say(state, ev, m, `Winching ${c.name.split(' ')[0]} aboard. Hold on!`, 'warn');
          return true;
        }
        const lz = findLz(state, Math.floor(c.x), Math.floor(c.y));
        m.lzX = lz.x;
        m.lzY = lz.y;
        const sa = samson(state);
        if (sa) {
          dispatchSamson(state, sa, m, 'site');
          say(state, ev, m, 'Can’t reach the LZ. Pilot’s setting down closer to us.', 'warn');
        }
      } else if (state.flags[key] > 8 * Math.max(1, m.team.length) && m.status === 'extract' && !m.useAircraft) {
        // Lost on the way home: send the Samson to fetch them.
        state.flags[key] = 0;
        const lz = findLz(state, Math.floor(c.x), Math.floor(c.y));
        m.lzX = lz.x;
        m.lzY = lz.y;
        m.useAircraft = true;
        const sa = samson(state);
        if (sa) {
          dispatchSamson(state, sa, m, 'site');
          say(state, ev, m, 'We’re cut off. Requesting the Samson.', 'warn');
        }
      }
      return true;
    }
  }

  const t = c.task!;
  if (t.stage === 'walk') {
    const r = moveAgent(state, c, dt, m.status === 'extract' && m.outcome === 'retreat' ? 1.25 : 1);
    if (r === 'blocked') {
      c.task = null;
      c.path = [];
    } else if (r === 'arrived') {
      t.stage = 'act';
      t.timer = 0;
    }
    return true;
  }
  t.timer += dt;
  if (t.kind === 'board') {
    c.hidden = true;
    c.task = null;
    return true;
  }
  if (m.status !== 'onsite') {
    // Waiting at the LZ or wherever they stopped.
    if (t.timer > 6) c.task = null;
    return true;
  }
  // Field work.
  const lead = colonistById(state, m.leader);
  switch (t.label) {
    case 'Collecting samples': {
      if (t.timer >= 42 / workSpeed(c, c.skills.science >= c.skills.botany ? 'science' : 'botany')) {
        m.progress++;
        m.found += 1;
        const poi = state.pois.find((p) => p.id === m.poi);
        if (poi) {
          poi.yield = Math.max(0, poi.yield - 1);
          if (poi.kind === 'grove' && rng.chance(0.35)) m.found++;
        }
        if (rng.chance(0.4)) say(state, ev, m, rng.pick(['Got a good one.', 'Bagged and tagged.', 'This one’s glowing. Literally.']), 'info', c.id, false);
        c.task = null;
      }
      break;
    }
    case 'Salvaging wreckage': {
      if (t.timer >= 55 / workSpeed(c, 'construction')) {
        m.progress++;
        const poi = state.pois.find((p) => p.id === m.poi);
        const got = Math.min(poi ? poi.yield : 12, 9 + rng.int(0, 5));
        m.found += got;
        if (poi) poi.yield = Math.max(0, poi.yield - got);
        if (rng.chance(0.35)) say(state, ev, m, 'Another load of plating cut free.', 'info', c.id, false);
        c.task = null;
      }
      break;
    }
    case 'Scouting ahead': {
      const wp = m.waypoints[m.progress];
      if (wp !== undefined && Math.hypot((wp % wd.w) + 0.5 - c.x, Math.floor(wp / wd.w) + 0.5 - c.y) < 3) {
        m.progress++;
        if (m.progress < m.goal) say(state, ev, m, `Area ${m.progress} mapped. Moving on.`, 'info', c.id, false);
      }
      c.task = null;
      break;
    }
    case 'Talking with the clan': {
      if (t.timer >= 45 / workSpeed(c, 'social')) {
        m.progress++;
        say(state, ev, m, rng.pick([
          'They’re listening. The elders are curious about the gifts.',
          'Trading words. I think I just learned the word for “forest”.',
          'Their spiritual leader is asking why we cut the trees.',
          'A child came right up to me. Didn’t expect that.',
        ]), 'good', c.id, m.progress === 1);
        c.task = null;
      }
      break;
    }
    case 'Standing guard':
    case 'Following the leader':
      if (t.timer >= 8 || (lead && Math.hypot(lead.x - c.x, lead.y - c.y) > 6)) c.task = null;
      break;
    default:
      if (t.timer >= 5) c.task = null;
  }
  return true;
}

function goNear(state: GameState, c: Colonist, x: number, y: number, r: number, label: string, rng: Rng): boolean {
  const wd = state.world;
  const goals = new Set<number>();
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const xx = Math.round(x) + dx;
      const yy = Math.round(y) + dy;
      if (!inBounds(wd, xx, yy)) continue;
      const i = idx(wd.w, xx, yy);
      if (wd.cost[i] > 0) goals.add(i);
    }
  if (!goals.size) return false;
  // Prefer a random goal so the team spreads out a little.
  const arr = [...goals];
  const one = new Set([arr[Math.floor(rng.next() * arr.length)]]);
  return startTask(state, c, 'mission', -1, one, label) || startTask(state, c, 'mission', -1, goals, label);
}

function fieldTask(state: GameState, m: Mission, c: Colonist, rng: Rng): void {
  const lead = colonistById(state, m.leader);
  if (m.type === 'scout') {
    if (c.id === m.leader) {
      const wp = m.waypoints[m.progress];
      if (wp === undefined) return;
      const wd = state.world;
      if (!goNear(state, c, (wp % wd.w) + 0.5, Math.floor(wp / wd.w) + 0.5, 2, 'Scouting ahead', rng)) {
        // Unreachable waypoint: count it as surveyed from a distance.
        m.progress++;
      }
    } else if (lead) goNear(state, c, lead.x, lead.y, 2, 'Following the leader', rng);
    return;
  }
  if (c.dept === 'sec' && lead && lead.id !== c.id) {
    goNear(state, c, lead.x, lead.y, 3, 'Standing guard', rng);
    return;
  }
  if (m.type === 'contact') {
    goNear(state, c, m.siteX, m.siteY, 3, 'Talking with the clan', rng);
    return;
  }
  const label = m.type === 'samples' ? 'Collecting samples' : 'Salvaging wreckage';
  for (let k = 0; k < 4; k++) {
    const x = m.siteX + rng.range(-6, 6);
    const y = m.siteY + rng.range(-6, 6);
    if (goNear(state, c, x, y, 1, label, rng)) return;
  }
}

/* --------------------------------------------------- animal news hooks */

/** Field reports when an animal involved with a mission does something. */
export function missionAnimalNews(state: GameState, ev: SimEvents, a: Animal, what: 'charge' | 'attack' | 'kill' | 'flee' | 'death', c: Colonist | null): void {
  const m = missionById(state, a.mission >= 0 ? a.mission : (c?.mission ?? -1));
  if (!m || !ACTIVE.includes(m.status)) return;
  const name = a.kind === 'thanator' ? 'thanator' : a.kind === 'viperwolf' ? 'viperwolves' : 'hammerhead';
  switch (what) {
    case 'charge':
      say(state, ev, m, a.kind === 'viperwolf' ? 'Viperwolves! They’re circling us!' : `The ${name}’s charging!`, 'bad', c?.id ?? -1, a.kind !== 'thanator');
      break;
    case 'attack':
      m.threat = Math.min(100, m.threat + 12);
      if (c && !c.memories.some((x) => x.id === `mauled-${m.id}`)) {
        m.injuries++;
        addMemory(c, `mauled-${m.id}`, `Mauled by a ${a.kind}`, -12, state.time + 3 * 1440);
      }
      if (c) say(state, ev, m, `${c.name.split(' ')[0]}’s been hit!`, 'bad', c.id);
      break;
    case 'kill':
      m.deaths++;
      m.threat = Math.min(100, m.threat + 35);
      break;
    case 'flee':
      say(state, ev, m, 'It’s running! Let it go!', 'good');
      break;
    case 'death':
      say(state, ev, m, `The ${a.kind === 'viperwolf' ? 'viperwolf' : a.kind}’s down.`, 'good');
      break;
  }
}
