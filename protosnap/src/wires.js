// Wires and jumpers: routing, validity, length and crossings. Pure functions over the hole index.
// Wires are polylines of {x, y, face, holeId?}; the first and last point are the soldered terminals.
// A face change is two consecutive points at the same place (a plated hole), never a segment.

export const GAUGES = { 30: { dia: 0.55 }, 26: { dia: 0.85 } };
export const COLORS = ['red', 'black', 'blue', 'green', 'yellow', 'white'];
export const TAIL_MM = 6;
const EPS = 1e-6;
const FACES = ['front', 'back'];
const same = (a, b) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;

export function routeL(a, b, flipFirst = false) {
  const A = { x: a.x, y: a.y }, B = { x: b.x, y: b.y };
  if (same(A, B)) return [A];
  if (Math.abs(A.x - B.x) < EPS || Math.abs(A.y - B.y) < EPS) return [A, B];
  const corner = flipFirst ? { x: A.x, y: B.y } : { x: B.x, y: A.y };
  return [A, corner, B];
}

export function validateWire(index, wire) {
  const problems = [];
  const bad = (code, message) => problems.push({ code, message });
  if (!GAUGES[wire.gauge]) bad('bad-gauge', `${wire.gauge} AWG is not available (30 or 26)`);
  if (!COLORS.includes(wire.color)) bad('bad-color', `${wire.color} is not a spool colour`);
  const pts = wire.points || [];
  if (pts.length < 2) { bad('too-short', 'A wire needs at least two points'); return { ok: false, problems }; }
  if (pts.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || !FACES.includes(p.face))) {
    bad('bad-point', 'A wire point is not a position on a face');
    return { ok: false, problems };
  }
  if (pts.every(p => same(p, pts[0]))) { bad('zero-length', 'The wire has no length'); return { ok: false, problems }; }
  for (const [label, p] of [['start', pts[0]], ['end', pts[pts.length - 1]]]) {
    const h = p.holeId ? index.byId(p.holeId) : null;
    if (!h || Math.hypot(h.x - p.x, h.y - p.y) > 0.05) bad('bad-terminal', `The wire ${label} is not on a hole`);
  }
  if (pts[0].holeId && pts[0].holeId === pts[pts.length - 1].holeId) bad('loop', 'The wire starts and ends in the same hole');
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (a.face === b.face) {
      if (Math.abs(a.x - b.x) > EPS && Math.abs(a.y - b.y) > EPS) bad('not-orthogonal', 'Wire segments run along rows or columns only');
    } else if (!same(a, b) || !index.at(a.x, a.y)) {
      bad('bad-face-change', 'A wire changes face only through a hole');
    }
  }
  return { ok: problems.length === 0, problems };
}

export function wireLength(wire) {
  const pts = wire.points || [];
  if (pts.length < 2) throw new RangeError('a wire needs at least two points');
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    if (pts[i].face === pts[i + 1].face) total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  if (total < EPS) throw new RangeError('the wire has no length');
  return total + TAIL_MM;
}

export function validateJumper(index, a, b, bend) {
  const ha = index.byId(a), hb = index.byId(b);
  if (!ha || !hb) return { ok: false, reach: 0, problem: 'bad-terminal' };
  if (bend !== null && bend !== undefined && bend !== 'hv' && bend !== 'vh') return { ok: false, reach: 0, problem: 'bad-bend' };
  const dx = Math.abs(hb.x - ha.x), dy = Math.abs(hb.y - ha.y);
  if (dx < EPS && dy < EPS) return { ok: false, reach: 0, problem: 'zero-length' };
  const reach = Math.round((dx + dy) / index.pitch);
  const straight = dx < EPS || dy < EPS;
  if (!straight && !bend) return { ok: false, reach, problem: 'diagonal' };
  return reach <= 4 ? { ok: true, reach, problem: null } : { ok: false, reach, problem: 'too-far' };
}

export function jumperPath(index, j) {
  const a = index.byId(j.from), b = index.byId(j.to);
  if (!a || !b) return [];
  const A = { x: a.x, y: a.y }, B = { x: b.x, y: b.y };
  if (Math.abs(A.x - B.x) < EPS || Math.abs(A.y - B.y) < EPS) return [A, B];
  return [A, j.bend === 'vh' ? { x: A.x, y: B.y } : { x: B.x, y: A.y }, B];
}

