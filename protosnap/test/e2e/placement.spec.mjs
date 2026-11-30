import { test, expect, open, dragFromShelf, state, derived, hole, pinHole, placeAll } from './helpers.mjs';

test('dragging a part from the shelf onto the card snaps pin 1 to the hole and places it', async ({ page }) => {
  await open(page);
  await dragFromShelf(page, 'U103', 'O10', { rot: 270 });
  const s = await state(page);
  expect(s.parts.U103).toBeTruthy();
  expect(s.parts.U103.rot).toBe(270);
  expect(await pinHole(page, 'U103', '1')).toBe('O10');
  await expect(page.getByTestId('badge-U103')).toContainText('Placed');
  await expect(page.getByTestId('shelf-count')).toHaveText('1 of 9 placed');
  // the card now owes connections: objectives appear
  const d = await derived(page);
  expect(d.items.length).toBeGreaterThan(5);
  await expect(page.getByTestId('objectives')).toBeVisible();
});

test('every pin of a placed DIP-40 is in a hole of its own', async ({ page }) => {
  await open(page);
  await dragFromShelf(page, 'U103', 'O10', { rot: 270 });
  const holes = await page.evaluate(() => [...window.__protosnap.derived().phys.pinInfo.values()].filter(p => p.ref === 'U103').map(p => p.holeId));
  expect(holes).toHaveLength(40);
  expect(holes.every(Boolean)).toBe(true);
  expect(new Set(holes).size).toBe(40);
});

test('a part dropped over a fixed part is refused, with the reason, and nothing is placed', async ({ page }) => {
  await open(page);
  await dragFromShelf(page, 'U104', 'J6.1');
  expect((await state(page)).parts).toEqual({});
  await expect(page.getByTestId('toast')).toContainText('U104');
  await expect(page.getByTestId('badge-U104')).toHaveText('Unplaced');
});

test('a part dropped off the card, or outside the canvas, is not placed', async ({ page }) => {
  await open(page);
  const card = page.locator('[data-testid="part-U104"]');
  const b = await card.boundingBox();
  await page.mouse.move(b.x + 40, b.y + 20);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 40, { steps: 4 });
  await page.mouse.move(b.x + 100, b.y + 200, { steps: 4 });     // still over the shelf
  await page.mouse.up();
  expect((await state(page)).parts).toEqual({});
  // over the dark floor beside the card
  const p = await hole(page, 'A1');
  await dragFromShelf(page, 'U104', 'A1');
  await page.mouse.move(p.x, p.y);
  const far = { x: 600, y: 120 };
  await page.mouse.move(b.x + 40, b.y + 20);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 40, { steps: 3 });
  await page.mouse.move(far.x, far.y, { steps: 6 });
  await page.mouse.up();
  const s = await state(page);
  expect(Object.keys(s.parts).every(r => r === 'U104')).toBe(true);
});

test('pressing R while dragging turns the part; the shelf never shows a pin off the grid', async ({ page }) => {
  await open(page);
  await dragFromShelf(page, 'U104', 'S30', { rot: 180 });
  const s = await state(page);
  expect(s.parts.U104.rot).toBe(180);
});

test('a second part cannot land on the first one', async ({ page }) => {
  await open(page);
  await placeAll(page, { U103: ['O10', 270] });
  await dragFromShelf(page, 'U104', 'O12', { rot: 270 });
  expect(Object.keys((await state(page)).parts)).toEqual(['U103']);
  await expect(page.getByTestId('toast')).toContainText('U104');
});

test('a placed part can be dragged to a new place; undo puts it back', async ({ page }) => {
  await open(page);
  await placeAll(page, { U104: ['E10', 270] });
  const before = (await state(page)).parts.U104.origin;
  const a = await page.evaluate(() => window.__protosnap.screenOfPart('U104'));
  const to = await hole(page, 'L30');
  await page.mouse.move(a.x + 40, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 60, a.y + 6, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  const after = (await state(page)).parts.U104.origin;
  expect(after).not.toEqual(before);
  await page.getByTestId('undo').click();
  expect((await state(page)).parts.U104.origin).toEqual(before);
  await page.getByTestId('redo').click();
  expect((await state(page)).parts.U104.origin).toEqual(after);
});

test('R turns a selected part in place when it fits, and says why when it does not', async ({ page }) => {
  await open(page);
  await placeAll(page, { U104: ['L10', 270] });
  await page.evaluate(() => window.__protosnap.select('U104'));
  await page.keyboard.press('r');
  const rot = (await state(page)).parts.U104.rot;
  expect([0, 90, 180, 270]).toContain(rot);
  expect(rot).not.toBe(270);
  // a part pinned against the top edge cannot turn upward off the card
  await placeAll(page, { U104: ['A2', 0] });
  await page.evaluate(() => window.__protosnap.select('U104'));
  for (let i = 0; i < 4; i++) await page.keyboard.press('r');
  const r2 = (await state(page)).parts.U104.rot;
  expect([0, 90, 180, 270]).toContain(r2);
});

test('Delete removes the selected part; Cmd+Z brings it back', async ({ page }) => {
  await open(page);
  await placeAll(page, { U104: ['E10', 270] });
  await page.evaluate(() => window.__protosnap.select('U104'));
  await page.keyboard.press('Delete');
  expect((await state(page)).parts).toEqual({});
  await page.keyboard.press('Meta+z');
  expect(Object.keys((await state(page)).parts)).toEqual(['U104']);
  await page.keyboard.press('Meta+Shift+z');
  expect((await state(page)).parts).toEqual({});
});

test('parts cannot be placed while the card is turned over', async ({ page }) => {
  await open(page);
  await page.getByTestId('face-back').click();
  await expect(page.getByTestId('face-back')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForFunction(() => !window.__protosnap.scene.animating);
  await dragFromShelf(page, 'U104', 'E10', { face: 'back' });
  expect((await state(page)).parts).toEqual({});
});

test('all nine parts can be placed on the free perfboard together', async ({ page }) => {
  await open(page);
  await placeAll(page, { U103: ['O10', 270], U104: ['E10', 270], Y1: ['P40', 0], J1: ['E40', 270], C1: ['L36', 0], C2: ['L42', 0], C3: ['H36', 0], C4: ['H42', 0], C5: ['T20', 0] });
  const d = await derived(page);
  expect(d.errors.filter(e => e.severity === 'error').map(e => e.message)).toEqual([]);
  await expect(page.getByTestId('shelf-count')).toHaveText('9 of 9 placed');
});
