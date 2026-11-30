import { test, expect, open, state } from './helpers.mjs';

const place = (page, ref = 'U103', ox = 40, oy = 20) => page.evaluate(([ref, ox, oy]) => window.__protosnap.store.dispatch({ type: 'placePart', ref, origin: { x: ox, y: oy }, rot: 0 }), [ref, ox, oy]);
const css = (page, testid, props) => page.getByTestId(testid).evaluate((el, props) => { const s = getComputedStyle(el); return Object.fromEntries(props.map(p => [p, s[p]])); }, props);
const box = (page, testid) => page.getByTestId(testid).boundingBox();

// ---- Cmd/Ctrl+S

test('Ctrl+S and Cmd+S save at once and stop the browser from saving the page', async ({ page }) => {
  await open(page);
  for (const mod of ['ctrlKey', 'metaKey']) {
    const prevented = await page.evaluate(m => { const e = new KeyboardEvent('keydown', { key: 's', [m]: true, cancelable: true, bubbles: true }); document.dispatchEvent(e); return e.defaultPrevented; }, mod);
    expect(prevented, mod).toBe(true);
  }
});

test('Ctrl+S saves instead of waiting for the autosave timer: the pending autosave is cancelled and the layout is written', async ({ page, request }) => {
  await open(page);
  const posted = page.waitForRequest(r => r.url().includes('/api/layout') && r.method() === 'POST', { timeout: 5000 });
  // one synchronous step, so no timer can fire in between however slow the machine is
  const seen = await page.evaluate(() => {
    const h = window.__protosnap;
    h.store.dispatch({ type: 'placePart', ref: 'U103', origin: { x: 40, y: 20 }, rot: 0 });
    const before = h.autosavePending();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true, bubbles: true }));
    return { before, after: h.autosavePending() };
  });
  expect(seen).toEqual({ before: true, after: false });
  await posted;
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await expect(page.locator('#toast')).toContainText('Saved');
  expect(Object.keys((await (await request.get('/api/layout')).json()).parts)).toEqual(['U103']);
});

test('Ctrl+S works while typing in the layout name box, and is not read as the S (Shove) shortcut', async ({ page }) => {
  await open(page);
  await place(page);
  await page.getByTestId('layout-btn').click();
  await page.getByTestId('layout-name-input').focus();
  const posted = page.waitForRequest(r => r.url().includes('/api/layout') && r.method() === 'POST', { timeout: 5000 });
  await page.keyboard.press('Control+s');
  await posted;
  expect(await page.evaluate(() => window.__protosnap.ui.shove)).toBe(false);
  await page.keyboard.press('Escape');
  await page.getByTestId('layout-name-input').evaluate(el => el.blur());
  await page.keyboard.press('s');                                      // a plain S still toggles Shove
  expect(await page.evaluate(() => window.__protosnap.ui.shove)).toBe(true);
});

// ---- the pen chip

test('a chip beside the mode chip shows the spool colour and gauge you hold, in every tool', async ({ page }) => {
  await open(page);
  const chip = page.getByTestId('pen-chip');
  await expect(chip).toBeVisible();
  await expect(chip).toContainText('blue');
  await expect(chip).toContainText('30 AWG');
  await page.getByTestId('spool-red').click();
  await page.getByTestId('gauge-26').click();
  await expect(chip).toContainText('red');
  await expect(chip).toContainText('26 AWG');
  const fill = await page.getByTestId('pen-spool').evaluate(el => el.innerHTML);
  expect(fill.toLowerCase()).toContain('#d8362f');                      // the red of the spool
  for (const key of ['v', 'j', 'w']) { await page.keyboard.press(key); await expect(chip).toBeVisible(); await expect(chip).toContainText('red'); }
  await page.keyboard.press('v');
  await expect(chip).toContainText('26 AWG');
});

test('the chips sit at the left of the stage, mode chip first, pen chip after it, and make room for a banner', async ({ page }) => {
  await open(page);
  const stage = await page.locator('#stage').boundingBox();
  const m = await box(page, 'mode-chip'), p = await box(page, 'pen-chip');
  expect(m.x - stage.x).toBeGreaterThanOrEqual(8);
  expect(m.x - stage.x).toBeLessThanOrEqual(20);
  expect(p.x).toBeGreaterThanOrEqual(m.x + m.width - 1);
  expect(Math.abs(p.y - m.y)).toBeLessThan(6);
  expect(p.x + p.width - stage.x).toBeLessThan(stage.width / 2);        // the left half, not centred
});

// ---- the tools panel

