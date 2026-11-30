import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../../src/holes.js';
import { GAUGES, COLORS, TAIL_MM, routeL, validateWire, wireLength, validateJumper, jumperPath, crossingCounts, liftLevels, wireLabelSpot, placeWireTags, TAG_W, TAG_H } from '../../src/wires.js';
import { tiny } from './helpers.mjs';

const idx = buildIndex(tiny().board);
const pt = (id, face = 'front') => { const h = idx.byId(id); return { x: h.x, y: h.y, face, holeId: id }; };
const wire = (id, ids, extra = {}) => ({ id, gauge: 30, color: 'blue', points: ids.map(i => (typeof i === 'string' ? pt(i) : i)), ...extra });
const codes = r => r.problems.map(p => p.code);

test('constants: two gauges, six colours, a 6 mm tail', () => {
  assert.deepEqual(Object.keys(GAUGES).map(Number).sort(), [26, 30]);
  assert.ok(GAUGES[26].dia > GAUGES[30].dia);
  assert.deepEqual(COLORS, ['red', 'black', 'blue', 'green', 'yellow', 'white']);
  assert.equal(TAIL_MM, 6);
});

test('routeL: straight stays two points; an L has the bend at the corner; flipping moves the corner', () => {
  assert.deepEqual(routeL({ x: 0, y: 0 }, { x: 5, y: 0 }), [{ x: 0, y: 0 }, { x: 5, y: 0 }]);
  assert.deepEqual(routeL({ x: 0, y: 0 }, { x: 5, y: 2 }), [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 2 }]);
  assert.deepEqual(routeL({ x: 0, y: 0 }, { x: 5, y: 2 }, true), [{ x: 0, y: 0 }, { x: 0, y: 2 }, { x: 5, y: 2 }]);
  assert.deepEqual(routeL({ x: 1, y: 1 }, { x: 1, y: 1 }), [{ x: 1, y: 1 }]);
});

test('wireLength: polyline plus both tails', () => {
  const w = wire('w1', ['B2', 'B6']);
  assert.ok(Math.abs(wireLength(w) - (4 * 2.54 + TAIL_MM)) < 1e-6);
  const l = wire('w2', [pt('B2'), { ...pt('B2'), x: pt('B6').x, holeId: undefined }, pt('E6')]);
  assert.ok(Math.abs(wireLength(l) - (4 * 2.54 + 3 * 2.54 + TAIL_MM)) < 1e-6);
});

test('wireLength throws on a wire that is not a wire', () => {
  assert.throws(() => wireLength({ id: 'x', gauge: 30, color: 'red', points: [pt('B2')] }), RangeError);
  assert.throws(() => wireLength(wire('z', ['B2', 'B2'])), RangeError);
});

test('a straight wire between two holes is valid', () => {
  const r = validateWire(idx, wire('w1', ['B2', 'B9']));
  assert.equal(r.ok, true, JSON.stringify(r.problems));
});

test('an L wire, and a wire that goes through to the back, are valid', () => {
  const corner = { x: pt('B9').x, y: pt('B2').y, face: 'front' };
  assert.equal(validateWire(idx, wire('l', [pt('B2'), corner, pt('E9')])).ok, true);
  const at = pt('B9');
  const through = [pt('B2'), at, { ...at, face: 'back' }, pt('E9', 'back')];
  // B9 -> E9 on the back is vertical; the face change is at B9 on a real hole
  assert.equal(validateWire(idx, wire('t', through)).ok, true, JSON.stringify(validateWire(idx, wire('t', through)).problems));
});

test('bad gauge, bad colour', () => {
  assert.ok(codes(validateWire(idx, wire('a', ['B2', 'B5'], { gauge: 28 }))).includes('bad-gauge'));
  assert.ok(codes(validateWire(idx, wire('a', ['B2', 'B5'], { color: 'purple' }))).includes('bad-color'));
});

test('too short, zero length, a loop, a non-point', () => {
  assert.ok(codes(validateWire(idx, wire('a', ['B2']))).includes('too-short'));
  assert.ok(codes(validateWire(idx, wire('a', ['B2', 'B2']))).some(c => c === 'zero-length' || c === 'loop'));
  assert.ok(codes(validateWire(idx, { id: 'a', gauge: 30, color: 'red', points: [pt('B2'), { x: NaN, y: 1, face: 'front', holeId: 'B3' }] })).includes('bad-point'));
  assert.ok(codes(validateWire(idx, wire('a', [pt('B2'), pt('B5'), pt('B2')]))).includes('loop'));
});

