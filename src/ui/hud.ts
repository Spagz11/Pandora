import { TILE } from '../game/constants';
import { BUILD_ORDER, BUILDINGS, DEPTS, SKILLS, TRAITS, type ResKey } from '../game/defs';
import { FLAVOR } from '../game/flavor';
import { addLog, alive, assignJobs, computeAlerts, countBeds, workplaceGroups, FILTER_TARGET, type SimEvents } from '../game/sim';
import {
  ACTIVE, activeMission, approveMission, availableForMission, baseDistance, canApprove, dangerLabel, denyMission, inRadio, MISSION_NAMES,
  missionById, pendingRequests, recallMission, rewardText, samson, teamMembers, type MissionOrders,
} from '../game/missions';
import {
  buildingById, canPlace, clockString, colonistById, day, placeBuilding, removeBuilding, sunlight,
  type Building, type Colonist, type GameState, type LogEntry, type Mission, type Roe, type Target,
} from '../game/state';
import { idx, TERRAIN_NAMES, V, VEG_NAMES } from '../game/world';
import { canAccept, clanStage, decisionById, resolveDecision, ROLE_NAMES } from '../game/navi';
import { ANIMALS } from '../game/wildlife';
import type { Decision, Storyteller } from '../game/state';
import type { Input } from '../render/input';
import type { View } from '../render/view';

export interface GameApi {
  readonly state: GameState;
  view: View;
  input: Input;
  events: SimEvents;
  follow: number | null;
  newColony(teller?: Storyteller): void;
  save(): boolean;
  load(): boolean;
  hasSave(): boolean;
  centerOn(t: Target): void;
}

type Tab = 'build' | 'jobs' | 'missions' | 'navi' | 'colonists' | 'log' | 'menu';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function bar(v: number, cls = ''): string {
  const p = Math.max(0, Math.min(100, Math.round(v)));
  const lvl = p < 25 ? 'low' : p < 50 ? 'mid' : 'ok';
  return `<div class="bar ${cls}"><i class="${lvl}" style="width:${p}%"></i></div>`;
}

function costText(cost: Partial<Record<ResKey, number>>): string {
  const parts = Object.entries(cost).map(([k, v]) => `${v} ${k}`);
  return parts.length ? parts.join(' · ') : 'free';
}

export class Hud {
  private root: HTMLElement;
  private el: Record<string, HTMLElement> = {};
  private tab: Tab | null = null;
  private acc = 0;
  private holdUntil = 0;
  private pointerDown = false;
  private mode: 'none' | 'place' | 'clear' = 'none';
  private clearValue = 1;
  private confirmKey = '';
  private lastHtml = new Map<string, string>();
  private toastTimer = 0;
  /** Mission request being reviewed, with the overseer's draft orders. */
  private review: number | null = null;
  private draft: MissionOrders | null = null;
  private reviewMsg = '';
  private pausedBeforeReview = false;

  constructor(private api: GameApi) {
    this.root = document.getElementById('hud')!;
    this.root.innerHTML = `
      <div class="topbar">
        <div class="clock"><b id="h-day"></b><span id="h-time"></span><span id="h-sun" class="sun"></span></div>
        <div class="speed" id="h-speed">
          <button data-act="speed:0" aria-label="Pause">II</button>
          <button data-act="speed:1">1×</button>
          <button data-act="speed:2">2×</button>
          <button data-act="speed:3">3×</button>
        </div>
        <div class="res" id="h-res"></div>
      </div>
      <div class="alerts" id="h-alerts"></div>
      <div class="toast" id="h-toast"></div>
      <div class="inspector" id="h-insp"></div>
      <div class="drawer" id="h-drawer">
        <div class="drawer-head"><b id="h-dtitle"></b><button class="x" data-act="close-drawer" aria-label="Close">×</button></div>
        <div class="drawer-body" id="h-dbody"></div>
      </div>
      <div class="modebar" id="h-mode"></div>
      <nav class="tabbar">
        <button data-act="tab:build">Build</button>
        <button data-act="tab:jobs">Jobs</button>
        <button data-act="tab:missions">Missions<span class="badge" id="h-badge"></span></button>
        <button data-act="tab:navi">Na'vi</button>
        <button data-act="tab:colonists">Colonists</button>
        <button data-act="tab:log">Log</button>
        <button data-act="tab:menu">Menu</button>
      </nav>
      <div class="title" id="h-title"></div>
      <div class="rotate">Turn your phone sideways to play</div>`;
    for (const id of ['h-day', 'h-time', 'h-sun', 'h-speed', 'h-res', 'h-alerts', 'h-toast', 'h-insp', 'h-drawer', 'h-dtitle', 'h-dbody', 'h-mode', 'h-title', 'h-badge'])
      this.el[id] = document.getElementById(id)!;
    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('pointerdown', () => {
      this.pointerDown = true;
      this.holdUntil = performance.now() + 450;
    });
    const release = () => {
      this.pointerDown = false;
      this.holdUntil = performance.now() + 250;
    };
    this.root.addEventListener('pointerup', release);
    this.root.addEventListener('pointercancel', release);
  }

  private get st(): GameState {
    return this.api.state;
  }

  private set(id: string, html: string, force = false): void {
    if (!force && this.lastHtml.get(id) === html) return;
    this.lastHtml.set(id, html);
    this.el[id].innerHTML = html;
  }

  private get busy(): boolean {
    return this.pointerDown || performance.now() < this.holdUntil;
  }

  /* ------------------------------------------------------------ title */

  showTitle(): void {
    const has = this.api.hasSave();
    this.set('h-title', `
      <div class="title-card">
        <div class="title-name">${esc(FLAVOR.gameTitle.toUpperCase())}</div>
        <div class="title-sub">A colony on a living world</div>
        <div class="title-btns">
          ${has ? '<button class="primary" data-act="title-continue">Continue colony</button>' : ''}
        </div>
        <div class="tellers">
          <div class="tl-head">New colony: choose a storyteller</div>
          <button data-act="title-new:frontier"><b>The Frontier</b><small>Gentle. Long quiet stretches to build.</small></button>
          <button class="${has ? '' : 'primary'}" data-act="title-new:planet"><b>The Planet</b><small>Balanced. Pandora pushes back as hard as you push.</small></button>
          <button data-act="title-new:reckoning"><b>The Reckoning</b><small>Harsh. Bold predators, quick tempers.</small></button>
        </div>
        <div class="title-hint">Drag to pan · pinch to zoom · tap to inspect</div>
      </div>`, true);
    this.el['h-title'].classList.add('show');
    this.st.paused = true;
  }

  private hideTitle(): void {
    this.el['h-title'].classList.remove('show');
  }

  /* ------------------------------------------------------------ events */

  onLog(entry: LogEntry, pause: boolean): void {
    if (pause || entry.tone === 'bad') this.toast(entry.text, entry.tone, pause);
    if (this.tab === 'log') this.renderDrawer();
  }

