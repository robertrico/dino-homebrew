import { test, expect, open } from './helpers.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const base = () => JSON.parse(readFileSync(join(here, '..', 'fixtures', 'project.json'), 'utf8'));
const pins = n => Array.from({ length: n }, (_, i) => ({ num: String(i + 1), name: `P${i + 1}`, net: null, type: 'passive' }));
const dipPads = n => [...Array.from({ length: n / 2 }, (_, i) => ({ num: String(i + 1), x: 0, y: +(i * 2.54).toFixed(2), drill: 1 })),
  ...Array.from({ length: n / 2 }, (_, i) => ({ num: String(n / 2 + i + 1), x: 7.62, y: +((n / 2 - 1 - i) * 2.54).toFixed(2), drill: 1 }))];

// the parts dino_proto_io is drawn with, as the exporter would describe them
const SW = 'Button_Switch_THT:SW_DIP_SPSTx08_Slide_9.78x22.5mm_W7.62mm_P2.54mm';
const RES = 'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal';
const RES_V = 'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P2.54mm_Vertical';
const CAP = 'Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P2.50mm';
const FOOT = {
  [SW]: { pads: dipPads(16), court: [-1.33, -2.67, 8.95, 20.46], kind: 'dipsw', height: 6, warning: null },
  [RES]: { pads: [{ num: '1', x: 0, y: 0, drill: 0.8 }, { num: '2', x: 10.16, y: 0, drill: 0.8 }], court: [-1.4, -1.5, 11.56, 1.5], kind: 'axial', height: 2.5, warning: null },
  [RES_V]: { pads: [{ num: '1', x: 0, y: 0, drill: 0.8 }, { num: '2', x: 2.54, y: 0, drill: 0.8 }], court: [-1.4, -1.5, 3.94, 1.5], kind: 'axial', height: 2.5, warning: null },
  [CAP]: { pads: [{ num: '1', x: 0, y: 0, drill: 0.8 }, { num: '2', x: 2.5, y: 0, drill: 0.8 }], court: [-1.3, -2.8, 3.8, 2.8], kind: 'disc', height: 6, warning: null },
};
const PARTS = [{ ref: 'SW1', value: 'SW_DIP_x8', footprint: SW, n: 16 }, { ref: 'R17', value: '10k', footprint: RES, n: 2 },
  { ref: 'R99', value: '1k', footprint: RES_V, n: 2 }, { ref: 'C48', value: '0.1uF', footprint: CAP, n: 2 }];

const placeAll = page => page.evaluate(refs => {
  const h = window.__protosnap, ix = h.index;
  refs.forEach((ref, i) => { const o = ix.byId(`C${10 + i * 14}`); h.store.dispatch({ type: 'placePart', ref, origin: { x: o.x, y: o.y }, rot: 0 }); });
}, PARTS.map(q => q.ref));
const model = (page, ref) => page.evaluate(r => window.__protosnap.partModel(r), ref);
const colours = (page, ref) => page.evaluate(r => window.__protosnap.partColours(r), ref);

test.beforeEach(async ({ page }) => {
  const p = base();
  for (const q of PARTS) p.guest.parts.push({ ref: q.ref, value: q.value, footprint: q.footprint, pins: pins(q.n) });
  Object.assign(p.footprints, FOOT);
  await page.route('**/api/project', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(p) }));
  await open(page);
  await placeAll(page);
  await page.waitForFunction(refs => refs.every(r => window.__protosnap.partsLoaded().includes(r)), PARTS.map(q => q.ref));
});

test('the 8-way DIP switch, the axial resistor and the 2.50 mm disc cap each get their own model', async ({ page }) => {
  expect(await model(page, 'SW1')).toBe('dip_switch8');
  expect(await model(page, 'R17')).toBe('resistor_axial_p10');
  expect(await model(page, 'C48')).toBe('disc_cap_p2_5');
});

test('a footprint with no model (a vertical resistor here) still falls back to the generic body', async ({ page }) => {
  expect(await model(page, 'R99')).toBe('procedural');
});

test('the switch is red with white sliders and silver pins', async ({ page }) => {
  const c = await colours(page, 'SW1');
  expect(c).toEqual(expect.arrayContaining(['b3261e', 'f2f2ee', 'c9ccd2']));
});

test('the resistor is tan with four colour bands and silver leads', async ({ page }) => {
  const c = await colours(page, 'R17');
  expect(c).toEqual(expect.arrayContaining(['d6b98c', '7a4a21', '1c1c20', 'e07b1a', 'c9a227', 'c9ccd2']));
});

test('the small disc cap is the orange disc on silver leads, like the big one', async ({ page }) => {
  const c = await colours(page, 'C48');
  expect(c).toEqual(expect.arrayContaining(['d98a2b', 'c9ccd2']));
});

test('the shelf shows a picture for each of them, not a question mark, and the pictures load', async ({ page }) => {
  for (const [ref, file] of [['SW1', 'part-dipsw.png'], ['R17', 'part-res.png'], ['C48', 'part-cap.png']]) {
    const img = page.locator(`[data-testid="part-${ref}"] img`);
    await expect(img).toHaveAttribute('src', new RegExp(`${file}$`));
    expect(await img.evaluate(el => el.complete && el.naturalWidth > 100)).toBe(true);
  }
  await expect(page.locator('[data-testid="part-R99"] img')).toHaveAttribute('src', /part-res\.png$/);    // a resistor is a resistor
});

test('each model lies where its footprint puts its pins: the pin legs are on the pads', async ({ page }) => {
  const r = await page.evaluate(() => { const h = window.__protosnap; return ['SW1', 'R17', 'C48'].map(ref => h.partPinTips(ref)); });
  for (const tips of r) expect(tips.length).toBeGreaterThan(1);
  // every pad of the footprint has a model pin within a tenth of a millimetre
  const bad = await page.evaluate(() => window.__protosnap.partPadMisses(['SW1', 'R17', 'C48']));
  expect(bad).toEqual([]);
});
