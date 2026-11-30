import test from 'node:test';
import assert from 'node:assert/strict';
import { footprintIssues, partHealth } from '../../src/footprint_health.js';
import { dipSpec, P } from './helpers.mjs';

const part = (ref, footprint, nums) => ({ ref, value: 'x', footprint, pins: nums.map(n => ({ num: String(n), name: `P${n}`, net: null })) });
const codes = r => r.map(i => i.code);

test('a DIP footprint whose pads cover every pin the symbol uses is healthy', () => {
  assert.deepEqual(footprintIssues(part('U1', 'DIP14', [1, 2, 7, 14]), dipSpec(14), P), []);
  assert.deepEqual(footprintIssues(part('U2', 'DIP8', [1, 4, 5, 8]), dipSpec(8), P), []);
});

test('a pin the footprint has no pad for means the wrong footprint, and says which', () => {
  const r = footprintIssues(part('U3', 'DIP8', [1, 8, 14]), dipSpec(8), P);
  assert.deepEqual(codes(r), ['missing-pad']);
  assert.equal(r[0].severity, 'error');
  assert.match(r[0].message, /U3/);
  assert.match(r[0].message, /pin 14/);
  assert.match(r[0].message, /DIP8/);
  assert.match(r[0].message, /8 pads/);
});

test('several missing pins are listed once, not once per pin, and a long list is cut short', () => {
  const r = footprintIssues(part('U4', 'DIP8', [1, 9, 10, 11, 12, 13, 14, 15, 16]), dipSpec(8), P);
  assert.equal(r.length, 1);
  assert.match(r[0].message, /pins 9, 10, 11/);
  assert.match(r[0].message, /more/);
});

test('a footprint with no through-hole pads cannot go on perfboard', () => {
  const smd = { pads: [], court: [0, 0, 1, 1], kind: 'box', height: 1, warning: 'Resistor_SMD:R_0603 has no through-hole pads' };
  const r = footprintIssues(part('R1', 'R_0603', [1, 2]), smd, P);
  assert.equal(r[0].code, 'no-pads');
  assert.equal(r[0].severity, 'error');
  assert.match(r[0].message, /through-hole/);
  assert.equal(footprintIssues(part('R1', 'R_0603', [1, 2]), { pads: [], warning: null }, P)[0].code, 'no-pads');
});

test('a footprint the netlist names but the exporter could not read is reported', () => {
  const r = footprintIssues(part('U9', 'Nope:Missing', [1]), undefined, P);
  assert.deepEqual(codes(r), ['no-footprint']);
  assert.match(r[0].message, /Nope:Missing/);
});

test('pads off the 2.54 mm grid cannot all land in holes: error when far, warning when close', () => {
  const half = { pads: [{ num: '1', x: 0, y: 0 }, { num: '2', x: 0, y: 1.27 }, { num: '3', x: 0, y: 2.54 }] };        // 1.27 mm pitch (SOIC-like)
  const r = footprintIssues(part('U5', 'HALF', [1, 2, 3]), half, P);
  assert.equal(r.find(i => i.code === 'off-grid').severity, 'error');
  assert.match(r.find(i => i.code === 'off-grid').message, /1\.27/);
  const near = { pads: [{ num: '1', x: 0, y: 0 }, { num: '2', x: 0, y: 2.54 + 0.2 }] };
  assert.deepEqual(codes(footprintIssues(part('U6', 'NEAR', [1, 2]), near, P)), ['near-grid']);
  assert.equal(footprintIssues(part('U6', 'NEAR', [1, 2]), near, P)[0].severity, 'warning');
});

test('a 2.50 mm radial cap or a 5.08 mm axial are fine: close enough to the grid to seat', () => {
  const cap = { pads: [{ num: '1', x: 0, y: 0 }, { num: '2', x: 2.5, y: 0 }] };
  const axial = { pads: [{ num: '1', x: 0, y: 0 }, { num: '2', x: 10.16, y: 0 }] };
  assert.deepEqual(footprintIssues(part('C1', 'C_2.5', [1, 2]), cap, P), []);
  assert.deepEqual(footprintIssues(part('R2', 'AXIAL', [1, 2]), axial, P), []);
});

test('it never throws on odd input', () => {
  assert.doesNotThrow(() => footprintIssues({ ref: 'X', footprint: 'F', pins: [] }, { pads: [] }, P));
  assert.doesNotThrow(() => footprintIssues({ ref: 'X', footprint: 'F' }, { pads: [{ num: '1', x: NaN, y: 0 }] }, P));
  assert.doesNotThrow(() => footprintIssues(null, null, P));
});

test('partHealth maps each part ref to its issues and leaves healthy parts out', () => {
  const project = { board: { pitch: P }, footprints: { DIP14: dipSpec(14), DIP8: dipSpec(8) },
    guest: { parts: [part('U1', 'DIP14', [1, 14]), part('U2', 'DIP8', [1, 8, 12])] } };
  const h = partHealth(project);
  assert.equal(h.has('U1'), false);
  assert.deepEqual(codes(h.get('U2')), ['missing-pad']);
});
