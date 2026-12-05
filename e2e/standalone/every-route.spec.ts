import { globSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// Every page and route but the sign-in and the probe asks for a session first, before it reads anything, so a person
// without one cannot tell which cluster names exist: each address names the cluster no-such-cluster and none answers
// 404. The checks run in the server the container image runs, where a page's redirect is a real 307. This file's
// requests carry no cookie, also when the other specs run signed in.
test.use({ storageState: { cookies: [], origins: [] } });

// Playwright loads this file as CommonJS, so __dirname is this folder.
const APP = join(__dirname, '../../src/app');

/** Each page under src/app with the address this file asks for. A page added later fails the first test until it is listed. */
const PAGES: readonly (readonly [file: string, path: string])[] = [
  ['access/[cluster]/findings/page.tsx', '/access/no-such-cluster/findings'],
  ['access/[cluster]/page.tsx', '/access/no-such-cluster'],
  ['access/[cluster]/reach/page.tsx', '/access/no-such-cluster/reach'],
  ['access/[cluster]/rules/page.tsx', '/access/no-such-cluster/rules'],
  ['access/[cluster]/tree/page.tsx', '/access/no-such-cluster/tree'],
  ['access/page.tsx', '/access'],
  ['alerts/[cluster]/page.tsx', '/alerts/no-such-cluster'],
  ['alerts/page.tsx', '/alerts'],
  ['clusters/add/page.tsx', '/clusters/add'],
  ['exposure/[cluster]/page.tsx', '/exposure/no-such-cluster'],
  ['exposure/page.tsx', '/exposure'],
  ['findings/[cluster]/page.tsx', '/findings/no-such-cluster'],
  ['findings/page.tsx', '/findings'],
  ['map/[cluster]/page.tsx', '/map/no-such-cluster'],
  ['map/page.tsx', '/map'],
  ['outbound/[cluster]/page.tsx', '/outbound/no-such-cluster'],
  ['outbound/page.tsx', '/outbound'],
  ['page.tsx', '/'],
  ['policies/[cluster]/[namespace]/authorizationpolicies/[name]/page.tsx', '/policies/no-such-cluster/default/authorizationpolicies/allow-api'],
  ['policies/[cluster]/[namespace]/ciliumnetworkpolicies/[name]/page.tsx', '/policies/no-such-cluster/default/ciliumnetworkpolicies/allow-api'],
  ['policies/[cluster]/[namespace]/networkpolicies/[name]/page.tsx', '/policies/no-such-cluster/default/networkpolicies/allow-api'],
  ['policies/[cluster]/[namespace]/suggested/[kind]/[name]/page.tsx', '/policies/no-such-cluster/default/suggested/deployment/api'],
  ['policies/[cluster]/ciliumclusterwidenetworkpolicies/[name]/page.tsx', '/policies/no-such-cluster/ciliumclusterwidenetworkpolicies/allow-api'],
  ['policies/[cluster]/page.tsx', '/policies/no-such-cluster'],
  ['policies/page.tsx', '/policies'],
  ['traffic/[cluster]/page.tsx', '/traffic/no-such-cluster'],
  ['traffic/page.tsx', '/traffic'],
  ['workloads/[cluster]/[namespace]/[kind]/[name]/access/page.tsx', '/workloads/no-such-cluster/default/Deployment/api/access'],
  ['workloads/[cluster]/[namespace]/[kind]/[name]/alerts/page.tsx', '/workloads/no-such-cluster/default/Deployment/api/alerts'],
  ['workloads/[cluster]/[namespace]/[kind]/[name]/behaviour/page.tsx', '/workloads/no-such-cluster/default/Deployment/api/behaviour'],
  ['workloads/[cluster]/[namespace]/[kind]/[name]/findings/page.tsx', '/workloads/no-such-cluster/default/Deployment/api/findings'],
  ['workloads/[cluster]/[namespace]/[kind]/[name]/page.tsx', '/workloads/no-such-cluster/default/Deployment/api'],
  ['workloads/[cluster]/[namespace]/[kind]/[name]/ways-in/page.tsx', '/workloads/no-such-cluster/default/Deployment/api/ways-in'],
  ['workloads/[cluster]/page.tsx', '/workloads/no-such-cluster'],
  ['workloads/page.tsx', '/workloads'],
];

/**
 * The routes of src/server/every-route.test.ts, which holds their list and their 401, with the method each answers, and
 * the sign-in's own route with its two methods, POST and DELETE, which answer without a session: its comment relies on
 * Next.js answering a preflight with no CORS headers (src/app/api/session/route.ts).
 */
const ROUTES: readonly (readonly [path: string, method: string])[] = [
  ['/api/clusters/no-such-cluster/namespaces/default/networkpolicies/allow-api', 'PUT'],
  ['/api/clusters/no-such-cluster/namespaces/default/networkpolicies', 'POST'],
  ['/api/clusters/no-such-cluster', 'DELETE'],
  ['/api/clusters', 'GET'],
  ['/api/events?cluster=no-such-cluster', 'GET'],
  // A workload's old findings address, which leads to its Findings tab only for a person signed in.
  ['/findings/no-such-cluster/default/Deployment/api', 'GET'],
  ['/api/session', 'POST'],
  ['/api/session', 'DELETE'],
];

// Next.js serves a page from a page file written in ts, tsx, js or jsx, so a page added in any of them fails here.
test('the pages under src/app are the ones this file asks for, but the sign-in page', () => {
  const found = globSync('**/page.{ts,tsx,js,jsx}', { cwd: APP })
    .filter((file) => file !== 'sign-in/page.tsx')
    .sort();
  expect(found).toStrictEqual(PAGES.map(([file]) => file));
});

for (const [file, path] of PAGES) {
  test(`${path} sends a request without a session to /sign-in (${file})`, async ({ request }) => {
    const answer = await request.get(path, { maxRedirects: 0 });
    // The Location's path alone: whether Next.js writes it relative or whole is not what this checks.
    const location = answer.headers().location;
    expect([answer.status(), location === undefined ? null : new URL(location, 'http://netatlas.test').pathname]).toStrictEqual([307, '/sign-in']);
  });
}

// With login.type proxy the person's name reaches netatlas in X-Forwarded-User, set by the proxy in its pod. This server
// signs in with a password, the default, so the two headers that name a person, which any client can send, sign nobody
// in without a session cookie: every page still sends the request to /sign-in, and every route answers 401.
const NAMED = { 'X-Forwarded-User': 'e2e-visitor', 'X-Auth-Request-User': 'e2e-visitor' };

test('a request with no cookie and the two headers that name a person is sent from each page to /sign-in', async ({ request }) => {
  const answers = [];
  for (const [, path] of PAGES) {
    const answer = await request.get(path, { maxRedirects: 0, headers: NAMED });
    const location = answer.headers().location;
    answers.push([path, answer.status(), location === undefined ? null : new URL(location, 'http://netatlas.test').pathname]);
  }
  expect(answers).toStrictEqual(PAGES.map(([, path]) => [path, 307, '/sign-in']));
});

test('a request with no cookie and the two headers that name a person gets 401 from each route but the sign-in', async ({ request }) => {
  const asked = ROUTES.filter(([path]) => path !== '/api/session');
  const answers = [];
  for (const [path, method] of asked) {
    const answer = await request.fetch(path, { method, maxRedirects: 0, headers: NAMED });
    answers.push([method, path, answer.status(), await answer.text()]);
  }
  expect(answers).toStrictEqual(asked.map(([path, method]) => [method, path, 401, '{"message":"Sign in first."}']));
});

// A preflight from another site's page, as a browser sends it before a cross-site PUT or a JSON POST: no route
// answers it with an Access-Control-Allow-Origin, so the browser never sends the request itself.
test('a preflight from another site gets no Access-Control-Allow-Origin from any route', async ({ request }) => {
  const read = async ([path, method]: readonly [string, string]) => {
    const answer = await request.fetch(path, {
      method: 'OPTIONS',
      maxRedirects: 0,
      headers: { Origin: 'https://other.example', 'Access-Control-Request-Method': method },
    });
    return [path, answer.status(), answer.headers()['access-control-allow-origin'] ?? null];
  };
  const answers = [];
  for (const route of ROUTES) answers.push(await read(route));
  expect(answers).toStrictEqual(ROUTES.map(([path]) => [path, 204, null]));
});

// images.unoptimized (next.config.ts) keeps the image optimizer off, so it fetches nothing for anyone.
test('the image optimizer answers 404', async ({ request }) => {
  const answer = await request.get('/_next/image?url=%2Ffavicon.ico&w=64&q=75', { maxRedirects: 0 });
  expect(answer.status()).toBe(404);
});
