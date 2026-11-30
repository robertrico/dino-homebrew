// Shove: move a whole wire or jumper over by whole holes. Pure; returns a new object or a named problem.
import { validateWire, validateJumper, rowCapacity } from './wires.js';

const whole = n => Number.isInteger(n);

export function shoveWire(index, wire, dx, dy) {
  if (!whole(dx) || !whole(dy)) return { ok: false, problem: 'bad-offset' };
  if (dx === 0 && dy === 0) return { ok: false, problem: 'no-move' };
  const pts = [];
  for (const p of wire.points) {
    const x = p.x + dx * index.pitch, y = p.y + dy * index.pitch;
    const q = { ...p, x: +x.toFixed(4), y: +y.toFixed(4) };
    if (p.holeId) {
      const h = index.at(x, y, 0.05);
      if (!h) return { ok: false, problem: 'off-card' };
      q.holeId = h.id; q.x = h.x; q.y = h.y;
    }
    pts.push(q);
  }
  const moved = { ...wire, points: pts };
  const v = validateWire(index, moved);
  return v.ok ? { ok: true, wire: moved } : { ok: false, problem: v.problems[0].code, message: v.problems[0].message };
}

export function shoveJumper(index, j, dx, dy) {
  if (!whole(dx) || !whole(dy)) return { ok: false, problem: 'bad-offset' };
  if (dx === 0 && dy === 0) return { ok: false, problem: 'no-move' };
  const a = index.byId(j.from), b = index.byId(j.to);
  if (!a || !b) return { ok: false, problem: 'bad-terminal' };
  const na = index.at(a.x + dx * index.pitch, a.y + dy * index.pitch, 0.05);
  const nb = index.at(b.x + dx * index.pitch, b.y + dy * index.pitch, 0.05);
  if (!na || !nb) return { ok: false, problem: 'off-card' };
  const v = validateJumper(index, na.id, nb.id, j.bend ?? null);
  return v.ok ? { ok: true, jumper: { ...j, from: na.id, to: nb.id } } : { ok: false, problem: v.problem };
}

const EPS = 1e-6;
const same = (a, b) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;

// Index of the same-face, non-degenerate segment nearest a page point, or -1.
export function nearestSegment(wire, face, x, y) { return nearestSegmentD(wire, face, x, y).seg; }

// The wire (or jumper) whose run passes within `tol` mm of a page point on this face: { id, seg, d } or null.
export function grabAt(index, wires, jumpers, face, x, y, tol = 1.3) {
  let best = null;
  for (const w of wires) {
    const r = nearestSegmentD(w, face, x, y);
    if (r.seg >= 0 && r.d <= tol && (!best || r.d < best.d)) best = { id: w.id, seg: r.seg, d: r.d };
  }
  for (const j of jumpers) {
    const a = index.byId(j.from), b = index.byId(j.to);
    if (!a || !b) continue;
    const r = nearestSegmentD({ points: [{ ...a, face }, { x: b.x, y: a.y, face }, { ...b, face }].filter((p, i, arr) => i === 0 || p.x !== arr[i - 1].x || p.y !== arr[i - 1].y) }, face, x, y);
    if (r.seg >= 0 && r.d <= tol && (!best || r.d < best.d)) best = { id: j.id, seg: -1, d: r.d };
  }
  return best;
}

function nearestSegmentD(wire, face, x, y) {
  let best = -1, bestD = Infinity;
  const pts = wire.points;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (a.face !== face || b.face !== face || same(a, b)) continue;
    const vx = b.x - a.x, vy = b.y - a.y, t = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / (vx * vx + vy * vy)));
    const d = Math.hypot(a.x + t * vx - x, a.y + t * vy - y);
    if (d < bestD) { bestD = d; best = i; }
  }
  return { seg: best, d: bestD };
}

