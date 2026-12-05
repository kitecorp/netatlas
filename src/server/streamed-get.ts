import { request as httpRequest, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';

/**
 * A request's outcome: the whole body with its status and the bytes received, a body over the cap (not read on), or the
 * error that ended it.
 */
export type StreamedAnswer = { type: 'body'; status: number; text: string; bytes: number } | { type: 'too-large' } | { type: 'failed'; error: unknown };

/** What bounds one request: the body's cap, the time limit and the error that names it, and the caller's abort. */
export interface StreamedLimits {
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
  timeoutError: () => Error;
}

/**
 * One request over `node:http` or `node:https` (by `url.protocol`), sending `body` when there is one, whose answer's
 * body is counted while it streams: past `maxBytes` the request is destroyed, so an answer larger than the pod can
 * hold is never read whole. A server that takes the connection and never answers would hold the caller for ever, so
 * after `timeoutMs` the request ends with `timeoutError()`, which names that failure; the caller's `signal` ends it
 * too. Never throws: a failure is an answer carrying its error.
 */
export function streamedRequest(
  url: URL,
  options: RequestOptions & { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' },
  body: string | undefined,
  limits: StreamedLimits,
): Promise<StreamedAnswer> {
  const { maxBytes, timeoutMs, signal, timeoutError } = limits;
  return new Promise<StreamedAnswer>((resolve) => {
    let settled = false;
    // Why the request was ended here (the time limit, or the caller's abort), which names the failure.
    let ended: unknown;
    let req: ReturnType<typeof httpRequest>;
    try {
      req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, options, (res) => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        res.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes <= maxBytes) chunks.push(chunk);
          else {
            settle({ type: 'too-large' });
            req.destroy();
          }
        });
        res.on('end', () => settle({ type: 'body', status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8'), bytes }));
        // An answer cut off before its end closes without `end`.
        res.on('error', fail);
        res.on('close', () => fail(res.errored));
      });
    } catch (err) {
      // Node checks the headers as it makes the request, and a request never throws: a failure is an answer.
      resolve({ type: 'failed', error: err });
      return;
    }
    const end = (err: Error) => {
      ended = err;
      req.destroy(err);
    };
    const timer = setTimeout(() => end(timeoutError()), timeoutMs);
    timer.unref();
    const onAbort = () => end(new Error('the request was aborted'));
    function settle(answer: StreamedAnswer) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(answer);
    }
    function fail(err: unknown) {
      settle({ type: 'failed', error: ended ?? err });
    }
    req.on('error', fail);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    req.end(body);
  });
}

/** One GET, as streamedRequest sends it. */
export function streamedGet(url: URL, options: RequestOptions, limits: StreamedLimits): Promise<StreamedAnswer> {
  return streamedRequest(url, { ...options, method: 'GET' }, undefined, limits);
}
