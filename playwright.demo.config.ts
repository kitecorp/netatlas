import { defineConfig } from '@playwright/test';
import kind, { SESSION_FILE, signInProject } from './playwright.kind.config';

// The demo video (npm run demo): one walk through netatlas, recorded against the kind clusters through the kind
// journeys' own port-forward and settings, after scripts/e2e/install.sh. It is not one of the journeys and runs in no
// CI job, since it needs the clusters and minutes; it is run before a release is tagged. The walk changes nothing in
// the clusters, so it has none of the journeys' global setup, which puts back what a stopped journey changed and adds
// atlas-b on netatlas's page. A run that has that setup, such as npm run screenshots, comes first, or the walk shows
// atlas-b waiting to be added (README.md, Development).
export default defineConfig({
  ...kind,
  globalSetup: undefined,
  testDir: 'e2e/demo',
  // The walk waits for the traffic figures and the first Kubescape read before it records, then records for about
  // a minute and a half.
  timeout: 600_000,
  reporter: 'list',
  // A trace records the page's screencast at 800 by 450 pixels, and the recorder then sends the walk's frames at that
  // size too, so the walk keeps no trace.
  use: { ...kind.use, trace: 'off' },
  // Signed in through the page first, as the journeys are; the walk records the pages after it.
  projects: [signInProject, { name: 'demo', dependencies: ['sign-in'], use: { storageState: SESSION_FILE } }],
});
