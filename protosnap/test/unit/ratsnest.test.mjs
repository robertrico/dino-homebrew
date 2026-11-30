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

// a jumper pad on the card that the design straps to a rail (the Proto card's JP2.2 to GND): the card
// gives the pad its own net (W_DIR), the design wants it on GND, so a wire is owed
function withStrappedPad() {
  const p = circuit();
  p.board.pads.push({ id: 'JP9.2', ref: 'JP9', pin: '2', net: 'W_DIR', x: 60.5, y: 5.5 },
    { id: 'J9.3', ref: 'J9', pin: '3', net: 'GND', x: 63, y: 5.5 });          // this one is on GND already
  p.guest.proto.pads['JP9.2'] = 'GND';
  p.guest.proto.pads['J9.3'] = 'GND';
  return p;
}

test('a card pad strapped to a rail owes a wire to the nearest hole of that rail, with nothing placed', () => {
  const p = withStrappedPad();
  const list = items(p, emptyState()).filter(i => i.a.key === 'PROTO1.JP9.2' || i.b.key === 'PROTO1.JP9.2');
  assert.equal(list.length, 1);
  const [it] = list;
  assert.equal(it.net, 'GND');
  assert.equal(it.a.kind, 'pad');
  assert.equal(it.b.kind, 'rail');
  assert.equal(it.b.net, 'GND');
  assert.equal(it.a.holeId, 'JP9.2');                                          // the pad's own hole, so a ring can mark it
  assert.ok(it.lengthMm > 0);
});

test('that pad is done when a wire joins it to the rail, and not before', () => {
  const p = withStrappedPad();
  const c0 = ctx(p, emptyState());
  const it = todoItems(c0.project, c0.index, c0.state).find(i => i.a.key === 'PROTO1.JP9.2');
  assert.equal(isDone(it, physicalNets(c0.project, c0.index, c0.state), c0.index), false);
  const st = emptyState();
  st.wires = [wireBetween(p, 'w9', 'JP9.2', it.b.holeId)];
  const c1 = ctx(p, st);
  assert.equal(isDone(it, physicalNets(c1.project, c1.index, c1.state), c1.index), true);
});

test('a card pad already on its rail owes nothing', () => {
  const p = withStrappedPad();
  const list = items(p, emptyState());
  assert.equal(list.filter(i => i.a.key === 'PROTO1.J9.3' || i.b.key === 'PROTO1.J9.3').length, 0);
});
