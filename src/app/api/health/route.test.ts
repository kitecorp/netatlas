import { expect, test } from 'vitest';
import * as storeModule from '@/server/store';
import { initStore } from '@/server/store';
import { GET } from './route';

const registry = {
  clusters: [{ name: 'atlas-a', login: { type: 'inCluster' as const }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } }],
};

// One test, because the store lives on globalThis for the whole worker and initStore runs once. The probe answers
// without a session, so it names no cluster: GET /api/clusters gives the names to a session (src/server/signed-in.test.ts).
test('GET /api/health answers 503 until register() has made the store, then 200 with no cluster name, and the store is made once', async () => {
  const before = GET();
  initStore(registry);
  const after = GET();

  expect([before.status, await before.json(), after.status, await after.json()]).toStrictEqual([503, { status: 'starting' }, 200, { status: 'ok' }]);
  expect(() => initStore(registry)).toThrow(new Error('store: already initialized'));
});

// The probe asks only whether the store exists (storeExists), so no export of the store's module hands the store to code
// that holds no SignedIn: getStore asks for one, and a new export under any name shows up here.
test("the store's module exports no reader of the store but getStore, which asks for a session", () => {
  expect(Object.keys(storeModule).sort()).toStrictEqual(['createStore', 'getStore', 'initStore', 'renderedVersion', 'storeExists']);
});
