import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../../src/holes.js';
import { originForPin } from '../../src/footprints.js';
import { validatePlacement } from '../../src/placement.js';
import { fixture, tiny } from './helpers.mjs';

const ctxOf = (project, parts = {}) => ({ project, index: buildIndex(project.board), state: { parts, wires: [], jumpers: [] } });
const codes = r => r.problems.map(p => p.code);
const place = (project, ref, holeId, rot, pad = '1') => {
  const idx = buildIndex(project.board);
  const part = project.guest.parts.find(p => p.ref === ref);
  return originForPin(project.footprints[part.footprint], pad, idx.byId(holeId), rot);
};

test('a DIP-14 fully on holes is ok', () => {
  const p = tiny();
  const r = validatePlacement(ctxOf(p), 'U1', place(p, 'U1', 'E3', 0), 0);
  assert.equal(r.ok, true, JSON.stringify(r.problems));
});

test('off the card is refused with the reason', () => {
  const p = tiny();
  const r = validatePlacement(ctxOf(p), 'U1', { x: -5, y: 5 }, 0);
  assert.equal(r.ok, false);
  assert.ok(codes(r).includes('off-card'));
  assert.match(r.problems.find(q => q.code === 'off-card').message, /pin|card/i);
});

test('pins between holes are refused', () => {
  const p = tiny();
  const o = place(p, 'U1', 'E3', 0);
  const r = validatePlacement(ctxOf(p), 'U1', { x: o.x + 1.27, y: o.y }, 0);
  assert.ok(codes(r).includes('no-hole'));
});

test('a hole already holding another part is occupied', () => {
  const p = tiny();
  const ctx = ctxOf(p, { U1: { origin: place(p, 'U1', 'E3', 0), rot: 0 } });
  const r = validatePlacement(ctx, 'U2', place(p, 'U2', 'E3', 0), 0);
  assert.ok(codes(r).includes('hole-occupied'));
});

test('re-validating a part against its own place is not a collision with itself', () => {
  const p = tiny();
  const o = place(p, 'U1', 'E3', 0);
  const r = validatePlacement(ctxOf(p, { U1: { origin: o, rot: 0 } }), 'U1', o, 0);
  assert.equal(r.ok, true, JSON.stringify(r.problems));
});

test('a pin on a fixed part pad is refused', () => {
  const p = tiny();
  const r = validatePlacement(ctxOf(p), 'U3', place(p, 'U3', 'J9.1', 0), 0);
  assert.ok(codes(r).includes('under-fixed'));
});

test('a body over a fixed part is refused even when every pin is on a free hole', () => {
  const p = tiny();
  // U9's courtyard is x 30..40, y 10..20 on the tiny board; a DIP-14 across it, pins on lattice holes
  const r = validatePlacement(ctxOf(p), 'U1', place(p, 'U1', 'E11', 0), 0);
  assert.ok(codes(r).includes('collides-fixed'), JSON.stringify(r.problems));
});

test('two bodies that overlap are refused, two that only touch are not', () => {
  const p = tiny();
  const u1 = { origin: place(p, 'U1', 'D2', 0), rot: 0 };
  const over = validatePlacement(ctxOf(p, { U1: u1 }), 'U2', place(p, 'U2', 'D3', 0), 0);
  assert.ok(codes(over).includes('collides-part'));
  const apart = validatePlacement(ctxOf(p, { U1: u1 }), 'U2', place(p, 'U2', 'D13', 0), 0);
  assert.ok(!codes(apart).includes('collides-part'), JSON.stringify(apart.problems));
});

test('a DIP straddling the rail row is allowed (the pins are what count)', () => {
  const p = tiny();
  const r = validatePlacement(ctxOf(p), 'U1', place(p, 'U1', 'B3', 0), 0);
  assert.equal(r.ok, true, JSON.stringify(r.problems));
});

test('a pin in a rail hole is a placement, not a placement error (the checks judge the net)', () => {
  const p = tiny();
  const r = validatePlacement(ctxOf(p), 'U3', place(p, 'U3', 'RB1.4', 0), 0);
  assert.ok(!codes(r).includes('no-hole'));
});

test('bad rotation, bad origin and unknown ref are named, not thrown', () => {
  const p = tiny();
  assert.ok(codes(validatePlacement(ctxOf(p), 'U1', { x: 10, y: 10 }, 45)).includes('bad-rotation'));
  assert.ok(codes(validatePlacement(ctxOf(p), 'U1', { x: NaN, y: 10 }, 0)).includes('bad-origin'));
  assert.ok(codes(validatePlacement(ctxOf(p), 'U1', null, 0)).includes('bad-origin'));
  assert.ok(codes(validatePlacement(ctxOf(p), 'U99', { x: 10, y: 10 }, 0)).includes('unknown-part'));
});

test('a part whose footprint has no pads is placeable as a box only on the card', () => {
  const p = tiny();
  p.guest.parts.push({ ref: 'X1', value: 'edge', footprint: 'EMPTY', pins: [] });
  p.footprints.EMPTY = { pads: [], court: [0, 0, 2.54, 2.54], kind: 'box', height: 5, warning: 'no pads' };
  const ok = validatePlacement(ctxOf(p), 'X1', { x: 10, y: 10 }, 0);
  assert.equal(ok.ok, true, JSON.stringify(ok.problems));
  const bad = validatePlacement(ctxOf(p), 'X1', { x: 70, y: 10 }, 0);
  assert.ok(codes(bad).includes('off-card'));
});

test('on the real card, a DIP-40 lying along a row is placeable on the free perfboard', () => {
  const proj = fixture();
  const idx = buildIndex(proj.board);
  const u103 = proj.guest.parts.find(p => p.ref === 'U103');
  const spec = proj.footprints[u103.footprint];
  const o = originForPin(spec, '1', idx.byId('O10'), 270);
  const r = validatePlacement({ project: proj, index: idx, state: { parts: {}, wires: [], jumpers: [] } }, 'U103', o, 270);
  assert.equal(r.ok, true, JSON.stringify(r.problems));
});

test('on the real card, a DIP-40 over the buffer block is refused', () => {
  const proj = fixture();
  const idx = buildIndex(proj.board);
  const u103 = proj.guest.parts.find(p => p.ref === 'U103');
  const spec = proj.footprints[u103.footprint];
  const u3 = proj.board.fixed.find(f => f.ref === 'U3');
  const o = { x: u3.x - 20, y: u3.y - 3 };
  const r = validatePlacement({ project: proj, index: idx, state: { parts: {}, wires: [], jumpers: [] } }, 'U103', o, 270);
  assert.equal(r.ok, false);
});
