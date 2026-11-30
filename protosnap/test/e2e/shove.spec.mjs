import { test, expect, open, derived, pinHole, placeAll } from './helpers.mjs';

const addWire = (page, a, b, color = 'red', face = 'front', gauge = 30) => page.evaluate(([a, b, color, face, gauge]) => {
  const hp = window.__protosnap, ix = hp.index;
  const pt = id => { const h = ix.byId(id); return { x: h.x, y: h.y, face, holeId: id }; };
  hp.store.dispatch({ type: 'addWire', wire: { gauge, color, points: [pt(a), pt(b)] } });
  return hp.store.state.wires.at(-1).id;
}, [a, b, color, face, gauge]);
const wireOf = (page, id) => page.evaluate(id => window.__protosnap.store.state.wires.find(w => w.id === id), id);
const ends = (page, id) => wireOf(page, id).then(w => w.points.map(p => p.holeId));
const solder = (page, id) => ends(page, id).then(e => [e[0], e.at(-1)]);
const route = (page, id) => wireOf(page, id).then(w => JSON.stringify(w.points.map(p => [p.x, p.y, p.face])));
const scr = (page, hole) => page.evaluate(h => window.__protosnap.screenOfHole(h), hole);
const holeBeside = (page, hole, dRows) => page.evaluate(([h, d]) => { const ix = window.__protosnap.index, a = ix.byId(h); return ix.at(a.x, a.y + d * ix.pitch, 0.3).id; }, [hole, dRows]);
const drag = async (page, from, to) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
};

// ---- grab and move a wire: Select tool, no mode to turn on

test('hovering a wire lights it, shows a handle and a grab hand; moving away clears them', async ({ page }) => {
  await open(page);
  await addWire(page, 'P20', 'P30');
  const handles = () => page.evaluate(() => window.__protosnap.shoveHandles());
  expect(await handles()).toBe(0);
  const m = await scr(page, 'P25');
  await page.mouse.move(m.x, m.y);
  expect(await page.evaluate(() => document.getElementById('gl').style.cursor)).toBe('grab');
  expect(await page.evaluate(() => window.__protosnap.ui.hoverWire)).toBe('w1');
  expect(await handles()).toBe(1);
  await page.mouse.move(m.x + 400, m.y + 300);
  expect(await handles()).toBe(0);
  expect(await page.evaluate(() => document.getElementById('gl').style.cursor)).toBe('default');
});

test('grab a wire and drag it up: the run shifts over, both soldered ends stay put', async ({ page }) => {
  await open(page);
  const id = await addWire(page, 'P20', 'P30');
  const m = await scr(page, 'P25');
  await drag(page, m, await scr(page, await holeBeside(page, 'P25', 3)));
  expect(await solder(page, id)).toEqual(['P20', 'P30']);
  const w = await wireOf(page, id);
  expect(w.points.length).toBe(4);
  const ix = await page.evaluate(() => window.__protosnap.index.byId('P20'));
  expect(Math.abs(w.points[1].y - ix.y)).toBeCloseTo(3 * 2.54, 1);
});

test('you can grab a wire a little beside it', async ({ page }) => {
  await open(page);
  const id = await addWire(page, 'P20', 'P30');
  const a = await scr(page, 'P25'), b = await scr(page, await holeBeside(page, 'P25', 1));
  await drag(page, { x: a.x + (b.x - a.x) * 0.3, y: a.y + (b.y - a.y) * 0.3 }, b);
  expect((await wireOf(page, id)).points.length).toBe(4);
});

test('grabbing empty card still pans with a wire on it', async ({ page }) => {
  await open(page);
  await placeAll(page, { U103: ['O10', 270] });
  await addWire(page, 'P40', 'P50');
  const before = await page.evaluate(() => window.__protosnap.screenOfHole('A1'));
  await drag(page, { x: 700, y: 120 }, { x: 740, y: 150 });
  const after = await page.evaluate(() => window.__protosnap.screenOfHole('A1'));
  expect(Math.abs(after.x - before.x) + Math.abs(after.y - before.y)).toBeGreaterThan(10);
});

