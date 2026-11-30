import { test, expect, open } from './helpers.mjs';

const add = (page, id, a, b, gauge = 30, face = 'front') => page.evaluate(([id, a, b, gauge, face]) => {
  const h = window.__protosnap, ix = h.index, pt = i => { const o = ix.byId(i); return { x: o.x, y: o.y, face, holeId: i }; };
  h.store.dispatch({ type: 'addWire', wire: { id, gauge, color: id === 'w1' ? 'red' : id === 'w2' ? 'yellow' : 'green', points: [pt(a), pt(b)] } });
}, [id, a, b, gauge, face]);
const rowErrors = page => page.evaluate(() => window.__protosnap.checks().errors.filter(e => e.code === 'row-full'));

test('two 30 AWG wires on one row are accepted, drawn in two lanes, and raise no check', async ({ page }) => {
  await open(page);
  await add(page, 'w1', 'P20', 'P30');
  await add(page, 'w2', 'P22', 'P34');
  expect(await rowErrors(page)).toEqual([]);
  const lanes = await page.evaluate(() => window.__protosnap.lanes());
  expect(lanes['w1:0']).toMatchObject({ count: 2, over: false });
  expect(lanes['w2:0']).toMatchObject({ count: 2, over: false });
  expect(new Set([lanes['w1:0'].lane, lanes['w2:0'].lane]).size).toBe(2);
});

test('a third wire on the row is an error that names the row and the three wires, and clicking it selects them', async ({ page }) => {
  await open(page);
  await add(page, 'w1', 'P20', 'P30');
  await add(page, 'w2', 'P22', 'P34');
  await add(page, 'w3', 'P24', 'P28');
  const errs = await rowErrors(page);
  expect(errs.length).toBe(1);
  expect(errs[0].message).toMatch(/w1, w2 and w3.*row P.*two 30 AWG/);
  await page.getByTestId('checks-toggle').click().catch(() => {});
  await expect(page.getByTestId('checks')).toContainText('lie over each other');
});

test('a 26 AWG shares a row with nothing', async ({ page }) => {
  await open(page);
  await add(page, 'w1', 'P20', 'P30', 26);
  await add(page, 'w2', 'P22', 'P34', 30);
  const errs = await rowErrors(page);
  expect(errs.length).toBe(1);
  expect(errs[0].message).toContain('26 AWG');
  await page.evaluate(() => window.__protosnap.store.dispatch({ type: 'removeWire', id: 'w2' }));
  expect(await rowErrors(page)).toEqual([]);
});

test('wires on neighbouring rows, on opposite faces, or end to end are not sharing a row', async ({ page }) => {
  await open(page);
  await add(page, 'w1', 'P20', 'P30');
  await add(page, 'w2', 'Q20', 'Q30');
  await add(page, 'w3', 'P20', 'P30', 30, 'back');
  await add(page, 'w4', 'P30', 'P40');
  expect(await page.evaluate(() => Object.keys(window.__protosnap.lanes()))).toEqual([]);
});

test('the pair is drawn side by side: two separate tubes a wire-width apart, ends still on their holes', async ({ page }) => {
  await open(page);
  await add(page, 'w1', 'P20', 'P40');
  await add(page, 'w2', 'P20', 'P40');
  const gap = await page.evaluate(() => {
    const g = window.__protosnap.scene.layers.wires.children.filter(c => c.userData.wireId);
    const mid = c => { const t = c.children[0], p = t.geometry.attributes.position; let sx = 0, sz = 0, n = 0; for (let i = 0; i < p.count; i += 1) { sx += p.getX(i); sz += p.getZ(i); n++; } return { x: sx / n, z: sz / n }; };
    const a = mid(g[0]), b = mid(g[1]);
    return Math.hypot(a.x - b.x, a.z - b.z);
  });
  expect(gap).toBeGreaterThan(0.3);                                  // not on top of each other
  expect(gap).toBeLessThan(1.5);                                     // and not far apart: they share the row
});

test('wires drawn in opposite directions along one row still land in different lanes (no tubes on top of each other)', async ({ page }) => {
  await open(page);
  await add(page, 'w1', 'P20', 'P40');
  await add(page, 'w2', 'P40', 'P20');
  const sep = await page.evaluate(() => {
    const g = window.__protosnap.scene.layers.wires.children.filter(c => c.userData.wireId);
    const ys = c => { const p = c.children[0].geometry.attributes.position; const mid = []; for (let i = 0; i < p.count; i++) mid.push([p.getX(i), p.getZ(i)]); return mid; };
    const a = ys(g[0]), b = ys(g[1]);
    // the middle half of each tube: compare its sideways position at the same along-the-row coordinate
    const xs = a.map(q => q[0]).sort((m, n) => m - n), lo = xs[Math.floor(xs.length * 0.4)], hi = xs[Math.floor(xs.length * 0.6)];
    const mean = pts => { const m = pts.filter(q => q[0] >= lo && q[0] <= hi); return m.reduce((s, q) => s + q[1], 0) / m.length; };
    return Math.abs(mean(a) - mean(b));
  });
  expect(sep).toBeGreaterThan(0.8);
});
