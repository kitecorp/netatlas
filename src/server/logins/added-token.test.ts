import { KubeConfig } from '@kubernetes/client-node';
import { expect, it } from 'vitest';
import { ADDED_PROVIDER, AddedTokenAuthenticator } from './added-token';

/**
 * atlas-b's KubeConfig as a cluster added on the page is read: its user carries no token, only the name of the cluster
 * whose token netatlas holds, and the authenticator asks `heldToken` for it.
 */
function addedKubeConfig(heldToken: (cluster: string) => string | undefined): KubeConfig {
  const kc = new KubeConfig();
  kc.addAuthenticator(new AddedTokenAuthenticator(heldToken));
  kc.loadFromClusterAndUser(
    { name: 'atlas-b', server: 'https://172.18.0.3:6443', caData: 'LS0t', skipTLSVerify: false },
    { name: 'atlas-b', authProvider: { name: ADDED_PROVIDER, config: { cluster: 'atlas-b' } } },
  );
  return kc;
}

/** The Authorization header `kc` puts on one request, read as kubeRequester has it filled. */
async function authorization(kc: KubeConfig): Promise<string | undefined> {
  const opts: { headers?: Record<string, string> } = {};
  await kc.applyToHTTPSOptions(opts);
  return opts.headers?.Authorization;
}

// The renewal swaps a new token into the registry while the cluster's KubeConfig stays the same, so the header is read
// from the registry at each request, never kept from the first.
it('sends the token netatlas holds at each request, so a renewed token takes over on the same KubeConfig', async () => {
  const held = new Map([['atlas-b', 't1']]);
  const kc = addedKubeConfig((cluster) => held.get(cluster));

  const first = await authorization(kc);
  held.set('atlas-b', 't2');
  const second = await authorization(kc);

  expect([first, second]).toStrictEqual(['Bearer t1', 'Bearer t2']);
});

it('refuses a request for a cluster netatlas holds no token for, naming the cluster and no token', async () => {
  const held = new Map([['atlas-c', 't1']]);
  const kc = addedKubeConfig((cluster) => held.get(cluster));

  const outcome = await authorization(kc).then(
    () => 'resolved',
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );

  expect(outcome).toBe('netatlas holds no token for atlas-b');
});