// Move one segment sideways by k holes. Soldered ends and face-change holes stay where they are: a stay-put
// point gets a new leg to the moved segment instead of moving. Every segment stays on a row or a column.
export function shoveSegment(index, wire, seg, k) {
  if (!whole(k)) return { ok: false, problem: 'bad-offset' };
  if (k === 0) return { ok: false, problem: 'no-move' };
  const pts = wire.points;
  if (!Number.isInteger(seg) || seg < 0 || seg + 1 >= pts.length) return { ok: false, problem: 'bad-segment' };
  const a = pts[seg], b = pts[seg + 1];
  if (a.face !== b.face || same(a, b)) return { ok: false, problem: 'bad-segment' };
  const horizontal = Math.abs(a.y - b.y) < EPS;
  if (!horizontal && Math.abs(a.x - b.x) > EPS) return { ok: false, problem: 'bad-segment' };
  const d = k * index.pitch;
  const shift = p => ({ ...p, holeId: undefined, x: +(horizontal ? p.x : p.x + d).toFixed(4), y: +(horizontal ? p.y + d : p.y).toFixed(4) });
  const strip = p => { const { holeId, ...rest } = p; return rest; };
  const pinned = i => i === 0 || i === pts.length - 1 || same(pts[i], pts[i - 1]) || same(pts[i], pts[i + 1]);
  const parallel = (i, j) => pts[j] && pts[i].face === pts[j].face && !same(pts[i], pts[j]) && (horizontal ? Math.abs(pts[i].y - pts[j].y) < EPS : Math.abs(pts[i].x - pts[j].x) < EPS);
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    if (i !== seg && i !== seg + 1) { out.push({ ...pts[i] }); continue; }
    const moving = i === seg, neighbour = moving ? seg - 1 : seg + 2;
    const keep = pinned(i) || parallel(i, neighbour);           // it cannot slide with the segment
    const moved = strip(shift(pts[i]));
    if (keep) { if (moving) out.push({ ...pts[i] }, moved); else out.push(moved, { ...pts[i] }); }
    else out.push(moved);
  }
  // merge repeated points on one face (keeping the soldered one), then drop bends that went straight
  const merged = [];
  for (const p of out) {
    const last = merged[merged.length - 1];
    if (last && same(p, last) && p.face === last.face) { if (p.holeId && !last.holeId) merged[merged.length - 1] = p; continue; }
    merged.push(p);
  }
  const straight = (u, v, w) => u.face === v.face && v.face === w.face && !v.holeId && ((Math.abs(u.x - v.x) < EPS && Math.abs(v.x - w.x) < EPS) || (Math.abs(u.y - v.y) < EPS && Math.abs(v.y - w.y) < EPS));
  const clean = merged.filter((p, i) => i === 0 || i === merged.length - 1 || !straight(merged[i - 1], p, merged[i + 1]));
  const moved = { ...wire, points: clean };
  const v = validateWire(index, moved);
  if (!v.ok) return { ok: false, problem: v.problems[0].code, message: v.problems[0].message };
  const off = clean.some(p => p.x < Math.min(...index.holes.map(h => h.x)) - index.pitch || p.x > Math.max(...index.holes.map(h => h.x)) + index.pitch
    || p.y < Math.min(...index.holes.map(h => h.y)) - index.pitch || p.y > Math.max(...index.holes.map(h => h.y)) + index.pitch);
  return off ? { ok: false, problem: 'off-card' } : { ok: true, wire: moved };
}

// ---- push and shove while routing: a new wire laid over an existing run bumps that run one hole aside.
const overlapLen = (lo1, hi1, lo2, hi2) => Math.min(hi1, hi2) - Math.max(lo1, lo2);

function runOf(p, q) {
  const h = Math.abs(p.y - q.y) < EPS, v = Math.abs(p.x - q.x) < EPS;
  if (h === v) return null;                                   // a point, or a diagonal
  return h ? { h: true, c: p.y, lo: Math.min(p.x, q.x), hi: Math.max(p.x, q.x) } : { h: false, c: p.x, lo: Math.min(p.y, q.y), hi: Math.max(p.y, q.y) };
}

// Which way the new wire leaves a run: +1 (higher y or x) / -1 / 0 when it only has the run.
function departure(points, i, run) {
  const side = p => (run.h ? p.y - run.c : p.x - run.c);
  for (const p of [points[i - 1], points[i + 2]]) {
    if (!p || p.face !== points[i].face) continue;
    const s = side(p);
    if (Math.abs(s) > EPS) return Math.sign(s);
  }
  return 0;
}

export function planShove(index, wires, newWire, { prefer = 1, maxPushes = 60 } = {}) {
  const work = new Map(wires.map(w => [w.id, JSON.parse(JSON.stringify(w))]));
  const touched = new Set();
  const unresolved = [];
  let pushes = 0;
  const pushers = [];
  newWire.points.forEach((p, i) => {
    const q = newWire.points[i + 1];
    if (!q || p.face !== q.face) return;
    const run = runOf(p, q);
    if (!run) return;
    const away = departure(newWire.points, i, run);
    pushers.push({ face: p.face, ...run, k: away === 0 ? prefer : -away, owner: newWire.id, gauge: newWire.gauge, first: true });
  });
  while (pushers.length && pushes < maxPushes) {
    const pu = pushers.shift();
    for (let guard = 0; guard < 20; guard++) {
      // every other wire lying along this run; the row may hold some of them
      const along = [];
      for (const [id, w] of work) {
        if (id === pu.owner) continue;
        for (let j = 0; j + 1 < w.points.length; j++) {
          const a = w.points[j], b = w.points[j + 1];
          if (a.face !== pu.face || b.face !== pu.face) continue;
          const r = runOf(a, b);
          if (r && r.h === pu.h && Math.abs(r.c - pu.c) < EPS && overlapLen(r.lo, r.hi, pu.lo, pu.hi) > EPS) { along.push({ id, j, r, gauge: w.gauge }); break; }
        }
      }
      if (!along.length || 1 + along.length <= rowCapacity([pu.gauge, ...along.map(x => x.gauge)])) break;     // it fits: no bump
      const hit = along[0];
      const w = work.get(hit.id);
      let res = shoveSegment(index, w, hit.j, pu.k), k = pu.k;
      if (!res.ok && pu.first) { res = shoveSegment(index, w, hit.j, -pu.k); k = -pu.k; }
      pushes++;
      if (!res.ok) { unresolved.push({ id: hit.id, problem: res.problem }); break; }
      work.set(hit.id, res.wire);
      touched.add(hit.id);
      pushers.push({ face: pu.face, h: pu.h, c: hit.r.c + k * index.pitch, lo: hit.r.lo, hi: hit.r.hi, k, owner: hit.id, gauge: w.gauge, first: false });
      if (pushes >= maxPushes) break;
    }
  }
  return { updates: [...touched].map(id => ({ id, wire: work.get(id) })), unresolved };
}
