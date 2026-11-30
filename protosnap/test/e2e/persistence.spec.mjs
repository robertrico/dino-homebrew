import { test, expect, open, state, placeAll, SAVE_HEADERS } from './helpers.mjs';

test('a layout saves by itself and comes back after a reload', async ({ page }) => {
  await open(page);
  await placeAll(page, { U103: ['O10', 270], U104: ['E10', 270] });
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  const before = await state(page);
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  expect(await state(page)).toEqual(before);
  await expect(page.getByTestId('shelf-count')).toHaveText('2 of 9 placed');
});

test('the Save button saves now', async ({ page, request }) => {
  await open(page);
  await placeAll(page, { U104: ['E10', 270] });
  await page.getByTestId('save').click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  const r = await request.get('/api/layout');
  expect((await r.json()).parts.U104).toBeTruthy();
});

test('a saved layout that names a part or a hole that no longer exists loads, flagged, and keeps them', async ({ page, request }) => {
  await request.post('/api/layout', { headers: SAVE_HEADERS, data: {
    version: 1, netlistHash: 'old',
    parts: { U999: { origin: { x: 50, y: 50 }, rot: 0 } },
    wires: [{ id: 'w9', gauge: 30, color: 'red', points: [{ x: 1, y: 1, face: 'front', holeId: 'GONE' }, { x: 9, y: 1, face: 'front', holeId: 'ALSO_GONE' }] }],
    jumpers: [] } });
  await open(page);
  await expect(page.getByTestId('banner')).toBeVisible();
  await expect(page.getByTestId('banner')).toContainText('netlist changed');
  await expect(page.getByTestId('banner')).toContainText('U999');
  await expect(page.getByTestId('banner')).toContainText('w9');
  const s = await state(page);
  expect(s.parts.U999).toBeTruthy();
  expect(s.wires.map(w => w.id)).toEqual(['w9']);
});

const STALE = {
  version: 1, netlistHash: 'old',
  parts: { U999: { origin: { x: 50, y: 50 }, rot: 0 } },
  wires: [{ id: 'w9', gauge: 30, color: 'red', points: [{ x: 1, y: 1, face: 'front', holeId: 'GONE' }, { x: 9, y: 1, face: 'front', holeId: 'ALSO_GONE' }] }],
  jumpers: [] };

test('the stale banner has real buttons: Remove them and save cleans the layout, writes it, and the banner stays away on reload', async ({ page, request }) => {
  await request.post('/api/layout', { headers: SAVE_HEADERS, data: STALE });
  await open(page);
  await expect(page.getByTestId('banner-purge')).toBeVisible();
  await page.getByTestId('banner-purge').click();
  await expect(page.getByTestId('banner')).toBeHidden();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  const s = await state(page);
  expect(Object.keys(s.parts)).toEqual([]);
  expect(s.wires).toEqual([]);
  const saved = await (await request.get('/api/layout')).json();
  expect(saved.wires).toEqual([]);
  expect(saved.parts).toEqual({});
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await expect(page.getByTestId('banner')).toBeHidden();
});

test('Dismiss hides the banner and keeps the layout as it is', async ({ page, request }) => {
  await request.post('/api/layout', { headers: SAVE_HEADERS, data: STALE });
  await open(page);
  await page.getByTestId('banner-close').click();
  await expect(page.getByTestId('banner')).toBeHidden();
  expect(Object.keys((await state(page)).parts)).toEqual(['U999']);
});

test('the banner is never covered: the mode chip sits below it, and nothing overlaps its text', async ({ page, request }) => {
  await request.post('/api/layout', { headers: SAVE_HEADERS, data: STALE });
  await open(page);
  const b = await page.getByTestId('banner').boundingBox();
  const c = await page.getByTestId('mode-chip').boundingBox();
  expect(c.y).toBeGreaterThanOrEqual(b.y + b.height - 1);
  await page.getByTestId('banner-close').click();
  const c2 = await page.getByTestId('mode-chip').boundingBox();
  expect(c2.y).toBeLessThan(c.y);                                    // and it moves back up when the banner goes
});

test('an unsupported layout file is reported, and the tool starts empty instead of crashing', async ({ page, request }) => {
  await request.post('/api/layout', { headers: SAVE_HEADERS, data: { version: 99, parts: {}, wires: [], jumpers: [] } });
  await open(page);
  await expect(page.getByTestId('banner')).toContainText('could not be loaded');
  expect(await state(page)).toEqual({ parts: {}, wires: [], jumpers: [] });
  await expect(page.getByTestId('shelf-count')).toHaveText('0 of 9 placed');
});

test('a layout of the wrong shape is reported the same way', async ({ page, request }) => {
  await request.post('/api/layout', { headers: SAVE_HEADERS, data: { version: 1, parts: [], wires: 'x', jumpers: [] } });
  await open(page);
  await expect(page.getByTestId('banner')).toContainText('could not be loaded');
});

test('undo and redo survive a reload only as the saved result, never as history', async ({ page }) => {
  await open(page);
  await placeAll(page, { U104: ['E10', 270] });
  await page.getByTestId('undo').click();
  // the status can still read "Saved" from the earlier save: wait for the file itself to show the undo
  await expect.poll(async () => Object.keys((await (await page.request.get('/api/layout')).json()).parts).length, { timeout: 15_000 }).toBe(0);
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  expect((await state(page)).parts).toEqual({});
  await expect(page.getByTestId('undo')).toBeDisabled();
});

test('saving fails loudly when the server refuses', async ({ page }) => {
  page.__allowHttpErrors = true;      // the 500 below is the point of this test
  await open(page);
  await page.route('**/api/layout', route => (route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"disk full"}' }) : route.continue()));
  await placeAll(page, { U104: ['E10', 270] });
  await page.getByTestId('save').click();
  await expect(page.getByTestId('save-status')).toContainText('Not saved');
  await expect(page.getByTestId('toast')).toContainText('disk full');
});

test('an edit made an instant before the tab goes away is still saved', async ({ page, request }) => {
  await open(page);
  await placeAll(page, { U104: ['E10', 270] });
  await page.reload();                       // inside the autosave delay
  await page.waitForSelector('body[data-ready="1"]');
  expect(Object.keys((await state(page)).parts)).toEqual(['U104']);
  const saved = await (await request.get('/api/layout')).json();
  expect(saved.parts.U104).toBeTruthy();
});
