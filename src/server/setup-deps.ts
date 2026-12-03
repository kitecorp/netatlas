import { releaseRules } from './added';
import { kubeRequester } from './kube-request';
import { pastedKubeConfig, podKubeConfig } from './logins/kubeconfig';
import { clustersSecretPath, patchOwnSecret } from './session-deps';
import { serverSettings } from './settings';
import type { SetupDeps } from './setup';
import type { SignedIn } from './signed-in';
import { addCluster, addedRecord, listedLogin } from './start';
import { getStore } from './store';
import { storedText } from './token-renewal';

/** The name a KubeConfig gives a pasted cluster and its user: it is sent nowhere. */
const PASTED = 'pasted';

/**
 * What the setup and the removal of a cluster added on the page both read and write: the settings, the records in
 * `<release>-clusters` and the registry's names. One copy, so a removal reads and patches a record exactly as a setup
 * does.
 */
export const recordDeps: Pick<SetupDeps, 'settings' | 'patchRecord' | 'added' | 'listed' | 'log'> = {
  get settings() {
    return serverSettings();
  },
  // The text a renewal tests the key against is the one written here, so both encode a record with storedText.
  patchRecord: (name, record) => patchOwnSecret(clustersSecretPath(), { data: { [name]: record === null ? null : storedText(record) } }),
  // From the records netatlas reads, not from the mount: the kubelet shows a key written or removed there only at its
  // next sync, about a minute later.
  added: addedRecord,
  // From the values entry, not the registry: a cluster added on the page is in the registry too, a record of 0.5.x
  // included, and a values entry with login type added is added on the page.
  listed: (name) => {
    const login = listedLogin(name);
    return login !== undefined && login !== 'added';
  },
  // A line names a cluster, its server's host and who asked (SignedIn.by: a session's tag, or the name the proxy gave);
  // neither the setup nor the removal builds one from a login.
  log: (line) => console.log(line),
};

/** What the setup route gives setup.ts: netatlas's own account, its settings and rules, and the pasted cluster's API. */
export function setupDepsFor(signedIn: SignedIn): SetupDeps {
  const store = getStore(signedIn);
  const inCluster = [...(store?.clusters.values() ?? [])].find((entry) => entry.config.login.type === 'inCluster');
  return {
    ...recordDeps,
    started: store !== undefined,
    get rules() {
      return releaseRules();
    },
    own: inCluster === undefined ? null : { name: inCluster.config.name, ...kubeRequester(podKubeConfig()) },
    connect: (p) => kubeRequester(pastedKubeConfig(PASTED, p)),
    start: (name, record) => addCluster(name, record),
    now: () => new Date(),
  };
}
