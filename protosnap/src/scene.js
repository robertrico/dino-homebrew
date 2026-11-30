// The 3D viewport: renderer, camera, lights, the textured board and its fitted parts, the
// front/back flip, and the mapping between screen pixels and card holes.
// Board frame: x right, z down the card, y up, millimetres, origin at the body's top-left
// (card page coordinates minus 20 mm). The top face is at y = TOP, the back face at y = 0.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const TOP = 1.53;
export const ORIGIN = { x: 20, y: 20 };
export const BOARD = { w: 245.14, h: 108.28 };
export const pageToLocal = (x, y) => ({ x: x - ORIGIN.x, z: y - ORIGIN.y });
export const localToPage = (lx, lz) => ({ x: lx + ORIGIN.x, y: lz + ORIGIN.y });

const CENTER = new THREE.Vector3(BOARD.w / 2, TOP / 2, BOARD.h / 2);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export async function createScene({ canvas, lowfx = false, assets = '/assets/' }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !lowfx, preserveDrawingBuffer: true });
  renderer.setPixelRatio(lowfx ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = !lowfx;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0c0e11);
  if (!lowfx) {
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.6;
  }
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x20242c, lowfx ? 1.1 : 0.4));
  const key = new THREE.SpotLight(0xfff4e6, lowfx ? 0 : 2.7, 0, 0.5, 0.9, 0);
  key.position.set(95, 520, 150);
  key.target.position.set(122, 0, 56);
  if (!lowfx) {
    key.castShadow = true;
    key.shadow.mapSize.set(4096, 4096);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.05;
    key.shadow.radius = 5;
    key.shadow.camera.near = 200;
    key.shadow.camera.far = 900;
  }
  scene.add(key, key.target);
  if (lowfx) { const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(100, 300, 120); scene.add(d); }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ color: 0x0d0f13, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(122, -9, 54);
  floor.receiveShadow = true;
  scene.add(floor);

  // rig turns about the card's centre line; board holds everything in card coordinates
  const rig = new THREE.Group();
  rig.position.copy(CENTER);
  scene.add(rig);
  const board = new THREE.Group();
  board.position.copy(CENTER).multiplyScalar(-1);
  rig.add(board);
  const layers = { fixed: new THREE.Group(), parts: new THREE.Group(), wires: new THREE.Group(), overlay: new THREE.Group(), ghost: new THREE.Group() };
  for (const l of Object.values(layers)) board.add(l);

  const camera = new THREE.PerspectiveCamera(30, 1, 5, 5000);
  const cam = { tx: 122.6, ty: 0, tz: 57, el: 57, yaw: 0, d: 505 };
  let dirty = true, animating = false, face = 'front', flipAngle = 0, loaded = false;
  const listeners = new Set();

  function applyCamera() {
    const el = cam.el * Math.PI / 180, yw = cam.yaw * Math.PI / 180;
    camera.position.set(cam.tx + cam.d * Math.cos(el) * Math.sin(yw), cam.ty + cam.d * Math.sin(el), cam.tz + cam.d * Math.cos(el) * Math.cos(yw));
    camera.lookAt(cam.tx, cam.ty, cam.tz);
    camera.updateMatrixWorld(true);
  }
  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(2, Math.floor(r.width)), h = Math.max(2, Math.floor(r.height));
    renderer.setSize(w, h, false);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    invalidate();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas.parentElement);

  function invalidate() { dirty = true; }
  function frame() {
    if (dirty) {
      dirty = false;
      applyCamera();
      rig.updateMatrixWorld(true);
      renderer.render(scene, camera);
      for (const fn of listeners) fn();
    }
    requestAnimationFrame(frame);
  }

  // --- holes over a wire on the other face: the card drops to SEE_ALPHA there so the wire shows
  const SEE_ALPHA = 0.6, SEE_R_MM = 1.3;
  const see = { pts: [], canvas: null };
  // a point on the card (board-local mm) as a pixel in the atlas layout, for the face it is seen from
  function seePx(x, z, view) {
    const u = view === 'back' ? 1 - x / BOARD.w : x / BOARD.w;
    const v = view === 'back' ? (see.FH + z / BOARD.h * see.FH) / see.AH : z / BOARD.h * see.FH / see.AH;
    return { px: u * see.w, py: v * see.h };
  }
  function paintSee() {
    if (!see.ctx) return;
    const c = see.ctx;
    c.fillStyle = '#fff'; c.fillRect(0, 0, see.w, see.h);
    const g = Math.round(SEE_ALPHA * 255);
    c.fillStyle = `rgb(${g},${g},${g})`;
    const rpx = SEE_R_MM * see.w / BOARD.w;
    for (const p of see.pts) {
      const { px, py } = seePx(p.x, p.z, p.view);
      c.beginPath(); c.arc(px, py, rpx, 0, Math.PI * 2); c.fill();
    }
    see.tex.needsUpdate = true;
  }
  // pts: [{ x, z, view }], board-local mm, view = the face the card is looked at from
  function setSeeThrough(pts) { see.pts = pts; paintSee(); invalidate(); }
  function seeThrough(x, z, view) {
    if (!see.ctx) return 1;
    const { px, py } = seePx(x, z, view);
    return see.ctx.getImageData(Math.round(px), Math.round(py), 1, 1).data[1] / 255;
  }
  const boardIsSeeThrough = () => !!(see.tex && see.canvas);

  // --- the board and the parts fitted to it, textured from the prototype's atlas
  async function loadBoard() {
    const tl = new THREE.TextureLoader(), gl = new GLTFLoader();
    const load = u => new Promise((res, rej) => tl.load(u, res, undefined, rej));
    const lg = u => new Promise((res, rej) => gl.load(u, res, undefined, rej));
    const [atlas, mr, g, pg] = await Promise.all([load(`${assets}atlas.png`), load(`${assets}mr.png`), lg(`${assets}proto_card_board.glb`), lg(`${assets}proto_card_parts.glb`)]);
    atlas.colorSpace = THREE.SRGBColorSpace;
    for (const t of [atlas, mr]) { t.flipY = false; t.anisotropy = lowfx ? 2 : 16; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; }
    const mat = new THREE.MeshStandardMaterial({ map: atlas, metalnessMap: mr, roughnessMap: mr, metalness: 1, roughness: 1 });
    const AH = atlas.image.height, FH = 2120;
    // see-through map: same layout as the atlas; white = solid, grey = the card lets the other face's wire show
    see.AH = AH; see.FH = FH;
    see.w = Math.min(2048, atlas.image.width); see.h = Math.max(1, Math.round(see.w * AH / atlas.image.width));
    see.canvas = document.createElement('canvas'); see.canvas.width = see.w; see.canvas.height = see.h;
    see.ctx = see.canvas.getContext('2d', { willReadFrequently: true });
    see.tex = new THREE.CanvasTexture(see.canvas); see.tex.flipY = false; see.tex.colorSpace = THREE.NoColorSpace;
    mat.alphaMap = see.tex; mat.transparent = true;
    paintSee();
    g.scene.traverse(o => {
      if (!o.isMesh) return;
      const p = o.geometry.attributes.position, n = o.geometry.attributes.normal, uv = new Float32Array(p.count * 2);
      for (let i = 0; i < p.count; i++) {
        const x = (p.getX(i) - 0.02) * 1000 / BOARD.w, z = (p.getZ(i) - 0.02) * 1000 / BOARD.h, ny = n.getY(i);
        if (ny > 0.5) { uv[2 * i] = x; uv[2 * i + 1] = z * FH / AH; }
        else if (ny < -0.5) { uv[2 * i] = 1 - x; uv[2 * i + 1] = (FH + z * FH) / AH; }
        else { uv[2 * i] = 0.5; uv[2 * i + 1] = (2 * FH + 60) / AH; }
      }
      o.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      o.material = mat;
      o.castShadow = o.receiveShadow = !lowfx;
    });
    const w = new THREE.Group();
    w.scale.setScalar(1000); w.position.set(-20, 0, -20); w.add(g.scene);
    layers.fixed.add(w);
    pg.scene.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = !lowfx;
      const c = o.material.color, mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b);
      o.material = o.material.clone();
      if (mx < 0.05) { o.material.roughness = 0.6; o.material.metalness = 0; }
      else if (mx - mn < 0.12 || (c.r > 0.6 && c.g > 0.4 && c.b < 0.3)) { o.material.metalness = 1; o.material.roughness = 0.32; }
      else { o.material.roughness = 0.6; o.material.metalness = 0; }
    });
    const w2 = new THREE.Group();
    w2.scale.setScalar(1000); w2.position.set(-20, 0, -20); w2.add(pg.scene);
    layers.fixed.add(w2);
    loaded = true;
    invalidate();
  }

  // --- camera
  const fitDistance = () => {
    const t = Math.tan((camera.fov / 2) * Math.PI / 180);
    return Math.max(BOARD.w / 2 / (t * camera.aspect), BOARD.h / 2 / t) * 1.08;
  };
  const presets = {
    top: () => ({ tx: BOARD.w / 2, ty: 0, tz: BOARD.h / 2, el: 89.5, yaw: 0, d: fitDistance() }),
    angled: () => ({ tx: 122.6, ty: 0, tz: 57, el: 57, yaw: 0, d: Math.min(505, fitDistance() * 1.15) }),
    close: focus => ({ tx: focus?.x ?? 122.6, ty: 0, tz: focus?.z ?? 57, el: 46, yaw: -10, d: 92 }),
  };
  function setPreset(name, focus) {
    const p = (presets[name] || presets.angled)(focus);
    Object.assign(cam, p);
    invalidate();
  }
  function panBy(dx, dy) {
    const h = 2 * cam.d * Math.tan((camera.fov / 2) * Math.PI / 180);
    const s = h / canvas.clientHeight;
    const yw = cam.yaw * Math.PI / 180, el = Math.max(cam.el, 20) * Math.PI / 180;
    const right = { x: Math.cos(yw), z: -Math.sin(yw) }, fwd = { x: -Math.sin(yw), z: -Math.cos(yw) };
    cam.tx -= right.x * dx * s; cam.tz -= right.z * dx * s;
    cam.tx += fwd.x * dy * s / Math.sin(el); cam.tz += fwd.z * dy * s / Math.sin(el);
    cam.tx = clamp(cam.tx, -50, BOARD.w + 50);          // the card can leave the middle, never the view
    cam.tz = clamp(cam.tz, -50, BOARD.h + 50);
    invalidate();
  }
  function orbitBy(dx, dy) {
    cam.yaw += dx * 0.3;
    cam.el = clamp(cam.el + dy * 0.3, 20, 89.5);
    invalidate();
  }
  function zoomBy(factor) { cam.d = clamp(cam.d * factor, 30, 900); invalidate(); }
  const zoomPercent = () => Math.round(505 / cam.d * 100);

  // --- flip
  // Flipping keeps your place: `focus` (a page point, e.g. the hole last hovered) or else the spot at the middle of the
  // view is carried over, so the camera ends up looking at the same part of the card from the other side. Zoom is kept.
  function setFace(next, { animate = true, focus = null } = {}) {
    if (next === face && !animating) return Promise.resolve();
    face = next;
    const from = flipAngle, to = next === 'back' ? Math.PI : 0;
    // where the carried-over spot sits in the world once the card has finished turning
    rig.updateMatrixWorld(true);
    const spot = focus && Number.isFinite(focus.x) && Number.isFinite(focus.y) ? pageToLocal(focus.x, focus.y)
      : (() => { const l = board.worldToLocal(new THREE.Vector3(cam.tx, cam.ty, cam.tz)); return { x: l.x, z: l.z }; })();
    const savedRot = rig.rotation.z;
    rig.rotation.z = to; rig.updateMatrixWorld(true);
    const dest = board.localToWorld(new THREE.Vector3(spot.x, faceY(next), spot.z));
    rig.rotation.z = savedRot; rig.updateMatrixWorld(true);
    const tx0 = cam.tx, tz0 = cam.tz;
    const tx1 = clamp(dest.x, -50, BOARD.w + 50), tz1 = clamp(dest.z, -50, BOARD.h + 50);
    if (!animate) { flipAngle = to; rig.rotation.z = to; cam.tx = tx1; cam.tz = tz1; invalidate(); return Promise.resolve(); }
    animating = true;
    return new Promise(res => {
      const t0 = performance.now(), dur = 500;
      const step = now => {
        const k = clamp((now - t0) / dur, 0, 1), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        flipAngle = from + (to - from) * e;
        rig.rotation.z = flipAngle;
        cam.tx = tx0 + (tx1 - tx0) * e; cam.tz = tz0 + (tz1 - tz0) * e;
        invalidate();
        if (k < 1) requestAnimationFrame(step); else { animating = false; res(); }
      };
      requestAnimationFrame(step);
    });
  }

  // --- pixels <-> holes
  const faceY = f => (f === 'back' ? 0 : TOP);
  function pointer(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }
  function pick(clientX, clientY, f = face) {
    if (animating) return null;
    applyCamera(); rig.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(pointer(clientX, clientY), camera);
    const inv = board.matrixWorld.clone().invert();
    const o = ray.ray.origin.clone().applyMatrix4(inv);
    const d = ray.ray.direction.clone().transformDirection(inv);
    if (Math.abs(d.y) < 1e-9) return null;
    const t = (faceY(f) - o.y) / d.y;
    if (t < 0) return null;
    const p = o.addScaledVector(d, t);
    return { local: { x: p.x, z: p.z }, page: localToPage(p.x, p.z) };
  }
  function project(page, f = face, lift = 0) {
    applyCamera(); rig.updateMatrixWorld(true);
    const l = pageToLocal(page.x, page.y);
    const v = board.localToWorld(new THREE.Vector3(l.x, faceY(f) + (f === 'back' ? -lift : lift), l.z)).project(camera);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height, visible: v.z < 1 };
  }
  function raycast(clientX, clientY, objects) {
    applyCamera(); rig.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(pointer(clientX, clientY), camera);
    return ray.intersectObjects(objects, true);
  }

  resize();
  applyCamera();
  frame();
  return {
    THREE, renderer, scene, camera, board, layers, canvas,
    setSeeThrough, seeThrough, boardIsSeeThrough,
    TOP, loadBoard, invalidate, setPreset, panBy, orbitBy, zoomBy, zoomPercent, setFace, pick, project, raycast,
    get face() { return face; }, get animating() { return animating; }, get loaded() { return loaded; },
    get camera3() { return { ...cam }; },
    faceY, onRender: fn => { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
