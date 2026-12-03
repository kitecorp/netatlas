'use client';

import { useEffect, useState } from 'react';
import { formatAge } from '@/model/format';

/**
 * The server's time now, in milliseconds, kept current in the browser. It is the time the server rendered the page
 * plus the time since the browser showed it, never the browser's own clock, which may differ from the server's. Both
 * renders start from `renderedAt`, so hydration agrees. The time counted belongs to one render, so a new render from
 * the server starts again from its own time.
 */
export function useServerNow(renderedAt: string): number {
  const [tick, setTick] = useState({ from: renderedAt, elapsed: 0 });
  useEffect(() => {
    const shown = performance.now();
    const timer = setInterval(() => setTick({ from: renderedAt, elapsed: performance.now() - shown }), 1000);
    return () => clearInterval(timer);
  }, [renderedAt]);
  return new Date(renderedAt).getTime() + (tick.from === renderedAt ? tick.elapsed : 0);
}

/** How long ago `at` was, counted on the server's time (useServerNow). */
export function Age({ at, renderedAt, style }: { at: string; renderedAt: string; style: 'short' | 'long' }) {
  const now = useServerNow(renderedAt);
  return <time dateTime={at}>{formatAge(now - new Date(at).getTime(), style)}</time>;
}
