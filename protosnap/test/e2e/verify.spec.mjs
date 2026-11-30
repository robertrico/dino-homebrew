import { test, expect, open, state, placeAll } from './helpers.mjs';

const PARTS = { U103: ['O10', 270], U104: ['E10', 270] };
const panel = page => page.getByTestId('verify-panel');
const report = page => page.evaluate(() => window.__protosnap.verifyReport());
const addWire = (page, a, b, gauge = 30) => page.evaluate(([a, b, gauge]) => {
  const h = window.__protosnap, ix = h.index, pt = i => { const o = ix.byId(i); return { x: o.x, y: o.y, face: 'front', holeId: i }; };
  const A = pt(a), B = pt(b);
  h.store.dispatch({ type: 'addWire', wire: { gauge, color: 'blue', points: (A.x === B.x || A.y === B.y) ? [A, B] : [A, { x: A.x, y: B.y, face: 'front' }, B] } });
}, [a, b, gauge]);

test('the Verify button and Y open the panel; Close, Esc and a second Y close it', async ({ page }) => {
  await open(page);
  await expect(panel(page)).toBeHidden();
  await page.getByTestId('verify-btn').click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await page.keyboard.press('y');
  await expect(panel(page)).toBeVisible();
  await page.getByTestId('verify-close').click();
  await expect(panel(page)).toBeHidden();
});

test('an empty layout fails, names what is unplaced, and lists every net of the netlist', async ({ page }) => {
  await open(page);
  await page.keyboard.press('y');
  await expect(page.getByTestId('verify-verdict')).toHaveText('FAIL');
  await expect(page.getByTestId('verify-blockers')).toContainText('is not placed');
  const r = await report(page);
  expect(r.unplaced.length).toBeGreaterThan(3);
  expect(await page.locator('[data-testid="verify-nets"] tr').count()).toBe(r.nets.length);
  await expect(page.getByTestId('verify-btn')).toContainText('FAIL');
});

test('with parts placed but unwired, the open nets are named with the pins left apart', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.keyboard.press('y');
  const r = await report(page);
  expect(r.opens.length).toBeGreaterThan(0);
  const sa0 = r.nets.find(n => n.name === 'SA0');
  expect(sa0.status).toBe('open');
  await expect(page.locator('[data-testid="verify-nets"] tr[data-net="SA0"]')).toContainText('open');
  await expect(page.getByTestId('verify-blockers')).toContainText('SA0');
});

test('wiring a net closes it live while the panel is open, and a wrong wire shows as a short', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.keyboard.press('y');
  const pin = await page.evaluate(() => window.__protosnap.derived().phys.pinInfo.get('U103.28').holeId);
  await addWire(page, pin, 'J6.5');                                           // SA0 to its pad
  await expect(page.locator('[data-testid="verify-nets"] tr[data-net="SA0"]')).toContainText('connected');
  const wrong = await page.evaluate(() => window.__protosnap.derived().phys.pinInfo.get('U103.27').holeId);          // SA1
  await addWire(page, wrong, 'J6.5');                                         // and SA1 onto SA0's pad: a short
  await expect(page.locator('[data-testid="verify-nets"] tr[data-net="SA0"]')).toContainText('short');
  await expect(page.getByTestId('verify-blockers')).toContainText('are joined');
  expect((await report(page)).shorts.length).toBe(1);
});

test('the fingerprint follows the layout: same layout same print, any edit a new one', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.keyboard.press('y');
  const a = await page.getByTestId('verify-fingerprint').textContent();
  await page.getByTestId('verify-run').click();
  expect(await page.getByTestId('verify-fingerprint').textContent()).toBe(a);
  const pin = await page.evaluate(() => window.__protosnap.derived().phys.pinInfo.get('U103.28').holeId);
  await addWire(page, pin, 'J6.5');
  expect(await page.getByTestId('verify-fingerprint').textContent()).not.toBe(a);
});

test('a closed report goes stale on the button when the layout changes, and clears when you run it again', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.keyboard.press('y');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('verify-badge')).toHaveText('FAIL');
  const pin = await page.evaluate(() => window.__protosnap.derived().phys.pinInfo.get('U103.28').holeId);
  await addWire(page, pin, 'J6.5');
  await expect(page.getByTestId('verify-badge')).toHaveText('stale');
  await page.keyboard.press('y');
  await expect(page.getByTestId('verify-badge')).toHaveText('FAIL');
});

