import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, parseAddress, formatAddress } from '../../src/holes.js';
import { fixture, tiny } from './helpers.mjs';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

test('addresses round trip', () => {
  for (const a of ['A1', 'P26', 'Z1', 'a5', 'e92', 'K41']) {
    const p = parseAddress(a);
    assert.equal(formatAddress(p.row, p.col), a);
  }
});

test('bad addresses parse to null, never throw', () => {
  for (const a of ['', ' ', '26P', 'AA1', 'P0', 'P-1', 'P1.5', 'P', '1', null, undefined, 42, 'P 26'])
    assert.equal(parseAddress(a), null, String(a));
});

test('the real card: every hole is indexed and ids are unique', () => {
  const { board } = fixture();
  const idx = buildIndex(board);
  assert.equal(idx.holes.length, new Set(idx.holes.map(h => h.id)).size);
  assert.ok(idx.holes.length >= 2906 + 103);
  assert.equal(idx.byId('A1').kind, 'grid');
  assert.equal(idx.byId('J5.1').kind, 'pad');
  assert.equal(idx.byId('nope'), undefined);
});

test('at() finds a hole within tolerance and nothing outside it', () => {
  const { board } = fixture();
  const idx = buildIndex(board);
  const a1 = idx.byId('A1');
  assert.equal(idx.at(a1.x, a1.y).id, 'A1');
  assert.equal(idx.at(a1.x + 0.2, a1.y - 0.2).id, 'A1');
  assert.equal(idx.at(a1.x + 0.6, a1.y), null);
  assert.equal(idx.at(a1.x + 1.27, a1.y + 1.27), null);
  assert.equal(idx.at(-100, -100), null);
  assert.equal(idx.at(NaN, 5), null);
});

test('at() picks the nearest of two close holes', () => {
  const idx = buildIndex(tiny().board);
  const h = idx.byId('B3');
  assert.equal(idx.at(h.x + 0.1, h.y).id, 'B3');
});

test('a strip is one node; a grid hole is its own', () => {
  const idx = buildIndex(tiny().board);
  assert.equal(idx.nodeOf('RB1.1'), idx.nodeOf('RB1.20'));
  assert.notEqual(idx.nodeOf('A1'), idx.nodeOf('A2'));
  assert.equal(idx.nodeOf('A1'), 'A1');
  assert.equal(idx.stripNet(idx.nodeOf('RB1.7')), '+5V');
  assert.equal(idx.stripNet(idx.nodeOf('A1')), null);
});

test('rail holes for a net', () => {
  const idx = buildIndex(tiny().board);
  assert.equal(idx.railHoles('+5V').length, 20);
  assert.deepEqual(idx.railHoles('GND'), []);
});

test('fixed pads are holes of kind fixed; interface pads are kind pad and not duplicated', () => {
  const idx = buildIndex(tiny().board);
  assert.equal(idx.byId('U9.1').kind, 'fixed');
  assert.equal(idx.byId('J9.1').kind, 'pad');
  assert.equal(idx.holes.filter(h => h.id === 'J9.1').length, 1);
});

test('the real card has a rail hole for each rail net', () => {
  const idx = buildIndex(fixture().board);
  for (const net of ['+5V', 'GND', '+12V', '-12V', '+3.3V']) assert.ok(idx.railHoles(net).length > 0, net);
});

test('holes keep the board coordinates', () => {
  const { board } = fixture();
  const a1 = buildIndex(board).byId('A1');
  near(a1.x, 24.6, 1e-3);
  near(a1.y, 25.04, 1e-3);
});
