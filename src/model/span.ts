/** The times a page can show. Each key is also a PromQL duration, so a query names its window by the key. */
export type SpanKey = '5m' | '15m' | '1h' | '6h' | '24h' | '7d';

/** One time a page can show, with its words: the dropdown's, a sentence's, an idle line's label, and the closed dropdown's. */
export interface Span {
  readonly key: SpanKey;
  readonly label: string;
  readonly phrase: string;
  readonly short: string;
  readonly summary: string;
}

/** Shortest first, the order the Time dropdown lists them in; the first is what a page shows with no time chosen. */
export const SPANS: readonly Span[] = [
  { key: '5m', label: 'Last 5 minutes', phrase: 'the last 5 minutes', short: '5 min', summary: 'Time: last 5 minutes' },
  { key: '15m', label: 'Last 15 minutes', phrase: 'the last 15 minutes', short: '15 min', summary: 'Time: last 15 minutes' },
  { key: '1h', label: 'Last hour', phrase: 'the last hour', short: '1 h', summary: 'Time: last hour' },
  { key: '6h', label: 'Last 6 hours', phrase: 'the last 6 hours', short: '6 h', summary: 'Time: last 6 hours' },
  { key: '24h', label: 'Last 24 hours', phrase: 'the last 24 hours', short: '24 h', summary: 'Time: last 24 hours' },
  { key: '7d', label: 'Last 7 days', phrase: 'the last 7 days', short: '7 days', summary: 'Time: last 7 days' },
];

/** The address parameter that names the time. */
export const TIME_PARAM = 'time';

const [POLLED] = SPANS as readonly [Span, ...Span[]];

/** A URL parameter's value as every page reads it: a parameter given twice counts once, by its first value. */
export const firstValue = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/**
 * Whether a link the page writes keeps a parameter, by its first value. A page reads a time that is not one of the six,
 * and the first of them, the last 5 minutes, as the last 5 minutes, which an address names with no time; so a link keeps
 * only a time of the other five.
 */
export const keepsParam = (key: string, first: string): boolean => key !== TIME_PARAM || SPANS.slice(1).some((s) => s.key === first);

/**
 * A link to `path` with the parameter `key` set last, or left out when `value` is undefined, and every other parameter of
 * `query` kept in its order by its first value, so a choice keeps the namespaces shown, the time and the search, but for
 * a time no page shows (`keepsParam`). With no parameter left it is the bare path. The path is kept as given, so an
 * encoded cluster name stays encoded.
 */
export function addressWith(path: string, query: Readonly<Record<string, string | string[] | undefined>>, key: string, value: string | undefined): string {
  const params = new URLSearchParams(
    Object.entries(query).flatMap(([k, v]): [string, string][] => {
      const first = firstValue(v);
      return k === key || first === undefined || !keepsParam(k, first) ? [] : [[k, first]];
    }),
  );
  if (value !== undefined) params.set(key, value);
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

/**
 * The time an address names. A shared or hand-typed address must always open, so anything but one of the six keys,
 * written exactly, reads as the last 5 minutes; a parameter given twice counts by its first value, as every other one does.
 */
export function spanOf(value: string | string[] | undefined): Span {
  const key = firstValue(value);
  return SPANS.find((s) => s.key === key) ?? POLLED;
}

/** The last 5 minutes is what a page shows with no time, so an address for it carries none and stays as it was before times. */
const timeValue = (span: SpanKey): string | undefined => (span === POLLED.key ? undefined : span);

/**
 * A link to `path` showing `span`. A link holds one time, so a time the path already has is replaced. The rest is kept
 * as given, part by part, so an encoded cluster name or search stays encoded as it was.
 */
export function withSpan(path: string, span: SpanKey): string {
  const mark = path.indexOf('?');
  const base = mark < 0 ? path : path.slice(0, mark);
  const query = mark < 0 ? '' : path.slice(mark + 1);
  const kept = query.split('&').filter((part) => part !== '' && new URLSearchParams(part).keys().next().value !== TIME_PARAM);
  const value = timeValue(span);
  const parts = value === undefined ? kept : [...kept, new URLSearchParams({ [TIME_PARAM]: value }).toString()];
  return parts.length ? `${base}?${parts.join('&')}` : base;
}

/**
 * The Time dropdown's links: each time, with every other parameter of the address kept in its place, so a choice of
 * time keeps the namespaces shown, the comparison, the chosen workload and the search. The time goes last.
 */
export function spanChoices(
  path: string,
  query: Readonly<Record<string, string | string[] | undefined>>,
  current: SpanKey,
): readonly { readonly label: string; readonly href: string; readonly current: boolean }[] {
  return SPANS.map((s) => ({ label: s.label, href: addressWith(path, query, TIME_PARAM, timeValue(s.key)), current: s.key === current }));
}
