import { expect, test } from '@playwright/test';

// The built server runs src/proxy.ts before every page, route and static file: it answers only to the host names the
// chart knows, and the probe answers to every host. This server listens on 127.0.0.1 with e2e/fixtures/settings.json,
// whose hosts are the Service names of a release t, so other.example is none of them. Playwright's request API sends
// the Host header it is given: in playwright-core 1.65.0, APIRequestContext.fetch copies the request's headers
// (lib/coreBundle.js line 28073) and hands them to Node's http.request (line 28224), which sends a Host it is given;
// Playwright drops a Host header only from the overrides of a routed browser request (applyHeadersOverrides, line 14398).
// The requests carry no cookie: the check comes before any session.
test.use({ storageState: { cookies: [], origins: [] } });

const OTHER_HOST = { host: 'other.example' };
const NOT_ANSWERED = '{"message":"netatlas does not answer to other.example."}';

for (const [name, path, status, body] of [
  ['a page answers only to the host names the chart knows', '/', 421, NOT_ANSWERED],
  ['a static file answers only to the host names the chart knows', '/_next/static/x.js', 421, NOT_ANSWERED],
  ['the probe answers to every host', '/api/health', 200, '{"status":"ok"}'],
] as const) {
  test(`${name}: ${path} with Host other.example`, async ({ request }) => {
    const answer = await request.get(path, { headers: OTHER_HOST, maxRedirects: 0 });
    expect([answer.status(), await answer.text()]).toStrictEqual([status, body]);
  });
}
