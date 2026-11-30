// 3D parts built from a footprint spec. DIPs, the can, the pin header and the disc capacitor use the
// generic STLs, coloured by region; anything else gets a box with pins from its own pads, so any
// footprint in a netlist can be placed. Geometry is in footprint coordinates: x right, y down the
// card becomes scene z, board face at y = 0, pins 3 mm below it.
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

const MAT = {
  blk: new THREE.Color(0x1c1c20), pin: new THREE.Color(0xc9ccd2), gold: new THREE.Color(0xd8b04a),
  can: new THREE.Color(0xbfc3c9), disc: new THREE.Color(0xd98a2b),
  swred: new THREE.Color(0xb3261e), slider: new THREE.Color(0xf2f2ee),
  tan: new THREE.Color(0xd6b98c), bBrown: new THREE.Color(0x7a4a21), bBlack: new THREE.Color(0x1c1c20),
  bOrange: new THREE.Color(0xe07b1a), bGold: new THREE.Color(0xc9a227),
};
// The generator (protosnap_models_gen.py) lays the resistor and the switch out with these numbers; test_protosnap_models holds the two in step.
const RES_AXIS_Z = 1.55, RES_BODY_HALF = 3.15, SW_SLIDER_TOP_Z = 6.05;
const RES_BANDS = [-2.0, -0.9, 0.2, 2.4];
const RES_BAND_KEYS = ['bBrown', 'bBlack', 'bOrange', 'bGold'];      // 10k, 5%: a generic resistor, not read from the value
const STL = { 14: 'generic_dip14', 16: 'generic_dip16', 20: 'generic_dip20', 40: 'generic_dip40' };

function vertexMaterial(ghost) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 1 });
  m.onBeforeCompile = s => {
    s.vertexShader = 'attribute float metal;\nvarying float vMetal;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvMetal=metal;');
    s.fragmentShader = 'varying float vMetal;\n' + s.fragmentShader.replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor*=vMetal;');
  };
  if (ghost) { m.transparent = true; m.opacity = 0.72; m.emissive = new THREE.Color(ghost); m.emissiveIntensity = 0.55; m.depthWrite = false; }
  return m;
}

