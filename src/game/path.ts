import type { World } from './world';

class Heap {
  ids: number[] = [];
  pri: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, p: number) {
    const ids = this.ids, pri = this.pri;
    ids.push(id);
    pri.push(p);
    let i = ids.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (pri[parent] <= pri[i]) break;
      [ids[i], ids[parent]] = [ids[parent], ids[i]];
      [pri[i], pri[parent]] = [pri[parent], pri[i]];
      i = parent;
    }
  }
  pop(): number {
    const ids = this.ids, pri = this.pri;
    const top = ids[0];
    const lastId = ids.pop()!;
    const lastP = pri.pop()!;
    if (ids.length > 0) {
      ids[0] = lastId;
      pri[0] = lastP;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < ids.length && pri[l] < pri[m]) m = l;
        if (r < ids.length && pri[r] < pri[m]) m = r;
        if (m === i) break;
        [ids[i], ids[m]] = [ids[m], ids[i]];
        [pri[i], pri[m]] = [pri[m], pri[i]];
        i = m;
      }
    }
    return top;
  }
}

let gScore = new Float32Array(0);
let came = new Int32Array(0);
let stamp = new Uint32Array(0);
let closedStamp = new Uint32Array(0);
let gen = 1;

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];
const DC = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

/**
 * A* from start tile to any tile in `goals`. Returns tile indices excluding the start,
 * or null when unreachable. The start tile may be blocked (we're standing on it).
 */
export function findPath(world: World, start: number, goals: Set<number>, maxExpand = 40000): number[] | null {
  const { w, h, cost } = world;
  const n = w * h;
  if (gScore.length !== n) {
    gScore = new Float32Array(n);
    came = new Int32Array(n);
    stamp = new Uint32Array(n);
    closedStamp = new Uint32Array(n);
  }
  gen++;
  if (goals.size === 0) return null;
  if (goals.has(start)) return [];

  // Heuristic towards the goal centroid (admissible enough for a game).
  let gx = 0, gy = 0;
  for (const g of goals) {
    gx += g % w;
    gy += Math.floor(g / w);
  }
  gx /= goals.size;
  gy /= goals.size;
  const heur = (i: number) => {
    const dx = Math.abs((i % w) - gx);
    const dy = Math.abs(Math.floor(i / w) - gy);
    return (dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy)) * 0.85;
  };

  const open = new Heap();
  gScore[start] = 0;
  stamp[start] = gen;
  came[start] = -1;
  open.push(start, heur(start));
  let expanded = 0;

  while (open.size > 0) {
    const cur = open.pop();
    if (closedStamp[cur] === gen) continue;
    closedStamp[cur] = gen;
    if (goals.has(cur)) {
      const path: number[] = [];
      let c = cur;
      while (c !== start) {
        path.push(c);
        c = came[c];
      }
      path.reverse();
      return path;
    }
    if (++expanded > maxExpand) return null;
    const cx = cur % w;
    const cy = (cur - cx) / w;
    for (let d = 0; d < 8; d++) {
      const nx = cx + DX[d];
      const ny = cy + DY[d];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const ni = ny * w + nx;
      const c = cost[ni];
      if (c <= 0) continue;
      if (d >= 4) {
        // No cutting corners past blocked tiles.
        if (cost[cy * w + nx] <= 0 || cost[ny * w + cx] <= 0) continue;
      }
      const g = gScore[cur] + DC[d] * c;
      if (stamp[ni] !== gen || g < gScore[ni]) {
        stamp[ni] = gen;
        gScore[ni] = g;
        came[ni] = cur;
        open.push(ni, g + heur(ni));
      }
    }
  }
  return null;
}
