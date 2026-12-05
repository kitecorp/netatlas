import { globSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';

// Before any module loads: the routes read the settings NETATLAS_SETTINGS_FILE names, as the server does.
await vi.hoisted(async () => {
  const { serverSettingsFile } = await import('./session.fixture');
  serverSettingsFile();
});

const APP = fileURLToPath(new URL('../app', import.meta.url));
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
/**
 * Every file under src/app that Next.js 16 serves as a route of its own: a route handler, and each metadata file made by
 * code (icon, apple-icon, opengraph-image, twitter-image, sitemap, robots and manifest, which Next.js serves from the
 * function the file exports as default), written in ts, tsx, js or jsx. icon, apple-icon, opengraph-image and
 * twitter-image may also carry one digit after the name (icon1.tsx), as Next.js reads them
 * (node_modules/next/dist/lib/metadata/is-metadata-route.js, `variantsMatcher`). Pages are
 * e2e/standalone/every-route.spec.ts's. Read from Next.js's own docs of these conventions, in node_modules/next/dist/docs
 * (01-app/03-api-reference/03-file-conventions/route.md and 01-metadata).
 */
const SERVED =
  '**/{route,icon,apple-icon,opengraph-image,twitter-image,icon[0-9],apple-icon[0-9],opengraph-image[0-9],twitter-image[0-9],sitemap,robots,manifest}.{ts,tsx,js,jsx}';
/** What each of the files exports that Next.js answers a request with: an HTTP method's handler, or a metadata file's default. */
const ANSWERS = [...METHODS, 'default'];
/** The sign-in's own route and the probe, which answer without a session, with each method they answer. */
const OPEN = ['api/health/route.ts GET', 'api/session/route.ts POST', 'api/session/route.ts DELETE'];

/**
 * Every other route under src/app with each method it exports, and the address each is asked at: the cluster is one
 * no registry holds. e2e/standalone/every-route.spec.ts sends the same addresses a preflight.
 */
const ROUTES: readonly (readonly [route: string, path: string])[] = [
  ['api/clusters/[cluster]/namespaces/[namespace]/networkpolicies/[name]/route.ts PUT', '/api/clusters/no-such-cluster/namespaces/default/networkpolicies/allow-api'],
  ['api/clusters/[cluster]/namespaces/[namespace]/networkpolicies/route.ts POST', '/api/clusters/no-such-cluster/namespaces/default/networkpolicies'],
  ['api/clusters/[cluster]/route.ts DELETE', '/api/clusters/no-such-cluster'],
  ['api/clusters/route.ts GET', '/api/clusters'],
  ['api/clusters/route.ts POST', '/api/clusters'],
  ['api/events/route.ts GET', '/api/events?cluster=no-such-cluster'],
  ['api/theme/route.ts POST', '/api/theme'],
  // The old address of a workload's findings, which now sends a person to the workload's Findings tab.
  ['findings/[cluster]/[namespace]/[kind]/[name]/route.ts GET', '/findings/no-such-cluster/default/Deployment/api'],
];

type Handler = (request: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Response | Promise<Response>;
const handlerOf = async (file: string, method: string) => ((await import(join(APP, file))) as Record<string, Handler | undefined>)[method];

// A route added later fails here until it is listed above, and so gets its own 401 row; a method added to the sign-in's
// route or the probe, which answer without a session, fails here too.
it('the routes under src/app are the ones listed here, the sign-in and the probe with the methods they answer', async () => {
  const found: string[] = [];
  for (const file of globSync(SERVED, { cwd: APP }).sort()) {
    for (const answer of ANSWERS) if ((await handlerOf(file, answer)) !== undefined) found.push(`${file} ${answer}`);
  }
  expect([found.filter((entry) => !OPEN.includes(entry)), found.filter((entry) => OPEN.includes(entry))]).toStrictEqual([ROUTES.map(([route]) => route), OPEN]);
});

// The session is checked before anything is read, the request's body included, so a request without one gets the same
// answer for a cluster that exists and for one that does not, and never a 404.
for (const [route, path] of ROUTES) {
  it(`${route} answers 401 to a request without a session, for a cluster no registry holds`, async () => {
    const [file = '', method = ''] = route.split(' ');
    const handler = await handlerOf(file, method);
    const request = new NextRequest(`http://localhost:3000${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
    const answer = await handler?.(request, { params: Promise.resolve({ cluster: 'no-such-cluster', namespace: 'default', name: 'allow-api' }) });
    expect([answer?.status, await answer?.text()]).toStrictEqual([401, '{"message":"Sign in first."}']);
  });
}