// --- crossings ---

function segmentsOf(points) {
  const segs = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    if (a.face !== undefined && b.face !== undefined && a.face !== b.face) continue;
    if (same(a, b)) continue;
    segs.push({ face: a.face ?? 'front', x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) });
  }
  return segs;
}

const horizontal = s => Math.abs(s.y0 - s.y1) < EPS;
const isEnd = (s, x, y) => (Math.abs(x - s.x0) < EPS && Math.abs(y - s.y0) < EPS) || (Math.abs(x - s.x1) < EPS && Math.abs(y - s.y1) < EPS);

function segmentsCross(a, b) {
  if (a.face !== b.face) return false;
  const ha = horizontal(a), hb = horizontal(b);
  if (ha && hb) return Math.abs(a.y0 - b.y0) < EPS && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > EPS;
  if (!ha && !hb) return Math.abs(a.x0 - b.x0) < EPS && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > EPS;
  const h = ha ? a : b, v = ha ? b : a;
  const x = v.x0, y = h.y0;
  if (x < h.x0 - EPS || x > h.x1 + EPS || y < v.y0 - EPS || y > v.y1 + EPS) return false;
  return !(isEnd(h, x, y) && isEnd(v, x, y));
}

function conductors(index, wires, jumpers) {
  return [
    ...wires.map(w => ({ id: w.id, segs: segmentsOf(w.points || []) })),
    ...jumpers.map(j => ({ id: j.id, segs: segmentsOf(jumperPath(index, j).map(p => ({ ...p, face: j.face || 'front' }))) })),
  ];
}

const crossEach = (a, b) => a.segs.some(s => b.segs.some(t => segmentsCross(s, t)));

export function crossingCounts(index, wires, jumpers) {
  const cs = conductors(index, wires, jumpers);
  const out = new Map(cs.map(c => [c.id, { count: 0, with: [] }]));
  for (let i = 0; i < cs.length; i++) {
    for (let j = i + 1; j < cs.length; j++) {
      if (cs[i].id !== cs[j].id && crossEach(cs[i], cs[j])) {
        out.get(cs[i].id).with.push(cs[j].id);
        out.get(cs[j].id).with.push(cs[i].id);
      }
    }
  }
  for (const v of out.values()) v.count = v.with.length;
  return out;
}

export function liftLevels(index, wires, jumpers) {
  const cs = conductors(index, wires, jumpers);
  const level = new Map();
  cs.forEach((c, i) => {
    let lift = 0;
    for (let j = 0; j < i; j++) if (crossEach(cs[j], c)) lift = Math.max(lift, level.get(cs[j].id) + 1);
    level.set(c.id, lift);
  });
  return level;
}


// ---- rows: wires that lie along the same line of holes
// A row takes two 30 AWG wires side by side, or one 26 AWG. Anything more is over capacity.
export const LANE_GAP = 0.95;          // mm between the centres of two wires sharing a row: a 30 AWG is 0.55
export const rowCapacity = gauges => (gauges.length && gauges.some(g => g !== 30) ? 1 : 2);

const overlap = (a, b) => Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);