test('terminals must be holes, and must be where the hole is', () => {
  const nohole = { x: 1, y: 1, face: 'front' };
  assert.ok(codes(validateWire(idx, wire('a', [pt('B2'), nohole]))).includes('bad-terminal'));
  const wrong = { ...pt('B5'), x: pt('B5').x + 1 };
  assert.ok(codes(validateWire(idx, wire('a', [pt('B2'), wrong]))).includes('bad-terminal'));
  assert.ok(codes(validateWire(idx, wire('a', [pt('B2'), { ...pt('B5'), holeId: 'nope' }]))).includes('bad-terminal'));
});

test('a diagonal segment is refused', () => {
  const r = validateWire(idx, wire('a', ['B2', 'C3']));
  assert.ok(codes(r).includes('not-orthogonal'));
});

test('a face change away from a hole, or at two different places, is refused', () => {
  const a = pt('B2'), b = pt('B6');
  const bad = [a, { ...b, face: 'back', holeId: undefined, x: b.x + 0.7 }, { ...pt('E6'), face: 'back' }];
  assert.ok(codes(validateWire(idx, wire('a', bad))).some(c => c === 'bad-face-change' || c === 'not-orthogonal'));
  const jump = [a, { ...b, face: 'back' }];
  assert.ok(codes(validateWire(idx, wire('a', jump))).includes('bad-face-change'));
});

test('jumper: straight reach of 4 is ok, 5 is too far', () => {
  assert.equal(validateJumper(idx, 'B3', 'B7', null).ok, true);
  const far = validateJumper(idx, 'B3', 'B8', null);
  assert.equal(far.ok, false);
  assert.equal(far.problem, 'too-far');
  assert.equal(validateJumper(idx, 'B3', 'B7', null).reach, 4);
});

test('jumper: an L of 3+1 is ok, 3+2 is too far, a diagonal without a bend is refused', () => {
  assert.equal(validateJumper(idx, 'B3', 'E4', 'hv').ok, true);
  assert.equal(validateJumper(idx, 'B3', 'E4', 'hv').reach, 4);
  assert.equal(validateJumper(idx, 'B3', 'E5', 'hv').problem, 'too-far');
  assert.equal(validateJumper(idx, 'B3', 'C4', null).problem, 'diagonal');
});

test('jumper: vertical straight, same hole, unknown hole, bad bend', () => {
  assert.equal(validateJumper(idx, 'B3', 'F3', null).ok, true);
  assert.equal(validateJumper(idx, 'B3', 'B3', null).problem, 'zero-length');
  assert.equal(validateJumper(idx, 'B3', 'nope', null).problem, 'bad-terminal');
  assert.equal(validateJumper(idx, 'B3', 'C4', 'zz').problem, 'bad-bend');
});

test('jumper: rail hole to grid hole is fine', () => {
  assert.equal(validateJumper(idx, 'RB1.3', 'B3', null).ok, true);
});

test('jumperPath: straight is two points, L has the corner where the bend says', () => {
  const s = jumperPath(idx, { id: 'j', from: 'B3', to: 'B6', bend: null, face: 'front' });
  assert.equal(s.length, 2);
  const hv = jumperPath(idx, { id: 'j', from: 'B3', to: 'C4', bend: 'hv', face: 'front' });
  assert.equal(hv.length, 3);
  assert.equal(hv[1].y, idx.byId('B3').y);
  assert.equal(hv[1].x, idx.byId('C4').x);
  const vh = jumperPath(idx, { id: 'j', from: 'B3', to: 'C4', bend: 'vh', face: 'front' });
  assert.equal(vh[1].x, idx.byId('B3').x);
});

// crossings: row E is y of E, verticals run from row C to row H
const base = (to = 'E12') => wire('base', ['E2', to]);
const vert = (id, col, face = 'front') => wire(id, [pt(`C${col}`, face), pt(`H${col}`, face)]);

