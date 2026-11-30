import test from 'node:test';
import assert from 'node:assert/strict';
import { physicalNets } from '../../src/connectivity.js';
import { circuit, ctx, placed, wireBetween, holePt, emptyState } from './circuit.mjs';

const nets = (p, st) => { const c = ctx(p, st); return physicalNets(c.project, c.index, c.state); };

test('an empty layout has the card\'s interface pads and nothing else', () => {
  const p = circuit();
  const n = nets(p);
  assert.ok(n.pinInfo.has('PROTO1.J9.1'));
  assert.equal(n.pinInfo.get('PROTO1.J9.1').net, 'SIG_A');
  assert.equal([...n.pinInfo.keys()].filter(k => !k.startsWith('PROTO1')).length, 0);
});

test('placed pins sit on the node of their hole, with their netlist net', () => {
  const p = circuit();
  const n = nets(p, placed(p, { U1: ['E3'] }));
  const pin1 = n.pinInfo.get('U1.1');
  assert.equal(pin1.holeId, 'E3');
  assert.equal(pin1.net, 'SIG_A');
  assert.equal(n.pinInfo.get('U1.2').holeId, 'F3');
  assert.notEqual(n.rootOf('E3'), n.rootOf('F3'));
});

test('a wire joins the holes at its two ends and only those', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'], U2: ['E10'] });
  st.wires = [wireBetween(p, 'w1', 'E3', 'E10')];
  const n = nets(p, st);
  assert.equal(n.rootOf('E3'), n.rootOf('E10'));
  assert.equal(n.rootOf(n.pinInfo.get('U1.1').holeId), n.rootOf(n.pinInfo.get('U2.1').holeId));
  assert.notEqual(n.rootOf('E3'), n.rootOf('E5'));
});

test('a wire passing over a hole does not connect to it; a wire\'s waypoint is not a terminal', () => {
  const p = circuit();
  const st = emptyState();
  st.wires = [wireBetween(p, 'w1', 'E3', 'E10')];
  const n = nets(p, st);
  assert.notEqual(n.rootOf('E6'), n.rootOf('E3'));
});

test('a face change keeps one hole: two wires meeting through a hole are one node', () => {
  const p = circuit();
  const st = emptyState();
  const a = holePt(p, 'E6');
  st.wires = [
    { id: 'f', gauge: 30, color: 'red', points: [holePt(p, 'E3'), a] },
    { id: 'b', gauge: 30, color: 'red', points: [holePt(p, 'E6', 'back'), holePt(p, 'E10', 'back')] },
  ];
  const n = nets(p, st);
  assert.equal(n.rootOf('E3'), n.rootOf('E10'));
});

test('a jumper joins its two holes', () => {
  const p = circuit();
  const st = emptyState();
  st.jumpers = [{ id: 'j1', from: 'E3', to: 'E6', bend: null, face: 'front' }];
  const n = nets(p, st);
  assert.equal(n.rootOf('E3'), n.rootOf('E6'));
});

test('every hole of a strip is one node with the rail\'s net', () => {
  const p = circuit();
  const n = nets(p);
  assert.equal(n.rootOf('RB1.2'), n.rootOf('RB1.9'));
  assert.notEqual(n.rootOf('RB1.2'), n.rootOf('RB2.12'));
  assert.deepEqual([...n.components.get(n.rootOf('RB1.2')).rails], ['+5V']);
});

test('a pin in a rail hole is on that rail', () => {
  const p = circuit();
  const n = nets(p, placed(p, { U3: ['RB2.12'] }));
  const comp = n.components.get(n.rootOf('RB2.12'));
  assert.ok(comp.pins.includes('U3.1'));
  assert.deepEqual([...comp.rails], ['GND']);
});

test('two strips joined by a wire are one component carrying both rails', () => {
  const p = circuit();
  const st = emptyState();
  st.wires = [wireBetween(p, 'w', 'RB1.2', 'RB2.12')];
  const comp = nets(p, st).components;
  const c = comp.get(nets(p, st).rootOf('RB1.2'));
  assert.deepEqual([...c.rails].sort(), ['+5V', 'GND']);
});

test('a pin with no hole under it floats and is not in any component', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'] });
  st.parts.U1.origin = { x: st.parts.U1.origin.x + 1.27, y: st.parts.U1.origin.y };
  const n = nets(p, st);
  assert.equal(n.pinInfo.get('U1.1').holeId, null);
  assert.equal(n.pinInfo.get('U1.1').node, null);
});

test('state naming parts or holes that do not exist does not throw', () => {
  const p = circuit();
  const st = { parts: { ZZ: { origin: { x: 1, y: 1 }, rot: 0 } }, wires: [{ id: 'x', gauge: 30, color: 'red', points: [{ x: 0, y: 0, face: 'front', holeId: 'nope' }, { x: 5, y: 0, face: 'front', holeId: 'nada' }] }], jumpers: [{ id: 'j', from: 'a', to: 'b', bend: null, face: 'front' }] };
  assert.doesNotThrow(() => nets(p, st));
});

test('deterministic: same state gives the same components', () => {
  const p = circuit();
  const st = placed(p, { U1: ['E3'], U2: ['E10'] });
  st.wires = [wireBetween(p, 'w1', 'E3', 'E10')];
  const a = nets(p, st), b = nets(p, st);
  assert.deepEqual([...a.components.keys()].sort(), [...b.components.keys()].sort());
});
