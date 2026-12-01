// Where a token of the person's own goes, said wherever the editor asks for one: under the token field and in the
// create review. The page passes only the sentence to the browser, never the cluster's entry, which for a cluster added
// on the page holds netatlas's own token there.

/** The fields of a cluster's registry entry the sentence reads; a ClusterConfig is one. */
export interface TokenTarget {
  readonly name: string;
  readonly server?: string;
  readonly login: { readonly type: string };
}

/**
 * The line naming the API server a token of the person's own is sent to for `cluster`. It reads the same fields
 * kubeConfigWithToken (src/server/logins/kubeconfig.ts) sends the token by: `server` for every login but inCluster, and
 * for inCluster the API server of the cluster netatlas runs in, whose address is the pod's own. A cluster added on the
 * page says so as well: anyone signed in may remove it and set up another server under its name.
 */
export function tokenDestination(cluster: TokenTarget): string {
  if (cluster.login.type === 'inCluster') return 'Your token goes to the API server of the cluster netatlas runs in.';
  const goes = `Your token goes to ${cluster.server ?? ''}.`;
  return cluster.login.type === 'added' ? `${goes} ${cluster.name} was added on the page.` : goes;
}
