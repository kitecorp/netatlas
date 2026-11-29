import { defineConfig, devices } from '@playwright/test';

const PORT = 3201;
// The site's Open Graph picture (npm run social), drawn from e2e/social/card.html with the site's own style sheet,
// fonts and the Overview picture. It needs no cluster and no build: the server serves the repository as it is.
export default defineConfig({
  testDir: 'e2e/social',
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 640 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    baseURL: `http://127.0.0.1:${PORT}`,
  },
  projects: [{ name: 'social' }],
  webServer: {
    // Node reads serve.ts as a module from its import lines; the warning that package.json does not say so is noise.
    command: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON e2e/site/serve.ts . ${PORT}`,
    url: `http://127.0.0.1:${PORT}/package.json`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
