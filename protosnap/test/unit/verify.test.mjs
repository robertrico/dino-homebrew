import test from 'node:test';
import assert from 'node:assert/strict';
import { verify, reportMarkdown } from '../../src/verify.js';
import { runChecks } from '../../src/checks.js';
import { physicalNets } from '../../src/connectivity.js';
import { circuit, ctx, placed, holePt, emptyState } from './circuit.mjs';

// a wire that runs along rows and columns: straight if the holes line up, else one L
const wireBetween = (p, id, a, b, extra = {}) => {
  const A = holePt(p, a), B = holePt(p, b);
  const points = (Math.abs(A.x - B.x) < 1e-6 || Math.abs(A.y - B.y) < 1e-6) ? [A, B] : [A, { x: A.x, y: B.y, face: 'front' }, B];
  return { id, gauge: 30, color: 'blue', points, ...extra };
};

// a small design with every kind of net: U2 and U3 placed, U1 dropped from the netlist
//   SIG_A: U2.1 and the card pad J9.1   SIG_C: U2.2 (alone)   GND: U3.1   +5V: U3.8
function design() {
  const p = circuit();
  p.guest.parts = p.guest.parts.filter(x => x.ref !== 'U1');
  return p;
}
const run = (p, st, opts) => { const c = ctx(p, st); return verify(c.project, c.index, c.state, opts); };
const holeOf = (p, st, key) => { const c = ctx(p, st); return physicalNets(c.project, c.index, c.state).pinInfo.get(key).holeId; };
const netStatus = (r, name) => r.nets.find(n => n.name === name)?.status;

function good() {
  const p = design();
  const st = placed(p, { U2: ['A6'], U3: ['E1'] });
  st.wires = [
    wireBetween(p, 'sa', holeOf(p, st, 'U2.1'), 'J9.1'),
    wireBetween(p, 'gnd', holeOf(p, st, 'U3.1'), 'RB2.12'),
    wireBetween(p, 'vcc', holeOf(p, st, 'U3.8'), 'RB1.5'),
  ];
  return { p, st };
}

test('a correctly wired design passes, and says why', () => {
  const { p, st } = good();
  const r = run(p, st);
  assert.equal(r.verdict, 'pass', JSON.stringify(r.blockers));
  assert.deepEqual(r.blockers, []);
  for (const n of ['SIG_A', 'GND', '+5V']) assert.equal(netStatus(r, n), 'ok', n);
  assert.equal(netStatus(r, 'SIG_C'), 'ok');                   // one pin: nothing to connect
  assert.equal(r.summary.unplaced, 0);
});

test('nothing placed fails with the unplaced parts named', () => {
  const r = run(design(), emptyState());
  assert.equal(r.verdict, 'fail');
  assert.deepEqual(r.unplaced.sort(), ['U2', 'U3']);
  assert.ok(r.blockers.some(b => b.code === 'unplaced'));
});

test('a missed wire is an open net that names the groups left apart', () => {
  const { p, st } = good();
  st.wires = st.wires.filter(w => w.id !== 'sa');
  const r = run(p, st);
  assert.equal(r.verdict, 'fail');
  assert.equal(netStatus(r, 'SIG_A'), 'open');
  const n = r.nets.find(x => x.name === 'SIG_A');
  assert.equal(n.groups.length, 2);
  assert.deepEqual(n.groups.map(g => g.join()).sort(), ['PROTO1.J9.1', 'U2.1']);
  assert.ok(r.blockers.some(b => b.code === 'open' && /SIG_A/.test(b.message)));
});

test('a power pin that never reaches its rail is open', () => {
  const { p, st } = good();
  st.wires = st.wires.filter(w => w.id !== 'vcc');
  const r = run(p, st);
  assert.equal(netStatus(r, '+5V'), 'open');
  assert.match(r.blockers.find(b => b.code === 'open').message, /\+5V.*U3\.8/);
});

test('a short joins two nets and names both and where', () => {
  const { p, st } = good();
  st.wires.push(wireBetween(p, 'oops', holeOf(p, st, 'U3.1'), holeOf(p, st, 'U2.2')));       // GND to SIG_C
  const r = run(p, st);
  assert.equal(r.verdict, 'fail');
  assert.equal(netStatus(r, 'GND'), 'short');
  assert.equal(netStatus(r, 'SIG_C'), 'short');
  const s = r.shorts.find(x => x.nets.includes('GND') && x.nets.includes('SIG_C'));
  assert.ok(s, JSON.stringify(r.shorts));
  assert.ok(s.pins.includes('U2.2') && s.pins.includes('U3.1'));
});

