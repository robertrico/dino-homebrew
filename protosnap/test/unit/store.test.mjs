import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, hashProject } from '../../src/store.js';
import { circuit, origin, holePt } from './circuit.mjs';

const wire = (p, id, a, b) => ({ ...(id ? { id } : {}), gauge: 30, color: 'blue', points: [holePt(p, a), holePt(p, b)] });

test('place, undo, redo, and a new action clears redo', () => {
  const p = circuit();
  const s = createStore(p);
  assert.deepEqual(s.dispatch({ type: 'placePart', ref: 'U1', origin: origin(p, 'U1', 'E3'), rot: 0 }), { ok: true });
  assert.ok(s.state.parts.U1);
  assert.equal(s.canUndo(), true); assert.equal(s.canRedo(), false);
  assert.equal(s.undo(), true);
  assert.equal(s.state.parts.U1, undefined);
  assert.equal(s.canRedo(), true);
  assert.equal(s.redo(), true);
  assert.ok(s.state.parts.U1);
  s.undo();
  s.dispatch({ type: 'placePart', ref: 'U2', origin: origin(p, 'U2', 'E10'), rot: 0 });
  assert.equal(s.canRedo(), false);
});

test('undo and redo on an empty history are quiet no-ops', () => {
  const s = createStore(circuit());
  assert.equal(s.undo(), false);
  assert.equal(s.redo(), false);
});

test('bad actions are refused with a reason and change nothing', () => {
  const p = circuit();
  const s = createStore(p);
  const before = JSON.stringify(s.state);
  for (const a of [
    { type: 'placePart', ref: 'U99', origin: { x: 5, y: 5 }, rot: 0 },
    { type: 'placePart', ref: 'U1', origin: { x: NaN, y: 5 }, rot: 0 },
    { type: 'placePart', ref: 'U1', origin: { x: 5, y: 5 }, rot: 45 },
    { type: 'placePart', ref: 'U1', origin: null, rot: 0 },
    { type: 'movePart', ref: 'U1', origin: { x: 5, y: 5 } },
    { type: 'rotatePart', ref: 'U1', rot: 90 },
    { type: 'removePart', ref: 'U1' },
    { type: 'removeWire', id: 'nope' },
    { type: 'removeJumper', id: 'nope' },
    { type: 'addWire', wire: null },
    { type: 'addWire', wire: { id: 'x', points: 'no' } },
    { type: 'addJumper', jumper: { id: 'j' } },
    { type: 'nope' }, null, undefined, 42, {},
  ]) {
    const r = s.dispatch(a);
    assert.equal(r.ok, false, JSON.stringify(a));
    assert.ok(r.error, JSON.stringify(a));
  }
  assert.equal(JSON.stringify(s.state), before);
  assert.equal(s.canUndo(), false);
});

test('placing an already placed part moves it; rotate and remove work', () => {
  const p = circuit();
  const s = createStore(p);
  s.dispatch({ type: 'placePart', ref: 'U1', origin: { x: 10, y: 10 }, rot: 0 });
  assert.equal(s.dispatch({ type: 'placePart', ref: 'U1', origin: { x: 20, y: 10 }, rot: 90 }).ok, true);
  assert.deepEqual(s.state.parts.U1, { origin: { x: 20, y: 10 }, rot: 90 });
  assert.equal(s.dispatch({ type: 'movePart', ref: 'U1', origin: { x: 30, y: 10 } }).ok, true);
  assert.equal(s.dispatch({ type: 'rotatePart', ref: 'U1', rot: 180 }).ok, true);
  assert.deepEqual(s.state.parts.U1, { origin: { x: 30, y: 10 }, rot: 180 });
  assert.equal(s.dispatch({ type: 'removePart', ref: 'U1' }).ok, true);
  assert.equal(s.state.parts.U1, undefined);
});

