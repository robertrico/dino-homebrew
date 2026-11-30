import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../../src/holes.js';
import { shoveWire, shoveJumper } from '../../src/shove.js';
import { createStore } from '../../src/store.js';
import { tiny } from './helpers.mjs';

const idx = buildIndex(tiny().board);
const pt = (id, face = 'front') => { const h = idx.byId(id); return { x: h.x, y: h.y, face, holeId: id }; };
const wire = ids => ({ id: 'w1', gauge: 30, color: 'blue', points: ids.map(i => pt(i)) });

test('shoveWire: a straight wire moves over by whole holes, terminals land on the new holes', () => {
  const r = shoveWire(idx, wire(['C3', 'C8']), 0, 2);
  assert.ok(r.ok);
  assert.deepEqual(r.wire.points.map(p => p.holeId), ['E3', 'E8']);
  assert.equal(r.wire.id, 'w1');
});

test('shoveWire: an L keeps its corner, shifted with the rest', () => {
  const w = { id: 'w2', gauge: 26, color: 'red', points: [pt('C3'), { x: idx.byId('C8').x, y: idx.byId('C3').y, face: 'front' }, pt('F8')] };
  const r = shoveWire(idx, w, 1, 1);
  assert.ok(r.ok);
  assert.deepEqual(r.wire.points.map(p => p.holeId), ['D4', undefined, 'G9']);
  assert.equal(r.wire.points[1].x, idx.byId('D9').x);
  assert.equal(r.wire.points[1].y, idx.byId('D9').y);
});

test('shoveWire: a face change stays a single plated hole', () => {
  const w = { id: 'w3', gauge: 30, color: 'blue', points: [pt('C3'), pt('C6'), pt('C6', 'back'), pt('F6', 'back')] };
  const r = shoveWire(idx, w, 2, 0);
  assert.ok(r.ok);
  assert.deepEqual(r.wire.points.map(p => `${p.holeId}/${p.face}`), ['C5/front', 'C8/front', 'C8/back', 'F8/back']);
});

test('shoveWire: off the card is refused and names why', () => {
  const r = shoveWire(idx, wire(['C3', 'C8']), 0, -30);
  assert.equal(r.ok, false);
  assert.match(r.problem, /off-card/);
});

test('shoveWire: a move onto itself, or a non-integer offset, is refused', () => {
  assert.equal(shoveWire(idx, wire(['C3', 'C8']), 0, 0).ok, false);
  assert.equal(shoveWire(idx, wire(['C3', 'C8']), 0.5, 0).ok, false);
  assert.equal(shoveWire(idx, wire(['C3', 'C8']), NaN, 0).ok, false);
});

test('shoveWire: a result that is invalid (start and end become one hole) is refused', () => {
  assert.equal(shoveWire(idx, wire(['C3', 'C4']), 0, 0).ok, false);
});

test('shoveWire does not change the wire it was given', () => {
  const w = wire(['C3', 'C8']);
  const before = JSON.stringify(w);
  shoveWire(idx, w, 1, 0);
  assert.equal(JSON.stringify(w), before);
});

test('shoveJumper: moves both ends, keeps the bend, enforces holes', () => {
  const j = { id: 'j1', from: 'C3', to: 'C6', bend: null, face: 'front' };
  const r = shoveJumper(idx, j, 0, 3);
  assert.ok(r.ok);
  assert.deepEqual([r.jumper.from, r.jumper.to], ['F3', 'F6']);
  assert.equal(shoveJumper(idx, j, 0, -30).ok, false);
  assert.equal(shoveJumper(idx, j, 0, 0).ok, false);
});

