import { test, expect, open } from './helpers.mjs';

const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

// Opening a design is a file dialog the server shows; here the server's answers are mocked
async function mocked(page, { openFile = () => json({ ok: true, dir: 'my_regs' }), newDesign = b => json({ ok: true, dir: `dino_proto_${b.name}` }) } = {}) {
  const log = [];
  page.on('request', r => { if (r.url().includes('/api/')) log.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  await page.route('**/api/open-file', async r => { log.push('OPEN-FILE'); r.fulfill(await openFile()); });
  await page.route('**/api/new-design', async r => { const b = r.request().postDataJSON(); log.push(`NEW ${b.name}`); r.fulfill(await newDesign(b)); });
  await open(page);
  return log;
}
const place = page => page.evaluate(() => window.__protosnap.store.dispatch({ type: 'placePart', ref: 'U103', origin: { x: 40, y: 20 }, rot: 0 }));
const popover = page => page.getByTestId('design-menu');

test('the header is plain: the design name, then Open, New and Reload buttons, with no menu to learn', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('project-name')).not.toBeEmpty();
  for (const id of ['design-open', 'design-new-btn', 'design-reload']) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId('design-open')).toContainText('Open');
  await expect(popover(page)).toBeHidden();
  expect(await page.locator('[data-testid^="design-row-"]').count()).toBe(0);          // the list-and-switch menu is gone
});

test('Open saves what you have, reads the save back, then asks the server for the file dialog, then reloads on the project you chose', async ({ page }) => {
  const log = await mocked(page);
  await place(page);
  const nav = page.waitForEvent('load');
  await page.getByTestId('design-open').click();
  await nav;
  const iOpen = log.indexOf('OPEN-FILE');
  expect(iOpen).toBeGreaterThan(-1);
  expect(log.slice(0, iOpen).lastIndexOf('POST /api/layout')).toBeGreaterThan(-1);          // saved first
  expect(log.slice(0, iOpen)).toContain('GET /api/layouts/main');                            // and read back
});

test('cancelling the file dialog changes nothing: no reload, your work still on the card', async ({ page }) => {
  await mocked(page, { openFile: () => json({ cancelled: true }) });
  await place(page);
  let reloaded = false;
  page.on('load', () => { reloaded = true; });
  await page.getByTestId('design-open').click();
  await page.waitForTimeout(1200);
  expect(reloaded).toBe(false);
  expect(Object.keys((await page.evaluate(() => window.__protosnap.store.state)).parts)).toEqual(['U103']);
  await expect(page.getByTestId('design-open')).toBeEnabled();                              // and you can try again
});

test('a project the server will not open says why, in plain words, and the page stays put', async ({ page }) => {
  page.__allowHttpErrors = true;
  await mocked(page, { openFile: () => json({ error: 'that KiCad project has no DINO Proto card in it (no PROTO1).' }, 400) });
  await page.getByTestId('design-open').click();
  await expect(page.locator('#toast .bad').first()).toContainText('no PROTO1');
  await expect(page.getByTestId('design-open')).toBeEnabled();
});

test('if your layout cannot be confirmed saved, the dialog is never shown and nothing changes', async ({ page }) => {
  const log = await mocked(page);
  await place(page);
  await page.route('**/api/layouts/main', r => (r.request().method() === 'GET' ? r.fulfill(json({ version: 1, parts: {}, wires: [], jumpers: [] })) : r.continue()));
  await page.getByTestId('design-open').click();
  await expect(page.locator('#toast .bad').first()).toBeVisible();
  expect(log).not.toContain('OPEN-FILE');
  expect(Object.keys((await page.evaluate(() => window.__protosnap.store.state)).parts)).toEqual(['U103']);
});

test('a server too old for this page is told apart from a refusal: restart it', async ({ page }) => {
  page.__allowHttpErrors = true;
  await mocked(page, { openFile: () => json({ error: 'not found' }, 404) });
  await page.getByTestId('design-open').click();
  await expect(page.locator('#toast .bad').first()).toContainText('make protosnap');
});

test('on the one-design fixture server, Open explains that there is only the one', async ({ page }) => {
  page.__allowHttpErrors = true;
  await open(page);
  await page.getByTestId('design-open').click();
  await expect(page.locator('#toast .bad').first()).toContainText('one fixed design');
});

test('New opens a small box: a name, a Create button, and what happens next', async ({ page }) => {
  await open(page);
  await page.getByTestId('design-new-btn').click();
  await expect(popover(page)).toBeVisible();
  await expect(page.getByTestId('design-name-input')).toBeFocused();
  await expect(page.getByTestId('design-help')).toContainText('KiCad');
  await expect(page.getByTestId('design-help')).toContainText('Footprint');
  await page.keyboard.press('Escape');
  await expect(popover(page)).toBeHidden();
  await page.getByTestId('design-new-btn').click();
  await page.mouse.click(1000, 660);
  await expect(popover(page)).toBeHidden();
});

test('New: a bad name is refused in the box; a good one saves your work, creates the design and reloads onto it', async ({ page }) => {
  const log = await mocked(page);
  await place(page);
  await page.getByTestId('design-new-btn').click();
  for (const bad of ['', 'a b', '../x', '.x', 'a/b']) {
    await page.getByTestId('design-name-input').fill(bad);
    await page.getByTestId('design-new').click();
    await expect(page.getByTestId('design-error')).toBeVisible();
  }
  expect(log.filter(x => x.startsWith('NEW')), 'a bad name reached the server').toEqual([]);
  await page.getByTestId('design-name-input').fill('regs');
  const nav = page.waitForEvent('load');
  await page.getByTestId('design-new').click();
  await nav;
  const iNew = log.indexOf('NEW regs');
  expect(iNew).toBeGreaterThan(-1);
  expect(log.slice(0, iNew).lastIndexOf('POST /api/layout')).toBeGreaterThan(-1);           // your work was saved first
});

test('a name that is taken is reported in the box, and what you typed is still there', async ({ page }) => {
  page.__allowHttpErrors = true;
  await mocked(page, { newDesign: () => json({ error: 'dino_proto_blank already exists' }, 409) });
  await page.getByTestId('design-new-btn').click();
  await page.getByTestId('design-name-input').fill('blank');
  await page.getByTestId('design-new').click();
  await expect(page.getByTestId('design-error')).toContainText('already exists');
  await expect(page.getByTestId('design-name-input')).toHaveValue('blank');
});

test('Reload saves, then reads the KiCad design again, without opening a dialog', async ({ page }) => {
  const log = await mocked(page);
  await place(page);
  const nav = page.waitForEvent('load');
  await page.getByTestId('design-reload').click();
  await nav;
  expect(log).toContain('POST /api/layout');
  expect(log).not.toContain('OPEN-FILE');
});

test('the help text in the New box is fully visible: it wraps inside the box instead of running off its edge', async ({ page }) => {
  await open(page);
  await page.getByTestId('design-new-btn').click();
  const r = await page.evaluate(() => { const m = document.querySelector('[data-testid="design-menu"]').getBoundingClientRect(), h = document.querySelector('[data-testid="design-help"]'); const q = h.getBoundingClientRect(); return { menuRight: m.right, helpRight: q.right, helpH: q.height, scrollW: h.scrollWidth, clientW: h.clientWidth }; });
  expect(r.helpRight).toBeLessThanOrEqual(r.menuRight + 1);
  expect(r.scrollW).toBeLessThanOrEqual(r.clientW + 1);
  expect(r.helpH).toBeGreaterThan(40);                                   // several lines, not one clipped line
});