test('wire ids are assigned, unique and never reused', () => {
  const p = circuit();
  const s = createStore(p);
  s.dispatch({ type: 'addWire', wire: wire(p, null, 'E2', 'E5') });
  s.dispatch({ type: 'addWire', wire: wire(p, null, 'F2', 'F5') });
  assert.deepEqual(s.state.wires.map(w => w.id), ['w1', 'w2']);
  s.dispatch({ type: 'removeWire', id: 'w1' });
  s.dispatch({ type: 'addWire', wire: wire(p, null, 'G2', 'G5') });
  assert.deepEqual(s.state.wires.map(w => w.id), ['w2', 'w3']);
  assert.equal(s.dispatch({ type: 'addWire', wire: wire(p, 'w2', 'H2', 'H5') }).ok, false);
});

test('jumpers add and remove', () => {
  const s = createStore(circuit());
  assert.equal(s.dispatch({ type: 'addJumper', jumper: { from: 'E3', to: 'E6', bend: null, face: 'front' } }).ok, true);
  assert.equal(s.state.jumpers[0].id, 'j1');
  assert.equal(s.dispatch({ type: 'removeJumper', id: 'j1' }).ok, true);
  assert.deepEqual(s.state.jumpers, []);
});

test('subscribers hear every change once, undo included, failures never', () => {
  const s = createStore(circuit());
  let n = 0;
  const off = s.subscribe(() => { n++; });
  s.dispatch({ type: 'placePart', ref: 'U1', origin: { x: 10, y: 10 }, rot: 0 });
  s.dispatch({ type: 'nope' });
  s.undo();
  s.redo();
  assert.equal(n, 3);
  off();
  s.undo();
  assert.equal(n, 3);
});

test('the state handed out is a copy', () => {
  const s = createStore(circuit());
  s.dispatch({ type: 'placePart', ref: 'U1', origin: { x: 10, y: 10 }, rot: 0 });
  s.state.parts.U1.origin.x = 999;
  s.state.parts.ZZ = {};
  assert.equal(s.state.parts.U1.origin.x, 10);
  assert.equal(s.state.parts.ZZ, undefined);
});

test('serialize and reload give the same layout', () => {
  const p = circuit();
  const s = createStore(p);
  s.dispatch({ type: 'placePart', ref: 'U1', origin: origin(p, 'U1', 'E3'), rot: 0 });
  s.dispatch({ type: 'addWire', wire: wire(p, null, 'E3', 'E10') });
  s.dispatch({ type: 'addJumper', jumper: { from: 'E3', to: 'E6', bend: null, face: 'front' } });
  const saved = JSON.parse(JSON.stringify(s.serialize()));
  assert.equal(saved.version, 1);
  const t = createStore(p, saved);
  assert.deepEqual(t.state, s.state);
  assert.equal(t.netlistChanged, false);
  assert.deepEqual(t.stale, { parts: [], wires: [], jumpers: [] });
  s.dispatch({ type: 'addWire', wire: wire(p, null, 'F2', 'F5') });
  t.dispatch({ type: 'addWire', wire: wire(p, null, 'F2', 'F5') });
  assert.deepEqual(t.state.wires.map(w => w.id), s.state.wires.map(w => w.id));
});

test('the hash follows the netlist and ignores the board', () => {
  const a = circuit(), b = circuit();
  assert.equal(hashProject(a), hashProject(b));
  b.guest.parts[0].pins[0].net = 'OTHER';
  assert.notEqual(hashProject(a), hashProject(b));
  const c = circuit();
  c.board.outline = [[0, 0], [1, 0], [1, 1]];
  assert.equal(hashProject(a), hashProject(c));
});

