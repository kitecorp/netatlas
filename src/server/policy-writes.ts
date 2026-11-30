import { CustomObjectsApi, type KubeConfig, type ObservableMiddleware } from '@kubernetes/client-node';
import { PROBE_TIMEOUT_CODE } from '@/model/status';
import type { NetworkPolicyObject } from '@/model/types';
import { abortOn } from './abort';

/**
 * How long Apply waits for the cluster. client-node gives the call no time limit of its own, and undici
 * under it waits up to 300 s for an answer once connected, so a cluster that accepts the request and
 * never answers held the person's Apply for that long.
 */
export const APPLY_TIMEOUT_MS = 10_000;

// Both writes send and receive the policy as plain JSON. The typed NetworkingV1Api serializes through its
// V1NetworkPolicy model, which drops every field the model does not know, so a field a newer Kubernetes
// adds would be lost on Apply. The read lists the same kind as plain JSON too. A refusal throws an
// ApiException carrying the status, as the typed client does.
const NETWORK_POLICIES = { group: 'networking.k8s.io', version: 'v1', plural: 'networkpolicies' } as const;

type WriteOptions = { middleware: ObservableMiddleware[]; middlewareMergeStrategy: 'append' };

/** Sends one write; no answer within `timeoutMs` throws an error whose `code` is PROBE_TIMEOUT_CODE. */
async function inTime(timeoutMs: number, send: (options: WriteOptions) => Promise<unknown>): Promise<NetworkPolicyObject> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(Object.assign(new Error('the cluster did not answer in time'), { code: PROBE_TIMEOUT_CODE })), timeoutMs);
  try {
    return (await send({ middleware: [abortOn(controller.signal)], middlewareMergeStrategy: 'append' })) as NetworkPolicyObject;
  } catch (err) {
    // undici's fetch rejects with the abort's reason itself; it is read from the signal, as the probe reads
    // it, so the time out still says so if anything between them wraps the error.
    throw controller.signal.reason ?? err;
  } finally {
    clearTimeout(timeout);
  }
}

/** Replaces one NetworkPolicy. */
export async function replacePolicy(kc: KubeConfig, body: NetworkPolicyObject, opts: { timeoutMs?: number } = {}): Promise<NetworkPolicyObject> {
  const { name, namespace } = body.metadata;
  const api = kc.makeApiClient(CustomObjectsApi);
  return inTime(opts.timeoutMs ?? APPLY_TIMEOUT_MS, (options) => api.replaceNamespacedCustomObject({ ...NETWORK_POLICIES, namespace, name, body }, options));
}

/** Creates one NetworkPolicy. A name already taken in the namespace makes Kubernetes answer 409 AlreadyExists, and nothing is replaced. */
export async function createPolicy(kc: KubeConfig, body: NetworkPolicyObject, opts: { timeoutMs?: number } = {}): Promise<NetworkPolicyObject> {
  const api = kc.makeApiClient(CustomObjectsApi);
  return inTime(opts.timeoutMs ?? APPLY_TIMEOUT_MS, (options) => api.createNamespacedCustomObject({ ...NETWORK_POLICIES, namespace: body.metadata.namespace, body }, options));
}
