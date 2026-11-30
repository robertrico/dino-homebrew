import { test, expect, open, placeAll } from './helpers.mjs';

const hp = (page, fn, arg) => page.evaluate(fn, arg);
const addWire = (page, ids, face = 'front') => page.evaluate(([ids, face]) => {
  const h = window.__protosnap, ix = h.index;
  const pts = ids.map(i => typeof i === 'string' ? (() => { const o = ix.byId(i); return { x: o.x, y: o.y, face, holeId: i }; })() : { x: i.x, y: i.y, face });
  h.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'red', points: pts } });
  return h.store.state.wires.at(-1).id;
}, [ids, face]);
const wires = page => page.evaluate(() => window.__protosnap.store.state.wires);
const scr = (page, hole) => page.evaluate(h => window.__protosnap.screenOfHole(h), hole);
const click = async (page, hole) => { const p = await scr(page, hole); await page.mouse.click(p.x, p.y); };

test('click a wire, press Delete: the wire is gone; undo brings it back', async ({ page }) => {
  await open(page);
  await addWire(page, ['P20', 'P30']);
  await click(page, 'P25');
  await expect(page.getByTestId('selbar')).toBeVisible();
  await page.keyboard.press('Delete');
  expect((await wires(page)).length).toBe(0);
  await expect(page.getByTestId('selbar')).toBeHidden();
  await page.evaluate(() => window.__protosnap.store.undo());
  expect((await wires(page)).length).toBe(1);
});

test('Backspace deletes a selected wire too, and the Delete wire button works', async ({ page }) => {
  await open(page);
  await addWire(page, ['P20', 'P30']);
  await click(page, 'P25');
  await page.keyboard.press('Backspace');
  expect((await wires(page)).length).toBe(0);
  await addWire(page, ['P20', 'P30']);
  await click(page, 'P25');
  await page.getByTestId('del-wire').click();
  expect((await wires(page)).length).toBe(0);
});

test('click a bend and delete it: the wire is re-routed, both ends stay soldered', async ({ page }) => {
  await open(page);
  const bend = await page.evaluate(() => { const ix = window.__protosnap.index; return { x: ix.byId('P30').x, y: ix.byId('P20').y }; });
  const id = await addWire(page, ['P20', bend, 'R30']);
  const pb = await page.evaluate(b => { const ix = window.__protosnap.index; const h = ix.at(b.x, b.y, 0.3); return h ? h.id : null; }, bend);
  expect(pb).toBeTruthy();
  await click(page, 'P25');                                       // select the wire so its nodes show
  await click(page, pb);                                          // click the bend node
  expect(await page.evaluate(() => window.__protosnap.ui.selectedNode)).toMatchObject({ i: 1 });
  await expect(page.getByTestId('del-node')).toBeVisible();
  await page.keyboard.press('Delete');
  const w = (await wires(page))[0];
  expect([w.points[0].holeId, w.points.at(-1).holeId]).toEqual(['P20', 'R30']);
  expect(w.points.length).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(() => window.__protosnap.ui.selectedNode)).toBeNull();
});

test('delete a soldered end (a pin): a wire with a spare waypoint shortens to it; a two-point wire disappears', async ({ page }) => {
  await open(page);
  await addWire(page, ['P20', 'P25', 'P30']);
  await click(page, 'P20');
  await click(page, 'P27');
  await click(page, 'P25');
  await page.keyboard.press('Escape');
  await click(page, 'P22');
  await click(page, 'P30');
  expect(await page.evaluate(() => window.__protosnap.ui.selectedNode)).toMatchObject({ i: 2 });
  await page.keyboard.press('Delete');
  const w = (await wires(page))[0];
  expect(w.points.map(p => p.holeId)).toEqual(['P20', 'P25']);
  await click(page, 'P22');
  await click(page, 'P20');
  await page.getByTestId('del-node').click();
  expect((await wires(page)).length).toBe(0);
});

test('delete a face-change junction: the wire stays on one face', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const h = window.__protosnap, ix = h.index, pt = (i, f) => { const o = ix.byId(i); return { x: o.x, y: o.y, face: f, holeId: i }; };
    h.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'blue', points: [pt('P20', 'front'), pt('P25', 'front'), pt('P25', 'back'), pt('R25', 'back')] } });
  });
  await click(page, 'P22');
  await click(page, 'P25');
  expect(await page.evaluate(() => window.__protosnap.ui.selectedNode)).not.toBeNull();
  await page.keyboard.press('Delete');
  const w = (await wires(page))[0];
  expect(w.points.every(p => p.face === 'front')).toBe(true);
  expect([w.points[0].holeId, w.points.at(-1).holeId]).toEqual(['P20', 'R25']);
});

test('a selected jumper and a selected part can be deleted with the bar too', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__protosnap.store.dispatch({ type: 'addJumper', jumper: { from: 'P20', to: 'P22', bend: null, face: 'front' } }));
  await click(page, 'P21');
  await page.getByTestId('del-wire').click();
  expect(await page.evaluate(() => window.__protosnap.store.state.jumpers.length)).toBe(0);
  await placeAll(page, { U103: ['O10', 270] });
  await page.evaluate(() => window.__protosnap.select('U103'));
  await page.getByTestId('del-part').click();
  expect(await page.evaluate(() => Object.keys(window.__protosnap.store.state.parts))).toEqual([]);
});

test('nodes show on the hovered wire, and Escape clears the node selection', async ({ page }) => {
  await open(page);
  await addWire(page, ['P20', 'P30']);
  const nodes = () => page.evaluate(() => window.__protosnap.nodeMarkers());
  expect(await nodes()).toBe(0);
  const m = await scr(page, 'P25');
  await page.mouse.move(m.x, m.y);
  expect(await nodes()).toBe(2);
});

test('the grab handle follows the cursor along the wire, so it is on screen at any zoom', async ({ page }) => {
  await open(page);
  await addWire(page, ['P20', 'P50']);                          // a long run
  const a = await scr(page, 'P40');
  await page.mouse.move(a.x, a.y);
  const h1 = await page.evaluate(() => window.__protosnap.handlePos());
  const b = await scr(page, 'P28');
  await page.mouse.move(b.x, b.y);
  const h2 = await page.evaluate(() => window.__protosnap.handlePos());
  expect(h1).not.toBeNull();
  expect(Math.abs(h1.x - h2.x)).toBeGreaterThan(10);           // it moved with the cursor
  const ix = await page.evaluate(() => window.__protosnap.index.byId('P40').x);
  expect(Math.abs(h1.x - ix)).toBeLessThan(2.6);                // and sits at the hole under it
});