test('a saved layout against a changed netlist is flagged, never dropped', () => {
  const p = circuit();
  const s = createStore(p);
  s.dispatch({ type: 'placePart', ref: 'U1', origin: origin(p, 'U1', 'E3'), rot: 0 });
  s.dispatch({ type: 'addWire', wire: wire(p, null, 'E3', 'E10') });
  const saved = JSON.parse(JSON.stringify(s.serialize()));
  saved.parts.U99 = { origin: { x: 1, y: 1 }, rot: 0 };
  saved.wires.push({ id: 'w9', gauge: 30, color: 'red', points: [{ x: 1, y: 1, face: 'front', holeId: 'gone' }, { x: 5, y: 1, face: 'front', holeId: 'E3' }] });
  const q = circuit();
  q.guest.parts[0].pins[0].net = 'RENAMED';
  const t = createStore(q, saved);
  assert.equal(t.netlistChanged, true);
  assert.deepEqual(t.stale.parts, ['U99']);
  assert.deepEqual(t.stale.wires, ['w9']);
  assert.ok(t.state.parts.U99);
  assert.ok(t.state.wires.some(w => w.id === 'w9'));
  assert.ok(t.state.parts.U1);
  const again = createStore(q, JSON.parse(JSON.stringify(t.serialize())));
  assert.ok(again.state.parts.U99);
  assert.ok(again.state.wires.some(w => w.id === 'w9'));
});

test('a layout with a part the netlist no longer has still loads and still undoes', () => {
  const p = circuit();
  const t = createStore(p, { version: 1, netlistHash: 'x', parts: { U99: { origin: { x: 1, y: 1 }, rot: 0 } }, wires: [], jumpers: [] });
  assert.deepEqual(t.stale.parts, ['U99']);
  assert.equal(t.dispatch({ type: 'removePart', ref: 'U99' }).ok, true);
  assert.equal(t.undo(), true);
  assert.ok(t.state.parts.U99);
});

test('an unsupported or broken saved layout is a clear error', () => {
  const p = circuit();
  assert.throws(() => createStore(p, { version: 2, parts: {}, wires: [], jumpers: [] }), /version/);
  assert.throws(() => createStore(p, 'nope'), TypeError);
  assert.throws(() => createStore(p, { version: 1, parts: [], wires: 'x', jumpers: [] }), TypeError);
});

test('missing arrays in a saved layout default to empty', () => {
  const t = createStore(circuit(), { version: 1, netlistHash: hashProject(circuit()) });
  assert.deepEqual(t.state, { parts: {}, wires: [], jumpers: [] });
});

test('a long session keeps a bounded history', () => {
  const s = createStore(circuit());
  for (let i = 0; i < 400; i++) s.dispatch({ type: 'placePart', ref: 'U1', origin: { x: 10 + i, y: 10 }, rot: 0 });
  let undone = 0;
  while (s.undo()) undone++;
  assert.ok(undone <= 200 && undone >= 100, String(undone));
});

test('a layout saved without a netlist hash is not reported as a changed netlist', () => {
  const p = circuit();
  const t = createStore(p, { version: 1, parts: {}, wires: [], jumpers: [] });
  assert.equal(t.netlistChanged, false);
  const u = createStore(p, { version: 1, netlistHash: 'something-else', parts: {}, wires: [], jumpers: [] });
  assert.equal(u.netlistChanged, true);
});

test('currentStale lists parts the netlist dropped and wires/jumpers with an end off the card; removeStale takes out exactly those, as one undo step', async () => {
  const { tiny } = await import('./helpers.mjs');
  const proj = tiny();
  const saved = {
    version: 1, parts: { U1: { origin: { x: 20, y: 20 }, rot: 0 }, GONE: { origin: { x: 30, y: 20 }, rot: 0 } },
    wires: [
      { id: 'w1', gauge: 30, color: 'red', points: [{ x: 7.54, y: 7.54, face: 'front', holeId: 'A2' }, { x: 15.16, y: 7.54, face: 'front', holeId: 'A5' }] },
      { id: 'w2', gauge: 30, color: 'red', points: [{ x: 7.54, y: 7.54, face: 'front', holeId: 'A2' }, { x: 1, y: 1, face: 'front', holeId: 'NOPE' }] },
    ],
    jumpers: [{ id: 'j1', from: 'A2', to: 'A4', bend: null, face: 'front' }, { id: 'j2', from: 'A2', to: 'NOPE', bend: null, face: 'front' }],
  };
  const st = createStore(proj, saved);
  assert.deepEqual(st.currentStale(), { parts: ['GONE'], wires: ['w2'], jumpers: ['j2'] });
  assert.ok(st.dispatch({ type: 'removeStale' }).ok);
  assert.deepEqual(Object.keys(st.state.parts), ['U1']);
  assert.deepEqual(st.state.wires.map(w => w.id), ['w1']);
  assert.deepEqual(st.state.jumpers.map(j => j.id), ['j1']);
  assert.deepEqual(st.currentStale(), { parts: [], wires: [], jumpers: [] });
  st.undo();
  assert.equal(Object.keys(st.state.parts).length, 2);
  assert.equal(st.state.wires.length, 2);
  assert.equal(st.state.jumpers.length, 2);
});

