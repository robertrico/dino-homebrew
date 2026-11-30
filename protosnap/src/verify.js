// The pre-solder sign-off. Re-derives what is connected from what is placed, by its own graph search
// (not the live checks' union-find), and compares it with the KiCad netlist net by net. Pure; never throws.
import { placePins, normalizeRot } from './footprints.js';
import { liftLevels, wireLength } from './wires.js';
import { runChecks } from './checks.js';
import { hashProject } from './store.js';
import { partHealth } from './footprint_health.js';

const RAILS = ['+5V', 'GND', '+12V', '-12V', '+3.3V'];
const norm = n => (n == null ? null : (String(n).startsWith('/') ? String(n).slice(1) : String(n)));
const fnv = text => { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
const r4 = v => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v);

// the layout as one canonical string: sorted, rounded, so key order and array order never change the fingerprint
function canonical(state) {
  const parts = Object.keys(state.parts || {}).sort().map(ref => { const p = state.parts[ref]; return [ref, r4(p?.origin?.x), r4(p?.origin?.y), p?.rot]; });
  const wires = [...(state.wires || [])].sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map(w => [w.id, w.gauge, w.color, (w.points || []).map(p => [r4(p.x), r4(p.y), p.face, p.holeId ?? null])]);
  const jumpers = [...(state.jumpers || [])].sort((a, b) => String(a.id).localeCompare(String(b.id))).map(j => [j.id, j.from, j.to, j.bend ?? null, j.face ?? null]);
  return JSON.stringify([parts, wires, jumpers]);
}

// The layout's fingerprint without running the whole verification (used to tell a report has gone stale).
export function fingerprint(project, state) {
  const st = { parts: state?.parts || {}, wires: (state?.wires || []).filter(w => w && Array.isArray(w.points) && w.points.length >= 2), jumpers: state?.jumpers || [] };
  return `${hashProject(project)}-${fnv(canonical(st))}`;
}

