import type { KubeConfig } from '@kubernetes/client-node';
import { kubeRequester, type KubeAnswer } from '../kube-request';

export type { KubeAnswer } from '../kube-request';

export interface KubeGet {
  /** GETs `path` (starting `/apis/`) from the cluster. Never throws: a failure is an answer with its reason. */
  get(path: string, signal?: AbortSignal): Promise<KubeAnswer>;
}

/** The GETs of kubeRequester: one cluster's API server, with its KubeConfig's login and the same time limit and cap. */
export function kubeGetter(kc: KubeConfig, opts: { timeoutMs?: number; maxBytes?: number } = {}): KubeGet {
  const requester = kubeRequester(kc, opts);
  return { get: (path, signal) => requester.request('GET', path, signal ? { signal } : {}) };
}
