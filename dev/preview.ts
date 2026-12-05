// Developer page: renders generated art at full size for inspection. Not part of the game build.
import { terrainCanvasesForDebug } from '../src/render/ground';
import { floraDebug, makeFlora } from '../src/render/artFlora';
import { paintBuilding } from '../src/render/artBuildings';
import { BUILDINGS } from '../src/game/defs';
import * as ch from '../src/render/artCharacters';

function section(title: string, canvases: HTMLCanvasElement[]) {
  const h = document.createElement('h3');
  h.textContent = title;
  document.body.appendChild(h);
  const row = document.createElement('div');
  row.className = 'row';
  for (const c of canvases) row.appendChild(c);
  document.body.appendChild(row);
}

const which = new URLSearchParams(location.search).get('s') ?? 'all';
const extra = (window as unknown as { extraDebug?: () => Record<string, HTMLCanvasElement[]> });
if (which === 'all' || which === 'ground') section('Terrain', terrainCanvasesForDebug());
if (which !== 'ground' && which !== 'build' && which !== 'chars') for (const [k, v] of Object.entries(floraDebug(makeFlora()))) if (which === 'all' || which === 'flora' || which === k) section(k, v);
if (which === 'all' || which === 'build') section('buildings', [...Object.values(BUILDINGS).map((d) => paintBuilding(d.id, d.w, d.h)), paintBuilding('medbay', 3, 3), paintBuilding('turret', 1, 1)]);
if (which === 'all' || which === 'chars') {
  const looks = [
    { skin: 0xf1c9a5, hair: 0x3b2a1e, hairStyle: 0, uniform: 0xd08a2e, trim: 0x8a5a1e },
    { skin: 0x9c6644, hair: 0x1e1a17, hairStyle: 1, uniform: 0x3e8fd0, trim: 0x22507a },
    { skin: 0xc68863, hair: 0xd8b56a, hairStyle: 2, uniform: 0x6b7a4a, trim: 0x3a4428 },
    { skin: 0x70462c, hair: 0x7a2f1d, hairStyle: 3, uniform: 0xe8e8e8, trim: 0xb03a3a },
  ];
  section('people', [...looks.map((l) => ch.humanCanvas(l, true)), ...looks.map((l) => ch.humanCanvas(l, false)), ch.naviCanvas(1, true), ch.naviCanvas(2, false)]);
  section('animals', [ch.thanatorCanvas(false), ch.viperwolfCanvas(false), ch.hammerheadCanvas(false), ch.thanatorCanvas(true)]);
  section('aircraft', [ch.samsonCanvas(false), ch.rotorCanvas(), ch.valkyrieCanvas(false)]);
}
void extra;
(window as unknown as { done: boolean }).done = true;