test('Shift+drag moves the whole wire over, and undo puts it back', async ({ page }) => {
  await open(page);
  const id = await addWire(page, 'P20', 'P30');
  await page.keyboard.down('Shift');
  await drag(page, await scr(page, 'P25'), await scr(page, await holeBeside(page, 'P25', 2)));
  await page.keyboard.up('Shift');
  const after = await ends(page, id);
  expect(after[0]).not.toBe('P20');
  expect(await page.evaluate(() => window.__protosnap.store.state.wires.length)).toBe(1);
  await page.evaluate(() => window.__protosnap.store.undo());
  expect(await ends(page, id)).toEqual(['P20', 'P30']);
});

test('arrows along a run move the whole wire; arrows across it shift the run and keep both ends', async ({ page }) => {
  await open(page);
  const id = await addWire(page, 'P20', 'P30');
  await page.evaluate(id => { window.__protosnap.ui.selectedWire = id; }, id);
  const wide = await page.evaluate(() => { const w = window.__protosnap.store.state.wires[0]; const a = window.__protosnap.screenOfHole(w.points[0].holeId), b = window.__protosnap.screenOfHole(w.points[1].holeId); return Math.abs(b.x - a.x) > Math.abs(b.y - a.y); });
  const [along, back, across, acrossBack] = wide ? ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'] : ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'];
  await page.keyboard.press(along);
  expect((await ends(page, id))[0]).not.toBe('P20');
  await page.keyboard.press(back);
  expect(await ends(page, id)).toEqual(['P20', 'P30']);
  await page.keyboard.press(across);
  expect(await solder(page, id)).toEqual(['P20', 'P30']);
  expect((await wireOf(page, id)).points.length).toBe(4);
  await page.keyboard.press(acrossBack);
  expect((await wireOf(page, id)).points.length).toBe(2);
});

test('shifting the run of a finished connection leaves it finished', async ({ page }) => {
  await open(page);
  await placeAll(page, { U103: ['O10', 270], U104: ['E10', 270] });
  const pin = await pinHole(page, 'U103', '28');
  const id = await page.evaluate(([a, b]) => {
    const hp = window.__protosnap, ix = hp.index;
    const pt = i => { const h = ix.byId(i); return { x: h.x, y: h.y, face: 'front', holeId: i }; };
    const A = pt(a), B = pt(b);
    hp.store.dispatch({ type: 'addWire', wire: { gauge: 30, color: 'blue', points: [A, { x: B.x, y: A.y, face: 'front' }, B] } });
    return hp.store.state.wires.at(-1).id;
  }, [pin, 'J6.5']);
  const base = (await derived(page)).done.length;
  await page.evaluate(id => { window.__protosnap.ui.selectedWire = id; window.__protosnap.ui.shoveSeg = 1; }, id);
  for (const k of ['ArrowLeft', 'ArrowLeft', 'ArrowRight']) await page.keyboard.press(k);
  expect((await derived(page)).done.length).toBe(base);
  expect(await solder(page, id)).toEqual([pin, 'J6.5']);
});

test('nudging past the card edge is refused with a toast and the wire stays put', async ({ page }) => {
  await open(page);
  const id = await addWire(page, 'P20', 'P30');
  await page.evaluate(id => { window.__protosnap.ui.selectedWire = id; }, id);
  let prev = await route(page, id);
  for (let i = 0; i < 200; i++) {
    await page.keyboard.press('ArrowUp');
    const now = await route(page, id);
    if (now === prev) break;
    prev = now;
  }
  await expect(page.locator('#toast .bad').first()).toBeVisible();
  expect(await route(page, id)).toBe(prev);
  expect(await solder(page, id)).toEqual(['P20', 'P30']);
});

