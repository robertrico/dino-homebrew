import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../../src/holes.js';
import { createRouter } from '../../src/routing.js';
import { validateWire } from '../../src/wires.js';
import { circuit } from './circuit.mjs';

const mk = (opts = {}) => {
  const idx = buildIndex(circuit().board);
  return { idx, r: createRouter({ index: idx, ...opts }) };
};
const kinds = ev => ev.map(e => e.type);

test('the first click starts a wire at that hole', () => {
  const { idx, r } = mk();
  const res = r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  assert.equal(res.ok, true);
  assert.equal(r.active, true);
  assert.equal(r.points.length, 1);
  assert.equal(r.points[0].holeId, 'E3');
  assert.equal(r.points[0].x, idx.byId('E3').x);
});

test('starting needs a real hole, a spool colour and a gauge', () => {
  const { r } = mk();
  assert.equal(r.start({ holeId: 'nope', color: 'blue', gauge: 30, face: 'front' }).ok, false);
  assert.equal(r.start({ holeId: 'E3', color: 'pink', gauge: 30, face: 'front' }).ok, false);
  assert.equal(r.start({ holeId: 'E3', color: 'blue', gauge: 28, face: 'front' }).ok, false);
  assert.equal(r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'side' }).ok, false);
  assert.equal(r.active, false);
});

test('a straight click adds one point; an L adds the corner and the point', () => {
  const { idx, r } = mk();
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  r.click('E8', 'front');
  assert.equal(r.points.length, 2);
  r.click('H8', 'front');
  assert.equal(r.points.length, 3);
  r.click('K12', 'front');
  assert.equal(r.points.length, 5);
  const corner = r.points[3];
  assert.equal(corner.x, idx.byId('K12').x);     // horizontal first, then vertical
  assert.equal(corner.y, idx.byId('H8').y);
  assert.equal(corner.holeId, undefined);
});

test('toggling the bend moves the corner for the next click only', () => {
  const { idx, r } = mk();
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  r.toggleBend();
  r.click('H8', 'front');
  assert.equal(r.points[1].x, idx.byId('E3').x);
  assert.equal(r.points[1].y, idx.byId('H8').y);
  r.click('K12', 'front');   // back to the default bend
  assert.equal(r.points[3].x, idx.byId('K12').x);
});

test('clicking the same hole twice is ignored', () => {
  const { r } = mk();
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  const ev = r.click('E3', 'front');
  assert.deepEqual(kinds(ev.events), ['ignored']);
  assert.equal(r.points.length, 1);
  r.click('E8', 'front');
  assert.deepEqual(kinds(r.click('E8', 'front').events), ['ignored']);
  assert.equal(r.points.length, 2);
});

test('flipping the face mid wire goes through the hole just clicked', () => {
  const { r } = mk();
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  r.click('E8', 'front');
  r.click('H8', 'back');
  const [a, b, c, d] = r.points;
  assert.equal(c.face, 'back');
  assert.equal(c.x, b.x); assert.equal(c.y, b.y);
  assert.equal(b.face, 'front');
  assert.equal(d.face, 'back');
  assert.equal(d.holeId, 'H8');
});

test('a wire that starts on the back stays on the back', () => {
  const { r } = mk();
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'back' });
  r.click('E8', 'back');
  assert.ok(r.points.every(p => p.face === 'back'));
});

test('finish returns the wire and resets; one point is not a wire', () => {
  const { r } = mk();
  r.start({ holeId: 'E3', color: 'red', gauge: 26, face: 'front' });
  assert.equal(r.finish(), null);
  assert.equal(r.active, false);
  r.start({ holeId: 'E3', color: 'red', gauge: 26, face: 'front' });
  r.click('E8', 'front');
  const w = r.finish();
  assert.equal(w.color, 'red'); assert.equal(w.gauge, 26);
  assert.equal(w.points.length, 2);
  assert.equal(r.active, false);
  assert.equal(r.points.length, 0);
});

test('a finished wire is valid by construction (L and face changes)', () => {
  const { idx, r } = mk();
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  r.click('H8', 'front');
  r.click('H8', 'back');   // face change at the same hole: ignored as a point but switches face
  r.click('K15', 'back');
  const w = r.finish();
  assert.equal(validateWire(idx, w).ok, true, JSON.stringify(validateWire(idx, w).problems));
});

test('cancel clears everything', () => {
  const { r } = mk();
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  r.click('E8', 'front');
  r.cancel();
  assert.equal(r.active, false);
  assert.equal(r.points.length, 0);
});

test('undoPoint removes the last clicked hole and its corner', () => {
  const { r } = mk();
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  r.click('E8', 'front');
  r.click('H12', 'front');
  assert.equal(r.points.length, 4);
  r.undoPoint();
  assert.equal(r.points.length, 2);
  r.undoPoint();
  assert.equal(r.points.length, 1);
  r.undoPoint();
  assert.equal(r.points.length, 1);
  assert.equal(r.active, true);
});

test('clicks when not active, or on unknown holes, are refused quietly', () => {
  const { r } = mk();
  assert.equal(r.click('E3', 'front').ok, false);
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  assert.equal(r.click('nope', 'front').ok, false);
  assert.equal(r.points.length, 1);
});

test('autoFinish ends the wire at the clicked hole', () => {
  const { r } = mk({ autoFinish: (holeId, startHoleId) => holeId === 'E8' && startHoleId === 'E3' });
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  const res = r.click('E8', 'front');
  assert.deepEqual(kinds(res.events), ['point', 'finish']);
  assert.equal(res.wire.points.length, 2);
  assert.equal(r.active, false);
});

test('autoFinish never ends a wire on its own start hole', () => {
  const { r } = mk({ autoFinish: () => true });
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  assert.deepEqual(kinds(r.click('E3', 'front').events), ['ignored']);
  assert.equal(r.active, true);
});

test('preview shows the corner and the target without changing anything', () => {
  const { idx, r } = mk();
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  const pv = r.preview('H8');
  assert.equal(pv.length, 3);
  assert.equal(r.points.length, 1);
  assert.equal(pv[2].x, idx.byId('H8').x);
  assert.deepEqual(r.preview('nope'), []);
});

test('start while active replaces the wire in progress', () => {
  const { r } = mk();
  r.start({ holeId: 'E3', color: 'blue', gauge: 30, face: 'front' });
  r.click('E8', 'front');
  r.start({ holeId: 'F3', color: 'red', gauge: 30, face: 'front' });
  assert.equal(r.points.length, 1);
  assert.equal(r.color, 'red');
});
