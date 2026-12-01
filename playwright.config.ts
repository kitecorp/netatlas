import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;
// Playwright loads this file as CommonJS, so __dirname is the project root.
const clustersFile = join(__dirname, 'e2e/fixtures/clusters-unreachable.yaml');
/** The session e2e/sign-in.setup.ts saves, which every spec but the signed-out ones starts with. */
const SESSION_FILE = join(__dirname, 'e2e/.generated/standalone/session.json');

// The sign-in setup types this server's password, and a failed test's error-context.md shows a password field's value
// in its aria snapshot: this variable turns that snapshot off, as playwright.kind.config.ts explains.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

export default defineConfig({
  // Only the journeys against the built server; the kind journeys live elsewhere and need clusters.
  testDir: 'e2e/standalone',
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  // localhost: the session cookie leaves out Secure only on localhost, 127.0.0.1 and [::1] (src/server/sign-in.ts), and
  // it belongs to the name it was set on, so every spec opens this one.
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    // Signs in once through the page with the password the web server's command made (e2e/fixtures/settings.json
    // names its file), and saves the session for the specs.
    {
      name: 'sign-in',
      testDir: 'e2e',
      testMatch: /sign-in\.setup\.ts$/,
      metadata: { passwordFile: join(__dirname, 'e2e/.generated/standalone/password'), sessionFile: SESSION_FILE },
      use: { ...devices['Desktop Chrome'] },
    },
    { name: 'chromium', dependencies: ['sign-in'], use: { ...devices['Desktop Chrome'], storageState: SESSION_FILE } },
  ],
  webServer: {
    // A password made for this machine, kept in a git-ignored file, so none is written in the repository.
    command: 'node scripts/e2e/test-password.mjs e2e/.generated/standalone/password && npm run start:standalone',
    // Every page sends a request without a session to /sign-in, and Playwright follows that redirect, so the server
    // counts as ready when the probe answers, which needs no session: 503 until register() has run, then 200.
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PORT: String(PORT),
      HOSTNAME: '127.0.0.1',
      NETATLAS_CLUSTERS_FILE: clustersFile,
      NETATLAS_SETTINGS_FILE: join(__dirname, 'e2e/fixtures/settings.json'),
    },
  },
});
