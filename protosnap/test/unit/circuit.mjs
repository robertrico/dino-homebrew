// A small controlled circuit for the connectivity, ratsnest and check tests.
import { buildIndex } from '../../src/holes.js';
import { originForPin } from '../../src/footprints.js';
import { tiny } from './helpers.mjs';

export function circuit() {
  const p = tiny();
  const strips = [{ id: 'RB1', net: '+5V', holeIds: [] }, { id: 'RB2', net: 'GND', holeIds: [] }];
  for (const h of p.board.holes) {
    if (h.kind !== 'rail') continue;
    const gnd = h.col > 10;
    h.id = `${gnd ? 'RB2' : 'RB1'}.${h.col}`;
    h.label = h.id;
    h.strip = gnd ? 'RB2' : 'RB1';
    h.net = gnd ? 'GND' : '+5V';
    strips[gnd ? 1 : 0].holeIds.push(h.id);
  }
  p.board.strips = strips;
  const pin = (num, name, net, type = 'passive') => ({ num, name, net, type });
  p.guest.parts = [
    { ref: 'U1', value: 'D14', footprint: 'DIP14', pins: [pin('1', '~{RD}', 'SIG_A'), pin('2', 'Q', 'SIG_B'), pin('7', 'GND', 'GND'), pin('14', 'VCC', '+5V')] },
    { ref: 'U2', value: 'D14b', footprint: 'DIP14', pins: [pin('1', 'A', 'SIG_A'), pin('2', 'B', 'SIG_C')] },
    { ref: 'U3', value: 'D8', footprint: 'DIP8', pins: [pin('1', 'G', 'GND'), pin('8', 'V', '+5V')] },
  ];
  p.guest.proto = { ref: 'PROTO1', pads: { 'J9.1': 'SIG_A' } };
  return p;
}

export const emptyState = () => ({ parts: {}, wires: [], jumpers: [] });

export function ctx(project, state = emptyState()) {
  return { project, index: buildIndex(project.board), state };
}

// the origin that puts `pad` of `ref` on `holeId`
export function origin(project, ref, holeId, rot = 0, pad = '1') {
  const part = project.guest.parts.find(q => q.ref === ref);
  return originForPin(project.footprints[part.footprint], pad, buildIndex(project.board).byId(holeId), rot);
}

export const placed = (project, spec) => {
  const parts = {};
  for (const [ref, [holeId, rot = 0, pad = '1']] of Object.entries(spec)) parts[ref] = { origin: origin(project, ref, holeId, rot, pad), rot };
  return { parts, wires: [], jumpers: [] };
};

export const holePt = (project, id, face = 'front') => {
  const h = buildIndex(project.board).byId(id);
  return { x: h.x, y: h.y, face, holeId: id };
};
export const wireBetween = (project, id, a, b, extra = {}) => ({ id, gauge: 30, color: 'blue', points: [holePt(project, a), holePt(project, b)], ...extra });
