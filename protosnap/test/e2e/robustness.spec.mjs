import { test, expect, open, click, dragFromShelf, state, derived, hole, pinHole, placeAll, SAVE_HEADERS } from './helpers.mjs';

const mutateProject = (page, fn) => page.route('**/api/project', async route => {
  const r = await route.fetch();
  const j = await r.json();
  fn(j);
  await route.fulfill({ response: r, json: j });
});

test('hostile names in the netlist are shown as text and never run', async ({ page }) => {
  const evil = '<img src=x onerror="window.__xss=1">';
  await mutateProject(page, j => {
    j.guest.parts[0].value = evil;
    j.guest.parts[0].ref = 'U"><script>window.__xss=2</script>';
    for (const part of j.guest.parts) for (const pin of part.pins) if (pin.net === '/SA0') { pin.net = `<b onclick="window.__xss=3">${evil}`; pin.name = evil; }
    j.guest.nets.forEach(n => { if (n.name === '/SA0') n.name = `<b>${evil}`; });
  });
  await open(page);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  await expect(page.getByTestId('shelf')).toContainText('<img src=x onerror=');
  expect(await page.locator('#shelf img[src="x"]').count()).toBe(0);
  expect(await page.locator('#shelf script').count()).toBe(0);
});

test('a part whose footprint has no through-hole pads is a box you can still place', async ({ page }) => {
  await mutateProject(page, j => {
    j.guest.parts.push({ ref: 'R9', value: '10k', footprint: 'Resistor_SMD:R_0603', pins: [] });
    j.footprints['Resistor_SMD:R_0603'] = { pads: [], court: [-1.5, -1, 1.5, 1], kind: 'box', height: 1, warning: 'Resistor_SMD:R_0603 has no through-hole pads; shown as a box' };
  });
  await open(page);
  await expect(page.getByTestId('part-R9')).toBeVisible();
  await expect(page.getByTestId('part-R9')).toContainText('box');
  await dragFromShelf(page, 'R9', 'P20');
  expect(Object.keys((await state(page)).parts)).toContain('R9');
  await expect(page.getByTestId('badge-R9')).toContainText('Placed');
});

test('a part with an unknown footprint spec does not stop the page from loading', async ({ page }) => {
  await mutateProject(page, j => {
    j.guest.parts.push({ ref: 'Q1', value: 'weird', footprint: 'Nope:Missing', pins: [] });
  });
  await open(page);
  await expect(page.getByTestId('part-Q1')).toBeVisible();
  await expect(page.locator('[data-act="part"]')).toHaveCount(10);
});

test('a project with no guest parts shows an empty shelf, not an error', async ({ page }) => {
  await mutateProject(page, j => { j.guest.parts = []; j.guest.nets = []; j.guest.proto = null; });
  await open(page);
  await expect(page.getByTestId('shelf-count')).toHaveText('0 of 0 placed');
  await expect(page.getByTestId('objectives-empty')).toBeVisible();
});

test('a failing project API is shown on the page, not as a blank screen', async ({ page }) => {
  page.__allowHttpErrors = true;
  await page.route('**/api/project', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"FileNotFoundError: no .kicad_sch in /guest"}' }));
  await page.goto('/?lowfx=1');
  await expect(page.getByTestId('banner')).toContainText('no .kicad_sch');
});

test('a project that is not JSON is shown as an error too', async ({ page }) => {
  page.__allowHttpErrors = true;
  await page.route('**/api/project', route => route.fulfill({ status: 200, contentType: 'text/plain', body: 'oops' }));
  await page.goto('/?lowfx=1');
  await expect(page.getByTestId('banner')).toBeVisible();
});

