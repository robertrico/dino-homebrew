// ProtoSnap: the controller. It owns the UI state, feeds the pure modules, and keeps the DOM and the
// 3D scene in step with the store. Everything decided here is a function of (project, layout state).
import * as THREE from 'three';
import { createScene, pageToLocal, TOP } from './scene.js';
import { createPartFactory } from './parts3d.js';
import { buildWire, buildJumper, buildRatsnest, buildWireTag, WIRE_HEX } from './wires3d.js';
import { shoveWire, shoveJumper, shoveSegment, nearestSegment, grabAt, planShove } from './shove.js';
import { removeNode, nodeAt } from './nodes.js';
import { laneMap, LANE_GAP } from './wires.js';
import { renderLayoutMenu, renderVerify, renderNewDesign, spoolSvg } from './ui.js';
import { verify, reportMarkdown, fingerprint } from './verify.js';
import { partHealth } from './footprint_health.js';
import { buildIndex } from './holes.js';
import { createStore } from './store.js';
import { runChecks } from './checks.js';
import { physicalNets, railOf } from './connectivity.js';
import { todoItems, isDone } from './ratsnest.js';
import { snapPart } from './snap.js';
import { createRouter } from './routing.js';
import { placePins } from './footprints.js';
import { validatePlacement } from './placement.js';
import { validateJumper, wireLength, placeWireTags, jumperPath } from './wires.js';
import { renderShelf, renderTools, esc, fn } from './ui.js';

const $ = id => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const LOWFX = Q.has('lowfx');

// The banner: a message that stays until you deal with it. Chips and the selection bar move down out of its way.
function showBanner(text, { purge = false } = {}) {
  const b = document.getElementById('banner');
  b.hidden = false;
  b.innerHTML = '<span class="bt"></span>' + (purge ? '<button data-act="stale-purge" data-testid="banner-purge">Remove them and save</button>' : '') + '<button data-act="banner-close" data-testid="banner-close" aria-label="Dismiss">Dismiss</button>';
  b.querySelector('.bt').textContent = text;
  document.getElementById('stage').style.setProperty('--banner-h', `${b.offsetHeight + 12}px`);
}
function hideBanner() {
  document.getElementById('banner').hidden = true;
  document.getElementById('stage').style.setProperty('--banner-h', '0px');
}

function toast(msg, kind = '') {
  const d = document.createElement('div');
  if (kind) d.className = kind;
  d.textContent = msg;
  $('toast').appendChild(d);
  while ($('toast').children.length > 3) $('toast').firstChild.remove();
  setTimeout(() => d.remove(), kind === 'bad' ? 7000 : 3500);      // a refusal stays long enough to read
}

// Nothing fails quietly: a swallowed error is shown, and logged for the console.
let lastReport = '';
function reportError(what, e) {
  console.error(what, e);
  const msg = `${what}: ${e?.message ?? e}`;
  if (msg === lastReport) return;
  lastReport = msg;
  setTimeout(() => { lastReport = ''; }, 3000);
  toast(msg, 'bad');
}
window.addEventListener('error', e => reportError('Something failed', e.error ?? e.message));
window.addEventListener('unhandledrejection', e => reportError('Something failed', e.reason));

async function fetchJson(url, opts) {
  const r = await fetch(url, opts);
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch (e) { /* leave null */ }
  return { ok: r.ok, status: r.status, body };
}

