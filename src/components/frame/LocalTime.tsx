'use client';

import { useSyncExternalStore } from 'react';
import { hhmm, timeCellText, type LocalDay, type LocalMinute } from '@/model/local-time';

const never = () => () => {};

/**
 * The viewer's today as one number, 20261205 for 5 December 2026: a snapshot of useSyncExternalStore must compare equal
 * while it has not changed, which a new object never does.
 */
const todayInBrowser = (): number => {
  const d = new Date();
  return d.getFullYear() * 10_000 + (d.getMonth() + 1) * 100 + d.getDate();
};
const dayOf = (n: number): LocalDay => ({ year: Math.floor(n / 10_000), month: Math.floor(n / 100) % 100, day: n % 100 });

const localMinute = (d: Date): LocalMinute => ({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hours: d.getHours(), minutes: d.getMinutes() });
const utcMinute = (d: Date): LocalMinute => ({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hours: d.getUTCHours(), minutes: d.getUTCMinutes() });

/**
 * `HH:MM` in the viewer's time zone. The server knows only its own zone, so it renders UTC; React
 * hydrates with the server's text, then renders the browser's (the server and client snapshots of
 * useSyncExternalStore), so the two renders never disagree during hydration.
 * With `day`, a time on another day than the viewer's today shows that day too, as an alert can be days old. The server
 * cannot know the viewer's today, so it shows the day whatever it is, and the browser's render then drops it for today.
 */
export function LocalTime({ iso, day = false }: { iso: string; day?: boolean }) {
  const today = useSyncExternalStore(never, todayInBrowser, () => null);
  const at = new Date(iso);
  let text: string;
  if (day) text = today === null ? timeCellText(utcMinute(at), null) : timeCellText(localMinute(at), dayOf(today));
  else text = today === null ? hhmm(at.getUTCHours(), at.getUTCMinutes()) : hhmm(at.getHours(), at.getMinutes());
  return <time dateTime={iso}>{text}</time>;
}
