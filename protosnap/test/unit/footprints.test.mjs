import test from 'node:test';
import assert from 'node:assert/strict';
import { rotate, placePins, bodyBox, originForPin, normalizeRot } from '../../src/footprints.js';
import { dipSpec, fixture } from './helpers.mjs';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);
const pinOf = (pins, n) => pins.find(p => p.num === String(n));

test('rotation is clockwise on screen (y down)', () => {
  const r = rotate({ x: 10, y: 0 }, 90);
  near(r.x, 0); near(r.y, 10);
  const s = rotate({ x: 10, y: 0 }, 180);
  near(s.x, -10); near(s.y, 0);
  const t = rotate({ x: 10, y: 0 }, 270);
  near(t.x, 0); near(t.y, -10);
});

test('normalizeRot accepts multiples of 90 and wraps', () => {
  assert.equal(normalizeRot(0), 0);
  assert.equal(normalizeRot(450), 90);
  assert.equal(normalizeRot(-90), 270);
  assert.equal(normalizeRot(45), null);
  assert.equal(normalizeRot(NaN), null);
  assert.equal(normalizeRot('90'), null);
});

test('DIP-40 at rotation 0: pin 21 is across and 19 pitches down', () => {
  const spec = fixture().footprints['Package_DIP:DIP-40_W15.24mm'];
  const pins = placePins(spec, { x: 24.6, y: 25.04 }, 0);
  assert.equal(pins.length, 40);
  near(pinOf(pins, 1).x, 24.6); near(pinOf(pins, 1).y, 25.04);
  near(pinOf(pins, 21).x, 24.6 + 15.24); near(pinOf(pins, 21).y, 25.04 + 48.26);
});

test('DIP-40 at 90 and 270', () => {
  const spec = fixture().footprints['Package_DIP:DIP-40_W15.24mm'];
  const a = placePins(spec, { x: 100, y: 50 }, 90);
  near(pinOf(a, 21).x, 100 - 48.26); near(pinOf(a, 21).y, 50 + 15.24);
  const b = placePins(spec, { x: 100, y: 50 }, 270);
  near(pinOf(b, 21).x, 100 + 48.26); near(pinOf(b, 21).y, 50 - 15.24);
});

test('a bad rotation throws a clear error', () => {
  assert.throws(() => placePins(dipSpec(8), { x: 0, y: 0 }, 45), /rotation/);
});

test('bodyBox swaps extents at 90 and stays ordered', () => {
  const spec = dipSpec(14);
  const a = bodyBox(spec, { x: 10, y: 10 }, 0);
  const b = bodyBox(spec, { x: 10, y: 10 }, 90);
  near(a.x1 - a.x0, b.y1 - b.y0);
  near(a.y1 - a.y0, b.x1 - b.x0);
  for (const bx of [a, b]) assert.ok(bx.x0 < bx.x1 && bx.y0 < bx.y1);
});

test('originForPin puts the chosen pad on the hole, at every rotation', () => {
  const spec = fixture().footprints['Oscillator:Oscillator_DIP-8'];
  for (const rot of [0, 90, 180, 270]) {
    const hole = { x: 60.96, y: 40.64 };
    const o = originForPin(spec, '5', hole, rot);
    const pin = pinOf(placePins(spec, o, rot), 5);
    near(pin.x, hole.x, 1e-9); near(pin.y, hole.y, 1e-9);
  }
});

test('originForPin with an unknown pad throws', () => {
  assert.throws(() => originForPin(dipSpec(8), '99', { x: 0, y: 0 }, 0), /pad/);
});

test('a footprint with no pads places no pins and still has a box', () => {
  const spec = { pads: [], court: [0, 0, 2.54, 2.54], kind: 'box', height: 5, warning: 'x' };
  assert.deepEqual(placePins(spec, { x: 1, y: 1 }, 0), []);
  assert.equal(bodyBox(spec, { x: 1, y: 1 }, 0).x1, 1 + 2.54);
});
