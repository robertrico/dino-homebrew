import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../../src/holes.js';
import { removeNode, nodeAt } from '../../src/nodes.js';
import { tiny } from './helpers.mjs';

const idx = buildIndex(tiny().board);
const pt = (id, face = 'front') => { const h = idx.byId(id); return { x: h.x, y: h.y, face, holeId: id }; };
const mid = (x, y, face = 'front') => ({ x, y, face });
const W = points => ({ id: 'w1', gauge: 30, color: 'blue', points });
const orth = pts => pts.every((p, i) => i === 0 || p.face !== pts[i - 1].face || Math.abs(p.x - pts[i - 1].x) < 1e-6 || Math.abs(p.y - pts[i - 1].y) < 1e-6);

test('removeNode: a bend goes, the wire is re-routed with one L between its neighbours', () => {
  const c3 = pt('C3'), f12 = pt('F12');
  const w = W([c3, mid(idx.byId('C8').x, idx.byId('C3').y), mid(idx.byId('C8').x, idx.byId('E3').y), mid(idx.byId('C12').x, idx.byId('E3').y), f12]);
  const r = removeNode(idx, w, 2);
  assert.ok(r.ok, r.problem);
  assert.equal(r.wire.points[0].holeId, 'C3');
  assert.equal(r.wire.points.at(-1).holeId, 'F12');
  assert.ok(orth(r.wire.points));
});

test('removeNode: the only bend of an L leaves a straight-line wire between the ends only if they line up, else a new L', () => {
  const w = W([pt('C3'), mid(idx.byId('C8').x, idx.byId('C3').y), pt('F8')]);
  const r = removeNode(idx, w, 1);
  assert.ok(r.ok);
  assert.ok(orth(r.wire.points));
  assert.deepEqual([r.wire.points[0].holeId, r.wire.points.at(-1).holeId], ['C3', 'F8']);
});

test('removeNode: deleting a soldered end shortens the wire to the previous hole', () => {
  const w = W([pt('C3'), pt('C6'), pt('F6')]);                  // an interior waypoint that sits on a hole
  const r = removeNode(idx, w, 2);
  assert.ok(r.ok);
  assert.deepEqual(r.wire.points.map(p => p.holeId), ['C3', 'C6']);
});

test('removeNode: an end whose neighbour is a bare bend walks back to the nearest hole (or snaps onto one)', () => {
  const w = W([pt('C3'), mid(idx.byId('C8').x, idx.byId('C3').y), pt('F8')]);
  const r = removeNode(idx, w, 2);
  assert.ok(r.ok);
  assert.ok(r.wire.points.at(-1).holeId);
  assert.ok(r.wire.points.length >= 2);
});

test('removeNode: removing an end of a two-point wire removes the whole wire', () => {
  const r = removeNode(idx, W([pt('C3'), pt('C9')]), 0);
  assert.ok(r.ok);
  assert.equal(r.remove, true);
});

test('removeNode: a face change is removed and the wire stays on the first face', () => {
  const w = W([pt('C3'), pt('C6'), pt('C6', 'back'), pt('F6', 'back')]);
  const r = removeNode(idx, w, 1);
  assert.ok(r.ok, r.problem);
  assert.ok(r.wire.points.every(p => p.face === 'front'));
  assert.deepEqual([r.wire.points[0].holeId, r.wire.points.at(-1).holeId], ['C3', 'F6']);
  assert.ok(orth(r.wire.points));
});

test('removeNode: bad index, and no mutation of the input', () => {
  const w = W([pt('C3'), pt('C6'), pt('F6')]);
  const s = JSON.stringify(w);
  assert.equal(removeNode(idx, w, 9).ok, false);
  assert.equal(removeNode(idx, w, -1).ok, false);
  removeNode(idx, w, 1);
  assert.equal(JSON.stringify(w), s);
});

test('nodeAt: the nearest node of a wire on this face within tolerance, else -1', () => {
  const w = W([pt('C3'), mid(idx.byId('C8').x, idx.byId('C3').y), pt('F8')]);
  assert.equal(nodeAt(w, 'front', idx.byId('C3').x + 0.4, idx.byId('C3').y), 0);
  assert.equal(nodeAt(w, 'front', idx.byId('C8').x, idx.byId('C3').y + 0.3), 1);
  assert.equal(nodeAt(w, 'front', idx.byId('E5').x, idx.byId('E5').y), -1);
  assert.equal(nodeAt(w, 'back', idx.byId('C3').x, idx.byId('C3').y), -1);
});