test('two hundred wires do not freeze the page', async ({ page }) => {
  await open(page);
  const ms = await page.evaluate(() => {
    const hp = window.__protosnap;
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) {
      const row = 'ABCDEFGHIJKLMNOPQRST'[i % 20], col = 5 + (i % 40);
      const a = hp.index.byId(`${row}${col}`), b = hp.index.byId(`${row}${col + 3}`);
      if (!a || !b) continue;
      hp.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'red', points: [{ x: a.x, y: a.y, face: 'front', holeId: a.id }, { x: b.x, y: b.y, face: 'front', holeId: b.id }] } });
    }
    return performance.now() - t0;
  });
  expect(ms).toBeLessThan(30_000);
  expect((await state(page)).wires.length).toBeGreaterThan(150);
  await expect(page.getByTestId('cut-list')).toContainText('wires');
  await page.getByTestId('cam-top').click();
  await page.mouse.move(700, 400);
  await expect(page.getByTestId('zoom')).toContainText('%');
});

test('Escape in the middle of a drag drops nothing', async ({ page }) => {
  await open(page);
  const card = page.locator('[data-testid="part-U104"]');
  const b = await card.boundingBox();
  const p = await hole(page, 'E10');
  await page.mouse.move(b.x + 40, b.y + 20);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 30, { steps: 3 });
  await page.mouse.move(p.x, p.y, { steps: 8 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await state(page)).parts).toEqual({});
  expect(await page.evaluate(() => window.__protosnap.ui.drag)).toBeNull();
});

test('undo while routing a wire cancels the wire; so does choosing another tool', async ({ page }) => {
  await open(page);
  await placeAll(page, { U103: ['O10', 270] });
  await page.getByTestId('spool-red').click();
  await click(page, await pinHole(page, 'U103', '1'));
  expect(await page.evaluate(() => window.__protosnap.router.active)).toBe(true);
  await page.keyboard.press('Meta+z');
  expect(await page.evaluate(() => window.__protosnap.router.active)).toBe(false);
  await page.keyboard.press('Meta+Shift+z');
  await click(page, await pinHole(page, 'U103', '1'));
  expect(await page.evaluate(() => window.__protosnap.router.active)).toBe(true);
  await page.getByTestId('tool-jumper').click();
  expect(await page.evaluate(() => window.__protosnap.router.active)).toBe(false);
});

test('a wire stays when the part it was soldered to is removed, and its objective comes back', async ({ page }) => {
  await open(page);
  await placeAll(page, { U103: ['O10', 270] });
  const pin = await pinHole(page, 'U103', '28');
  await page.getByTestId('spool-blue').click();
  await click(page, pin);
  await click(page, 'J6.5');
  expect((await state(page)).wires).toHaveLength(1);
  const doneBefore = (await derived(page)).done.length;
  await page.evaluate(() => window.__protosnap.select('U103'));
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__protosnap.store.dispatch({ type: 'removePart', ref: 'U103' }));
  const s = await state(page);
  expect(s.parts).toEqual({});
  expect(s.wires).toHaveLength(1);
  expect((await derived(page)).items).toEqual([]);
  expect(doneBefore).toBeGreaterThan(0);
});

test('a layout with a part placed off the card loads and reports it, without crashing', async ({ page, request }) => {
  await request.post('/api/layout', { headers: SAVE_HEADERS, data: { version: 1, parts: { U104: { origin: { x: -50, y: -50 }, rot: 0 } }, wires: [], jumpers: [] } });
  await open(page);
  await page.getByTestId('checks-toggle').click();
  await expect(page.getByTestId('checks')).toContainText('off the card');
  await expect(page.getByTestId('checks-summary')).toContainText('problem');
});

test('a pin hover names the part, the pin, its function and its net', async ({ page }) => {
  await open(page);
  await placeAll(page, { U103: ['O10', 270] });
  const h = await pinHole(page, 'U103', '28');
  const p = await hole(page, h);
  await page.mouse.move(p.x, p.y);
  await expect(page.getByTestId('readout')).toContainText('U103 pin 28');
  await expect(page.getByTestId('readout')).toContainText('SA0');
});

