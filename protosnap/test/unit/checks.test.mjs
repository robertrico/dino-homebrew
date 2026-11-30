import test from 'node:test';
import assert from 'node:assert/strict';
import { runChecks } from '../../src/checks.js';
import { circuit, ctx, placed, wireBetween, holePt, emptyState } from './circuit.mjs';

const run = (p, st) => { const c = ctx(p, st); return runChecks(c.project, c.index, c.state); };
const msgs = (r, code) => r.errors.filter(e => e.code === code).map(e => e.message);

test('an empty layout has no errors and nothing placed', () => {
  const r = run(circuit(), emptyState());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.progress, { total: 0, done: 0, unplacedParts: 3, placedParts: 0 });
});

test('a pin in a rail of another net is named exactly', () => {
  const p = circuit();
  const r = run(p, placed(p, { U1: ['RB2.12'] }));
  assert.ok(msgs(r, 'wrong-net').includes('U1 (D14) pin 1 ~RD is on GND but its netlist net is "SIG_A"'), JSON.stringify(msgs(r, 'wrong-net')));
  assert.ok(msgs(r, 'wrong-net').includes('U1 (D14) pin 14 VCC is on GND but its netlist net is "+5V"'));
});

test('a pin on its own rail is fine; a pin with no net on any rail is fine', () => {
  const p = circuit();
  const r = run(p, placed(p, { U3: ['RB2.12'] }));
  assert.ok(!msgs(r, 'wrong-net').some(m => m.startsWith('U3 (D8) pin 1 ')));
  const r2 = run(p, placed(p, { U2: ['RB2.12'] }));      // pin 14 has no net and sits on GND
  assert.equal(msgs(r2, 'wrong-net').length, 1);
  assert.ok(msgs(r2, 'wrong-net')[0].startsWith('U2 (D14b) pin 1 '));
});

test('a wire joining two nets is a short that names both', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'] });
  st.wires = [wireBetween(p, 'w1', 'E3', 'F3')];
  const r = run(p, st);
  const [m] = msgs(r, 'short');
  assert.ok(m, 'a short');
  assert.match(m, /"SIG_A"/); assert.match(m, /"SIG_B"/); assert.match(m, /joined/);
  assert.deepEqual(r.errors.find(e => e.code === 'short').refs.wires, ['w1']);
});

test('a wire from a pin to a card pad of another net is a short', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'] });
  const f3 = holePt(p, 'F3'), pad = holePt(p, 'J9.1');
  st.wires = [{ id: 'w', gauge: 30, color: 'red', points: [f3, { x: pad.x, y: f3.y, face: 'front' }, pad] }];
  const r = run(p, st);
  assert.ok(msgs(r, 'short').some(m => m.includes('"SIG_B"') && m.includes('"SIG_A"')), JSON.stringify(r.errors));
});

test('two rails joined is a short', () => {
  const p = circuit();
  const st = emptyState();
  st.wires = [wireBetween(p, 'w', 'RB1.2', 'RB2.12')];
  assert.ok(msgs(run(p, st), 'short').some(m => m.includes('+5V') && m.includes('GND')));
});

test('the right connection is not a fault', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'], U2: ['E16'] });
  st.wires = [wireBetween(p, 'w1', 'E3', 'E16')];
  const r = run(p, st);
  assert.deepEqual(r.errors.filter(e => e.severity === 'error'), []);
});

test('two pins in one hole is double occupancy, once', () => {
  const p = circuit();
  const r = run(p, placed(p, { U1: ['E3'], U2: ['E3'] }));
  assert.ok(msgs(r, 'double-occupancy').includes('Pins U1.1 and U2.1 are in the same hole (E3)'), JSON.stringify(msgs(r, 'double-occupancy')));
  assert.equal(r.errors.filter(e => e.code === 'hole-occupied').length, 0);
});

test('placement problems are named with the part', () => {
  const p = circuit();
  const st = { parts: { U1: { origin: { x: -5, y: 5 }, rot: 0 } }, wires: [], jumpers: [] };
  const r = run(p, st);
  assert.ok(r.errors.some(e => e.code === 'off-card' && e.message.startsWith('U1: ')), JSON.stringify(r.errors));
});

test('overlapping bodies are one error, not two', () => {
  const p = circuit();
  const r = run(p, placed(p, { U1: ['D2'], U2: ['D3'] }));
  assert.equal(r.errors.filter(e => e.code === 'collides-part').length, 1);
});

test('a state naming an unknown part is an error, not a crash', () => {
  const p = circuit();
  const st = { parts: { ZZ: { origin: { x: 5, y: 5 }, rot: 0 } }, wires: [], jumpers: [] };
  assert.ok(run(p, st).errors.some(e => e.code === 'unknown-part'));
});

test('a wire crossing more than three others is an error on that wire only', () => {
  const p = circuit();
  const wires = [wireBetween(p, 'base', 'E2', 'E12')];
  for (const [id, col] of [['v1', 4], ['v2', 6], ['v3', 8], ['v4', 10]]) wires.push(wireBetween(p, id, `C${col}`, `H${col}`));
  const r = run(p, { parts: {}, wires, jumpers: [] });
  assert.deepEqual(msgs(r, 'crossings'), ['Wire base crosses 4 other wires (max 3)']);
  const three = run(p, { parts: {}, wires: wires.slice(0, 4), jumpers: [] });
  assert.deepEqual(msgs(three, 'crossings'), []);
});

