// Wires, jumpers and ratsnest lines as 3D objects, in board coordinates (page minus 20 mm).
// A wire is an insulated tube lying 0.12 mm off its face, rising over each wire it crosses; it goes
// through the plated hole at a face change; its stripped ends are tinned and soldered at the holes.
import * as THREE from 'three';
import { GAUGES } from './wires.js';
import { jumperPath } from './wires.js';

export const WIRE_HEX = { red: 0xD8362F, black: 0x1B1B1F, blue: 0x2F62D8, green: 0x2E9E4F, yellow: 0xE8C531, white: 0xF2F2EE };
const TOP = 1.53;
const TIN = new THREE.MeshStandardMaterial({ color: 0xd6d9dd, roughness: 0.25, metalness: 1 });
const L = (p) => ({ x: p.x - 20, z: p.y - 20 });

function fillet(pts, rad) {
  const cp = new THREE.CurvePath();
  let prev = pts[0].clone();
  for (let k = 1; k < pts.length - 1; k++) {
    const a = pts[k - 1], b = pts[k], c = pts[k + 1];
    const d = Math.min(rad, a.distanceTo(b) / 2, b.distanceTo(c) / 2);
    const p1 = b.clone().add(a.clone().sub(b).normalize().multiplyScalar(d)), p2 = b.clone().add(c.clone().sub(b).normalize().multiplyScalar(d));
    if (prev.distanceTo(p1) > 1e-4) cp.add(new THREE.LineCurve3(prev, p1));
    cp.add(new THREE.QuadraticBezierCurve3(p1, b.clone(), p2));
    prev = p2;
  }
  cp.add(new THREE.LineCurve3(prev, pts[pts.length - 1].clone()));
  return cp;
}

const sideY = (face, h) => (face === 'back' ? -h : TOP + h);

function segments(wire) {
  const segs = [];
  const pts = wire.points || [];
  for (let i = 0; i + 1 < pts.length; i++) {
    if (pts[i].face !== pts[i + 1].face) continue;
    if (Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) < 1e-6) continue;
    segs.push({ face: pts[i].face, a: L(pts[i]), b: L(pts[i + 1]) });
  }
  return segs;
}