  toast(text: string, tone: string, paused = false, action = ''): void {
    this.set('h-toast', `<div class="t ${tone}"><span>${esc(text)}</span>${action}${paused ? '<button data-act="resume">Resume</button>' : ''}</div>`, true);
    this.el['h-toast'].classList.add('show');
    clearTimeout(this.toastTimer);
    if (!paused) this.toastTimer = window.setTimeout(() => this.el['h-toast'].classList.remove('show'), action ? 9000 : 4500);
  }

  onDecision(d: Decision): void {
    this.toast(d.title, 'info', false, `<button class="primary" data-act="tab:missions">Review</button>`);
  }

  onRequest(m: Mission): void {
    this.toast(`Mission request: ${MISSION_NAMES[m.type]} to ${m.siteName}`, 'info', false, `<button class="primary" data-act="rv:open:${m.id}">Review</button>`);
  }

  select(t: Target | null): void {
    this.api.view.selected = t;
    this.confirmKey = '';
    this.renderInspector(true);
  }

  /* ------------------------------------------------------------ input */

  /** Map tap from the canvas. Returns true if the HUD consumed it. */
  mapTap(sx: number, sy: number): void {
    const view = this.api.view;
    const wp = view.screenToWorld(sx, sy);
    if (this.mode === 'place') {
      view.cam.x = wp.x;
      view.cam.y = wp.y;
      return;
    }
    const t = view.pick(wp.x, wp.y);
    if (this.tab && this.tab !== 'log') this.closeDrawer();
    this.select(t);
  }

