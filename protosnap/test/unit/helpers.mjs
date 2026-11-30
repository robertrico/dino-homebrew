// Shared by the unit tests: the real fixture and a small synthetic board for corner cases.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
export const fixture = () => JSON.parse(readFileSync(join(here, '..', 'fixtures', 'project.json'), 'utf8'));

export const P = 2.54;

export function dipSpec(n, width = 7.62) {
  const half = n / 2;
  const pads = [];
  for (let i = 0; i < half; i++) pads.push({ num: String(i + 1), x: 0, y: +(i * P).toFixed(4), drill: 1 });
  for (let i = 0; i < half; i++) pads.push({ num: String(half + i + 1), x: width, y: +((half - 1 - i) * P).toFixed(4), drill: 1 });
  return { pads, court: [-1, -1, width + 1, (half - 1) * P + 1], kind: 'dip', height: 4.6, warning: null };
}

// A 60 x 40 mm board, holes on a 2.54 lattice from (5,5), 20 columns x 12 rows, one rail strip
// (the top row, net +5V), and one fixed part U9 with a pad hole off the lattice.
export function tiny() {
  const holes = [];
  const strip = { id: 'RB1', net: '+5V', holeIds: [] };
  for (let j = 0; j < 12; j++) {
    for (let i = 0; i < 20; i++) {
      const id = j === 0 ? `RB1.${i + 1}` : `${String.fromCharCode(64 + j)}${i + 1}`;
      const h = { id, label: id, kind: j === 0 ? 'rail' : 'grid', x: +(5 + i * P).toFixed(3), y: +(5 + j * P).toFixed(3),
        row: j === 0 ? null : String.fromCharCode(64 + j), col: i + 1, strip: j === 0 ? 'RB1' : null, net: j === 0 ? '+5V' : null };
      holes.push(h);
      if (j === 0) strip.holeIds.push(id);
    }
  }
  const board = {
    origin: [0, 0], pitch: P, outline: [[0, 0], [60, 0], [60, 40], [0, 40]],
    holes, strips: [strip], pads: [{ id: 'J9.1', ref: 'J9', pin: '1', net: 'BM0', x: 55.5, y: 5.5 }],
    fixed: [{ ref: 'U9', footprint: 'FIXED', x: 35, y: 15, rot: 0, pads: [{ num: '1', net: 'X', x: 35.4, y: 15.4 }] },
      { ref: 'J9', footprint: 'HDR', x: 55.5, y: 5.5, rot: 0, pads: [{ num: '1', net: 'BM0', x: 55.5, y: 5.5 }] }],
  };
  const project = {
    name: 'tiny', board,
    guest: {
      parts: [
        { ref: 'U1', value: 'D14', footprint: 'DIP14', pins: [] },
        { ref: 'U2', value: 'D14b', footprint: 'DIP14', pins: [] },
        { ref: 'U3', value: 'D8', footprint: 'DIP8', pins: [] },
      ],
      nets: [], proto: null,
    },
    footprints: {
      DIP14: dipSpec(14), DIP8: dipSpec(8), FIXED: { pads: [{ num: '1', x: 0.4, y: 0.4, drill: 1 }], court: [30, 10, 40, 20].map((v, k) => v - (k % 2 ? 15 : 35)), kind: 'box', height: 5, warning: null },
      HDR: { pads: [{ num: '1', x: 0, y: 0, drill: 1 }], court: [-1.3, -1.3, 1.3, 1.3], kind: 'header', height: 3, warning: null },
    },
  };
  return project;
}