// offsets: { [segmentIndex]: mm } sideways, so two wires sharing a row lie side by side
export function buildWire(wire, { earlier = [], ghost = false, selected = false, open = false, offsets = {} } = {}) {
  const r = (GAUGES[wire.gauge]?.dia ?? 0.55) / 2, h = r + 0.12;
  const group = new THREE.Group();
  group.userData = { wireId: wire.id };
  const pts = wire.points;
  const out = [];
  const others = earlier.flatMap(w => segments(w).map(s => ({ ...s, r: (GAUGES[w.gauge]?.dia ?? 0.55) / 2 })));
  for (let k = 0; k + 1 < pts.length; k++) {
    const A = pts[k], B = pts[k + 1];
    const a = L(A), b = L(B);
    if (A.face !== B.face) {      // through the hole: from one face to the other
      if (!out.length) out.push(new THREE.Vector3(a.x, sideY(A.face, h), a.z));
      out.push(new THREE.Vector3(a.x, sideY(B.face, h), a.z));
      continue;
    }
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-6) continue;
    const dx = (b.x - a.x) / len, dz = (b.z - a.z) / len;
    const hor = Math.abs(dz) < 1e-6;
    const cr = [];
    for (const o of others) {
      if (o.face !== A.face) continue;
      const oh = Math.abs(o.b.z - o.a.z) < 1e-6;
      if (oh === hor) continue;
      const X = hor ? o.a.x : a.x, Z = hor ? a.z : o.a.z;
      const t = hor ? (X - a.x) / (b.x - a.x) : (Z - a.z) / (b.z - a.z);
      const u = hor ? (Z - o.a.z) / (o.b.z - o.a.z) : (X - o.a.x) / (o.b.x - o.a.x);
      if (t > 0.02 && t < 0.98 && u >= -0.01 && u <= 1.01) cr.push([t * len, o.r]);
    }
    cr.sort((m, n) => m[0] - n[0]);
    const s0 = out.length === 0 || k === 0 ? Math.min(1.1, len / 2) : 0, s1 = k === pts.length - 2 ? Math.max(len - 1.1, len / 2) : len;
    // sideways is a fixed direction on the card (toward larger y for a run along x, larger x for a run along y),
    // never relative to which way the wire was drawn: two wires drawn in opposite directions must still part ways
    const off = offsets[k] ?? 0;
    const alongX = Math.abs(A.y - B.y) < 1e-6;
    const q0 = L(A), q1 = L({ x: A.x + (alongX ? 0 : 1), y: A.y + (alongX ? 1 : 0) });
    const ql = Math.hypot(q1.x - q0.x, q1.z - q0.z) || 1, nx = (q1.x - q0.x) / ql, nz = (q1.z - q0.z) / ql;
    const at = (t, y, o) => new THREE.Vector3(a.x + dx * t + nx * o, sideY(A.face, y), a.z + dz * t + nz * o);
    const termStart = k === 0, termEnd = k === pts.length - 2;
    const ramp = Math.min(2.0, (s1 - s0) / 3);                    // the soldered end stays on its hole, then eases out to the lane
    const lo = off && ramp > 0 ? s0 + ramp + 0.05 : s0 + 0.05, hi = off && ramp > 0 ? s1 - ramp - 0.05 : s1 - 0.05;
    if (!out.length) out.push(at(s0, h, termStart ? 0 : off));
    if (off && ramp > 0) out.push(at(s0 + ramp, h, off));
    for (const [t, wr] of cr) {
      const bump = 2 * wr + 0.08;
      for (const [dt, dy] of [[-1.7, 0], [-0.75, bump], [0.75, bump], [1.7, 0]]) {
        const tt = Math.min(Math.max(t + dt, lo), Math.max(lo, hi));
        out.push(at(tt, h + dy, off));
      }
    }
    if (off && ramp > 0) out.push(at(s1 - ramp, h, off));
    out.push(at(s1, h, termEnd ? 0 : off));
  }
  if (out.length < 2) return group;
  const mat = new THREE.MeshPhysicalMaterial({ color: WIRE_HEX[wire.color] ?? 0x888888, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.4,
    envMapIntensity: 0.5, transparent: ghost || selected, opacity: ghost ? 0.5 : 1,
    emissive: selected ? 0xffb454 : 0x000000, emissiveIntensity: selected ? 0.45 : 0 });
  const tube = new THREE.Mesh(new THREE.TubeGeometry(fillet(out, 1.0), Math.max(24, Math.round(out.length * 14)), r, 10, false), mat);
  tube.castShadow = !ghost;
  tube.userData.wireId = wire.id;
  group.add(tube);
  const first = pts[0], last = pts[pts.length - 1];
  const tips = [[first, out[0]], ...(open ? [] : [[last, out[out.length - 1]]])];
  for (const [p, e] of tips) {
    const f = L(p);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), mat);
    cap.position.copy(e);
    group.add(cap);
    const hole = new THREE.Vector3(f.x, sideY(p.face, 0.25), f.z);
    const tip = new THREE.Mesh(new THREE.TubeGeometry(fillet([e.clone(), hole.clone().lerp(e, 0.25).setY(sideY(p.face, h * 0.9)), hole, new THREE.Vector3(f.x, p.face === 'back' ? 1.2 : -1.2 + TOP, f.z)], 0.4), 16, 0.14, 8, false), TIN);
    group.add(tip);
    if (!ghost) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.78, 0.5, 20), TIN);
      cone.position.set(f.x, sideY(p.face, 0.25), f.z);
      if (p.face === 'back') cone.rotation.x = Math.PI;
      group.add(cone);
    }
  }
  return group;
}