test('a pin wired to the wrong rail is a short between the rails', () => {
  const { p, st } = good();
  st.wires = st.wires.map(w => (w.id === 'vcc' ? wireBetween(p, 'vcc', holeOf(p, st, 'U3.8'), 'RB2.14') : w));   // +5V pin onto GND
  const r = run(p, st);
  assert.equal(r.verdict, 'fail');
  assert.ok(r.shorts.some(s => s.nets.includes('GND') && s.nets.includes('+5V')), JSON.stringify(r.shorts));
});

test('swapped nets: a wire landing on the neighbouring pin instead of the right one is caught as open AND short', () => {
  const { p, st } = good();
  // SIG_A goes to U2 pin 2 (SIG_C) instead of pin 1
  st.wires = st.wires.map(w => (w.id === 'sa' ? wireBetween(p, 'sa', holeOf(p, st, 'U2.2'), 'J9.1') : w));
  const r = run(p, st);
  assert.equal(r.verdict, 'fail');
  assert.equal(netStatus(r, 'SIG_A'), 'short');
  assert.ok(r.shorts.some(s => s.nets.includes('SIG_A') && s.nets.includes('SIG_C')));
  assert.ok(r.opens.some(o => o.net === 'SIG_A'));                       // and U2.1 is no longer connected to the pad
});

test('the verifier and the live checks agree on every planted fault', () => {
  const { p, st } = good();
  const faults = {
    open: s => ({ ...s, wires: s.wires.filter(w => w.id !== 'sa') }),
    short: s => ({ ...s, wires: [...s.wires, wireBetween(p, 'x', holeOf(p, s, 'U3.1'), holeOf(p, s, 'U2.2'))] }),
    rails: s => ({ ...s, wires: s.wires.map(w => (w.id === 'vcc' ? wireBetween(p, 'vcc', holeOf(p, s, 'U3.8'), 'RB2.14') : w)) }),
    none: s => s,
  };
  for (const [name, f] of Object.entries(faults)) {
    const s = f(st), c = ctx(p, s);
    const live = runChecks(c.project, c.index, c.state);
    const r = verify(c.project, c.index, c.state);
    const liveShort = live.errors.some(e => e.code === 'short' || e.code === 'wrong-net');      // a pin on a rail of another net is a short too
    assert.equal(r.shorts.length > 0, liveShort, `${name}: short`);
    const liveOpen = live.progress.done < live.progress.total;
    assert.equal(r.opens.length > 0, liveOpen, `${name}: open`);
    assert.equal(r.verdict === 'pass', !liveShort && !liveOpen, `${name}: verdict`);
  }
});

test('the beep list: every wire end to end by pin name, and what must not beep', () => {
  const { p, st } = good();
  const r = run(p, st);
  const sa = r.beep.mustBeep.find(b => b.wire === 'sa');
  assert.deepEqual([sa.a.label, sa.b.label].sort(), ['PROTO1 J9.1', 'U2 pin 1']);
  assert.ok(r.beep.mustBeep.find(b => b.wire === 'gnd'));
  assert.equal(r.beep.mustBeep.length, 3);
  const no = r.beep.mustNotBeep;
  assert.ok(no.some(x => /\+5V/.test(x.a.label + x.a.net) && /GND/.test(x.b.label + x.b.net)), JSON.stringify(no));
  assert.ok(no.some(x => x.a.net === 'SIG_A' && (x.b.net === 'GND' || x.b.net === '+5V')));
});

test('the cut list and the solder order: low wires first, longest-lift last', () => {
  const { p, st } = good();
  st.wires.push(wireBetween(p, 'over', 'D2', 'D20'));
  st.wires.push(wireBetween(p, 'cross', 'A12', 'H12'));      // crosses the long one
  const r = run(p, st);
  assert.deepEqual(r.cut.map(c => c.id).sort(), ['cross', 'gnd', 'over', 'sa', 'vcc']);
  for (const c of r.cut) assert.ok(c.lengthMm > 0 && c.gauge === 30);
  const order = r.order.map(o => o.id);
  assert.equal(order.length, 5);
  assert.ok(order.indexOf('over') < order.indexOf('cross') || order.indexOf('cross') < order.indexOf('over'));
  const lift = id => r.order.find(o => o.id === id).lift;
  assert.ok(lift('cross') >= lift('over'));
  for (let i = 1; i < r.order.length; i++) assert.ok(r.order[i].lift >= r.order[i - 1].lift, 'lowest lift first');
});