export function verify(project, index, state, { layoutName = null } = {}) {
  const st = { parts: state?.parts || {}, wires: (state?.wires || []).filter(w => w && Array.isArray(w.points) && w.points.length >= 2), jumpers: state?.jumpers || [] };
  const holeLabel = id => index.byId(id)?.label ?? id;
  const guestParts = project.guest?.parts ?? [];
  const protoRef = project.guest?.proto?.ref ?? 'PROTO1';
  const padNets = project.guest?.proto?.pads ?? {};

  // ---- 1. where every pin is (geometry only)
  const pins = [];
  const unplaced = [], offHole = [];
  for (const pad of project.board?.pads ?? []) {
    pins.push({ key: `${protoRef}.${pad.id}`, label: `${protoRef} ${pad.id}`, ref: protoRef, num: pad.id, net: norm(padNets[pad.id]), hole: pad.id, kind: 'pad' });
  }
  for (const part of guestParts) {
    const placed = st.parts[part.ref], spec = project.footprints?.[part.footprint], rot = normalizeRot(placed?.rot ?? 0), o = placed?.origin;
    if (!placed || !spec || rot === null || !o || !Number.isFinite(o.x) || !Number.isFinite(o.y)) { unplaced.push(part.ref); continue; }
    const netOf = new Map(part.pins.map(p => [p.num, norm(p.net)]));
    for (const q of placePins(spec, o, rot)) {
      const h = index.at(q.x, q.y);
      if (!h) offHole.push(`${part.ref} pin ${q.num}`);
      pins.push({ key: `${part.ref}.${q.num}`, label: `${part.ref} pin ${q.num}`, ref: part.ref, num: q.num, net: netOf.get(q.num) ?? null, hole: h ? h.id : null, kind: 'pin' });
    }
  }
  const nodeOf = id => index.nodeOf(id);

  // ---- 2. the graph: hole nodes, joined by wires and jumpers
  const adj = new Map();
  const edge = (a, b) => { if (!adj.has(a)) adj.set(a, new Set()); if (!adj.has(b)) adj.set(b, new Set()); adj.get(a).add(b); adj.get(b).add(a); };
  const conductors = [];
  for (const w of st.wires) {
    const a = w.points[0]?.holeId, b = w.points[w.points.length - 1]?.holeId;
    if (a && b && index.byId(a) && index.byId(b)) { edge(nodeOf(a), nodeOf(b)); conductors.push({ id: w.id, kind: 'wire', a, b, w }); }
  }
  for (const j of st.jumpers) if (index.byId(j.from) && index.byId(j.to)) { edge(nodeOf(j.from), nodeOf(j.to)); conductors.push({ id: j.id, kind: 'jumper', a: j.from, b: j.to, j }); }
  const compOf = new Map();
  let nextComp = 0;
  const flood = start => {
    const id = nextComp++, stack = [start];
    compOf.set(start, id);
    while (stack.length) for (const n of adj.get(stack.pop()) ?? []) if (!compOf.has(n)) { compOf.set(n, id); stack.push(n); }
  };
  const comp = node => { if (!compOf.has(node)) flood(node); return compOf.get(node); };
  for (const n of [...adj.keys()]) comp(n);

  // what each component holds
  const comps = new Map();
  const at = c => { if (!comps.has(c)) comps.set(c, { pins: [], rails: new Set(), nodes: new Set() }); return comps.get(c); };
  for (const p of pins) if (p.hole) { const n = nodeOf(p.hole), c = at(comp(n)); c.pins.push(p); c.nodes.add(n); }
  for (const s of index.strips.values()) { const c = at(comp(s.id)); c.rails.add(norm(s.net)); c.nodes.add(s.id); }
  const memberNets = c => new Set([...c.pins.filter(p => p.net).map(p => p.net), ...c.rails]);

  // ---- 3. the netlist, net by net
  const wanted = new Set();
  for (const part of guestParts) for (const p of part.pins) if (p.net) wanted.add(norm(p.net));
  const unplacedSet = new Set(unplaced);
  const nets = [], shorts = [], opens = [];
  for (const name of [...wanted].sort()) {
    const here = pins.filter(p => p.net === name && p.hole);
    const pending = guestParts.filter(pt => unplacedSet.has(pt.ref) && pt.pins.some(p => norm(p.net) === name)).map(pt => pt.ref);
    const isRail = RAILS.includes(name);
    const groups = new Map();
    for (const p of here) {
      const c = comps.get(comp(nodeOf(p.hole)));
      const reaches = isRail ? c.rails.has(name) : true;
      const gk = isRail ? (reaches ? 'rail' : `lone:${p.key}`) : comp(nodeOf(p.hole));
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk).push(p.key);
    }
    const grouped = [...groups.values()].map(g => g.sort());
    const open = isRail ? grouped.some((g, i) => [...groups.keys()][i] !== 'rail') : grouped.length > 1;
    const shortWith = new Set();
    for (const p of here) for (const other of memberNets(comps.get(comp(nodeOf(p.hole))))) if (other !== name) shortWith.add(other);
    let status = shortWith.size ? 'short' : open ? 'open' : (pending.length && here.length < 2 ? 'pending' : 'ok');
    if (pending.length && status === 'ok') status = 'pending';
    nets.push({ name, rail: isRail, pins: here.map(p => p.key).sort(), pending, groups: grouped, shortWith: [...shortWith].sort(), status });
    if (open) opens.push({ net: name, groups: isRail ? grouped.filter((g, i) => [...groups.keys()][i] !== 'rail') : grouped });
  }
  const seenShort = new Set();
  for (const c of comps.values()) {
    const ns = [...memberNets(c)].sort();
    if (ns.length < 2) continue;
    const key = ns.join('|') + '#' + c.pins.map(p => p.key).sort().join();
    if (seenShort.has(key)) continue;
    seenShort.add(key);
    shorts.push({ nets: ns, pins: c.pins.filter(p => p.net).map(p => p.key).sort(), holes: [...c.nodes].slice(0, 8).map(holeLabel) });
  }

  // ---- 4. the live rules (crossings, rows, wire validity ...) that make a layout unbuildable
  let live = { errors: [], progress: { total: 0, done: 0 } };
  try { live = runChecks(project, index, { ...st }); } catch (e) { live = { errors: [{ code: 'internal', severity: 'error', message: `The live checks failed: ${e.message}`, refs: {} }], progress: { total: 0, done: 0 } }; }

  const blockers = [];
  for (const r of unplaced.sort()) blockers.push({ code: 'unplaced', message: `${r} is not placed on the card` });
  const health = partHealth(project);
  for (const [, issues] of health) for (const i of issues) if (i.severity === 'error') blockers.push({ code: i.code, message: i.message });
  for (const label of offHole) blockers.push({ code: 'off-hole', message: `${label} is not in a hole` });
  for (const s of shorts) blockers.push({ code: 'short', message: `Nets ${s.nets.map(n => `"${n}"`).join(' and ')} are joined (${s.pins.join(', ') || s.holes.join(', ')})` });
  for (const o of opens) blockers.push({ code: 'open', message: `Net "${o.net}" is not connected: ${o.groups.map(g => g.join(' + ')).join('  |  ')}` });
  for (const e of live.errors) if (e.severity === 'error' && !['short', 'wrong-net'].includes(e.code)) blockers.push({ code: e.code, message: e.message, refs: e.refs });

  // ---- 5. what to do at the bench
  const probe = hole => {
    const p = pins.find(q => q.hole === hole && (q.net || q.kind === 'pad')) ?? pins.find(q => q.hole === hole);
    if (p) return { label: p.label, hole, net: p.net ?? null };
    const strip = index.byId(hole)?.strip && index.strips.get(index.byId(hole).strip);
    if (strip) return { label: `${norm(strip.net)} rail`, hole, net: norm(strip.net) };
    return { label: `hole ${holeLabel(hole)}`, hole, net: null };
  };
  const mustBeep = conductors.map(c => ({ wire: c.id, kind: c.kind, a: probe(c.a), b: probe(c.b), note: c.w ? `${c.w.gauge} AWG ${c.w.color}` : 'bare jumper' }));
  const rep = name => {
    const p = pins.find(q => q.net === name && q.hole && q.kind === 'pin') ?? pins.find(q => q.net === name && q.hole);
    return p ? { label: p.label, hole: p.hole, net: name } : null;
  };
  const railsHere = [...wanted].filter(n => RAILS.includes(n)).sort();
  const railProbe = n => { const s = [...index.strips.values()].find(x => norm(x.net) === n); return { label: `${n} rail`, hole: s?.holeIds?.[0] ?? null, net: n }; };
  const mustNotBeep = [];
  for (let i = 0; i < railsHere.length; i++) for (let j = i + 1; j < railsHere.length; j++) mustNotBeep.push({ a: railProbe(railsHere[i]), b: railProbe(railsHere[j]), why: 'two rails' });
  for (const n of nets) {
    if (n.rail || !n.pins.length) continue;
    const a = rep(n.name);
    if (a) for (const rl of railsHere) mustNotBeep.push({ a, b: railProbe(rl), why: 'signal against a rail' });
  }

  // ---- 6. cut list and solder order
  const lifts = (() => { try { return liftLevels(index, st.wires, st.jumpers); } catch (e) { return new Map(); } })();
  const cut = [];
  for (const w of st.wires) {
    let len = null; try { len = Math.round(wireLength(w) * 10) / 10; } catch (e) { len = null; }
    const faces = [...new Set(w.points.map(p => p.face))];
    cut.push({ id: w.id, kind: 'wire', gauge: w.gauge, color: w.color, lengthMm: len ?? 0, face: faces.length > 1 ? 'both' : faces[0], from: probe(w.points[0].holeId).label, to: probe(w.points[w.points.length - 1].holeId).label });
  }
  for (const j of st.jumpers) cut.push({ id: j.id, kind: 'jumper', gauge: null, color: 'bare', lengthMm: 0, face: j.face ?? 'front', from: probe(j.from).label, to: probe(j.to).label });
  const order = cut.map(c => ({ id: c.id, kind: c.kind, lift: lifts.get(c.id) ?? 0, lengthMm: c.lengthMm, face: c.face }))
    .sort((a, b) => a.lift - b.lift || (a.face === 'back' ? -1 : 0) - (b.face === 'back' ? -1 : 0) || a.lengthMm - b.lengthMm || String(a.id).localeCompare(String(b.id)))
    .map(o => ({ ...o, reason: o.lift ? `lies over ${o.lift} level${o.lift > 1 ? 's' : ''} of wire: after what it crosses` : 'lies flat' }));

  // ---- 7. advisories
  const advisories = [];
  const joints = new Map();
  const bump = (hole, who) => { if (!hole) return; if (!joints.has(hole)) joints.set(hole, []); joints.get(hole).push(who); };
  for (const p of pins) if (p.kind === 'pin') bump(p.hole, p.label);
  for (const c of conductors) { bump(c.a, `${c.kind} ${c.id}`); bump(c.b, `${c.kind} ${c.id}`); }
  for (const [hole, who] of joints) if (who.length > 3) advisories.push({ code: 'hole-joints', message: `${who.length} things are soldered in ${holeLabel(hole)} (${who.join(', ')}); a hole takes about three`, holes: [hole] });
  for (const p of pins) {
    if (p.net || p.kind !== 'pin' || !p.hole) continue;
    const c = comps.get(comp(nodeOf(p.hole)));
    const others = [...memberNets(c)];
    if (others.length) advisories.push({ code: 'nc-on-net', message: `${p.label} has no connection in the netlist but sits on ${others.map(n => `"${n}"`).join(', ')}`, pins: [p.key] });
  }
  const caps = pins.filter(p => p.kind === 'pin' && /^C\d/.test(p.ref) && p.hole);
  if (caps.length) {
    for (const p of pins) {
      if (p.kind !== 'pin' || /^[CJYR]\d/.test(p.ref) || p.net !== '+5V' || !p.hole) continue;
      const h = index.byId(p.hole);
      const dist = Math.min(...caps.map(c => Math.hypot(index.byId(c.hole).x - h.x, index.byId(c.hole).y - h.y)));
      if (dist > 15 * index.pitch) advisories.push({ code: 'decoupling-far', message: `The nearest capacitor is ${Math.round(dist)} mm from ${p.label}; decoupling works best within about 38 mm`, pins: [p.key] });
    }
  }
  for (const [, issues] of health) for (const i of issues) if (i.severity !== 'error') advisories.push({ code: i.code, message: i.message });
  for (const e of live.errors) if (e.severity !== 'error') advisories.push({ code: e.code, message: e.message, refs: e.refs });

  const summary = {
    nets: nets.length, netsOk: nets.filter(n => n.status === 'ok').length, shorts: shorts.length, opens: opens.length,
    unplaced: unplaced.length, wires: st.wires.length, jumpers: st.jumpers.length, blockers: blockers.length, advisories: advisories.length,
  };
  return {
    verdict: blockers.length ? 'fail' : 'pass', fingerprint: `${hashProject(project)}-${fnv(canonical(st))}`, layoutName, summary,
    blockers, nets, shorts, opens, unplaced, offHole, beep: { mustBeep, mustNotBeep }, cut, order, advisories,
  };
}

