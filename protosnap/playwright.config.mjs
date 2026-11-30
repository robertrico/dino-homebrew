// E2E: the real page against the real server on the committed fixture (no KiCad needed), driven by
// Playwright. Locally it drives the installed Chrome; in CI (CI=1) the bundled Chromium.
import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.PROTOSNAP_PORT || 8777);
export const LAYOUT = path.join(os.tmpdir(), 'protosnap_e2e_layout.json');

export default defineConfig({
  testDir: 'test/e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,                       // one server, one layout file
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1440, height: 900 },
    headless: true,
    channel: process.env.CI ? undefined : 'chrome',
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `python3 ../docs/notes/protosnap_gen.py --serve-fixture --port ${PORT} --layout ${LAYOUT}`,
    url: `http://127.0.0.1:${PORT}/api/project`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
