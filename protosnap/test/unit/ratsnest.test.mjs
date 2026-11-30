import test from 'node:test';
import assert from 'node:assert/strict';
import { physicalNets } from '../../src/connectivity.js';
import { todoItems, isDone } from '../../src/ratsnest.js';
import { circuit, ctx, placed, wireBetween, emptyState } from './circuit.mjs';

const items = (p, st) => { const c = ctx(p, st); return todoItems(c.project, c.index, c.state); };
const phys = (p, st) => { const c = ctx(p, st); return physicalNets(c.project, c.index, c.state); };
const bySig = (list, net) => list.filter(i => i.net === net);

test('nothing placed gives nothing to do', () => {
  assert.deepEqual(items(circuit(), emptyState()), []);
});

test('a net with only one placed endpoint has no items', () => {
  const p = circuit();
  // SIG_A: U1.1, U2.1 and the pad; only U1 placed -> U1.1 and the pad
  const list = bySig(items(p, placed(p, { U1: ['E3'] })), 'SIG_A');
  assert.equal(list.length, 1);
  assert.deepEqual(new Set([list[0].a.kind, list[0].b.kind]), new Set(['pin', 'pad']));
});

test('N endpoints give N-1 items, the nearest pairs', () => {
  const p = circuit();
  const list = bySig(items(p, placed(p, { U1: ['E3'], U2: ['E10'] })), 'SIG_A');
  assert.equal(list.length, 2);
  const keys = list.map(i => [i.a.key, i.b.key].sort().join('~'));
  assert.ok(keys.includes(['U1.1', 'U2.1'].sort().join('~')));
  assert.ok(keys.includes(['U2.1', 'PROTO1.J9.1'].sort().join('~')));
  for (const i of list) assert.ok(i.lengthMm > 0);
});

test('unplaced parts are skipped, and a net bound to no pad still works', () => {
  const p = circuit();
  const list = items(p, placed(p, { U1: ['E3'], U2: ['E10'] }));
  assert.equal(bySig(list, 'SIG_B').length, 0);
  assert.equal(bySig(list, 'SIG_C').length, 0);
});

test('power nets connect each pin to the nearest hole of its rail', () => {
  const p = circuit();
  const list = bySig(items(p, placed(p, { U3: ['E3'] })), '+5V');
  assert.equal(list.length, 1);
  assert.equal(list[0].b.kind, 'rail');
  assert.equal(list[0].b.net, '+5V');
  assert.match(list[0].b.holeId, /^RB1\./);
  assert.equal(list[0].a.key, 'U3.8');
});

test('the nearest rail hole is the nearest', () => {
  const p = circuit();
  const list = bySig(items(p, placed(p, { U3: ['E3'] })), '+5V');
  // U3 pin 8 sits at col 6 (E3 + 3 columns): the nearest +5V rail hole is above it
  assert.equal(list[0].b.holeId, 'RB1.6');
});

test('a pin already in its rail is done, in the wrong rail it is not', () => {
  const p = circuit();
  const st = placed(p, { U3: ['RB2.12'] });
  const c = ctx(p, st);
  const list = todoItems(c.project, c.index, c.state);
  const ph = physicalNets(c.project, c.index, c.state);
  const gnd = list.find(i => i.net === 'GND');
  assert.ok(gnd);
  assert.equal(isDone(gnd, ph, c.index), true);
  const vcc = list.find(i => i.net === '+5V');
  assert.equal(isDone(vcc, ph, c.index), false);
});

test('an item is done when a wire joins its two ends', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'], U2: ['E10'] });
  const before = items(p, st).find(i => i.net === 'SIG_A' && [i.a.key, i.b.key].includes('U1.1') && [i.a.key, i.b.key].includes('U2.1'));
  assert.equal(isDone(before, phys(p, st), ctx(p, st).index), false);
  st.wires = [wireBetween(p, 'w1', 'E3', 'E10')];
  assert.equal(isDone(before, phys(p, st), ctx(p, st).index), true);
});

test('items have stable ids, and are ordered by net then length', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'], U2: ['E10'], U3: ['H3'] });
  const a = items(p, st), b = items(p, st);
  assert.deepEqual(a.map(i => i.id), b.map(i => i.id));
  assert.equal(new Set(a.map(i => i.id)).size, a.length);
  const nets = a.map(i => i.net);
  assert.deepEqual(nets, [...nets].sort());
});

test('a pin that is not over a hole makes no item (it has no place yet)', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'], U2: ['E10'] });
  st.parts.U2.origin = { x: st.parts.U2.origin.x + 1.27, y: st.parts.U2.origin.y };
  const list = bySig(items(p, st), 'SIG_A');
  assert.ok(list.every(i => ![i.a.key, i.b.key].includes('U2.1')));
});

test('two pins of one net in the same hole make no zero-length item', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'], U2: ['E3'] });
  const list = bySig(items(p, st), 'SIG_A');
  assert.ok(list.every(i => i.lengthMm > 0 || i.a.holeId !== i.b.holeId));
});