function labelTexture(text, len, wid, { notch = true, can = false } = {}) {
  const c = document.createElement('canvas'), s = 40;
  c.width = Math.max(8, Math.round(len * s)); c.height = Math.max(8, Math.round(wid * s));
  const x = c.getContext('2d');
  x.fillStyle = can ? '#b9bdc3' : '#1c1c20'; x.fillRect(0, 0, c.width, c.height);
  if (notch) {
    x.fillStyle = '#0d0d10'; x.beginPath(); x.arc(0, c.height / 2, 1.1 * s, -Math.PI / 2, Math.PI / 2); x.fill();
    x.fillStyle = '#3a3a40'; x.beginPath(); x.arc(2.2 * s, c.height - 1.3 * s, 0.5 * s, 0, 7); x.fill();
  }
  x.fillStyle = can ? '#3a3d44' : '#b4b7be';
  x.font = `600 ${Math.min(2.6, wid * 0.4, len * 0.16) * s}px "DejaVu Sans Mono", monospace`;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, c.width / 2, c.height / 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function createPartFactory(assets = '/assets/') {
  const loader = new STLLoader();
  const raw = new Map();
  const loadStl = name => {
    if (!raw.has(name)) raw.set(name, new Promise((res, rej) => loader.load(`${assets}${name}.stl`, res, undefined, rej)));
    return raw.get(name);
  };

  const stlFor = spec => {
    const n = spec.pads.length;
    const xs = [...new Set(spec.pads.map(p => p.x))];
    if (spec.kind === 'dip' && STL[n]) return { name: STL[n], kind: 'dip' };
    if (spec.kind === 'osc' && n === 4) return { name: 'oscillator_half_can', kind: 'osc' };
    if (spec.kind === 'header' && n === 6 && xs.length === 1) return { name: 'header_1x6', kind: 'hdr' };
    if (spec.kind === 'disc' && n === 2 && Math.abs(Math.abs(spec.pads[1].x - spec.pads[0].x) - 5) < 0.01) return { name: 'disc_cap', kind: 'cap' };
    if (spec.kind === 'disc' && n === 2 && Math.abs(Math.abs(spec.pads[1].x - spec.pads[0].x) - 2.5) < 0.01 && spec.pads[0].y === spec.pads[1].y) return { name: 'disc_cap_p2_5', kind: 'cap' };
    if (spec.kind === 'dipsw' && n === 16 && xs.length === 2) return { name: 'dip_switch8', kind: 'dipsw' };
    if (spec.kind === 'axial' && n === 2 && spec.pads[0].y === spec.pads[1].y && Math.abs(Math.abs(spec.pads[1].x - spec.pads[0].x) - 10.16) < 0.01) return { name: 'resistor_axial_p10', kind: 'res' };
    return null;
  };

  // colour by region in STL space, then move to footprint space (x, z up -> y up, y -> z) and
  // reverse the winding, because the swap is a reflection
  function colourAndMove(src, kind) {
    const g = src.clone();
    const p = g.attributes.position, col = new Float32Array(p.count * 3), mt = new Float32Array(p.count);
    g.computeBoundingBox();
    const bb = g.boundingBox, used = new Set(), c0 = (bb.min.x + bb.max.x) / 2;
    for (let f = 0; f < p.count; f += 3) {
      const cx = (p.getX(f) + p.getX(f + 1) + p.getX(f + 2)) / 3, cz = (p.getZ(f) + p.getZ(f + 1) + p.getZ(f + 2)) / 3;
      let k = 'pin';
      if (kind === 'dip') { if (cx > 0.5 && cx < bb.max.x - 0.5 && cz >= 0.99) k = 'blk'; }
      else if (kind === 'hdr') k = cz > -0.01 && cz < 2.6 ? 'blk' : 'gold';
      else if (kind === 'osc') k = cz > 0.3 ? 'can' : 'pin';
      else if (kind === 'cap') k = cz > 2.2 ? 'disc' : 'pin';
      else if (kind === 'dipsw') k = cz < 0.99 ? 'pin' : cz > SW_SLIDER_TOP_Z ? 'slider' : 'swred';
      else if (kind === 'res') {
        const dx = cx - c0;
        if (Math.abs(dx) > RES_BODY_HALF + 0.05 || cz < RES_AXIS_Z - 1.4) k = 'pin';
        else { k = 'tan'; RES_BANDS.forEach((off, i) => { if (Math.abs(dx - off) < 0.3) k = RES_BAND_KEYS[i]; }); }
      }
      used.add(k);
      for (let j = 0; j < 3; j++) { MAT[k].toArray(col, (f + j) * 3); mt[f + j] = ['blk', 'disc', 'swred', 'slider', 'tan', 'bBrown', 'bBlack', 'bOrange', 'bGold'].includes(k) ? 0 : 1; }
    }
    const out = new Float32Array(p.count * 3);
    for (let f = 0; f < p.count; f += 3) {
      for (const [dst, srcIdx] of [[0, 0], [1, 2], [2, 1]]) {
        const i = f + srcIdx, o = (f + dst) * 3;
        out[o] = p.getX(i); out[o + 1] = p.getZ(i); out[o + 2] = p.getY(i);
      }
    }
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.BufferAttribute(out, 3));
    const col2 = new Float32Array(col.length), mt2 = new Float32Array(mt.length);
    for (let f = 0; f < p.count; f += 3) {
      for (const [dst, srcIdx] of [[0, 0], [1, 2], [2, 1]]) {
        const i = f + srcIdx;
        col2.set(col.subarray(i * 3, i * 3 + 3), (f + dst) * 3);
        mt2[f + dst] = mt[i];
      }
    }
    g2.setAttribute('color', new THREE.BufferAttribute(col2, 3));
    g2.setAttribute('metal', new THREE.BufferAttribute(mt2, 1));
    g2.computeVertexNormals();
    g2.computeBoundingBox();
    return { geometry: g2, bb, colours: [...used].map(k => MAT[k].getHexString()) };
  }

  function label(text, kind, spec, bb, ghost) {
    const xs = spec.pads.map(p => p.x), ys = spec.pads.map(p => p.y);
    const w = Math.max(...xs) - Math.min(...xs), l = Math.max(...ys) - Math.min(...ys) + 2.0;
    const dip = kind === 'dip' || kind === 'box';
    const wid = Math.max(2, dip ? w - 0.9 : bb ? bb.max.x - bb.min.x - 0.4 : w), len = Math.max(2, dip ? l : bb ? bb.max.y - bb.min.y : l);
    const can = kind === 'osc';
    const mat = new THREE.MeshStandardMaterial({ map: can ? labelTexture(text, wid, len, { notch: false, can: true }) : labelTexture(text, len, wid, { notch: true }),
      roughness: can ? 0.35 : 0.5, metalness: can ? 1 : 0, transparent: !!ghost, opacity: ghost ? 0.5 : 1 });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(can ? wid : len, can ? len : wid), mat);
    plane.rotation.x = -Math.PI / 2;
    const pivot = new THREE.Group();
    if (!can) pivot.rotation.y = -Math.PI / 2;          // text along the pins, from pin 1
    pivot.add(plane);
    return pivot;
  }

  function proceduralBody(spec, text, ghost) {
    const [x0, y0, x1, y1] = spec.court;
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x1c1c20, roughness: 0.55, transparent: !!ghost, opacity: ghost ? 0.72 : 1, emissive: ghost ? new THREE.Color(ghost) : 0x000000, emissiveIntensity: ghost ? 0.55 : 0 });
    const w = Math.max(1, x1 - x0 - 1.2), d = Math.max(1, y1 - y0 - 1.2), h = Math.max(1.5, spec.height || 5);
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    body.position.set((x0 + x1) / 2, h / 2 + 1.0, (y0 + y1) / 2);
    body.castShadow = true;
    g.add(body);
    const pinMat = new THREE.MeshStandardMaterial({ color: MAT.pin, metalness: 1, roughness: 0.3 });
    for (const p of spec.pads) {
      const pin = new THREE.Mesh(new THREE.BoxGeometry(0.5, 4.2, 0.5), pinMat);
      pin.position.set(p.x, -1.0 + 0.1, p.y);
      g.add(pin);
    }
    if (text) {
      const lab = label(text, 'box', { pads: [{ x: x0, y: y0 }, { x: x1, y: y1 }] }, null, ghost);
      lab.position.set((x0 + x1) / 2, h + 1.0 + 0.012, (y0 + y1) / 2);
      g.add(lab);
    }
    return g;
  }

  return {
    async make({ spec, ref, value, ghost = null }) {
      const group = new THREE.Group();
      group.userData = { ref, kind: spec.kind };
      const use = stlFor(spec);
      if (use) {
        const { geometry, bb, colours } = colourAndMove(await loadStl(use.name), use.kind);
        group.userData.model = use.name; group.userData.colours = colours; group.userData.geometry = geometry;
        const mesh = new THREE.Mesh(geometry, vertexMaterial(ghost));
        mesh.castShadow = !ghost; mesh.receiveShadow = !ghost;
        group.add(mesh);
        if (use.kind === 'dip' || use.kind === 'osc') {
          const lab = label(value || ref, use.kind, spec, bb, ghost);
          lab.position.set((bb.max.x + bb.min.x) / 2, bb.max.z + 0.012, (bb.max.y + bb.min.y) / 2);
          group.add(lab);
        }
      } else {
        group.userData.model = 'procedural';
        group.add(proceduralBody(spec, value || ref, ghost));
      }
      group.traverse(o => { if (o.isMesh) o.userData.ref = ref; });
      return group;
    },
  };
}
