import { test, expect, open, click, derived, pinHole, placeAll } from './helpers.mjs';

const PARTS = { U103: ['O10', 270], U104: ['E10', 270] };
const rings = page => page.evaluate(() => window.__protosnap.highlightedHoles());

test('an objective you click stays highlighted until you pick something else', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const items = page.locator('[data-act="item"]');
  await items.first().click();
  const first = await rings(page);
  expect(first).toHaveLength(2);
  await page.waitForTimeout(3500);                       // longer than the old timer
  expect(await rings(page)).toEqual(first);
  await items.nth(1).click();
  const second = await rings(page);
  expect(second).not.toEqual(first);
  await items.nth(1).click();                             // click again to let go
  expect(await rings(page)).toEqual([]);
});

test('Escape clears a highlight', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.locator('[data-act="item"]').first().click();
  expect(await rings(page)).toHaveLength(2);
  await page.keyboard.press('Escape');
  expect(await rings(page)).toEqual([]);
});

test('starting a wire at a pin lights the other end of each connection it owes, and keeps them lit', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const pin = await pinHole(page, 'U103', '28');
  await page.getByTestId('spool-blue').click();
  await click(page, pin);
  expect(await rings(page)).toContain('J6.5');
  await page.waitForTimeout(3500);
  expect(await rings(page)).toContain('J6.5');
  await click(page, 'J6.5');                              // the same net: the wire finishes
  expect(await rings(page)).not.toContain('J6.5');
});

test('cancelling the wire lets the target pins go', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.getByTestId('spool-blue').click();
  await click(page, await pinHole(page, 'U103', '28'));
  expect((await rings(page)).length).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  expect(await rings(page)).toEqual([]);
});

test('a finished connection drops out of the pinned highlight by itself', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const item = page.getByTestId('item-/SA0|PROTO1.J6.5|U103.28');
  await item.click();
  expect(await rings(page)).toEqual(expect.arrayContaining(['J6.5']));
  await page.getByTestId('spool-blue').click();
  await click(page, await pinHole(page, 'U103', '28'));
  await click(page, 'J6.5');
  expect(await rings(page)).toEqual([]);
});

test('the ratsnest is drawn as solid, bright lines over the card, one per open connection', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const r = await page.evaluate(() => window.__protosnap.ratsnest());
  const d = await derived(page);
  expect(r.count).toBe(d.items.length - d.done.length);
  expect(r.count).toBeGreaterThan(5);
  expect(r.minRadius).toBeGreaterThanOrEqual(0.1);          // thick enough to see
  expect(r.onTop).toBe(true);                                // drawn over parts and wires
});

test('the ratsnest can be hidden and shown again', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.getByTestId('toggle-ratsnest').click();
  expect((await page.evaluate(() => window.__protosnap.ratsnest())).visible).toBe(false);
  await page.keyboard.press('n');
  expect((await page.evaluate(() => window.__protosnap.ratsnest())).visible).toBe(true);
});

test('the selected objective is drawn thicker than the rest', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const before = await page.evaluate(() => window.__protosnap.ratsnest());
  await page.locator('[data-act="item"]').first().click();
  const after = await page.evaluate(() => window.__protosnap.ratsnest());
  expect(after.maxRadius).toBeGreaterThan(before.maxRadius);
});
