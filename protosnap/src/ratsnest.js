// The ratsnest: what must connect to what, as the shortest tree over each net's placed pins.
// Power nets connect each pin to the nearest hole of their rail instead.
import { railOf } from './connectivity.js';
import { physicalNets } from './connectivity.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const round2 = v => Math.round(v * 100) / 100;

function endpoint(p, hole) {
  return { kind: p.kind, key: p.key, ref: p.ref, pin: p.num, holeId: hole.id, x: hole.x, y: hole.y };
}

function mst(points) {
  const edges = [];
  const inTree = new Set([0]);
  while (inTree.size < points.length) {
    let best = null;
    for (const i of inTree) {
      for (let j = 0; j < points.length; j++) {
        if (inTree.has(j)) continue;
        const d = dist(points[i], points[j]);
        if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) <= 1e-9 && (points[j].key < points[best.j].key))) best = { i, j, d };
      }
    }
    edges.push(best);
    inTree.add(best.j);
  }
  return edges;
}

export function todoItems(project, index, state) {
  const phys = physicalNets(project, index, state);
  const byNet = new Map();
  for (const p of phys.pinInfo.values()) {
    if (!p.net || !p.holeId) continue;
    const hole = index.byId(p.holeId);
    if (!hole) continue;
    if (!byNet.has(p.net)) byNet.set(p.net, []);
    byNet.get(p.net).push(endpoint(p, hole));
  }
  const items = [];
  for (const [net, eps] of byNet) {
    const rail = railOf(net);
    if (rail) {
      const rails = index.railHoles(rail);
      for (const e of eps) {
        if (!rails.length) continue;
        // a part pin always owes its rail a wire; a card pad does too unless the card already has it on that rail
        // (the Proto card's JP2.2 is the '245's DIR, not GND: a design that straps it to GND must wire it)
        if (e.kind === 'pad' ? railOf(index.byId(e.holeId)?.net) === rail : e.kind !== 'pin') continue;
        const nearest = rails.reduce((b, h) => (dist(e, h) < dist(e, b) ? h : b));
        const end = { kind: 'rail', key: `RAIL:${rail}`, ref: null, pin: null, holeId: nearest.id, x: nearest.x, y: nearest.y, net: rail };
        items.push({ id: `${net}|${e.key}|${end.key}`, net, a: e, b: end, lengthMm: round2(dist(e, end)) });
      }
      continue;
    }
    const byHole = new Map();
    for (const e of eps.sort((a, b) => (a.key < b.key ? -1 : 1))) if (!byHole.has(e.holeId)) byHole.set(e.holeId, e);
    const pts = [...byHole.values()];
    if (pts.length < 2) continue;
    for (const { i, j, d } of mst(pts)) {
      const [a, b] = pts[i].key < pts[j].key ? [pts[i], pts[j]] : [pts[j], pts[i]];
      items.push({ id: `${net}|${a.key}|${b.key}`, net, a, b, lengthMm: round2(d) });
    }
  }
  return items.sort((x, y) => (x.net < y.net ? -1 : x.net > y.net ? 1 : x.lengthMm - y.lengthMm || (x.id < y.id ? -1 : 1)));
}

export function isDone(item, phys, index) {
  if (item.b.kind === 'rail') {
    const c = phys.components.get(phys.rootOf(item.a.holeId));
    return !!c && c.rails.has(item.b.net);
  }
  return phys.rootOf(item.a.holeId) === phys.rootOf(item.b.holeId);
}