test('removeStale with nothing stale is refused rather than adding an empty undo step', async () => {
  const { tiny } = await import('./helpers.mjs');
  const st = createStore(tiny());
  assert.equal(st.dispatch({ type: 'removeStale' }).ok, false);
});

test('reset swaps in another layout: state replaced, undo history cleared, ids continue, subscribers told', async () => {
  const { tiny } = await import('./helpers.mjs');
  const st = createStore(tiny());
  st.dispatch({ type: 'placePart', ref: 'U1', origin: { x: 10, y: 10 }, rot: 0 });
  let told = 0;
  st.subscribe(() => told++);
  const other = { version: 1, layoutName: 'B', parts: { U2: { origin: { x: 30, y: 12 }, rot: 90 } },
    wires: [{ id: 'w7', gauge: 30, color: 'red', points: [{ x: 7.54, y: 7.54, face: 'front', holeId: 'A2' }, { x: 15.16, y: 7.54, face: 'front', holeId: 'A5' }] }], jumpers: [] };
  st.reset(other);
  assert.deepEqual(Object.keys(st.state.parts), ['U2']);
  assert.equal(st.canUndo(), false);
  assert.equal(st.canRedo(), false);
  assert.equal(st.layoutName, 'B');
  assert.ok(told >= 1);
  st.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'blue', points: other.wires[0].points } });
  assert.deepEqual(st.state.wires.map(w => w.id), ['w7', 'w8']);
});

test('reset(null) is a blank layout; a bad layout throws and leaves the current one alone', async () => {
  const { tiny } = await import('./helpers.mjs');
  const st = createStore(tiny());
  st.dispatch({ type: 'placePart', ref: 'U1', origin: { x: 10, y: 10 }, rot: 0 });
  assert.throws(() => st.reset([1, 2]), TypeError);
  assert.throws(() => st.reset({ version: 99 }), /version/);
  assert.deepEqual(Object.keys(st.state.parts), ['U1']);
  assert.equal(st.canUndo(), true);
  st.reset(null, 'Fresh');
  assert.deepEqual(st.state, { parts: {}, wires: [], jumpers: [] });
  assert.equal(st.layoutName, 'Fresh');
});

test('reset recomputes what is stale and the netlist-changed flag; serialize carries the layout name', async () => {
  const { tiny } = await import('./helpers.mjs');
  const st = createStore(tiny());
  st.reset({ version: 1, netlistHash: 'old', parts: { GONE: { origin: { x: 1, y: 1 }, rot: 0 } }, wires: [], jumpers: [] });
  assert.deepEqual(st.currentStale().parts, ['GONE']);
  assert.deepEqual(st.stale.parts, ['GONE']);
  assert.equal(st.netlistChanged, true);
  st.reset(null, 'Named');
  assert.deepEqual(st.stale.parts, []);
  assert.equal(st.netlistChanged, false);
  assert.equal(st.serialize().layoutName, 'Named');
  const plain = createStore(tiny());
  assert.equal('layoutName' in plain.serialize(), false);
});
