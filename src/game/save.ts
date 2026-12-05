import { SAVE_KEY } from './constants';
import { blocksFn, migrate, type GameState } from './state';
import { rebuildCosts } from './world';

function toB64(arr: Uint8Array): string {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < arr.length; i += CH) s += String.fromCharCode(...arr.subarray(i, i + CH));
  return btoa(s);
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function serialize(state: GameState): string {
  const { world, ...rest } = state;
  return JSON.stringify({
    ...rest,
    world: {
      w: world.w,
      h: world.h,
      seed: world.seed,
      terrain: toB64(world.terrain),
      veg: toB64(world.veg),
      vvar: toB64(world.vvar),
      marks: toB64(world.marks),
      explored: toB64(world.explored),
      bld: toB64(new Uint8Array(world.bld.buffer.slice(0))),
    },
  });
}

export function deserialize(json: string): GameState {
  const raw = JSON.parse(json);
  const w = raw.world;
  const n = w.w * w.h;
  const bldBytes = fromB64(w.bld);
  const state: GameState = {
    ...raw,
    paused: false,
    world: {
      w: w.w,
      h: w.h,
      seed: w.seed,
      terrain: fromB64(w.terrain),
      veg: fromB64(w.veg),
      vvar: fromB64(w.vvar),
      marks: fromB64(w.marks),
      explored: w.explored ? fromB64(w.explored) : new Uint8Array(0),
      bld: new Int32Array(bldBytes.buffer, 0, n),
      cost: new Float32Array(n),
    },
  };
  rebuildCosts(state.world, blocksFn(state));
  migrate(state);
  rebuildCosts(state.world, blocksFn(state));
  return state;
}

export function saveGame(state: GameState): boolean {
  try {
    localStorage.setItem(SAVE_KEY, serialize(state));
    return true;
  } catch {
    return false;
  }
}

export function loadGame(): GameState | null {
  try {
    const s = localStorage.getItem(SAVE_KEY);
    return s ? deserialize(s) : null;
  } catch {
    return null;
  }
}

export function hasSave(): boolean {
  try {
    return !!localStorage.getItem(SAVE_KEY);
  } catch {
    return false;
  }
}

export function clearSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    /* ignore */
  }
}
