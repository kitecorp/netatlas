import { defineConfig } from '@playwright/test';
import kind, { SESSION_FILE, signInProject } from './playwright.kind.config';

// The README's pictures (npm run screenshots), taken against the kind clusters through the kind journeys'
// own port-forward and settings, so they can be taken again for each release. A config of their own keeps
// npm run e2e:kind from taking them.
export default defineConfig({
  ...kind,
  testDir: 'e2e/screenshots',
  // A picture waits for the traffic figures (up to 60 s each) and then for the first Kubescape read (up to 90 s), so
  // one test can need more than the journeys' 90 s.
  timeout: 180_000,
  // Signed in as the journeys are, through the page, so the pictures show the pages a person sees after signing in.
  projects: [signInProject, { name: 'screenshots', dependencies: ['sign-in'], use: { storageState: SESSION_FILE } }],
});
