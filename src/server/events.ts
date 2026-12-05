import type { FollowedKinds, Store } from './store';

/** How long a browser waits before it opens the stream again after it drops. */
const RETRY_MS = 3000;
/** A comment line this often keeps proxies and load balancers from closing an idle stream. */
const PING_MS = 25_000;

/**
 * The server-sent events of the store's changes: one `change` event naming the cluster, for one
 * cluster or for all of them (`cluster` null). The page then fetches what it shows again. A traffic,
 * findings, connections or alerts change goes only to a stream that asks for it (`opts.traffic`, `opts.findings`,
 * `opts.connections`, `opts.alerts`), so a poll every 30 s to 5 minutes never renders a page that does not show it,
 * such as the editor's open draft. The stream ends, and stops listening to the store, when `signal` aborts (the
 * browser went away).
 *
 * `opts.since` is the store's version the page was rendered from. A change made after that render and
 * before this stream subscribed would reach the page with nothing else, so when the store announced a change
 * since then that this stream would have been sent, the stream sends one `change` at once, naming its
 * cluster, or none for every cluster's stream. Another cluster's change, or a poll of a source the page
 * does not show, sends nothing, so a page that missed nothing it shows renders once.
 *
 * `opts.stillSignedIn` is asked at each ping: the route checked the session once, when the stream opened, and a
 * session that ends after that (signed out, a changed password, 12 hours) closes the stream at the next ping. With
 * login.type proxy it answers false once the stream is 30 s old, so the browser's next stream passes the proxy's check.
 */
export function eventStream(
  store: Store,
  cluster: string | null,
  signal: AbortSignal,
  opts?: Partial<FollowedKinds> & { since?: string; stillSignedIn?: () => boolean },
): ReadableStream<Uint8Array> {
  const kinds: FollowedKinds = { traffic: opts?.traffic ?? false, findings: opts?.findings ?? false, connections: opts?.connections ?? false, alerts: opts?.alerts ?? false };
  const since = opts?.since;
  const stillSignedIn = opts?.stillSignedIn ?? (() => true);
  const encoder = new TextEncoder();
  let stop = () => {};
  // Set once the stream is closed or cancelled, so a later abort or ping closes nothing twice.
  let ended = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (text: string) => controller.enqueue(encoder.encode(text));
      const change = (name: string | null) => send(`event: change\ndata: ${JSON.stringify({ cluster: name })}\n\n`);
      send(`retry: ${RETRY_MS}\n\n`);
      // The listener and the store's answer come in one synchronous step, so every change is either counted in
      // that answer or heard by the listener: none is lost, and none is sent twice.
      const off = store.on((name, kind) => {
        if (kind !== 'cluster' && !kinds[kind]) return;
        if (cluster === null || name === cluster) change(name);
      });
      if (since !== undefined && store.changedSince(since, cluster, kinds)) change(cluster);
      const end = () => {
        if (ended) return;
        ended = true;
        stop();
        signal.removeEventListener('abort', end);
        controller.close();
      };
      const ping = setInterval(() => (stillSignedIn() ? send(': ping\n\n') : end()), PING_MS);
      stop = () => {
        off();
        clearInterval(ping);
      };
      if (signal.aborted) end();
      else signal.addEventListener('abort', end, { once: true });
    },
    cancel() {
      ended = true;
      stop();
    },
  });
}

/**
 * GET /api/events?cluster=&traffic=1&findings=1&connections=1&alerts=1&since=: 503 until register() has made the
 * store, 404 for a cluster the registry does not list. `traffic=1` adds the traffic changes, for the pages
 * that show traffic, `findings=1` the findings changes, `connections=1` the connections changes and `alerts=1` the
 * alerts changes, for the pages that show each. `since`, the store's version the page was rendered from, makes the stream send one
 * change at once when a change it follows came since. The stream closes once `stillSignedIn` answers false.
 */
export function eventsResponse(store: Store | undefined, url: string, signal: AbortSignal, stillSignedIn: () => boolean): Response {
  if (!store) return new Response('netatlas is starting', { status: 503 });
  const params = new URL(url).searchParams;
  const cluster = params.get('cluster');
  if (cluster !== null && !store.clusters.has(cluster)) return new Response(`no cluster named ${cluster}`, { status: 404 });
  const since = params.get('since');
  const opts = {
    traffic: params.get('traffic') === '1',
    findings: params.get('findings') === '1',
    connections: params.get('connections') === '1',
    alerts: params.get('alerts') === '1',
    ...(since === null ? {} : { since }),
    stillSignedIn,
  };
  return new Response(eventStream(store, cluster, signal, opts), {
    headers: {
      'Content-Type': 'text/event-stream',
      // no-transform keeps compressing proxies from holding events back; X-Accel-Buffering does the same for nginx.
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