test('beep ticks are counted, kept across a reload for the same layout, and dropped when the layout changes', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const pin = await page.evaluate(() => window.__protosnap.derived().phys.pinInfo.get('U103.28').holeId);
  await addWire(page, pin, 'J6.5');
  await page.keyboard.press('y');
  await page.getByTestId('verify-beep-summary').click();                           // the beep list is an accordion
  const boxes = page.locator('[data-testid="verify-beep"] input[type=checkbox]');
  expect(await boxes.count()).toBe(1);
  await expect(page.getByTestId('verify-beep-count')).toContainText('0 of');
  await boxes.first().check();
  await expect(page.getByTestId('verify-beep-count')).toContainText('1 of');
  await expect(page.getByTestId('verify-beep')).toContainText('U103 pin 28');
  await expect(page.getByTestId('verify-beep')).toContainText('PROTO1 J6.5');
  await expect.poll(async () => (await page.getByTestId('verify-fingerprint').textContent())).toBeTruthy();
  // the status can still read "Saved" from an earlier save: wait for the file itself to hold the wire
  await expect.poll(async () => (await (await page.request.get('/api/layout')).json()).wires.length, { timeout: 15_000 }).toBe(1);
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await page.keyboard.press('y');
  await expect(page.getByTestId('verify-beep-count')).toContainText('1 of');          // the count shows even while it is closed
  await addWire(page, pin, 'J6.6');                                                 // the layout changes
  await expect(page.getByTestId('verify-beep-count')).toContainText('0 of');
});

test('the must-not-beep list separates each rail from the others and each signal from the rails', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.keyboard.press('y');
  await page.getByTestId('verify-beep-summary').click();
  const r = await report(page);
  expect(r.beep.mustNotBeep.some(x => x.why === 'two rails')).toBe(true);
  expect(r.beep.mustNotBeep.some(x => x.why === 'signal against a rail')).toBe(true);
  expect(await page.locator('[data-testid="verify-nobeep"] input').count()).toBe(r.beep.mustNotBeep.length);
});

test('Download gives a Markdown sign-off sheet named for the layout and fingerprint', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.keyboard.press('y');
  const fp = await page.getByTestId('verify-fingerprint').textContent();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('verify-download').click()]);
  expect(dl.suggestedFilename()).toBe(`verify-serial_card-main-${fp}.md`);
  const text = (await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8'));
  expect(text).toContain('# Build verification');
  expect(text).toContain(fp);
  expect(text).toContain('## Beep list');
  expect(text).toContain('FAIL');
});

test('the Markdown the page builds matches what Copy would put on the clipboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await page.keyboard.press('y');
  await page.getByTestId('verify-copy').click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toContain('# Build verification');
  expect(clip.split('\n')[0]).toBe((await page.evaluate(() => window.__protosnap.verifyMarkdown())).split('\n')[0]);
});

test('verifying never breaks the page: odd saved state still renders a report', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__protosnap.store.dispatch({ type: 'placePart', ref: 'U104', origin: { x: 1e6, y: -1e6 }, rot: 0 }));
  await page.keyboard.press('y');
  await expect(page.getByTestId('verify-verdict')).toHaveText('FAIL');
});


test('the beep list is folded away until you open it, and shows its progress on the fold', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const pin = await page.evaluate(() => window.__protosnap.derived().phys.pinInfo.get('U103.28').holeId);
  await addWire(page, pin, 'J6.5');
  await page.keyboard.press('y');
  const acc = page.getByTestId('verify-beep-acc');
  await expect(acc).toBeVisible();
  expect(await acc.evaluate(el => el.open)).toBe(false);
  await expect(page.getByTestId('verify-beep')).toBeHidden();                        // the rows are not shown
  await expect(page.getByTestId('verify-beep-summary')).toContainText('Beep list');
  await expect(page.getByTestId('verify-beep-count')).toContainText('0 of');          // but the progress is
  await page.getByTestId('verify-beep-summary').click();
  expect(await acc.evaluate(el => el.open)).toBe(true);
  await expect(page.getByTestId('verify-beep')).toBeVisible();
  await expect(page.getByTestId('verify-nobeep')).toBeVisible();
});

test('the fold stays open while the report refreshes under you, and keyboard Enter opens it', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  await page.keyboard.press('y');
  await page.getByTestId('verify-beep-summary').focus();
  await page.keyboard.press('Enter');
  expect(await page.getByTestId('verify-beep-acc').evaluate(el => el.open)).toBe(true);
  const pin = await page.evaluate(() => window.__protosnap.derived().phys.pinInfo.get('U103.28').holeId);
  await addWire(page, pin, 'J6.5');                                                    // the live report redraws
  expect(await page.getByTestId('verify-beep-acc').evaluate(el => el.open)).toBe(true);
  await page.getByTestId('verify-beep-summary').click();                                // and closing sticks too
  await addWire(page, pin, 'J6.6');
  expect(await page.getByTestId('verify-beep-acc').evaluate(el => el.open)).toBe(false);
});

test('ticking a box inside the fold counts it, and the fold shows the new count when closed again', async ({ page }) => {
  await open(page);
  await placeAll(page, PARTS);
  const pin = await page.evaluate(() => window.__protosnap.derived().phys.pinInfo.get('U103.28').holeId);
  await addWire(page, pin, 'J6.5');
  await page.keyboard.press('y');
  await page.getByTestId('verify-beep-summary').click();
  await page.locator('[data-testid="verify-beep"] input[type=checkbox]').first().check();
  await page.getByTestId('verify-beep-summary').click();
  await expect(page.getByTestId('verify-beep-count')).toContainText('1 of');
});
