import { defineConfig, devices } from '@playwright/test';

const PORT = 3200;
// The folder scripts/build-site.sh built. The journeys read it and never build it, because a build needs docker and
// CI's site job has just made one: SITE_DIR=<folder> npm run e2e:site.
const folder = process.env.SITE_DIR;
if (!folder) throw new Error('SITE_DIR names no folder: build the site with scripts/build-site.sh <folder>, then run SITE_DIR=<folder> npm run e2e:site');

// The built site in a browser, at a phone's width and a laptop's, in light and in dark: in Chromium, and in WebKit,
// Safari's engine, for what WebKit does its own way (e2e/site/safari.spec.ts).
export default defineConfig({
  testDir: 'e2e/site',
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'site', testIgnore: /safari\.spec\.ts$/ },
    { name: 'webkit', testMatch: /safari\.spec\.ts$/, use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    // Node reads serve.ts as a module from its import lines; the warning that package.json does not say so is noise.
    command: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON e2e/site/serve.ts "${folder}" ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
