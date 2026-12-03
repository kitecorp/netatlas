import { defineConfig, devices } from '@playwright/test';

const PORT = 3001;

// A failed test gets an error-context.md with an aria snapshot of the page, which the HTML report CI uploads keeps, and
// that snapshot shows a password field's value: the password typed into oauth2-proxy's form. This variable turns that
// snapshot off (read in node_modules/playwright/lib/index.js, _takePageSnapshot, at 1.65.0). It is set here, before any
// worker starts, so every run of this journey has it.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

// The journey against the second release of netatlas in atlas-a, proxied, which scripts/e2e/proxy.sh installs with
// login.type proxy, so the chart's oauth2-proxy stands in front of it. Its own config, folders and port, because a second
// release during the kind journeys would change their counts, and because the kind run's report in playwright-report/
// is the one CI's failure upload keeps. Its tests share that release and run one at a time, in order; there is no
// sign-in project, since each test signs in at the proxy itself.
export default defineConfig({
  testDir: 'e2e/proxy',
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // The first test keeps the overview open across its stream's 50 s cut.
  timeout: 150_000,
  outputDir: 'test-results-proxy',
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-proxy' }]] : 'list',
  // localhost, the name login.proxy.address gives: the proxy's cookie is Secure, which Chromium keeps over http only on a
  // name it trusts as localhost, and the cookie belongs to the name it was set on, so every test opens this one.
  use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${PORT}` },
  webServer: {
    // The port-forward reaches svc/proxied's port, which is oauth2-proxy's, never netatlas's, which listens on 127.0.0.1
    // inside the pod. It is started again a second after each exit, as for the kind journeys.
    command: `bash scripts/e2e/port-forward.sh ${PORT} kind-atlas-a netatlas-proxied proxied`,
    // /api/health is one of the proxy's routes that need no sign-in (--skip-auth-route), and netatlas answers it 200 once
    // register() has read the registry.
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
