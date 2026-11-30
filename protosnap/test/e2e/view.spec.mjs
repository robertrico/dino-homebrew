import { test, expect, open, canvasHasContent, placeAll } from './helpers.mjs';
import fs from 'node:fs';

test('the Front / Back control turns the card and says which face is up', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('face-front')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('face-back').click();
  await expect(page.getByTestId('face-back')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForFunction(() => !window.__protosnap.scene.animating);
  expect(await canvasHasContent(page)).toBeGreaterThan(20);
  await page.keyboard.press('f');
  await expect(page.getByTestId('face-front')).toHaveAttribute('aria-pressed', 'true');
});

test('holes are found on the back face at the same places', async ({ page }) => {
  await open(page);
  await page.getByTestId('face-back').click();
  await page.waitForFunction(() => !window.__protosnap.scene.animating);
  const p = await page.evaluate(() => window.__protosnap.screenOfHole('P26'));
  await page.mouse.move(p.x, p.y);
  await expect(page.getByTestId('readout')).toHaveText('P26');
});

test('camera presets, zoom buttons, the wheel and the number keys change the view', async ({ page }) => {
  await open(page);
  const z = async () => (await page.getByTestId('zoom').textContent());
  const angled = await z();
  await page.getByTestId('cam-top').click();
  const top = await z();
  expect(top).not.toBe(angled);
  await page.getByTestId('cam-close').click();
  const close = await z();
  expect(parseInt(close)).toBeGreaterThan(parseInt(top));
  await page.getByTestId('cam-angled').click();
  expect(await z()).toBe(angled);
  await page.getByLabel('Zoom in').click();
  expect(parseInt(await z())).toBeGreaterThan(parseInt(angled));
  await page.getByLabel('Zoom out').click();
  await page.keyboard.press('1');
  expect(await z()).toBe(top);
  const c = await page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(c.x, c.y);
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(200);
  expect(parseInt(await z())).toBeGreaterThan(parseInt(top));
});

test('dragging the empty card pans it and right-drag orbits it, without touching the layout', async ({ page }) => {
  await open(page);
  const before = await page.evaluate(() => ({ ...window.__protosnap.scene.camera3 }));
  await page.mouse.move(700, 300);
  await page.mouse.down();
  await page.mouse.move(760, 340, { steps: 6 });
  await page.mouse.up();
  const panned = await page.evaluate(() => ({ ...window.__protosnap.scene.camera3 }));
  expect(panned.tx !== before.tx || panned.tz !== before.tz).toBe(true);
  await page.mouse.move(700, 300);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(740, 330, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  const orbited = await page.evaluate(() => ({ ...window.__protosnap.scene.camera3 }));
  expect(orbited.yaw !== panned.yaw || orbited.el !== panned.el).toBe(true);
  expect(await page.evaluate(() => window.__protosnap.store.state)).toEqual({ parts: {}, wires: [], jumpers: [] });
});

test('the orbit never goes below a useful angle or flips over the top', async ({ page }) => {
  await open(page);
  await page.mouse.move(700, 300);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(700, 900, { steps: 12 });
  await page.mouse.move(700, -400, { steps: 12 });
  await page.mouse.up({ button: 'right' });
  const c = await page.evaluate(() => window.__protosnap.scene.camera3);
  expect(c.el).toBeGreaterThanOrEqual(20);
  expect(c.el).toBeLessThanOrEqual(89.5);
});

test('the page works at a small window and a very large one', async ({ page }) => {
  for (const [w, h] of [[1100, 700], [2200, 1200]]) {
    await page.setViewportSize({ width: w, height: h });
    await open(page);
    expect(await canvasHasContent(page)).toBeGreaterThan(20);
    const box = await page.getByTestId('canvas').boundingBox();
    expect(box.width).toBeGreaterThan(300);
  }
});

test('screenshots of the working states are written for review', async ({ page }) => {
  fs.mkdirSync('test-results/states', { recursive: true });
  await open(page, '?lowfx=1');
  await page.screenshot({ path: 'test-results/states/empty.png' });
  await placeAll(page, { U103: ['O10', 270], U104: ['E10', 270], Y1: ['P40', 0], J1: ['E40', 270], C1: ['L36', 0] });
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/states/placed.png' });
  await page.getByTestId('face-back').click();
  await page.waitForFunction(() => !window.__protosnap.scene.animating);
  await page.screenshot({ path: 'test-results/states/back.png' });
  expect(fs.existsSync('test-results/states/back.png')).toBe(true);
});

test('panning cannot lose the card: the view stays near it however far you drag', async ({ page }) => {
  await open(page);
  for (let i = 0; i < 6; i++) {
    await page.mouse.move(900, 400);
    await page.mouse.down();
    await page.mouse.move(100, 400 + (i % 2 ? 300 : -300), { steps: 8 });
    await page.mouse.up();
  }
  const c = await page.evaluate(() => window.__protosnap.scene.camera3);
  expect(c.tx).toBeGreaterThanOrEqual(-50);
  expect(c.tx).toBeLessThanOrEqual(295.2);
  expect(c.tz).toBeGreaterThanOrEqual(-50);
  expect(c.tz).toBeLessThanOrEqual(158.3);
});

test('zooming all the way in or out stays within sane limits and keeps rendering', async ({ page }) => {
  await open(page);
  const c = await page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(c.x, c.y);
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -600);
  await page.waitForTimeout(150);
  const near = await page.evaluate(() => window.__protosnap.scene.camera3.d);
  for (let i = 0; i < 80; i++) await page.mouse.wheel(0, 600);
  await page.waitForTimeout(150);
  const far = await page.evaluate(() => window.__protosnap.scene.camera3.d);
  expect(near).toBeGreaterThanOrEqual(30);
  expect(far).toBeLessThanOrEqual(900);
  expect(Number.isFinite(near) && Number.isFinite(far)).toBe(true);
  expect(await canvasHasContent(page)).toBeGreaterThan(10);
});

