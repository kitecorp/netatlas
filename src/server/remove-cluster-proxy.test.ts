import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { KubeRequester } from './kube-request';
import type { ClusterConfig } from './registry';
import { removeDepsFor, removeResponse } from './remove-cluster';
import { bodyOf, signedInAs } from './session.fixture';
import type { AddedRecord } from './setup';
import { RECORD } from './setup.fixture';

// Removing a cluster added on the page with login.type proxy: only the people in login.proxy.writers may. The check
// comes right after the Host's, before anything is read or patched, and every line names the person.
// remove-cluster.test.ts holds every other check, in password mode.

// Before any module loads: requireSession and the removal's deps read the proxy settings NETATLAS_SETTINGS_FILE names,
// as the server does. The settings are read once per process, so proxy mode has a file of its own beside
// remove-cluster.test.ts.
await vi.hoisted(async () => {
  const { PROXY_LOGIN, serverSettingsFile } = await import('./session.fixture');
  serverSettingsFile({ login: PROXY_LOGIN });
});

/** What netatlas asked its own API server, each request's arguments, in place of a patch of t-clusters, which answers 200. */
const requested = vi.hoisted((): unknown[][] => []);
vi.mock('./kube-request', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./kube-request')>()),
  kubeRequester: (): KubeRequester => ({
    request: (...args) => {
      requested.push(args);
      return Promise.resolve({ type: 'ok', status: 200, body: { kind: 'Secret' } });
    },
  }),
}));

// The clusters this server reads, in place of the ones start() reads, as remove-cluster.test.ts gives them: the values
// list atlas-a, and atlas-b-added was added on the page. removeCluster records the name it forgets and forgets it here.
const registry = vi.hoisted(() => ({ listed: [] as ClusterConfig[], added: new Map<string, AddedRecord>(), forgotten: [] as string[] }));
vi.mock('./start', async (importOriginal) => {
  const { addedConfig } = await import('./added');
  return {
    ...(await importOriginal<typeof import('./start')>()),
    registeredCluster: (name: string) => {
      const record = registry.added.get(name);
      return registry.listed.find((c) => c.name === name) ?? (record === undefined ? undefined : addedConfig(name, record));
    },
    addedRecord: (name: string) => registry.added.get(name),
    removeCluster: (name: string) => {
      registry.forgotten.push(name);
      registry.added.delete(name);
      return Promise.resolve();
    },
  };
});

// What the server printed while a row ran.
const printed: string[] = [];
beforeEach(() => {
  registry.listed = [{ name: 'atlas-a', login: { type: 'inCluster' }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } }];
  registry.added = new Map([['atlas-b-added', { ...RECORD, server: 'https://172.18.0.3:6443' }]]);
  registry.forgotten = [];
  requested.length = 0;
  printed.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(' '));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** DELETE /api/clusters/atlas-b-added as the page sends it, through the proxy. */
const removal = (): Request => new Request('http://localhost:3000/api/clusters/atlas-b-added', { method: 'DELETE', headers: { host: 'localhost:3000' } });

/** Each request netatlas sent its own API server, with its body as the JSON it sends. */
const requests = () =>
  requested.map(([method, path, o]) => {
    const { body, contentType } = (o ?? {}) as { body?: unknown; contentType?: string };
    return { method, path, body: JSON.stringify(body), contentType };
  });

it('DELETE /api/clusters/atlas-b-added by e2e-reader answers 403, patches nothing, keeps the cluster and logs the refusal', async () => {
  const signedIn = await signedInAs('e2e-reader');

  const answer = await removeResponse(removal(), 'atlas-b-added', signedIn, removeDepsFor(signedIn));

  expect({
    answer: [answer.status, await bodyOf(answer)],
    requests: requests(),
    kept: [...registry.added.keys()],
    forgotten: registry.forgotten,
    printed,
  }).toStrictEqual({
    answer: [403, { message: 'netatlas removes a cluster only for the people in login.proxy.writers.' }],
    requests: [],
    kept: ['atlas-b-added'],
    forgotten: [],
    printed: ['cluster {"event":"remove-refused","cluster":"atlas-b-added","user":"e2e-reader"}'],
  });
});

it('DELETE /api/clusters/atlas-b-added by e2e-writer removes the cluster and logs the person', async () => {
  const signedIn = await signedInAs('e2e-writer');

  const answer = await removeResponse(removal(), 'atlas-b-added', signedIn, removeDepsFor(signedIn));

  expect({ status: answer.status, body: await answer.text(), requests: requests(), forgotten: registry.forgotten, printed }).toStrictEqual({
    status: 204,
    body: '',
    requests: [{ method: 'PATCH', path: '/api/v1/namespaces/default/secrets/t-clusters', body: '{"data":{"atlas-b-added":null}}', contentType: 'application/merge-patch+json' }],
    forgotten: ['atlas-b-added'],
    printed: ['cluster {"event":"removed","cluster":"atlas-b-added","server":"172.18.0.3","user":"e2e-writer"}'],
  });
});