test('the yellow outline is gone: the held spool and gauge read as pressed buttons, not outlined ones', async ({ page }) => {
  await open(page);
  for (const id of ['spool-blue', 'gauge-30', 'tool-select']) {
    const s = await css(page, id, ['outlineStyle', 'outlineWidth', 'borderTopColor']);
    expect(['none', 'hidden'].includes(s.outlineStyle) || s.outlineWidth === '0px', `${id} outline ${s.outlineStyle} ${s.outlineWidth}`).toBe(true);
    expect(s.borderTopColor, `${id} border`).not.toBe('rgb(255, 180, 84)');
  }
  await page.getByTestId('spool-red').click();
  const s = await css(page, 'spool-red', ['outlineStyle', 'borderTopColor']);
  expect(s.outlineStyle).toBe('none');
  expect(s.borderTopColor).not.toBe('rgb(255, 180, 84)');
});

test('Select and Shove sit below the gauge buttons, inside the panel, as full-width buttons', async ({ page }) => {
  await open(page);
  const g = await box(page, 'gauge-30'), sel = await box(page, 'tool-select'), sh = await box(page, 'tool-shove');
  const panel = await page.locator('#tools').boundingBox();
  expect(sel.y).toBeGreaterThanOrEqual(g.y + g.height);
  expect(sh.y).toBeGreaterThanOrEqual(g.y + g.height);
  for (const b of [sel, sh]) { expect(b.x).toBeGreaterThanOrEqual(panel.x); expect(b.x + b.width).toBeLessThanOrEqual(panel.x + panel.width); expect(b.height).toBeGreaterThanOrEqual(28); }
  const spools = await box(page, 'spool-white');
  expect(spools.x + spools.width).toBeLessThanOrEqual(panel.x + panel.width);       // the spool row no longer overflows
  expect((await box(page, 'tool-jumper')).x + (await box(page, 'tool-jumper')).width).toBeLessThanOrEqual(panel.x + panel.width);
});

test('Select shows pressed while it is the tool, Shove while it is on', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('tool-shove')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('tool-shove').click();
  await expect(page.getByTestId('tool-shove')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('w');
  await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('tool-select').click();
  await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');
});

// ---- buttons look and feel like buttons

const BUTTONS = ['save', 'layout-btn', 'verify-btn', 'toggle-ratsnest', 'toggle-see', 'cam-top', 'cam-angled', 'cam-close', 'spool-red', 'gauge-26', 'tool-select', 'tool-shove', 'tool-jumper'];

test('every button has a visible face: a border and a background that is not transparent', async ({ page }) => {
  await open(page);
  for (const id of BUTTONS) {
    const s = await css(page, id, ['borderTopWidth', 'backgroundColor', 'cursor']);
    expect(parseFloat(s.borderTopWidth), `${id} border`).toBeGreaterThan(0);
    expect(s.backgroundColor, `${id} background`).not.toBe('rgba(0, 0, 0, 0)');
    expect(s.cursor, `${id} cursor`).toBe('pointer');
  }
});

test('hovering lightens a button and pressing it visibly pushes it in', async ({ page }) => {
  await open(page);
  for (const id of ['save', 'toggle-see', 'cam-top', 'gauge-26', 'tool-select']) {          // presses with no modal side effects
    const el = page.getByTestId(id);
    await page.mouse.move(5, 500);
    const idle = await css(page, id, ['backgroundColor', 'boxShadow', 'transform']);
    await el.hover();
    await expect.poll(async () => (await css(page, id, ['backgroundColor'])).backgroundColor, { message: `${id} hover`, timeout: 3000 }).not.toBe(idle.backgroundColor);
    await page.mouse.down();
    await expect.poll(async () => { const d = await css(page, id, ['boxShadow', 'transform']); return `${d.boxShadow}|${d.transform}`; }, { message: `${id} active`, timeout: 3000 }).not.toBe(`${idle.boxShadow}|${idle.transform}`);
    await page.mouse.up();
    await page.mouse.move(5, 500);
  }
});

test('toggles read as on or off at a glance: pressed is a different face from unpressed', async ({ page }) => {
  await open(page);
  await page.waitForTimeout(200);
  const on = await css(page, 'toggle-ratsnest', ['backgroundColor', 'color', 'borderTopColor']);
  await page.getByTestId('toggle-ratsnest').click();
  await page.mouse.move(5, 500);
  await page.waitForTimeout(200);
  const off = await css(page, 'toggle-ratsnest', ['backgroundColor', 'color', 'borderTopColor']);
  expect(`${on.backgroundColor}|${on.borderTopColor}`).not.toBe(`${off.backgroundColor}|${off.borderTopColor}`);
});

