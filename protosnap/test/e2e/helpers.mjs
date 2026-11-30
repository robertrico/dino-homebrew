// Shared by the e2e specs: a page that fails the test on any console error, and the pointer helpers
// that turn hole ids into real mouse positions.
import { test as base, expect } from '@playwright/test';

export const SAVE_HEADERS = { 'Content-Type': 'application/json', 'X-ProtoSnap': '1' };
export const EMPTY = { version: 1, parts: {}, wires: [], jumpers: [] };

export const test = base.extend({
  page: async ({ page, request }, use) => {
    const errors = [];
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      if (page.__allowHttpErrors && /Failed to load resource: the server responded with a status of [45]\d\d/.test(m.text())) return;
      errors.push(`console: ${m.text()}`);
    });
    await request.post('/api/layout', { headers: SAVE_HEADERS, data: EMPTY });
    const listed = await (await request.get('/api/layouts')).json();
    for (const l of listed.layouts) await request.delete(`/api/layouts/${encodeURIComponent(l.name)}`, { headers: SAVE_HEADERS });
    await use(page);
    expect(errors, 'no console errors').toEqual([]);
  },
});
export { expect };

export async function open(page, query = '?lowfx=1') {
  await page.goto(`/${query}`);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 60_000 });
  await page.waitForFunction(() => window.__protosnap?.scene?.loaded);
}

export const state = page => page.evaluate(() => window.__protosnap.store.state);
export const derived = page => page.evaluate(() => {
  const d = window.__protosnap.derived();
  return { items: d.items, done: [...d.doneIds], errors: d.checks.errors, progress: d.checks.progress };
});
export const hole = (page, id, face) => page.evaluate(([i, f]) => window.__protosnap.screenOfHole(i, f), [id, face]);

// pin hole of a placed part: where a pin of `ref` is right now
export const pinHole = (page, ref, pin) => page.evaluate(([r, p]) => window.__protosnap.derived().phys.pinInfo.get(`${r}.${p}`)?.holeId ?? null, [ref, pin]);

export async function dragFromShelf(page, ref, toHoleId, { rot = 0, face } = {}) {
  const card = page.locator(`[data-testid="part-${ref}"]`);
  const b = await card.boundingBox();
  const p = await hole(page, toHoleId, face);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 12, b.y + b.height / 2, { steps: 3 });
  await page.mouse.move(p.x - 40, p.y - 40, { steps: 6 });
  await page.mouse.move(p.x, p.y, { steps: 6 });
  for (let i = 0; i < rot / 90; i++) await page.keyboard.press('r');
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(100);
}

export async function click(page, holeId, face) {
  const p = await hole(page, holeId, face);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
}

// put parts straight into the store, for specs about something other than dragging
export const placeAll = (page, layout) => page.evaluate(L => {
  const hp = window.__protosnap;
  for (const [ref, [holeId, rot, pad]] of Object.entries(L)) {
    const part = hp.project.guest.parts.find(p => p.ref === ref);
    const spec = hp.project.footprints[part.footprint];
    const h = hp.index.byId(holeId);
    const padSpec = spec.pads.find(p => p.num === (pad ?? '1'));
    const k = ((rot % 360) + 360) % 360 / 90;
    const c = [1, 0, -1, 0][k], s = [0, 1, 0, -1][k];
    const origin = { x: h.x - (padSpec.x * c - padSpec.y * s), y: h.y - (padSpec.x * s + padSpec.y * c) };
    const r = hp.store.dispatch({ type: 'placePart', ref, origin, rot: ((rot % 360) + 360) % 360 });
    if (!r.ok) throw new Error(r.error);
  }
}, layout);

export async function canvasHasContent(page) {
  return page.evaluate(() => {
    const c = document.getElementById('gl');
    const t = document.createElement('canvas');
    t.width = 64; t.height = 40;
    const x = t.getContext('2d');
    x.drawImage(c, 0, 0, 64, 40);
    const d = x.getImageData(0, 0, 64, 40).data;
    const colours = new Set();
    for (let i = 0; i < d.length; i += 4) colours.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
    return colours.size;
  });
}
