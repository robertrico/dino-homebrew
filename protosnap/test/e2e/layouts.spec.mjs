import { test, expect, open, state, SAVE_HEADERS } from './helpers.mjs';

const place = (page, ref, ox = 40, oy = 20) => page.evaluate(([ref, ox, oy]) => window.__protosnap.store.dispatch({ type: 'placePart', ref, origin: { x: ox, y: oy }, rot: 0 }), [ref, ox, oy]);
const wire = (page, a = 'P20', b = 'P30') => page.evaluate(([a, b]) => { const h = window.__protosnap, ix = h.index, pt = i => { const o = ix.byId(i); return { x: o.x, y: o.y, face: 'front', holeId: i }; }; h.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'red', points: [pt(a), pt(b)] } }); }, [a, b]);
const openMenu = async page => { if (await page.getByTestId('layout-menu').isHidden()) await page.getByTestId('layout-btn').click(); await expect(page.getByTestId('layout-menu')).toBeVisible(); };
const nameOf = page => page.evaluate(() => window.__protosnap.store.layoutName);
const parts = page => state(page).then(s => Object.keys(s.parts));
// a swap saves what you are leaving, loads the other, and then closes the menu: wait for that
const act = async (page, id) => { await page.getByTestId(id).click(); await expect(page.getByTestId('layout-menu')).toBeHidden(); };
const settle = page => expect(page.getByTestId('save-status')).toHaveText('Saved');

test('the header names the current layout, and the menu opens and closes', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('layout-btn')).toContainText('main');
  await openMenu(page);
  await expect(page.getByTestId('layout-row-main')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('layout-menu')).toBeHidden();
  await openMenu(page);
  await page.mouse.click(1000, 660);
  await expect(page.getByTestId('layout-menu')).toBeHidden();
});

test('New blank keeps the old layout, starts empty, and you can switch back to exactly what you had', async ({ page }) => {
  await open(page);
  await place(page, 'U103'); await wire(page);
  await openMenu(page);
  await act(page, 'layout-new');
  expect(await parts(page)).toEqual([]);
  expect((await state(page)).wires).toEqual([]);
  expect(await nameOf(page)).not.toBe('main');
  await openMenu(page);
  await expect(page.getByTestId('layout-row-main')).toContainText('1 part');
  await expect(page.getByTestId('layout-row-main')).toContainText('1 wire');
  await act(page, 'layout-row-main');
  expect(await parts(page)).toEqual(['U103']);
  expect((await state(page)).wires.length).toBe(1);
  expect(await nameOf(page)).toBe('main');
});

test('what you changed a moment before switching is not lost', async ({ page }) => {
  await open(page);
  await place(page, 'U103');
  await openMenu(page);
  await act(page, 'layout-new');          // switches at once, before any autosave timer
  await place(page, 'U104');
  const other = await nameOf(page);
  await openMenu(page);
  await act(page, 'layout-row-main');
  await openMenu(page);
  await act(page, `layout-row-${other}`);
  expect(await parts(page)).toEqual(['U104']);
});

test('Q swaps to the layout you were just on, back and forth', async ({ page }) => {
  await open(page);
  await place(page, 'U103');
  await openMenu(page);
  await act(page, 'layout-new');
  await place(page, 'U104');
  const b = await nameOf(page);
  await page.keyboard.press('q');
  await expect.poll(() => nameOf(page)).toBe('main');
  expect(await parts(page)).toEqual(['U103']);
  await page.keyboard.press('q');
  await expect.poll(() => nameOf(page)).toBe(b);
  expect(await parts(page)).toEqual(['U104']);
});

test('switching clears undo, so Undo cannot reach into another layout', async ({ page }) => {
  await open(page);
  await place(page, 'U103');
  await openMenu(page);
  await act(page, 'layout-new');
  await expect(page.getByTestId('undo')).toBeDisabled();
  await page.keyboard.press('Control+z');
  expect(await parts(page)).toEqual([]);
});

