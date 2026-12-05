import { describe, expect, it } from 'vitest';
import type { Fold } from './layout-choices';
import { clusterChoices, MENU, type MenuPress, menuPress, menuShown, viewHref } from './menu';
import type { SpanKey } from './span';

// On a window wide enough for the menu beside the page (784 px or more) it shows with no choice made and a choice the
// person made holds. On a narrower window the menu is the phone's list, which shows only while it is open: a phone
// starts every page folded, even after the menu was opened on a wide window, so a page opens with the page itself under
// the bar and not the list, which pushes the page down.
it('shows the menu on a wide window until it is folded, and on a narrow one only once it is opened', () => {
  expect([
    menuShown('auto', true, false),
    menuShown('expanded', true, false),
    menuShown('collapsed', true, false),
    menuShown('collapsed', true, true),
    menuShown('auto', false, false),
    menuShown('collapsed', false, false),
    menuShown('expanded', false, false),
    menuShown('auto', false, true),
    menuShown('collapsed', false, true),
  ]).toStrictEqual([true, true, false, false, false, false, false, true, true]);
});

// A press of Menu on a wide window folds or opens the column and remembers it in the layout cookie, as before. On a
// phone it opens or closes the list alone: the list is the page's own state, so the press writes nothing and the
// choice made on a wide window is kept as it was.
describe('a press of the Menu button', () => {
  it.each<[string, Fold | 'auto', boolean, boolean, MenuPress]>([
    ['on a wide window with no choice made, folds the menu and remembers it', 'auto', true, false, { choice: 'collapsed', listOpen: false, write: 'collapsed' }],
    ['on a wide window with the menu folded, opens it and remembers it', 'collapsed', true, false, { choice: 'expanded', listOpen: false, write: 'expanded' }],
    ['on a phone with no choice made, opens the list and remembers nothing', 'auto', false, false, { choice: 'auto', listOpen: true, write: null }],
    ['on a phone after the menu was opened on a wide window, opens the list and remembers nothing', 'expanded', false, false, { choice: 'expanded', listOpen: true, write: null }],
    ['on a phone with the list open, closes it and remembers nothing', 'collapsed', false, true, { choice: 'collapsed', listOpen: false, write: null }],
    // Nothing listens for the window's width, so a list left open on a phone is still open when the window has widened;
    // the wide press acts on the kept choice and closes that list, so a narrower window later starts folded.
    ['on a wide window with the menu open and a list left open on a phone, folds the menu, remembers it and closes the list', 'expanded', true, true, { choice: 'collapsed', listOpen: false, write: 'collapsed' }],
    ['on a wide window with the menu folded and a list left open on a phone, opens the menu, remembers it and closes the list', 'collapsed', true, true, { choice: 'expanded', listOpen: false, write: 'expanded' }],
  ])('%s', (_case, choice, wide, listOpen, expected) => {
    expect(menuPress(choice, wide, listOpen)).toStrictEqual(expected);
  });
});

// Workloads sits under Overview in the first group, which has no label; Outbound is a view of its own under Network,
// after Traffic, and Exposure follows it. Alerts follows Findings under Security, and Access follows Alerts.
it('lists Overview and Workloads, then Network with Policy map, Policies, Traffic, Outbound and Exposure, then Security with Findings, Alerts and Access', () => {
  expect(MENU.map((g) => [g.group, g.items.map((item) => item.label)])).toStrictEqual([
    [undefined, ['Overview', 'Workloads']],
    ['Network', ['Policy map', 'Policies', 'Traffic', 'Outbound', 'Exposure']],
    ['Security', ['Findings', 'Alerts', 'Access']],
  ]);
});

it('opens Access from the last item of Security', () => {
  expect(MENU.find((g) => g.group === 'Security')?.items).toStrictEqual([
    { view: 'findings', label: 'Findings' },
    { view: 'alerts', label: 'Alerts' },
    { view: 'access', label: 'Access' },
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
    ['Exposure of one cluster', () => viewHref('exposure', 'atlas-b'), '/exposure/atlas-b'],
    ['Exposure of every cluster', () => viewHref('exposure'), '/exposure'],
    ['Alerts of one cluster', () => viewHref('alerts', 'atlas-b'), '/alerts/atlas-b'],
    ['Alerts of every cluster', () => viewHref('alerts'), '/alerts'],
    ['Access of one cluster', () => viewHref('access', 'atlas-b'), '/access/atlas-b'],
    ['Access of every cluster', () => viewHref('access'), '/access'],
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

  it('the cluster dropdown on Alerts starts at All clusters', () => {
    expect(clusterChoices('alerts', ['atlas-a'])[0]).toStrictEqual({ label: 'All clusters', href: '/alerts', current: true });
  });

  // The Overview shows every cluster, so a cluster chosen from it opens that cluster's Policy map.
  it('from the Overview, open the Policy map of the cluster chosen', () => {
    expect(clusterChoices('overview', ['atlas-a'])).toStrictEqual([
      { label: 'All clusters', href: '/', current: true },
      { label: 'atlas-a', href: '/map/atlas-a', current: false },
    ]);
  });
});
