import type { OutgoingHttpHeaders } from 'node:http';
import { readAnswer, type Answer } from '@/model/prometheus-answer';
import { PROBE_TIMEOUT_CODE, unreachableReason } from '@/model/status';
import type { PrometheusAuth, PrometheusConfig } from '../registry';
import { bearerHeader, secretFileReader } from '../secret-file';
import { streamedGet } from '../streamed-get';

export interface PrometheusClient {
  /** Asks one instant query. Never throws: a failure is an answer with its reason. */
  query(promql: string, signal?: AbortSignal): Promise<Answer>;
}

const TIMEOUT_MS = 10_000;
/** The pod's memory is limited, and the timeout bounds time, not bytes: a larger answer is not read. */
const LARGEST_ANSWER_BYTES = 16 * 1024 * 1024;
const CREDENTIALS_UNREADABLE = 'the Prometheus credentials could not be read';
const CA_UNREADABLE = 'the Prometheus CA file could not be read';
const TOO_LARGE = 'Prometheus answered with a body larger than 16 MiB';

/** The instant query endpoint under the configured URL, keeping a path prefix with or without its trailing slash. */
function queryEndpoint(url: string): URL {
  const endpoint = new URL(url);
  endpoint.pathname = `${endpoint.pathname.replace(/\/+$/, '')}/api/v1/query`;
  return endpoint;
}

function authorization(auth: PrometheusAuth, read: (path: string) => string): OutgoingHttpHeaders {
  switch (auth.type) {
    case 'none':
      return {};
    // A token no header can carry is as good as unread; Basic's base64 carries any character.
    case 'bearer':
      return { Authorization: bearerHeader(read(auth.tokenFile)) };
    case 'basic':
      return { Authorization: `Basic ${Buffer.from(`${read(auth.usernameFile)}:${read(auth.passwordFile)}`).toString('base64')}` };
  }
}

/**
 * Reads one cluster's Prometheus over `node:http` or `node:https`, because fetch takes no CA per
 * request. The credentials and the CA are read from their mounted files at each query, through the
 * client's own reader, so a rotated Secret takes effect within a minute. A reason is built only from
 * the HTTP status, Prometheus's error, the socket error's code, the answer's size, or which mounted
 * file could not be read; never from the request's headers or a file's path.
 */
export function prometheusClient(cfg: PrometheusConfig, opts: { timeoutMs?: number } = {}): PrometheusClient {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  const read = secretFileReader();
  const endpoint = queryEndpoint(cfg.url);
  const https = endpoint.protocol === 'https:';
  const caOf = (ca: NonNullable<PrometheusConfig['ca']>) => ('file' in ca ? read(ca.file) : Buffer.from(ca.data, 'base64').toString('utf8'));

  /**
   * The request's headers and CA, read from the mounted files, or the reason a file could not be read.
   * The reason names only which file failed, because a Secret not mounted points the operator at the
   * mount, not at the network. The read error is dropped: its message names the path.
   */
  function mountedOptions(): { headers: OutgoingHttpHeaders; ca?: string } | string {
    let headers: OutgoingHttpHeaders;
    try {
      headers = authorization(cfg.auth, read);
    } catch {
      return CREDENTIALS_UNREADABLE;
    }
    try {
      return { headers, ...(https && cfg.ca ? { ca: caOf(cfg.ca) } : {}) };
    } catch {
      return CA_UNREADABLE;
    }
  }

  return {
    async query(promql, signal) {
      const options = mountedOptions();
      if (typeof options === 'string') return { ok: false, reason: options };
      const url = new URL(endpoint);
      url.searchParams.set('query', promql);
      const answer = await streamedGet(url, options, {
        maxBytes: LARGEST_ANSWER_BYTES,
        timeoutMs,
        signal,
        timeoutError: () => Object.assign(new Error('Prometheus did not answer in time'), { code: PROBE_TIMEOUT_CODE }),
      });
      switch (answer.type) {
        case 'body':
          return readAnswer(answer.status, answer.text);
        case 'too-large':
          return { ok: false, reason: TOO_LARGE };
        case 'failed':
          return { ok: false, reason: unreachableReason(answer.error, 'Prometheus') };
      }
    },
  };
}
