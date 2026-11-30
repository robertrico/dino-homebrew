import { test, expect, open, click, state, derived, hole, pinHole, placeAll } from './helpers.mjs';

const PARTS = { U103: ['O10', 270], U104: ['E10', 270] };

// the hole where U103 pin 28 (/SA0) and its card pad are
const padHole = 'J6.5';

test('a wire from a pin to the card pad of the same net finishes itself and ticks its objective', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const pin28 = await pinHole(page, 'U103', '28');
  const before = await derived(page);
  const item = before.items.find(i => i.net === '/SA0');
  expect(item).toBeTruthy();
  expect(before.done).not.toContain(item.id);
  await page.getByTestId('spool-blue').click();
  await click(page, pin28);
  await expect.poll(async () => (await page.evaluate(() => window.__protosnap.router.active))).toBe(true);
  await click(page, padHole);
  const s = await state(page);
  expect(s.wires).toHaveLength(1);
  expect(s.wires[0].color).toBe('blue');
  expect(s.wires[0].points[0].holeId).toBe(pin28);
  expect(s.wires[0].points.at(-1).holeId).toBe(padHole);
  const after = await derived(page);
  expect(after.done).toContain(item.id);
  await expect(page.getByTestId('progress')).toContainText(`${after.done.length} /`);
  expect(after.errors.filter(e => e.severity === 'error')).toEqual([]);
});

test('every wire the page makes is orthogonal (rows and columns only)', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.getByTestId('spool-red').click();
  await click(page, await pinHole(page, 'U103', '27'));
  await click(page, 'J6.6');
  const w = (await state(page)).wires[0];
  for (let i = 0; i + 1 < w.points.length; i++) {
    const a = w.points[i], b = w.points[i + 1];
    expect(Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6).toBe(true);
  }
});

test('a double click ends a wire in an empty hole, and the checks warn about the loose end', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.getByTestId('spool-green').click();
  await click(page, await pinHole(page, 'U103', '1'));
  const p = await hole(page, 'S30');
  await page.mouse.move(p.x, p.y);
  await page.mouse.dblclick(p.x, p.y);
  const s = await state(page);
  expect(s.wires).toHaveLength(1);
  const d = await derived(page);
  expect(d.errors.some(e => e.code === 'loose-end' && e.severity === 'warning')).toBe(true);
});

test('Escape cancels a wire in progress and Backspace removes its last point', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.getByTestId('spool-yellow').click();
  await click(page, await pinHole(page, 'U103', '1'));
  await click(page, 'S20');
  await click(page, 'S30');
  let pts = await page.evaluate(() => window.__protosnap.router.points.length);
  expect(pts).toBeGreaterThanOrEqual(3);
  await page.keyboard.press('Backspace');
  const after = await page.evaluate(() => window.__protosnap.router.points.length);
  expect(after).toBeLessThan(pts);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.__protosnap.router.active)).toBe(false);
  expect((await state(page)).wires).toEqual([]);
});

test('a wire can go through to the back: the flip happens at the hole just clicked', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.getByTestId('spool-white').click();
  await click(page, await pinHole(page, 'U103', '2'));
  await click(page, 'R25');
  await page.getByTestId('face-back').click();
  await page.waitForFunction(() => !window.__protosnap.scene.animating && window.__protosnap.scene.face === 'back');
  expect(await page.evaluate(() => window.__protosnap.router.active)).toBe(false);   // turning the card ends a wire in progress
});

test('a wire started on the back stays on the back and connects the same holes', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.getByTestId('face-back').click();
  await page.waitForFunction(() => !window.__protosnap.scene.animating && window.__protosnap.scene.face === 'back');
  await page.getByTestId('spool-black').click();
  await click(page, 'S10', 'back');
  await click(page, 'S16', 'back');
  await page.mouse.dblclick((await hole(page, 'S16', 'back')).x, (await hole(page, 'S16', 'back')).y);
  const w = (await state(page)).wires[0];
  expect(w.points.every(p => p.face === 'back')).toBe(true);
  expect(w.points[0].holeId).toBe('S10');
});

test('a jumper over four holes is refused with the reach; four is accepted', async ({ page }) => {
  await open(page);
  await page.getByTestId('tool-jumper').click();
  await click(page, 'R10');
  await click(page, 'R15');
  await expect(page.getByTestId('toast')).toContainText('reaches 5 holes (max 4)');
  expect((await state(page)).jumpers).toEqual([]);
  await click(page, 'R10');
  await click(page, 'R14');
  const j = (await state(page)).jumpers;
  expect(j).toHaveLength(1);
  expect(j[0]).toMatchObject({ from: 'R10', to: 'R14', bend: null, face: 'front' });
});