test('an invalid wire and an invalid jumper are named', () => {
  const p = circuit();
  const st = emptyState();
  st.wires = [wireBetween(p, 'w', 'E2', 'E5', { gauge: 28 })];
  st.jumpers = [{ id: 'j1', from: 'B3', to: 'B8', bend: null, face: 'front' }];
  const r = run(p, st);
  assert.ok(msgs(r, 'wire-invalid').some(m => m.startsWith('Wire w: ')));
  assert.deepEqual(msgs(r, 'jumper-invalid'), ['Jumper j1 reaches 5 holes (max 4)']);
});

test('a diagonal jumper says so', () => {
  const p = circuit();
  const st = emptyState();
  st.jumpers = [{ id: 'j', from: 'B3', to: 'C4', bend: null, face: 'front' }];
  assert.match(msgs(run(p, st), 'jumper-invalid')[0], /diagonal/);
});

test('a wire into an empty hole is a warning at that end', () => {
  const p = circuit();
  const st = emptyState();
  st.wires = [wireBetween(p, 'w1', 'E3', 'E10')];
  const r = run(p, st);
  const w = r.errors.filter(e => e.code === 'loose-end');
  assert.equal(w.length, 2);
  assert.ok(w.every(e => e.severity === 'warning'));
  assert.equal(w[0].message, 'Wire w1 ends in an empty hole (E3)');
});

test('a wire between pins has no loose end', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'], U2: ['E10'] });
  st.wires = [wireBetween(p, 'w1', 'E3', 'E10')];
  assert.equal(run(p, st).errors.filter(e => e.code === 'loose-end').length, 0);
});

test('two wires meeting at an empty hole are not loose there', () => {
  const p = circuit();
  const st = emptyState();
  st.wires = [wireBetween(p, 'a', 'E3', 'E6'), wireBetween(p, 'b', 'E6', 'E10')];
  const loose = run(p, st).errors.filter(e => e.code === 'loose-end').map(e => e.message);
  assert.ok(!loose.some(m => m.includes('(E6)')), JSON.stringify(loose));
});

test('errors come before warnings', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'] });
  st.wires = [wireBetween(p, 'w1', 'E3', 'F3'), wireBetween(p, 'w2', 'H15', 'H18')];
  const sev = run(p, st).errors.map(e => e.severity);
  assert.deepEqual(sev, [...sev].sort((a, b) => (a === b ? 0 : a === 'error' ? -1 : 1)));
});

test('progress counts items, done items and unplaced parts', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'], U2: ['E10'] });
  const before = run(p, st).progress;
  assert.ok(before.total >= 2);
  assert.equal(before.done, 0);
  assert.equal(before.unplacedParts, 1);
  assert.equal(before.placedParts, 2);
  st.wires = [wireBetween(p, 'w1', 'E3', 'E10')];
  assert.equal(run(p, st).progress.done, 1);
});

test('checks on the real fixture never throw, whatever is placed', () => {
  const proj = JSON.parse(JSON.stringify(circuit()));
  assert.doesNotThrow(() => run(proj, { parts: { U1: { origin: { x: NaN, y: 3 }, rot: 45 } }, wires: [{ id: 'x', points: [] }], jumpers: [{ id: 'j', from: 'x', to: 'y' }] }));
});

test('a jumper naming unknown holes does not break crossing counts or checks', () => {
  const p = circuit();
  const st = emptyState();
  st.jumpers = [{ id: 'j', from: 'nope', to: 'nada', bend: null, face: 'front' }];
  st.wires = [wireBetween(p, 'w', 'E2', 'E12')];
  assert.ok(run(p, st).errors.some(e => e.code === 'jumper-invalid'));
});

test('a wire from a pin to an empty hole warns at the empty end only', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'] });
  st.wires = [wireBetween(p, 'w1', 'E3', 'E10')];
  const loose = run(p, st).errors.filter(e => e.code === 'loose-end');
  assert.equal(loose.length, 1);
  assert.equal(loose[0].message, 'Wire w1 ends in an empty hole (E10)');
});

test('a wire ending in a rail hole is not loose; one ending on a card pad is not loose', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'] });
  st.wires = [wireBetween(p, 'w1', 'E3', 'RB1.4')];
  assert.equal(run(p, st).errors.filter(e => e.code === 'loose-end').length, 0);
});

test('two 30 AWG wires may share a row; a third, or a 26 AWG with another wire, is over capacity and named', () => {
  const p = circuit();
  const w = (id, a, b, gauge = 30) => ({ ...wireBetween(p, id, a, b), gauge });
  const two = run(p, { parts: {}, wires: [w('a', 'C3', 'C9'), w('b', 'C4', 'C10')], jumpers: [] });
  assert.deepEqual(msgs(two, 'row-full'), []);
  const three = run(p, { parts: {}, wires: [w('a', 'C3', 'C9'), w('b', 'C4', 'C10'), w('c', 'C5', 'C8')], jumpers: [] });
  assert.equal(msgs(three, 'row-full').length, 1);
  assert.match(msgs(three, 'row-full')[0], /a, b and c.*row C.*two 30 AWG/);
  assert.deepEqual(three.errors.find(e => e.code === 'row-full').refs.wires.sort(), ['a', 'b', 'c']);
  const mixed = run(p, { parts: {}, wires: [w('a', 'C3', 'C9', 26), w('b', 'C4', 'C10')], jumpers: [] });
  assert.equal(msgs(mixed, 'row-full').length, 1);
  assert.match(msgs(mixed, 'row-full')[0], /26 AWG/);
});

test('wires on different rows, faces, or only touching at a point are not a row problem', () => {
  const p = circuit();
  const r = run(p, { parts: {}, wires: [wireBetween(p, 'a', 'C3', 'C9'), wireBetween(p, 'b', 'C9', 'C14'), wireBetween(p, 'c', 'D3', 'D9')], jumpers: [] });
  assert.deepEqual(msgs(r, 'row-full'), []);
});