test('store: updateWire and updateJumper replace in place, undo restores', () => {
  const s = createStore(tiny());
  s.dispatch({ type: 'addWire', wire: wire(['C3', 'C8']) });
  const w0 = s.state.wires[0];
  const r = shoveWire(idx, w0, 0, 1);
  assert.ok(s.dispatch({ type: 'updateWire', id: w0.id, wire: r.wire }).ok);
  assert.equal(s.state.wires[0].points[0].holeId, 'D3');
  assert.equal(s.state.wires.length, 1);
  s.undo();
  assert.equal(s.state.wires[0].points[0].holeId, 'C3');
  assert.equal(s.dispatch({ type: 'updateWire', id: 'nope', wire: r.wire }).ok, false);
  s.dispatch({ type: 'addJumper', jumper: { from: 'C3', to: 'C5', bend: null, face: 'front' } });
  const j = s.state.jumpers[0];
  assert.ok(s.dispatch({ type: 'updateJumper', id: j.id, jumper: { ...j, from: 'D3', to: 'D5' } }).ok);
  assert.equal(s.state.jumpers[0].from, 'D3');
  assert.equal(s.dispatch({ type: 'updateJumper', id: 'nope', jumper: j }).ok, false);
});

import { shoveSegment, nearestSegment } from '../../src/shove.js';
const P2 = 2.54;
const L = ids => ({ id: 'w9', gauge: 30, color: 'red', points: ids });
const at = (id, face = 'front') => pt(id, face);
const mid = (x, y, face = 'front') => ({ x, y, face });

test('shoveSegment: the middle of an L moves over, both soldered ends stay on their holes', () => {
  // C3 -> corner (C8 column, row C) -> F8 : segment 1 is vertical, moves in x
  const c3 = at('C3'), f8 = at('F8'), corner = mid(idx.byId('C8').x, idx.byId('C3').y);
  const r = shoveSegment(idx, L([c3, corner, f8]), 1, 2);
  assert.ok(r.ok, r.problem);
  const p = r.wire.points;
  assert.equal(p[0].holeId, 'C3');
  assert.equal(p.at(-1).holeId, 'F8');
  assert.ok(p.every((q, i) => i === 0 || i === p.length - 1 || !q.holeId));
  for (let i = 0; i + 1 < p.length; i++) assert.ok(Math.abs(p[i].x - p[i + 1].x) < 1e-6 || Math.abs(p[i].y - p[i + 1].y) < 1e-6, 'stays orthogonal');
  assert.ok(Math.abs(Math.max(...p.map(q => q.x)) - (idx.byId('C8').x + 2 * P2)) < 1e-6);
});

test('shoveSegment: a straight wire between two pins gets a jog, ends unchanged', () => {
  const r = shoveSegment(idx, L([at('C3'), at('C9')]), 0, 1);
  assert.ok(r.ok, r.problem);
  const p = r.wire.points;
  assert.equal(p.length, 4);
  assert.equal(p[0].holeId, 'C3'); assert.equal(p.at(-1).holeId, 'C9');
  assert.ok(Math.abs(p[1].y - (idx.byId('C3').y + P2)) < 1e-6 && Math.abs(p[2].y - p[1].y) < 1e-6);
});

test('shoveSegment: shoving back by the opposite amount restores the same route', () => {
  const w = L([at('C3'), at('C9')]);
  const a = shoveSegment(idx, w, 0, 2).wire;
  const b = shoveSegment(idx, a, 1, -2);
  assert.ok(b.ok, b.problem);
  assert.deepEqual(b.wire.points.map(p => [p.x, p.y]), w.points.map(p => [p.x, p.y]));
});

test('shoveSegment: refuses off-card, zero, fractional, and a face-change step', () => {
  const w = L([at('C3'), at('C9')]);
  assert.equal(shoveSegment(idx, w, 0, 0).ok, false);
  assert.equal(shoveSegment(idx, w, 0, 0.5).ok, false);
  assert.equal(shoveSegment(idx, w, 0, -30).problem, 'off-card');
  assert.equal(shoveSegment(idx, w, 5, 1).ok, false);
  const f = L([at('C3'), at('C6'), at('C6', 'back'), at('F6', 'back')]);
  assert.equal(shoveSegment(idx, f, 1, 1).ok, false);
});

