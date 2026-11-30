import { test, expect, open } from './helpers.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const base = () => JSON.parse(readFileSync(join(here, '..', 'fixtures', 'project.json'), 'utf8'));

// serve the real project with its footprints doctored, the way a wrong choice in KiCad would look
async function withProject(page, mutate) {
  const p = base();
  mutate(p);
  await page.route('**/api/project', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(p) }));
  await open(page);
}

test('a healthy project shows no footprint warnings anywhere', async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-testid^="fp-warn-"]')).toHaveCount(0);
  await page.keyboard.press('y');
  await expect(page.getByTestId('verify-blockers')).not.toContainText('Is this the right footprint');
});

test('a part whose footprint lacks a pin the symbol uses is flagged on the shelf, with the reason on hover', async ({ page }) => {
  await withProject(page, p => { const u = p.guest.parts.find(x => x.ref === 'U104'); p.footprints[u.footprint] = { ...p.footprints[u.footprint], pads: p.footprints[u.footprint].pads.slice(0, 8) }; });
  const warn = page.getByTestId('fp-warn-U104');
  await expect(warn).toBeVisible();
  await expect(warn).toHaveAttribute('title', /no pad in footprint/);
  await expect(page.getByTestId('fp-warn-U103')).toHaveCount(0);
});

test('the verifier fails on it with the part and pins named, even before anything is placed', async ({ page }) => {
  await withProject(page, p => { const u = p.guest.parts.find(x => x.ref === 'U104'); p.footprints[u.footprint] = { ...p.footprints[u.footprint], pads: p.footprints[u.footprint].pads.slice(0, 8) }; });
  await page.keyboard.press('y');
  await expect(page.getByTestId('verify-verdict')).toHaveText('FAIL');
  await expect(page.getByTestId('verify-blockers')).toContainText('U104');
  await expect(page.getByTestId('verify-blockers')).toContainText('Is this the right footprint');
});

test('an SMD footprint, or one off the 2.54 grid, is flagged with a clear reason', async ({ page }) => {
  await withProject(page, p => {
    const c = p.guest.parts.find(x => x.ref === 'C1'); p.footprints[c.footprint] = { pads: [], court: [0, 0, 1, 1], kind: 'box', height: 1, warning: 'SMD only' };
    const j = p.guest.parts.find(x => x.ref === 'J1'); p.footprints[j.footprint] = { ...p.footprints[j.footprint], pads: p.footprints[j.footprint].pads.map((pd, i) => ({ ...pd, y: i * 1.27 })) };
  });
  await expect(page.getByTestId('fp-warn-C1')).toHaveAttribute('title', /no through-hole pads/);
  await expect(page.getByTestId('fp-warn-J1')).toHaveAttribute('title', /off the 2.54 mm grid/);
});

test('a near-grid footprint is only advice: it does not fail the layout or flag the shelf as an error', async ({ page }) => {
  await withProject(page, p => { const u = p.guest.parts.find(x => x.ref === 'U104'); p.footprints[u.footprint] = { ...p.footprints[u.footprint], pads: p.footprints[u.footprint].pads.map((pd, i) => (i === 3 ? { ...pd, y: pd.y + 0.18 } : pd)) }; });
  await expect(page.getByTestId('fp-warn-U104')).toHaveAttribute('data-severity', 'warning');
  await page.keyboard.press('y');
  await expect(page.getByTestId('verify-advisories')).toContainText('off the 2.54 mm grid');
  await expect(page.getByTestId('verify-blockers')).not.toContainText('grid');           // advice, not a blocker
});
