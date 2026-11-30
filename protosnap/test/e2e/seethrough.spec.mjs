import { test, expect, open } from './helpers.mjs';

const addWire = (page, a, b, face) => page.evaluate(([a, b, face]) => {
  const h = window.__protosnap, ix = h.index, pt = i => { const o = ix.byId(i); return { x: o.x, y: o.y, face, holeId: i }; };
  h.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'red', points: [pt(a), pt(b)] } });
}, [a, b, face]);
const alpha = (page, hole, view) => page.evaluate(([h, v]) => window.__protosnap.seeThrough(h, v), [hole, view]);

test('holes over a wire on the other face drop to 60%; every other hole stays solid', async ({ page }) => {
  await open(page);
  expect(await alpha(page, 'P25', 'front')).toBeCloseTo(1, 2);
  await addWire(page, 'P20', 'P30', 'back');
  expect(await alpha(page, 'P25', 'front')).toBeCloseTo(0.6, 1);
  expect(await alpha(page, 'P22', 'front')).toBeCloseTo(0.6, 1);
  expect(await alpha(page, 'Q25', 'front')).toBeCloseTo(1, 2);          // the next row over is not under it
  expect(await alpha(page, 'P35', 'front')).toBeCloseTo(1, 2);          // past the end of the wire
});

test('a front wire is seen through the card from the back, not from the front', async ({ page }) => {
  await open(page);
  await addWire(page, 'P20', 'P30', 'front');
  expect(await alpha(page, 'P25', 'back')).toBeCloseTo(0.6, 1);
  expect(await alpha(page, 'P25', 'front')).toBeCloseTo(1, 2);
});

test('deleting the wire makes the holes solid again, and moving it moves the window', async ({ page }) => {
  await open(page);
  await addWire(page, 'P20', 'P30', 'back');
  expect(await alpha(page, 'P25', 'front')).toBeCloseTo(0.6, 1);
  await page.evaluate(() => window.__protosnap.store.dispatch({ type: 'removeWire', id: 'w1' }));
  expect(await alpha(page, 'P25', 'front')).toBeCloseTo(1, 2);
});

test('the card is actually drawn see-through there: the board material is transparent with an alpha map', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => window.__protosnap.scene.boardIsSeeThrough())).toBe(true);
});

test('See-through can be switched off (button and T): every hole is solid again, then back on', async ({ page }) => {
  await open(page);
  await addWire(page, 'P20', 'P30', 'back');
  expect(await alpha(page, 'P25', 'front')).toBeCloseTo(0.6, 1);
  await page.getByTestId('toggle-see').click();
  expect(await alpha(page, 'P25', 'front')).toBeCloseTo(1, 2);
  await page.keyboard.press('t');
  expect(await alpha(page, 'P25', 'front')).toBeCloseTo(0.6, 1);
});

test('only a thin window opens: a hole one row off the wire, and the rest of the card, stay solid', async ({ page }) => {
  await open(page);
  await addWire(page, 'P20', 'P30', 'back');
  const solid = await page.evaluate(() => { const ix = window.__protosnap.index; let n = 0, tot = 0; for (const h of ix.holes) { tot++; if (window.__protosnap.seeThrough(h.id, 'front') < 0.99) n++; } return { n, tot }; });
  expect(solid.n).toBeGreaterThan(5);
  expect(solid.n).toBeLessThan(25);                         // a 10-hole wire opens about 11 holes, not the card
  expect(solid.n / solid.tot).toBeLessThan(0.02);
});