// For every straight segment on a face: which lane it sits in on its row, who shares it, and whether the row is over capacity.
// Key `${wireId}:${segmentIndex}` -> { lane, count, peers: [wireId], over }.
export function laneMap(index, wires) {
  const segs = [];
  wires.forEach((w, order) => {
    const pts = w.points || [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      if (a.face !== b.face || same(a, b)) continue;
      const h = Math.abs(a.y - b.y) < EPS, v = Math.abs(a.x - b.x) < EPS;
      if (h === v) continue;
      const along = p => (h ? p.x : p.y), across = p => (h ? p.y : p.x), c = h ? a.y : a.x;
      const turn = p => (p && p.face === a.face && Math.abs(across(p) - c) > EPS ? Math.sign(across(p) - c) : 0);   // which way the wire leaves the row
      segs.push({ key: `${w.id}:${i}`, wid: w.id, order, face: a.face, h, c, lo: Math.min(along(a), along(b)), hi: Math.max(along(a), along(b)), gauge: w.gauge,
        ends: [{ e: along(a), d: turn(pts[i - 1]) }, { e: along(b), d: turn(pts[i + 2]) }] });
    }
  });
  const out = new Map();
  const lanes = new Map();
  for (const s of segs) {
    const mates = segs.filter(t => t !== s && t.wid !== s.wid && t.face === s.face && t.h === s.h && Math.abs(t.c - s.c) < 1e-3 && overlap(s, t) > 1e-6);
    const used = new Set(mates.filter(t => lanes.has(t.key)).map(t => lanes.get(t.key)));
    let lane = 0;
    while (used.has(lane)) lane++;
    lanes.set(s.key, lane);
    const peers = [...new Set(mates.map(t => t.wid))];
    const all = [s, ...mates];
    const wiresHere = new Set(all.map(t => t.wid));
    const cap = rowCapacity(all.map(t => t.gauge));
    out.set(s.key, { lane, count: wiresHere.size, peers, over: wiresHere.size > cap });
  }
  // Two wires sharing a row: put them in the order where neither has to cross the other's lane to turn off the row.
  for (const s of segs) {
    const me = out.get(s.key);
    if (me.count !== 2 || me.peers.length !== 1) continue;
    const t = segs.find(u => u.wid === me.peers[0] && u.face === s.face && u.h === s.h && Math.abs(u.c - s.c) < 1e-3 && overlap(s, u) > 1e-6);
    if (!t || s.key > t.key || out.get(t.key).count !== 2) continue;                // handle each pair once
    const crossings = (x, side) => {
      const y = x === s ? t : s;
      return x.ends.filter(en => en.d !== 0 && en.d === -side && en.e > y.lo + 1e-6 && en.e < y.hi - 1e-6).length;
    };
    const keep = crossings(s, -1) + crossings(t, +1), swap = crossings(s, +1) + crossings(t, -1);
    const [ls, lt] = swap < keep ? [1, 0] : [0, 1];
    out.get(s.key).lane = ls; out.get(t.key).lane = lt;
  }
  for (const w of wires) for (let i = 0; i + 1 < (w.points || []).length; i++) {
    const k = `${w.id}:${i}`;
    if (!out.has(k) && w.points[i].face === w.points[i + 1].face && !same(w.points[i], w.points[i + 1])) out.set(k, { lane: 0, count: 1, peers: [], over: false });
  }
  return out;
}

// Where a wire's name tag goes: the middle of its longest straight run on one face (the first of equals).
// A face change is a hole, not a run. null for a wire with no run.
export function wireLabelSpot(wire) {
  const pts = wire.points || [];
  let best = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    if (pts[i].face !== pts[i + 1].face) continue;
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (len < 1e-6) continue;
    if (!best || len > best.len + 1e-9) best = { len, x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2, face: pts[i].face };
  }
  return best && { x: best.x, y: best.y, face: best.face };
}

// Name tags that do not sit on each other. Each wire (or jumper, as {id, points}) takes the first spot, in
// order, whose tag clears every tag already placed on that face: the middle of its longest runs first, then
// further along them. Wires side by side end up staggered along their length. A wire with no run has no tag.
export const TAG_W = 4.2, TAG_H = 1.9;           // mm, a hair more than the drawn tag so they never touch
const FRACTIONS = [0.5, 0.3, 0.7, 0.15, 0.85, 0.4, 0.6, 0.05, 0.95];
export function placeWireTags(items) {
  const placed = [];
  const free = c => !placed.some(p => p.face === c.face && Math.abs(p.x - c.x) < TAG_W && Math.abs(p.y - c.y) < TAG_H);
  for (const it of items) {
    const pts = it.points || [];
    const runs = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      if (pts[i].face !== pts[i + 1].face) continue;
      const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      if (len > 1e-6) runs.push({ a: pts[i], b: pts[i + 1], len, face: pts[i].face });
    }
    if (!runs.length) continue;
    runs.sort((p, q) => q.len - p.len);
    const cands = [];
    for (const f of FRACTIONS) for (const r of runs.slice(0, 3)) cands.push({ id: it.id, x: r.a.x + (r.b.x - r.a.x) * f, y: r.a.y + (r.b.y - r.a.y) * f, face: r.face });
    placed.push(cands.find(free) ?? cands[0]);
  }
  return placed;
}