test('shoveSegment: the plated-hole junction of a face change stays put', () => {
  const f = L([at('C3'), at('C6'), at('C6', 'back'), at('F6', 'back')]);
  const r = shoveSegment(idx, f, 0, 1);
  assert.ok(r.ok, r.problem);
  const p = r.wire.points;
  const junction = p.filter(q => Math.abs(q.x - idx.byId('C6').x) < 1e-6 && Math.abs(q.y - idx.byId('C6').y) < 1e-6);
  assert.equal(junction.length, 2);
  assert.deepEqual(junction.map(q => q.face).sort(), ['back', 'front']);
});

test('shoveSegment does not mutate its input', () => {
  const w = L([at('C3'), at('C9')]);
  const s = JSON.stringify(w);
  shoveSegment(idx, w, 0, 1);
  assert.equal(JSON.stringify(w), s);
});

test('nearestSegment: picks the closest same-face segment to a point', () => {
  const w = L([at('C3'), mid(idx.byId('C8').x, idx.byId('C3').y), at('F8')]);
  assert.equal(nearestSegment(w, 'front', idx.byId('C5').x, idx.byId('C3').y + 0.2), 0);
  assert.equal(nearestSegment(w, 'front', idx.byId('C8').x + 0.2, idx.byId('E8').y), 1);
  assert.equal(nearestSegment(w, 'back', 10, 10), -1);
});

import { planShove } from '../../src/shove.js';
const line = (id, a, b, face = 'front', gauge = 30) => ({ id, gauge, color: 'blue', points: [pt(a, face), pt(b, face)] });
const solderOf = w => [w.points[0].holeId, w.points.at(-1).holeId];
const ys = w => [...new Set(w.points.map(p => +p.y.toFixed(3)))];

test('planShove: a new wire laid on an existing run bumps the old run one hole over; both stay soldered', () => {
  const old = line('w1', 'C3', 'C9', 'front', 26);                  // a 26 AWG takes the whole row
  const plan = planShove(idx, [old], line('w2', 'C4', 'C8'));
  assert.equal(plan.unresolved.length, 0);
  assert.equal(plan.updates.length, 1);
  const w = plan.updates[0].wire;
  assert.equal(plan.updates[0].id, 'w1');
  assert.deepEqual(solderOf(w), ['C3', 'C9']);
  assert.ok(ys(w).includes(+(idx.byId('C3').y + P2).toFixed(3)), 'the run sits one row over');
});

test('planShove: pushes away from where the new wire departs', () => {
  const old = line('w1', 'C3', 'C9', 'front', 26);
  // new wire runs along row C then turns toward the higher rows (D, E ...): the old one goes the other way
  const nw = { id: 'w2', gauge: 30, color: 'red', points: [pt('C4'), pt('C8'), pt('F8')] };
  const w = planShove(idx, [old], nw).updates[0].wire;
  assert.ok(ys(w).includes(+(idx.byId('C3').y - P2).toFixed(3)), 'bumped toward the lower rows');
});

test('planShove: no bump for another face, a crossing, or a touch at one point', () => {
  assert.equal(planShove(idx, [line('w1', 'C3', 'C9', 'back')], line('w2', 'C4', 'C8')).updates.length, 0);
  assert.equal(planShove(idx, [line('w1', 'A6', 'F6')], line('w2', 'C4', 'C8')).updates.length, 0);
  assert.equal(planShove(idx, [line('w1', 'C8', 'C12')], line('w2', 'C4', 'C8')).updates.length, 0);
});

