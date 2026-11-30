// Renders the shelf thumbnails (assets/part-*.png, 416 x 272, white ground) from the real part factory,
// so a thumbnail can never disagree with the model it stands for.
//   cd protosnap && node tools/render_thumbs.mjs [dipsw res cap ...]      (the server must be up; see playwright.config.mjs)
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PROTOSNAP_PORT || 8777;
const dipPads = n => [...Array.from({ length: n / 2 }, (_, i) => ({ num: String(i + 1), x: 0, y: +(i * 2.54).toFixed(2) })),
  ...Array.from({ length: n / 2 }, (_, i) => ({ num: String(n / 2 + i + 1), x: 7.62, y: +((n / 2 - 1 - i) * 2.54).toFixed(2) }))];
const SPECS = {
  dipsw: { spec: { kind: 'dipsw', pads: dipPads(16), court: [-1.3, -2.6, 8.9, 20.4], height: 6 }, ref: 'SW1', value: '', file: 'part-dipsw.png', view: [0.55, 0.62, 1.1] },
  res: { spec: { kind: 'axial', pads: [{ num: '1', x: 0, y: 0 }, { num: '2', x: 10.16, y: 0 }], court: [-1.4, -1.5, 11.6, 1.5], height: 2.5 }, ref: 'R1', value: '', file: 'part-res.png', view: [0.5, 0.75, 1.0] },
  cap: { spec: { kind: 'disc', pads: [{ num: '1', x: 0, y: 0 }, { num: '2', x: 2.5, y: 0 }], court: [-1.3, -2.8, 3.8, 2.8], height: 6 }, ref: 'C1', value: '', file: 'part-cap.png', view: [0.5, 0.7, 1.0] },
};
const want = process.argv.slice(2).length ? process.argv.slice(2) : ['dipsw', 'res'];

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${PORT}/?lowfx=1`);
await page.waitForSelector('body[data-ready="1"]', { timeout: 60_000 });
for (const k of want) {
  const s = SPECS[k];
  const url = await page.evaluate(async ({ s }) => {
    const THREE = await import('three');
    const { createPartFactory } = await import('/src/parts3d.js');
    const g = await createPartFactory().make({ spec: s.spec, ref: s.ref, value: s.value });
    const W = 416, H = 272, r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    r.setSize(W, H); r.setPixelRatio(1); r.toneMapping = THREE.ACESFilmicToneMapping;
    const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
    const sc = new THREE.Scene(); sc.background = new THREE.Color(0xffffff);
    sc.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
    sc.environmentIntensity = 0.9;
    sc.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 0.8));
    const d = new THREE.DirectionalLight(0xffffff, 2.4); d.position.set(-40, 80, 60); sc.add(d);
    sc.add(g);
    const box = new THREE.Box3().setFromObject(g), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const cam = new THREE.PerspectiveCamera(24, W / H, 1, 1000);
    const dist = Math.max(size.x, size.z, size.y * 2) * 1.55 + 10;
    cam.position.set(c.x + dist * s.view[0], c.y + dist * s.view[1], c.z + dist * s.view[2]);
    cam.lookAt(c);
    r.render(sc, cam);
    return r.domElement.toDataURL('image/png');
  }, { s });
  writeFileSync(join(here, '..', 'assets', s.file), Buffer.from(url.split(',')[1], 'base64'));
  console.log('wrote', s.file);
}
await browser.close();
