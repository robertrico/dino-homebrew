import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../../src/holes.js';
import { snapPart } from '../../src/snap.js';
import { circuit, ctx, placed, origin } from './circuit.mjs';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

test('nearest() finds the closest hole within reach and null beyond it', () => {
  const idx = buildIndex(circuit().board);
  const h = idx.byId('E3');
  assert.equal(idx.nearest(h.x + 0.4, h.y - 0.3, 5).id, 'E3');
  assert.equal(idx.nearest(h.x + 1.0, h.y, 5).id, idx.at(h.x + 2.54, h.y, 0.3).id === 'E4' ? 'E3' : 'E3');
  assert.equal(idx.nearest(1000, 1000, 5), null);
  assert.equal(idx.nearest(NaN, 0, 5), null);
});

test('nearest() prefers the nearer of two holes and is deterministic on a tie', () => {
  const idx = buildIndex(circuit().board);
  const a = idx.byId('E3'), b = idx.byId('E4');
  assert.equal(idx.nearest(a.x + 0.6, a.y, 5).id, 'E3');
  assert.equal(idx.nearest(b.x - 0.6, b.y, 5).id, 'E4');
  const tie = idx.nearest((a.x + b.x) / 2, a.y, 5).id;
  assert.equal(tie, idx.nearest((a.x + b.x) / 2, a.y, 5).id);
});

test('a part snaps pin 1 to the hole nearest the pointer', () => {
  const p = circuit();
  const c = ctx(p);
  const h = c.index.byId('E3');
  const r = snapPart(c, 'U1', { x: h.x + 0.5, y: h.y + 0.5 }, 0);
  assert.equal(r.anchorHole.id, 'E3');
  const want = origin(p, 'U1', 'E3');
  near(r.origin.x, want.x); near(r.origin.y, want.y);
  assert.equal(r.result.ok, true, JSON.stringify(r.result.problems));
  assert.equal(r.rot, 0);
});

test('snapping respects rotation', () => {
  const p = circuit();
  const c = ctx(p);
  const h = c.index.byId('K5');
  const r = snapPart(c, 'U1', { x: h.x, y: h.y }, 90);
  near(r.origin.x, origin(p, 'U1', 'K5', 90).x);
  assert.equal(r.rot, 90);
});

test('snapping can anchor on another pad', () => {
  const p = circuit();
  const c = ctx(p);
  const h = c.index.byId('E10');
  const r = snapPart(c, 'U3', { x: h.x, y: h.y }, 0, '5');
  const want = origin(p, 'U3', 'E10', 0, '5');
  near(r.origin.x, want.x); near(r.origin.y, want.y);
});

test('an invalid spot is returned with its problems, not hidden', () => {
  const p = circuit();
  const c = ctx(p, placed(p, { U1: ['E3'] }));
  const h = c.index.byId('E3');
  const r = snapPart(c, 'U2', { x: h.x, y: h.y }, 0);
  assert.equal(r.result.ok, false);
  assert.ok(r.result.problems.some(q => q.code === 'hole-occupied'));
});

test('a pointer far from any hole still returns a position, marked invalid', () => {
  const p = circuit();
  const r = snapPart(ctx(p), 'U1', { x: 500, y: 500 }, 0);
  assert.equal(r.anchorHole, null);
  assert.equal(r.result.ok, false);
  assert.ok(Number.isFinite(r.origin.x));
});

test('a bad rotation or unknown part does not throw', () => {
  const p = circuit();
  assert.doesNotThrow(() => snapPart(ctx(p), 'U1', { x: 10, y: 10 }, 45));
  assert.doesNotThrow(() => snapPart(ctx(p), 'ZZ', { x: 10, y: 10 }, 0));
  assert.equal(snapPart(ctx(p), 'ZZ', { x: 10, y: 10 }, 0).result.ok, false);
});

test('a part with no pads snaps to the pointer itself', () => {
  const p = circuit();
  p.guest.parts.push({ ref: 'X1', value: 'box', footprint: 'EMPTY', pins: [] });
  p.footprints.EMPTY = { pads: [], court: [0, 0, 2.54, 2.54], kind: 'box', height: 5, warning: 'no pads' };
  const r = snapPart(ctx(p), 'X1', { x: 12, y: 12 }, 0);
  near(r.origin.x, 12); near(r.origin.y, 12);
});

test('the same part snapped over its own position is valid (moving it)', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'] });
  const c = ctx(p, st);
  const h = c.index.byId('E3');
  assert.equal(snapPart(c, 'U1', { x: h.x, y: h.y }, 0).result.ok, true);
});
