// Every check the tool makes, as one-line messages that name the fault. Pure; never throws.
import { physicalNets, railOf } from './connectivity.js';
import { isDone, todoItems } from './ratsnest.js';
import { validatePlacement } from './placement.js';
import { crossingCounts, laneMap, validateJumper, validateWire } from './wires.js';

const fn = name => (name ? ` ${name.replace(/~\{([^}]*)\}/g, '~$1')}` : '');
const list = items => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

function jumperMessage(j, r) {
  switch (r.problem) {
    case 'too-far': return `Jumper ${j.id} reaches ${r.reach} holes (max 4)`;
    case 'diagonal': return `Jumper ${j.id} is diagonal; use a straight run or one L`;
    case 'zero-length': return `Jumper ${j.id} has no length`;
    case 'bad-bend': return `Jumper ${j.id} has an unknown bend`;
    default: return `Jumper ${j.id} is not on holes`;
  }
}

export function runChecks(project, index, state) {
  const errors = [];
  const add = (code, message, refs = {}, severity = 'error') => errors.push({ code, severity, message, refs: { parts: [], wires: [], holes: [], ...refs } });
  const phys = physicalNets(project, index, state);
  const valueOf = ref => project.guest.parts.find(p => p.ref === ref)?.value ?? '';
  const holeLabel = id => index.byId(id)?.label ?? id;

  // placement, each part against the others; "same hole" is reported once below
  const seenPairs = new Set();
  for (const [ref, placed] of Object.entries(state.parts || {})) {
    const r = validatePlacement({ project, index, state }, ref, placed?.origin, placed?.rot);
    for (const p of r.problems) {
      if (p.code === 'hole-occupied') continue;
      if (p.code === 'collides-part') {
        const key = [ref, p.with].sort().join('|');
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
      }
      add(p.code, p.code === 'unknown-part' ? p.message : `${ref}: ${p.message}`, { parts: [ref], holes: p.holeId ? [p.holeId] : [] });
    }
  }

  const byHole = new Map();
  for (const p of phys.pinInfo.values()) {
    if (p.kind !== 'pin' || !p.holeId) continue;
    if (!byHole.has(p.holeId)) byHole.set(p.holeId, []);
    byHole.get(p.holeId).push(p);
  }
  for (const [holeId, pins] of byHole) {
    if (pins.length > 1) add('double-occupancy', `Pins ${list(pins.map(p => p.key).sort())} are in the same hole (${holeLabel(holeId)})`, { parts: [...new Set(pins.map(p => p.ref))], holes: [holeId] });
  }

  const endsAt = new Map();               // hole id -> the wires and jumpers that end exactly there
  const endAt = (holeId, who) => { if (!endsAt.has(holeId)) endsAt.set(holeId, new Set()); endsAt.get(holeId).add(who); };
  for (const w of state.wires || []) {
    const pts = w.points || [];
    for (const p of [pts[0], pts[pts.length - 1]]) if (p?.holeId) endAt(p.holeId, w.id);
  }
  for (const j of state.jumpers || []) { endAt(j.from, j.id); endAt(j.to, j.id); }
  const conductorsAt = new Map();
  const touch = (id, who) => { const r = phys.rootOf(id); if (!conductorsAt.has(r)) conductorsAt.set(r, new Set()); conductorsAt.get(r).add(who); };
  for (const w of state.wires || []) {
    const pts = w.points || [];
    for (const p of [pts[0], pts[pts.length - 1]]) if (p?.holeId && index.byId(p.holeId)) touch(p.holeId, w.id);
  }
  for (const j of state.jumpers || []) for (const id of [j.from, j.to]) if (index.byId(id)) touch(id, j.id);

  for (const c of phys.components.values()) {
    const pins = c.pins.map(k => phys.pinInfo.get(k)).filter(Boolean);
    const touching = [...(conductorsAt.get(c.root) || [])];
    if (c.rails.size > 1) {
      add('short', `Rails ${list([...c.rails].sort().map(r => `"${r}"`))} are joined`, { wires: touching });
      continue;
    }
    if (c.rails.size === 1) {
      const [rail] = c.rails;
      for (const p of pins) {
        if (!p.net || railOf(p.net) === rail) continue;
        const who = p.kind === 'pad' ? `${p.ref} pad ${p.num}` : `${p.ref} (${valueOf(p.ref)}) pin ${p.num}${fn(project.guest.parts.find(q => q.ref === p.ref)?.pins.find(q => q.num === p.num)?.name)}`;
        add('wrong-net', `${who} is on ${rail} but its netlist net is "${p.net}"`, { parts: p.kind === 'pin' ? [p.ref] : [], holes: [p.holeId] });
      }
      continue;
    }
    const nets = [...c.nets].sort();
    if (nets.length > 1) {
      const second = pins.find(p => p.net === nets[1]);
      add('short', `Nets ${list(nets.map(n => `"${n}"`))} are joined at ${holeLabel(second?.holeId)}`,
        { wires: touching, parts: [...new Set(pins.filter(p => p.kind === 'pin').map(p => p.ref))], holes: pins.map(p => p.holeId) });
    }
  }

  // a row (a line of holes) takes two 30 AWG wires side by side, or one 26 AWG
  {
    const lanes = laneMap(index, state.wires || []);
    const seen = new Set();
    for (const w of state.wires || []) for (let i = 0; i + 1 < (w.points || []).length; i++) {
      const L = lanes.get(`${w.id}:${i}`);
      if (!L || !L.over) continue;
      const ids = [w.id, ...L.peers].sort();
      const a = w.points[i], b = w.points[i + 1];
      const horizontal = Math.abs(a.y - b.y) < 1e-6;
      const h = index.nearest((a.x + b.x) / 2, (a.y + b.y) / 2, index.pitch);
      const row = h ? (horizontal ? `row ${h.row ?? holeLabel(h.id)}` : `column ${h.col ?? holeLabel(h.id)}`) : 'a row';
      const key = ids.join('|') + (h ? (horizontal ? h.row : h.col) : '');
      if (seen.has(key)) continue;
      seen.add(key);
      const gauges = ids.map(id => (state.wires || []).find(x => x.id === id)?.gauge);
      add('row-full', `Wires ${list(ids)} lie over each other along ${row}; a row takes two 30 AWG wires, or one 26 AWG${gauges.includes(26) ? ' (a 26 AWG is in the way)' : ''}`, { wires: ids });
    }
  }
  const counts = crossingCounts(index, state.wires || [], state.jumpers || []);
  for (const [id, c] of counts) {
    if (c.count > 3) add('crossings', `${(state.jumpers || []).some(j => j.id === id) ? 'Jumper' : 'Wire'} ${id} crosses ${c.count} other wires (max 3)`, { wires: [id, ...c.with] });
  }
  for (const w of state.wires || []) {
    for (const p of validateWire(index, w).problems) add('wire-invalid', `Wire ${w.id}: ${p.message}`, { wires: [w.id] });
  }
  for (const j of state.jumpers || []) {
    const r = validateJumper(index, j.from, j.to, j.bend ?? null);
    if (!r.ok) add('jumper-invalid', jumperMessage(j, r), { wires: [j.id] });
  }
  for (const w of state.wires || []) {
    const pts = w.points || [];
    for (const p of [pts[0], pts[pts.length - 1]]) {
      if (!p?.holeId || !index.byId(p.holeId)) continue;
      // loose = nothing is at this very hole: no pin or pad, not a rail hole, no other wire or jumper end
      const hole = index.byId(p.holeId);
      const pinHere = [...phys.pinInfo.values()].some(q => q.holeId === p.holeId);
      const otherEnd = (endsAt.get(p.holeId) || new Set());
      if (!pinHere && !hole.strip && [...otherEnd].every(id => id === w.id)) {
        add('loose-end', `Wire ${w.id} ends in an empty hole (${holeLabel(p.holeId)})`, { wires: [w.id], holes: [p.holeId] }, 'warning');
      }
    }
  }

  const items = todoItems(project, index, state);
  const parts = project.guest.parts;
  const progress = {
    total: items.length,
    done: items.filter(i => isDone(i, phys, index)).length,
    unplacedParts: parts.filter(p => !(state.parts || {})[p.ref]).length,
    placedParts: parts.filter(p => (state.parts || {})[p.ref]).length,
  };
  errors.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
  return { errors, progress };
}