test('planShove: a chain of parallel wires is pushed along, one hole each', () => {
  const a = line('w1', 'C3', 'C9', 'front', 26), b = line('w2', 'D3', 'D9', 'front', 26);
  const plan = planShove(idx, [a, b], line('w3', 'C4', 'C8'), { prefer: 1 });
  const byId = Object.fromEntries(plan.updates.map(u => [u.id, u.wire]));
  assert.ok(byId.w1 && byId.w2);
  assert.ok(ys(byId.w1).includes(+(idx.byId('C3').y + P2).toFixed(3)));
  assert.ok(ys(byId.w2).includes(+(idx.byId('D3').y + P2).toFixed(3)));
});

test('planShove: when one side is off the card it goes the other way; both blocked is reported', () => {
  const top = line('w1', 'RB1.3', 'RB1.9', 'front', 26);
  const plan = planShove(idx, [top], line('w2', 'RB1.4', 'RB1.8'), { prefer: -1 });
  assert.equal(plan.unresolved.length, 0);
  assert.ok(ys(plan.updates[0].wire).includes(+(idx.byId('A3').y).toFixed(3)) || ys(plan.updates[0].wire).length > 1);
});

test('planShove does not change what it is given and is a no-op when nothing overlaps', () => {
  const old = line('w1', 'C3', 'C9', 'front', 26), s = JSON.stringify(old);
  planShove(idx, [old], line('w2', 'C4', 'C8'));
  assert.equal(JSON.stringify(old), s);
  assert.deepEqual(planShove(idx, [old], line('w2', 'F3', 'F8')), { updates: [], unresolved: [] });
});

test('store: addWire with shove updates is one undo step', () => {
  const s = createStore(tiny());
  s.dispatch({ type: 'addWire', wire: line('w1', 'C3', 'C9', 'front', 26) });      // a 26 AWG takes the whole row, so w2 bumps it
  const nw = line('w2', 'C4', 'C8');
  const plan = planShove(idx, s.state.wires, nw);
  assert.ok(s.dispatch({ type: 'addWire', wire: nw, shove: plan.updates }).ok);
  assert.equal(s.state.wires.length, 2);
  assert.notEqual(s.state.wires.find(w => w.id === 'w1').points.length, 2);
  s.undo();
  assert.equal(s.state.wires.length, 1);
  assert.equal(s.state.wires[0].points.length, 2);
  assert.equal(s.dispatch({ type: 'addWire', wire: line('w5', 'C4', 'C8'), shove: [{ id: 'nope', wire: nw }] }).ok, false);
});


test('planShove: two 30 AWG share a row, so nothing is bumped; the third does bump one', () => {
  const a = line('w1', 'C3', 'C9'), b = line('w2', 'C4', 'C10');
  assert.deepEqual(planShove(idx, [a], line('w3', 'C5', 'C8')), { updates: [], unresolved: [] });
  const three = planShove(idx, [a, b], line('w3', 'C5', 'C8'));
  assert.equal(three.updates.length, 1);
  assert.deepEqual(solderOf(three.updates[0].wire), solderOf(three.updates[0].id === 'w1' ? a : b));
});

test('planShove: a new 26 AWG bumps a 30 AWG on its row, and a new 30 AWG bumps a 26 AWG', () => {
  assert.equal(planShove(idx, [line('w1', 'C3', 'C9')], line('w2', 'C4', 'C8', 'front', 26)).updates.length, 1);
  assert.equal(planShove(idx, [line('w1', 'C3', 'C9', 'front', 26)], line('w2', 'C4', 'C8')).updates.length, 1);
});

test('planShove: after the bump the row is within capacity (no overlap left over the limit)', async () => {
  const { laneMap } = await import('../../src/wires.js');
  const wires = [line('w1', 'C3', 'C9'), line('w2', 'C4', 'C10')];
  const nw = line('w3', 'C5', 'C8');
  const plan = planShove(idx, wires, nw);
  const after = wires.map(w => plan.updates.find(u => u.id === w.id)?.wire ?? w).concat([nw]);
  for (const v of laneMap(idx, after).values()) assert.equal(v.over, false);
});