test('Save copy as: both exist, and editing the copy leaves the original alone', async ({ page }) => {
  await open(page);
  await place(page, 'U103');
  await openMenu(page);
  await page.getByTestId('layout-name-input').fill('Variant B');
  await act(page, 'layout-copy');
  expect(await nameOf(page)).toBe('Variant B');
  await place(page, 'U104');
  await settle(page);
  await openMenu(page);
  await act(page, 'layout-row-main');
  expect(await parts(page)).toEqual(['U103']);
});

test('a name that is taken, or not a plain file name, is refused with a message and nothing changes', async ({ page }) => {
  await open(page);
  await place(page, 'U103');
  await openMenu(page);
  for (const bad of ['main', 'MAIN', '../evil', 'a/b', '', '.x', 'x'.repeat(61)]) {
    await page.getByTestId('layout-name-input').fill(bad);
    await page.getByTestId('layout-copy').click();
    await expect(page.getByTestId('layout-error')).toBeVisible();
    expect(await nameOf(page)).toBe('main');
  }
  expect(await parts(page)).toEqual(['U103']);
});

test('delete: a layout you are not on goes after a second click; the live one cannot be deleted', async ({ page }) => {
  await open(page);
  await place(page, 'U103');
  await openMenu(page);
  await act(page, 'layout-new');
  const b = await nameOf(page);
  await openMenu(page);
  await expect(page.getByTestId('layout-delete-' + b)).toBeDisabled();
  await page.getByTestId('layout-delete-main').click();
  await expect(page.getByTestId('layout-row-main')).toBeVisible();            // first click only arms it
  await page.getByTestId('layout-delete-main').click();
  await expect(page.getByTestId('layout-row-main')).toHaveCount(0);
});

test('rename keeps the content under the new name and removes the old one', async ({ page }) => {
  await open(page);
  await place(page, 'U103');
  await openMenu(page);
  await page.getByTestId('layout-name-input').fill('Final');
  await act(page, 'layout-rename');
  expect(await nameOf(page)).toBe('Final');
  await openMenu(page);
  await expect(page.getByTestId('layout-row-main')).toHaveCount(0);
  await expect(page.getByTestId('layout-row-Final')).toContainText('1 part');
});

test('reload comes back on the layout you were on, with its content', async ({ page }) => {
  await open(page);
  await place(page, 'U103');
  await openMenu(page);
  await act(page, 'layout-new');
  await place(page, 'U104');
  const b = await nameOf(page);
  await settle(page);
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  expect(await nameOf(page)).toBe(b);
  expect(await parts(page)).toEqual(['U104']);
});

test('a layout that has gone stale for this netlist announces itself when you switch to it', async ({ page, request }) => {
  await request.post('/api/layouts/Old', { headers: SAVE_HEADERS, data: { version: 1, netlistHash: 'old', parts: { U999: { origin: { x: 5, y: 5 }, rot: 0 } }, wires: [], jumpers: [] } });
  await open(page);
  await expect(page.getByTestId('banner')).toBeHidden();
  await openMenu(page);
  await act(page, 'layout-row-Old');
  await expect(page.getByTestId('banner')).toContainText('U999');
  await page.getByTestId('banner-purge').click();
  await expect(page.getByTestId('banner')).toBeHidden();
  const snap = await (await request.get('/api/layouts/Old')).json();
  expect(snap.parts).toEqual({});
});

test('a layout the app cannot load is reported, and you stay on the one you were on', async ({ page, request }) => {
  await request.post('/api/layouts/Fine', { headers: SAVE_HEADERS, data: { version: 99, parts: {} } });   // loadable by the server, refused by the store
  await open(page);
  await openMenu(page);
  await page.getByTestId('layout-row-Fine').click();
  await expect(page.locator('#toast .bad').first()).toBeVisible();
  expect(await nameOf(page)).toBe('main');                       // still where we were
});

// ---- the safety net: the day a swap against an old server wiped a layout

