import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import * as proxyFile from './proxy';
import { bodyOf, madePassword, settingsHolding, signInRequest } from './server/session.fixture';
import { signInResponse, signOutResponse, type SessionDeps } from './server/sign-in';
import { fakeSessionDeps } from './server/sign-in.fixture';

// Before any module loads, as every-route.test.ts does: the proxy reads the settings NETATLAS_SETTINGS_FILE names, here
// the chart's for a release t with allowedHosts: [proxy.example], which the chart lists after the other names.
await vi.hoisted(async () => {
  const { SETTINGS, serverSettingsFile } = await import('./server/session.fixture');
  serverSettingsFile({ hosts: [...SETTINGS.hosts, 'proxy.example'] });
});

/**
 * What a request got: its status, whether Next.js lets it through to its route (the x-middleware-next header that
 * NextResponse.next() sets, which next/dist/server/lib/router-utils/resolve-routes.js line 442 reads), its
 * Cache-Control, the cookies set and the body. Every 421 says no-store, so no cache keeps a refusal.
 */
async function outcomeOf(response: Response) {
  return {
    status: response.status,
    next: response.headers.get('x-middleware-next'),
    cacheControl: response.headers.get('cache-control'),
    cookies: response.headers.getSetCookie(),
    body: await bodyOf(response),
  };
}

type Outcome = Awaited<ReturnType<typeof outcomeOf>>;

const PASSES: Outcome = { status: 200, next: '1', cacheControl: null, cookies: [], body: null };
const MISDIRECTED: Outcome = { status: 421, next: null, cacheControl: 'no-store', cookies: [], body: { message: 'netatlas does not answer to other.example.' } };

/**
 * A request as Next.js hands it to the proxy. Its URL is built from the address the server listens on, 0.0.0.0:3000 in
 * the pod (the Dockerfile's HOSTNAME and PORT, next/dist/server/next-server.js line 1164), so the name the browser
 * asked for is only in the Host header.
 */
const requestFor = (path: string, host: string) => new NextRequest(`http://0.0.0.0:3000${path}`, { headers: { host } });

it.each<[string, string, string, Outcome]>([
  ['the probe answers to every host', '/api/health', 'other.example', PASSES],
  ['a page answers only to the host names the chart knows', '/', 'other.example', MISDIRECTED],
  ['a static file answers only to the host names the chart knows', '/_next/static/x.js', 'other.example', MISDIRECTED],
  ['a name of allowedHosts is one the chart knows', '/', 'proxy.example', PASSES],
])('%s: the proxy, for %s with Host %s', async (_name, path, host, expected) => {
  expect(await outcomeOf(proxyFile.proxy(requestFor(path, host)))).toStrictEqual(expected);
});

// Next.js runs a proxy on every request unless its file exports a config with a matcher, and then only on the paths the
// matcher names (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md, "Matcher").
it('the proxy runs on every request: src/proxy.ts exports the proxy alone, with no config', () => {
  expect(Object.keys(proxyFile)).toStrictEqual(['proxy']);
});

// The session routes check the host themselves, so a sign-in for a name netatlas does not answer to reaches neither the
// limit nor the compare, whatever runs in front of the route.
it.each<[string, (deps: SessionDeps, right: string) => Promise<Response>]>([
  ['POST /api/session with the right username and password', (deps, right) => signInResponse(signInRequest({ password: right, host: 'other.example' }), deps)],
  ['DELETE /api/session', (deps) => signOutResponse(new Request('http://netatlas.test/api/session', { method: 'DELETE', headers: { host: 'other.example' } }), deps)],
])('%s with Host other.example answers a 421 that no cache keeps from the route itself, with nothing compared or logged', async (_name, call) => {
  const right = madePassword();
  const { deps, lines, equal } = fakeSessionDeps(settingsHolding(right));
  const outcome = await outcomeOf(await call(deps, right));
  expect([outcome, equal.mock.calls.length, lines]).toStrictEqual([MISDIRECTED, 0, []]);
});