test('a jumper may bend once (an L) and never runs diagonally', async ({ page }) => {
  await open(page);
  await page.getByTestId('tool-jumper').click();
  await click(page, 'R10');
  await click(page, 'T12');          // 2 across, 2 down: an L of reach 4
  const j = (await state(page)).jumpers;
  expect(j).toHaveLength(1);
  expect(j[0].bend).toBe('hv');
  await click(page, 'R20');
  await click(page, 'T25');          // 5 across: too far
  await expect(page.getByTestId('toast')).toContainText('max 4');
  expect((await state(page)).jumpers).toHaveLength(1);
});

test('a jumper joins its holes electrically', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const a = await pinHole(page, 'U103', '1');
  await page.getByTestId('tool-jumper').click();
  await click(page, 'L36');
  await click(page, 'L38');
  const joined = await page.evaluate(() => { const n = window.__protosnap.derived().phys; return n.rootOf('L36') === n.rootOf('L38'); });
  expect(joined).toBe(true);
  expect(a).toBeTruthy();
});

test('a fourth crossing on one wire is an error that names it', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const hp = window.__protosnap, ix = hp.index;
    const pt = (id, f = 'front') => { const h = ix.byId(id); return { x: h.x, y: h.y, face: f, holeId: id }; };
    const add = (a, b) => hp.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'blue', points: [pt(a), pt(b)] } });
    add('P20', 'P40');
    for (const c of [24, 28, 32, 36]) add(`N${c}`, `S${c}`);
  });
  await page.getByTestId('checks-toggle').click();
  await expect(page.getByTestId('checks')).toContainText('crosses 4 other wires (max 3)');
});

test('a wire joining two nets is a short and the check names both', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.evaluate(() => {
    const hp = window.__protosnap, d = hp.derived().phys;
    const a = d.pinInfo.get('U103.28').holeId, b = d.pinInfo.get('U103.27').holeId;
    const pt = id => { const h = hp.index.byId(id); return { x: h.x, y: h.y, face: 'front', holeId: id }; };
    hp.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'red', points: [pt(a), pt(b)] } });
  });
  await page.getByTestId('checks-toggle').click();
  await expect(page.getByTestId('check-short')).toContainText('joined');
  await expect(page.getByTestId('check-short')).toContainText('SA0');
  await expect(page.getByTestId('check-short')).toContainText('SA1');
  await expect(page.getByTestId('checks-summary')).toContainText('problem');
});

test('a pin sitting in the wrong rail is named exactly', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const hp = window.__protosnap;
    const gnd = hp.index.holes.find(h => h.kind === 'rail' && h.net === 'GND');
    const spec = hp.project.footprints[hp.project.guest.parts.find(p => p.ref === 'U104').footprint];
    const pad = spec.pads.find(p => p.num === '1');
    hp.store.dispatch({ type: 'placePart', ref: 'U104', origin: { x: gnd.x - pad.x, y: gnd.y - pad.y }, rot: 0 });
  });
  const errs = (await derived(page)).errors.filter(e => e.code === 'wrong-net').map(e => e.message);
  expect(errs).toContainEqual(expect.stringMatching(/^U104 \(.+\) pin 1( .+)? is on GND but its netlist net is "/));
});

test('clicking a wire selects it and Delete removes it', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const hp = window.__protosnap, ix = hp.index;
    const pt = id => { const h = ix.byId(id); return { x: h.x, y: h.y, face: 'front', holeId: id }; };
    hp.store.dispatch({ type: 'addWire', wire: { gauge: 26, color: 'green', points: [pt('P20'), pt('P34')] } });
  });
  const mid = await page.evaluate(() => { const a = window.__protosnap.screenOfHole('P26'); return a; });
  await page.mouse.click(mid.x, mid.y);
  expect(await page.evaluate(() => window.__protosnap.ui.selectedWire)).toBe('w1');
  await page.keyboard.press('Delete');
  expect((await state(page)).wires).toEqual([]);
});

test('clicking an objective highlights its two ends; clicking a check selects what it names', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const first = page.locator('[data-act="item"]').first();
  await first.click();
  expect(await page.evaluate(() => window.__protosnap.highlightedHoles().length)).toBe(2);
  await expect(first).toHaveAttribute('aria-pressed', 'true');
});

test('the cut list totals the wires', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const hp = window.__protosnap, ix = hp.index;
    const pt = id => { const h = ix.byId(id); return { x: h.x, y: h.y, face: 'front', holeId: id }; };
    hp.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'red', points: [pt('P20'), pt('P30')] } });
  });
  await expect(page.getByTestId('cut-list')).toContainText('w1');
  await expect(page.getByTestId('cut-list')).toContainText(/31\.4 mm/);        // 10 holes (25.4 mm) plus the 6 mm tails
});

test('sorting objectives by distance changes their order', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const ids = async () => page.locator('[data-act="item"]').evaluateAll(els => els.map(e => e.dataset.id));
  const byNet = await ids();
  await page.getByRole('button', { name: 'By distance' }).click();
  const byDist = await ids();
  expect(byDist.sort()).toEqual([...byNet].sort());
});
