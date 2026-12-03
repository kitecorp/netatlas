import { expect, it, vi } from 'vitest';
import { bodyOf, signedInAs } from './session.fixture';
import { setupResponse } from './setup';
import { fakeCluster, fakeSetupDeps, pastedKubeconfig, setupRequest } from './setup.fixture';

// Adding a cluster, or setting one up again, with login.type proxy: only the people in login.proxy.writers may, since
// the setup makes netatlas's account in the cluster. The check comes right after the Host's and before the body is read,
// so a refused request reads nothing of it and its log line names no cluster. Every line names the person.
// setup.test.ts holds every other check, in password mode.

// Before any module loads: requireSession reads the proxy settings NETATLAS_SETTINGS_FILE names, as the server does. The
// settings are read once per process, so proxy mode has a file of its own beside setup.test.ts.
await vi.hoisted(async () => {
  const { PROXY_LOGIN, serverSettingsFile } = await import('./session.fixture');
  serverSettingsFile({ login: PROXY_LOGIN });
});

const BODY = { name: 'atlas-b-added', kubeconfig: pastedKubeconfig() };
const NOT_A_WRITER = { message: 'netatlas adds a cluster, or sets one up again, only for the people in login.proxy.writers.' };

it('POST /api/clusters by e2e-reader with a valid body answers 403, asks no API server, keeps no record and logs the refusal', async () => {
  const cluster = fakeCluster();
  const f = fakeSetupDeps({ cluster });

  const response = await setupResponse(setupRequest(BODY), await signedInAs('e2e-reader'), f.deps);

  expect({ answer: [response.status, await bodyOf(response)], requests: cluster.calls, records: f.records, logs: f.logs }).toStrictEqual({
    answer: [403, NOT_A_WRITER],
    requests: [],
    records: [],
    logs: ['cluster {"event":"setup-refused","user":"e2e-reader"}'],
  });
});

// A body that is not JSON gets the same answer as a valid one: the person is refused before the body is read.
it('POST /api/clusters by e2e-reader with a body that is not JSON answers the same 403, with the body unread', async () => {
  const request = setupRequest(undefined, { raw: '{' });

  const response = await setupResponse(request, await signedInAs('e2e-reader'), fakeSetupDeps({ cluster: fakeCluster() }).deps);

  expect([response.status, await bodyOf(response), request.bodyUsed]).toStrictEqual([403, NOT_A_WRITER, false]);
});

it('POST /api/clusters by e2e-writer sets the cluster up and logs the person', async () => {
  const f = fakeSetupDeps({ cluster: fakeCluster() });

  const response = await setupResponse(setupRequest(BODY), await signedInAs('e2e-writer'), f.deps);
  const text = await response.text();

  expect({ status: response.status, results: text.split('\n').filter((line) => line.startsWith('{"result":')), logs: f.logs }).toStrictEqual({
    status: 200,
    results: ['{"result":"set up"}'],
    logs: ['cluster {"event":"set-up","cluster":"atlas-b-added","server":"h","user":"e2e-writer"}'],
  });
});