export function reportMarkdown(r, { project, layoutName = r.layoutName, generated = null } = {}) {
  const L = [];
  L.push(`# Build verification: ${project?.name ?? 'layout'}${layoutName ? ` / ${layoutName}` : ''}`, '');
  L.push(`**${r.verdict === 'pass' ? 'PASS' : 'FAIL'}** · fingerprint \`${r.fingerprint}\`${generated ? ` · ${generated}` : ''}`, '');
  L.push(`${r.summary.nets} nets, ${r.summary.netsOk} verified, ${r.summary.shorts} shorts, ${r.summary.opens} open, ${r.summary.unplaced} parts unplaced, ${r.summary.wires} wires, ${r.summary.jumpers} jumpers.`, '');
  if (r.blockers.length) { L.push('## Blockers', ''); for (const b of r.blockers) L.push(`- ${b.message}`); L.push(''); }
  L.push('## Nets', '', '| Net | Status | Pins |', '|---|---|---|');
  for (const n of r.nets) L.push(`| ${n.name} | ${n.status}${n.shortWith.length ? ` with ${n.shortWith.join(', ')}` : ''} | ${n.pins.join(', ') || '-'} |`);
  L.push('', '## Beep list', '', 'Meter on continuity, mechanism and cards off. Each should beep:', '');
  for (const b of r.beep.mustBeep) L.push(`- [ ] ${b.a.label} to ${b.b.label}  (${b.kind} ${b.wire}, ${b.note})`);
  L.push('', 'None of these should beep:', '');
  for (const b of r.beep.mustNotBeep) L.push(`- [ ] ${b.a.label} to ${b.b.label}`);
  L.push('', '## Cut list', '', '| Wire | Gauge | Colour | Length | From | To |', '|---|---|---|---|---|---|');
  for (const c of r.cut) L.push(`| ${c.id} | ${c.gauge ?? '-'} | ${c.color} | ${c.lengthMm ? `${c.lengthMm} mm` : '-'} | ${c.from} | ${c.to} |`);
  L.push('', '## Solder order', '');
  r.order.forEach((o, i) => L.push(`${i + 1}. ${o.kind === 'jumper' ? 'Jumper' : 'Wire'} ${o.id} (${o.reason})`));
  if (r.advisories.length) { L.push('', '## Advisories', ''); for (const a of r.advisories) L.push(`- ${a.message}`); }
  return `${L.join('\n')}\n`;
}
