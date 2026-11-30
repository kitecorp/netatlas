import type { ApplyDeps } from './apply';
import { kubeConfigWithToken } from './logins/kubeconfig';
import { createPolicy, replacePolicy } from './policy-writes';
import { registeredCluster } from './start';
import { getStore } from './store';

/** What the two write routes, PUT that replaces and POST that creates, give apply.ts. */
export const applyDeps: ApplyDeps = {
  cluster: (name) => getStore()?.clusters.get(name),
  config: (name) => registeredCluster(name),
  replace: (c, token, body) => replacePolicy(kubeConfigWithToken(c, token), body),
  create: (c, token, body) => createPolicy(kubeConfigWithToken(c, token), body),
  // The one line each write logs names the policy and the status; the body, with its token, never reaches a log.
  log: (line) => console.log(line),
};