export function buildJumper(index, jumper, { bad = false, selected = false } = {}) {
  const group = new THREE.Group();
  group.userData = { wireId: jumper.id };
  const path = jumperPath(index, jumper);
  if (path.length < 2) return group;
  const back = jumper.face === 'back';
  const sgn = back ? -1 : 1, base = back ? 0 : TOP;
  const pts = path.map(L);
  const v = [new THREE.Vector3(pts[0].x, base - sgn * 1.2, pts[0].z)];
  for (const p of pts) v.push(new THREE.Vector3(p.x, base + sgn * 1.5, p.z));
  v.push(new THREE.Vector3(pts[pts.length - 1].x, base - sgn * 1.2, pts[pts.length - 1].z));
  const mat = bad ? new THREE.MeshStandardMaterial({ color: 0xff5a4f, emissive: 0xff3020, emissiveIntensity: 0.5, transparent: true, opacity: 0.6 })
    : new THREE.MeshStandardMaterial({ color: 0xd6d9dd, roughness: 0.25, metalness: 1, emissive: selected ? 0xffb454 : 0x000000, emissiveIntensity: selected ? 0.45 : 0 });
  const tube = new THREE.Mesh(new THREE.TubeGeometry(fillet(v, 1.1), 80, 0.32, 10, false), mat);
  tube.castShadow = !bad;
  tube.userData.wireId = jumper.id;
  group.add(tube);
  for (const p of [pts[0], pts[pts.length - 1]]) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.8, 0.5, 20), TIN);
    cone.position.set(p.x, base + sgn * 0.25, p.z);
    if (back) cone.rotation.x = Math.PI;
    group.add(cone);
  }
  return group;
}

const netColor = name => {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return new THREE.Color().setHSL((h % 360) / 360, 0.85, 0.6);
};
export { netColor };

// One solid, bright bar per open connection, drawn over the card, the parts and the wires.
export const RATS_RADIUS = 0.16, RATS_SELECTED_RADIUS = 0.34;
export function buildRatsnest(items, face, { selectedId = null } = {}) {
  const group = new THREE.Group();
  const y = face === 'back' ? -0.5 : TOP + 0.5;
  for (const it of items) {
    const a = L(it.a), b = L(it.b);
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-6) continue;
    const sel = it.id === selectedId;
    const r = sel ? RATS_SELECTED_RADIUS : RATS_RADIUS;
    const mat = new THREE.MeshBasicMaterial({ color: sel ? 0xffd27a : netColor(it.net), toneMapped: false, depthTest: false, depthWrite: false, transparent: true, opacity: sel ? 1 : 0.92 });
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8, 1), mat);
    bar.position.set((a.x + b.x) / 2, y, (a.z + b.z) / 2);
    bar.rotation.z = Math.PI / 2;               // along x ...
    bar.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);        // ... then turned to the connection
    bar.renderOrder = sel ? 12 : 10;
    bar.userData = { itemId: it.id, radius: r };
    group.add(bar);
  }
  return group;
}

// A name tag for a wire: a small dark pill with its id, always facing the camera, floating above the run
// (below the card for a wire on the back). `selected` brightens it.
const tagTextures = new Map();
const hexOf = c => (WIRE_HEX[c] !== undefined ? `#${WIRE_HEX[c].toString(16).padStart(6, '0')}` : '#d6d9dd');      // a bare jumper is silver
function tagTexture(text, selected, color) {
  const key = `${text}|${selected ? 1 : 0}|${color}`;
  if (!tagTextures.has(key)) {
    const c = document.createElement('canvas'); c.width = 160; c.height = 64;
    const x = c.getContext('2d');
    x.fillStyle = selected ? '#ffb454' : 'rgba(18,20,24,0.9)';
    x.beginPath(); x.roundRect(2, 2, 156, 60, 16); x.fill();
    x.strokeStyle = selected ? '#ffb454' : 'rgba(220,224,230,0.55)'; x.lineWidth = 3; x.stroke();
    x.fillStyle = hexOf(color);                                    // the wire's own colour: this is a wire, not a part
    x.beginPath(); x.roundRect(10, 12, 14, 40, 6); x.fill();
    x.strokeStyle = 'rgba(255,255,255,0.7)'; x.lineWidth = 2; x.stroke();
    x.fillStyle = selected ? '#1b1b1f' : '#f2f2ee';
    x.font = '600 36px "DejaVu Sans Mono", monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(text, 94, 34);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    tagTextures.set(key, t);
  }
  return tagTextures.get(key);
}
export function buildWireTag(id, spot, { selected = false, color = 'bare' } = {}) {
  const m = new THREE.SpriteMaterial({ map: tagTexture(id, selected, color), depthTest: false, transparent: true });
  const s = new THREE.Sprite(m);
  const p = L(spot);
  s.position.set(p.x, spot.face === 'back' ? -2.6 : TOP + 2.6, p.z);
  s.scale.set(4.0, 1.6, 1);
  s.renderOrder = 20;
  s.userData = { tagFor: id, face: spot.face };
  return s;
}
