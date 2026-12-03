import { join } from 'node:path';
import { defineConfig } from '@playwright/test';
import kind, { signInProject } from './playwright.kind.config';

const PORT = 3300;

// Playwright loads this file as CommonJS, so __dirname is the project root.
/** The session this config's sign-in project saves, apart from the kind journeys' one, which is a session of another netatlas. */
const SESSION_FILE = join(__dirname, 'e2e/.generated/ambient-session.json');

// The sign-in project types the battery's password, and a failed test's error-context.md holds an aria snapshot that
// shows a password field's value. This variable turns that snapshot off (node_modules/playwright/lib/index.js,
// _takePageSnapshot, at 1.65.0); set here, before any worker starts, so no run of this config goes without it.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

// The journey against netatlas in the cluster netatlas-ambient, which runs Istio in ambient mode with one waypoint
// (scripts/e2e/ambient.sh). It makes real calls in that cluster and reads what netatlas's pages say of them. It runs
// in CI's ambient job only: npm run e2e:kind never reaches e2e/ambient, and no battery script starts this cluster.
export default defineConfig({
  ...kind,
  // The kind journeys' global setup puts atlas-a and atlas-b back as the journeys expect them; this cluster is neither.
  globalSetup: undefined,
  testDir: 'e2e/ambient',
  // The longest test waits for three of Istio's answers (30 s each at most), the first read of the cluster (60 s) and
  // three page texts (30 s each): 240 s, so a wait that fails reports its own message before the test's time runs out.
  timeout: 300_000,
  // localhost, for the reason the kind config gives: the session cookie leaves out Secure only there, so the browser
  // keeps it over http. The kind config's address names its own port-forward, 3000.
  use: { ...kind.use, baseURL: `http://localhost:${PORT}` },
  projects: [
    { ...signInProject, metadata: { ...signInProject.metadata, sessionFile: SESSION_FILE } },
    { name: 'ambient', testMatch: /\/\d\d-[^/]*\.spec\.ts$/, dependencies: ['sign-in'], use: { storageState: SESSION_FILE } },
  ],
  webServer: {
    command: `bash scripts/e2e/port-forward.sh ${PORT} kind-netatlas-ambient netatlas`,
    // /api/health answers 200 once register() has read the registry.
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
