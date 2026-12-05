import type { RequestOptions } from 'node:https';
import type { KubeConfig } from '@kubernetes/client-node';
import { PROBE_TIMEOUT_CODE, unreachableReason } from '@/model/status';
import { streamedRequest, type StreamedAnswer } from './streamed-get';

export const KUBE_TIMEOUT_MS = 10_000;
/**
 * client-node reads a whole body before it returns, so it cannot refuse one above a cap; this request can.
 * 8 MiB is about 4 times the largest vulnerability manifest the trial saw (2,006,501 bytes as a GET),
 * and the pod's memory limit is 512Mi.
 */
export const KUBE_MAX_BYTES = 8 * 1024 * 1024;

/** An `ok` answer keeps its 2xx status, so a create's 201 is told from a read's 200. */
export type KubeAnswer = { type: 'ok'; status: number; body: unknown } | { type: 'status'; status: number } | { type: 'too-large' } | { type: 'failed'; reason: string };

/**
 * A GET's answer kept as the text it is, such as a pod's log: a 2xx keeps its text and how many bytes came, any other
 * status is the status alone. The bytes are counted as received: decoding turns each byte that is not UTF-8 into a
 * character of three bytes, so the text's own length in UTF-8 can be more than what came.
 */
export type KubeTextAnswer = { type: 'text'; status: number; text: string; bytes: number } | { type: 'status'; status: number } | { type: 'too-large' } | { type: 'failed'; reason: string };

export type KubeMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface KubeRequester {
  /**
   * Sends one request to `path` of the cluster, with `body` as JSON when there is one, of `contentType`
   * (`application/json` unless given), asking for `accept` (`application/json` unless given: another form, such as an
   * object's metadata alone, is still JSON). Never throws: a failure is an answer with its reason.
   */
  request(method: KubeMethod, path: string, o?: { body?: unknown; contentType?: string; accept?: string; signal?: AbortSignal }): Promise<KubeAnswer>;
}

/** The API path of the Secret `name` in `namespace`, each part encoded, as a GET or PATCH of it names it. */
export const secretPath = (namespace: string, name: string): string => `/api/v1/namespaces/${encodeURIComponent(namespace)}/secrets/${encodeURIComponent(name)}`;

const NOT_JSON = "the API server's answer was not JSON";

/** Why an answer with this status has no result, in the words a cluster's reasons use. */
export const apiServerAnswered = (status: number): string => `the API server answered ${status}`;

/** Why a `too-large` answer has no result, in the same words. */
export const ANSWER_TOO_LARGE = "the API server's answer was larger than netatlas reads";

/**
 * Why an answer is not the one asked for, in the words of a cluster's reasons: its status, or why there was none. A text
 * answer reads as an `ok` one, by its status, never by its text.
 */
export function answerReason(answer: KubeAnswer | KubeTextAnswer): string {
  switch (answer.type) {
    case 'ok':
    case 'text':
    case 'status':
      return apiServerAnswered(answer.status);
    case 'failed':
      return answer.reason;
    case 'too-large':
      return ANSWER_TOO_LARGE;
  }
}

/** The answer's body, or undefined when it is not JSON. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** What bounds every request to an API server: its time limit and the body's cap. */
interface KubeLimits {
  timeoutMs?: number;
  maxBytes?: number;
}

/**
 * One request to a cluster's API server with its KubeConfig's login (CA, client certificate, token or EKS token), keeping
 * any path in the server's address, within the time limit and the streamed cap. The JSON requester and the text one both
 * send through it, so their login, address check, time limit and cap never differ. A reason is built only from the
 * error's code, never from the request's headers or body.
 */
async function sendTo(
  kc: KubeConfig,
  limits: KubeLimits,
  method: KubeMethod,
  path: string,
  o: { body?: unknown; contentType?: string; accept: string; signal?: AbortSignal },
): Promise<StreamedAnswer> {
  const body = o.body === undefined ? undefined : JSON.stringify(o.body);
  const sent = body === undefined ? {} : { 'Content-Type': o.contentType ?? 'application/json', 'Content-Length': String(Buffer.byteLength(body)) };
  let url: URL;
  const options: RequestOptions = { headers: { Accept: o.accept, ...sent } };
  try {
    url = new URL(`${(kc.getCurrentCluster()?.server ?? '').replace(/\/+$/, '')}${path}`);
    await kc.applyToHTTPSOptions(options);
  } catch (err) {
    return { type: 'failed', error: err };
  }
  return streamedRequest(url, { ...options, method }, body, {
    maxBytes: limits.maxBytes ?? KUBE_MAX_BYTES,
    timeoutMs: limits.timeoutMs ?? KUBE_TIMEOUT_MS,
    ...(o.signal ? { signal: o.signal } : {}),
    timeoutError: () => Object.assign(new Error('the API server did not answer in time'), { code: PROBE_TIMEOUT_CODE }),
  });
}

/** Requests to one cluster's API server, as sendTo sends them, each answer read as JSON. */
export function kubeRequester(kc: KubeConfig, opts: KubeLimits = {}): KubeRequester {
  return {
    async request(method, path, o = {}) {
      const answer = await sendTo(kc, opts, method, path, { ...o, accept: o.accept ?? 'application/json' });
      switch (answer.type) {
        case 'body': {
          if (answer.status < 200 || answer.status > 299) return { type: 'status', status: answer.status };
          const read = parsed(answer.text);
          return read === undefined ? { type: 'failed', reason: NOT_JSON } : { type: 'ok', status: answer.status, body: read };
        }
        case 'too-large':
          return { type: 'too-large' };
        case 'failed':
          return { type: 'failed', reason: unreachableReason(answer.error) };
      }
    },
  };
}

/**
 * The Accept of a text GET, as kubectl sends it. The API server settles the form of an answer among the forms of its
 * objects (JSON, YAML, protobuf) before it serves a pod's log, so it answers 406 to text/plain alone; with this it
 * serves the log as text/plain, and an error as a JSON Status.
 */
const TEXT_ACCEPT = 'application/json, */*';

/**
 * GETs of one cluster's API server, as sendTo sends them, each answer kept as text: a pod's log is text, which the JSON
 * requester reads as failed. The body of an answer that is not 2xx, the API server's Status, is dropped unread: its
 * status is all a reason uses, and a body is never quoted, since a log may hold anything a process was started with.
 */
export function kubeTextRequester(kc: KubeConfig, opts: KubeLimits = {}): { get(path: string, signal?: AbortSignal): Promise<KubeTextAnswer> } {
  return {
    async get(path, signal) {
      const answer = await sendTo(kc, opts, 'GET', path, { accept: TEXT_ACCEPT, ...(signal ? { signal } : {}) });
      switch (answer.type) {
        case 'body':
          return answer.status < 200 || answer.status > 299 ? { type: 'status', status: answer.status } : { type: 'text', status: answer.status, text: answer.text, bytes: answer.bytes };
        case 'too-large':
          return { type: 'too-large' };
        case 'failed':
          return { type: 'failed', reason: unreachableReason(answer.error) };
      }
    },
  };
}
