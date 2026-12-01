import { releaseRules } from './added';
import { kubeRequester } from './kube-request';
import { pastedKubeConfig, podKubeConfig } from './logins/kubeconfig';
import { patchOwnSecret } from './session-deps';
import { serverSettings } from './settings';
import type { SetupDeps } from './setup';
import type { SignedIn } from './signed-in';
import { addCluster, addedRecord, registeredCluster } from './start';
import { getStore } from './store';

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
  patchRecord(name, record) {
    const { namespace, clustersSecret } = serverSettings();
    const data = { [name]: record === null ? null : Buffer.from(JSON.stringify(record)).toString('base64') };
    return patchOwnSecret(`/api/v1/namespaces/${encodeURIComponent(namespace)}/secrets/${encodeURIComponent(clustersSecret)}`, { data });
  },
  // From the records netatlas reads, not from the mount: the kubelet shows a key written or removed there only at its
  // next sync, about a minute later.
  added: addedRecord,
  // A cluster added on the page is in the registry too, and is set up again from the page.
  listed: (name) => registeredCluster(name) !== undefined && addedRecord(name) === undefined,
  // A line names a cluster, its server's host and a session's tag; neither the setup nor the removal builds one from a
  // login.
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
    sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  };
}
