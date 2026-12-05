import { Application } from 'pixi.js';
import { TILE } from './game/constants';
import { BUILDINGS } from './game/defs';
import { hasSave, loadGame, saveGame } from './game/save';
import { advance, type SimEvents } from './game/sim';
import { buildingById, colonistById, newGame, type GameState, type Target } from './game/state';
import { Input } from './render/input';
import { View } from './render/view';
import { Hud, type GameApi } from './ui/hud';
import './ui/style.css';

async function boot() {
  const app = new Application();
  await app.init({
    resizeTo: window,
    background: 0x0b1410,
    antialias: true,
    resolution: Math.min(2, window.devicePixelRatio || 1),
    autoDensity: true,
    powerPreference: 'high-performance',
    preference: 'webgl',
  });
  document.getElementById('game')!.appendChild(app.canvas);

  const view = new View(app);
  let state: GameState = newGame(Math.floor(Math.random() * 1e9));
  view.setState(state);

  const events: SimEvents = {
    bubble: (t: Target, text: string, tone?: 'info' | 'good' | 'warn' | 'bad') => view.bubble(t, text, tone),
    logged: (e: import('./game/state').LogEntry, pause: boolean) => hud.onLog(e, pause),
    request: (m) => hud.onRequest(m),
    decision: (d) => hud.onDecision(d),
    shot: (x1, y1, x2, y2, hit) => view.shot(x1, y1, x2, y2, hit),
    arrow: (x1, y1, x2, y2, hit) => view.arrow(x1, y1, x2, y2, hit),
  };

  const api: GameApi = {
    get state() {
      return state;
    },
    view,
    input: null as unknown as Input,
    events,
    follow: null,
    newColony(teller = 'planet') {
      state = newGame(Math.floor(Math.random() * 1e9));
      state.storyteller = teller;
      view.setState(state);
      hud.reset();
      saveGame(state);
    },
    save() {
      return saveGame(state);
    },
    load() {
      const s = loadGame();
      if (!s) return false;
      state = s;
      view.setState(state);
      hud.reset();
      const pad = state.buildings.find((b) => b.def === 'pad');
      if (pad) {
        view.cam.x = (pad.x + 2) * TILE;
        view.cam.y = (pad.y + 2) * TILE;
      }
      return true;
    },
    hasSave,
    centerOn(t: Target) {
      if (t.kind === 'colonist') {
        const c = colonistById(state, t.id);
        if (c) {
          view.cam.x = c.x * TILE;
          view.cam.y = c.y * TILE;
        }
      } else if (t.kind === 'building') {
        const b = buildingById(state, t.id);
        if (b) {
          const d = BUILDINGS[b.def];
          view.cam.x = (b.x + d.w / 2) * TILE;
          view.cam.y = (b.y + d.h / 2) * TILE;
        }
      } else if (t.kind === 'navi' || t.kind === 'animal') {
        const e = t.kind === 'navi' ? state.navi.find((n) => n.id === t.id) : state.animals.find((a) => a.id === t.id);
        if (e) {
          view.cam.x = e.x * TILE;
          view.cam.y = e.y * TILE;
        }
      } else {
        view.cam.x = (t.x + 0.5) * TILE;
        view.cam.y = (t.y + 0.5) * TILE;
      }
      if (view.cam.zoom < 0.8) view.cam.zoom = 1;
    },
  };

  const hud = new Hud(api);
  const input = new Input(app.canvas, view, {
    tap: (x, y) => hud.mapTap(x, y),
    doubleTap: (x, y) => {
      const wp = view.screenToWorld(x, y);
      const t = view.pick(wp.x, wp.y);
      if (t?.kind === 'colonist') {
        api.follow = t.id;
        hud.select(t);
      } else {
        view.cam.zoom = Math.min(2.6, view.cam.zoom * 1.8);
        view.cam.x = wp.x;
        view.cam.y = wp.y;
      }
    },
    longPress: (x, y) => {
      const wp = view.screenToWorld(x, y);
      const t = view.pick(wp.x, wp.y);
      if (t) {
        hud.select(t);
        api.centerOn(t);
      }
    },
    paint: (x, y, first) => hud.paint(x, y, first),
    userMoved: () => {
      api.follow = null;
    },
  });
  api.input = input;
  // Debug handle for testing from the browser console.
  (window as unknown as { pandora: GameApi }).pandora = api;

  document.getElementById('boot')?.remove();
  hud.showTitle();

  app.ticker.add((t) => {
    const dt = Math.min(0.1, t.deltaMS / 1000);
    advance(state, dt, events);
    if (state.flags.autosaveDue) {
      state.flags.autosaveDue = 0;
      saveGame(state);
    }
    input.update(dt);
    if (api.follow !== null) {
      const c = colonistById(state, api.follow);
      if (c && !c.dead) {
        view.cam.x += (c.x * TILE - view.cam.x) * Math.min(1, dt * 6);
        view.cam.y += (c.y * TILE - view.cam.y) * Math.min(1, dt * 6);
      } else api.follow = null;
    }
    view.update(dt);
    hud.tick(dt);
  });

  const autosave = () => {
    if (state.colonists.some((c) => !c.hidden)) saveGame(state);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') autosave();
  });
  window.addEventListener('pagehide', autosave);

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

boot().catch((err) => {
  const el = document.getElementById('boot');
  if (el) el.textContent = `Failed to start: ${err?.message ?? err}`;
  console.error(err);
});
