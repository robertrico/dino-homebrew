import { test, expect, open } from './helpers.mjs';

// two wires on the front, one on the back, built from real holes
async function wires(page) {
  await page.evaluate(() => {
    const h = window.__protosnap, ix = h.index;
    const pt = (id, face) => { const o = ix.byId(id); return { x: o.x, y: o.y, face, holeId: id }; };
    h.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'red', points: [pt('P20', 'front'), pt('P25', 'front')] } });
    h.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'blue', points: [pt('P30', 'front'), pt('P36', 'front')] } });
    h.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'green', points: [pt('P40', 'back'), pt('P46', 'back')] } });
  });
}
const tags = page => page.evaluate(() => window.__protosnap.wireTags());   // { shown, ids, spots: [{ id, x, z, face }] }

test('every wire on the face you are looking at carries its name, and the back ones wait for the flip', async ({ page }) => {
  await open(page);
  await wires(page);
  const ids = await page.evaluate(() => window.__protosnap.store.state.wires.map(w => w.id));
  expect(ids.length).toBe(3);
  const front = await tags(page);
  expect(front.shown).toBe(true);
  expect(front.ids.sort()).toEqual(ids.slice(0, 2).sort());
  await page.keyboard.press('f');                                  // flip the card
  await page.waitForFunction(() => !window.__protosnap.scene.animating);
  expect((await tags(page)).ids).toEqual([ids[2]]);
});

test('L and the Names button hide and show the tags; the button says which', async ({ page }) => {
  await open(page);
  await wires(page);
  const btn = page.getByTestId('toggle-names');
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('l');
  expect((await tags(page)).shown).toBe(false);
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await btn.click();
  expect((await tags(page)).shown).toBe(true);
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
});

test('a selected wire keeps its tag even when it is on the other face', async ({ page }) => {
  await open(page);
  await wires(page);
  const back = await page.evaluate(() => window.__protosnap.store.state.wires[2].id);
  expect((await tags(page)).ids).not.toContain(back);               // looking at the front: the back wire has none
  await page.evaluate(id => window.__protosnap.highlight({ wires: [id] }), back);
  expect((await tags(page)).ids).toContain(back);
});

test('eight wires side by side: all eight tags show and none sits on another', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const h = window.__protosnap, ix = h.index;
    const pt = (id, face) => { const o = ix.byId(id); return { x: o.x, y: o.y, face, holeId: id }; };
    for (let c = 20; c < 28; c++) h.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'blue', points: [pt(`E${c}`, 'front'), pt(`J${c}`, 'front')] } });
  });
  const t = await tags(page);
  expect(t.ids.length).toBe(8);
  for (let i = 0; i < t.spots.length; i++) for (let j = i + 1; j < t.spots.length; j++) {
    const a = t.spots[i], b = t.spots[j];
    expect(Math.abs(a.x - b.x) >= 4.2 || Math.abs(a.z - b.z) >= 1.9, `${a.id} and ${b.id} overlap`).toBe(true);
  }
});

test('a jumper carries a tag too, and the solder order says wire or jumper, so w103 is not mistaken for U103', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const h = window.__protosnap, ix = h.index;
    const pt = (id, face) => { const o = ix.byId(id); return { x: o.x, y: o.y, face, holeId: id }; };
    h.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'red', points: [pt('P20', 'front'), pt('P25', 'front')] } });
    h.store.dispatch({ type: 'addJumper', jumper: { from: 'P30', to: 'P34', bend: null, face: 'front' } });
  });
  const ids = (await tags(page)).ids;
  expect(ids.length).toBe(2);
  expect(ids.some(i => /^j/.test(i))).toBe(true);
  await page.keyboard.press('y');
  const order = await page.getByTestId('verify-order').innerText();
  expect(order).toMatch(/Wire\s+w\d+/);
  expect(order).toMatch(/Jumper\s+j\d+/);
});
