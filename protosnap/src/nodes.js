// Deleting a node of a wire: a bend, a face-change hole, or a soldered end. Pure.
import { routeL, validateWire } from './wires.js';

const EPS = 1e-6;
const same = (a, b) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;

// Index of the wire node on `face` nearest a page point, within tol mm, else -1.
export function nodeAt(wire, face, x, y, tol = 1.3) {
  let best = -1, bestD = tol;
  wire.points.forEach((p, i) => {
    if (p.face !== face) return;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d <= bestD) { bestD = d; best = i; }
  });
  return best;
}

// Merge repeats on one face (keep the soldered one), drop bends that went straight.
function tidy(points) {
  const merged = [];
  for (const p of points) {
    const last = merged[merged.length - 1];
    if (last && same(p, last) && p.face === last.face) { if (p.holeId && !last.holeId) merged[merged.length - 1] = p; continue; }
    merged.push(p);
  }
  const straight = (u, v, w) => u.face === v.face && v.face === w.face && !v.holeId
    && ((Math.abs(u.x - v.x) < EPS && Math.abs(v.x - w.x) < EPS) || (Math.abs(u.y - v.y) < EPS && Math.abs(v.y - w.y) < EPS));
  return merged.filter((p, i) => i === 0 || i === merged.length - 1 || !straight(merged[i - 1], p, merged[i + 1]));
}

// Join two neighbours on one face with the fewest right angles.
function join(a, b) {
  if (a.face !== b.face) return [];
  const r = routeL(a, b);
  return r.slice(1, -1).map(p => ({ x: p.x, y: p.y, face: a.face }));
}

export function removeNode(index, wire, i) {
  const pts = wire.points.map(p => ({ ...p }));
  if (!Number.isInteger(i) || i < 0 || i >= pts.length) return { ok: false, problem: 'bad-node' };
  const last = pts.length - 1;
  let out;
  if (i === 0 || i === last) {
    // a soldered end: drop it, and keep dropping until the new end is on a hole (or can snap onto one)
    const rest = i === 0 ? pts.slice(1) : pts.slice(0, -1);
    const endIdx = () => (i === 0 ? 0 : rest.length - 1);
    while (rest.length >= 2) {
      const e = rest[endIdx()];
      if (e.holeId) break;
      const h = index.at(e.x, e.y, 0.05);
      if (h) { e.holeId = h.id; e.x = h.x; e.y = h.y; break; }
      rest.splice(endIdx(), 1);
    }
    if (rest.length < 2) return { ok: true, remove: true };
    out = rest;
  } else if (pts[i].face !== pts[i - 1].face || pts[i].face !== pts[i + 1].face) {
    // a face change (two points on one hole): the wire stays on the face it came from
    const keep = pts[0].face;
    const pair = pts[i].face !== pts[i - 1].face ? [i, i - 1] : [i, i + 1];
    out = pts.filter((_, k) => !pair.includes(k)).map(p => ({ ...p, face: keep }));
    // the two neighbours of the removed pair may now need a corner
    const lo = Math.min(...pair);
    const a = out[lo - 1], b = out[lo];
    if (a && b) out.splice(lo, 0, ...join(a, b));
  } else {
    const a = pts[i - 1], b = pts[i + 1];
    out = [...pts.slice(0, i), ...join(a, b), ...pts.slice(i + 1)];
  }
  const w = { ...wire, points: tidy(out) };
  const v = validateWire(index, w);
  return v.ok ? { ok: true, wire: w } : { ok: false, problem: v.problems[0].code, message: v.problems[0].message };
}
