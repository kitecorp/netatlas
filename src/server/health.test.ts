import { expect, test } from 'vitest';
import { clustersBody, healthBody } from './health';
import { createStore } from './store';

const ISTIO = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };

// The probe answers without a session, so it is given only whether the store exists, never the store.
test('healthBody answers starting until the store exists, then ok with no cluster name', () => {
  expect([healthBody(false), healthBody(true)]).toStrictEqual([{ status: 'starting' }, { status: 'ok' }]);
});

test('clustersBody lists every cluster with its state', () => {
  const store = createStore({
    clusters: [
      { name: 'atlas-a', login: { type: 'inCluster' }, istio: ISTIO },
      {
        name: 'atlas-b',
        server: 'https://172.18.0.3:6443',
        ca: { file: '/var/run/netatlas/clusters/atlas-b/ca.crt' },
        login: { type: 'token', tokenFile: '/var/run/netatlas/clusters/atlas-b/token' },
        istio: ISTIO,
      },
    ],
  });
  store.update('atlas-b', {
    status: { state: 'unreachable', since: new Date('2026-11-27T10:00:00Z'), reason: 'the API server refused the connection' },
  });

  expect(clustersBody(store)).toStrictEqual({
    clusters: [
      { name: 'atlas-a', state: 'connecting' },
      { name: 'atlas-b', state: 'unreachable' },
    ],
  });
});