test('crossing a wire counts once on each side', () => {
  const m = crossingCounts(idx, [base(), vert('v1', 4)], []);
  assert.equal(m.get('base').count, 1);
  assert.equal(m.get('v1').count, 1);
  assert.deepEqual(m.get('base').with, ['v1']);
});

test('three crossings is the limit; the fourth is counted', () => {
  const three = crossingCounts(idx, [base(), vert('a', 4), vert('b', 6), vert('c', 8)], []);
  assert.equal(three.get('base').count, 3);
  const four = crossingCounts(idx, [base(), vert('a', 4), vert('b', 6), vert('c', 8), vert('d', 10)], []);
  assert.equal(four.get('base').count, 4);
});

test('wires on different faces do not cross', () => {
  const m = crossingCounts(idx, [base(), vert('v1', 4, 'back')], []);
  assert.equal(m.get('base').count, 0);
});

test('wires that only meet at a shared terminal do not cross', () => {
  const m = crossingCounts(idx, [wire('a', ['B2', 'B6']), wire('b', ['B6', 'B10'])], []);
  assert.equal(m.get('a').count, 0);
  const corner = crossingCounts(idx, [wire('a', ['B2', 'B6']), wire('b', ['B6', 'F6'])], []);
  assert.equal(corner.get('a').count, 0);
});

test('a wire ending on another wire\'s span is a crossing', () => {
  const m = crossingCounts(idx, [base(), wire('t', ['C6', 'E6'])], []);
  assert.equal(m.get('base').count, 1);
});

test('collinear overlap crosses, collinear end to end does not', () => {
  const over = crossingCounts(idx, [wire('a', ['E2', 'E8']), wire('b', ['E5', 'E11'])], []);
  assert.equal(over.get('a').count, 1);
  const abut = crossingCounts(idx, [wire('a', ['E2', 'E5']), wire('b', ['E5', 'E9'])], []);
  assert.equal(abut.get('a').count, 0);
});

test('the same wire crossing another twice is one crossing partner', () => {
  const u = wire('u', [pt('C4'), pt('C8'), pt('H8')]);
  const m = crossingCounts(idx, [wire('a', ['E2', 'E12']), u], []);
  assert.equal(m.get('a').count, 1);
});

test('a jumper crossing a wire counts for both', () => {
  const j = { id: 'j1', from: 'C4', to: 'F4', bend: null, face: 'front' };
  const m = crossingCounts(idx, [base()], [j]);
  assert.equal(m.get('base').count, 1);
  assert.equal(m.get('j1').count, 1);
});

test('a face change is not a segment, and a one-point or empty wire does not crash the count', () => {
  const at = pt('E6');
  const through = wire('t', [pt('B6'), at, { ...at, face: 'back' }, pt('H6', 'back')]);
  const m = crossingCounts(idx, [base(), through, { id: 'z', gauge: 30, color: 'red', points: [] }], []);
  assert.equal(m.get('base').count, 1);
  assert.equal(m.get('z').count, 0);
});

test('liftLevels: independent wires are level 0; a crossing wire is lifted above the earlier one', () => {
  const l = liftLevels(idx, [base(), vert('v1', 4), wire('far', ['K2', 'K6'])], []);
  assert.equal(l.get('base'), 0);
  assert.equal(l.get('v1'), 1);
  assert.equal(l.get('far'), 0);
});

test('liftLevels: a third wire crossing both is above both', () => {
  const l = liftLevels(idx, [base(), wire('h2', ['F2', 'F12']), vert('v', 4)], []);
  assert.equal(l.get('v'), 1);
  const l2 = liftLevels(idx, [vert('v', 4), base(), wire('h2', ['F2', 'F12'])], []);
  assert.ok(l2.get('base') >= 1 && l2.get('h2') >= 1);
});

import { laneMap, rowCapacity } from '../../src/wires.js';
const lw = (id, a, b, gauge = 30, face = 'front') => ({ id, gauge, color: 'blue', points: [pt(a, face), pt(b, face)] });

test('rowCapacity: two 30 AWG share a row; a 26 AWG takes it alone', () => {
  assert.equal(rowCapacity([30]), 2);
  assert.equal(rowCapacity([30, 30]), 2);
  assert.equal(rowCapacity([26]), 1);
  assert.equal(rowCapacity([30, 26]), 1);
  assert.equal(rowCapacity([]), 2);
});

