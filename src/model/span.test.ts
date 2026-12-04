import { describe, expect, it } from 'vitest';
import { SPANS, spanChoices, spanOf, withSpan, type SpanKey } from './span';

it('offers six times, shortest first, each with its words for the dropdown, a sentence, a line label and the summary', () => {
  expect(SPANS.map((s) => [s.key, s.label, s.phrase, s.short, s.summary])).toStrictEqual([
    ['5m', 'Last 5 minutes', 'the last 5 minutes', '5 min', 'Time: last 5 minutes'],
    ['15m', 'Last 15 minutes', 'the last 15 minutes', '15 min', 'Time: last 15 minutes'],
    ['1h', 'Last hour', 'the last hour', '1 h', 'Time: last hour'],
    ['6h', 'Last 6 hours', 'the last 6 hours', '6 h', 'Time: last 6 hours'],
    ['24h', 'Last 24 hours', 'the last 24 hours', '24 h', 'Time: last 24 hours'],
    ['7d', 'Last 7 days', 'the last 7 days', '7 days', 'Time: last 7 days'],
  ]);
});

// A shared or hand-typed address must never fail to open: anything that is not one of the six times reads as the
// last 5 minutes, and a time given twice counts by its first value, as every other parameter of the address does.
describe('spanOf', () => {
  it.each<[string, string | string[] | undefined, SpanKey]>([
    ['no time in the address', undefined, '5m'],
    ['an empty time', '', '5m'],
    ['a time that is not offered', '2h', '5m'],
    ['a time in the wrong case', '1H', '5m'],
    ['the last 5 minutes named', '5m', '5m'],
    ['the last hour', '1h', '1h'],
    ['a time given twice', ['7d', '1h'], '7d'],
  ])('reads the chosen time from the address %#: %s', (_name, value, expected) => {
    expect(spanOf(value).key).toBe(expected);
  });
});

describe('withSpan', () => {
  it.each<[string, string, SpanKey, string]>([
    ['a cluster page', '/outbound/atlas-b', '1h', '/outbound/atlas-b?time=1h'],
    // The cluster name stays encoded, so a name with a slash still opens its own page.
    ['a cluster name with a slash', '/outbound/a%2Fb', '7d', '/outbound/a%2Fb?time=7d'],
    // The last 5 minutes is what a page shows with no time, so its address carries none.
    ['the last 5 minutes', '/traffic', '5m', '/traffic'],
    // A link holds one time, so a time the path already has is replaced, not given twice.
    ['a path that already has a time', '/outbound/atlas-b?time=1h', '7d', '/outbound/atlas-b?time=7d'],
    ['a path with a time and a search', '/outbound/atlas-b?q=x&time=1h', '7d', '/outbound/atlas-b?q=x&time=7d'],
    ['a path that has a time, given the last 5 minutes', '/outbound/atlas-b?time=1h', '5m', '/outbound/atlas-b'],
    ['a path with a search, given the last 5 minutes', '/outbound/atlas-b?q=x', '5m', '/outbound/atlas-b?q=x'],
  ])('writes the chosen time into a link %#: %s', (_name, path, span, expected) => {
    expect(withSpan(path, span)).toBe(expected);
  });
});

describe('spanChoices', () => {
  const QUERY = { ns: 'shop', w: 'traffic/Deployment/client' };

  // The other parameters keep their places, so choosing a time keeps the namespaces shown and the chosen workload.
  it('links each time with the rest of the address kept, and marks the last hour when it is chosen', () => {
    expect(spanChoices('/traffic/atlas-b', { ...QUERY, time: '1h' }, '1h')).toStrictEqual([
      { label: 'Last 5 minutes', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient', current: false },
      { label: 'Last 15 minutes', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient&time=15m', current: false },
      { label: 'Last hour', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient&time=1h', current: true },
      { label: 'Last 6 hours', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient&time=6h', current: false },
      { label: 'Last 24 hours', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient&time=24h', current: false },
      { label: 'Last 7 days', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient&time=7d', current: false },
    ]);
  });

  it('links the same times from an address with no time, and marks the last 5 minutes', () => {
    expect(spanChoices('/traffic/atlas-b', QUERY, '5m')).toStrictEqual([
      { label: 'Last 5 minutes', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient', current: true },
      { label: 'Last 15 minutes', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient&time=15m', current: false },
      { label: 'Last hour', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient&time=1h', current: false },
      { label: 'Last 6 hours', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient&time=6h', current: false },
      { label: 'Last 24 hours', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient&time=24h', current: false },
      { label: 'Last 7 days', href: '/traffic/atlas-b?ns=shop&w=traffic%2FDeployment%2Fclient&time=7d', current: false },
    ]);
  });
});
