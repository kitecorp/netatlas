import { describe, expect, it } from 'vitest';
import { clusterChoices, MENU, menuShown, viewHref } from './menu';
import type { SpanKey } from './span';

// With no choice made the menu shows on a window wide enough for it beside the page (784 px or more) and folds on a
// narrower one; a choice the person made holds at every width.
it('shows the menu on a wide window until it is folded, and on a narrow one only once it is opened', () => {
  expect([menuShown('auto', true), menuShown('auto', false), menuShown('collapsed', true), menuShown('expanded', false)]).toStrictEqual([true, false, false, true]);
});

// Workloads sits under Overview in the first group, which has no label; Outbound is a view of its own under Network,
// after Traffic.
it('lists Overview and Workloads, then Network with Policy map, Policies, Traffic and Outbound, then Security with Findings', () => {
  expect(MENU.map((g) => [g.group, g.items.map((item) => item.label)])).toStrictEqual([
    [undefined, ['Overview', 'Workloads']],
    ['Network', ['Policy map', 'Policies', 'Traffic', 'Outbound']],
    ['Security', ['Findings']],
  ]);
});

// Only Traffic and Outbound show a span of time, so only their links carry it; the last 5 minutes is what a page shows
// with no time in its address, so a link leaves it out. A slash in a cluster's name stays inside its one path segment.
describe('the address of a view', () => {
  it.each<[string, () => string, string]>([
    ['Outbound of a cluster whose name holds a slash, over the last hour',() => viewHref('outbound', 'a/b', '1h'), '/outbound/a%2Fb?time=1h'],
    ['Traffic over the last 5 minutes', () => viewHref('traffic', 'atlas-b', '5m'), '/traffic/atlas-b'],
    ['the Policy map, which shows no span of time', () => viewHref('map', 'atlas-b', '1h'), '/map/atlas-b'],
    ['the Overview, which shows every cluster', () => viewHref('overview', 'atlas-b', '1h'), '/'],
    ['Outbound of every cluster', () => viewHref('outbound'), '/outbound'],
    ['Outbound of one cluster', () => viewHref('outbound', 'atlas-b'), '/outbound/atlas-b'],
    ['Outbound of a cluster whose name holds a slash', () => viewHref('outbound', 'a/b'), '/outbound/a%2Fb'],
    ['Outbound of a cluster whose name holds a question mark', () => viewHref('outbound', 'a?b'), '/outbound/a%3Fb'],
    ['Outbound of a cluster whose name holds a hash', () => viewHref('outbound', 'a#b'), '/outbound/a%23b'],
    ['Outbound of a cluster whose name holds dots', () => viewHref('outbound', 'prod.eu-1'), '/outbound/prod.eu-1'],
    ['Outbound of a cluster whose name climbs a path', () => viewHref('outbound', '../x'), '/outbound/..%2Fx'],
    ['Outbound of a cluster whose name is an address with a scheme', () => viewHref('outbound', 'https://evil.example/x'), '/outbound/https%3A%2F%2Fevil.example%2Fx'],
  ])('%s', (_case, actual, expected) => {
    expect(actual()).toBe(expected);
  });

  // Workloads shows no span of time, so its links never carry one.
  it('the address of Workloads', () => {
    expect([viewHref('workloads'), viewHref('workloads', 'atlas-b'), viewHref('workloads', 'atlas-b', '1h')]).toStrictEqual(['/workloads', '/workloads/atlas-b', '/workloads/atlas-b']);
  });
});

describe("the cluster dropdown's choices", () => {
  it('open the same view for each cluster and keep the time chosen', () => {
    expect(clusterChoices('outbound', ['atlas-a', 'atlas-b'], 'atlas-b', '7d')).toStrictEqual([
      { label: 'All clusters', href: '/outbound?time=7d', current: false },
      { label: 'atlas-a', href: '/outbound/atlas-a?time=7d', current: false },
      { label: 'atlas-b', href: '/outbound/atlas-b?time=7d', current: true },
    ]);
  });

  // The Outbound page's search is a parameter of its address, so choosing a cluster must not drop it. The search comes
  // before the time, as the Time dropdown and the search box write them, and is encoded as every address the app writes.
  describe('on the Outbound page, keep the search', () => {
    const names = ['atlas-a', 'atlas-b'];

    it.each<[string, SpanKey | undefined, string, string, string]>([
      ['with no time', undefined, 'outside-http', '/outbound?q=outside-http', '/outbound/atlas-a?q=outside-http'],
      ['with a time', '1h', 'outside-http', '/outbound?q=outside-http&time=1h', '/outbound/atlas-a?q=outside-http&time=1h'],
      ['with the last 5 minutes, which an address leaves out', '5m', 'outside-http', '/outbound?q=outside-http', '/outbound/atlas-a?q=outside-http'],
      ['with an empty search and a time', '1h', '', '/outbound?time=1h', '/outbound/atlas-a?time=1h'],
      ['with an empty search and no time', undefined, '', '/outbound', '/outbound/atlas-a'],
      ['with a search that holds a space and an ampersand', undefined, 'a b&c', '/outbound?q=a+b%26c', '/outbound/atlas-a?q=a+b%26c'],
    ])('%s', (_case, time, search, all, first) => {
      const choices = clusterChoices('outbound', names, undefined, time, search);
      expect(choices.map((choice) => choice.href)).toStrictEqual([all, first, first.replace('atlas-a', 'atlas-b')]);
    });
  });

  // Only Outbound has a search; a search handed to another view must never reach its links.
  it('on the Traffic page, leave the search out', () => {
    expect(clusterChoices('traffic', ['atlas-a'], undefined, '1h', 'outside-http')).toStrictEqual([
      { label: 'All clusters', href: '/traffic?time=1h', current: true },
      { label: 'atlas-a', href: '/traffic/atlas-a?time=1h', current: false },
    ]);
  });

  it('the cluster dropdown on Workloads keeps the view', () => {
    expect(clusterChoices('workloads', ['atlas-a', 'atlas-b'], 'atlas-b')).toStrictEqual([
      { label: 'All clusters', href: '/workloads', current: false },
      { label: 'atlas-a', href: '/workloads/atlas-a', current: false },
      { label: 'atlas-b', href: '/workloads/atlas-b', current: true },
    ]);
  });

  // The Overview shows every cluster, so a cluster chosen from it opens that cluster's Policy map.
  it('from the Overview, open the Policy map of the cluster chosen', () => {
    expect(clusterChoices('overview', ['atlas-a'])).toStrictEqual([
      { label: 'All clusters', href: '/', current: true },
      { label: 'atlas-a', href: '/map/atlas-a', current: false },
    ]);
  });
});
