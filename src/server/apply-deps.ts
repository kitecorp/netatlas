import type { ApplyDeps } from './apply';
import { kubeConfigFor, kubeConfigWithToken } from './logins/kubeconfig';
import { createPolicy, replacePolicy } from './policy-writes';
import { serverSettings } from './settings';
import type { SignedIn } from './signed-in';
import { currentToken } from './start';
import { getStore } from './store';

/** What the two write routes, PUT that replaces and POST that creates, give apply.ts: the store read with the route's session. */
export function applyDepsFor(signedIn: SignedIn): ApplyDeps {
  const entryOf = (name: string) => getStore(signedIn)?.clusters.get(name);
  return {
    settings: serverSettings(),
    // Both writes read the cluster from the store's entry, as the editor's pages read the line that names where a
    // person's token goes (tokenDestination), so that line names the server the token is sent to.
    cluster: entryOf,
    config: (name) => entryOf(name)?.config,
    // A KubeConfig made for this one write, with the person's token as its only credential, and then dropped.
    replace: (c, token, body) => replacePolicy(kubeConfigWithToken(c, token), body),
    create: (c, token, body) => createPolicy(kubeConfigWithToken(c, token), body),
    // netatlas's own login for the cluster, the one it reads it with. A cluster added on the page is reached through the
    // guarded config kubeConfigFor builds for it, so these writes pass the same address check as its reads, with the
    // token netatlas holds for it when the write is sent.
    replaceAsNetatlas: (c, body) => replacePolicy(kubeConfigFor(c, { heldToken: currentToken }), body),
    createAsNetatlas: (c, body) => createPolicy(kubeConfigFor(c, { heldToken: currentToken }), body),
    // The one line each write logs names the policy, the status, the account and the session's tag; the body, with any
    // token, never reaches a log.
    log: (line) => console.log(line),
  };
}