const layoutJson = page => page.evaluate(() => fetch('/api/layout').then(r => r.json()));

test('against a server that cannot snapshot, the menu says so and no swap touches your layout', async ({ page }) => {
  page.__allowHttpErrors = true;                                    // the 404s are the point of this test
  await open(page);
  await place(page, 'U103'); await place(page, 'U104', 60, 20);
  await settle(page);
  await page.route('**/api/layouts', r => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not found"}' }));
  await page.route('**/api/layouts/**', r => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not found"}' }));
  await openMenu(page);
  await expect(page.getByTestId('layout-old-server')).toBeVisible();
  for (const id of ['layout-new', 'layout-copy', 'layout-rename']) await expect(page.getByTestId(id)).toHaveCount(0);
  await page.keyboard.press('q');                                    // even the quick swap is refused
  expect(await parts(page)).toEqual(['U103', 'U104']);
  expect(Object.keys((await layoutJson(page)).parts).sort()).toEqual(['U103', 'U104']);
});

test('a swap that cannot be verified is abandoned: nothing is replaced and the layout file keeps your work', async ({ page }) => {
  await open(page);
  await place(page, 'U103'); await place(page, 'U104', 60, 20);
  await openMenu(page);
  // the server "accepts" the snapshot but reads back something else (an empty layout)
  await page.route('**/api/layouts/main', r => r.request().method() === 'GET'
    ? r.fulfill({ status: 200, contentType: 'application/json', body: '{"version":1,"parts":{},"wires":[],"jumpers":[]}' }) : r.continue());
  await page.getByTestId('layout-new').click();
  await expect(page.locator('#toast .bad').first()).toBeVisible();
  expect(await parts(page)).toEqual(['U103', 'U104']);
  expect(await nameOf(page)).toBe('main');
  expect(Object.keys((await layoutJson(page)).parts).sort()).toEqual(['U103', 'U104']);
});

test('the menu lists recent saves, and Restore brings one back as its own layout', async ({ page, request }) => {
  // reproduce the accident: a full layout, then an empty one written over it
  await request.post('/api/layout', { headers: SAVE_HEADERS, data: { version: 1, layoutName: 'main', parts: { U103: { origin: { x: 40, y: 20 }, rot: 0 }, U104: { origin: { x: 60, y: 20 }, rot: 0 } }, wires: [], jumpers: [] } });
  await request.post('/api/layout', { headers: SAVE_HEADERS, data: { version: 1, layoutName: 'two', parts: {}, wires: [], jumpers: [] } });
  await open(page);
  expect(await nameOf(page)).toBe('two');
  await openMenu(page);
  const rows = page.locator('[data-testid^="history-row-"]');
  await expect(rows.first()).toContainText('2 parts');
  await page.locator('[data-act="history-restore"]').first().click();
  await expect(page.getByTestId('layout-menu')).toBeHidden();
  expect(await parts(page)).toEqual(['U103', 'U104']);
  expect(await nameOf(page)).toMatch(/^Restored/);
  await openMenu(page);
  await expect(page.getByTestId('layout-row-two')).toBeVisible();                // and the layout we left is still there
});

test('swapping never leaves the layout file empty while a fuller copy is the only one', async ({ page }) => {
  await open(page);
  await place(page, 'U103');
  await openMenu(page);
  await act(page, 'layout-new');
  const saved = await page.evaluate(() => fetch('/api/layouts/main').then(r => r.json()));
  expect(Object.keys(saved.parts)).toEqual(['U103']);                            // main is on the server, not just in the page
});

test('the layout name you typed is still there after a refused name redraws the menu', async ({ page }) => {
  await open(page);
  await openMenu(page);
  await page.getByTestId('layout-name-input').fill('main');
  await page.getByTestId('layout-copy').click();
  await expect(page.getByTestId('layout-error')).toBeVisible();
  await expect(page.getByTestId('layout-name-input')).toHaveValue('main');
});