  paint(sx: number, sy: number, first: boolean): void {
    const wp = this.api.view.screenToWorld(sx, sy);
    const wd = this.st.world;
    const x = Math.floor(wp.x / TILE);
    const y = Math.floor(wp.y / TILE);
    // Brush of radius 1 so a finger drag catches trees.
    let decided = false;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= wd.w || yy >= wd.h) continue;
        const i = idx(wd.w, xx, yy);
        if (wd.veg[i] !== V.Tree) continue;
        if (first && !decided && dx === 0 && dy === 0) {
          this.clearValue = wd.marks[i] ? 0 : 1;
          decided = true;
        }
        wd.marks[i] = this.clearValue;
      }
    if (first && !decided) this.clearValue = 1;
  }

  private onClick = (e: Event) => {
    const el = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
    if (!el) return;
    const [act, a1, a2] = el.dataset.act!.split(':');
    const st = this.st;
    switch (act) {
      case 'speed': {
        const n = Number(a1);
        if (n === 0) st.paused = !st.paused;
        else {
          st.speed = n;
          st.paused = false;
        }
        this.renderTop();
        break;
      }
      case 'resume':
        st.paused = false;
        this.el['h-toast'].classList.remove('show');
        break;
      case 'rv':
        this.reviewAction(a1, a2);
        break;
      case 'mshow': {
        const m = missionById(st, Number(a1));
        if (m) this.showMission(m);
        break;
      }
      case 'mrecall': {
        const m = missionById(st, Number(a1));
        if (m && !recallMission(st, m, this.api.events)) this.toast('No radio contact. They can’t hear you.', 'warn');
        this.renderDrawer(true);
        break;
      }
      case 'tab':
        if (this.tab === a1) this.closeDrawer();
        else this.openDrawer(a1 as Tab);
        break;
      case 'close-drawer':
        this.closeDrawer();
        break;
      case 'build':
        this.startPlacing(a1);
        break;
      case 'tool':
        if (a1 === 'clear') this.startClearing();
        break;
      case 'place':
        this.placeGhost();
        break;
      case 'done-mode':
        this.endMode();
        break;
      case 'slots':
        this.changeSlots(a1 === 'b' ? `b:${a2}` : a1, el.dataset.delta === '+' ? 1 : -1);
        break;
      case 'dec': {
        const d = decisionById(st, Number(a1));
        if (!d) break;
        const err = resolveDecision(st, d, a2 === 'yes', this.api.events);
        if (err) this.toast(err, 'warn');
        this.renderDrawer(true);
        break;
      }
      case 'sel': {
        const t: Target =
          a1 === 'c' ? { kind: 'colonist', id: Number(a2) } : a1 === 'n' ? { kind: 'navi', id: Number(a2) } : a1 === 'a' ? { kind: 'animal', id: Number(a2) } : { kind: 'building', id: Number(a2) };
        this.select(t);
        this.api.centerOn(t);
        if (this.tab !== 'log') this.closeDrawer();
        break;
      }
      case 'clanshow': {
        const c = st.clan;
        if (c) {
          this.api.view.cam.x = c.villageX * TILE;
          this.api.view.cam.y = c.villageY * TILE;
          this.api.view.cam.zoom = 0.7;
          this.closeDrawer();
        }
        break;
      }
      case 'follow':
        this.api.follow = this.api.follow === Number(a1) ? null : Number(a1);
        this.renderInspector(true);
        break;
      case 'close-insp':
        this.select(null);
        break;
      case 'cancel-bld':
      case 'decon-bld': {
        const b = buildingById(st, Number(a1));
        if (!b) break;
        const key = `${act}:${a1}`;
        if (this.confirmKey !== key) {
          this.confirmKey = key;
          this.renderInspector(true);
          break;
        }
        const name = BUILDINGS[b.def].name;
        removeBuilding(st, b, act === 'cancel-bld' ? 1 : 0.5);
        addLog(st, this.logEvents(), act === 'cancel-bld' ? `${name} construction cancelled.` : `${name} deconstructed.`, 'info');
        this.select(null);
        break;
      }
      case 'mark': {
        const wd = st.world;
        const i = idx(wd.w, Number(a1), Number(a2));
        if (wd.veg[i] === V.Tree) wd.marks[i] = wd.marks[i] ? 0 : 1;
        this.renderInspector(true);
        break;
      }
      case 'log': {
        const entry = st.log[Number(a1)];
        if (entry?.target) {
          this.api.centerOn(entry.target);
          if (entry.target.kind !== 'tile') this.select(entry.target);
        }
        break;
      }
      case 'save': {
        const ok = this.api.save();
        this.toast(ok ? 'Colony saved.' : 'Save failed: storage full or unavailable.', ok ? 'good' : 'bad');
        break;
      }
      case 'load':
        if (this.confirmKey !== 'load') {
          this.confirmKey = 'load';
          this.renderDrawer();
          break;
        }
        this.confirmKey = '';
        if (this.api.load()) {
          this.closeDrawer();
          this.toast('Save loaded.', 'good');
        }
        break;
      case 'new':
        if (this.confirmKey !== 'new') {
          this.confirmKey = 'new';
          this.renderDrawer();
          break;
        }
        this.confirmKey = '';
        this.closeDrawer();
        this.api.newColony();
        break;
      case 'title-continue':
        this.hideTitle();
        this.api.load();
        st.paused = false;
        this.api.state.paused = false;
        break;
      case 'title-new':
        this.hideTitle();
        this.api.newColony((a1 as Storyteller) || 'planet');
        break;
    }
  };

  private logEvents() {
    return { bubble: () => {}, logged: (e: LogEntry, p: boolean) => this.onLog(e, p) };
  }

  /* ------------------------------------------------------------ modes */

  private startPlacing(defId: string): void {
    this.closeDrawer();
    this.select(null);
    this.mode = 'place';
    this.api.follow = null;
    this.api.view.ghostDef = defId;
    if (this.api.view.cam.zoom < 0.7) this.api.view.cam.zoom = 0.9;
    this.renderMode();
  }

  private startClearing(): void {
    this.closeDrawer();
    this.select(null);
    this.mode = 'clear';
    this.api.input.mode = 'paint';
    this.api.follow = null;
    this.renderMode();
  }

  endMode(): void {
    this.mode = 'none';
    this.api.view.ghostDef = null;
    this.api.input.mode = 'pan';
    this.renderMode();
  }

  private placeGhost(): void {
    const v = this.api.view;
    const def = v.ghostDef;
    if (!def) return;
    const { x, y } = v.ghostAt;
    const chk = canPlace(this.st, def, x, y);
    if (!chk.ok) {
      this.toast(`Can't build here: ${chk.reason}.`, 'warn');
      return;
    }
    const b = placeBuilding(this.st, def, x, y, false);
    this.st.flags.nextAssign = 0;
    v.bubble({ kind: 'building', id: b.id }, `${BUILDINGS[def].name} planned`, 'info');
    if (this.st.jobs.construction === 0) this.toast('Tip: assign a construction crew in Jobs.', 'info');
    this.renderMode();
  }

  private changeSlots(key: string, delta: number): void {
    const st = this.st;
    if (key === 'construction' || key === 'forestry') {
      st.jobs[key] = Math.max(0, Math.min(alive(st).length, st.jobs[key] + delta));
    } else {
      const b = buildingById(st, Number(key.slice(2)));
      if (b) b.slots = Math.max(0, Math.min(BUILDINGS[b.def].slots ?? 0, b.slots + delta));
    }
    assignJobs(st);
    this.lastHtml.delete('h-dbody');
    this.renderDrawer();
    this.renderInspector(true);
  }

  private renderMode(): void {
    if (this.mode === 'none') {
      this.set('h-mode', '');
      this.el['h-mode'].classList.remove('show');
      return;
    }
    this.el['h-mode'].classList.add('show');
    if (this.mode === 'place') {
      const v = this.api.view;
      const def = BUILDINGS[v.ghostDef!];
      const msg = v.ghostAt.ok ? v.ghostAt.reason || 'Drag the map to position it' : v.ghostAt.reason;
      this.set('h-mode', `
        <div class="mode-info"><b>${esc(def.name)}</b><span>${esc(costText(def.cost))}</span><span class="${v.ghostAt.ok ? '' : 'bad'}">${esc(msg)}</span></div>
        <button class="primary" data-act="place" ${v.ghostAt.ok ? '' : 'disabled'}>Place</button>
        <button data-act="done-mode">Done</button>`);
    } else {
      const marked = this.st.world.marks.reduce((n, m) => n + m, 0);
      this.set('h-mode', `
        <div class="mode-info"><b>Clear jungle</b><span>Drag a finger across trees to mark them. Two fingers to pan.</span><span>${marked} marked</span></div>
        <button data-act="done-mode">Done</button>`);
    }
  }

  /* ------------------------------------------------------------ drawer */

  openDrawer(tab: Tab): void {
    this.tab = tab;
    this.confirmKey = '';
    this.el['h-drawer'].classList.add('show');
    for (const b of this.root.querySelectorAll('.tabbar button'))
      b.classList.toggle('on', (b as HTMLElement).dataset.act === `tab:${tab}`);
    this.renderInspector(true);
    this.renderDrawer(true);
  }

  closeDrawer(): void {
    this.endReview();
    this.tab = null;
    this.el['h-drawer'].classList.remove('show');
    for (const b of this.root.querySelectorAll('.tabbar button')) b.classList.remove('on');
    this.renderInspector(true);
  }

  private renderDrawer(force = false): void {
    if (!this.tab) return;
    const titles: Record<Tab, string> = { build: 'Build', jobs: 'Jobs', missions: 'Missions', navi: "Na'vi relations", colonists: 'Colonists', log: 'Colony log', menu: 'Menu' };
    this.set('h-dtitle', titles[this.tab]);
    let html = '';
    switch (this.tab) {
      case 'build':
        html = this.buildHtml();
        break;
      case 'jobs':
        html = this.jobsHtml();
        break;
      case 'missions':
        html = this.review !== null ? this.reviewHtml() : this.missionsHtml();
        break;
      case 'navi':
        html = this.naviHtml();
        break;
      case 'colonists':
        html = this.colonistsHtml();
        break;
      case 'log':
        html = this.logHtml();
        break;
      case 'menu':
        html = this.menuHtml();
        break;
    }
    this.set('h-dbody', html, force);
  }

  private buildHtml(): string {
    const st = this.st;
    const cards = BUILD_ORDER.map((id) => {
      const d = BUILDINGS[id];
      const afford = Object.entries(d.cost).every(([k, v]) => st.res[k as ResKey] >= v);
      const power = d.power > 0 ? `+${d.power} kW${d.solar ? ' (day)' : ''}` : d.power < 0 ? `${d.power} kW` : '';
      return `<button class="card ${afford ? '' : 'dim'}" data-act="build:${id}">
        <img src="${this.api.view.buildingArt[id].icon}" alt="">
        <div><b>${esc(d.name)}</b><small>${esc(costText(d.cost))}${power ? ` · ${power}` : ''}</small><p>${esc(d.desc)}</p></div>
      </button>`;
    }).join('');
    return `<div class="cards">
      <button class="card tool" data-act="tool:clear"><div class="tool-ico"><svg viewBox="0 0 24 24" width="30" height="30"><path d="M5 20 L15 8" stroke="#ffcf4a" stroke-width="2.6" stroke-linecap="round"/><path d="M12 5 L19 8 L16 13 Z" fill="#ffcf4a"/></svg></div><div><b>Clear jungle</b><small>Mark trees for cutting</small><p>Cleared trees give 5 timber each. Needed before building in the jungle.</p></div></button>
      ${cards}</div>`;
  }

  private jobsHtml(): string {
    const st = this.st;
    const people = alive(st);
    const names = (key: string) =>
      people.filter((c) => c.workplace === key).map((c) => `<span class="chip" data-act="sel:c:${c.id}">${esc(c.name.split(' ')[0])}</span>`).join('') ||
      '<span class="muted">Nobody</span>';
    const row = (key: string, label: string, sub: string, n: number, max: number, keyAttr: string) => `
      <div class="jobrow">
        <div class="jl"><b>${label}</b><small>${sub}</small><div class="chips">${names(key)}</div></div>
        <div class="stepper">
          <button data-act="slots:${keyAttr}" data-delta="-" ${n <= 0 ? 'disabled' : ''}>−</button>
          <span>${n}${max < 99 ? `/${max}` : ''}</span>
          <button data-act="slots:${keyAttr}" data-delta="+" ${n >= max ? 'disabled' : ''}>+</button>
        </div>
      </div>`;
    const counts = new Map<string, number>();
    let html = `<p class="muted">Set how many people work each job; the best-suited colonists fill the slots automatically. Anyone unassigned helps with construction and clearing.</p>`;
    for (const g of workplaceGroups(st)) {
      if (!g.key.startsWith('b:')) continue;
      const b = buildingById(st, Number(g.key.slice(2)))!;
      const d = BUILDINGS[b.def];
      const n = (counts.get(b.def) ?? 0) + 1;
      counts.set(b.def, n);
      const sub = !b.powered ? '<span class="bad">No power</span>' : b.def === 'hydroponics' ? 'Grows food · botany' : `Makes filters (stops at ${FILTER_TARGET}) · crafting`;
      html += row(g.key, `${esc(d.name)} ${n}`, sub, b.slots, d.slots!, `b:${b.id}`);
    }
    html += row('construction', 'Construction crew', 'Builds planned structures · construction', st.jobs.construction, people.length, 'construction');
    html += row('forestry', 'Forestry', 'Clears marked trees · forestry', st.jobs.forestry, people.length, 'forestry');
    const away = st.colonists.filter((c) => !c.dead && c.mission >= 0);
    if (away.length)
      html += `<div class="jobrow"><div class="jl"><b>Away on expedition</b><small>Back when the mission ends</small><div class="chips">${away
        .map((c) => `<span class="chip">${esc(c.name.split(' ')[0])}</span>`)
        .join('')}</div></div></div>`;
    const idle = people.filter((c) => !c.workplace && c.mission < 0);
    html += `<div class="jobrow"><div class="jl"><b>Unassigned</b><small>General labour</small><div class="chips">${
      idle.map((c) => `<span class="chip" data-act="sel:c:${c.id}">${esc(c.name.split(' ')[0])}</span>`).join('') || '<span class="muted">Nobody</span>'
    }</div></div></div>`;
    return html;
  }

  private colonistsHtml(): string {
    const st = this.st;
    const list = st.colonists.filter((c) => !c.hidden || c.mission >= 0);
    if (!list.length) return '<p class="muted">The colonists are still aboard the shuttle.</p>';
    return `<div class="people">${list
      .map((c) => {
        const dept = DEPTS[c.dept];
        return `<button class="person ${c.dead ? 'dead' : ''}" data-act="sel:c:${c.id}" style="--dept:#${dept.color.toString(16).padStart(6, '0')}">
          <div class="pn"><b>${esc(c.name)}</b><small>${esc(c.role)} · ${esc(dept.name)}</small></div>
          <div class="pa">${c.dead ? 'Deceased' : esc(this.activity(c))}</div>
          ${c.dead ? '' : `<div class="needs">
            <label>Food</label>${bar(c.food)}<label>Rest</label>${bar(c.rest)}
            <label>Filter</label>${bar(c.indoor && st.air >= 35 ? 100 : c.filter)}<label>Mood</label>${bar(c.mood)}
          </div>`}
        </button>`;
      })
      .join('')}</div>`;
  }

  private logHtml(): string {
    const st = this.st;
    const out: string[] = [];
    for (let i = st.log.length - 1; i >= 0 && out.length < 120; i--) {
      const e = st.log[i];
      out.push(`<div class="logrow ${e.tone} ${e.target ? 'link' : ''}" data-act="log:${i}"><span class="lt">D${day(e.time)} ${clockString(e.time)}</span>${esc(e.text)}</div>`);
    }
    return out.join('') || '<p class="muted">Nothing yet.</p>';
  }

  private menuHtml(): string {
    const c = this.confirmKey;
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone;
    return `<div class="menu">
      <button data-act="save">Save colony</button>
      <button data-act="load" ${this.api.hasSave() ? '' : 'disabled'}>${c === 'load' ? 'Tap again to load (unsaved progress is lost)' : 'Load last save'}</button>
      <button class="danger" data-act="new">${c === 'new' ? 'Tap again to abandon this colony' : 'New colony'}</button>
      <p class="muted">The game autosaves at the start of every day and when you leave the app.</p>
      ${standalone ? '' : `<p class="muted"><b>Play full-screen:</b> in Safari tap Share, then <i>Add to Home Screen</i>.</p>`}
      <p class="muted">Phase 1 build · ${esc(FLAVOR.baseName)}</p>
    </div>`;
  }

  /* ---------------------------------------------------------- missions */

  private activity(c: Colonist): string {
    if (c.mission >= 0) {
      const m = missionById(this.st, c.mission);
      if (c.hidden) return 'Aboard the Samson';
      if (m && !m.contact) return 'On expedition (no contact)';
      return c.task?.label ?? 'On expedition';
    }
    return c.task?.label ?? 'Idle';
  }

  private showMission(m: Mission): void {
    const v = this.api.view;
    const s = samson(this.st);
    const people = teamMembers(this.st, m).filter((c) => !c.dead && !c.hidden);
    if (m.status === 'proposed') {
      v.cam.x = (m.siteX + 0.5) * TILE;
      v.cam.y = (m.siteY + 0.5) * TILE;
      v.cam.zoom = Math.min(v.cam.zoom, 0.5);
    } else if (people.length && m.contact) {
      const lead = people.find((c) => c.id === m.leader) ?? people[0];
      this.api.follow = lead.id;
      this.select({ kind: 'colonist', id: lead.id });
    } else if (s && (m.status === 'returning' || m.status === 'outbound' || people.length === 0)) {
      v.cam.x = s.x * TILE;
      v.cam.y = s.y * TILE;
    } else {
      v.cam.x = m.lastKnownX * TILE;
      v.cam.y = m.lastKnownY * TILE;
    }
    if (v.cam.zoom < 0.35) v.cam.zoom = 0.6;
    this.closeDrawer();
  }

  private reviewAction(cmd: string, arg: string | undefined): void {
    const st = this.st;
    const m = this.review !== null ? missionById(st, this.review) : undefined;
    switch (cmd) {
      case 'open': {
        const mm = missionById(st, Number(arg));
        if (!mm || mm.status !== 'proposed') {
          this.openDrawer('missions');
          return;
        }
        this.review = mm.id;
        const avail = new Set(availableForMission(st).map((c) => c.id));
        const team = mm.team.filter((id) => avail.has(id));
        this.draft = { team, leader: team.includes(mm.leader) ? mm.leader : team[0] ?? -1, useAircraft: mm.useAircraft, roe: mm.roe };
        this.reviewMsg = '';
        this.el['h-toast'].classList.remove('show');
        // Think it over with the clock stopped.
        this.pausedBeforeReview = st.paused;
        st.paused = true;
        this.openDrawer('missions');
        return;
      }
      case 'back':
        this.endReview();
        break;
      case 'tog': {
        if (!this.draft) break;
        const id = Number(arg);
        const d = this.draft;
        if (d.team.includes(id)) {
          d.team = d.team.filter((x) => x !== id);
          if (d.leader === id) d.leader = d.team[0] ?? -1;
        } else if (d.team.length < 6) {
          d.team.push(id);
          if (d.leader < 0) d.leader = id;
        }
        break;
      }
      case 'lead':
        if (this.draft) this.draft.leader = Number(arg);
        break;
      case 'air':
        if (this.draft) this.draft.useAircraft = arg === '1';
        break;
      case 'roe':
        if (this.draft) this.draft.roe = arg as Roe;
        break;
      case 'approve': {
        if (!m || !this.draft) break;
        const err = approveMission(st, m, this.draft, this.api.events);
        if (err) {
          this.reviewMsg = err;
          break;
        }
        this.endReview();
        break;
      }
      case 'deny':
        if (!m) break;
        denyMission(st, m, this.api.events);
        this.endReview();
        break;
    }
    this.renderDrawer(true);
  }

  private endReview(): void {
    if (this.review !== null) this.st.paused = this.pausedBeforeReview;
    this.review = null;
    this.draft = null;
  }

  private reviewHtml(): string {
    const st = this.st;
    const m = this.review !== null ? missionById(st, this.review) : undefined;
    const d = this.draft;
    if (!m || !d || m.status !== 'proposed') {
      this.review = null;
      return this.missionsHtml();
    }
    const lead = colonistById(st, m.proposer);
    const dist = Math.round(baseDistance(st, m.siteX, m.siteY));
    const radio = inRadio(st, m.siteX, m.siteY);
    const left = Math.max(0, m.expires - st.time);
    const avail = availableForMission(st);
    const s = samson(st);
    const err = canApprove(st, m, d);
    const deptName = DEPTS[m.dept]?.name ?? m.dept;
    const chip = (c: Colonist) => {
      const on = d.team.includes(c.id);
      const top = c.skills.shooting >= 7 ? ' · rifle' : '';
      return `<button class="pick ${on ? 'on' : ''}" data-act="rv:tog:${c.id}" style="--dept:#${DEPTS[c.dept].color.toString(16).padStart(6, '0')}">
        <b>${esc(c.name.split(' ')[0])}</b><small>${esc(c.role)}${top}</small>${on && d.leader === c.id ? '<i class="star">Leader</i>' : ''}</button>`;
    };
    const seg = (act: string, val: string, cur: string, label: string) => `<button class="${cur === val ? 'on' : ''}" data-act="rv:${act}:${val}">${label}</button>`;
    return `<div class="review">
      <div class="rv-head"><button data-act="rv:back">‹ Back</button><div><b>${esc(MISSION_NAMES[m.type])}: ${esc(m.siteName)}</b><small>Requested by ${esc(deptName)}${lead ? ` · ${esc(lead.name)}` : ''}</small></div></div>
      <p class="reason">“${esc(m.reason)}”</p>
      <div class="rv-grid">
        <div class="kv"><span>Distance</span><b>${dist} tiles</b></div>
        <div class="kv"><span>Danger</span><b class="${m.danger >= 3 ? 'bad' : m.danger === 2 ? 'warnc' : 'good'}">${dangerLabel(m.danger)}</b></div>
        <div class="kv"><span>Radio</span><b class="${radio ? 'good' : 'warnc'}">${radio ? 'In range' : 'Out of range: team goes silent'}</b></div>
        <div class="kv"><span>Expected</span><b>${esc(rewardText(m))}</b></div>
        <div class="kv"><span>Answer within</span><b>${Math.floor(left / 60)}h ${String(Math.floor(left % 60)).padStart(2, '0')}m</b></div>
        <div class="kv"><span>Supplies</span><b>${Math.min(Math.floor(st.res.filters), d.team.length * 2)} filters · ${Math.min(Math.floor(st.res.food), d.team.length * 2)} rations</b></div>
      </div>
      <div class="rv-sec">Team (${d.team.length}) <small>tap to add or remove · 2 to 6 people</small></div>
      <div class="picks">${avail.map(chip).join('') || '<span class="muted">Nobody is available.</span>'}</div>
      ${d.team.length > 1 ? `<div class="rv-sec">Leader <small>decides when to turn back</small></div><div class="seg">${d.team
        .map((id) => colonistById(st, id)!)
        .map((c) => `<button class="${d.leader === c.id ? 'on' : ''}" data-act="rv:lead:${c.id}">${esc(c.name.split(' ')[0])}${c.traits.includes('brave') ? ' (brave)' : c.traits.includes('cautious') ? ' (cautious)' : ''}</button>`)
        .join('')}</div>` : ''}
      <div class="rv-sec">Transport</div>
      <div class="seg">${seg('air', '1', d.useAircraft ? '1' : '0', `Samson${s?.phase !== 'parked' ? ' (away)' : ''}`)}${seg('air', '0', d.useAircraft ? '1' : '0', 'On foot')}</div>
      <div class="rv-sec">Rules of engagement</div>
      <div class="seg">${seg('roe', 'avoid', d.roe, 'Avoid contact')}${seg('roe', 'defend', d.roe, 'Defend only')}${seg('roe', 'free', d.roe, 'Weapons free')}</div>
      ${this.reviewMsg || err ? `<p class="bad">${esc(this.reviewMsg || err || '')}</p>` : ''}
      <div class="rv-btns"><button class="danger" data-act="rv:deny">Deny</button><button class="primary" data-act="rv:approve" ${err ? 'disabled' : ''}>Approve</button></div>
    </div>`;
  }

  private missionsHtml(): string {
    const st = this.st;
    let html = '';
    const reqs = pendingRequests(st);
    const act = activeMission(st);
    if (act) html += this.activeMissionHtml(act);
    for (const d of st.decisions) {
      const left = Math.max(0, d.expires - st.time);
      const err = canAccept(st, d);
      const fmt = (r: Partial<Record<string, number>>) => Object.entries(r).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing';
      html += `<div class="mcard dec"><div><b>${esc(d.title)}</b><small>${Math.floor(left / 60)}h ${String(Math.floor(left % 60)).padStart(2, '0')}m to answer${
        d.kind === 'trade' ? ` · you give ${fmt(d.give)} · you get ${fmt(d.get)}` : ''}</small><p>${esc(d.text)}</p>${err ? `<p class="bad">${esc(err)}</p>` : ''}</div>
        <div class="mbtns"><button data-act="dec:${d.id}:no">${d.kind === 'aid' ? 'Turn away' : 'Decline'}</button><button class="primary" data-act="dec:${d.id}:yes" ${err ? 'disabled' : ''}>${d.kind === 'aid' ? 'Treat them' : 'Accept'}</button></div></div>`;
    }
    html += `<div class="rv-sec">Requests</div>`;
    if (reqs.length)
      html += reqs
        .map((m) => {
          const left = Math.max(0, m.expires - st.time);
          return `<div class="mcard"><div><b>${esc(MISSION_NAMES[m.type])}: ${esc(m.siteName)}</b><small>${esc(DEPTS[m.dept]?.name ?? '')} · danger ${dangerLabel(m.danger).toLowerCase()} · ${Math.floor(left / 60)}h left</small><p>${esc(m.reason)}</p></div>
          <div class="mbtns"><button data-act="mshow:${m.id}">Show</button><button class="primary" data-act="rv:open:${m.id}">Review</button></div></div>`;
        })
        .join('');
    else html += `<p class="muted">No requests right now. Departments ask for expeditions when people and the Samson are free.</p>`;
    const past = st.missions.filter((m) => !ACTIVE.includes(m.status) && m.status !== 'proposed').slice(-8).reverse();
    if (past.length) {
      html += `<div class="rv-sec">History</div>`;
      html += past
        .map((m) => `<div class="hist ${m.status}"><b>${esc(MISSION_NAMES[m.type])}: ${esc(m.siteName)}</b><small>Day ${day(m.ended || m.created)} · ${esc(
          m.status === 'denied' ? 'Denied' : m.status === 'expired' ? 'Expired unanswered' : m.outcome,
        )}</small></div>`)
        .join('');
    }
    const relays = st.buildings.filter((b) => b.def === 'relay' && b.built).length;
    html += `<p class="muted small">The rings on the map show radio coverage${relays ? '' : '. Build radio relays to keep in touch with distant teams'}.</p>`;
    return html;
  }

  private activeMissionHtml(m: Mission): string {
    const st = this.st;
    const statusText: Record<string, string> = {
      boarding: 'Boarding the Samson', outbound: m.useAircraft ? 'Flying to the site' : 'Hiking to the site', onsite: 'Working on site',
      extract: m.outcome === 'retreat' ? 'Retreating to the LZ' : m.useAircraft ? 'Waiting for pickup' : 'Hiking home', returning: 'Flying home',
    };
    const team = teamMembers(st, m);
    const unit = m.type === 'samples' ? 'samples' : m.type === 'salvage' ? 'loads' : 'areas';
    const heard = m.events.filter((e) => e.heard).slice(-5).reverse();
    const silentFor = !m.contact ? `No contact${m.silentSince >= 0 ? ` since ${clockString(m.silentSince)}` : ''}` : '';
    const canRecall = m.contact && ['boarding', 'outbound', 'onsite'].includes(m.status);
    return `<div class="active">
      <div class="ah"><div><b>${esc(MISSION_NAMES[m.type])}: ${esc(m.siteName)}</b><small>${esc(statusText[m.status] ?? m.status)}${silentFor ? ` · <span class="warnc">${silentFor}</span>` : ''}</small></div>
      <div class="mbtns"><button data-act="mshow:${m.id}">Show</button><button class="danger" data-act="mrecall:${m.id}" ${canRecall ? '' : 'disabled'}>Recall</button></div></div>
      <div class="needs wide">
        <label>Progress</label>${bar((m.progress / Math.max(1, m.goal)) * 100)}<span class="num">${m.progress}/${m.goal} ${unit}</span>
        <label>Threat</label>${m.contact ? `<div class="bar threat"><i style="width:${Math.round(m.threat)}%"></i></div><span class="num">${Math.round(m.threat)}%</span>` : '<span class="muted">unknown</span><span></span>'}
      </div>
      <div class="chips">${team
        .map((c) => `<span class="chip ${c.dead ? 'deadc' : c.health < 60 ? 'hurt' : ''}" data-act="sel:c:${c.id}">${c.id === m.leader ? '★ ' : ''}${esc(c.name.split(' ')[0])}${c.dead ? ' †' : c.health < 60 ? ' (hurt)' : ''}</span>`)
        .join('')}</div>
      <div class="kv"><span>Packed</span><b>${m.spareFilters} filters · ${m.rations} rations · ${m.roe === 'avoid' ? 'avoid contact' : m.roe === 'defend' ? 'defend only' : 'weapons free'}</b></div>
      ${heard.length ? `<div class="feed">${heard.map((e) => `<div class="${e.tone}"><span class="lt">${clockString(e.time)}</span>${esc(e.text)}</div>`).join('')}</div>` : ''}
    </div>`;
  }

  /* --------------------------------------------------------- inspector */

  private renderInspector(force = false): void {
    const sel = this.api.view.selected;
    const box = this.el['h-insp'];
    if (!sel || this.tab) {
      box.classList.remove('show');
      this.set('h-insp', '');
      return;
    }
    let html = '';
    if (sel.kind === 'colonist') {
      const c = colonistById(this.st, sel.id);
      if (c) html = this.colonistInspector(c);
    } else if (sel.kind === 'building') {
      const b = buildingById(this.st, sel.id);
      if (b) html = this.buildingInspector(b);
    } else if (sel.kind === 'navi') html = this.naviInspector(sel.id);
    else if (sel.kind === 'animal') html = this.animalInspector(sel.id);
    else html = this.tileInspector(sel.x, sel.y);
    if (!html) {
      this.api.view.selected = null;
      box.classList.remove('show');
      return;
    }
    box.classList.add('show');
    this.set('h-insp', html, force);
  }

  private naviHtml(): string {
    const st = this.st;
    const c = st.clan;
    if (!c) return '<p class="muted">No clans nearby.</p>';
    const stg = clanStage(c);
    const village = st.pois.find((p) => p.kind === 'village');
    const pct = Math.round((c.attitude + 100) / 2);
    const notables = st.navi.filter((n) => n.notable);
    const fighters = st.navi.filter((n) => !n.dead && (n.role === 'warrior' || n.role === 'warleader' || n.role === 'hunter')).length;
    const people = st.colonists.filter((x) => !x.dead);
    const stance = (v: number) => (v > 30 ? 'Sympathizer' : v < -30 ? 'Hardliner' : 'Neutral');
    const counts = { Sympathizer: 0, Neutral: 0, Hardliner: 0 } as Record<string, number>;
    for (const p of people) counts[stance(p.stance)]++;
    let html = `<div class="clan">
      <div class="ah"><div><b>The ${esc(c.name)} clan</b><small>${village?.discovered ? `Village marked on the map · ${st.navi.filter((n) => !n.dead).length} people, ${fighters} who can fight` : 'Village location unknown. Scouting may find it.'}</small></div>
      ${village?.discovered ? `<div class="mbtns"><button data-act="clanshow">Show</button></div>` : ''}</div>
      <div class="stage ${stg.id}"><b>${esc(stg.label)}</b><span>${esc(stg.desc)}</span></div>
      ${c.aware ? `<div class="attbar"><span>Hostile</span><div class="bar wide"><i style="width:${pct}%"></i><em style="left:50%"></em></div><span>Friendly</span></div>
      <p class="muted small">Attitude ${c.attitude > 0 ? '+' : ''}${c.attitude.toFixed(0)}. Clearing jungle, flights over their land, trespassing and taking sacred plants anger them. Gifts, trade and helping their wounded win them over. Grudges fade with time.</p>` : ''}
      </div>`;
    if (c.memories.length) {
      html += `<div class="rv-sec">What they remember</div><div class="feed">${[...c.memories].reverse().slice(0, 12).map((m) => `<div class="${m.delta >= 0 ? 'good' : 'bad'}"><span class="lt">Day ${day(m.time)}</span>${esc(m.text)} <b>${m.delta > 0 ? '+' : ''}${m.delta}</b></div>`).join('')}</div>`;
    }
    if (c.contacted && notables.length) {
      html += `<div class="rv-sec">Notable people</div><div class="chips">${notables.map((n) => `<span class="chip" data-act="sel:n:${n.id}">${esc(n.name)} · ${esc(ROLE_NAMES[n.role])}${n.dead ? ' †' : ''}</span>`).join('')}</div>`;
    } else if (c.aware) html += `<p class="muted small">Make peaceful contact (a Contact mission or helping their wounded) to learn who leads the clan.</p>`;
    html += `<div class="rv-sec">Colonist stances</div><p class="small">${counts.Sympathizer} sympathizers · ${counts.Neutral} neutral · ${counts.Hardliner} hardliners</p>`;
    return html;
  }

  private naviInspector(id: number): string {
    const n = this.st.navi.find((x) => x.id === id);
    if (!n) return '';
    const c = this.st.clan;
    const known = c?.contacted || n.notable === false;
    const act: Record<string, string> = {
      home: 'At the village', hunt: 'Hunting', gather: 'Gathering', watch: 'Watching the outpost', raid: 'Raiding!', trade: 'Trading',
      visit: 'Seeking help', flee: 'Withdrawing', patient: 'Recovering in the med bay',
    };
    return `
      <div class="ih" style="--dept:#4a86c4"><div><b>${esc(known ? n.name : 'Unknown Na’vi')}</b><small>${esc(ROLE_NAMES[n.role])} of the ${esc(c?.name ?? '')} clan</small></div><button class="x" data-act="close-insp" aria-label="Close">×</button></div>
      <div class="ia">${n.dead ? 'Dead' : esc(act[n.activity] ?? n.activity)}</div>
      ${n.dead ? '' : `<div class="needs"><label>Health</label>${bar((n.hp / 80) * 100)}</div>`}
      <p class="desc">Three metres tall, fast, and at home in the forest. ${c ? esc(clanStage(c).desc) : ''}</p>`;
  }

  private animalInspector(id: number): string {
    const a = this.st.animals.find((x) => x.id === id);
    if (!a) return '';
    const s = ANIMALS[a.kind];
    const act: Record<string, string> = { roam: 'Roaming', rest: 'Resting', stalk: 'Stalking prey', charge: 'Charging!', attack: 'Attacking!', flee: 'Fleeing', dead: 'Dead' };
    return `
      <div class="ih" style="--dept:#8a5a3a"><div><b>${esc(s.name)}</b><small>${a.mission >= 0 ? 'Hunting the field team' : 'Wild'}</small></div><button class="x" data-act="close-insp" aria-label="Close">×</button></div>
      <div class="ia">${esc(act[a.state] ?? a.state)}</div>
      ${a.state === 'dead' ? '' : `<div class="needs"><label>Health</label>${bar((a.hp / s.hp) * 100)}</div>`}
      <p class="desc">${esc(s.desc)}</p>`;
  }

  private colonistInspector(c: Colonist): string {
    const st = this.st;
    const dept = DEPTS[c.dept];
    const top = [...SKILLS].sort((a, b) => c.skills[b] - c.skills[a]).slice(0, 4);
    const wp = c.workplace?.startsWith('b:') ? BUILDINGS[buildingById(st, Number(c.workplace.slice(2)))?.def ?? 'habitat'].name : c.workplace === 'construction' ? 'Construction crew' : c.workplace === 'forestry' ? 'Forestry' : 'Unassigned';
    const breathingOk = c.indoor && st.air >= 35;
    return `
      <div class="ih" style="--dept:#${dept.color.toString(16).padStart(6, '0')}">
        <div><b>${esc(c.name)}</b><small>${esc(c.role)} · ${esc(dept.name)}</small></div>
        <button class="x" data-act="close-insp" aria-label="Close">×</button>
      </div>
      <div class="ia">${c.dead ? 'Deceased' : esc(this.activity(c))}${c.suffocating ? ' · <span class="bad">suffocating</span>' : ''}</div>
      ${c.dead ? '' : `<div class="needs">
        <label>Food</label>${bar(c.food)}
        <label>Rest</label>${bar(c.rest)}
        <label>${breathingOk ? 'Air' : 'Filter'}</label>${bar(breathingOk ? 100 : c.filter)}
        <label>Health</label>${bar(c.health)}
        ${c.injury > 3 ? `<label>Wounds</label><div class="bar"><i class="low" style="width:${Math.round(c.injury)}%"></i></div>` : ''}
        <label>Mood</label>${bar(c.mood)}
      </div>`}
      <div class="kv"><span>Job</span><b>${esc(wp)}</b></div>
      ${st.clan?.aware ? `<div class="kv"><span>View of the Na'vi</span><b>${c.stance > 30 ? 'Sympathizer' : c.stance < -30 ? 'Hardliner' : 'Neutral'}</b></div>` : ''}
      <div class="kv"><span>Skills</span><b>${top.map((s) => `${s} ${c.skills[s]}`).join(' · ')}</b></div>
      <div class="chips">${c.traits.map((t) => `<span class="chip trait" title="${esc(TRAITS[t].desc)}">${esc(TRAITS[t].name)}</span>`).join('')}</div>
      ${c.memories.length ? `<div class="mem">${c.memories.map((m) => `<span class="${m.mood < 0 ? 'bad' : 'good'}">${esc(m.text)} ${m.mood > 0 ? '+' : ''}${m.mood}</span>`).join('')}</div>` : ''}
      ${c.dead ? '' : `<div class="ib"><button data-act="follow:${c.id}" class="${this.api.follow === c.id ? 'on' : ''}">${this.api.follow === c.id ? 'Following' : 'Follow'}</button></div>`}`;
  }

  private buildingInspector(b: Building): string {
    const st = this.st;
    const d = BUILDINGS[b.def];
    let status: string;
    if (!b.built) {
      const trees = this.treesOn(b);
      status = trees ? `Waiting for ${trees} tree${trees > 1 ? 's' : ''} to be cleared` : `Under construction · ${Math.floor((b.progress / d.work) * 100)}%`;
    } else if (d.power < 0) status = b.powered ? 'Operational' : '<span class="bad">No power</span>';
    else status = 'Operational';
    let extra = '';
    if (b.built && d.slots) {
      const key = `b:${b.id}`;
      const workers = alive(st).filter((c) => c.workplace === key);
      extra += `<div class="jobrow compact"><div class="jl"><b>Workers</b><div class="chips">${
        workers.map((c) => `<span class="chip" data-act="sel:c:${c.id}">${esc(c.name.split(' ')[0])}</span>`).join('') || '<span class="muted">Nobody</span>'
      }</div></div><div class="stepper">
        <button data-act="slots:b:${b.id}" data-delta="-" ${b.slots <= 0 ? 'disabled' : ''}>−</button><span>${b.slots}/${d.slots}</span>
        <button data-act="slots:b:${b.id}" data-delta="+" ${b.slots >= d.slots ? 'disabled' : ''}>+</button></div></div>`;
    }
    if (b.built && d.beds) {
      const sleepers = alive(st).filter((c) => c.bed === b.id);
      extra += `<div class="kv"><span>Beds</span><b>${sleepers.length}/${d.beds} · ${sleepers.map((c) => esc(c.name.split(' ')[0])).join(', ') || 'empty'}</b></div>`;
    }
    if (b.built && d.air) extra += `<div class="kv"><span>Air</span><b>Supports ${d.air} people</b></div>`;
    if (b.built && d.battery) extra += `<div class="kv"><span>Stored</span><b>${Math.round(st.power.stored)}/${st.power.cap} kWh (all batteries)</b></div>`;
    if (d.storage) extra += `<div class="kv"><span>Stock</span><b>${Math.floor(st.res.food)} food · ${Math.floor(st.res.filters)} filters</b></div>`;
    let actions = '';
    if (b.def !== 'pad') {
      if (!b.built) actions = `<button data-act="cancel-bld:${b.id}" class="danger">${this.confirmKey === `cancel-bld:${b.id}` ? 'Tap again to cancel (full refund)' : 'Cancel construction'}</button>`;
      else actions = `<button data-act="decon-bld:${b.id}" class="danger">${this.confirmKey === `decon-bld:${b.id}` ? 'Tap again to deconstruct (50% refund)' : 'Deconstruct'}</button>`;
    }
    return `
      <div class="ih"><div><b>${esc(d.name)}</b><small>${status}</small></div><button class="x" data-act="close-insp" aria-label="Close">×</button></div>
      <p class="desc">${esc(d.desc)}</p>
      ${d.power ? `<div class="kv"><span>Power</span><b>${d.power > 0 ? '+' : ''}${d.power} kW${d.solar ? ' in daylight' : ''}</b></div>` : ''}
      ${extra}
      ${actions ? `<div class="ib">${actions}</div>` : ''}`;
  }

  private treesOn(b: Building): number {
    const d = BUILDINGS[b.def];
    const wd = this.st.world;
    let n = 0;
    for (let y = b.y; y < b.y + d.h; y++) for (let x = b.x; x < b.x + d.w; x++) if (wd.veg[idx(wd.w, x, y)] === V.Tree) n++;
    return n;
  }

  private tileInspector(x: number, y: number): string {
    const wd = this.st.world;
    const i = idx(wd.w, x, y);
    const v = wd.veg[i];
    const name = v ? VEG_NAMES[v] : TERRAIN_NAMES[wd.terrain[i]];
    const sub = v ? `on ${TERRAIN_NAMES[wd.terrain[i]].toLowerCase()}` : '';
    const desc: Record<number, string> = {
      [V.Tree]: 'Dense Pandoran growth. Can be cleared for timber.',
      [V.Giant]: 'An ancient great tree. Far too large to fell.',
      [V.Glow]: 'Curled spiral fronds that glow softly after dark.',
      [V.Bush]: 'Low ferns. Slows walking a little.',
      [V.Boulder]: 'A large boulder.',
    };
    return `
      <div class="ih"><div><b>${esc(name)}</b><small>${esc(sub)}</small></div><button class="x" data-act="close-insp" aria-label="Close">×</button></div>
      ${desc[v] ? `<p class="desc">${desc[v]}</p>` : ''}
      ${v === V.Tree ? `<div class="ib"><button data-act="mark:${x}:${y}">${wd.marks[i] ? 'Unmark' : 'Mark for clearing'}</button></div>` : ''}`;
  }

  /* -------------------------------------------------------------- tick */

  private renderTop(): void {
    const st = this.st;
    const reqs = pendingRequests(st).length;
    this.el['h-badge'].textContent = reqs ? String(reqs) : '';
    this.el['h-badge'].classList.toggle('show', reqs > 0);
    this.api.view.showRadio = this.tab === 'missions' || (!!activeMission(st) && this.api.view.cam.zoom < 0.45);
    this.api.view.showTerritory = this.tab === 'navi';
    this.el['h-day'].textContent = `Day ${day(st.time)}`;
    this.el['h-time'].textContent = clockString(st.time);
    const sun = sunlight(st.time);
    this.el['h-sun'].className = `sun ${sun > 0.6 ? 'day' : sun > 0.05 ? 'dusk' : 'night'}`;
    for (const b of this.el['h-speed'].querySelectorAll('button')) {
      const n = Number((b as HTMLElement).dataset.act!.split(':')[1]);
      b.classList.toggle('on', n === 0 ? st.paused : !st.paused && st.speed === n);
    }
    const p = st.power;
    const net = p.gen - (p.demand ?? p.use);
    const pop = alive(st).length;
    const chip = (cls: string, label: string, val: string, warn = '') => `<span class="r ${cls} ${warn}"><i></i><em>${label}</em>${val}</span>`;
    this.set('h-res', [
      chip('pw', 'Pwr', `${net >= 0 ? '+' : ''}${net.toFixed(0)}kW${p.cap ? ` ${Math.round((p.stored / p.cap) * 100)}%` : ''}`, p.short ? 'bad' : net < 0 ? 'warn' : ''),
      chip('air', 'Air', `${Math.round(st.air)}%`, st.air < 35 ? 'bad' : st.air < 70 ? 'warn' : ''),
      chip('food', 'Food', `${Math.floor(st.res.food)}`, st.res.food < pop * 3 ? 'warn' : ''),
      chip('fil', 'Filters', `${Math.floor(st.res.filters)}`, st.res.filters < pop * 1.5 ? 'warn' : ''),
      chip('steel', 'Steel', `${Math.floor(st.res.steel)}`),
      chip('timber', 'Wood', `${Math.floor(st.res.timber)}`),
      chip('med', 'Meds', `${Math.floor(st.res.medicine)}`),
      chip('pop', 'Crew', `${pop}/${countBeds(st)}`, countBeds(st) < pop ? 'warn' : ''),
    ].join(''));
  }

  private renderAlerts(): void {
    const alerts = computeAlerts(this.st);
    this.set('h-alerts', alerts
      .map((a) => {
        const act = a.id.startsWith('req') ? `data-act="rv:open:${a.id.slice(3)}"` : a.id.startsWith('silent') || a.id.startsWith('dec') ? 'data-act="tab:missions"' : a.target && a.target.kind !== 'tile' ? `data-act="sel:${a.target.kind[0]}:${a.target.id}"` : '';
        return `<div class="al ${a.tone}" ${act}>${esc(a.text)}</div>`;
      })
      .join(''));
  }

  tick(dt: number): void {
    this.acc += dt;
    if (this.mode !== 'none') this.renderMode();
    if (this.acc < 0.25) return;
    this.acc = 0;
    this.renderTop();
    this.renderAlerts();
    if (!this.busy) {
      this.renderDrawer();
      this.renderInspector();
    }
  }

  /** Called after a new game or load. */
  reset(): void {
    this.endMode();
    this.closeDrawer();
    this.select(null);
    this.lastHtml.clear();
    this.el['h-toast'].classList.remove('show');
  }
}