// ---- Shove mode: a wire you lay over another pushes it aside

const lay = async (page, a, b) => {
  await page.getByTestId('spool-green').click();
  const pa = await scr(page, a), pb = await scr(page, b);
  await page.mouse.click(pa.x, pa.y);
  await page.mouse.dblclick(pb.x, pb.y);
};

test('Shove is a switch: the button and S flip it, the chip says so, and it is not a tool', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('shove-on')).toHaveCount(0);
  await page.getByTestId('tool-shove').click();
  await expect(page.getByTestId('shove-on')).toBeVisible();
  await expect(page.getByTestId('tool-shove')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('w');
  await expect(page.getByTestId('shove-on')).toBeVisible();          // still on while wiring
  await page.keyboard.press('s');
  await expect(page.getByTestId('shove-on')).toHaveCount(0);
});

test('with Shove on, laying a wire over another bumps the old one aside, both stay soldered, one undo', async ({ page }) => {
  await open(page);
  const old = await addWire(page, 'P22', 'P28', 'red', 'front', 26);          // a 26 AWG takes the whole row
  await page.keyboard.press('s');
  await lay(page, 'P20', 'P30');
  const wires = await page.evaluate(() => window.__protosnap.store.state.wires);
  expect(wires.length).toBe(2);
  expect(await solder(page, old)).toEqual(['P22', 'P28']);
  expect((await wireOf(page, old)).points.length).toBe(4);           // it jogged one hole over
  const ys = await page.evaluate(() => { const ix = window.__protosnap.index; return [ix.byId('P22').y, ix.byId('P20').y]; });
  const bumped = (await wireOf(page, old)).points[1].y;
  expect(Math.abs(Math.abs(bumped - ys[0]) - 2.54)).toBeLessThan(0.01);
  await page.evaluate(() => window.__protosnap.store.undo());
  expect(await page.evaluate(() => window.__protosnap.store.state.wires.length)).toBe(1);
  expect((await wireOf(page, old)).points.length).toBe(2);           // wire and bump undone together
});

test('with Shove off, a wire laid over another leaves it alone', async ({ page }) => {
  await open(page);
  const old = await addWire(page, 'P22', 'P28', 'red', 'front', 26);
  await lay(page, 'P20', 'P30');
  expect(await page.evaluate(() => window.__protosnap.store.state.wires.length)).toBe(2);
  expect((await wireOf(page, old)).points.length).toBe(2);
});

test('with Shove on, a wire on the other face, or crossing, moves nothing', async ({ page }) => {
  await open(page);
  const back = await addWire(page, 'P22', 'P28', 'red', 'back');
  await page.keyboard.press('s');
  await lay(page, 'P20', 'P30');
  expect((await wireOf(page, back)).points.length).toBe(2);
});


test('with Shove on, a 30 AWG laid over a 30 AWG shares the row: nothing moves', async ({ page }) => {
  await open(page);
  const old = await addWire(page, 'P22', 'P28', 'red');
  await page.keyboard.press('s');
  await lay(page, 'P20', 'P30');
  expect(await page.evaluate(() => window.__protosnap.store.state.wires.length)).toBe(2);
  expect((await wireOf(page, old)).points.length).toBe(2);
});

test('with Shove on, the third 30 AWG on a row bumps one of the others', async ({ page }) => {
  await open(page);
  const a = await addWire(page, 'P22', 'P28', 'red');
  const b = await addWire(page, 'P21', 'P29', 'yellow');
  await page.keyboard.press('s');
  await lay(page, 'P20', 'P30');
  const sizes = [(await wireOf(page, a)).points.length, (await wireOf(page, b)).points.length];
  expect(sizes.filter(n => n === 4).length).toBe(1);               // exactly one jogged over
  expect(await page.evaluate(() => window.__protosnap.checks().errors.filter(e => e.code === 'row-full').length)).toBe(0);
});