test('laneMap: a lone wire has no peers, two overlapping 30 AWG sit in lanes 0 and 1 and are not over', () => {
  const alone = laneMap(idx, [lw('w1', 'C3', 'C9')]);
  assert.deepEqual(alone.get('w1:0'), { lane: 0, count: 1, peers: [], over: false });
  const two = laneMap(idx, [lw('w1', 'C3', 'C9'), lw('w2', 'C5', 'C12')]);
  assert.deepEqual([two.get('w1:0').lane, two.get('w2:0').lane], [0, 1]);
  assert.equal(two.get('w1:0').over, false);
  assert.equal(two.get('w2:0').over, false);
  assert.deepEqual(two.get('w1:0').peers, ['w2']);
  assert.equal(two.get('w1:0').count, 2);
});

test('laneMap: a third 30 AWG on the row is over capacity; a 26 AWG with any other wire is over', () => {
  const three = laneMap(idx, [lw('w1', 'C3', 'C9'), lw('w2', 'C4', 'C10'), lw('w3', 'C5', 'C8')]);
  assert.equal(three.get('w3:0').over, true);
  const mixed = laneMap(idx, [lw('w1', 'C3', 'C9', 26), lw('w2', 'C5', 'C12', 30)]);
  assert.equal(mixed.get('w1:0').over, true);
  assert.equal(mixed.get('w2:0').over, true);
});

test('laneMap: touching at one point, other rows, other faces, and crossings do not share a row', () => {
  const m = laneMap(idx, [lw('w1', 'C3', 'C9'), lw('w2', 'C9', 'C14'), lw('w3', 'D3', 'D9'), lw('w4', 'C3', 'C9', 30, 'back'), lw('w5', 'A6', 'F6')]);
  for (const id of ['w1', 'w2', 'w3', 'w4', 'w5']) assert.equal(m.get(`${id}:0`).count, 1, id);
});

test('laneMap: a vertical column is a row too, and one wire overlapping itself is not a peer', () => {
  const m = laneMap(idx, [lw('w1', 'A6', 'F6'), lw('w2', 'B6', 'G6')]);
  assert.deepEqual([m.get('w1:0').lane, m.get('w2:0').lane], [0, 1]);
  const self = { id: 'w9', gauge: 30, color: 'red', points: [pt('C3'), pt('C9'), { x: idx.byId('C9').x, y: idx.byId('D9').y, face: 'front' }, { x: idx.byId('C5').x, y: idx.byId('D9').y, face: 'front' }, { x: idx.byId('C5').x, y: idx.byId('C3').y, face: 'front' }, pt('C7')] };
  const s = laneMap(idx, [self]);
  for (const v of s.values()) assert.equal(v.count, 1);
});

// lane order: the wire that turns off the row inside the other's run takes the outer lane on the side it turns to
const cornerPts = (aHole, rowHole, endHole, face = 'front') => {
  const a = idx.byId(aHole), r = idx.byId(rowHole), e = idx.byId(endHole);
  return [pt(aHole, face), { x: a.x, y: r.y, face }, { x: e.x, y: r.y, face }, pt(endHole, face)];
};

test('laneMap: where two wires share a row and one turns off inside the other, the lanes are ordered so they do not cross', () => {
  // both come down from above (row A), run along row C and turn down again; w1 turns at col 8, w2 runs on to col 12
  const w1 = { id: 'w1', gauge: 30, color: 'red', points: cornerPts('A3', 'C3', 'E8') };
  const w2 = { id: 'w2', gauge: 30, color: 'blue', points: cornerPts('A6', 'C6', 'E12') };
  const check = ws => {
    const m = laneMap(idx, ws);
    // the shared run is segment 1 of each wire
    assert.equal(m.get('w1:1').lane, 1, 'w1 turns down inside w2: it takes the lower lane (larger y)');
    assert.equal(m.get('w2:1').lane, 0, 'w2 arrives from above and runs on: upper lane');
  };
  check([w1, w2]);
  check([w2, w1]);                                         // and not by accident of array order
});