test('the jumper tool bends vertical-first after Tab, and records the face', async ({ page }) => {
  await open(page);
  await page.getByTestId('tool-jumper').click();
  await click(page, 'R10');
  await page.keyboard.press('Tab');
  await click(page, 'T12');
  const j = (await state(page)).jumpers[0];
  expect(j.bend).toBe('vh');
  expect(j.face).toBe('front');
});

test('a back-face jumper and a 26 AWG wire are recorded as such', async ({ page }) => {
  await open(page);
  await page.getByTestId('face-back').click();
  await page.waitForFunction(() => !window.__protosnap.scene.animating && window.__protosnap.scene.face === 'back');
  await page.getByTestId('tool-jumper').click();
  await click(page, 'R10', 'back');
  await click(page, 'R13', 'back');
  expect((await state(page)).jumpers[0].face).toBe('back');
  await page.getByTestId('gauge-26').click();
  await page.getByTestId('spool-green').click();
  await click(page, 'P10', 'back');
  await click(page, 'P20', 'back');
  await page.mouse.dblclick((await hole(page, 'P20', 'back')).x, (await hole(page, 'P20', 'back')).y);
  const w = (await state(page)).wires[0];
  expect(w.gauge).toBe(26);
  expect(w.color).toBe('green');
  await expect(page.getByTestId('cut-list')).toContainText('26 AWG');
});

test('right-click and the context menu do nothing to the layout', async ({ page }) => {
  await open(page);
  await page.getByTestId('spool-red').click();
  const p = await hole(page, 'P26');
  await page.mouse.click(p.x, p.y, { button: 'right' });
  expect(await page.evaluate(() => window.__protosnap.router.active)).toBe(false);
  expect(await state(page)).toEqual({ parts: {}, wires: [], jumpers: [] });
});

test('clicking a placed part card on the shelf selects it and moves the camera close', async ({ page }) => {
  await open(page);
  await placeAll(page, { U104: ['E10', 270] });
  const before = await page.evaluate(() => ({ ...window.__protosnap.scene.camera3 }));
  await page.getByTestId('part-U104').click();
  expect(await page.evaluate(() => window.__protosnap.ui.selected)).toBe('U104');
  const after = await page.evaluate(() => ({ ...window.__protosnap.scene.camera3 }));
  expect(after.d).toBeLessThan(before.d);
});

test('many quick edits end in one consistent saved layout', async ({ page, request }) => {
  await open(page);
  await page.evaluate(() => {
    const hp = window.__protosnap;
    for (const [ref, id] of [['U104', 'E10'], ['U103', 'O10']]) {
      const part = hp.project.guest.parts.find(p => p.ref === ref);
      const spec = hp.project.footprints[part.footprint];
      const h = hp.index.byId(id);
      hp.store.dispatch({ type: 'placePart', ref, origin: { x: h.x, y: h.y + (ref === 'U103' ? spec.pads[0].x : 0) }, rot: 270 });
    }
    hp.store.undo(); hp.store.redo(); hp.store.undo(); hp.store.redo();
  });
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  const saved = await (await request.get('/api/layout')).json();
  expect(saved.parts).toEqual((await state(page)).parts);
});

test('a cancelled pointer (a touch interrupted, a window lost) ends a drag instead of leaving it stuck', async ({ page }) => {
  await open(page);
  const card = page.locator('[data-testid="part-U104"]');
  const b = await card.boundingBox();
  const p = await hole(page, 'E10');
  await page.mouse.move(b.x + 40, b.y + 20);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 30, { steps: 3 });
  await page.mouse.move(p.x, p.y, { steps: 6 });
  expect(await page.evaluate(() => !!window.__protosnap.ui.drag)).toBe(true);
  await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
  expect(await page.evaluate(() => window.__protosnap.ui.drag)).toBeNull();
  await page.mouse.up();
  expect((await state(page)).parts).toEqual({});
});