test('the header buttons are big enough to hit and do not overlap', async ({ page }) => {
  await open(page);
  const ids = ['verify-btn', 'toggle-ratsnest', 'toggle-see', 'cam-top', 'cam-angled', 'cam-close', 'zoom-out', 'zoom-in'];
  const rects = [];
  for (const id of ids) {
    const b = await box(page, id);
    expect(b.height, `${id} height`).toBeGreaterThanOrEqual(28);
    expect(b.width, `${id} width`).toBeGreaterThanOrEqual(28);
    rects.push([id, b]);
  }
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const [, a] = rects[i], [, b] = rects[j];
    expect(a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y || b.y + b.height <= a.y, `${rects[i][0]} overlaps ${rects[j][0]}`).toBe(true);
  }
});

test('zoom buttons keep zooming while held, the percentage resets the view, and the camera preset shows which is active', async ({ page }) => {
  await open(page);
  const pct = async () => parseInt(await page.getByTestId('zoom').textContent(), 10);
  const start = await pct();
  await page.getByTestId('zoom-in').click();
  const one = await pct();
  expect(one).toBeGreaterThan(start);
  await page.getByTestId('zoom-in').hover();
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  const held = await pct();
  expect(held).toBeGreaterThan(one * 1.3);                              // far more than one more click
  await page.getByTestId('zoom').click();
  expect(await pct()).toBe(start);                                      // back to the opening view
  await page.keyboard.press('1');
  await expect(page.getByTestId('cam-top')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('3');
  await expect(page.getByTestId('cam-close')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('cam-top')).toHaveAttribute('aria-pressed', 'false');
});

test('clicking a header button does not steal the keyboard: shortcuts still work afterwards', async ({ page }) => {
  await open(page);
  await page.getByTestId('toggle-see').click();
  await page.keyboard.press('w');
  await expect(page.getByTestId('tool-label')).toContainText('AWG');
  await page.keyboard.press('v');
  await expect(page.getByTestId('tool-label')).toContainText('Select');
});

// ---- camera drags: RIGHT button orbits, MIDDLE button pans; on both, Shift limits to left-right and Space to up-down

const drag = async (page, from, to, { button = 'left', hold = [] } = {}) => {
  await page.mouse.move(from.x, from.y);
  for (const k of hold) await page.keyboard.down(k);
  await page.mouse.down({ button });
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up({ button });
  for (const k of hold) await page.keyboard.up(k);
};
const hole = (page, id) => page.evaluate(h => window.__protosnap.screenOfHole(h), id);
const camera = page => page.evaluate(() => ({ ...window.__protosnap.scene.camera3 }));
const A = { x: 600, y: 400 };

// -- right button: orbit

test('right-drag orbits freely: yaw and tilt both change, the view does not pan', async ({ page }) => {
  await open(page);
  const a = await camera(page);
  await drag(page, A, { x: 700, y: 450 }, { button: 'right' });
  const b = await camera(page);
  expect(b.yaw).not.toBe(a.yaw); expect(b.el).not.toBe(a.el);
  expect(b.tx).toBe(a.tx); expect(b.tz).toBe(a.tz);
});

test('Shift + right-drag orbits left-right only, however the mouse wanders up and down', async ({ page }) => {
  await open(page);
  const a = await camera(page);
  await drag(page, A, { x: 700, y: 480 }, { button: 'right', hold: ['Shift'] });
  const b = await camera(page);
  expect(b.yaw).not.toBe(a.yaw);
  expect(b.el).toBe(a.el);
  expect(b.tx).toBe(a.tx); expect(b.tz).toBe(a.tz);
});

test('Space + right-drag tilts up-down only, however the mouse wanders sideways', async ({ page }) => {
  await open(page);
  const a = await camera(page);
  await drag(page, A, { x: 700, y: 330 }, { button: 'right', hold: ['Space'] });
  const b = await camera(page);
  expect(b.el).not.toBe(a.el);
  expect(b.yaw).toBe(a.yaw);
  expect(b.tx).toBe(a.tx); expect(b.tz).toBe(a.tz);
});

test('the orbit follows the mouse on its axis, both ways', async ({ page }) => {
  await open(page);
  const a = await camera(page);
  await drag(page, { x: 700, y: 400 }, { x: 760, y: 400 }, { button: 'right', hold: ['Shift'] });
  const r = await camera(page);
  await drag(page, { x: 700, y: 400 }, { x: 560, y: 400 }, { button: 'right', hold: ['Shift'] });
  const l = await camera(page);
  expect(Math.sign(r.yaw - a.yaw)).not.toBe(0);
  expect(Math.sign(l.yaw - r.yaw)).toBe(-Math.sign(r.yaw - a.yaw));
  await drag(page, { x: 700, y: 400 }, { x: 700, y: 360 }, { button: 'right', hold: ['Space'] });
  const up = await camera(page);
  await drag(page, { x: 700, y: 400 }, { x: 700, y: 440 }, { button: 'right', hold: ['Space'] });
  const down = await camera(page);
  expect(Math.sign(down.el - up.el)).toBe(-Math.sign(up.el - l.el));
});

test('right-drag: both keys together orbit freely; letting one go mid-drag limits the rest of the drag', async ({ page }) => {
  await open(page);
  const a = await camera(page);
  await page.mouse.move(A.x, A.y);
  await page.keyboard.down('Shift'); await page.keyboard.down('Space');
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(650, 440, { steps: 4 });
  const mid = await camera(page);
  expect(mid.yaw).not.toBe(a.yaw); expect(mid.el).not.toBe(a.el);
  await page.keyboard.up('Space');
  await page.mouse.move(720, 500, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await page.keyboard.up('Shift');
  const end = await camera(page);
  expect(end.yaw).not.toBe(mid.yaw);
  expect(end.el).toBe(mid.el);
});

// -- middle button: pan

test('middle-drag pans freely: the card moves both ways on screen, the angle does not change', async ({ page }) => {
  await open(page);
  const a = await hole(page, 'P40'), c0 = await camera(page);
  await drag(page, A, { x: 650, y: 450 }, { button: 'middle' });
  const b = await hole(page, 'P40'), c1 = await camera(page);
  expect(Math.abs(b.x - a.x)).toBeGreaterThan(15); expect(Math.abs(b.y - a.y)).toBeGreaterThan(15);
  expect(c1.yaw).toBe(c0.yaw); expect(c1.el).toBe(c0.el);
});

test('Shift + middle-drag pans along X only, however the mouse wanders in Y', async ({ page }) => {
  await open(page);
  const a = await hole(page, 'P40'), c0 = await camera(page);
  await drag(page, A, { x: 700, y: 470 }, { button: 'middle', hold: ['Shift'] });
  const b = await hole(page, 'P40'), c1 = await camera(page);
  expect(Math.abs(b.x - a.x)).toBeGreaterThan(40);
  expect(Math.abs(b.y - a.y)).toBeLessThan(2);
  expect(c1.yaw).toBe(c0.yaw); expect(c1.el).toBe(c0.el);
});

test('Space + middle-drag pans along Y only, however the mouse wanders in X', async ({ page }) => {
  await open(page);
  const a = await hole(page, 'P40'), c0 = await camera(page);
  await drag(page, A, { x: 690, y: 480 }, { button: 'middle', hold: ['Space'] });
  const b = await hole(page, 'P40'), c1 = await camera(page);
  expect(Math.abs(b.y - a.y)).toBeGreaterThan(30);
  expect(Math.abs(b.x - a.x)).toBeLessThan(2);
  expect(c1.yaw).toBe(c0.yaw); expect(c1.el).toBe(c0.el);
});

test('the pan follows the mouse on its axis, both ways', async ({ page }) => {
  await open(page);
  const a = await hole(page, 'P40');
  await drag(page, { x: 700, y: 400 }, { x: 760, y: 400 }, { button: 'middle', hold: ['Shift'] });
  const r = await hole(page, 'P40');
  await drag(page, { x: 700, y: 400 }, { x: 560, y: 400 }, { button: 'middle', hold: ['Shift'] });
  const l = await hole(page, 'P40');
  expect(r.x - a.x).toBeGreaterThan(20);
  expect(l.x - r.x).toBeLessThan(-80);
});

test('middle-drag: both keys together pan freely; letting one go mid-drag limits the rest of the drag', async ({ page }) => {
  await open(page);
  const a = await hole(page, 'P40');
  await page.mouse.move(A.x, A.y);
  await page.keyboard.down('Shift'); await page.keyboard.down('Space');
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(650, 440, { steps: 4 });
  const mid = await hole(page, 'P40');
  expect(Math.abs(mid.x - a.x)).toBeGreaterThan(15); expect(Math.abs(mid.y - a.y)).toBeGreaterThan(15);
  await page.keyboard.up('Space');
  await page.mouse.move(720, 520, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  await page.keyboard.up('Shift');
  const end = await hole(page, 'P40');
  expect(Math.abs(end.x - mid.x)).toBeGreaterThan(30);
  expect(Math.abs(end.y - mid.y)).toBeLessThan(2);
});

// -- left button and the rest

test('left-drag on the card still pans freely, with or without Shift (Shift only means something over a wire)', async ({ page }) => {
  await open(page);
  for (const hold of [[], ['Shift']]) {
    const a = await hole(page, 'P40');
    await drag(page, A, { x: 650, y: 450 }, { button: 'left', hold });
    const b = await hole(page, 'P40');
    expect(Math.hypot(b.x - a.x, b.y - a.y), String(hold)).toBeGreaterThan(20);
    expect(Math.abs(b.x - a.x), String(hold)).toBeGreaterThan(10); expect(Math.abs(b.y - a.y), String(hold)).toBeGreaterThan(10);
  }
});

test('middle-click does not start the browser autoscroll, and Space neither scrolls the page nor traps a focused button', async ({ page }) => {
  await open(page);
  const prevented = await page.evaluate(() => { const e = new MouseEvent('mousedown', { button: 1, cancelable: true, bubbles: true }); document.getElementById('gl').dispatchEvent(e); return e.defaultPrevented; });
  expect(prevented).toBe(true);
  expect(await page.evaluate(() => { const e = new KeyboardEvent('keydown', { code: 'Space', key: ' ', cancelable: true, bubbles: true }); document.body.dispatchEvent(e); return e.defaultPrevented; })).toBe(true);
  await page.getByTestId('toggle-see').focus();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('toggle-see')).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('a manual orbit or pan leaves the camera preset', async ({ page }) => {
  await open(page);
  await page.keyboard.press('1');
  await expect(page.getByTestId('cam-top')).toHaveAttribute('aria-pressed', 'true');
  await drag(page, A, { x: 700, y: 400 }, { button: 'right', hold: ['Shift'] });
  await expect(page.getByTestId('cam-top')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('2');
  await expect(page.getByTestId('cam-angled')).toHaveAttribute('aria-pressed', 'true');
  await drag(page, A, { x: 650, y: 400 }, { button: 'middle', hold: ['Shift'] });
  await expect(page.getByTestId('cam-angled')).toHaveAttribute('aria-pressed', 'false');
});

// ---- the header always fits: no button wraps, hides behind the view, or overlaps another

for (const width of [1180, 1280, 1366, 1440, 1920]) {
  test(`at ${width} px wide every header control is on one row, inside the header, and not overlapped`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await open(page);
    const r = await page.evaluate(() => {
      const h = document.querySelector('header'), hb = h.getBoundingClientRect();
      const els = [...h.querySelectorAll('button')].filter(b => b.offsetParent !== null && getComputedStyle(b).visibility !== 'hidden');
      return { scrollW: h.scrollWidth, clientW: h.clientWidth, top: hb.top, bottom: hb.bottom,
        boxes: els.map(b => { const q = b.getBoundingClientRect(); return { id: b.dataset.testid ?? b.id ?? b.textContent, x: q.left, y: q.top, w: q.width, h: q.height, lines: Math.round(q.height / 12) }; }) };
    });
    expect(r.scrollW, 'the header overflows sideways').toBeLessThanOrEqual(r.clientW);
    for (const b of r.boxes) {
      expect(b.y, `${b.id} sits inside the header`).toBeGreaterThanOrEqual(r.top - 1);
      expect(b.y + b.h, `${b.id} sits inside the header`).toBeLessThanOrEqual(r.bottom + 1);
      expect(b.h, `${b.id} is a single line`).toBeLessThan(42);
      expect(b.x + b.w, `${b.id} is on screen`).toBeLessThanOrEqual(width + 1);
    }
    for (let i = 0; i < r.boxes.length; i++) for (let j = i + 1; j < r.boxes.length; j++) {
      const a = r.boxes[i], b = r.boxes[j];
      expect(a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} overlaps ${b.id}`).toBe(true);
    }
    for (const id of ['design-open', 'design-new-btn', 'design-reload', 'save', 'layout-btn', 'verify-btn', 'toggle-ratsnest', 'toggle-see', 'zoom-in']) {
      const el = page.getByTestId(id);
      await expect(el).toBeVisible();
      const box = await el.boundingBox();
      const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.dataset.testid ?? null, [box.x + box.width / 2, box.y + box.height / 2]);
      expect(hit, `${id} is what you hit when you click its middle`).toBe(id);
    }
  });
}
