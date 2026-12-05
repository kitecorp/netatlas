'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { formatAge } from '@/model/format';
import { type LiveLabel, statusTitle } from '@/model/freshness';
import { afterStreamClosed } from '@/model/sign-in';
import { useServerNow } from './Age';
import { eventsAddress, type EventsQuery } from './events-address';
import { StateDot } from './StateDot';

/** The page renders again at most this often, however many changes the clusters send. */
const REFRESH_MS = 2000;
/** The wait before opening a stream the browser gave up on. */
const REOPEN_MS = 5000;

export interface LiveProps extends EventsQuery {
  readonly state: string;
  readonly age?: { readonly lead: string; readonly at: string };
  readonly renderedAt: string;
}

/**
 * Listens to the change stream (`/api/events`, for one cluster or all of them, with traffic, findings, connections and
 * alerts changes only for a page that shows them) and renders the page again from the server when something
 * changed. The stream is told the store's version the page was rendered from (`since`), so a change the
 * page follows, made between the render and the stream's opening, is sent at once instead of waiting for
 * the next one. Changes that arrive within 2 s of a refresh are gathered into one refresh at the end of
 * that window. Only the state is a live region: the age after it changes every second, and a screen
 * reader would read each one out. While the page is live, the dot alone shows: the state and the age are hidden from the
 * eye only, and the tooltip says them. Anything else shows an amber ring and the words. A stream closed for good is opened again unless GET /api/clusters, asked once for
 * each closed stream, answers 401 (afterStreamClosed); then the page goes to the sign-in page.
 */
export function LiveStatus({ cluster, traffic, findings, connections, alerts, since, state, age, renderedAt }: LiveProps) {
  const router = useRouter();
  const [connected, setConnected] = useState(true);
  // The version of the latest render, read when a stream opens. Each refresh renders a newer one, which must not
  // open the stream again, so it stays out of the stream's dependencies. This effect comes first, so a stream
  // opened in the same commit reads the version of that commit's render.
  const renderedSince = useRef(since);
  useEffect(() => {
    renderedSince.current = since;
  }, [since]);
  useEffect(() => {
    let last = 0;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let reopen: ReturnType<typeof setTimeout> | undefined;
    let source: EventSource | undefined;
    const stop = new AbortController();
    const refresh = () => {
      pending = undefined;
      last = Date.now();
      router.refresh();
    };
    const open = (reopened: boolean) => {
      // A stream this page opens again refreshes the page when it opens, so it needs no version to catch up from.
      // The browser's own reconnect after a network error keeps this address, the first render's version included,
      // so the server sends one change when the page missed one while the connection was down.
      source = new EventSource(eventsAddress({ cluster, traffic, findings, connections, alerts, since: reopened ? undefined : renderedSince.current }));
      source.addEventListener('change', () => {
        if (pending) return;
        const wait = last + REFRESH_MS - Date.now();
        if (wait <= 0) refresh();
        else pending = setTimeout(refresh, wait);
      });
      source.addEventListener('open', () => {
        setConnected(true);
        // Changes sent while the stream was closed are lost, so the page catches up at once.
        if (reopened) refresh();
      });
      // The browser reconnects by itself after a network error, but gives up for good on an answer
      // other than 200 (a 502 from an ingress while the pod restarts, 503 before the store exists, or the 401 of a
      // session that ended): "if res's status is not 200 ... fail the connection"
      // (https://html.spec.whatwg.org/multipage/server-sent-events.html).
      source.addEventListener('error', () => {
        setConnected(false);
        if (source?.readyState === EventSource.CLOSED) void closedForGood();
      });
    };
    // The closed stream does not say which answer closed it, so the page asks the clusters once: a stream opened again
    // after the session ended would be refused every few seconds, under a status that says the page is reconnecting.
    // No answer at all is a network fault, after which the stream is opened again as after a 502.
    const closedForGood = async () => {
      const status = await fetch('/api/clusters', { cache: 'no-store', signal: stop.signal }).then(
        (answer) => answer.status,
        () => null,
      );
      if (stop.signal.aborted) return;
      if (status !== null && afterStreamClosed(status) === 'sign-in') {
        // replace: Back from the sign-in page then skips the page whose session ended.
        window.location.replace('/sign-in');
        return;
      }
      reopen = setTimeout(() => open(true), REOPEN_MS);
    };
    open(false);
    return () => {
      stop.abort();
      source?.close();
      clearTimeout(pending);
      clearTimeout(reopen);
    };
  }, [cluster, traffic, findings, connections, alerts, router]);
  // One clock for the age shown and the tooltip's, so the two never differ by a second.
  const now = useServerNow(renderedAt);
  const label: LiveLabel = connected ? { state, ...(age ? { age: { lead: age.lead, at: new Date(age.at) } } : {}) } : { state: 'Not live: reconnecting' };
  const quiet = connected && state === 'Live';
  const words = quiet ? 'visually-hidden' : 'live-words';
  return (
    <span className="live-status" title={statusTitle(label, new Date(now), cluster)}>
      {quiet ? <StateDot live size={10} /> : <span aria-hidden="true" className="live-ring" />}
      <span role="status" className={words}>
        {label.state}
      </span>
      {label.age ? (
        <span className={words}>
          {' · '}
          {label.age.lead} <time dateTime={age?.at}>{formatAge(now - label.age.at.getTime(), 'short')}</time>
        </span>
      ) : null}
    </span>
  );
}
