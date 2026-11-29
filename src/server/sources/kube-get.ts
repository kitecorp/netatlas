import type { RequestOptions } from 'node:https';
import type { KubeConfig } from '@kubernetes/client-node';
import { PROBE_TIMEOUT_CODE, unreachableReason } from '@/model/status';
import { streamedGet } from '../streamed-get';

export const KUBE_GET_TIMEOUT_MS = 10_000;
/**
 * client-node reads a whole body before it returns, so it cannot refuse one above a cap; this GET can.
 * 8 MiB is about 4 times the largest vulnerability manifest the trial saw (2,006,501 bytes as a GET),
 * and the pod's memory limit is 512Mi.
 */
export const KUBE_GET_MAX_BYTES = 8 * 1024 * 1024;

export type KubeAnswer = { type: 'ok'; body: unknown } | { type: 'status'; status: number } | { type: 'too-large' } | { type: 'failed'; reason: string };

export interface KubeGet {
  /** GETs `path` (starting `/apis/`) from the cluster. Never throws: a failure is an answer with its reason. */
  get(path: string, signal?: AbortSignal): Promise<KubeAnswer>;
}

const NOT_JSON = "the API server's answer was not JSON";

/** The answer's body, or undefined when it is not JSON. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * GETs from one cluster's API server with its KubeConfig's login (CA, client certificate, token or EKS
 * token), keeping any path in the server's address. A reason is built only from the status or the
 * error's code, never from the request's headers.
 */
export function kubeGetter(kc: KubeConfig, opts: { timeoutMs?: number; maxBytes?: number } = {}): KubeGet {
  const timeoutMs = opts.timeoutMs ?? KUBE_GET_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? KUBE_GET_MAX_BYTES;
  return {
    async get(path, signal) {
      let url: URL;
      const options: RequestOptions = { headers: { Accept: 'application/json' } };
      try {
        url = new URL(`${(kc.getCurrentCluster()?.server ?? '').replace(/\/+$/, '')}${path}`);
        await kc.applyToHTTPSOptions(options);
      } catch (err) {
        return { type: 'failed', reason: unreachableReason(err) };
      }
      const answer = await streamedGet(url, options, {
        maxBytes,
        timeoutMs,
        signal,
        timeoutError: () => Object.assign(new Error('the API server did not answer in time'), { code: PROBE_TIMEOUT_CODE }),
      });
      switch (answer.type) {
        case 'body': {
          if (answer.status < 200 || answer.status > 299) return { type: 'status', status: answer.status };
          const body = parsed(answer.text);
          return body === undefined ? { type: 'failed', reason: NOT_JSON } : { type: 'ok', body };
        }
        case 'too-large':
          return { type: 'too-large' };
        case 'failed':
          return { type: 'failed', reason: unreachableReason(answer.error) };
      }
    },
  };
}
