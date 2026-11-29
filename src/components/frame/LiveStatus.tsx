'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Age } from './Age';
import { StateDot } from './StateDot';

/** The page renders again at most this often, however many changes the clusters send. */
const REFRESH_MS = 2000;
/** The wait before opening a stream the browser gave up on. */
const REOPEN_MS = 5000;

export interface LiveProps {
  /** The cluster whose changes the page follows; every cluster's when absent. */
  readonly cluster?: string;
  /** Whether the page shows traffic, so each traffic poll renders it again too. */
  readonly traffic?: boolean;
  /** Whether the page shows findings, so each findings change renders it again too. */
  readonly findings?: boolean;
  readonly state: string;
  readonly age?: { readonly lead: string; readonly at: string };
  readonly renderedAt: string;
}

/**
 * Listens to the change stream (`/api/events`, for one cluster or all of them, with traffic and findings
 * changes only for a page that shows them) and renders the page again from the server when something
 * changed. Changes that arrive within 2 s of a refresh are gathered into one refresh at the end of
 * that window. Only the state is a live region: the age after it changes every second, and a screen
 * reader would read each one out.
 */
export function LiveStatus({ cluster, traffic, findings, state, age, renderedAt }: LiveProps) {
  const router = useRouter();
  const [connected, setConnected] = useState(true);
  useEffect(() => {
    let last = 0;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let reopen: ReturnType<typeof setTimeout> | undefined;
    let source: EventSource | undefined;
    const refresh = () => {
      pending = undefined;
      last = Date.now();
      router.refresh();
    };
    const params = new URLSearchParams();
    if (cluster) params.set('cluster', cluster);
    if (traffic) params.set('traffic', '1');
    if (findings) params.set('findings', '1');
    const query = params.toString();
    const url = query ? `/api/events?${query}` : '/api/events';
    const open = (reopened: boolean) => {
      source = new EventSource(url);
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
      // other than 200 (a 502 from an ingress while the pod restarts, or 503 before the store exists):
      // "if res's status is not 200 ... fail the connection" (https://html.spec.whatwg.org/multipage/server-sent-events.html).
      source.addEventListener('error', () => {
        setConnected(false);
        if (source?.readyState !== EventSource.CLOSED) return;
        reopen = setTimeout(() => open(true), REOPEN_MS);
      });
    };
    open(false);
    return () => {
      source?.close();
      clearTimeout(pending);
      clearTimeout(reopen);
    };
  }, [cluster, traffic, findings, router]);
  return (
    <div className="dot-line">
      <span role="status" className="dot-line">
        <StateDot live={connected} size={10} />
        {connected ? state : 'Not live: reconnecting'}
      </span>
      {connected && age ? (
        <span>
          {' · '}
          {age.lead} <Age at={age.at} renderedAt={renderedAt} style="short" />
        </span>
      ) : null}
    </div>
  );
}
