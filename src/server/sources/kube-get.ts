import type { KubeConfig } from '@kubernetes/client-node';
import { KUBE_TIMEOUT_MS, kubeRequester, kubeTextRequester, type KubeAnswer, type KubeTextAnswer } from '../kube-request';

export type { KubeAnswer, KubeTextAnswer } from '../kube-request';

export interface KubeGet {
  /** GETs `path` (starting `/apis/`) from the cluster. Never throws: a failure is an answer with its reason. */
  get(path: string, signal?: AbortSignal): Promise<KubeAnswer>;
}

/** The GETs of kubeRequester: one cluster's API server, with its KubeConfig's login and the same time limit and cap. */
export function kubeGetter(kc: KubeConfig, opts: { timeoutMs?: number; maxBytes?: number } = {}): KubeGet {
  const requester = kubeRequester(kc, opts);
  return { get: (path, signal) => requester.request('GET', path, signal ? { signal } : {}) };
}

export interface KubeTextGet {
  /** GETs `path` from the cluster and keeps the answer as text. Never throws: a failure is an answer with its reason. */
  get(path: string, signal?: AbortSignal): Promise<KubeTextAnswer>;
}

/**
 * The cap of a log GET. netatlas asks the kubelet for at most 4 MiB of a log (limitBytes), and the kubelet may return a
 * little more or a little less than that, so the cap sits 1 MiB above it: a log answer is read whole, and nothing larger.
 */
export const LOG_MAX_BYTES = 5 * 1024 * 1024;

/** Text GETs of one cluster's API server, with the same login and time limit as kubeGetter and the log's cap. */
export function kubeTextGetter(kc: KubeConfig): KubeTextGet {
  return kubeTextRequester(kc, { timeoutMs: KUBE_TIMEOUT_MS, maxBytes: LOG_MAX_BYTES });
}
