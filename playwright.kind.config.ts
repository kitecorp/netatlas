import { join } from 'node:path';
import { defineConfig, devices, type Project } from '@playwright/test';

const PORT = 3000;

// Playwright loads this file as CommonJS, so __dirname is the project root.
/** The session e2e/sign-in.setup.ts saves, which every journey starts with. */
export const SESSION_FILE = join(__dirname, 'e2e/.generated/session.json');

/**
 * Signs in once through the page, with the password scripts/e2e/install.sh made for this battery and gave the chart, and
 * saves the session for the journeys, so no journey but 26 types a password. The screenshots and the demo reuse it.
 */
export const signInProject: Project = {
  name: 'sign-in',
  testDir: 'e2e',
  testMatch: /sign-in\.setup\.ts$/,
  metadata: { passwordFile: join(__dirname, 'e2e/.generated/login-password'), sessionFile: SESSION_FILE },
};

// A failed test gets an error-context.md with an aria snapshot of the page, which the HTML report CI
// uploads keeps, and that snapshot shows a password field's value: the Apply journey's token. This
// variable turns that snapshot off (read in node_modules/playwright/lib/index.js, _takePageSnapshot, at
// 1.65.0). It is set here, before any worker starts, so every run of these journeys has it.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

// The journeys against netatlas installed by its chart in two kind clusters (scripts/e2e/up.sh and
// install.sh). They share the clusters and change them, so they run one at a time. Within a project Playwright
// runs them in groups by their options (a file that turns tracing off comes after the others), not in file order,
// so a journey that must come after all the others goes in a later project: kind-late runs journeys 90 to 98
// once every journey of kind passed (98 reads the renewal of atlas-b's token, about 5 minutes after global
// setup added atlas-b), and kind-last runs 99, which stops atlas-b, after those.
export default defineConfig({
  testDir: 'e2e/kind',
  // Puts back what a run stopped inside a journey left behind, so that every run starts clean, then adds atlas-b on the
  // page, which the journeys read it through.
  globalSetup: './e2e/kind/global-setup.ts',
  workers: 1,
  // The first read of a cluster can take a while after an install, and the unreachable journey waits for a probe.
  timeout: 90_000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  // localhost, the name the install notes open the port-forward on: the session cookie leaves out Secure only on
  // localhost, 127.0.0.1 and [::1] (src/server/sign-in.ts), so the browser keeps it over http. The cookie belongs to
  // the name it was set on, so every journey opens this one.
  use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    signInProject,
    // Journeys 01 to 89. A project starts only once its dependencies passed, so a red journey here skips 90 to 99.
    { name: 'kind', testMatch: /\/[0-8]\d-[^/]*\.spec\.ts$/, dependencies: ['sign-in'], use: { storageState: SESSION_FILE } },
    { name: 'kind-late', testMatch: /\/9[0-8]-[^/]*\.spec\.ts$/, dependencies: ['sign-in', 'kind'], use: { storageState: SESSION_FILE } },
    { name: 'kind-last', testMatch: /\/99-[^/]*\.spec\.ts$/, dependencies: ['sign-in', 'kind', 'kind-late'], use: { storageState: SESSION_FILE } },
  ],
  webServer: {
    // A port-forward ends when its pod goes, and journey 25 restarts netatlas: the script starts it again a second
    // after each exit, so the journeys after the restart reach the new pod.
    command: `bash scripts/e2e/port-forward.sh ${PORT}`,
    // /api/health answers 200 once register() has read the registry.
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