async function main() {
  const res = await fetchJson('/api/project');
  const valid = !!res.body && typeof res.body === 'object' && !!res.body.board && !!res.body.guest && !!res.body.footprints;
  if (!res.ok || !valid) {
    const why = res.body?.error ?? (res.ok ? 'the response is not a ProtoSnap project' : `HTTP ${res.status}`);
    showBanner(`Could not load the project: ${why}`);
    window.__protosnap = { error: why, ready: Promise.resolve() };
    return;
  }
  const project = res.body;
  const index = buildIndex(project.board);
  $('project-name').textContent = project.name;

  let saved = null;
  const lr = await fetchJson('/api/layout');
  if (lr.ok) saved = lr.body;
  let store;
  try { store = createStore(project, saved); } catch (e) {
    showBanner(`The saved layout could not be loaded (${e.message}); starting empty.`);
    store = createStore(project);
  }

  if (!store.layoutName) store.setLayoutName('main');
  const vf = { open: false, report: null, checked: new Set(), beepOpen: false };          // the verification panel's state

  const fpHealth = partHealth(project);          // wrong footprints, found once from the netlist and the .kicad_mod files
  const ui = { tool: 'select', color: 'blue', gauge: 30, sort: 'net', checksOpen: false, selected: null, selectedWire: null,
    selectedItem: null, hover: null, jumperStart: null, drag: null, highlight: null, saveText: '', cam: 'angled', pinnedItem: null, ratsnest: true, names: true, see: true, shove: false, selectedNode: null };

  const sc = await createScene({ canvas: $('gl'), lowfx: LOWFX });
  const factory = createPartFactory();
  const ghostCache = new Map();
  await sc.loadBoard();

  const derive = () => {
    const state = store.state;
    const phys = physicalNets(project, index, state);
    const items = todoItems(project, index, state);
    const doneIds = new Set(items.filter(i => isDone(i, phys, index)).map(i => i.id));
    const checks = runChecks(project, index, state);
    return { state, phys, items, doneIds, checks };
  };
  let D = derive();

  const holeNet = (holeId, phys = D.phys) => {
    const h = index.byId(holeId);
    if (!h) return null;
    const pins = [...phys.pinInfo.values()].filter(p => p.holeId === holeId && p.net);
    if (pins.length === 1) return pins[0].net;
    if (h.strip) return h.net;
    return null;
  };
  const sameNet = (a, b) => a !== null && b !== null && (a === b || (railOf(a) !== null && railOf(a) === railOf(b)));
  const router = createRouter({ index, autoFinish: (holeId, startId) => sameNet(holeNet(holeId), holeNet(startId)) && (index.byId(holeId).strip || [...D.phys.pinInfo.values()].some(p => p.holeId === holeId)) });

  // ---- 3D sync
  const partGroups = new Map(), pending = new Set();
  const selBox = new THREE.Box3Helper(new THREE.Box3(), 0xffb454);
  selBox.visible = false;
  sc.layers.overlay.add(selBox);
  const hoverRing = new THREE.Mesh(new THREE.RingGeometry(0.5, 1.25, 28), new THREE.MeshBasicMaterial({ color: 0xffb454, toneMapped: false, side: THREE.DoubleSide }));
  hoverRing.visible = false;
  sc.layers.ghost.add(hoverRing);
  const ratsGroup = new THREE.Group(), hlGroup = new THREE.Group(), tagGroup = new THREE.Group();
  sc.layers.overlay.add(ratsGroup, hlGroup, tagGroup);

  const placeGroup = (g, origin, rot) => {
    const l = pageToLocal(origin.x, origin.y);
    g.position.set(l.x, TOP, l.z);
    g.rotation.y = -rot * Math.PI / 180;
  };
  async function ensurePart(ref) {
    if (partGroups.has(ref) || pending.has(ref)) return;
    pending.add(ref);
    const part = project.guest.parts.find(p => p.ref === ref);
    try {
      const g = await factory.make({ spec: project.footprints[part.footprint], ref, value: part.value });
      partGroups.set(ref, g);
      sc.layers.parts.add(g);
    } finally { pending.delete(ref); }
    refresh3d();
  }
  function ringAt(hole, color, face) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.5, 1.25, 28), new THREE.MeshBasicMaterial({ color, toneMapped: false, side: THREE.DoubleSide }));
    const l = pageToLocal(hole.x, hole.y);
    m.rotation.x = -Math.PI / 2;
    m.position.set(l.x, sc.faceY(face) + (face === 'back' ? -0.06 : 0.06), l.z);
    return m;
  }
  // A grab handle on the middle of every run you can shift: a disc with an arrow either side, across the run.
  function handleAt(a, b, face, at = null) {
    const g = new THREE.Group();
    const la = pageToLocal(a.x, a.y), lb = pageToLocal(b.x, b.y);
    const lc = at ? pageToLocal(at.x, at.y) : null;
    const cx = lc ? lc.x : (la.x + lb.x) / 2, cz = lc ? lc.z : (la.z + lb.z) / 2;
    const dx = lb.x - la.x, dz = lb.z - la.z, len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;                       // across the run
    const y = sc.faceY(face) + (face === 'back' ? -0.9 : 0.9);
    const mk = (geo, color) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, toneMapped: false, depthTest: false, depthWrite: false, transparent: true })); m.renderOrder = 30; return m; };
    const disc = mk(new THREE.CylinderGeometry(1.15, 1.15, 0.3, 24), 0xffffff);
    const core = mk(new THREE.CylinderGeometry(0.8, 0.8, 0.4, 24), 0x1d2024); core.renderOrder = 31;
    disc.position.set(cx, y, cz); core.position.set(cx, y, cz);
    g.add(disc, core);
    for (const s of [1, -1]) {
      const cone = mk(new THREE.ConeGeometry(0.75, 1.5, 10), 0xffb454);
      cone.position.set(cx + nx * s * 2.2, y, cz + nz * s * 2.2);
      cone.rotation.set(0, 0, 0);
      cone.lookAt(cx + nx * s * 6, y, cz + nz * s * 6); cone.rotateX(Math.PI / 2);
      g.add(cone);
    }
    return g;
  }
  const clear = g => { while (g.children.length) { const c = g.children.pop(); c.traverse?.(o => { o.geometry?.dispose?.(); }); } };

  // Rings that stay until what they mark is done or let go: a pinned objective's two ends, the far
  // end of every open connection of the pin a wire started at, and what a check pointed at.
  function ringList() {
    const out = [];
    const open = new Map(D.items.filter(i => !D.doneIds.has(i.id)).map(i => [i.id, i]));
    const pin = ui.pinnedItem && open.get(ui.pinnedItem);
    if (pin) out.push({ id: pin.a.holeId, color: 0xffb454 }, { id: pin.b.holeId, color: 0xffb454 });
    if (router.active) {
      const start = router.points[0]?.holeId;
      for (const i of open.values()) {
        if (i.a.holeId === start) out.push({ id: i.b.holeId, color: 0x5fe08a });
        else if (i.b.holeId === start) out.push({ id: i.a.holeId, color: 0x5fe08a });
      }
    }
    if (ui.highlight) for (const id of ui.highlight.holes) out.push({ id, color: 0xffb454 });
    return out.filter((r, k, a) => a.findIndex(q => q.id === r.id) === k);
  }

  // The card goes 60% see-through over every hole a wire on the other face runs under.
  function seePoints(wires) {
    const out = [], R = 1.4;
    for (const w of wires) for (let i = 0; i + 1 < w.points.length; i++) {
      const a = w.points[i], b = w.points[i + 1];
      if (a.face !== b.face || (Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6)) continue;
      const view = a.face === 'back' ? 'front' : 'back';
      const x0 = Math.min(a.x, b.x) - R, x1 = Math.max(a.x, b.x) + R, y0 = Math.min(a.y, b.y) - R, y1 = Math.max(a.y, b.y) + R;
      const vx = b.x - a.x, vy = b.y - a.y, vv = vx * vx + vy * vy;
      for (const h of index.holes) {
        if (h.x < x0 || h.x > x1 || h.y < y0 || h.y > y1) continue;
        const t = Math.max(0, Math.min(1, ((h.x - a.x) * vx + (h.y - a.y) * vy) / vv));
        if (Math.hypot(a.x + t * vx - h.x, a.y + t * vy - h.y) > R) continue;
        const l = pageToLocal(h.x, h.y);
        out.push({ x: l.x, z: l.z, view });
      }
    }
    return out;
  }
  function nodeMarker(p, color, r, node) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.3, 20), new THREE.MeshBasicMaterial({ color, toneMapped: false, depthTest: false, depthWrite: false, transparent: true }));
    const l = pageToLocal(p.x, p.y);
    m.position.set(l.x, sc.faceY(p.face) + (p.face === 'back' ? -1.1 : 1.1), l.z);
    m.renderOrder = 32; m.userData.node = node;
    return m;
  }
  let laneView = new Map();
  function refresh3d() {
    const { state } = D;
    for (const [ref, g] of partGroups) {
      const p = state.parts[ref];
      g.visible = !!p && ui.drag?.ref !== ref;
      if (p) placeGroup(g, p.origin, p.rot);
    }
    for (const ref of Object.keys(state.parts)) if (project.guest.parts.some(p => p.ref === ref)) ensurePart(ref);
    // selection outline
    const sg = ui.selected && partGroups.get(ui.selected);
    if (sg && sg.visible) { sg.updateMatrixWorld(true); selBox.box.setFromObject(sg); selBox.visible = true; } else selBox.visible = false;
    // wires and jumpers
    clear(sc.layers.wires);
    const earlier = [];
    const pv = ui.shovePreview;
    const drawn = [];
    const shown = state.wires.map(w0 => (pv && pv.id === w0.id && pv.result.ok ? pv.result.wire : w0));
    const lanes = laneMap(index, shown);
    laneView = lanes;
    for (const w0 of state.wires) {
      const w = pv && pv.id === w0.id && pv.result.ok ? pv.result.wire : w0;
      const offsets = {};
      (w.points || []).forEach((_, i) => { const L = lanes.get(`${w.id}:${i}`); if (L && L.count > 1) offsets[i] = (L.lane - (L.count - 1) / 2) * LANE_GAP; });
      sc.layers.wires.add(buildWire(w, { earlier: [...earlier], offsets, selected: ui.selectedWire === w.id || (ui.tool === 'select' && ui.hoverWire === w.id) }));
      earlier.push(w); drawn.push(w);
    }
    sc.setSeeThrough(ui.see ? seePoints(drawn) : []);
    for (const j0 of state.jumpers) {
      const j = pv && pv.id === j0.id && pv.result.ok ? pv.result.jumper : j0;
      const bad = !validateJumper(index, j.from, j.to, j.bend ?? null).ok;
      sc.layers.wires.add(buildJumper(index, j, { bad, selected: ui.selectedWire === j.id }));
    }
    // the wire being routed, and the jumper's first hole
    if (router.active) {
      const pts = router.points;
      const tail = ui.hover ? router.preview(ui.hover.id) : [];
      const face = sc.face;
      const all = [...pts, ...tail.slice(1).map(p => ({ x: p.x, y: p.y, face: pts[pts.length - 1].face === face ? face : pts[pts.length - 1].face }))];
      if (all.length >= 2) sc.layers.wires.add(buildWire({ id: '__preview', gauge: router.gauge, color: router.color, points: all }, { ghost: true, open: true, earlier: state.wires }));
    }
    // name tags: each wire's and jumper's id, staggered so none hides another, for the face being looked at
    // (a selected one's always). The tag carries the wire's own colour.
    clear(tagGroup);
    tagGroup.visible = ui.names;
    const tagged = [
      ...state.wires.map(w0 => { const w = pv && pv.id === w0.id && pv.result.ok ? pv.result.wire : w0; return { id: w.id, color: w.color, points: w.points || [] }; }),
      ...state.jumpers.map(j => ({ id: j.id, color: 'bare', points: jumperPath(index, j).map(p => ({ x: p.x, y: p.y, face: j.face ?? 'front' })) })),
    ];
    const colorOf = new Map(tagged.map(t => [t.id, t.color]));
    for (const spot of placeWireTags(tagged)) {
      if (spot.face === sc.face || ui.selectedWire === spot.id) tagGroup.add(buildWireTag(spot.id, spot, { selected: ui.selectedWire === spot.id, color: colorOf.get(spot.id) }));
    }
    // ratsnest: what is still to connect, on the face being looked at
    clear(ratsGroup);
    ratsGroup.visible = ui.ratsnest;
    ratsGroup.add(buildRatsnest(D.items.filter(i => !D.doneIds.has(i.id)), sc.face, { selectedId: ui.pinnedItem }));
    // highlights
    clear(hlGroup);
    if (ui.jumperStart) hlGroup.add(ringAt(index.byId(ui.jumperStart), 0x5fe08a, sc.face));
    if (ui.tool === 'select') {
      for (const w of store.state.wires) if (w.id === ui.hoverWire || w.id === ui.selectedWire) w.points.forEach((p, i) => {
        if (p.face !== sc.face) return;
        const end = i === 0 || i === w.points.length - 1, sel = ui.selectedNode && ui.selectedNode.id === w.id && ui.selectedNode.i === i;
        hlGroup.add(nodeMarker(p, sel ? 0xffd27a : end ? 0xffb454 : 0xffffff, sel ? 1.3 : end ? 0.95 : 0.7, { id: w.id, i }));
      });
      for (const w of store.state.wires) if (w.id === ui.hoverWire || w.id === ui.selectedWire) for (let i = 0; i + 1 < w.points.length; i++) {
        const a = w.points[i], b = w.points[i + 1];
        if (a.face !== sc.face || b.face !== sc.face || Math.hypot(b.x - a.x, b.y - a.y) < index.pitch * 0.9) continue;
        const hg = ui.hoverGrab;
        if (hg && hg.id === w.id && hg.seg !== i) continue;               // the run under the cursor gets the handle, at the cursor
        hlGroup.add(handleAt(a, b, sc.face, hg && hg.id === w.id ? hg : null));
      }
    }
    for (const r of ringList()) { const h = index.byId(r.id); if (h) hlGroup.add(ringAt(h, r.color, sc.face)); }
    sc.invalidate();
  }

  // ---- panels
  function refreshPanels() {
    const { state, items, doneIds, checks } = D;
    const openByRef = {};
    for (const i of items) {
      if (doneIds.has(i.id)) continue;
      for (const e of [i.a, i.b]) if (e.ref && state.parts[e.ref]) openByRef[e.ref] = (openByRef[e.ref] ?? 0) + 1;
    }
    renderShelf($('shelf'), project, state, ui.selected, openByRef, fpHealth);
    renderTools($('tools'), {
      tool: ui.tool, shove: ui.shove, color: ui.color, gauge: ui.gauge, items, doneIds, sort: ui.sort, selectedItem: ui.selectedItem, checks,
      checksOpen: ui.checksOpen, wires: state.wires, jumpers: state.jumpers,
      wireLen: w => { try { return wireLength(w); } catch (e) { return null; } },
      pinName: (ref, pin) => project.guest.parts.find(p => p.ref === ref)?.pins.find(p => p.num === pin)?.name ?? '',
      padNet: pad => project.board.pads.find(p => p.id === pad)?.net ?? '',
    });
    $('undo').disabled = !store.canUndo();
    $('redo').disabled = !store.canRedo();
    $('zoom').textContent = `${sc.zoomPercent()}%`;
    syncCam();
    const bar = $('selbar'), sw = ui.selectedWire, sp = ui.selected && state.parts[ui.selected];
    const wire = sw && (state.wires.find(w => w.id === sw) ?? state.jumpers.find(j => j.id === sw));
    if (wire || sp) {
      bar.hidden = false;
      const what = wire ? `${state.jumpers.some(j => j.id === sw) ? 'Jumper' : 'Wire'} ${sw}` : ui.selected;
      bar.innerHTML = `<span class="mono">${what}</span>`
        + (ui.selectedNode ? `<button data-act="del-node" data-testid="del-node">Delete node</button>` : (wire && !state.jumpers.some(j => j.id === sw) ? `<span class="muted">click a dot to select a node</span>` : ''))
        + (wire ? `<button data-act="del-wire" data-testid="del-wire">Delete ${state.jumpers.some(j => j.id === sw) ? 'jumper' : 'wire'}</button>` : `<button data-act="del-part" data-testid="del-part">Remove from card</button>`);
    } else bar.hidden = true;
    for (const b of document.querySelectorAll('[data-face]')) b.setAttribute('aria-pressed', String(b.dataset.face === sc.face));
    $('gl').style.cursor = ui.tool === 'select' ? 'default' : 'crosshair';
    $('toggle-ratsnest').setAttribute('aria-pressed', String(ui.ratsnest));
    $('toggle-see').setAttribute('aria-pressed', String(ui.see));
    $('toggle-names').setAttribute('aria-pressed', String(ui.names));
    const pen = `<i class="swatch" style="background:#${WIRE_HEX[ui.color].toString(16).padStart(6, '0')}"></i> ${ui.color} · ${ui.gauge} AWG`;
    $('mode-chip').innerHTML = `<b>${{ select: 'SELECT', wire: 'WIRE', jumper: 'JUMPER' }[ui.tool] ?? ui.tool.toUpperCase()}</b><span class="pen">${ui.tool === 'jumper' ? 'click two holes, 4 apart at most' : ui.tool === 'select' ? 'drag a wire to move it' : 'click holes to route; Esc stops'}</span>${ui.shove ? '<b class="shove-on" data-testid="shove-on">SHOVE ON</b>' : ''}`;
    $('pen-chip').innerHTML = `<span id="pen-spool" data-testid="pen-spool">${spoolSvg(ui.color)}</span><span class="pen-text"><b>${ui.color}</b><span>${ui.gauge} AWG</span></span><i class="pen-line" style="height:${ui.gauge === 30 ? 2 : 4}px;background:#${WIRE_HEX[ui.color].toString(16).padStart(6, '0')}"></i>`;
  }
  function refresh() {
    try { if (vf.open) runVerify(); else updateVerifyBadge(); } catch (e) { reportError('Verifying failed', e); }
    try { D = derive(); } catch (e) { reportError('Checking the layout failed', e); }
    try { refreshPanels(); } catch (e) { reportError('Updating the panels failed', e); }
    try { refresh3d(); } catch (e) { reportError('Drawing the card failed', e); }
    scheduleSave();
  }

  // ---- saving
  let saveTimer = null, dirty = false;
  async function save() {
    clearTimeout(saveTimer); saveTimer = null;
    $('save-status').textContent = 'Saving…';
    const r = await fetchJson('/api/layout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ProtoSnap': '1' }, body: JSON.stringify(store.serialize()) });
    dirty = false;
    $('save-status').textContent = r.ok ? 'Saved' : `Not saved (${r.body?.error ?? r.status})`;
    $('save-status').dataset.state = r.ok ? 'saved' : 'error';
    if (!r.ok) toast(`Could not save: ${r.body?.error ?? r.status}`, 'bad');
    return r.ok;
  }
  function scheduleSave() {
    if (!dirty) return;
    clearTimeout(saveTimer);
    $('save-status').textContent = 'Unsaved';
    $('save-status').dataset.state = 'dirty';
    saveTimer = setTimeout(() => { saveTimer = null; save(); }, 700);
  }
  store.subscribe(() => { dirty = true; ui.highlight = null; refresh(); });

  // ---- hole info
  function infoAt(hole) {
    const pin = [...D.phys.pinInfo.values()].find(p => p.holeId === hole.id && p.kind === 'pin');
    if (pin) {
      const part = project.guest.parts.find(p => p.ref === pin.ref);
      const nm = part?.pins.find(p => p.num === pin.num)?.name;
      return `${hole.label}: ${pin.ref} pin ${pin.num}${nm ? ` ${fn(nm)}` : ''}${pin.net ? ` (${fn(pin.net)})` : ''}`;
    }
    if (hole.kind === 'pad') return `${hole.label}: card pad${hole.net ? ` ${fn(hole.net)}` : ''}${D.phys.pinInfo.get(`${project.guest.proto?.ref ?? 'PROTO1'}.${hole.id}`)?.net ? ` (${fn(D.phys.pinInfo.get(`${project.guest.proto?.ref ?? 'PROTO1'}.${hole.id}`).net)})` : ''}`;
    if (hole.kind === 'fixed') return `${hole.label}: ${hole.net ? fn(hole.net) : 'fixed part'}`;
    return hole.net ? `${hole.label} (${hole.net})` : hole.label;
  }

  // ---- placing parts
  const ctx = () => ({ project, index, state: store.state });
  async function ghostFor(ref, color) {
    const key = `${ref}:${color}`;
    if (!ghostCache.has(key)) {
      const part = project.guest.parts.find(p => p.ref === ref);
      ghostCache.set(key, factory.make({ spec: project.footprints[part.footprint], ref, value: part.value, ghost: color }));
    }
    return ghostCache.get(key);
  }
  const dragRings = new THREE.Group();
  sc.layers.ghost.add(dragRings);
  let ghostShown = null;
  function hideGhost() {
    if (ghostShown) { sc.layers.ghost.remove(ghostShown); ghostShown = null; }
    clear(dragRings);
    $('tip').hidden = true;
    sc.invalidate();
  }
  async function updateDrag(clientX, clientY) {
    const d = ui.drag;
    if (!d) return;
    const r = $('gl').getBoundingClientRect();
    const over = clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    if (!over || sc.animating) { d.snap = null; hideGhost(); return; }
    if (sc.face !== 'front') { d.snap = null; hideGhost(); showTip(clientX, clientY, 'Flip to the front to place parts'); return; }
    const p = sc.pick(clientX, clientY);
    if (!p) { d.snap = null; hideGhost(); return; }
    const snap = snapPart(ctx(), d.ref, p.page, d.rot, d.anchor);
    d.snap = snap;
    const color = snap.result.ok ? 0x5fe08a : 0xff5a4f;
    const g = await ghostFor(d.ref, color);
    if (!ui.drag) return;
    if (ghostShown !== g) { if (ghostShown) sc.layers.ghost.remove(ghostShown); ghostShown = g; sc.layers.ghost.add(g); }
    placeGroup(g, snap.origin, ((d.rot % 360) + 360) % 360);
    clear(dragRings);
    const spec = project.footprints[project.guest.parts.find(q => q.ref === d.ref).footprint];
    try {
      for (const pin of placePins(spec, snap.origin, ((d.rot % 360) + 360) % 360)) {
        const h = index.at(pin.x, pin.y);
        if (h) dragRings.add(ringAt(h, snap.result.problems.some(q => q.pin === pin.num) ? 0xff5a4f : 0x5fe08a, 'front'));
      }
    } catch (e) { /* bad rotation: no rings */ }
    showTip(clientX, clientY, snap.result.ok ? `${d.ref}: ${snap.anchorHole?.label ?? ''}` : snap.result.problems[0]?.message ?? 'Cannot place here');
    sc.invalidate();
  }
  function showTip(clientX, clientY, text) {
    const t = $('tip'), r = $('stage').getBoundingClientRect();
    t.hidden = false;
    t.textContent = text;
    t.style.left = `${clientX - r.left + 14}px`;
    t.style.top = `${clientY - r.top + 14}px`;
  }
  function startDrag(ref, fromPlaced) {
    const placed = store.state.parts[ref];
    ui.drag = { ref, rot: placed ? placed.rot : 0, anchor: '1', fromPlaced, snap: null, last: null };
    ui.selected = ref;
    document.body.style.cursor = 'grabbing';
    refresh3d();
  }
  function endDrag(drop) {
    const d = ui.drag;
    if (!d) return;
    ui.drag = null;
    document.body.style.cursor = '';
    hideGhost();
    if (drop && d.snap) {
      if (d.snap.result.ok) store.dispatch({ type: 'placePart', ref: d.ref, origin: d.snap.origin, rot: ((d.rot % 360) + 360) % 360 });
      else toast(`${d.ref}: ${d.snap.result.problems[0]?.message ?? 'cannot place there'}`, 'bad');
    }
    refresh();
  }

  // ---- selection helpers
  function select(ref) { ui.selected = ref; ui.selectedWire = null; refresh(); }
  function highlight(refs) {
    ui.highlight = { holes: refs.holes ?? [] };       // stays until Escape, the next pick, or a change
    ui.pinnedItem = null; ui.selectedItem = null;
    for (const id of refs.wires ?? []) if (store.state.wires.some(w => w.id === id) || store.state.jumpers.some(j => j.id === id)) ui.selectedWire = id;
    if (refs.parts?.length) ui.selected = refs.parts[0];
    refresh3d(); refreshPanels();
  }
  function rotateSelected() {
    const ref = ui.selected, p = store.state.parts[ref];
    if (!p) return;
    const rot = (p.rot + 90) % 360;
    // turn it about its own origin: the same position, checked in the new orientation
    const r = validatePlacement(ctx(), ref, p.origin, rot);
    if (r.ok) { store.dispatch({ type: 'rotatePart', ref, rot }); refresh(); }
    else toast(`${ref}: ${r.problems[0].message}`, 'bad');
  }

  // ---- tools: wires and jumpers
  const faceNow = () => sc.face;
  function holeUnder(clientX, clientY) {
    const p = sc.pick(clientX, clientY);
    return p ? index.nearest(p.page.x, p.page.y, 1.4) : null;
  }
  function finishWire(wire) {
    if (!wire) return;
    let shove = [], unresolved = [];
    if (ui.shove) ({ updates: shove, unresolved } = planShove(index, store.state.wires, { ...wire, id: '__new' }));
    const r = store.dispatch({ type: 'addWire', wire, shove });
    if (!r.ok) { toast(r.error, 'bad'); return; }
    if (shove.length) toast(`Shoved ${shove.map(u => u.id).join(', ')} aside`);
    if (unresolved.length) toast(`Could not push ${unresolved.map(u => u.id).join(', ')} aside; it still overlaps`, 'bad');
  }
  function clickTool(clientX, clientY) {
    const hole = holeUnder(clientX, clientY);
    if (ui.tool === 'wire') {
      if (!hole) return;
      if (!router.active) {
        const r = router.start({ holeId: hole.id, color: ui.color, gauge: ui.gauge, face: faceNow() });
        if (!r.ok) toast(r.error, 'bad');
      } else {
        const r = router.click(hole.id, faceNow());
        if (r.wire) finishWire(r.wire);
      }
      refresh();
    } else if (ui.tool === 'jumper') {
      if (!hole) return;
      if (!ui.jumperStart) { ui.jumperStart = hole.id; refresh3d(); return; }
      const straight = (() => { const a = index.byId(ui.jumperStart); return Math.abs(a.x - hole.x) < 1e-6 || Math.abs(a.y - hole.y) < 1e-6; })();
      const bend = straight ? null : (ui.bend ?? 'hv');
      const v = validateJumper(index, ui.jumperStart, hole.id, bend);
      if (!v.ok) {
        toast({ 'too-far': `That jumper reaches ${v.reach} holes (max 4)`, diagonal: 'Jumpers run straight or with one L, never diagonal', 'zero-length': 'Pick a different hole', 'bad-terminal': 'Pick holes on the card' }[v.problem] ?? 'Cannot place that jumper', 'bad');
      } else store.dispatch({ type: 'addJumper', jumper: { from: ui.jumperStart, to: hole.id, bend, face: faceNow() } });
      ui.jumperStart = null; ui.bend = null;
      refresh();
    } else {
      const q = sc.pick(clientX, clientY);
      const wiresInReach = store.state.wires.filter(w => w.id === ui.selectedWire || w.id === ui.hoverWire);
      let node = null;
      if (q) for (const w of wiresInReach) { const i = nodeAt(w, sc.face, q.page.x, q.page.y, 1.0); if (i >= 0) { node = { id: w.id, i }; break; } }
      const partHit = sc.raycast(clientX, clientY, sc.layers.parts.children).find(h => h.object.userData.ref);
      const g = q ? grabAt(index, store.state.wires, store.state.jumpers, sc.face, q.page.x, q.page.y) : null;
      if (node) { ui.selectedWire = node.id; ui.selectedNode = node; ui.selected = null; }
      else if (g) { ui.selectedWire = g.id; ui.selectedNode = null; ui.selected = null; }
      else if (partHit) { ui.selected = partHit.object.userData.ref; ui.selectedWire = null; ui.selectedNode = null; }
      else { ui.selected = null; ui.selectedWire = null; ui.selectedNode = null; }
      refresh();
    }
  }
  // ---- shove: move a whole wire or jumper over by whole holes
  const REFUSALS = { 'off-card': 'That would push it off the card', 'no-move': '', 'loop': 'Its two ends would land in one hole', 'bad-terminal': 'An end would land off a hole' };
  function shoveResult(id, dx, dy) {
    const w = store.state.wires.find(x => x.id === id);
    if (w) return shoveWire(index, w, dx, dy);
    const j = store.state.jumpers.find(x => x.id === id);
    return j ? shoveJumper(index, j, dx, dy) : { ok: false, problem: 'gone' };
  }
  function shoveCommit(id, dx, dy) {
    const r = shoveResult(id, dx, dy);
    if (!r.ok) { if (r.problem !== 'no-move') toast(REFUSALS[r.problem] ?? r.message ?? `Cannot shove that (${r.problem})`, 'bad'); return false; }
    const done = r.wire ? store.dispatch({ type: 'updateWire', id, wire: r.wire }) : store.dispatch({ type: 'updateJumper', id, jumper: r.jumper });
    if (!done.ok) { toast(done.error, 'bad'); return false; }
    return true;
  }
  // Shifting a run sideways keeps both soldered ends where they are; Shift (or a jumper) moves the whole thing.
  const isH = (a, b) => Math.abs(a.y - b.y) < 1e-6;
  function segmentResult(id, seg, k) {
    const w = store.state.wires.find(x => x.id === id);
    return w ? shoveSegment(index, w, seg, k) : { ok: false, problem: 'gone' };
  }
  function commitWire(id, r) {
    if (!r.ok) { if (r.problem !== 'no-move') toast(REFUSALS[r.problem] ?? r.message ?? `Cannot shove that (${r.problem})`, 'bad'); return false; }
    const done = store.dispatch({ type: 'updateWire', id, wire: r.wire });
    if (!done.ok) { toast(done.error, 'bad'); return false; }
    return true;
  }
  function reselect(id, mx, my) { const w = store.state.wires.find(x => x.id === id); ui.shoveSeg = w ? nearestSegment(w, sc.face, mx, my) : -1; }
  function segMid(id, seg) { const w = store.state.wires.find(x => x.id === id); const a = w.points[seg], b = w.points[seg + 1]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  // arrow keys move it one hole in that direction on the screen, whichever face or angle you are looking from
  function nudgeSelected(key) {
    const id = ui.selectedWire;
    const w = store.state.wires.find(x => x.id === id), j = store.state.jumpers.find(x => x.id === id);
    const h = index.byId(w ? w.points[0].holeId : j?.from);
    if (!h) return;
    const want = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    const s0 = sc.project({ x: h.x, y: h.y }, sc.face);
    let best = null, bestScore = -Infinity;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const s1 = sc.project({ x: h.x + dx * index.pitch, y: h.y + dy * index.pitch }, sc.face);
      const score = (s1.x - s0.x) * want[0] + (s1.y - s0.y) * want[1];
      if (score > bestScore) { bestScore = score; best = [dx, dy]; }
    }
    if (w) {
      let seg = ui.shoveSeg;
      if (!(seg >= 0 && seg + 1 < w.points.length)) {            // no run picked: the longest one on this face
        seg = -1; let len = 0;
        for (let i = 0; i + 1 < w.points.length; i++) { const a = w.points[i], b = w.points[i + 1]; if (a.face !== sc.face || b.face !== sc.face) continue; const l = Math.hypot(b.x - a.x, b.y - a.y); if (l > len) { len = l; seg = i; } }
      }
      if (seg >= 0) {
        const a = w.points[seg], b = w.points[seg + 1], h = isH(a, b);
        const across = h ? best[1] !== 0 : best[0] !== 0;          // the arrow points across the run
        if (across) {
          const m = segMid(id, seg), k = h ? best[1] : best[0];
          const r = segmentResult(id, seg, k);
          if (commitWire(id, r)) { reselect(id, m.x + (h ? 0 : k * index.pitch), m.y + (h ? k * index.pitch : 0)); refresh(); }
          return;
        }
      }
    }
    if (shoveCommit(id, best[0], best[1])) refresh();
  }
  // Delete what is selected: a node of a wire, else the wire or jumper, else the part.
  function deleteNode() {
    const n = ui.selectedNode, w = n && store.state.wires.find(x => x.id === n.id);
    if (!w) return false;
    const r = removeNode(index, w, n.i);
    if (!r.ok) { toast(r.message ?? `Cannot delete that node (${r.problem})`, 'bad'); return true; }
    store.dispatch(r.remove ? { type: 'removeWire', id: w.id } : { type: 'updateWire', id: w.id, wire: r.wire });
    ui.selectedNode = null; if (r.remove) ui.selectedWire = null;
    refresh();
    return true;
  }
  function deleteWire() {
    const id = ui.selectedWire;
    if (!id) return false;
    store.dispatch({ type: store.state.jumpers.some(j => j.id === id) ? 'removeJumper' : 'removeWire', id });
    ui.selectedWire = null; ui.selectedNode = null; refresh();
    return true;
  }
  function deletePart() {
    if (!(ui.selected && store.state.parts[ui.selected])) return false;
    store.dispatch({ type: 'removePart', ref: ui.selected }); ui.selected = null; refresh();
    return true;
  }
  function deleteSelection() { return deleteNode() || deletePart() || deleteWire(); }
  function setShove(on) {
    ui.shove = on;
    toast(on ? 'Shove ON: a wire you lay over another pushes it one hole aside' : 'Shove off');
    refreshPanels();
  }
  function setTool(t) {
    ui.shovePreview = null; ui.hoverWire = null;
    router.cancel();
    ui.tool = t; ui.jumperStart = null; ui.bend = null;
    refresh();
  }

  // ---- pointer input on the canvas
  const canvas = $('gl');
  let pd = null;
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });         // no browser autoscroll on a middle press
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    pd = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, button: e.button, orbit: e.button === 2 || e.altKey, middle: e.button === 1, moved: false, ref: null };
    if (e.button === 0 && ui.tool === 'select' && !e.altKey) {
      const hit = sc.raycast(e.clientX, e.clientY, sc.layers.parts.children).find(h => h.object.userData.ref);
      if (hit) pd.ref = hit.object.userData.ref;
    }
    if (e.button === 0 && ui.tool === 'select' && !pd.ref && !e.altKey) {
      const p = sc.pick(e.clientX, e.clientY);
      const g = p ? grabAt(index, store.state.wires, store.state.jumpers, sc.face, p.page.x, p.page.y) : null;
      if (g) {
        const id = g.id;
        pd.shove = { id, x: p.page.x, y: p.page.y, seg: g.seg };
        ui.selectedWire = id; ui.selected = null; ui.shoveSeg = pd.shove.seg; refresh3d();
      }
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (pd) {
      const dist = Math.hypot(e.clientX - pd.x, e.clientY - pd.y);
      if (!pd.moved && dist > 4) {
        pd.moved = true;
        if (pd.ref && !pd.orbit) startDrag(pd.ref, true);
      }
      if (pd.moved && pd.shove) {
        const p = sc.pick(e.clientX, e.clientY);
        if (p) {
          const dx = Math.round((p.page.x - pd.shove.x) / index.pitch), dy = Math.round((p.page.y - pd.shove.y) / index.pitch);
          const w = store.state.wires.find(x => x.id === pd.shove.id);
          pd.shove.whole = e.shiftKey || !w || pd.shove.seg < 0;
          if (pd.shove.whole) { pd.shove.dx = dx; pd.shove.dy = dy; ui.shovePreview = { id: pd.shove.id, dx, dy, result: shoveResult(pd.shove.id, dx, dy) }; }
          else {
            const a = w.points[pd.shove.seg], b = w.points[pd.shove.seg + 1];
            pd.shove.k = isH(a, b) ? dy : dx;
            ui.shovePreview = { id: pd.shove.id, k: pd.shove.k, result: pd.shove.k ? segmentResult(pd.shove.id, pd.shove.seg, pd.shove.k) : { ok: false, problem: 'no-move' } };
          }
          refresh3d();
        }
        return;
      }
      if (pd.moved) {
        if (ui.drag) updateDrag(e.clientX, e.clientY);
        else if (pd.middle || pd.orbit) {
          // Middle button pans, right button (or Alt) orbits. On both, Shift limits the movement to left-right and
          // Space to up-down; both together are free. Read live, so letting go of a key mid-drag limits the rest of the drag.
          const dx = e.clientX - pd.lx, dy = e.clientY - pd.ly;
          const limitX = e.shiftKey && !ui.space, limitY = ui.space && !e.shiftKey;
          const mx = limitY ? 0 : dx, my = limitX ? 0 : dy;
          if (pd.middle) sc.panBy(mx, my); else sc.orbitBy(mx, my);
        }
        else sc.panBy(e.clientX - pd.lx, e.clientY - pd.ly);
        pd.lx = e.clientX; pd.ly = e.clientY;
        camMoved();
        return;
      }
    }
    hover(e.clientX, e.clientY);
  });
  canvas.addEventListener('pointerup', e => {
    if (!pd) return;
    const was = pd;
    pd = null;
    if (ui.drag) { endDrag(true); return; }
    if (was.shove && was.moved) {
      ui.shovePreview = null;
      if (was.shove.whole) { if (shoveCommit(was.shove.id, was.shove.dx ?? 0, was.shove.dy ?? 0)) refresh(); else refresh3d(); return; }
      const id = was.shove.id, k = was.shove.k ?? 0, m = segMid(id, was.shove.seg), h = isH(...(() => { const w = store.state.wires.find(x => x.id === id); return [w.points[was.shove.seg], w.points[was.shove.seg + 1]]; })());
      if (commitWire(id, segmentResult(id, was.shove.seg, k))) { reselect(id, m.x + (h ? 0 : k * index.pitch), m.y + (h ? k * index.pitch : 0)); refresh(); } else refresh3d();
      return;
    }
    if (!was.moved && was.button === 0 && !was.orbit) clickTool(e.clientX, e.clientY);
  });
  canvas.addEventListener('pointerleave', () => { cursorChip(0, 0, false); ui.hover = null; hoverRing.visible = false; $('tip').hidden = true; $('readout').textContent = ''; sc.invalidate(); });
  canvas.addEventListener('dblclick', e => {
    if (ui.tool === 'wire' && router.active) { finishWire(router.finish()); refresh(); }
  });
  canvas.addEventListener('wheel', e => { e.preventDefault(); sc.zoomBy(e.deltaY > 0 ? 1.1 : 1 / 1.1); camMoved(); }, { passive: false });

  // a manual camera move leaves the preset; the zoom readout and the preset buttons follow
  function camMoved() { ui.cam = null; $('zoom').textContent = `${sc.zoomPercent()}%`; syncCam(); }
  function syncCam() { for (const b of document.querySelectorAll('[data-cam]')) b.setAttribute('aria-pressed', String(b.dataset.cam === ui.cam)); }
  function cursorChip(clientX, clientY, on) {
    const c = $('cursor-chip');
    c.hidden = !on || ui.tool === 'select';
    if (c.hidden) return;
    const r = $('stage').getBoundingClientRect();
    c.style.left = `${clientX - r.left + 16}px`;
    c.style.top = `${clientY - r.top - 26}px`;
    c.innerHTML = ui.tool === 'jumper' ? 'jumper' : ui.tool === 'select' ? '' : `<i class="swatch" style="background:#${WIRE_HEX[ui.color].toString(16).padStart(6, '0')}"></i>${ui.gauge} AWG`;
  }
  function hover(clientX, clientY) {
    cursorChip(clientX, clientY, true);
    if (ui.tool === 'select' && !pd && !ui.drag) {
      const q = sc.pick(clientX, clientY);
      const g = q ? grabAt(index, store.state.wires, store.state.jumpers, sc.face, q.page.x, q.page.y) : null;
      $('gl').style.cursor = g ? 'grab' : 'default';
      let grab = null;
      if (g && g.seg >= 0) {                                                // the nearest hole of that run to the cursor
        const w = store.state.wires.find(x => x.id === g.id), a = w.points[g.seg], b = w.points[g.seg + 1];
        const vx = b.x - a.x, vy = b.y - a.y, len = Math.hypot(vx, vy);
        const t = Math.max(0, Math.min(len, Math.round((((q.page.x - a.x) * vx + (q.page.y - a.y) * vy) / len) / index.pitch) * index.pitch));
        grab = { id: g.id, seg: g.seg, x: a.x + vx / len * t, y: a.y + vy / len * t };
      }
      const moved = (grab?.x ?? null) !== (ui.hoverGrab?.x ?? null) || (grab?.y ?? null) !== (ui.hoverGrab?.y ?? null) || (grab?.seg ?? null) !== (ui.hoverGrab?.seg ?? null);
      if ((g?.id ?? null) !== (ui.hoverWire ?? null) || moved) { ui.hoverWire = g?.id ?? null; ui.hoverGrab = grab; refresh3d(); }
    }
    if (sc.animating) return;
    const p = sc.pick(clientX, clientY);
    const hole = p ? index.nearest(p.page.x, p.page.y, 1.4) : null;
    const changed = (hole?.id ?? null) !== (ui.hover?.id ?? null);
    ui.hover = hole;
    if (hole) ui.lastHover = { x: hole.x, y: hole.y };       // kept when the pointer leaves, so a flip from the Front/Back button still knows where you were
    if (!hole) { hoverRing.visible = false; $('tip').hidden = true; $('readout').textContent = ''; sc.invalidate(); return; }
    const l = pageToLocal(hole.x, hole.y);
    hoverRing.rotation.x = -Math.PI / 2;
    hoverRing.position.set(l.x, sc.faceY(sc.face) + (sc.face === 'back' ? -0.07 : 0.07), l.z);
    hoverRing.visible = true;
    const text = infoAt(hole);
    $('readout').textContent = text;
    if (!ui.drag) showTip(clientX, clientY, text);
    if (changed && router.active) refresh3d();
    sc.invalidate();
  }

  // ---- shelf drag (from the panel onto the card)
  let shelfArm = null;
  $('shelf').addEventListener('pointerdown', e => {
    const card = e.target.closest('[data-act="part"]');
    if (!card) return;
    const ref = card.dataset.ref;
    if (store.state.parts[ref]) { select(ref); ui.cam = 'close'; sc.setPreset('close', (() => { const o = store.state.parts[ref].origin; const l = pageToLocal(o.x, o.y); return { x: l.x, z: l.z }; })()); refreshPanels(); return; }
    shelfArm = { ref, x: e.clientX, y: e.clientY };
  });
  document.addEventListener('pointermove', e => {
    if (shelfArm && !ui.drag && Math.hypot(e.clientX - shelfArm.x, e.clientY - shelfArm.y) > 4) { startDrag(shelfArm.ref, false); }
    if (ui.drag && !pd) updateDrag(e.clientX, e.clientY);
  });
  document.addEventListener('pointerup', () => {
    if (shelfArm && ui.drag && !pd) endDrag(true);
    shelfArm = null;
  });
  document.addEventListener('pointercancel', () => {     // an interrupted touch or a lost window: end it, drop nothing
    shelfArm = null;
    pd = null;
    if (ui.drag) endDrag(false);
  });

  // ---- panel and header clicks
  document.addEventListener('click', e => {
    if (lay.open && !e.target.closest('#layout-menu, #layout-btn')) closeLayoutMenu();
    if (dsg.open && !e.target.closest('#design-menu, #design-new-btn')) closeNewDesign();
    const t = e.target.closest('[data-act],[data-cam],[data-face],#save,#undo,#redo,#zoom-in,#zoom-out,#zoom,#toggle-ratsnest,#toggle-see,#toggle-names,#layout-btn,#design-open,#design-new-btn,#design-reload,#verify-btn');
    if (!t) return;
    if (t.id === 'design-open') { openFile(); return; }
    if (t.id === 'design-new-btn') { if (dsg.open) closeNewDesign(); else openNewDesign(); return; }
    if (t.id === 'design-reload') { reloadFromKicad(); return; }
    if (t.id === 'verify-btn') { if (vf.open) closeVerify(); else openVerify(); return; }
    if (t.id === 'layout-btn') { if (lay.open) closeLayoutMenu(); else openLayoutMenu(); return; }
    if (t.id === 'toggle-see') { ui.see = !ui.see; refresh3d(); refreshPanels(); return; }
    if (t.id === 'toggle-names') { ui.names = !ui.names; refresh3d(); refreshPanels(); return; }
    if (t.id === 'toggle-ratsnest') { ui.ratsnest = !ui.ratsnest; refresh3d(); refreshPanels(); return; }
    if (t.id === 'save') { save(); return; }
    if (t.id === 'undo') { router.cancel(); store.undo(); refresh(); return; }
    if (t.id === 'redo') { store.redo(); refresh(); return; }
    if (t.id === 'zoom-in' || t.id === 'zoom-out') { if (zoomGesture) { zoomGesture = false; return; } ui.cam = null; sc.zoomBy(t.id === 'zoom-in' ? 1 / 1.2 : 1.2); refreshPanels(); return; }
    if (t.id === 'zoom') { ui.cam = 'angled'; sc.setPreset('angled'); refreshPanels(); return; }
    if (t.dataset.cam) { ui.cam = t.dataset.cam; sc.setPreset(t.dataset.cam, ui.selected && store.state.parts[ui.selected] ? (() => { const o = store.state.parts[ui.selected].origin; const l = pageToLocal(o.x, o.y); return { x: l.x, z: l.z }; })() : undefined); refreshPanels(); return; }
    if (t.dataset.face) { setFace(t.dataset.face); return; }
    switch (t.dataset.act) {
      case 'spool': if (ui.tool === 'wire' && ui.color === t.dataset.color) { setTool('select'); break; }      // click the live spool again to put it down
        ui.color = t.dataset.color; setTool('wire'); break;
      case 'select-tool': setTool('select'); break;
      case 'jumper': setTool(ui.tool === 'jumper' ? 'select' : 'jumper'); break;
      case 'shove': setShove(!ui.shove); break;
      case 'stale-purge': {
        const r = store.dispatch({ type: 'removeStale' });
        if (!r.ok) { toast(r.error, 'bad'); break; }
        hideBanner(); refresh();
        save().then(ok => { if (ok) toast('Removed what no longer matches, and saved'); });
        break;
      }
      case 'banner-close': hideBanner(); break;
      case 'design-new': newDesign(($('design-name-input')?.value ?? '').trim()); break;
      case 'verify-run': runVerify(); break;
      case 'verify-copy': copyVerify(); break;
      case 'verify-download': downloadVerify(); break;
      case 'verify-close': closeVerify(); break;
      case 'beep-toggle': { const id = t.dataset.id; if (vf.checked.has(id)) vf.checked.delete(id); else vf.checked.add(id); saveTicks(); drawVerify(); break; }
      case 'layout-switch': switchTo(t.dataset.name); break;
      case 'history-restore': e.stopPropagation(); restoreFrom(t.dataset.file, t.dataset.stem); break;
      case 'layout-delete': e.stopPropagation(); deleteLayout(t.dataset.name); break;
      case 'layout-new': newBlank(($('layout-name-input')?.value ?? '').trim()); break;
      case 'layout-copy': saveCopy(($('layout-name-input')?.value ?? '').trim()); break;
      case 'layout-rename': renameLayout(($('layout-name-input')?.value ?? '').trim()); break;
      case 'del-wire': deleteWire(); break;
      case 'del-node': deleteNode(); break;
      case 'del-part': deletePart(); break;
      case 'gauge': ui.gauge = Number(t.dataset.gauge); refresh(); break;
      case 'sort': ui.sort = t.dataset.sort; refreshPanels(); break;
      case 'checks-toggle': ui.checksOpen = !ui.checksOpen; refreshPanels(); break;
      case 'item': {
        const id = t.dataset.id;
        ui.pinnedItem = ui.pinnedItem === id ? null : id;       // click again to let go
        ui.selectedItem = ui.pinnedItem;
        ui.highlight = null;
        refresh3d(); refreshPanels();
        break;
      }
      case 'check': highlight(D.checks.errors[Number(t.dataset.k)]?.refs ?? {}); break;
      default: break;
    }
  });

  async function setFace(f) {
    router.cancel();
    ui.jumperStart = null;
    await sc.setFace(f, { focus: ui.lastHover });         // carry the view over to where you were looking
    refresh();
  }

  // ---- designs: Open... is the server's own file dialog; New... makes a starter project. Both save and verify your layout first.
  const dsg = { open: false, busy: false, error: '' };
  const DESIGN_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
  const post = (url, body = {}) => fetchJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ProtoSnap': '1' }, body: JSON.stringify(body) });
  function drawNewDesign() {
    const typed = $('design-name-input')?.value ?? '', focused = !$('design-menu').hidden && document.activeElement?.id === 'design-name-input';
    renderNewDesign($('design-menu'), { error: dsg.error });
    const box = $('design-name-input');
    if (box && typed) box.value = typed;                                  // a redraw must not eat what you are typing
    if (box && (focused || !typed)) box.focus();
  }
  function openNewDesign() { closeLayoutMenu(); dsg.open = true; dsg.error = ''; $('design-menu').hidden = false; $('design-new-btn').setAttribute('aria-expanded', 'true'); drawNewDesign(); }
  function closeNewDesign() { dsg.open = false; $('design-menu').hidden = true; $('design-new-btn').setAttribute('aria-expanded', 'false'); }
  const refusal = r => (r.status === 404 || r.status === 405
    ? 'Your ProtoSnap server is older than this page. Stop it, run `make protosnap` again, and reload.'
    : (r.body?.error ?? `The server refused (${r.status})`));
  async function openFile() {
    if (dsg.busy) return;
    dsg.busy = true;
    $('design-open').disabled = true;
    try {
      if (!(await secureCurrent('opening another design'))) return;
      toast('A file window is open: choose a KiCad project (.kicad_pro)');
      const r = await post('/api/open-file');
      if (!r.ok) { toast(refusal(r), 'bad'); return; }
      if (r.body?.cancelled) return;
      location.reload();
    } finally { dsg.busy = false; $('design-open').disabled = false; }
  }
  async function newDesign(name) {
    if (dsg.busy) return;
    if (!DESIGN_RE.test(name)) { dsg.error = 'Name it with letters, digits, _ and - (40 at most, starting with a letter or digit)'; drawNewDesign(); return; }
    dsg.busy = true;
    try {
      if (!(await secureCurrent('starting a new design'))) return;
      const r = await post('/api/new-design', { name });
      if (!r.ok) { dsg.error = refusal(r); drawNewDesign(); return; }
      location.reload();
    } finally { dsg.busy = false; }
  }
  async function reloadFromKicad() { if (await save()) location.reload(); }

  // ---- verify: the sign-off report, re-run on every change while it is open
  const vKey = () => `protosnap.verify.${project.name}.${store.layoutName ?? ''}`;
  const loadTicks = fp => { try { const o = JSON.parse(localStorage.getItem(vKey()) ?? 'null'); return o && o.fp === fp ? new Set(o.checked) : new Set(); } catch (e) { return new Set(); } };
  const saveTicks = () => { try { localStorage.setItem(vKey(), JSON.stringify({ fp: vf.report.fingerprint, checked: [...vf.checked] })); } catch (e) { /* private mode: ticks last for this visit only */ } };
  const vStale = () => !!vf.report && fingerprint(project, store.state) !== vf.report.fingerprint;
  function updateVerifyBadge() {
    const b = $('verify-badge');
    if (!vf.report) { b.textContent = ''; b.className = 'vb'; return; }
    const stale = vStale();
    b.textContent = stale ? 'stale' : vf.report.verdict === 'pass' ? 'PASS' : 'FAIL';
    b.className = `vb ${stale ? 'stale' : vf.report.verdict}`;
  }
  function drawVerify() {
    const acc = $('verify-body').querySelector('details[data-testid="verify-beep-acc"]');
    if (acc) vf.beepOpen = acc.open;                          // read the fold as it is now, not as the (late) toggle event said
    const scroll = $('verify-panel').scrollTop;
    renderVerify($('verify-body'), vf.report, { checked: vf.checked, project, layoutName: store.layoutName, stale: vStale(), beepOpen: vf.beepOpen });
    $('verify-panel').scrollTop = scroll;
  }
  function runVerify() {
    vf.report = verify(project, index, store.state, { layoutName: store.layoutName });
    vf.checked = loadTicks(vf.report.fingerprint);
    if (vf.open) drawVerify();
    updateVerifyBadge();
  }
  $('verify-body').addEventListener('toggle', e => { if (e.target.matches?.('details[data-testid="verify-beep-acc"]')) vf.beepOpen = e.target.open; }, true);
  function openVerify() { runVerify(); vf.open = true; $('verify-panel').hidden = false; drawVerify(); $('verify-panel').scrollTop = 0; }
  function closeVerify() { vf.open = false; $('verify-panel').hidden = true; }
  const verifyMarkdown = () => reportMarkdown(vf.report, { project, layoutName: store.layoutName, generated: new Date().toISOString().slice(0, 16).replace('T', ' ') });
  async function copyVerify() {
    try { await navigator.clipboard.writeText(verifyMarkdown()); toast('Report copied as Markdown'); } catch (e) { toast('Could not copy; use Download instead', 'bad'); }
  }
  function downloadVerify() {
    const safe = s => String(s ?? '').replace(/[^A-Za-z0-9._-]+/g, '_');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([verifyMarkdown()], { type: 'text/markdown' }));
    a.download = `verify-${safe(project.name)}-${safe(store.layoutName)}-${vf.report.fingerprint}.md`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---- the zoom buttons keep zooming while they are held (the click that follows a hold is ignored)
  let zoomGesture = false, zoomHold = null;
  for (const id of ['zoom-in', 'zoom-out']) {
    const dir = id === 'zoom-in' ? 1 / 1.2 : 1.2, rep = id === 'zoom-in' ? 1 / 1.05 : 1.05;
    $(id).addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      zoomGesture = true;
      ui.cam = null; sc.zoomBy(dir); refreshPanels();
      clearInterval(zoomHold); clearTimeout(zoomHold);
      zoomHold = setTimeout(() => { zoomHold = setInterval(() => { sc.zoomBy(rep); camMoved(); }, 45); }, 350);
    });
    const stop = () => { clearInterval(zoomHold); clearTimeout(zoomHold); zoomHold = null; setTimeout(() => { zoomGesture = false; }, 0); };
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) $(id).addEventListener(ev, stop);
    $(id).addEventListener('keydown', () => { zoomGesture = false; });
  }

  // ---- layouts: named snapshots you can start, copy, rename, delete and swap between
  const LAYOUT_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,59}$/;
  const layoutOk = n => LAYOUT_RE.test(n) && !n.includes('..') && !/[ .]$/.test(n);
  const lay = { open: false, list: [], error: '', armed: null, prev: null, busy: false };
  const setLayoutBtn = () => { $('layout-name').textContent = store.layoutName ?? ''; };
  // false when the server is older than this page (no snapshot API): then nothing below may replace a layout
  async function loadLayouts() { const r = await fetchJson('/api/layouts'); lay.ok = r.ok && Array.isArray(r.body?.layouts); lay.list = lay.ok ? r.body.layouts : []; return lay.ok; }
  async function drawLayoutMenu() {
    await loadLayouts();
    if (!lay.ok) { renderLayoutMenu($('layout-menu'), { oldServer: true }); return; }
    const h = await fetchJson('/api/history');
    const typed = $('layout-name-input')?.value ?? '', focused = document.activeElement?.id === 'layout-name-input';
    renderLayoutMenu($('layout-menu'), { layouts: lay.list, active: store.layoutName, error: lay.error, armed: lay.armed, history: h.ok ? h.body.history : [] });
    const box = $('layout-name-input');
    if (box && typed) box.value = typed;
    if (box && focused) box.focus();
  }
  const sizes = d => [Object.keys(d?.parts ?? {}).length, (d?.wires ?? []).length, (d?.jumpers ?? []).length].join('/');
  // Saves the layout you are on, then reads the snapshot back and checks it holds what the page holds.
  // Only then may the page replace it. Anything less and nothing changes.
  async function secureCurrent(why) {
    if (!(await loadLayouts())) { toast('This page is newer than its server: restart `make protosnap`. Nothing was changed.', 'bad'); return false; }
    if (!(await save())) return false;
    const r = await fetchJson(`/api/layouts/${encodeURIComponent(store.layoutName)}`);
    if (!r.ok || sizes(r.body) !== sizes(store.state)) {
      toast(`Could not confirm "${store.layoutName}" is safely stored, so ${why} was cancelled. Nothing was changed.`, 'bad');
      return false;
    }
    return true;
  }
  async function openLayoutMenu() { if (typeof closeNewDesign === 'function') closeNewDesign(); lay.open = true; lay.error = ''; lay.armed = null; $('layout-menu').hidden = false; $('layout-btn').setAttribute('aria-expanded', 'true'); await save(); await drawLayoutMenu(); }   // saved first, so the layout you are on is in the list with true counts
  function closeLayoutMenu() { lay.open = false; lay.armed = null; $('layout-menu').hidden = true; $('layout-btn').setAttribute('aria-expanded', 'false'); }
  const nameTaken = n => lay.list.some(l => l.name.toLowerCase() === n.toLowerCase());
  const layoutFail = msg => { lay.error = msg; drawLayoutMenu(); };
  function leaveEverything() { router.cancel(); ui.jumperStart = null; ui.selected = ui.selectedWire = ui.selectedNode = ui.selectedItem = ui.pinnedItem = ui.highlight = ui.hoverWire = ui.hoverGrab = null; }

  // Everything below saves the layout you are leaving first, so nothing typed a moment ago is lost.
  async function switchTo(name) {
    if (lay.busy || name === store.layoutName) { closeLayoutMenu(); return; }
    lay.busy = true;
    try {
      if (!(await secureCurrent('the swap'))) return;
      const r = await fetchJson(`/api/layouts/${encodeURIComponent(name)}`);
      if (!r.ok) { toast(`Could not open "${name}": ${r.body?.error ?? r.status}`, 'bad'); return; }
      const from = store.layoutName;
      try { store.reset(r.body, name); } catch (e) { toast(`"${name}" cannot be loaded: ${e.message}`, 'bad'); return; }
      lay.prev = from; leaveEverything(); announceStale(true); setLayoutBtn(); closeLayoutMenu(); refresh();
      await save();
      toast(`Switched to ${name}`);
    } finally { lay.busy = false; }
  }
  async function newBlank(typed) {
    if (lay.busy) return;
    await loadLayouts();
    let name = typed;
    if (!name) { let n = lay.list.length + 1; while (nameTaken(`Layout ${n}`)) n++; name = `Layout ${n}`; }
    if (!layoutOk(name)) return layoutFail('Use letters, digits, space and _ . - (60 characters at most, starting with a letter or digit)');
    if (nameTaken(name)) return layoutFail(`"${name}" already exists`);
    lay.busy = true;
    try {
      if (!(await secureCurrent('starting a new layout'))) return;
      const from = store.layoutName;
      store.reset(null, name);
      lay.prev = from; leaveEverything(); announceStale(true); setLayoutBtn(); closeLayoutMenu(); refresh();
      await save();
      toast(`Started ${name}; ${from} is kept`);
    } finally { lay.busy = false; }
  }
  async function saveCopy(name) {
    if (lay.busy) return;
    await loadLayouts();
    if (!layoutOk(name)) return layoutFail('Name it with letters, digits, space and _ . - (60 at most, starting with a letter or digit)');
    if (nameTaken(name)) return layoutFail(`"${name}" already exists`);
    lay.busy = true;
    try {
      if (!(await secureCurrent('the copy'))) return;
      const from = store.layoutName;
      store.setLayoutName(name);
      lay.prev = from; setLayoutBtn(); closeLayoutMenu();
      await save();
      toast(`Saved a copy as ${name}; ${from} is kept`);
    } finally { lay.busy = false; }
  }
  async function renameLayout(name) {
    if (lay.busy) return;
    await loadLayouts();
    if (!layoutOk(name)) return layoutFail('Name it with letters, digits, space and _ . - (60 at most, starting with a letter or digit)');
    if (nameTaken(name) && name.toLowerCase() !== store.layoutName.toLowerCase()) return layoutFail(`"${name}" already exists`);
    lay.busy = true;
    try {
      if (!(await secureCurrent('the rename'))) return;
      const old = store.layoutName;
      store.setLayoutName(name);
      const ok = await save();
      const back = ok && await fetchJson(`/api/layouts/${encodeURIComponent(name)}`);
      if (!ok || !back.ok || sizes(back.body) !== sizes(store.state)) { store.setLayoutName(old); toast('Could not confirm the renamed layout is stored, so the rename was cancelled. Nothing was changed.', 'bad'); return; }
      if (old.toLowerCase() !== name.toLowerCase()) await fetchJson(`/api/layouts/${encodeURIComponent(old)}`, { method: 'DELETE', headers: { 'X-ProtoSnap': '1' } });
      if (lay.prev === old) lay.prev = name;
      setLayoutBtn(); closeLayoutMenu();
      toast(`Renamed ${old} to ${name}`);
    } finally { lay.busy = false; }
  }
  async function deleteLayout(name) {
    if (name === store.layoutName || !lay.ok) return;
    if (lay.armed !== name) { lay.armed = name; drawLayoutMenu(); return; }          // the first click only arms it
    lay.armed = null;
    const r = await fetchJson(`/api/layouts/${encodeURIComponent(name)}`, { method: 'DELETE', headers: { 'X-ProtoSnap': '1' } });
    if (!r.ok) toast(`Could not delete "${name}": ${r.body?.error ?? r.status}`, 'bad');
    if (lay.prev === name) lay.prev = null;
    drawLayoutMenu();
  }
  // Open a recent save from the safety net as its own layout. The layout you are on is kept first.
  async function restoreFrom(file, stem) {
    if (lay.busy) return;
    lay.busy = true;
    try {
      if (!(await secureCurrent('the restore'))) return;
      const r = await fetchJson(`/api/history/${encodeURIComponent(file)}`);
      if (!r.ok) { toast(`Could not read that save: ${r.body?.error ?? r.status}`, 'bad'); return; }
      const t = new Date(); const stamp = [t.getHours(), t.getMinutes(), t.getSeconds()].map(n => String(n).padStart(2, '0')).join('-');
      const base = `Restored ${String(stem).replace(/-deleted$/, '').replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, 30) || 'layout'} ${stamp}`.replace(/[ .]+$/, '');
      let name = base, n = 2; while (nameTaken(name)) name = `${base} ${n++}`;
      const from = store.layoutName;
      try { store.reset(r.body, name); } catch (e) { toast(`That save cannot be loaded: ${e.message}`, 'bad'); return; }
      lay.prev = from; leaveEverything(); announceStale(true); setLayoutBtn(); closeLayoutMenu(); refresh();
      await save();
      toast(`Restored as ${name}; ${from} is kept`);
    } finally { lay.busy = false; }
  }
  setLayoutBtn();

  // ---- Space held = lock a right-drag pan to Y. It must not scroll the page, but must still press a focused button.
  document.addEventListener('keydown', e => {
    if (e.code !== 'Space') return;
    ui.space = true;
    if (!e.target.closest?.('button, input, textarea, select, a, [role="button"], [contenteditable]')) e.preventDefault();
  });
  document.addEventListener('keyup', e => { if (e.code === 'Space') ui.space = false; });
  window.addEventListener('blur', () => { ui.space = false; });

  // ---- keyboard
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's') {        // the browser's own Save page is never wanted here
      e.preventDefault();
      save().then(ok => { if (ok) toast('Saved'); });
      return;
    }
    if (e.target.matches?.('input, textarea')) { if (e.key === 'Escape') { closeLayoutMenu(); closeNewDesign(); } return; }
    if (e.key === 'Escape' && vf.open) { closeVerify(); return; }
    if (e.key === 'Escape' && lay.open) { closeLayoutMenu(); return; }
    if (e.key === 'Escape' && dsg.open) { closeNewDesign(); return; }
    const meta = e.metaKey || e.ctrlKey;
    if (meta && e.key.toLowerCase() === 'z') { e.preventDefault(); router.cancel(); if (e.shiftKey) store.redo(); else store.undo(); refresh(); return; }
    if (meta) return;
    switch (e.key) {
      case 'Escape':      // cancels what you are doing; pressed again it drops what you were holding; again, the tool
        if (ui.drag) { endDrag(false); break; }
        if (router.active || ui.jumperStart) { router.cancel(); ui.jumperStart = null; refresh(); break; }
        if (ui.pinnedItem || ui.highlight || ui.selected || ui.selectedWire || ui.selectedItem) {
          ui.pinnedItem = ui.highlight = ui.selected = ui.selectedWire = ui.selectedItem = null; refresh(); break;
        }
        if (ui.tool !== 'select') { setTool('select'); break; }      // last step out of Wire or Jumper; the pen is remembered
        break;
      case 'r': case 'R':
        if (ui.drag) { ui.drag.rot = (ui.drag.rot + 90) % 360; if (ui.drag.last) updateDrag(ui.drag.last.x, ui.drag.last.y); }
        else rotateSelected();
        break;
      case 'Tab':
        if (router.active) { e.preventDefault(); router.toggleBend(); refresh3d(); }
        else if (ui.tool === 'jumper' && ui.jumperStart) { e.preventDefault(); ui.bend = ui.bend === 'vh' ? 'hv' : 'vh'; toast(`Jumper bend: ${ui.bend === 'vh' ? 'vertical first' : 'horizontal first'}`); }
        break;
      case 'Backspace':
        if (router.active) { e.preventDefault(); router.undoPoint(); refresh(); }
        else { e.preventDefault(); deleteSelection(); }
        break;
      case 'Delete': deleteSelection(); break;
      case 'f': case 'F': setFace(sc.face === 'front' ? 'back' : 'front'); break;
      case '1': ui.cam = 'top'; sc.setPreset('top'); refreshPanels(); break;
      case '2': ui.cam = 'angled'; sc.setPreset('angled'); refreshPanels(); break;
      case '3': ui.cam = 'close'; sc.setPreset('close', ui.hover ? (() => { const l = pageToLocal(ui.hover.x, ui.hover.y); return { x: l.x, z: l.z }; })() : undefined); refreshPanels(); break;
      case 'y': case 'Y': if (vf.open) closeVerify(); else openVerify(); break;
      case 'q': case 'Q': if (lay.prev) switchTo(lay.prev); else toast('No other layout to swap to yet'); break;
      case 't': case 'T': ui.see = !ui.see; refresh3d(); refreshPanels(); break;
      case 'l': case 'L': ui.names = !ui.names; refresh3d(); refreshPanels(); break;
      case 'n': case 'N': ui.ratsnest = !ui.ratsnest; refresh3d(); refreshPanels(); break;
      case 'w': setTool('wire'); break;
      case 'j': setTool('jumper'); break;
      case 's': case 'S': setShove(!ui.shove); break;
      case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown':
        if (ui.tool === 'select' && ui.selectedWire) { e.preventDefault(); nudgeSelected(e.key); }
        break;
      case 'v': setTool('select'); break;
      default: break;
    }
  });
  document.addEventListener('pointermove', e => { if (ui.drag) ui.drag.last = { x: e.clientX, y: e.clientY }; });

  // an edit made inside the autosave delay must survive the tab going away
  window.addEventListener('pagehide', () => {
    if (!dirty) return;
    fetch('/api/layout', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-ProtoSnap': '1' }, body: JSON.stringify(store.serialize()) });
  });

  // ---- a banner when a saved layout no longer matches the netlist
  function announceStale(clear = false) {
    if (clear) hideBanner();
    const s = store.stale;
    const stale = s.parts.length + s.wires.length + s.jumpers.length;
    if (store.netlistChanged || stale) {
      showBanner(`${store.netlistChanged ? 'The netlist changed since this layout was saved. ' : ''}${stale ? `${stale} item${stale > 1 ? 's' : ''} no longer match${stale > 1 ? '' : 'es'} the netlist (${[...s.parts, ...s.wires, ...s.jumpers].join(', ')}); kept, not removed.` : ''}`, { purge: stale > 0 });
    }
  }
  announceStale(false);

  refresh();
  sc.setPreset('angled');
  refreshPanels();

  // ---- hooks for the e2e suite and for scripting
  window.__protosnap = {
    project, index, store, scene: sc, ui,
    ready: Promise.resolve(),
    derived: () => D,
    checks: () => D.checks,
    items: () => D.items,
    done: () => [...D.doneIds],
    screenOfHole: (id, face) => { const h = index.byId(id); return sc.project({ x: h.x, y: h.y }, face ?? sc.face); },
    screenOfPart: ref => { const p = store.state.parts[ref]; return p ? sc.project(p.origin, 'front', 4) : null; },
    save, setTool, setFace, select, highlight,
    highlightedHoles: () => ringList().map(r => r.id),
    shoveHandles: () => hlGroup.children.filter(g => g.children.length === 4).length,
    lanes: () => Object.fromEntries([...laneView].filter(([, v]) => v.count > 1)),
    autosavePending: () => saveTimer !== null,
    verifyReport: () => vf.report, verifyMarkdown: () => (vf.report ? verifyMarkdown() : ''),
    handlePos: () => ui.hoverGrab ? { x: ui.hoverGrab.x, y: ui.hoverGrab.y } : null,
    nodeMarkers: () => hlGroup.children.filter(m => m.userData.node).length,
    seeThrough: (holeId, view) => { const h = index.byId(holeId), l = pageToLocal(h.x, h.y); return sc.seeThrough(l.x, l.z, view); },
    ratsnest: () => {
      const bars = ratsGroup.children.flatMap(g => g.children);
      const radii = bars.map(b => b.userData.radius);
      return { count: bars.length, visible: ratsGroup.visible && ui.ratsnest, minRadius: Math.min(...radii, Infinity), maxRadius: Math.max(...radii, 0),
        onTop: bars.length > 0 && bars.every(b => b.material.depthTest === false) };
    },
    holeInfo: id => infoAt(index.byId(id)),
    router,
    partsLoaded: () => [...partGroups.keys()],
    wireTags: () => ({ shown: tagGroup.visible, ids: tagGroup.children.map(c => c.userData.tagFor),
      spots: tagGroup.children.map(c => ({ id: c.userData.tagFor, x: c.position.x, z: c.position.z, face: c.userData.face })) }),
    partModel: ref => partGroups.get(ref)?.userData.model ?? null,
    partColours: ref => partGroups.get(ref)?.userData.colours ?? [],
    // where a model's pin legs end, in footprint coordinates (the legs are the only geometry that reaches 3 mm below the board)
    partPinTips: ref => {
      const p = partGroups.get(ref)?.userData.geometry?.attributes.position;
      if (!p) return [];
      const tips = [];
      for (let i = 0; i < p.count; i++) {
        if (p.getY(i) > -2.99) continue;
        const x = p.getX(i), z = p.getZ(i);
        const t = tips.find(q => Math.hypot((q.x0 + q.x1) / 2 - x, (q.z0 + q.z1) / 2 - z) < 0.9);
        if (t) { t.x0 = Math.min(t.x0, x); t.x1 = Math.max(t.x1, x); t.z0 = Math.min(t.z0, z); t.z1 = Math.max(t.z1, z); }
        else tips.push({ x0: x, x1: x, z0: z, z1: z });
      }
      tips.forEach(t => { t.x = (t.x0 + t.x1) / 2; t.z = (t.z0 + t.z1) / 2; });
      return tips.map(t => ({ x: t.x, y: t.z }));
    },
    partPadMisses: refs => refs.flatMap(ref => {
      const spec = project.footprints[project.guest.parts.find(q => q.ref === ref).footprint], tips = window.__protosnap.partPinTips(ref);
      return spec.pads.filter(pd => !tips.some(t => Math.hypot(t.x - pd.x, t.y - pd.y) < 0.1)).map(pd => `${ref}.${pd.num}`);
    }),
    toast,
  };
  document.body.dataset.ready = '1';
}

main().catch(e => {
  console.error(e);
  const b = document.getElementById('banner');
  if (b) { b.hidden = false; b.textContent = `ProtoSnap failed to start: ${e.message}`; }
  document.body.dataset.error = e.message;
});
