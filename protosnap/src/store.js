// The layout state with undo/redo, subscriptions and persistence. State is plain JSON:
//   { parts: {ref: {origin:{x,y}, rot}}, wires: [...], jumpers: [...] }
// Every edit is an action; a refused action says why and changes nothing.
import { normalizeRot } from './footprints.js';
import { buildIndex } from './holes.js';

const VERSION = 1;
const HISTORY = 200;
const clone = v => JSON.parse(JSON.stringify(v));
const finitePoint = o => !!o && typeof o === 'object' && Number.isFinite(o.x) && Number.isFinite(o.y);

export function hashProject(project) {
  const parts = project.guest.parts.map(p => [p.ref, p.value, p.footprint, p.pins.map(q => [q.num, q.net])]);
  const text = JSON.stringify([parts, project.guest.proto?.pads ?? null]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

export function createStore(project, saved = null) {
  let state = { parts: {}, wires: [], jumpers: [] };
  let past = [], future = [];
  const subs = new Set();
  const counters = { w: 0, j: 0 };
  const index = buildIndex(project.board);
  const stale = { parts: [], wires: [], jumpers: [] };
  let netlistChanged = false;
  // What the current netlist or card no longer has: parts, and wires/jumpers with an end off a hole.
  function staleOf(st) {
    const known = new Set(project.guest.parts.map(p => p.ref));
    const out = { parts: [], wires: [], jumpers: [] };
    for (const ref of Object.keys(st.parts)) if (!known.has(ref)) out.parts.push(ref);
    for (const w of st.wires) {
      const pts = w.points || [];
      const ends = [pts[0], pts[pts.length - 1]];
      if (ends.some(p => !p || !index.byId(p.holeId))) out.wires.push(w.id);
    }
    for (const j of st.jumpers) if (!index.byId(j.from) || !index.byId(j.to)) out.jumpers.push(j.id);
    return out;
  }

  let layoutName = null;
  // Parse a saved layout into a fresh state; throws before anything is changed.
  function parseSaved(sv) {
    if (typeof sv !== 'object' || Array.isArray(sv)) throw new TypeError('saved layout must be an object');
    if (sv.version !== undefined && sv.version !== VERSION) throw new Error(`unsupported layout version ${sv.version}`);
    const parts = sv.parts ?? {}, wires = sv.wires ?? [], jumpers = sv.jumpers ?? [];
    if (typeof parts !== 'object' || Array.isArray(parts) || !Array.isArray(wires) || !Array.isArray(jumpers)) {
      throw new TypeError('saved layout has parts, wires or jumpers of the wrong shape');
    }
    return clone({ parts, wires, jumpers });
  }
  function adopt(sv, name) {
    const next = sv === null ? { parts: {}, wires: [], jumpers: [] } : parseSaved(sv);
    state = next;
    past = []; future = [];
    layoutName = name ?? (sv && typeof sv.layoutName === 'string' ? sv.layoutName : null);
    netlistChanged = sv !== null && sv.netlistHash !== undefined && sv.netlistHash !== hashProject(project);
    const st = staleOf(state);
    stale.parts = st.parts; stale.wires = st.wires; stale.jumpers = st.jumpers;
    counters.w = 0; counters.j = 0;
    for (const w of state.wires) { const m = /^w(\d+)$/.exec(w.id || ''); if (m) counters.w = Math.max(counters.w, Number(m[1])); }
    for (const j of state.jumpers) { const m = /^j(\d+)$/.exec(j.id || ''); if (m) counters.j = Math.max(counters.j, Number(m[1])); }
  }
  if (saved !== null) adopt(saved);

  const notify = () => { for (const fn of [...subs]) { try { fn(clone(state)); } catch (e) { /* a broken listener must not break an edit */ } } };
  const commit = next => {
    past.push(state);
    if (past.length > HISTORY) past.shift();
    future = [];
    state = next;
    notify();
    return { ok: true };
  };
  const fail = error => ({ ok: false, error });

  function dispatch(action) {
    if (!action || typeof action !== 'object' || typeof action.type !== 'string') return fail('not an action');
    const next = clone(state);
    switch (action.type) {
      case 'placePart': {
        if (!project.guest.parts.some(p => p.ref === action.ref)) return fail(`${action.ref} is not a part of this circuit`);
        if (!finitePoint(action.origin)) return fail('the position is not a point');
        if (normalizeRot(action.rot) === null) return fail('rotation must be a multiple of 90 degrees');
        next.parts[action.ref] = { origin: { x: action.origin.x, y: action.origin.y }, rot: normalizeRot(action.rot) };
        return commit(next);
      }
      case 'movePart': {
        if (!next.parts[action.ref]) return fail(`${action.ref} is not placed`);
        if (!finitePoint(action.origin)) return fail('the position is not a point');
        next.parts[action.ref].origin = { x: action.origin.x, y: action.origin.y };
        return commit(next);
      }
      case 'rotatePart': {
        if (!next.parts[action.ref]) return fail(`${action.ref} is not placed`);
        if (normalizeRot(action.rot) === null) return fail('rotation must be a multiple of 90 degrees');
        next.parts[action.ref].rot = normalizeRot(action.rot);
        return commit(next);
      }
      case 'removePart': {
        if (!next.parts[action.ref]) return fail(`${action.ref} is not placed`);
        delete next.parts[action.ref];
        return commit(next);
      }
      case 'addWire': {
        const w = action.wire;
        if (!w || typeof w !== 'object' || !Array.isArray(w.points)) return fail('a wire needs points');
        const wire = clone(w);
        if (wire.id === undefined) wire.id = `w${counters.w + 1}`;
        if (next.wires.some(x => x.id === wire.id)) return fail(`wire ${wire.id} already exists`);
        const m = /^w(\d+)$/.exec(wire.id);
        if (m) counters.w = Math.max(counters.w, Number(m[1]));
        for (const u of action.shove ?? []) {
          const i = next.wires.findIndex(x => x.id === u.id);
          if (i < 0 || !u.wire || !Array.isArray(u.wire.points)) return fail(`cannot shove ${u.id}`);
          next.wires[i] = { ...clone(u.wire), id: u.id };
        }
        next.wires.push(wire);
        return commit(next);
      }
      case 'removeWire': {
        if (!next.wires.some(x => x.id === action.id)) return fail(`no wire ${action.id}`);
        next.wires = next.wires.filter(x => x.id !== action.id);
        return commit(next);
      }
      case 'addJumper': {
        const j = action.jumper;
        if (!j || typeof j !== 'object' || typeof j.from !== 'string' || typeof j.to !== 'string') return fail('a jumper needs two holes');
        const jumper = clone(j);
        if (jumper.id === undefined) jumper.id = `j${counters.j + 1}`;
        if (next.jumpers.some(x => x.id === jumper.id)) return fail(`jumper ${jumper.id} already exists`);
        const m = /^j(\d+)$/.exec(jumper.id);
        if (m) counters.j = Math.max(counters.j, Number(m[1]));
        next.jumpers.push(jumper);
        return commit(next);
      }
      case 'updateWire': {
        const i = next.wires.findIndex(x => x.id === action.id);
        if (i < 0) return fail(`no wire ${action.id}`);
        if (!action.wire || !Array.isArray(action.wire.points)) return fail('a wire needs points');
        next.wires[i] = { ...clone(action.wire), id: action.id };
        return commit(next);
      }
      case 'updateJumper': {
        const i = next.jumpers.findIndex(x => x.id === action.id);
        if (i < 0) return fail(`no jumper ${action.id}`);
        const j = action.jumper;
        if (!j || typeof j.from !== 'string' || typeof j.to !== 'string') return fail('a jumper needs two holes');
        next.jumpers[i] = { ...clone(j), id: action.id };
        return commit(next);
      }
      case 'removeStale': {
        const st = staleOf(next);
        if (!st.parts.length && !st.wires.length && !st.jumpers.length) return fail('nothing is stale');
        for (const r of st.parts) delete next.parts[r];
        next.wires = next.wires.filter(w => !st.wires.includes(w.id));
        next.jumpers = next.jumpers.filter(j => !st.jumpers.includes(j.id));
        return commit(next);
      }
      case 'removeJumper': {
        if (!next.jumpers.some(x => x.id === action.id)) return fail(`no jumper ${action.id}`);
        next.jumpers = next.jumpers.filter(x => x.id !== action.id);
        return commit(next);
      }
      default:
        return fail(`unknown action ${action.type}`);
    }
  }

  return {
    get state() { return clone(state); },
    dispatch,
    undo() { if (!past.length) return false; future.push(state); state = past.pop(); notify(); return true; },
    redo() { if (!future.length) return false; past.push(state); state = future.pop(); notify(); return true; },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    serialize: () => ({ version: VERSION, name: project.name, netlistHash: hashProject(project), ...(layoutName ? { layoutName } : {}), ...clone(state) }),
    stale,
    currentStale: () => staleOf(state),
    get netlistChanged() { return netlistChanged; },
    get layoutName() { return layoutName; },
    setLayoutName(n) { layoutName = n; },
    // Swap in another layout (null = blank). A bad layout throws and leaves the current one untouched.
    reset(sv, name) { adopt(sv, name); notify(); },
  };
}