test('laneMap: the opposite turn flips the order; with no turns, the earlier wire keeps lane 0', () => {
  const up = (a, r, e) => cornerPts(a, r, e).map(p => ({ ...p }));
  // both come from below (row G) and turn up toward row A
  const w1 = { id: 'w1', gauge: 30, color: 'red', points: up('G3', 'C3', 'A8') };
  const w2 = { id: 'w2', gauge: 30, color: 'blue', points: up('G6', 'C6', 'A12') };
  const m = laneMap(idx, [w1, w2]);
  assert.equal(m.get('w1:1').lane, 0, 'w1 turns up inside w2: upper lane');
  assert.equal(m.get('w2:1').lane, 1);
  const s = laneMap(idx, [lw('a', 'C3', 'C9'), lw('b', 'C5', 'C12')]);
  assert.deepEqual([s.get('a:0').lane, s.get('b:0').lane], [0, 1]);
});

// where a wire's name tag goes: the middle of its longest run on one face
const xy = (x, y, face = 'front') => ({ x, y, face });

test('wireLabelSpot: the middle of the longest straight run, on that run\'s face', () => {
  const w = { id: 'w1', points: [xy(0, 0), xy(10, 0), xy(10, 4)] };
  assert.deepEqual(wireLabelSpot(w), { x: 5, y: 0, face: 'front' });
});

test('wireLabelSpot: runs on another face are not mixed in; a face change is not a run', () => {
  const w = { id: 'w2', points: [xy(0, 0), xy(3, 0), xy(3, 0, 'back'), xy(3, 20, 'back')] };
  assert.deepEqual(wireLabelSpot(w), { x: 3, y: 10, face: 'back' });
});

test('wireLabelSpot: a wire with no run has no spot, and ties go to the first run', () => {
  assert.equal(wireLabelSpot({ id: 'w3', points: [xy(1, 1), xy(1, 1, 'back')] }), null);
  assert.equal(wireLabelSpot({ id: 'w4', points: [] }), null);
  assert.deepEqual(wireLabelSpot({ id: 'w5', points: [xy(0, 0), xy(4, 0), xy(4, 4)] }), { x: 2, y: 0, face: 'front' });
});

// name tags must not sit on top of each other: eight wires side by side (2.54 mm apart) all want the middle
const rack = n => Array.from({ length: n }, (_, i) => ({ id: `w${40 + i}`, points: [xy(10 + i * 2.54, 0), xy(10 + i * 2.54, 16)] }));
const overlap = (a, b) => a.face === b.face && Math.abs(a.x - b.x) < TAG_W && Math.abs(a.y - b.y) < TAG_H;

test('placeWireTags: eight parallel wires get eight tags and no two overlap', () => {
  const tags = placeWireTags(rack(8));
  assert.equal(tags.length, 8);
  for (let i = 0; i < tags.length; i++) for (let j = i + 1; j < tags.length; j++) assert.ok(!overlap(tags[i], tags[j]), `${tags[i].id} and ${tags[j].id} overlap`);
});

test('placeWireTags: every tag sits on its own wire (within the run)', () => {
  for (const t of placeWireTags(rack(8))) {
    const w = rack(8).find(q => q.id === t.id);
    assert.ok(Math.abs(t.x - w.points[0].x) < 1e-9 && t.y >= 0 && t.y <= 16, `${t.id} is off its wire`);
  }
});

test('placeWireTags: a lone wire takes the middle, as wireLabelSpot says', () => {
  const [w] = rack(1);
  const [t] = placeWireTags([w]);
  assert.deepEqual({ x: t.x, y: t.y, face: t.face }, wireLabelSpot(w));
});

test('placeWireTags: tags on the two faces do not push each other, wires with no run have none', () => {
  const a = { id: 'a', points: [xy(0, 0), xy(0, 10)] }, b = { id: 'b', points: [xy(1, 0, 'back'), xy(1, 10, 'back')] };
  const t = placeWireTags([a, b, { id: 'c', points: [xy(5, 5), xy(5, 5, 'back')] }]);
  assert.deepEqual(t.map(q => [q.id, q.y]), [['a', 5], ['b', 5]]);
});

test('placeWireTags: the same wires always give the same tags', () => {
  assert.deepEqual(placeWireTags(rack(8)), placeWireTags(rack(8)));
});
