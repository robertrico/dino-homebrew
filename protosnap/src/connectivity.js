// What is physically connected, computed from what is placed: pins in holes, wire and jumper
// terminals, rail strips. Never from what the user meant to connect.
import { normalizeRot, placePins } from './footprints.js';

export const RAIL_NETS = ['+5V', 'GND', '+12V', '-12V', '+3.3V'];

export function railOf(net) {
  if (!net) return null;
  const n = net.startsWith('/') ? net.slice(1) : net;
  return RAIL_NETS.includes(n) ? n : null;
}

export function physicalNets(project, index, state) {
  const parent = new Map();
  const find = x => {
    if (!parent.has(x)) parent.set(x, x);
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    for (let c = x; parent.get(c) !== r;) { const n = parent.get(c); parent.set(c, r); c = n; }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return;
    if (ra < rb) parent.set(rb, ra); else parent.set(ra, rb);   // the smallest id is the root: stable
  };
  const nodeOf = id => index.nodeOf(id);

  for (const s of index.strips.values()) find(s.id);

  const pinInfo = new Map();
  const protoRef = project.guest.proto?.ref ?? 'PROTO1';
  for (const pad of project.board.pads || []) {
    const node = nodeOf(pad.id);
    find(node);
    pinInfo.set(`${protoRef}.${pad.id}`, { key: `${protoRef}.${pad.id}`, ref: protoRef, num: pad.id, holeId: pad.id, node,
      net: project.guest.proto?.pads?.[pad.id] ?? null, kind: 'pad' });
  }
  for (const [ref, placed] of Object.entries(state.parts || {})) {
    const part = project.guest.parts.find(p => p.ref === ref);
    const spec = part && project.footprints[part.footprint];
    const rot = normalizeRot(placed?.rot ?? 0);
    const o = placed?.origin;
    if (!spec || rot === null || !o || !Number.isFinite(o.x) || !Number.isFinite(o.y)) continue;
    const netOf = new Map(part.pins.map(p => [p.num, p.net]));
    for (const q of placePins(spec, o, rot)) {
      const hole = index.at(q.x, q.y);
      const node = hole ? nodeOf(hole.id) : null;
      if (node) find(node);
      pinInfo.set(`${ref}.${q.num}`, { key: `${ref}.${q.num}`, ref, num: q.num, holeId: hole ? hole.id : null, node,
        net: netOf.get(q.num) ?? null, kind: 'pin' });
    }
  }
  for (const w of state.wires || []) {
    const pts = w.points || [];
    const a = pts[0]?.holeId, b = pts[pts.length - 1]?.holeId;
    if (a && b && index.byId(a) && index.byId(b)) union(nodeOf(a), nodeOf(b));
  }
  for (const j of state.jumpers || []) {
    if (index.byId(j.from) && index.byId(j.to)) union(nodeOf(j.from), nodeOf(j.to));
  }

  const components = new Map();
  const comp = root => {
    if (!components.has(root)) components.set(root, { root, nodes: new Set(), pins: [], nets: new Set(), rails: new Set() });
    return components.get(root);
  };
  for (const n of [...parent.keys()]) {
    const c = comp(find(n));
    c.nodes.add(n);
    const rail = index.stripNet(n);
    if (rail) c.rails.add(rail);
  }
  for (const p of pinInfo.values()) {
    if (!p.node) continue;
    const c = comp(find(p.node));
    c.pins.push(p.key);
    if (p.net) c.nets.add(p.net);
  }
  return { rootOf: id => find(nodeOf(id)), components, pinInfo };
}