test('the fingerprint is stable, ignores key order, and changes with any edit', () => {
  const { p, st } = good();
  const a = run(p, st).fingerprint;
  assert.equal(a, run(p, JSON.parse(JSON.stringify(st))).fingerprint);
  const reordered = { jumpers: st.jumpers, wires: [...st.wires].reverse().reverse(), parts: Object.fromEntries(Object.entries(st.parts).reverse()) };
  assert.equal(a, run(p, reordered).fingerprint);
  const moved = JSON.parse(JSON.stringify(st));
  moved.wires[0].points[0].x += 0.01;
  assert.notEqual(a, run(p, moved).fingerprint);
  assert.notEqual(a, run(p, { ...st, wires: st.wires.slice(1) }).fingerprint);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{8}$/);
});

test('advisories: too many joints in one hole, a no-connect pin dragged onto a net, a loose end', () => {
  const { p, st } = good();
  const hole = holeOf(p, st, 'U2.1');
  for (const [id, to] of [['j1', 'G8'], ['j2', 'H8'], ['j3', 'I8']]) st.wires.push(wireBetween(p, id, hole, to));
  let r = run(p, st);
  assert.ok(r.advisories.some(a => a.code === 'hole-joints' && a.message.includes(hole)), JSON.stringify(r.advisories));
  const g = good();
  const nc = holeOf(g.p, g.st, 'U2.5');                       // pin 5 has no net
  g.st.wires.push(wireBetween(g.p, 'nc', nc, 'RB2.13'));
  r = run(g.p, g.st);
  assert.ok(r.advisories.some(a => a.code === 'nc-on-net' && /U2 pin 5/.test(a.message)), JSON.stringify(r.advisories));
});

test('markdown is a complete sign-off sheet', () => {
  const { p, st } = good();
  const r = run(p, st, { layoutName: 'main' });
  const md = reportMarkdown(r, { project: p, layoutName: 'main' });
  for (const s of ['# ', 'PASS', r.fingerprint, 'main', '## Nets', '## Beep', '## Cut list', 'SIG_A', 'U2 pin 1', '[ ]']) assert.ok(md.includes(s), s);
  const bad = reportMarkdown(run(p, emptyState()), { project: p, layoutName: 'x' });
  assert.ok(bad.includes('FAIL'));
});

test('never throws on odd layouts: unknown refs, wires on missing holes, empty arrays', () => {
  const p = design();
  const st = { parts: { ZZ: { origin: { x: 1, y: 1 }, rot: 0 }, U2: { origin: { x: Infinity, y: 0 }, rot: 0 } },
    wires: [{ id: 'w', gauge: 30, color: 'red', points: [{ x: 0, y: 0, face: 'front', holeId: 'NOPE' }, { x: 1, y: 1, face: 'front', holeId: 'NOPE2' }] }, { id: 'e', points: [] }],
    jumpers: [{ id: 'j', from: 'NOPE', to: 'A1' }] };
  const r = run(p, st);
  assert.equal(r.verdict, 'fail');
  assert.ok(Array.isArray(r.nets));
});

test('a wrong footprint is a blocker even for a part that is not placed yet, and a near-grid one is only advice', () => {
  const p = design();
  p.guest.parts.find(x => x.ref === 'U3').pins.push({ num: '14', name: 'X', net: null });          // DIP8 has no pin 14
  const r = run(p, emptyState());
  const b = r.blockers.find(x => x.code === 'missing-pad');
  assert.ok(b, JSON.stringify(r.blockers));
  assert.match(b.message, /U3.*pin 14/);
  const q = design();
  q.footprints.DIP14 = { ...q.footprints.DIP14, pads: q.footprints.DIP14.pads.map((pd, i) => (i === 3 ? { ...pd, y: pd.y + 0.18 } : pd)) };
  const r2 = run(q, emptyState());
  assert.ok(r2.advisories.some(a => a.code === 'near-grid'), JSON.stringify(r2.advisories));
  assert.ok(!r2.blockers.some(x => x.code === 'near-grid'));
});

test('the good design stays a pass with the footprint checks in', () => {
  const { p, st } = good();
  assert.equal(run(p, st).verdict, 'pass');
});