// ---- Flip keeps your place: the camera follows the last hovered point to the other side

const centre = page => page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
const where = (page, id) => page.evaluate(h => window.__protosnap.screenOfHole(h), id);
const settled = page => page.waitForFunction(() => !window.__protosnap.scene.animating);

test('flipping puts the hole you were last over in the middle of the view, at the same zoom', async ({ page }) => {
  await open(page);
  const p = await where(page, 'P40');
  await page.mouse.move(p.x, p.y);                                       // hover it, off to one side of the view
  const z0 = await page.getByTestId('zoom').textContent();
  await page.keyboard.press('f');
  await settled(page);
  const c = await centre(page), after = await where(page, 'P40');
  expect(Math.abs(after.x - c.x)).toBeLessThan(10);
  expect(Math.abs(after.y - c.y)).toBeLessThan(10);
  expect(await page.getByTestId('zoom').textContent()).toBe(z0);
});

test('it works when you flip with the Front/Back button, after the pointer has left the card', async ({ page }) => {
  await open(page);
  const p = await where(page, 'R60');
  await page.mouse.move(p.x, p.y);
  await page.locator('[data-face="back"]').click();                     // the pointer travels to the button; the last hover is kept
  await settled(page);
  const c = await centre(page), after = await where(page, 'R60');
  expect(Math.abs(after.x - c.x)).toBeLessThan(10);
  expect(Math.abs(after.y - c.y)).toBeLessThan(10);
});

test('zoomed in on a chip, flipping lands on the same chip, not somewhere else on the card', async ({ page }) => {
  await open(page);
  const p = await where(page, 'O30');
  await page.mouse.move(p.x, p.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -300);
  await page.waitForTimeout(300);
  const q = await where(page, 'O30');                                   // wherever it sits after zooming
  await page.mouse.move(q.x, q.y);
  await page.keyboard.press('f');
  await settled(page);
  const c = await centre(page), after = await where(page, 'O30');
  expect(Math.abs(after.x - c.x)).toBeLessThan(10);
  expect(Math.abs(after.y - c.y)).toBeLessThan(10);
  expect(after.visible).toBe(true);
});

test('flipping again returns to the same spot, and with no hover at all the middle of the view stays the middle', async ({ page }) => {
  await open(page);
  const p = await where(page, 'P40');
  await page.mouse.move(p.x, p.y);
  await page.keyboard.press('f'); await settled(page);
  await page.keyboard.press('f'); await settled(page);
  const c = await centre(page), back = await where(page, 'P40');
  expect(Math.abs(back.x - c.x)).toBeLessThan(10);
  expect(Math.abs(back.y - c.y)).toBeLessThan(10);
});

test('with nothing ever hovered, the card point at the middle of the view is still at the middle after a flip', async ({ page }) => {
  await open(page);
  const c = await centre(page);
  const before = await page.evaluate(([x, y]) => window.__protosnap.scene.pick(x, y).page, [c.x, c.y]);
  await page.evaluate(() => { window.__protosnap.ui.hover = null; });
  await page.keyboard.press('f'); await settled(page);
  const after = await page.evaluate(([x, y]) => window.__protosnap.scene.pick(x, y).page, [c.x, c.y]);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(2);
});

test('flip does not run away when the hovered point is at the edge of the card', async ({ page }) => {
  await open(page);
  const p = await where(page, 'A1');
  await page.mouse.move(p.x, p.y);
  await page.keyboard.press('f'); await settled(page);
  const cam = await page.evaluate(() => window.__protosnap.scene.camera3);
  expect(Number.isFinite(cam.tx) && Number.isFinite(cam.tz)).toBe(true);
  expect(cam.tx).toBeGreaterThan(-60); expect(cam.tx).toBeLessThan(310);
});
