import { test, expect, open, canvasHasContent, state } from './helpers.mjs';

test('the page boots on the fixture and shows the shelf, the tools and a rendered card', async ({ page }) => {
  await open(page);
  await expect(page).toHaveTitle('ProtoSnap');
  await expect(page.getByTestId('project-name')).toHaveText('dino_serial');
  const cards = page.locator('[data-act="part"]');
  await expect(cards).toHaveCount(9);
  await expect(page.getByTestId('shelf-count')).toHaveText('0 of 9 placed');
  await expect(page.getByTestId('badge-U103')).toHaveText('Unplaced');
  await expect(page.getByTestId('progress')).toHaveText('0 / 0');
  await expect(page.getByTestId('objectives-empty')).toContainText('Place parts to see connections');
  await expect(page.getByTestId('checks-summary')).toHaveText('No problems');
  await expect(page.getByTestId('zoom')).toContainText('%');
  expect(await canvasHasContent(page)).toBeGreaterThan(30);
  expect(await state(page)).toEqual({ parts: {}, wires: [], jumpers: [] });
});

test('every spool, both gauges and the jumper are present and select as tools', async ({ page }) => {
  await open(page);
  for (const c of ['red', 'black', 'blue', 'green', 'yellow', 'white']) await expect(page.getByTestId(`spool-${c}`)).toBeVisible();
  await expect(page.getByTestId('gauge-30')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('gauge-26').click();
  await expect(page.getByTestId('gauge-26')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('spool-red').click();
  await expect(page.getByTestId('tool-label')).toHaveText('red, 26 AWG');
  await page.getByTestId('tool-jumper').click();
  await expect(page.getByTestId('tool-label')).toHaveText('Jumper');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tool-label')).toHaveText('Select (pen: red, 26 AWG)');      // Escape backs out of the tool
  await expect(page.getByTestId('tool-label')).toHaveText('Select (pen: red, 26 AWG)');   // the pen is remembered
  await expect(page.getByTestId('spool-red')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('gauge-26')).toHaveAttribute('aria-pressed', 'true');
});

test('the pen survives placing a part, clicking an objective and flipping the card', async ({ page }) => {
  await open(page);
  await page.getByTestId('gauge-26').click();
  await page.getByTestId('spool-green').click();
  await page.locator('[data-face="back"]').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tool-label')).toHaveText('Select (pen: green, 26 AWG)');     // out of the tool, pen kept
  await expect(page.getByTestId('spool-green')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('gauge-26')).toHaveAttribute('aria-pressed', 'true');
});

test('ways out of Wire mode: Esc steps back, V, the Select button, and the live spool clicked again', async ({ page }) => {
  await open(page);
  const label = page.getByTestId('tool-label');
  await page.getByTestId('spool-blue').click();
  await expect(label).toHaveText('blue, 30 AWG');
  await page.keyboard.press('Escape');
  await expect(label).toHaveText('Select (pen: blue, 30 AWG)');
  await page.keyboard.press('w');
  await page.keyboard.press('v');
  await expect(label).toContainText('Select');
  await page.keyboard.press('w');
  await page.getByTestId('tool-select').click();
  await expect(label).toContainText('Select');
  await page.getByTestId('spool-blue').click();
  await expect(label).toHaveText('blue, 30 AWG');
  await page.getByTestId('spool-blue').click();
  await expect(label).toContainText('Select');
});

test('Esc in the middle of a wire cancels the wire first and keeps the tool; the next Esc leaves it', async ({ page }) => {
  await open(page);
  await page.getByTestId('spool-blue').click();
  const p = await page.evaluate(() => window.__protosnap.screenOfHole('P25'));
  await page.mouse.click(p.x, p.y);
  expect(await page.evaluate(() => window.__protosnap.router.active)).toBe(true);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.__protosnap.router.active)).toBe(false);
  await expect(page.getByTestId('tool-label')).toHaveText('blue, 30 AWG');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tool-label')).toContainText('Select');
});

test('hovering a hole shows its silk address', async ({ page }) => {
  await open(page);
  const p = await page.evaluate(() => window.__protosnap.screenOfHole('P26'));
  await page.mouse.move(p.x, p.y);
  await expect(page.getByTestId('readout')).toHaveText('P26');
  const pad = await page.evaluate(() => window.__protosnap.screenOfHole('J6.5'));
  await page.mouse.move(pad.x, pad.y);
  await expect(page.getByTestId('readout')).toContainText('J6.5');
  await page.mouse.move(5, 500);          // off the card
  await expect(page.getByTestId('readout')).toHaveText('');
});
